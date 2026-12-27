import type { WebLedger } from "./web-ledger";
import { limitedWebBook } from "./web-visibility";

export type WebDeletedTally = {
  amount: string;
  currency: string;
  type: "debt" | "payment";
  note: string | null;
  occurredAtMs: number;
  receiptMethod: string | null;
  editedByAccountId: string | null;
  editedAtMs: number | null;
  deletedByAccountId: string | null;
  deletedAtMs: number;
};

/** The server includes the evidence only on visible, ordinary private rows. */
export function readWebDeletedTally(ledger: WebLedger, id: string): WebDeletedTally | null {
  if (limitedWebBook(ledger)) return null;
  const row = ledger.entries.find((entry) => entry.id === id);
  if (!row?.is_deleted || row.transfer_id || row.hawala_id || row.bill_balance) return null;
  const evidence = (row as typeof row & { deletion_history?: {
    edited_by_account_id: string | null;
    edited_at_ms: number | null;
    deleted_by_account_id: string | null;
    deleted_at_ms: number;
  } }).deletion_history;
  if (!evidence || !Number.isSafeInteger(evidence.deleted_at_ms) || evidence.deleted_at_ms <= 0) return null;
  return {
    amount: row.amount_afn, currency: row.currency, type: row.type, note: row.note,
    occurredAtMs: row.created_at, receiptMethod: row.receipt_method ?? null,
    editedByAccountId: evidence.edited_by_account_id, editedAtMs: evidence.edited_at_ms,
    deletedByAccountId: evidence.deleted_by_account_id, deletedAtMs: evidence.deleted_at_ms,
  };
}
