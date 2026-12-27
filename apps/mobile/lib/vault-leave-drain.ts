import { getDb } from "./db-tx";
import { finalizeDeletionUndoForVault } from "./deletion-undo";

const LEAVE_DRAIN_MS = 3000;

async function waiting(vaultId: string, accounts: readonly string[], refusedSince: number | null = null) {
  const db = await getDb();
  return await db.getFirstAsync<{ entries: number; shared: number; books: number }>(
    `WITH owners AS (SELECT value FROM json_each(?))
     SELECT
       (SELECT COUNT(DISTINCT COALESCE(target_id,event_id)) FROM event_log WHERE vault_id=?
         AND server_acked_at IS NULL AND (rejected_at IS NULL OR rejected_at>=?) AND tombstone_reason IS NULL
         AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled','tally_note_added','tally_note_removed')
         AND (actor_account_id IS NULL OR actor_account_id='' OR actor_account_id IN (SELECT value FROM owners))) AS entries,
       (SELECT COUNT(*) FROM tab_outbox WHERE vault_id=? AND op NOT IN ('label','close')
         AND (COALESCE(json_extract(payload,'$.account_id'),json_extract(payload,'$._local.account_id')) IS NULL
           OR COALESCE(json_extract(payload,'$.account_id'),json_extract(payload,'$._local.account_id')) IN (SELECT value FROM owners))) AS shared,
       ((SELECT COUNT(*) FROM book_transactions WHERE vault_id=? AND (pending IS NOT NULL OR sending IS NOT NULL)
         AND (account_id='' OR account_id IN (SELECT value FROM owners)))
       +(SELECT COUNT(*) FROM book_cashbook WHERE vault_id=? AND (pending IS NOT NULL OR sending IS NOT NULL)
         AND (account_id='' OR account_id IN (SELECT value FROM owners)))
       +(SELECT COUNT(*) FROM book_inventory WHERE vault_id=? AND (pending IS NOT NULL OR sending IS NOT NULL)
         AND (account_id='' OR account_id IN (SELECT value FROM owners)))) AS books`,
    JSON.stringify(accounts), vaultId, refusedSince, vaultId, vaultId, vaultId, vaultId,
  );
}

export async function drainBeforeLeavingVault(vaultId: string, accounts: readonly string[], confirmedPendingCount?: number) {
  await finalizeDeletionUndoForVault(vaultId);
  const total = (state: Awaited<ReturnType<typeof waiting>>) => state ? state.entries + state.shared + state.books : 0;
  const first = await waiting(vaultId, accounts);
  if (!first || total(first) === 0 ||
    (confirmedPendingCount != null && Number.isSafeInteger(confirmedPendingCount) && total(first) <= confirmedPendingCount))
    return 0;

  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = (async () => {
    const work: Promise<unknown>[] = [];
    if (first.entries) work.push(import("./sync/push").then(({ pushEvents }) => pushEvents(vaultId)));
    if (first.shared) work.push((async () => {
      const { syncTab } = await import("./tabs/sync");
      const db = await getDb();
      const tabs = await db.getAllAsync<{ tab_id: string }>("SELECT DISTINCT tab_id FROM tab_outbox WHERE vault_id=?", vaultId);
      for (const { tab_id } of tabs) await syncTab(tab_id, vaultId);
    })());
    if (first.books) work.push(import("./transaction-sync").then(({ syncTransactions }) => syncTransactions(vaultId, true, true)));
    await Promise.allSettled(work);
  })();
  try {
    await Promise.race([attempt, new Promise<void>((resolve) => { timer = setTimeout(resolve, LEAVE_DRAIN_MS); })]);
  } finally {
    clearTimeout(timer);
  }
  return total(await waiting(vaultId, accounts, started));
}
