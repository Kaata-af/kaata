import { getAccountIdSync, getActiveVaultIdSyncMaybe, type SQLiteTx } from "../db-tx";
import { TabApiError } from "./errors";
import type { LocalAppend, TabLink, TabReplacement } from "./types";
import { wireToMinor } from "./wire";

/** Called inside the same ledger write transaction as the dispatch claim.
 * Keep the original append id, queue position and local evidence. Never
 * rewrite an uncertain append, even when the network response was lost. */
export async function changeWaitingTally(
  db: SQLiteTx, link: TabLink, entryId: string, requestId: string, account: string,
  action: "remove" | "replace" | "withdraw", replacement: TabReplacement | null,
): Promise<boolean> {
  if (getActiveVaultIdSyncMaybe() !== link.vault_id || getAccountIdSync() !== account) return false;
  const bound = await db.getFirstAsync<{ closed_at: number | null }>(
    `SELECT closed_at FROM tab_links WHERE tab_id=? AND vault_id=? AND role=? AND relationship_id=?
       AND currency=? AND recording_mode=? AND group_id IS ?`,
    link.tab_id, link.vault_id, link.role, link.relationship_id, link.currency,
    link.recording_mode ?? "review", link.group_id ?? null,
  );
  if (!bound) return false;
  if (action === "withdraw") {
    const cancelled = await db.runAsync(
      `DELETE FROM tab_outbox WHERE op='proposal' AND tab_id=? AND vault_id=?
        AND json_extract(payload,'$.direct') IN ('replace','remove')
        AND json_extract(payload,'$.request_id')=? AND json_extract(payload,'$.entry_id')=?
        AND json_extract(payload,'$.account_id')=? AND json_extract(payload,'$.role')=?
        AND json_extract(payload,'$.dispatched') IS NULL`,
      link.tab_id, link.vault_id, requestId, entryId, account, link.role,
    );
    if (cancelled.changes) return true;
  } else if (bound.closed_at != null) throw new TabApiError(409, "tab_closed", "Account closed");
  const queued = await db.getFirstAsync<{ payload: string }>(
    `SELECT o.payload FROM tab_outbox o JOIN tab_entries e ON e.tab_id=o.tab_id AND e.id=o.id
     WHERE o.id=? AND o.tab_id=? AND o.vault_id=? AND o.op='append' AND o.attempts=0
       AND e.local_pending=1 AND e.rev=0 AND e.created_by=? AND e.voided_by_entry_id IS NULL`,
    entryId, link.tab_id, link.vault_id, link.role,
  );
  if (!queued) return false;
  const original: LocalAppend = JSON.parse(queued.payload);
  const { id, _local, amount, direction, occurred_at_ms, note } = original;
  if (id !== entryId || !_local || _local.immutable || _local.dispatched || _local.account_id !== account || _local.role !== link.role) return false;
  if (action === "withdraw" && _local.edit?.request_id !== requestId) return false;
  if (action !== "withdraw" && _local.edit) {
    if (action === "replace" && _local.edit.request_id === requestId && replacement &&
        amount === replacement.amount && direction === replacement.direction &&
        occurred_at_ms === replacement.occurred_at_ms && note === replacement.note) return true;
    throw new TabApiError(409, "correction_conflict", "A change is already waiting");
  }
  if (action !== "withdraw" && await db.getFirstAsync(
    `SELECT 1 FROM book_inventory WHERE vault_id=? AND kind='shared' AND id=? AND
      (json_array_length(pending,'$.stock')>0 OR json_array_length(confirmed,'$.stock')>0
       OR json_array_length(sending,'$.stock')>0)`, link.vault_id, entryId,
  )) throw new TabApiError(409, "correction_stock", "This tally has stock");
  if (action === "remove") {
    await db.runAsync("DELETE FROM book_cashbook WHERE vault_id=? AND kind='shared' AND id=? AND confirmed IS NULL",
      link.vault_id, entryId);
    await db.runAsync("DELETE FROM tab_outbox WHERE id=? AND payload=?", entryId, queued.payload);
    await db.runAsync("DELETE FROM tab_entries WHERE tab_id=? AND id=? AND local_pending=1", link.tab_id, entryId);
    await db.runAsync("DELETE FROM tally_media_outbox WHERE vault_id=? AND scope='shared' AND entry_id=?",
      link.vault_id, entryId);
  } else {
    if (original.receipt_method || (action === "replace" && await db.getFirstAsync(
      "SELECT 1 FROM book_cashbook WHERE vault_id=? AND kind='shared' AND id=?",
      link.vault_id, entryId,
    ))) throw new TabApiError(409, "correction_cash", "This tally has a cash mark");
    const terms = action === "withdraw" ? _local.edit!.previous : replacement!;
    if (action === "withdraw") delete _local.edit;
    else _local.edit = { request_id: requestId, previous: { amount, direction, occurred_at_ms, note } };
    await db.runAsync("UPDATE tab_outbox SET payload=? WHERE id=? AND payload=?",
      JSON.stringify({ ...original, ...terms }), entryId, queued.payload);
    await db.runAsync(
      "UPDATE tab_entries SET amount_minor=?, direction=?, occurred_at=?, note=? WHERE tab_id=? AND id=?",
      wireToMinor(terms.amount), terms.direction, terms.occurred_at_ms, terms.note, link.tab_id, entryId,
    );
  }
  return true;
}
