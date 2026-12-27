import * as Network from "expo-network";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "./auth";
import { unansweredCash } from "./cash-book-store";
import { getAppMeta } from "./db";
import { listLocalBackups } from "./db-backup";
import { getDb, getSessionAccountIdSync } from "./db-tx";
import { resolveAccountIdCandidates } from "./effective-account";
import { retryHawalas } from "./hawala-sync";
import type { PersonalCloudProviderId, PersonalCloudStatus } from "./personal-cloud-backup";
import { syncOnce } from "./sync";
import { syncTab } from "./tabs/sync";
import { syncTransactions } from "./transaction-sync";

type CloudVault = { id: string; name: string; lastPushAt: number | null; pending: boolean };
type CloudVaultRow = Omit<CloudVault, "pending"> & {
  pending: number;
  lastPullAt: number | null;
  transactionsPending: number;
  cashPending: number;
  /** Something a sync from here can't finish: a file on its way, or a hawala
   *  that only another account may send. */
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
  constructor(readonly code: "offline" | "incomplete") {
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

/** Bad internet comes and goes. Only a copy this old makes it a problem. */
const OLD_COPY_MS = 24 * 60 * 60_000;
const PASSING_ERRORS = new Set<PersonalCloudStatus["error"]>([
  "offline",
  "providerFailed",
  "busy",
  "sessionChanged",
  "ownershipUnavailable",
  "empty",
  "noOwnedVaults",
]);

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
              (EXISTS (SELECT 1 FROM tally_media_outbox m WHERE m.vault_id=v.id
                       AND m.account_id IN ('',?))
               OR EXISTS (SELECT 1 FROM hawala_outbox h WHERE h.vault_id=v.id)) AS onlyHere,
              COALESCE((SELECT m.role='owner' AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
                          FROM vault_members_mirror m JOIN mine a ON a.account_id=m.account_id
                         WHERE m.vault_id=v.id ORDER BY m.account_id=? DESC LIMIT 1), 1) AS owned,
              (EXISTS (SELECT 1 FROM event_log e WHERE e.vault_id=v.id AND e.server_acked_at IS NULL
                         AND e.tombstone_reason IS NULL)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_outbox o ON o.tab_id=t.tab_id AND o.vault_id=t.vault_id
                           WHERE t.vault_id=v.id)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_failed_ops f ON f.tab_id=t.tab_id AND f.vault_id=t.vault_id
                           WHERE t.vault_id=v.id AND json_extract(f.payload,'$._kaata_dismissed') IS NULL
                             AND (f.op NOT IN ('append','proposal') OR
                               COALESCE(json_extract(f.payload,'$._local.account_id'),json_extract(f.payload,'$.account_id'))=?))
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
    const failing =
      error !== undefined &&
      (!PASSING_ERRORS.has(error) || (at !== undefined && Date.now() - at > OLD_COPY_MS));
    const state = error === "reconnect" ? "paused" : failing ? "failing"
      : !at ? "waiting" : pending || changed ? "pending" : "saved";
    copies.push({ id, state, at });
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
  const rows = (await cloudVaults(session)).filter((vault) => !vault.archived || vault.pending);
  if (rows.length === 0) return;
  const started = Date.now();
  let failed = false;
  retryHawalas();
  for (const vault of rows) {
    await applyForCurrentSession(session, async () => {});
    try {
      const result = await syncOnce({ vaultId: vault.id });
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
    } catch {
      failed = true;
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
  const latest = new Map((await cloudVaults(session)).map((vault) => [vault.id, vault]));
  if (
    failed ||
    [...latest.values()].some((vault) => vault.pending) ||
    rows.some(({ id }) => {
      const vault = latest.get(id);
      return !vault || vault.pending !== 0 || (vault.lastPushAt ?? 0) < started;
    })
  )
    throw new BackupSyncError("incomplete");
}
