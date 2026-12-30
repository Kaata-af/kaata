import * as Network from "expo-network";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { copyState } from "./backup-places";
import { unansweredCash } from "./cash-book-store";
import { getAppMeta } from "./db";
import { listLocalBackups } from "./db-backup";
import { getDb, getSessionAccountIdSync, isLimitedVault } from "./db-tx";
import { resolveAccountIdCandidates } from "./effective-account";
import { retryHawalas } from "./hawala-sync";
import type { PersonalCloudProviderId, PersonalCloudStatus } from "./personal-cloud-backup";
import { syncOnce } from "./sync";
import { getLastSyncError } from "./sync/last-error";
import { notSentTally } from "./tabs/not-sent-sql";
import { syncTab } from "./tabs/sync";
import { syncTransactions } from "./transaction-sync";

/** Why something of a kaata isn't in Kaata Cloud yet. Only what the queues on this
 *  phone say, never a guess.
 *  refused: not accepted, and marked in the kaata. clock: the time of this phone was
 *  ahead. unreachable: the last try got no answer. later: it comes again after a
 *  pause. queued: it waits for its turn. account: only another account can send it.
 *  declined: not accepted, and marked nowhere. files: only a photo, voice note or
 *  file is missing. */
export type UnsentReason =
  | "refused"
  | "clock"
  | "unreachable"
  | "later"
  | "queued"
  | "account"
  | "declined"
  | "files";
type CloudVault = {
  id: string;
  name: string;
  lastPushAt: number | null;
  pending: boolean;
  /** Only while something is pending. */
  why?: UnsentReason;
  /** The customer whose page shows the refused tally. */
  notSentTo?: string;
  /** Another try from this phone may still send some of it. */
  canSend?: boolean;
};
type CloudVaultRow = Pick<CloudVault, "id" | "name" | "lastPushAt"> & {
  pending: number;
  lastPullAt: number | null;
  transactionsPending: number;
  cashPending: number;
  /** Something a sync from here can't finish: a file on its way, or work that
   *  only another account on this phone may send. */
  onlyHere: number;
  /** Personal backups hold only the kaatas this account owns. */
  owned: number;
  archived: number;
};
type BackupStatus = {
  signedIn: boolean;
  vaults: CloudVault[];
  cloudUpToDate: boolean;
  localBackupAt: number | null;
};

export class BackupSyncError extends Error {
  /** unreachable: Kaata Cloud didn't answer. incomplete: something is still here.
   *  unchecked: nothing is left here, but not every kaata could be checked. */
  constructor(readonly code: "offline" | "unreachable" | "incomplete" | "unchecked") {
    super(code);
    this.name = "BackupSyncError";
  }
}

/** What a connected Google Drive or iCloud Drive has of one Kaata. */
export type PersonalCopy = {
  id: PersonalCloudProviderId;
  /** saved: it has a copy from `at`. pending: it has that copy but further changes
   * still need uploading. waiting: no confirmed copy yet. paused: it
   *  needs reconnecting. failing: new copies don't get there. */
  state: "saved" | "pending" | "waiting" | "paused" | "failing";
  at?: number;
};
/** Where the active Kaata is saved besides this phone. Without `copies`, the
 *  personal backups couldn't be read just now. */
export type KaataSafety =
  | { kind: "cloud"; at: number; copies?: PersonalCopy[] }
  | { kind: "waiting"; copies?: PersonalCopy[] }
  | { kind: "signedOut" }
  | { kind: "phone"; copies: PersonalCopy[] };

// Of what the server refused in shared accounts, only a new tally is on this phone
// alone. A refused answer, correction, cancellation or closing changed nothing, and the
// pull after it shows what the server has. An attempt over the credit limit isn't waiting
// for anything: the server keeps it for the managers, and the customer's page says that it
// was refused. This is what that page lists as not sent. `v` is the kaata.
const notSent = `FROM tab_links t
  JOIN tab_failed_ops f ON f.tab_id=t.tab_id AND f.vault_id=t.vault_id
  JOIN relationships r ON r.id=t.relationship_id AND r.vault_id=t.vault_id AND r.archived_at IS NULL
  WHERE t.vault_id=v.id AND f.reason<>'credit_limit_exceeded' AND ${notSentTally}`;

async function cloudVaults(
  session: SessionSnapshot,
  only: string | null = null,
): Promise<CloudVaultRow[]> {
  const candidates = JSON.stringify(await resolveAccountIdCandidates(session.accountId));
  return applyForCurrentSession(session, async () => {
    const db = await getDb();
    const rows = await db.getAllAsync<CloudVaultRow>(
      `WITH mine(account_id) AS (SELECT value FROM json_each(?))
       SELECT v.id, v.name, s.last_push_at AS lastPushAt,
              s.last_pull_at AS lastPullAt, v.archived_at IS NOT NULL AS archived,
              (EXISTS (SELECT 1 FROM book_transactions b WHERE b.vault_id=v.id
                       AND b.account_id IN ('',?) AND b.pending IS NOT NULL)
               OR EXISTS (SELECT 1 FROM book_inventory b WHERE b.vault_id=v.id
                       AND b.account_id IN ('',?) AND b.pending IS NOT NULL)
               OR EXISTS (SELECT 1 FROM hawala_outbox h WHERE h.vault_id=v.id
                       AND h.account_id=?)) AS transactionsPending,
              EXISTS (SELECT 1 FROM book_cashbook m WHERE m.vault_id=v.id
                       AND m.account_id IN ('',?) AND m.pending IS NOT NULL
                       AND NOT ${unansweredCash}) AS cashPending,
              (EXISTS (SELECT 1 FROM tally_media_outbox m WHERE m.vault_id=v.id)
               OR EXISTS (SELECT 1 FROM hawala_outbox h WHERE h.vault_id=v.id)
               OR EXISTS (SELECT 1 FROM book_transactions b WHERE b.vault_id=v.id AND b.pending IS NOT NULL)
               OR EXISTS (SELECT 1 FROM book_inventory b WHERE b.vault_id=v.id AND b.pending IS NOT NULL)
               OR EXISTS (SELECT 1 FROM book_cashbook m WHERE m.vault_id=v.id AND m.pending IS NOT NULL
                           AND NOT ${unansweredCash})) AS onlyHere,
              COALESCE((SELECT m.role='owner' AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
                          FROM vault_members_mirror m JOIN mine a ON a.account_id=m.account_id
                         WHERE m.vault_id=v.id ORDER BY m.account_id=? DESC LIMIT 1), 1) AS owned,
              (EXISTS (SELECT 1 FROM event_log e WHERE e.vault_id=v.id AND e.server_acked_at IS NULL
                         AND e.tombstone_reason IS NULL)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_outbox o ON o.tab_id=t.tab_id AND o.vault_id=t.vault_id
                           WHERE t.vault_id=v.id)
               OR EXISTS (SELECT 1 ${notSent})
               OR EXISTS (SELECT 1 FROM customer_credit_limits c WHERE c.vault_id=v.id AND c.sync_pending<>0)
               OR EXISTS (SELECT 1 FROM credit_alert_policies p WHERE p.vault_id=v.id AND p.sync_pending<>0)
               OR EXISTS (SELECT 1 FROM customer_credit_limit_notifications n
                           WHERE n.vault_id=v.id AND n.sync_pending<>0)) AS pending
         FROM vaults v LEFT JOIN sync_state s ON s.vault_id=v.id
        WHERE (EXISTS (SELECT 1 FROM vault_members_mirror m JOIN mine a ON a.account_id=m.account_id
                       WHERE m.vault_id=v.id AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)
           OR ((v.account_id=? OR v.account_id IS NULL) AND NOT EXISTS (
                 SELECT 1 FROM vault_members_mirror m WHERE m.vault_id=v.id)))
          AND (? IS NULL OR v.id=?)
        ORDER BY archived, v.name COLLATE NOCASE, v.id`,
      candidates,
      session.accountId,
      session.accountId,
      session.accountId,
      session.accountId,
      session.accountId,
      session.accountId,
      session.accountId,
      only,
      only,
    );
    // A refused or conflicting transaction still needs review on this phone.
    // A successful tally push alone cannot make its backup complete.
    return rows.map((row) => ({
      ...row,
      pending: row.pending || row.transactionsPending || row.cashPending || row.onlyHere,
    }));
  });
}

/** The connection of the phone can be fine while Kaata Cloud isn't there. */
const unanswered = (name: string, message: string) =>
  name === "SyncTimeoutError" ||
  name === "SyncTransientError" ||
  /network|fetch failed|timed out|unable to resolve|failed to connect/i.test(message);
const gotNoAnswer = (error: unknown) =>
  error instanceof Error && unanswered(error.name, error.message);
/** The next sync that works clears it. An old one says nothing about now. */
const RECENT_MS = 10 * 60_000;

async function unsentReasons(
  session: SessionSnapshot,
  ids: string[],
): Promise<Map<string, Pick<CloudVault, "why" | "notSentTo" | "canSend">>> {
  if (!ids.length) return new Map();
  const now = Date.now();
  const rows = await applyForCurrentSession(session, async () =>
    (await getDb()).getAllAsync<
      { id: string; notSentTo: string | null } & Record<
        "refused" | "clock" | "later" | "open" | "account" | "declined" | "files" | "filesOpen",
        number
      >
    >(
      `WITH me(id) AS (SELECT ?), v(id) AS (SELECT value FROM json_each(?)),
       log AS (SELECT e.vault_id, e.rejected_at, e.next_push_at, e.last_reject_reason,
                 (COALESCE(e.actor_account_id,'') NOT IN ('',(SELECT id FROM me))
                   AND e.event_type NOT IN ('tally_note_added','tally_note_removed')) AS other
               FROM event_log e JOIN v ON v.id=e.vault_id
              WHERE e.server_acked_at IS NULL AND e.tombstone_reason IS NULL),
       book AS (SELECT vault_id, problem FROM book_transactions
                 WHERE pending IS NOT NULL AND account_id IN ('',(SELECT id FROM me))
                UNION ALL SELECT vault_id, problem FROM book_inventory
                 WHERE pending IS NOT NULL AND account_id IN ('',(SELECT id FROM me))
                UNION ALL SELECT vault_id, problem FROM book_cashbook m
                 WHERE pending IS NOT NULL AND account_id IN ('',(SELECT id FROM me))
                   AND NOT ${unansweredCash}),
       hawala AS (SELECT vault_id, status, account_id=(SELECT id FROM me) AS mine FROM hawala_outbox),
       -- Hidden from this account, so nothing here may say more about it than that.
       others AS (SELECT vault_id, account_id FROM book_transactions WHERE pending IS NOT NULL
                  UNION ALL SELECT vault_id, account_id FROM book_inventory WHERE pending IS NOT NULL
                  UNION ALL SELECT vault_id, account_id FROM book_cashbook m
                   WHERE pending IS NOT NULL AND NOT ${unansweredCash}
                  UNION ALL SELECT vault_id, account_id FROM tally_media_outbox),
       files AS (SELECT vault_id, blocked FROM tally_media_outbox
                  WHERE account_id IN ('',(SELECT id FROM me)))
       SELECT v.id,
              (SELECT u.display_name FROM users u WHERE u.id=(
                 SELECT r.user_b_id ${notSent} ORDER BY f.created_at DESC, f.id LIMIT 1)) AS notSentTo,
              (EXISTS (SELECT 1 ${notSent})
               OR EXISTS (SELECT 1 FROM book b WHERE b.vault_id=v.id AND b.problem IS NOT NULL)
               OR EXISTS (SELECT 1 FROM hawala h WHERE h.vault_id=v.id AND h.mine AND h.status='refused')) AS refused,
              EXISTS (SELECT 1 FROM log l WHERE l.vault_id=v.id AND l.rejected_at IS NULL
                       AND l.last_reject_reason='future_hlc') AS clock,
              (EXISTS (SELECT 1 FROM log l WHERE l.vault_id=v.id AND NOT l.other
                       AND l.rejected_at IS NULL AND l.next_push_at>?)
               OR EXISTS (SELECT 1 FROM tab_outbox o WHERE o.vault_id=v.id AND o.next_at>?)) AS later,
              (EXISTS (SELECT 1 FROM log l WHERE l.vault_id=v.id AND NOT l.other AND l.rejected_at IS NULL)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_outbox o ON o.tab_id=t.tab_id AND o.vault_id=t.vault_id
                           WHERE t.vault_id=v.id)
               OR EXISTS (SELECT 1 FROM book b WHERE b.vault_id=v.id AND b.problem IS NULL)
               OR EXISTS (SELECT 1 FROM hawala h WHERE h.vault_id=v.id AND h.mine AND h.status<>'refused')
               OR EXISTS (SELECT 1 FROM customer_credit_limits c WHERE c.vault_id=v.id AND c.sync_pending<>0)
               OR EXISTS (SELECT 1 FROM credit_alert_policies p WHERE p.vault_id=v.id AND p.sync_pending<>0)
               OR EXISTS (SELECT 1 FROM customer_credit_limit_notifications n
                           WHERE n.vault_id=v.id AND n.sync_pending<>0)) AS open,
              (EXISTS (SELECT 1 FROM log l WHERE l.vault_id=v.id AND l.other AND l.rejected_at IS NULL)
               OR EXISTS (SELECT 1 FROM hawala h WHERE h.vault_id=v.id AND NOT h.mine)
               OR EXISTS (SELECT 1 FROM others o WHERE o.vault_id=v.id
                           AND o.account_id NOT IN ('',(SELECT id FROM me)))) AS account,
              EXISTS (SELECT 1 FROM log l WHERE l.vault_id=v.id AND l.rejected_at IS NOT NULL) AS declined,
              EXISTS (SELECT 1 FROM files f WHERE f.vault_id=v.id) AS files,
              EXISTS (SELECT 1 FROM files f WHERE f.vault_id=v.id AND f.blocked=0) AS filesOpen
         FROM v`,
      session.accountId,
      JSON.stringify(ids),
      session.accountId,
      session.accountId,
      now,
      now,
    ),
  );
  const last = await getLastSyncError();
  const away =
    !!last && Math.abs(now - last.at) < RECENT_MS && unanswered(last.name, last.message);
  return new Map(
    rows.map((row) => [
      row.id,
      {
        why: row.refused
          ? "refused"
          : row.clock
            ? "clock"
            : row.open
              ? away
                ? "unreachable"
                : row.later
                  ? "later"
                  : "queued"
              : row.account
                ? "account"
                : row.declined
                  ? "declined"
                  : row.files
                    ? "files"
                    : "queued",
        ...(row.notSentTo ? { notSentTo: row.notSentTo } : {}),
        canSend: !!row.open || !!row.filesOpen,
      },
    ]),
  );
}

async function personalStatuses() {
  const { readPersonalCloudBackupStatuses } = await import("./personal-cloud-backup");
  return Object.entries(await readPersonalCloudBackupStatuses()) as [
    PersonalCloudProviderId,
    PersonalCloudStatus,
  ][];
}

function personalCopies(
  vaultId: string,
  statuses: Awaited<ReturnType<typeof personalStatuses>>,
): PersonalCopy[] {
  const copies: PersonalCopy[] = [];
  for (const [id, { confirmed, error, pending, changed, coverage }] of statuses) {
    // A legacy date alone proves nothing about this kaata. A first upload
    // which explicitly includes it can still be described as waiting.
    const at = Array.isArray(confirmed?.vaults) && confirmed.vaults.includes(vaultId)
      && Number.isSafeInteger(confirmed.at) && confirmed.at > 0 ? confirmed.at : undefined;
    if (!at && (confirmed || coverage?.vaults) &&
        !(pending && coverage?.vaults?.includes(vaultId))) continue;
    copies.push({ id, state: copyState({ error, pending, changed }, at), at });
  }
  return copies;
}

/** Check remembered answers against the committed queues before displaying
 * them. A crash may leave an old clean cache alongside a committed write.
 * One local query for all kaatas and one provider snapshot, no network. */
export async function readSafetyAtBoot(ids: string[]): Promise<Map<string, KaataSafety>> {
  const result = new Map<string, KaataSafety>();
  if (!ids.length) return result;
  const session = await captureCurrentSession();
  if (!session.jwt && (session.accountId || await getAppMeta("account_id"))) {
    for (const id of ids) result.set(id, { kind: "signedOut" });
    return result;
  }
  if (session.accountId !== getSessionAccountIdSync()) return result;
  const statuses = await personalStatuses().catch(() => []);
  if (!session.accountId) {
    for (const id of ids) result.set(id, { kind: "phone", copies: personalCopies(id, statuses) });
  } else {
    for (const vault of await cloudVaults(session)) {
      if (!ids.includes(vault.id)) continue;
      const copies = vault.owned ? personalCopies(vault.id, statuses) : [];
      result.set(vault.id, cloudAnswer(vault, copies));
    }
  }
  return result;
}

function cloudAnswer(vault: CloudVaultRow, copies?: PersonalCopy[]): KaataSafety {
  // Read-only members may never have pushed anything.
  const at = Math.max(vault.lastPushAt ?? 0, vault.lastPullAt ?? 0);
  return vault.pending || !at ? { kind: "waiting", copies } : { kind: "cloud", at, copies };
}

/** Null when it can't be told, so Home doesn't guess. */
export async function readKaataSafety(vaultId: string): Promise<KaataSafety | null> {
  const session = await captureCurrentSession();
  if (session.jwt && session.accountId) {
    if (session.accountId !== getSessionAccountIdSync()) return null;
    const vault = (await cloudVaults(session, vaultId))[0];
    if (!vault) return null;
    // What Kaata Cloud has doesn't depend on being able to read these.
    const copies = vault.owned ? await personalStatuses().then((s) => personalCopies(vaultId, s)).catch(() => undefined) : [];
    if (session.accountId !== getSessionAccountIdSync()) return null;
    return cloudAnswer(vault, copies);
  }
  // Signing out keeps the accounts here, but nothing new leaves this phone. A
  // copy from before the account doesn't change that.
  if (await getAppMeta("account_id")) return { kind: "signedOut" };
  return { kind: "phone", copies: personalCopies(vaultId, await personalStatuses()) };
}

export async function readBackupStatus(): Promise<BackupStatus> {
  const session = await captureCurrentSession();
  const signedIn =
    !!session.jwt && !!session.accountId && session.accountId === getSessionAccountIdSync();
  const localBackupAt = listLocalBackups()[0]?.modifiedAt ?? null;
  const rows = signedIn ? await cloudVaults(session) : [];
  const current = rows.filter((vault) => !vault.archived || vault.pending);
  // What can't be explained is still said to be unsent.
  const reasons = await unsentReasons(
    session,
    rows.filter((vault) => vault.pending).map(({ id }) => id),
  ).catch(() => null);
  return {
    signedIn,
    localBackupAt,
    cloudUpToDate:
      current.length > 0 && current.every((vault) => Boolean(vault.lastPushAt) && !vault.pending),
    vaults: rows.map(({ id, name, lastPushAt, pending }) => ({
      id,
      name,
      lastPushAt,
      pending: pending !== 0,
      ...(pending ? reasons?.get(id) : undefined),
    })),
  };
}

export async function syncBackupNow(): Promise<void> {
  const session = await captureCurrentSession();
  if (!session.jwt || !session.accountId || session.accountId !== getSessionAccountIdSync())
    throw new BackupSyncError("incomplete");
  const network = await Network.getNetworkStateAsync();
  if (network.isConnected === false || network.isInternetReachable === false)
    throw new BackupSyncError("offline");
  // What is still here goes first, in case the connection doesn't last.
  const rows = (await cloudVaults(session))
    .filter((vault) => !vault.archived || vault.pending)
    .sort((a, b) => (b.pending ? 1 : 0) - (a.pending ? 1 : 0));
  if (rows.length === 0) return;
  const started = Date.now();
  let failed = false;
  // One slow kaata doesn't hold up the others. Two without an answer mean that
  // Kaata Cloud isn't there, and asking for each of them would take minutes.
  let silent = 0;
  retryHawalas();
  for (const vault of rows) {
    await applyForCurrentSession(session, async () => {});
    try {
      const result = await syncOnce({ vaultId: vault.id });
      if (result.skipped === "offline") throw new BackupSyncError("offline");
      if (result.rejected > 0) failed = true;
      const tabs = await applyForCurrentSession(session, async () =>
        (await getDb()).getAllAsync<{ tab_id: string }>(
          `SELECT t.tab_id FROM tab_links t
            WHERE t.vault_id=? AND (t.closed_at IS NULL OR EXISTS (
              SELECT 1 FROM tab_outbox o WHERE o.tab_id=t.tab_id AND o.vault_id=t.vault_id))`,
          vault.id,
        ),
      );
      for (const { tab_id } of tabs) {
        await applyForCurrentSession(session, async () => {});
        const tab = await syncTab(tab_id, vault.id);
        if (!tab.ok || tab.failed > 0) failed = true;
      }
    } catch (error) {
      if (error instanceof BackupSyncError) throw error;
      failed = true;
      if (gotNoAnswer(error) && ++silent > 1) break;
    }
    if (vault.transactionsPending || vault.cashPending) {
      await applyForCurrentSession(session, async () => {});
      try {
        await syncTransactions(vault.id, !!vault.cashPending);
      } catch {
        failed = true;
      }
    }
  }
  if (!silent && rows.some((vault) => vault.onlyHere)) {
    const { flushTallyMedia } = await import("./tally-media");
    await flushTallyMedia().catch(() => {});
  }
  const latest = new Map((await cloudVaults(session)).map((vault) => [vault.id, vault]));
  const left = [...latest.values()].some((vault) => vault.pending);
  if (silent) throw new BackupSyncError("unreachable");
  if (left) throw new BackupSyncError("incomplete");
  if (
    failed ||
    rows.some(({ id }) => {
      const vault = latest.get(id);
      // A member with a restricted view sends nothing, so nothing is confirmed.
      return !vault || (!isLimitedVault(id) && (vault.lastPushAt ?? 0) < started);
    })
  )
    throw new BackupSyncError("unchecked");
}
