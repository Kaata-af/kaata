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

/** Where the active Kaata is saved besides this phone. */
export type KaataSafety =
  | { kind: "cloud"; at: number }
  | { kind: "waiting" }
  | { kind: "personal"; at: number; destination: PersonalCloudProviderId }
  | { kind: "personalWaiting" }
  | { kind: "personalPaused" }
  | { kind: "signedOut" }
  | { kind: "phone" };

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
                       AND m.account_id IN ('',?) AND m.blocked=0)
               OR EXISTS (SELECT 1 FROM hawala_outbox h WHERE h.vault_id=v.id)) AS onlyHere,
              (EXISTS (SELECT 1 FROM event_log e WHERE e.vault_id=v.id AND e.server_acked_at IS NULL
                         AND e.tombstone_reason IS NULL)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_outbox o ON o.tab_id=t.tab_id AND o.vault_id=t.vault_id
                           WHERE t.vault_id=v.id)
               OR EXISTS (SELECT 1 FROM tab_links t JOIN tab_failed_ops f ON f.tab_id=t.tab_id AND f.vault_id=t.vault_id
                           WHERE t.vault_id=v.id)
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
      only,
      only,
    );
    // A refused or conflicting transaction still needs review on this phone.
    // A successful tally push alone cannot make its backup complete.
    return rows.map((row) => ({
      ...row,
      pending: row.pending || row.transactionsPending || row.cashPending,
    }));
  });
}

/** Null when it can't be told, so Home says nothing rather than a guess. */
export async function readKaataSafety(vaultId: string): Promise<KaataSafety | null> {
  const session = await captureCurrentSession();
  if (session.jwt && session.accountId) {
    if (session.accountId !== getSessionAccountIdSync()) return null;
    const vault = (await cloudVaults(session, vaultId))[0];
    if (!vault) return null;
    // Members who only read never send anything. With nothing waiting here,
    // the last time this phone heard from the server counts just as well.
    const at = Math.max(vault.lastPushAt ?? 0, vault.lastPullAt ?? 0);
    return vault.pending || vault.onlyHere || !at ? { kind: "waiting" } : { kind: "cloud", at };
  }
  // Signing out keeps the accounts here, but nothing new leaves this phone. A
  // copy from before the account doesn't change that.
  if (await getAppMeta("account_id")) return { kind: "signedOut" };
  const { readPersonalCloudBackupStatuses } = await import("./personal-cloud-backup");
  const personal = Object.entries(await readPersonalCloudBackupStatuses()) as [
    PersonalCloudProviderId,
    PersonalCloudStatus,
  ][];
  const saved = personal
    .filter(([, status]) => status.savedAt && !status.pending)
    .sort(([, a], [, b]) => b.savedAt! - a.savedAt!)[0];
  if (personal.length && personal.every(([, status]) => status.error === "reconnect"))
    return { kind: "personalPaused" };
  if (saved) return { kind: "personal", at: saved[1].savedAt!, destination: saved[0] };
  return { kind: personal.length ? "personalWaiting" : "phone" };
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
    rows.some(({ id }) => {
      const vault = latest.get(id);
      return !vault || vault.pending !== 0 || (vault.lastPushAt ?? 0) < started;
    })
  )
    throw new BackupSyncError("incomplete");
}
