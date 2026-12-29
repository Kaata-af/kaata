import type { SQLiteTx } from "./db-tx";
import type { EntryAmendedEvent, EntryCreatedEvent, EntryDeletedEvent, LedgerEvent } from "./events";
import { compareHLC } from "./hlc";

type TallyEvent = EntryCreatedEvent | EntryAmendedEvent | EntryDeletedEvent;
export type DeletedTally = {
  amountAfn: number;
  type: EntryCreatedEvent["payload"]["type"];
  currency: string;
  note: string | null;
  occurredAtMs: number;
  receiptMethod: NonNullable<EntryCreatedEvent["payload"]["receipt_method"]> | null;
  editedByAccountId: string | null;
  editedAtMs: number | null;
  deletedByAccountId: string | null;
  deletedAtMs: number;
};

/** Caller supplies only admitted events visible for one private tally. */
export function foldDeletedTally(events: readonly TallyEvent[], legacyCurrency: string): DeletedTally | null {
  const ordered = [...events].sort((a, b) => compareHLC(a.hlc, b.hlc) || a.event_id.localeCompare(b.event_id));
  const create = ordered.find((event) => event.event_type === "entry_created");
  if (!create || create.payload.transfer_id || create.payload.hawala_id || create.payload.bill_balance) return null;
  let currency = create.payload.currency ?? legacyCurrency;
  const originalCurrency = currency;
  let currencyWasAmended = false;
  let { type, amount_afn: amountAfn, note, occurred_at_ms: occurredAtMs } = create.payload;
  let receiptMethod = create.payload.receipt_method ?? null;
  let editedByAccountId: string | null = null;
  let editedAtMs: number | null = null;
  for (const event of ordered.slice(ordered.indexOf(create) + 1)) {
    if (event.event_type === "entry_deleted") {
      if (event.payload.bill_balance || event.payload.entry_move_id) return null;
      return { amountAfn, type, currency, note, occurredAtMs, receiptMethod,
        editedByAccountId, editedAtMs, deletedByAccountId: event.actor_account_id ?? null, deletedAtMs: event.hlc.pms };
    }
    if (event.event_type !== "entry_amended" || event.payload.bill_balance) continue;
    const change = event.payload.changes;
    if (change.amount_afn != null) {
      amountAfn = change.amount_afn;
      if (change.currency) currencyWasAmended = true;
      currency = change.currency ?? (currencyWasAmended ? originalCurrency : currency);
    }
    if (change.type != null) type = change.type;
    if (change.note !== undefined) note = change.note;
    if (change.occurred_at_ms != null) occurredAtMs = change.occurred_at_ms;
    if (change.receipt_method !== undefined) receiptMethod = change.receipt_method;
    if (change.amount_afn != null || change.type != null || change.note !== undefined ||
      change.occurred_at_ms != null || change.receipt_method !== undefined) {
      editedByAccountId = event.actor_account_id ?? null;
      editedAtMs = event.hlc.pms;
    }
  }
  return null;
}

export async function readAdmittedDeletion(
  tx: SQLiteTx, vaultId: string, id: string, legacyCurrency: string, incoming?: TallyEvent,
): Promise<DeletedTally | null> {
  const rows = await tx.getAllAsync<{
    event_type: TallyEvent["event_type"]; event_id: string; actor_account_id: string | null;
    hlc_physical_ms: number; hlc_logical: number; hlc_device_id: string; payload_json: string;
  }>(
    `SELECT event_type,event_id,actor_account_id,hlc_physical_ms,hlc_logical,hlc_device_id,payload_json
       FROM event_log WHERE vault_id=? AND target_id=? AND event_id<>?
         AND event_type IN ('entry_created','entry_amended','entry_deleted')
         AND applied_at IS NOT NULL AND rejected_at IS NULL AND tombstone_reason IS NULL`,
    vaultId, id, incoming?.event_id ?? "",
  );
  const events = rows.map((row) => ({
    event_type: row.event_type, event_id: row.event_id, actor_account_id: row.actor_account_id,
    payload: JSON.parse(row.payload_json),
    hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
  }) as TallyEvent);
  if (incoming) events.push(incoming);
  return foldDeletedTally(events, legacyCurrency);
}

/** Update the tombstone's display fields without changing its contribution. */
export async function reconcileDeletedTally(tx: SQLiteTx, event: LedgerEvent): Promise<void> {
  if (!event.vault_id || (event.event_type !== "entry_amended" && event.event_type !== "entry_deleted") ||
    event.payload.bill_balance) return;
  const row = await tx.getFirstAsync<{ currency: string }>(
    `SELECT COALESCE(v.legacy_currency,v.currency,'AFN') AS currency FROM entries e
       JOIN vaults v ON v.id=e.vault_id WHERE e.vault_id=? AND e.id=? AND e.is_deleted=1
         AND e.transfer_id IS NULL AND e.hawala_id IS NULL`, event.vault_id, event.target_id,
  );
  if (!row) return;
  // A switched book's current tombstone already has the snapshot unit.
  // Folding the original creation here would put the pre-switch value back.
  if (await tx.getFirstAsync("SELECT 1 FROM app_meta WHERE key=?", "rial_version:" + event.vault_id)) return;
  const last = await readAdmittedDeletion(tx, event.vault_id, event.target_id, row.currency, event);
  if (!last) return;
  await tx.runAsync(
    `UPDATE entries SET amount_afn=?,type=?,currency=?,note=?,created_at=?,receipt_method=?
      WHERE vault_id=? AND id=? AND is_deleted=1`,
    last.amountAfn, last.type, last.currency, last.note, last.occurredAtMs, last.receiptMethod,
    event.vault_id, event.target_id,
  );
}
