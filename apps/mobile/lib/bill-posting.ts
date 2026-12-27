import { rollbackBillPreview } from "./bill-rollback";
import { randomUUID } from "expo-crypto";
import type { SessionSnapshot } from "./auth";
import { hardLimitApplies } from "./credit-admission";
import { entryCurrencyMatchesSql } from "./currency-scope";
import { getAppMetaInTx, getInstallIdSync, setAppMetaInTx, type SQLiteTx } from "./db-tx";
import { entryRecordedAtSql } from "./entry-date";
import type { EntryCreatedEvent, EntryAmendedEvent, EntryDeletedEvent } from "./events";
import { deserializeHLC, serializeHLC, tickLocal } from "./hlc";
import { fromMinorUnits } from "./money";
import { applyEntryAmended, applyEntryCreated, applyEntryDeleted } from "./projection/entries";
import { privateEntryCurrentSql, unjoinedInvitationSql } from "./tabs/history";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import type { Access } from "./transaction-store";
import { billNumber, type TransactionRecord, type TransactionState } from "./transaction-model";

function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}
const dateMs = (row: TransactionRecord) => Date.parse(row.date + "T12:00:00Z");
const due = (row: TransactionRecord) => row.amount_minor - row.bill!.paid_minor;

// Do not put the shop's turnover, item list, discounts, or tender in a ledger
// event. A customer or a member without billing access only sees the debt.
function ledgerEvent(
  row: TransactionRecord,
  vault: string,
  actor: string | null,
): EntryCreatedEvent | EntryAmendedEvent | EntryDeletedEvent {
  const post = row.posting!;
  const base = {
    event_id: row.mutation_id,
    vault_id: vault,
    target_id: post.entry,
    relationship_id: post.relationship,
    hlc: post.hlc,
    device_id: post.hlc.did,
    actor_account_id: actor,
    payload_schema: 1,
    author_user_id_local_only: "",
    appended_at: post.recorded,
    server_acked_at: null,
    rejected_at: null,
    origin: "local" as const,
  };
  if (post.type === "entry_deleted")
    return { ...base, event_type: post.type, payload: { bill_balance: true } };
  const changes = { amount_afn: fromMinorUnits(due(row)), occurred_at_ms: dateMs(row) };
  if (post.type === "entry_amended")
    return { ...base, event_type: post.type, payload: { bill_balance: true, changes } };
  return {
    ...base,
    event_type: post.type,
    payload: {
      ...changes,
      bill_balance: true,
      entry_id: post.entry,
      relationship_id: post.relationship,
      type: "debt",
      currency: row.currency,
      recorded_at_ms: post.recorded,
      note: "#" + billNumber(row.id, row.bill),
    },
  };
}

export async function signedBillEvent(
  session: SessionSnapshot,
  vault: string,
  row: TransactionRecord,
) {
  if (!session.accountId || row.posting?.hlc.did !== getInstallIdSync()) fail("bill_pending");
  const event = ledgerEvent(row, vault, session.accountId);
  const { stampSignature } = require("./event-log") as typeof import("./event-log");
  const signature = await stampSignature(event);
  return {
    event_id: event.event_id,
    event_type: event.event_type,
    schema_version: event.payload_schema,
    target_id: event.target_id,
    relationship_id: event.relationship_id,
    hlc: { physical_ms: event.hlc.pms, logical: event.hlc.l, device_id: event.hlc.did },
    actor_account_id: event.actor_account_id,
    payload: event.payload,
    ...signature,
  };
}

export async function billCustomerRelationship(
  db: SQLiteTx,
  vault: string,
  session: SessionSnapshot,
  person: string,
  privateRequired: boolean,
) {
  const scope = session.accountId + ":" + vault + ":";
  const rows = await db.getAllAsync<{ id: string; shared: number }>(
    `SELECT r.id,
   (EXISTS (SELECT 1 FROM tab_links t WHERE t.vault_id=r.vault_id AND t.relationship_id=r.id
     AND (t.closed_at IS NULL OR (${unjoinedInvitationSql("t")} AND EXISTS (
       SELECT 1 FROM tab_entries opening WHERE opening.tab_id=t.tab_id AND opening.kind='opening'
       AND opening.status='pending' AND opening.voided_by_entry_id IS NULL))))
   OR EXISTS(SELECT 1 FROM app_meta WHERE key IN (?||r.id,?||r.id) AND value<>'')) AS shared
   FROM relationships r JOIN users u ON u.id=r.user_b_id
   WHERE r.vault_id=? AND r.user_b_id=? AND r.archived_at IS NULL AND u.is_local_self=0`,
    "tab_group_create:" + scope,
    "tab_group_pending_join:" + scope,
    vault,
    person,
  );
  if (rows.length !== 1) fail("bill_customer_missing");
  if (privateRequired && rows[0].shared) fail("bill_requires_private_customer");
  return rows[0].id;
}

export async function requireCurrentBillDebt(
  db: SQLiteTx,
  vault: string,
  bill: TransactionRecord,
  relationship: string,
) {
  const active = await db.getFirstAsync<{ amount: number; date: number }>(
    `SELECT ROUND(e.amount_afn*100) AS amount,e.created_at AS date FROM entries e
     WHERE e.vault_id=? AND e.id=? AND e.relationship_id=? AND e.type='debt' AND e.currency=?
      AND e.disputed_at IS NULL AND e.is_deleted=0 AND e.deleted_at IS NULL AND e.settled_at IS NULL
      AND json_extract(e.field_hlcs,'$.bill_balance') IS NOT NULL AND ${privateEntryCurrentSql("e")}
      AND NOT EXISTS (SELECT 1 FROM settlements s WHERE s.vault_id=e.vault_id AND s.relationship_id=e.relationship_id
       AND ${entryCurrencyMatchesSql("s", bill.currency)} AND s.settled_at_ms>=${entryRecordedAtSql("e")})`,
    vault,
    bill.bill?.entry_id ?? "",
    relationship,
    bill.currency,
  );
  if (!active || active.amount !== due(bill) || active.date !== dateMs(bill))
    fail("bill_balance_locked");
}

// A provisional amount is visible immediately, including on a local-only
// device. Keep the confirmed field clocks unchanged until the server admits
// the mutation. A second phone can therefore still win a concurrent edit.
async function preview(db: SQLiteTx, vault: string, actor: string | null, row: TransactionRecord) {
  const event = ledgerEvent(row, vault, actor);
  if (event.event_type === "entry_created") {
    if (await db.getFirstAsync("SELECT 1 FROM entries WHERE id=?", event.target_id))
      fail("bill_balance_locked");
    await applyEntryCreated(db, event);
  }
  const deleted = event.event_type === "entry_deleted";
  const updated = await db.runAsync(
    `UPDATE entries SET
    field_hlcs=json_set(field_hlcs,'$.bill_pending',json(?)),
    amount_afn=CASE WHEN ? THEN amount_afn ELSE ? END,
    created_at=CASE WHEN ? THEN created_at ELSE ? END,
    is_deleted=?,deleted_at=?
   WHERE id=? AND vault_id=? AND relationship_id=? AND json_extract(field_hlcs,'$.bill_balance') IS NOT NULL`,
    serializeHLC(event.hlc),
    +deleted,
    fromMinorUnits(due(row)),
    +deleted,
    dateMs(row),
    +deleted,
    deleted ? event.hlc.pms : null,
    event.target_id,
    vault,
    event.relationship_id,
  );
  if (updated.changes !== 1) fail("bill_balance_locked");
}

// Drop exactly this provisional result. If a pull has already replaced it,
// leave the authoritative projection alone. No compensating payment is made.
export async function finishPosting(
  db: SQLiteTx,
  vault: string,
  state: TransactionState,
  accepted: boolean,
) {
  const row = state.pending,
    post = row?.posting;
  if (!row || !post) return;
  if (!accepted) {
    await rollbackBillPreview(db, vault, state);
    return;
  }
  const event = ledgerEvent(row, vault, null);
  if (!post.deferred && event.event_type === "entry_created") {
    await db.runAsync(
      `UPDATE entries SET field_hlcs=json_remove(field_hlcs,'$.bill_pending')
     WHERE vault_id=? AND id=? AND relationship_id=? AND current_event_id=? AND json_extract(field_hlcs,'$.bill_pending')=json(?)`,
      vault,
      post.entry,
      post.relationship,
      row.mutation_id,
      serializeHLC(post.hlc),
    );
    return;
  }
  // An accepted adjustment replaces the provisional display. Its authoritative
  // event also arrives via pull, at which point applying it is idempotent.
  if (!post.deferred && !(await rollbackBillPreview(db, vault, state))) return;
  if (event.event_type === "entry_created") {
    if (!(await db.getFirstAsync("SELECT 1 FROM entries WHERE id=?", event.target_id)))
      await applyEntryCreated(db, event);
  } else if (event.event_type === "entry_amended") await applyEntryAmended(db, event);
  else await applyEntryDeleted(db, event);
}

export async function preparePosting(
  db: SQLiteTx,
  vault: string,
  session: SessionSnapshot,
  caps: Access,
  current: TransactionState,
  next: TransactionState,
) {
  // Never rewrite an in-flight balance, even following a lost HTTP response.
  if (current.sending) fail("bill_pending");
  if (current.pending?.posting) await finishPosting(db, vault, current, false);
  const row = next.pending;
  if (!row?.bill) return;
  const old = current.confirmed;
  const existing = old?.bill?.entry_id;
  const remaining = row.deleted ? 0 : due(row);
  const customer = row.deleted ? old?.bill?.customer_id : row.bill.customer_id;
  if (remaining && !customer) fail("bill_customer_missing");
  if (existing && (customer !== old?.bill?.customer_id || row.currency !== old?.currency))
    fail("bill_balance_locked");
  const relationship = customer
    ? await billCustomerRelationship(db, vault, session, customer, !!(remaining || existing))
    : undefined;
  if (existing && old?.bill?.relationship_id !== relationship) fail("bill_balance_locked");
  const entry = remaining ? (existing ?? randomUUID().toLowerCase()) : undefined;
  if (!row.deleted) {
    row.bill = { ...row.bill, entry_id: entry, relationship_id: relationship };
  }
  if (!existing && !remaining) return;
  if (!relationship) fail("bill_customer_missing");
  if (existing && old && remaining === due(old) && row.date === old.date) return;
  const type = existing ? (remaining ? "entry_amended" : "entry_deleted") : "entry_created";
  if (
    !(type === "entry_created"
      ? caps.canCreate
      : type === "entry_deleted"
        ? caps.canDelete
        : caps.canEdit)
  )
    fail("bill_balance_locked");
  const recorded = Date.now();
  if (dateMs(row) < 1) fail("bill_balance_locked");
  if (existing && old) await requireCurrentBillDebt(db, vault, old, relationship);
  const role = await readCurrentTallyNoteRole(db, vault, caps.owner || null);
  if (!role) fail("bill_balance_locked");
  const deferred = await hardLimitApplies(
    db,
    vault,
    relationship,
    role,
    caps.owner || null,
    row.currency,
  );
  const last = await getAppMetaInTx(db, "hlc_last");
  const hlc = tickLocal(last ? deserializeHLC(last) : null, recorded, getInstallIdSync());
  await setAppMetaInTx(db, "hlc_last", serializeHLC(hlc));
  row.posting = { type, entry: (existing ?? entry)!, relationship, hlc, recorded, deferred };
  if (!deferred) await preview(db, vault, session.accountId, row);
}
