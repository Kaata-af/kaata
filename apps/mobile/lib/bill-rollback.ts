import type { SQLiteTx } from "./db-tx";
import type { TransactionState } from "./transaction-model";

// Restore only the draft bearing this exact local clock. A racing ledger
// pull may already have replaced it, in which case its version must win.
export async function rollbackBillPreview(
  db: Pick<SQLiteTx, "runAsync">,
  vault: string,
  state: TransactionState,
) {
  const post = state.pending?.posting;
  if (!post || post.deferred) return false;
  const { pms, l, did } = post.hlc;
  const match = `vault_id=? AND id=? AND relationship_id=? AND json_extract(field_hlcs,'$.bill_pending')=json(?)`;
  const args = [vault, post.entry, post.relationship, JSON.stringify({ pms, l, did })] as const;
  if (post.type === "entry_created") {
    const removed = await db.runAsync(
      "DELETE FROM entries WHERE " + match + " AND current_event_id=?",
      ...args,
      state.pending!.mutation_id,
    );
    return removed.changes === 1;
  }
  const original = state.confirmed;
  if (
    !original?.bill?.entry_id ||
    original.bill.entry_id !== post.entry ||
    original.bill.relationship_id !== post.relationship
  )
    return false;
  const result = await db.runAsync(
    `UPDATE entries SET field_hlcs=json_remove(field_hlcs,'$.bill_pending'),
    amount_afn=?,created_at=?,is_deleted=0,deleted_at=NULL WHERE ` + match,
    (original.amount_minor - original.bill.paid_minor) / 100,
    Date.parse(original.date + "T12:00:00Z"),
    ...args,
  );
  return result.changes === 1;
}
