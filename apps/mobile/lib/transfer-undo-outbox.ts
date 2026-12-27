import { revertRefusedClerkTally } from "./credit-admission";
import type { SQLiteTx } from "./db-tx";
import { transferUndoId } from "./entry-correction-ids";

export async function transferOriginalConfirmed(tx: SQLiteTx, vault: string, original: string): Promise<boolean> {
  const confirmed = await tx.getFirstAsync<{ n: number }>(
    `SELECT COUNT(DISTINCT json_extract(payload_json,'$.transfer_side')) AS n FROM event_log
      WHERE vault_id=? AND event_type='entry_created' AND server_acked_at IS NOT NULL
        AND rejected_at IS NULL AND tombstone_reason IS NULL
        AND json_extract(payload_json,'$.transfer_id')=? AND json_extract(payload_json,'$.transfer_side') IN ('from','to')`,
    vault, original,
  );
  return confirmed?.n === 2;
}

export async function refuseDependentTransferUndo(tx: SQLiteTx, vault: string, original: string, reason: string, now: number) {
  const undo = transferUndoId(original);
  if (!undo) return false;
  const events = await tx.getAllAsync<{ event_id: string; server_acked_at: number | null; rejected_at: number | null }>(
    `SELECT event_id,server_acked_at,rejected_at FROM event_log WHERE vault_id=? AND event_type='entry_created'
      AND origin='local' AND json_extract(payload_json,'$.transfer_id')=?
      AND json_extract(payload_json,'$.transfer_undo_of')=?`,
    vault, undo, original,
  );
  if (events.some((event) => event.server_acked_at != null)) return false;
  let changed = false;
  for (const event of events) {
    if (event.rejected_at != null) continue;
    if (!(await revertRefusedClerkTally(tx, event.event_id, reason, now)))
      throw new Error("Missing transfer reversal evidence");
    changed = true;
  }
  return changed;
}
