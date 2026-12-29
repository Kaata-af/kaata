import type { SQLiteTx } from "./db-tx";
import type { LedgerEvent } from "./events";

export function entryMoveId(event: LedgerEvent): string | undefined {
  if (event.event_type === "entry_created" || event.event_type === "entry_deleted")
    return event.payload?.entry_move_id;
}

export function validEntryMovePair(remove: LedgerEvent, replace: LedgerEvent): boolean {
  return remove.event_type === "entry_deleted" && replace.event_type === "entry_created" &&
    remove.payload?.entry_move_id === remove.event_id && replace.payload?.entry_move_id === remove.event_id &&
    !!remove.payload.move_before && !remove.payload.bill_balance && !replace.payload.bill_balance &&
    !replace.payload.transfer_id && !replace.payload.hawala_id && remove.vault_id === replace.vault_id &&
    remove.device_id === replace.device_id && remove.target_id !== replace.target_id &&
    (remove.relationship_id !== replace.relationship_id || remove.payload.record_again === true) &&
    replace.payload.entry_id === replace.target_id &&
    replace.payload.relationship_id === replace.relationship_id;
}

export function recordAgainStockKey(moveId: string) { return `entry_record_again_stock:${moveId}`; }

/** Called in the same transaction as authenticated acknowledgement. */
export async function keepEntryMoveMedia(tx: SQLiteTx, vault: string, moveId: string) {
  const pair = await tx.getFirstAsync<{ source: string; replacement: string }>(
    `SELECT d.target_id AS source,c.target_id AS replacement FROM event_log d JOIN event_log c
     ON c.vault_id=d.vault_id AND c.event_type='entry_created' AND json_extract(c.payload_json,'$.entry_move_id')=d.event_id
     WHERE d.event_id=? AND d.vault_id=? AND d.event_type='entry_deleted'
       AND json_extract(d.payload_json,'$.entry_move_id')=d.event_id
       AND d.server_acked_at IS NOT NULL AND c.server_acked_at IS NOT NULL`, moveId, vault,
  );
  if (!pair) return;
  await tx.runAsync("UPDATE tally_media_outbox SET entry_id=? WHERE vault_id=? AND scope='private' AND entry_id=?",
    pair.replacement, vault, pair.source);
  await tx.runAsync("DELETE FROM app_meta WHERE key=?", recordAgainStockKey(moveId));
}

export async function hasPendingEntryMove(tx: SQLiteTx, vaultId: string | null, entryId: string) {
  return !!await tx.getFirstAsync(
    `SELECT 1 FROM event_log WHERE target_id=? AND vault_id=? AND origin='local'
      AND event_type IN ('entry_created','entry_deleted') AND server_acked_at IS NULL AND rejected_at IS NULL
      AND json_extract(payload_json,'$.entry_move_id') IS NOT NULL LIMIT 1`, entryId, vaultId,
  );
}

export async function hasPendingMoveForRelationship(tx: SQLiteTx, vaultId: string | null, relationshipId: string | null) {
  return !!await tx.getFirstAsync(
    `SELECT 1 FROM event_log WHERE vault_id=? AND relationship_id=? AND origin='local'
      AND event_type IN ('entry_created','entry_deleted') AND server_acked_at IS NULL AND rejected_at IS NULL
      AND json_extract(payload_json,'$.entry_move_id') IS NOT NULL LIMIT 1`, vaultId, relationshipId,
  );
}

export class PendingEntryMoveError extends Error {
  readonly reason = "pending" as const;
}

/** The caller owns the isolated writer transaction. Preserve edits received for
 * the source by rebuilding it from the lawful journal and its before-image. */
export async function revertEntryMove(tx: SQLiteTx, vaultId: string, moveId: string, reason: string, now: number) {
  const rows = await tx.getAllAsync<{ event_id: string; event_type: string; rejected_at: number | null; server_acked_at: number | null; applied_at: number | null }>(
    `SELECT event_id,event_type,rejected_at,server_acked_at,applied_at FROM event_log
      WHERE vault_id=? AND origin='local' AND event_type IN ('entry_created','entry_deleted')
      AND json_extract(payload_json,'$.entry_move_id')=? ORDER BY event_type`, vaultId, moveId,
  );
  if (rows.some((row) => row.server_acked_at != null)) return;
  if (rows.length !== 2) throw new Error("Cannot restore an incomplete customer move");
  const { revertRefusedClerkTally } = await import("./credit-admission");
  for (const row of rows) {
    if (row.rejected_at != null) continue;
    if (row.applied_at == null && row.event_type === "entry_deleted") {
      await tx.runAsync("UPDATE event_log SET rejected_at=?,last_reject_reason=? WHERE event_id=?", now, reason, row.event_id);
      await tx.runAsync("UPDATE credit_admission_intents SET status='refused',reason=? WHERE event_id=?", reason, row.event_id);
      continue;
    }
    if (!(await revertRefusedClerkTally(tx, row.event_id, reason, now)))
      throw new Error("Cannot restore a refused customer move");
  }
}

export async function pendingMoveDisplacedByDeletion(tx: SQLiteTx, deletion: LedgerEvent) {
  if (deletion.event_type !== "entry_deleted" || deletion.server_acked_at == null || !deletion.vault_id) return null;
  const competitor = await tx.getFirstAsync<{ move_id: string }>(
    `SELECT json_extract(payload_json,'$.entry_move_id') AS move_id FROM event_log
      WHERE vault_id=? AND target_id=? AND origin='local' AND event_type='entry_deleted'
      AND event_id<>? AND server_acked_at IS NULL AND rejected_at IS NULL
      AND json_extract(payload_json,'$.entry_move_id')=event_id LIMIT 1`, deletion.vault_id, deletion.target_id, deletion.event_id,
  );
  return competitor ? { vaultId: deletion.vault_id, moveId: competitor.move_id } : null;
}
