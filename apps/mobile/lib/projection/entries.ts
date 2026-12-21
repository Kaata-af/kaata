// Projection appliers for entry_* events.
//
// Phase 4: per-field LWW HLC bookkeeping. Each entry row carries a
// field_hlcs JSON sidecar column (migration 009). The amended applier
// compares the event's HLC against each touched field's stored HLC and
// only applies fields whose event is strictly greater. The same JSON map
// is rewritten in the same UPDATE.
//
// These appliers are dispatched by applyEvent (lib/projection/index.ts) and
// by _dispatchProjectionApplier (the dev-only replay-test path). They are
// also the TS counterpart to the Go projection in
// apps/backend/internal/sync/project.go — any change here must be mirrored
// there and against the shared JSON conformance corpus in
// apps/_shared/projection-corpus/.

import type { SQLiteTx } from "../db-tx";
import type {
  EntryAmendedEvent,
  EntryCreatedEvent,
  EntryDeletedEvent,
  EntrySettledEvent,
} from "../events";
import { MissingPrereqError, EntryCurrencyBaselineRequiredError } from "./errors";
import { isValidEntryDate } from "../entry-date";
import { compareHLC } from "../hlc";
import { isValidCurrencyCode, effectiveEntryCurrencySql } from "../currency-scope";
import { parseAmountInput } from "../money";
import { isReceiptMethod } from "../receipt-method";
import {
  compareFieldHLC,
  parseFieldHLCs,
  readFieldHLC,
  serializeFieldHLCs,
  type FieldHLCMap,
} from "./field-hlc";

export async function applyEntryCreated(tx: SQLiteTx, event: EntryCreatedEvent): Promise<void> {
  // INSERT OR REPLACE so a projection rebuild (replayTest, future cross-device
  // restore-from-log) doesn't need to wipe entries first to be safe. The
  // event_log itself remains idempotent via its INSERT OR IGNORE in
  // applyEvent — the OR REPLACE here is purely a projection-side safety.
  //
  // Phase 4: seed field_hlcs with the create event's HLC for every mutable
  // field. Subsequent amends compare against these floors via compareFieldHLC.
  const p = event.payload;
  if (!isValidEntryDate(p.occurred_at_ms)) throw new Error("Invalid entry date");
  if (p.recorded_at_ms != null && !isValidEntryDate(p.recorded_at_ms))
    throw new Error("Invalid entry recording date");
  if (p.currency != null && !isValidCurrencyCode(p.currency))
    throw new Error("Invalid entry currency");
  if (p.receipt_method != null &&
      (p.type !== "payment" || p.transfer_id || p.hawala_id || !isReceiptMethod(p.receipt_method)))
    throw new Error("Invalid receipt method");
  if (event.vault_id == null) {
    throw new Error(`entry_created event ${event.event_id} missing envelope vault_id`);
  }
  // The book PUT can acknowledge several revisions before ledger pull gets
  // the first one. Never replace a newer linked balance with its initial debt.
  // Older phones use the linked-balance lock for standalone hawala postings.
  // The journal owns these entries, so never treat them as bill previews.
  const billBalance = p.bill_balance && !p.hawala_id;
  if (billBalance && event.origin === "remote") {
    const existing = await tx.getFirstAsync<{ field_hlcs: string }>(
      "SELECT field_hlcs FROM entries WHERE vault_id=? AND id=?",
      event.vault_id,
      event.target_id,
    );
    const fields = parseFieldHLCs(existing?.field_hlcs);
    // A restored snapshot may carry the latest amount clock as its marker.
    if (fields.bill_balance && compareHLC(fields.bill_balance, event.hlc) >= 0) return;
  }

  const seed: FieldHLCMap = {
    ...(billBalance ? { bill_balance: event.hlc } : {}),
    ...(p.receipt_method != null ? { receipt_method: event.hlc } : {}),
    amount_afn: event.hlc,
    note: event.hlc,
    type: event.hlc,
    occurred_at_ms: event.hlc,
    // Shared-link cutoffs use wall time, while field winners use causal HLC.
    // A received clock can advance HLC beyond the instant a tally was saved.
    recorded_at_ms: { pms: p.recorded_at_ms ?? p.occurred_at_ms, l: 0, did: "" },
  };

  await tx.runAsync(
    `INSERT OR REPLACE INTO entries (
       id, vault_id, relationship_id, type, amount_afn, note, currency,
       created_at, updated_at, proposed_by_user_id,
       current_event_id, is_deleted, is_settled,
       accepted_at, disputed_at, disputed_reason, settled_at,
       deleted_at, field_hlcs
     ) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?,(SELECT COALESCE(legacy_currency,currency,'AFN') FROM vaults WHERE id=?),'AFN'), ?, ?, ?,  ?, 0, ?,  ?, ?, ?, ?,  NULL, ?)`,
    p.entry_id,
    event.vault_id,
    p.relationship_id,
    p.type,
    p.amount_afn,
    p.note,
    p.currency ?? null,
    event.vault_id,
    p.occurred_at_ms,
    event.hlc.pms,
    // author_user_id_local_only is device-local and NEVER crosses the wire —
    // ingest forces it to "" for any replicated event. proposed_by_user_id has
    // a REFERENCES users(id) FK with PRAGMA foreign_keys=ON, and "" is non-null
    // so SQLite enforces it: with no users row id="" the applier throws
    // "FOREIGN KEY constraint failed" and the sweep quarantines EVERY synced
    // entry forever (the bug where tallies never replicated). NULL is the honest
    // value for a remote entry (no local author) and skips the FK check. Local
    // appends still carry the real author id. The UI author-fallback already
    // coalesces a null proposed_by to the local self (db.ts).
    event.author_user_id_local_only || null,
    event.event_id,
    p.backfill_settled_at != null ? 1 : 0,
    p.backfill_accepted_at ?? null,
    p.backfill_disputed_at ?? null,
    p.backfill_disputed_reason ?? null,
    p.backfill_settled_at ?? null,
    serializeFieldHLCs(seed),
  );
  if (p.receipt_method != null) {
    await tx.runAsync(
      "UPDATE entries SET receipt_method=? WHERE id=? AND vault_id=?",
      p.receipt_method,
      p.entry_id,
      event.vault_id,
    );
  }
  if (p.transfer_id) {
    await tx.runAsync(
      "UPDATE entries SET transfer_id=?, transfer_side=? WHERE id=? AND vault_id=?",
      p.transfer_id,
      p.transfer_side ?? null,
      p.entry_id,
      event.vault_id,
    );
  }
  if (p.hawala_id) {
    // Lock only after both transfer fields (if present) have been seeded.
    await tx.runAsync(
      "UPDATE entries SET hawala_id=? WHERE id=? AND vault_id=?",
      p.hawala_id,
      p.entry_id,
      event.vault_id,
    );
  }
}

export async function applyEntryAmended(tx: SQLiteTx, event: EntryAmendedEvent): Promise<void> {
  const c = event.payload.changes;
  if (
    "currency" in c &&
    (!isValidCurrencyCode(c.currency) ||
      typeof c.amount_afn !== "number" ||
      parseAmountInput(String(c.amount_afn)) !== c.amount_afn)
  )
    throw new Error("Currency edits require a valid currency and exact amount together");
  // Phase 4 per-field LWW. Snapshot current field_hlcs, decide per-field
  // whether to apply, write back the merged map.
  const row = await tx.getFirstAsync<{
    field_hlcs: string | null;
    transfer_id?: string | null;
    is_deleted: number;
    created_at: number;
    updated_at: number;
    currency: string;
    original_currency?: string | null;
  }>(
    `SELECT entries.*, ${effectiveEntryCurrencySql("entries")} AS currency FROM entries WHERE id = ?`,
    event.target_id,
  );
  if (row == null) {
    // Out-of-order delivery (amend before its create). On the REMOTE/sweep
    // path the event is already durably ingested (event_log row exists), so
    // throwing here does NOT lose it — it QUARANTINES (missing_prereq) and the
    // sweep retries once the create lands (HLC order makes create sort first,
    // so they heal in one fixpoint pass). The old silent `return` was counted
    // as {applied} by the sweep → the amend left quarantine permanently and was
    // never re-applied → silent edit loss. LOCAL/backfill origin keeps the
    // benign no-op (a local amend's target always exists; a synthetic backfill
    // replays in order), so we never break those callers.
    if (event.origin === "remote") {
      throw new MissingPrereqError(
        `entry_amended ${event.event_id}: target entry ${event.target_id} not found (missing prereq)`,
      );
    }
    return;
  }

  // Only a newer admitted adjustment can supersede an offline draft. Replays
  // of its original revision must not clear an outstanding cancellation.
  const current = parseFieldHLCs(row.field_hlcs);
  if (event.payload.bill_balance && current.bill_pending) {
    if (compareFieldHLC(current, "amount_afn", event.hlc) === "skip") return;
    await releasePreview(tx, event.target_id, event.vault_id);
    delete current.bill_pending;
    row.is_deleted = 0;
  }

  // Sticky tombstone: once an entry is deleted, a later entry_amended must be
  // fully ignored — no field write, no updated_at / current_event_id bump —
  // matching the Go projection (project.go: `if entry.IsDeleted { return nil }`)
  // and corpus fixture 03 (delete_then_amend). Only the remote/sweep path can
  // reach a deleted row here (local appends pre-check is_deleted); without this
  // guard a concurrent amend-after-delete mutates the tombstone and the mobile
  // row diverges permanently from the server snapshot / other replicas.
  if (row.is_deleted === 1) return;

  // Pre-upgrade snapshot restores used a newer note's updated_at as the
  // amount floor. A currency correction below that synthetic floor needs the
  // server's precise money baseline; silently skipping it would lose the edit.
  const amountFloor = current.amount_afn;
  const preciseAmountFloor =
    amountFloor &&
    Number.isSafeInteger(amountFloor.pms) &&
    amountFloor.pms > 0 &&
    Number.isSafeInteger(amountFloor.l) &&
    amountFloor.l >= 0 &&
    typeof amountFloor.did === "string" &&
    amountFloor.did !== "";
  const uncertainAmountBound =
    amountFloor?.did === "" && Number.isSafeInteger(amountFloor.pms) && amountFloor.pms > 0
      ? amountFloor.pms
      : row.updated_at;
  if (c.currency !== undefined && !preciseAmountFloor && event.hlc.pms <= uncertainAmountBound)
    throw new EntryCurrencyBaselineRequiredError(event.event_id);
  const next: FieldHLCMap = { ...current };

  const sets: string[] = [];
  const args: Array<string | number | null> = [];
  if (c.occurred_at_ms != null && !isValidEntryDate(c.occurred_at_ms))
    throw new Error("Invalid entry date");
  let anyFieldApplied = false;
  // Freeze the original unit on the first currency-aware edit. Legacy queued
  // amount edits were authored in this unit, even if delivered after a currency
  // correction. Their amount must never acquire another currency by accident.
  if (c.currency !== undefined && !row.original_currency) {
    sets.push("original_currency = ?");
    args.push(row.currency);
  }

  // M33: reject null (not just undefined) for the NOT NULL columns amount_afn
  // and type — JSON null passes `!== undefined`, so a crafted `{"amount_afn":null}`
  // amend would attempt UPDATE ... SET amount_afn = NULL. Go decodes these as
  // pointers where null → nil → field skipped; `!= null` matches that so the two
  // projections agree (and we never try to write NULL into a NOT NULL column).
  if ("amount_afn" in c && c.amount_afn != null) {
    if (compareFieldHLC(current, "amount_afn", event.hlc) === "apply") {
      sets.push("amount_afn = ?");
      args.push(c.amount_afn);
      if (c.currency !== undefined || row.original_currency) {
        sets.push("currency = ?");
        args.push(c.currency ?? row.original_currency!);
      }
      next["amount_afn"] = event.hlc;
      anyFieldApplied = true;
    }
  }
  if ("note" in c) {
    if (compareFieldHLC(current, "note", event.hlc) === "apply") {
      sets.push("note = ?");
      args.push(c.note ?? null);
      next["note"] = event.hlc;
      anyFieldApplied = true;
    }
  }
  if ("receipt_method" in c && compareFieldHLC(current, "receipt_method", event.hlc) === "apply") {
    if (row.transfer_id || (c.receipt_method !== null && !isReceiptMethod(c.receipt_method)))
      throw new Error("Invalid receipt method");
    sets.push("receipt_method = ?");
    args.push(c.receipt_method);
    next.receipt_method = event.hlc;
    anyFieldApplied = true;
  }
  if ("type" in c && c.type != null) {
    if (compareFieldHLC(current, "type", event.hlc) === "apply") {
      sets.push("type = ?");
      args.push(c.type);
      next["type"] = event.hlc;
      anyFieldApplied = true;
    }
  }
  // created_at is the legacy business-date column. Preserve the immutable
  // authoring time before changing it, including rows from older app versions.
  if ("occurred_at_ms" in c && c.occurred_at_ms != null) {
    if (compareFieldHLC(current, "occurred_at_ms", event.hlc) === "apply") {
      sets.push("created_at = ?");
      args.push(c.occurred_at_ms);
      next["recorded_at_ms"] ??= { pms: row.created_at, l: 0, did: "" };
      next["occurred_at_ms"] = event.hlc;
      anyFieldApplied = true;
    }
  }

  // If every field in the payload was older than the stored HLC, the
  // event is fully redundant. Leave the row alone — don't bump
  // current_event_id or updated_at so the UI's "Last edited" label
  // reflects the last WINNING event, not the last SEEN event.
  if (!anyFieldApplied && sets.length === 0) return;

  // An older edit can still win an independent register. Keep the row's
  // latest-writing event when its newer note/amount arrived before this date.
  const latestWrite = ["amount_afn", "note", "type", "occurred_at_ms", "receipt_method"].every(
    (field) => compareHLC(event.hlc, readFieldHLC(current, field)) >= 0,
  );
  if (latestWrite && event.hlc.pms >= row.updated_at) {
    sets.push("updated_at = ?");
    args.push(event.hlc.pms);
    sets.push("current_event_id = ?");
    args.push(event.event_id);
  }
  sets.push("field_hlcs = ?");
  args.push(serializeFieldHLCs(next));

  args.push(event.target_id);

  await tx.runAsync(`UPDATE entries SET ${sets.join(", ")} WHERE id = ?`, ...args);
}

export async function applyEntryDeleted(tx: SQLiteTx, event: EntryDeletedEvent): Promise<void> {
  if (event.payload.bill_balance) await releasePreview(tx, event.target_id, event.vault_id);
  // Sticky tombstone — once is_deleted = 1, no future entry_amended can
  // bring it back. The WHERE clause omits is_deleted = 0 deliberately:
  // re-applying entry_deleted on an already-deleted row is a harmless no-op
  // and we want migration 006's backfill replay to be idempotent without
  // checking the projection state first.
  //
  // deleted_at / updated_at come from event.hlc.pms so a backfilled delete
  // restores the original entries.deleted_at byte-identical (replay
  // invariant). For live deletes hlc.pms is nowMs.
  const res = await tx.runAsync(
    `UPDATE entries
       SET is_deleted       = 1,
           deleted_at       = ?,
           updated_at       = ?,
           current_event_id = ?
     WHERE id = ?`,
    event.hlc.pms,
    event.hlc.pms,
    event.event_id,
    event.target_id,
  );
  // 0 rows changed ⇒ the entry isn't on disk yet (delete arrived before its
  // create, cross-batch). On the REMOTE/sweep path, throw so it QUARANTINES and
  // retries once the create lands — a silent return is counted {applied} and
  // never retried, so the entry would RESURRECT (un-deleted) when the create
  // later applies. LOCAL/backfill keep the harmless no-op (a local delete's
  // target exists; backfill replays the create first).
  if ((res?.changes ?? 0) === 0 && event.origin === "remote") {
    throw new MissingPrereqError(
      `entry_deleted ${event.event_id}: target entry ${event.target_id} not found (missing prereq)`,
    );
  }
}

async function releasePreview(tx: SQLiteTx, id: string, vault: string | null) {
  await tx.runAsync(
    `UPDATE entries SET is_deleted=0,deleted_at=NULL,
      field_hlcs=json_remove(field_hlcs,'$.bill_pending')
      WHERE id=? AND vault_id=? AND json_extract(field_hlcs,'$.bill_pending') IS NOT NULL`,
    id,
    vault,
  );
}

// Settlement chapter marker ("ruled-off account", 2026-07-27). Not a mutation
// of any entry: the event's settled_at_ms becomes a boundary that partitions
// the relationship's entries into settled chapters vs the current open one.
// Balances never read the settlements table — settlement is only offered at
// balance zero, so chapters are cosmetic structure over an unchanged ledger.
// INSERT OR IGNORE keeps replay/restore idempotent. No prereq: the boundary
// is meaningful even if some of the chapter's entries arrive later.
export async function applyEntrySettled(tx: SQLiteTx, event: EntrySettledEvent): Promise<void> {
  if (event.payload.currency != null && !isValidCurrencyCode(event.payload.currency))
    throw new Error("Invalid settlement currency");
  if (event.relationship_id == null) {
    throw new Error(`entry_settled event ${event.event_id} missing envelope relationship_id`);
  }
  await tx.runAsync(
    `INSERT OR IGNORE INTO settlements (id, vault_id, relationship_id, settled_at_ms, created_at, currency)
     VALUES (?, ?, ?, ?, ?,COALESCE(?,(SELECT COALESCE(legacy_currency,currency,'AFN') FROM vaults WHERE id=?),'AFN'))`,
    event.event_id,
    event.vault_id,
    event.relationship_id,
    event.payload.settled_at_ms,
    event.hlc.pms,
    event.payload.currency ?? null,
    event.vault_id,
  );
}
