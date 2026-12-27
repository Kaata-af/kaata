import { getAccountIdSync, getAppMetaInTx, getInstallIdSync, setAppMetaInTx, withIsolatedLedgerWrite, type SQLiteTx } from "./db-tx";
import type { EntryCreatedEvent, LedgerEvent } from "./events";
import { canonicalizeEvent, verifyEventSignature } from "./event-sig";
import { pendingMovesFrom } from "./credit-admission";
import { revertEntryMove } from "./entry-move-pair";
import { resumeRecurringUndo } from "./deletion-undo-state";
import { isPrivateRecurringTally } from "./entry-correction-ids";
import { applyEventMutex } from "./projection";
import { applyEntryAmended, applyEntryCreated, applyEntryDeleted } from "./projection/entries";
import { checkRoleForEvent } from "./projection/role-gate";
import type { RecurringTallyConflict, TallyVersion } from "./recurring-tally-conflict-types";

export const RECURRING_PULL_PREFIX = "recurring_tally_pull:";
export { isRecurringTallyId } from "./entry-correction-ids";

type Stored = Omit<LedgerEvent, "hlc" | "payload"> & {
  hlc_physical_ms: number;
  hlc_logical: number;
  hlc_device_id: string;
  payload_json: string;
  author_seq: number | null;
  last_reject_reason: string | null;
};

function fromStored(row: Stored): LedgerEvent {
  return { ...row, payload: JSON.parse(row.payload_json),
    hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id } } as LedgerEvent;
}

function isPrivateOccurrence(event: LedgerEvent): event is EntryCreatedEvent {
  return event.event_type === "entry_created" && !!event.payload &&
    isPrivateRecurringTally(event.event_id, event.target_id, event.relationship_id, event.payload);
}

function conflictKey(vault: string, entry: string, install: string, account: string | null) {
  return `recurring_tally_conflict:${vault}:${entry}:${install}:${account ?? ""}`;
}

export async function readRecurringTallyConflictInScope(
  tx: SQLiteTx, vault: string, entry: string, install: string, account: string | null,
): Promise<RecurringTallyConflict | null> {
  const raw = await getAppMetaInTx(tx, conflictKey(vault, entry, install, account));
  return raw ? JSON.parse(raw) as RecurringTallyConflict : null;
}

function version({ payload }: EntryCreatedEvent): TallyVersion {
  return { type: payload.type, amountAfn: payload.amount_afn, currency: payload.currency ?? null,
    note: payload.note, occurredAtMs: payload.occurred_at_ms };
}

/** Stage only a conflicting private occurrence delivered by authenticated pull. */
export async function stageRecurringTallyPull(tx: SQLiteTx, event: LedgerEvent, now: number): Promise<boolean> {
  if (!event.vault_id || !isPrivateOccurrence(event)) return false;
  const row = await tx.getFirstAsync<Stored>("SELECT * FROM event_log WHERE event_id=?", event.event_id);
  if (!row) return false;
  if (row.vault_id !== event.vault_id || row.target_id !== event.target_id || row.event_type !== event.event_type)
    throw new Error("pulled_event_not_stored");
  const incumbent = fromStored(row);
  if (!isPrivateOccurrence(incumbent)) throw new Error("pulled_event_not_stored");
  const localBytes = canonicalizeEvent(incumbent);
  const pullBytes = canonicalizeEvent(event);
  if (event.event_sig_b64 === row.event_sig_b64 && event.signer_device_pubkey === row.signer_device_pubkey &&
    localBytes.length === pullBytes.length && localBytes.every((byte, i) => byte === pullBytes[i])) return false;
  if (!event.event_sig_b64 || !event.signer_device_pubkey ||
    !verifyEventSignature(event, event.event_sig_b64, event.signer_device_pubkey).valid) {
    throw new Error("invalid_recurring_tally_signature");
  }
  const key = `${RECURRING_PULL_PREFIX}${event.vault_id}:${event.event_id}`;
  await setAppMetaInTx(tx, key, JSON.stringify({ ...event, origin: "remote", author_user_id_local_only: "",
    server_acked_at: now, rejected_at: null }));
  return true;
}

/** Install the server envelope and rebuild the same entry in one isolated transaction. */
async function install(tx: SQLiteTx, event: EntryCreatedEvent, key: string, vault: string, acknowledgedAt: number): Promise<boolean> {
  const row = await tx.getFirstAsync<Stored>("SELECT * FROM event_log WHERE event_id=?", event.event_id);
  if (!row || row.vault_id !== vault || row.target_id !== event.target_id || row.event_type !== event.event_type)
    throw new Error("pulled_event_not_stored");
  const gate = await checkRoleForEvent(tx, event);
  if (!gate.ok) {
    if (gate.reason === "unsigned_event" || gate.reason === "bad_signature")
      await tx.runAsync("DELETE FROM app_meta WHERE key=?", key);
    return false;
  }
  if (!(await tx.getFirstAsync("SELECT 1 FROM relationships WHERE id=? AND vault_id=?", event.relationship_id, vault))) return false;
  const incumbent = fromStored(row) as EntryCreatedEvent;
  const attempted = version(incumbent);
  const accepted = version(event);
  const changed = JSON.stringify(attempted) !== JSON.stringify(accepted) || incumbent.relationship_id !== event.relationship_id ||
    (incumbent.payload.receipt_method ?? null) !== (event.payload.receipt_method ?? null);
  const local = row.origin === "local" && row.device_id === getInstallIdSync();
  if (local && changed) {
    const conflict: RecurringTallyConflict = { status: "superseded", reason: "recurring_conflict", entryId: event.target_id, attempted, accepted };
    await setAppMetaInTx(tx, conflictKey(vault, event.target_id, row.device_id,
      row.actor_account_id ?? getAccountIdSync()), JSON.stringify(conflict));
  }

  // The signed move's before-image refers to the superseded posting. Refuse
  // its unpublished replacement atomically, like a server move_before verdict.
  if (changed || incumbent.payload.recorded_at_ms !== event.payload.recorded_at_ms) {
    for (const move of await pendingMovesFrom(tx, vault, event.target_id))
      await revertEntryMove(tx, vault, move.event_id, "entry_move_changed", Date.now());
  }
  const tombstone = await tx.getFirstAsync<{ deleted_at: number | null; updated_at: number; current_event_id: string | null }>(
    "SELECT deleted_at,updated_at,current_event_id FROM entries WHERE vault_id=? AND id=? AND is_deleted=1", vault, event.target_id,
  );

  const { ingestRowInTx } = await import("./projection/ingest-row");
  if (local && row.author_seq != null) {
    const floorKey = `author_seq_floor:${vault}`;
    const floor = Number(await getAppMetaInTx(tx, floorKey));
    if (!Number.isSafeInteger(floor) || row.author_seq >= floor) await setAppMetaInTx(tx, floorKey, String(row.author_seq + 1));
  }
  await tx.runAsync("DELETE FROM event_log WHERE vault_id=? AND event_id=?", vault, event.event_id);
  if (!(await ingestRowInTx(tx, event, acknowledgedAt, acknowledgedAt))) throw new Error("pulled_event_not_stored");
  await tx.runAsync("DELETE FROM credit_admission_intents WHERE vault_id=? AND event_id=?", vault, event.event_id);
  await applyEntryCreated(tx, event);
  if (row.rejected_at != null && row.last_reject_reason === "credit_limit_exceeded" && event.relationship_id)
    await resumeRecurringUndo(tx, vault, event.target_id, event.relationship_id, row.rejected_at, Date.now());
  const mutations = await tx.getAllAsync<Stored>(
    `SELECT * FROM event_log WHERE vault_id=? AND target_id=? AND event_type IN ('entry_amended','entry_deleted')
      AND applied_at IS NOT NULL AND rejected_at IS NULL AND tombstone_reason IS NULL
      ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id,event_id`, vault, event.target_id,
  );
  for (const mutation of mutations) {
    const applied = fromStored(mutation);
    if (applied.server_acked_at == null) {
      const before = await tx.getFirstAsync("SELECT * FROM entries WHERE id=? AND vault_id=?", event.target_id, vault);
      await tx.runAsync("UPDATE credit_mutation_baselines SET row_json=? WHERE event_id=? AND vault_id=?",
        JSON.stringify(before), applied.event_id, vault);
    }
    if (applied.event_type === "entry_amended") await applyEntryAmended(tx, applied);
    if (applied.event_type === "entry_deleted") await applyEntryDeleted(tx, applied);
  }
  // A portable snapshot can contain the deletion even without its envelope.
  if (tombstone && !mutations.some((mutation) => mutation.event_type === "entry_deleted"))
    await tx.runAsync(`UPDATE entries SET is_deleted=1,deleted_at=?,updated_at=?,current_event_id=? WHERE id=? AND vault_id=?`,
      tombstone.deleted_at, tombstone.updated_at, tombstone.current_event_id, event.target_id, vault);
  // Held credit mutations already have before-images even if they never
  // projected. Their future rollback must use the same lawful starting row.
  const projected = await tx.getFirstAsync("SELECT * FROM entries WHERE id=? AND vault_id=?", event.target_id, vault);
  await tx.runAsync(`UPDATE credit_mutation_baselines SET row_json=? WHERE vault_id=? AND entry_id=?
    AND EXISTS (SELECT 1 FROM event_log e WHERE e.event_id=credit_mutation_baselines.event_id
      AND e.applied_at IS NULL AND e.server_acked_at IS NULL AND e.rejected_at IS NULL AND e.tombstone_reason IS NULL)`,
    JSON.stringify(projected), vault, event.target_id);
  await tx.runAsync("UPDATE event_log SET applied_at=? WHERE event_id=? AND vault_id=?", Date.now(), event.event_id, vault);
  await tx.runAsync("DELETE FROM app_meta WHERE key=?", key);
  return true;
}

/** Called by the sweep after ordinary prerequisites (including device bindings). */
export async function applyRecurringTallyPulls(db: SQLiteTx, vault: string, eventId?: string): Promise<number> {
  const prefix = `${RECURRING_PULL_PREFIX}${vault}:`;
  const rows = eventId
    ? await db.getAllAsync<{ key: string }>("SELECT key FROM app_meta WHERE key=?", prefix + eventId)
    : await db.getAllAsync<{ key: string }>("SELECT key FROM app_meta WHERE key GLOB ?", prefix + "*");
  let applied = 0;
  for (const { key } of rows) {
    await applyEventMutex.runExclusive(() => withIsolatedLedgerWrite(async (tx) => {
      const raw = await getAppMetaInTx(tx, key);
      if (!raw) return;
      const event = JSON.parse(raw) as LedgerEvent;
      if (!isPrivateOccurrence(event) || event.vault_id !== vault || event.server_acked_at == null) throw new Error("pulled_event_not_stored");
      if (await install(tx, event, key, vault, event.server_acked_at)) applied++;
    }));
  }
  return applied;
}
