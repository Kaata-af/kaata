import type { SQLiteTx } from "./db-tx";
import { transactionUUID } from "./transaction-model";
import { toMinorUnits } from "./money";

// An older phone can have a locally edited or deleted projection even
// though the server refused that edit. Keep its signed intent for audit,
// restore the accepted creation and retire only those impossible retries.
type Baseline = {
  event_id: string;
  payload: {
    hawala_id: string;
    entry_id: string;
    relationship_id: string;
    transfer_id?: string;
    transfer_side?: string;
    type: "debt" | "payment";
    currency: string;
    amount_afn: number;
    note: string;
    occurred_at_ms: number;
  };
};

export const recoveryKey = (vault: string) => "hawala_recovery:" + vault;

export async function needsHawalaRecovery(db: SQLiteTx, vault: string) {
  return (
    (
      await db.getFirstAsync<{ value: string }>(
        "SELECT value FROM app_meta WHERE key=?",
        recoveryKey(vault),
      )
    )?.value === "pending"
  );
}

// Called in a transaction, either at migration (acknowledged creations)
// or on the first upgraded pull (rows seeded by an older cloud snapshot).
export async function recoverHawalaTallies(
  db: SQLiteTx,
  vault: string,
  rows: unknown,
  fromLog = false,
) {
  if (!Array.isArray(rows)) throw new Error("Invalid hawala recovery");
  let changed = 0;
  const seen = new Set<string>();
  for (const row of rows as Baseline[]) {
    const p = row?.payload;
    if (
      !p ||
      ![row.event_id, p.entry_id, p.hawala_id, p.relationship_id].every(
        (s) => typeof s === "string" && transactionUUID.test(s),
      ) ||
      !/^[A-Z]{3}$/.test(p.currency) ||
      !Number.isSafeInteger(p.occurred_at_ms) ||
      p.occurred_at_ms <= 0 ||
      (p.type !== "debt" && p.type !== "payment") ||
      typeof p.note !== "string" ||
      typeof p.amount_afn !== "number" ||
      toMinorUnits(p.amount_afn) <= 0 ||
      seen.has(p.entry_id)
    )
      throw new Error("Invalid hawala tally");
    seen.add(p.entry_id);
    const previous = await db.getFirstAsync<{
      hawala_id: string | null;
      transfer_id: string | null;
    }>(
      "SELECT hawala_id,transfer_id FROM entries WHERE id=? AND vault_id=? AND relationship_id=?",
      p.entry_id,
      vault,
      p.relationship_id,
    );
    if (!previous || (previous.hawala_id && !fromLog)) continue;
    // A phone from before transfers could still edit or delete one side of a hawala
    // between two customers. Migration 059 then didn't find its link any more.
    const lost =
      !previous.transfer_id &&
      !!p.transfer_id &&
      (p.transfer_side === "from" || p.transfer_side === "to");
    if (
      (previous.hawala_id && previous.hawala_id !== p.hawala_id) ||
      (!lost && (previous.transfer_id ?? null) !== (p.transfer_id ?? null))
    )
      throw new Error("Hawala link mismatch");
    if (previous.transfer_id) {
      // Paired transfers were already immutable even on pre-journal phones.
      await db.runAsync(
        "UPDATE entries SET hawala_id=?,receipt_method=NULL WHERE vault_id=? AND id=?",
        p.hawala_id,
        vault,
        p.entry_id,
      );
    } else {
      await db.runAsync(
        `UPDATE entries SET hawala_id=?, ${lost ? "transfer_id=?, transfer_side=?, " : ""}amount_afn=?, type=?, currency=?, note=?,
        created_at=?, receipt_method=NULL, original_currency=NULL, current_event_id=?,
        field_hlcs=CASE WHEN json_valid(field_hlcs) THEN json_remove(field_hlcs,'$.bill_balance') ELSE field_hlcs END,
        deleted_at=NULL,is_deleted=0 WHERE vault_id=? AND id=?`,
        p.hawala_id,
        ...(lost ? [p.transfer_id!, p.transfer_side!] : []),
        p.amount_afn,
        p.type,
        p.currency,
        p.note,
        p.occurred_at_ms,
        row.event_id,
        vault,
        p.entry_id,
      );
    }
    await db.runAsync(
      `UPDATE event_log SET rejected_at=?, applied_at=NULL, last_reject_reason='transfer_immutable'
      WHERE vault_id=? AND target_id=? AND event_type IN ('entry_amended','entry_deleted')
        AND server_acked_at IS NULL AND rejected_at IS NULL`,
      Date.now(),
      vault,
      p.entry_id,
    );
    await db.runAsync(
      `UPDATE credit_admission_intents SET status='refused',reason='transfer_immutable'
      WHERE vault_id=? AND event_id IN (SELECT event_id FROM event_log WHERE vault_id=? AND target_id=?
        AND last_reject_reason='transfer_immutable' AND rejected_at IS NOT NULL)`,
      vault,
      vault,
      p.entry_id,
    );
    await db.runAsync(
      "DELETE FROM book_cashbook WHERE vault_id=? AND kind='private' AND id=?",
      vault,
      p.entry_id,
    );
    changed++;
  }
  if (!fromLog) await db.runAsync("DELETE FROM app_meta WHERE key=?", recoveryKey(vault));
  return changed;
}
