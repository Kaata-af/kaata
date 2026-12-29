import { applyForCurrentSession, captureCurrentSession } from "./auth";
import {
  getActiveVaultIdSyncMaybe,
  getAppMetaInTx,
  getDb,
  getInstallIdSync,
  getSessionAccountIdSync,
  isLimitedVault,
  setAppMetaInTx,
  type SQLiteTx,
} from "./db-tx";
import { verifyEventSignature } from "./event-sig";
import { getDevicePubkey } from "./mesh/device-key";
import { isRecurringTallyId } from "./entry-correction-ids";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { isValidEntryDate } from "./entry-date";
import { fromMinorUnits, toMinorUnits } from "./money";
import { isReceiptMethod, type ReceiptMethod } from "./receipt-method";
import { otherUnit, scaleMinor } from "./rial-toman";
import { isValidCurrencyCode } from "./currency-scope";
import { requireEnabledCurrencies } from "./currency-settings";
import type { EntryCreatedEvent } from "./events";
import type { CashRecord } from "./cash-book-model";
import type { Snapshot } from "./restore";
import { uuidv5 } from "./uuid-v5";

type Draft = {
  id: string;
  entry: string;
  relationship: string;
  name: string;
  minor: number;
  direction: "debt" | "payment";
  note: string | null;
  receiptMethod?: ReceiptMethod;
  date: number;
  recorded: number;
  from: string;
  converted: number;
  version: number;
  answered: boolean;
  skipped?: boolean;
};
type Source = {
  event_id: string;
  target_id: string;
  relationship_id: string;
  payload_json: string;
  name: string;
  person: string;
  hlc_physical_ms: number;
  hlc_logical: number;
  hlc_device_id: string;
  payload_schema: number;
  event_sig_b64: string;
  signer_device_pubkey: string;
};
const prefix = (v: string, account: string) =>
  "rial_review:" + v + ":" + account + ":" + getInstallIdSync() + ":";
const replacement = (id: string) => ({
  entryId: uuidv5(id, "rial:entry"),
  eventId: uuidv5(id, "rial:event"),
});
const hold = () => new Error("rial_local_work_pending");

// json_valid permits null and primitives. Never let one malformed local
// payload prevent the review from listing the other rows in this book.
function readRecord(raw: string) {
  try {
    const row = JSON.parse(raw);
    if (row && typeof row === "object" && !Array.isArray(row)) return row;
  } catch {
    /* keep the unreadable bytes in their source table */
  }
  return null;
}

// Called only inside the seed transaction. If any other work remains, the
// caller rolls everything back, including the archived original and review.
export async function stageRialReview(db: SQLiteTx, s: Snapshot, previous: number) {
  const r = s.rial!,
    v = s.vault.id,
    account = getSessionAccountIdSync();
  // A phone that missed both events has no hold marker. The server
  // identifies the exact restored version independently of that marker.
  const skipped = r.undo === true && r.undo_base === previous && !!r.previous;
  if (
    !account ||
    (!skipped && (r.previous !== previous || r.undo !== false)) ||
    !r.from ||
    !otherUnit(r.from) ||
    !requireEnabledCurrencies(r.enabled).includes(otherUnit(r.from)) ||
    (await import("./sync/push")).pushingBook(v)
  )
    return;
  const drafts = await db.getAllAsync<Source>(
    `SELECT e.event_id,e.target_id,e.relationship_id,e.payload_json,u.display_name name,
            u.id person,e.hlc_physical_ms,e.hlc_logical,e.hlc_device_id,e.payload_schema,
            e.event_sig_b64,e.signer_device_pubkey
       FROM event_log e JOIN entries t ON t.vault_id=e.vault_id AND t.id=e.target_id AND t.current_event_id=e.event_id
       JOIN relationships rel ON rel.id=e.relationship_id AND rel.vault_id=e.vault_id
       JOIN users u ON u.id=rel.user_b_id
      WHERE e.vault_id=? AND e.actor_account_id=? AND e.device_id=? AND e.origin='local'
       AND e.event_type='entry_created' AND e.applied_at IS NOT NULL AND e.rejected_at IS NULL
       AND e.server_acked_at IS NULL AND e.event_sig_b64 IS NOT NULL AND e.signer_device_pubkey IS NOT NULL
       AND t.relationship_id=e.relationship_id AND t.disputed_at IS NULL AND t.is_settled=0
       AND t.amount_afn=json_extract(e.payload_json,'$.amount_afn') AND t.type=json_extract(e.payload_json,'$.type')
       AND t.is_deleted=0 AND t.deleted_at IS NULL AND t.currency=json_extract(e.payload_json,'$.currency') AND rel.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM tally_media_outbox WHERE vault_id=e.vault_id AND entry_id=t.id)
       AND NOT EXISTS (SELECT 1 FROM credit_admission_intents WHERE event_id=e.event_id)
       AND NOT EXISTS (SELECT 1 FROM book_inventory WHERE vault_id=e.vault_id AND id=t.id)
       AND NOT EXISTS (SELECT 1 FROM book_cashbook WHERE vault_id=e.vault_id AND id=t.id)
       AND NOT EXISTS (SELECT 1 FROM tab_links WHERE vault_id=e.vault_id AND relationship_id=e.relationship_id)`,
    v,
    account,
    getInstallIdSync(),
  );
  const verified = (row: Source, type: "entry_created" | "person_added") => {
    const p = readRecord(row.payload_json);
    if (
      !p ||
      row.signer_device_pubkey !== getDevicePubkey() ||
      !verifyEventSignature(
        {
          event_id: row.event_id,
          event_type: type,
          vault_id: v,
          target_id: row.target_id,
          relationship_id: row.relationship_id,
          device_id: getInstallIdSync(),
          actor_account_id: account,
          payload_schema: row.payload_schema,
          payload: p,
          hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
        },
        row.event_sig_b64,
        row.signer_device_pubkey,
      ).valid
    )
      throw hold();
    return p;
  };
  const keep: string[] = [];
  const known = new Set(s.entries.map((e) => e.id));
  const people = new Map<
    string,
    Pick<Snapshot["relationships"][number], "archived_at" | "user_b_id">
  >(s.relationships.map((p) => [p.id, p]));
  // A simple private contact has no monetary fields. Keep its signed
  // creation in place, ahead of any later posting from the review.
  const contacts = await db.getAllAsync<Source & { phone: string | null }>(
    `SELECT e.*,u.display_name name,u.id person,u.phone_e164 phone
       FROM event_log e JOIN relationships rel ON rel.id=e.relationship_id AND rel.vault_id=e.vault_id
       JOIN users u ON u.id=rel.user_b_id AND u.id=e.target_id
      WHERE e.vault_id=? AND e.actor_account_id=? AND e.device_id=? AND e.origin='local'
       AND e.event_type='person_added' AND e.applied_at IS NOT NULL AND e.rejected_at IS NULL
       AND e.server_acked_at IS NULL AND e.tombstone_reason IS NULL
       AND e.event_sig_b64 IS NOT NULL AND e.signer_device_pubkey IS NOT NULL
       AND rel.archived_at IS NULL AND rel.default_entry_currency IS NULL AND u.is_local_self=0
       AND NOT EXISTS (SELECT 1 FROM tab_links WHERE vault_id=e.vault_id AND relationship_id=e.relationship_id)`,
    v,
    account,
    getInstallIdSync(),
  );
  for (const row of contacts) {
    const p = verified(row, "person_added");
    if (
      p.user_id !== row.person ||
      p.name !== row.name ||
      p.phone_e164 !== row.phone ||
      p.relationship_context !== "peer" ||
      Object.keys(p).some(
        (key) =>
          !["user_id", "name", "phone_e164", "relationship_context", "customer_number"].includes(
            key,
          ),
      ) ||
      people.has(row.relationship_id) ||
      s.users.some((u) => u.id === row.person || (row.phone && u.phone_e164 === row.phone)) ||
      s.events.some((e) => e.target_id === row.person || e.relationship_id === row.relationship_id)
    )
      throw hold();
    people.set(row.relationship_id, { user_b_id: row.person, archived_at: null });
    keep.push(row.event_id);
  }
  for (const row of drafts) {
    const p = verified(row, "entry_created");
    const convert = !skipped && p.currency === r.from;
    const rel = people.get(row.relationship_id);
    const next = replacement(row.event_id);
    // Never infer non-acceptance from an amount. A deleted or amended row,
    // restored copy, attached receipt or incomplete chain needs review.
    if (
      !rel ||
      rel.archived_at != null ||
      rel.user_b_id !== row.person ||
      !row.event_sig_b64 ||
      known.has(row.target_id) ||
      known.has(next.entryId) ||
      isRecurringTallyId(row.event_id) ||
      s.events.some((e) => e.target_id === row.target_id || e.target_id === next.entryId) ||
      p.entry_id !== row.target_id ||
      p.relationship_id !== row.relationship_id ||
      !isValidCurrencyCode(p.currency) ||
      !["debt", "payment"].includes(p.type) ||
      ("receipt_method" in p && (p.type !== "payment" || !isReceiptMethod(p.receipt_method))) ||
      !isValidEntryDate(p.occurred_at_ms) ||
      !isValidEntryDate(p.recorded_at_ms) ||
      (p.note !== null && typeof p.note !== "string") ||
      Object.keys(p).some(
        (k) =>
          ![
            "entry_id",
            "relationship_id",
            "type",
            "amount_afn",
            "note",
            "currency",
            "occurred_at_ms",
            "recorded_at_ms",
            "receipt_method",
          ].includes(k),
      ) ||
      (s.settlement_events ?? []).some(
        (e) =>
          e.event_type === "entry_settled" &&
          e.relationship_id === row.relationship_id &&
          (r.periods?.[e.event_id] ?? e.payload.currency) ===
            (convert ? otherUnit(p.currency) : p.currency) &&
          Number(e.payload.settled_at_ms) >= p.recorded_at_ms,
      )
    )
      throw hold();
    let minor: number, converted: number;
    try {
      minor = toMinorUnits(p.amount_afn);
      // Unchanged tallies keep their IDs, signatures and original outbox
      // slots. Exempt only these validated IDs during this one seed.
      if (!convert) {
        if (minor <= 0) throw hold();
        keep.push(row.event_id);
        continue;
      }
      converted = scaleMinor(p.currency, minor);
      if (converted <= 0) throw hold();
    } catch {
      throw hold();
    }
    const draft: Draft = {
      id: row.event_id,
      entry: row.target_id,
      relationship: row.relationship_id,
      name: row.name,
      minor,
      converted,
      version: r.version,
      from: r.from,
      direction: p.type,
      note: p.note,
      ...(p.receipt_method ? { receiptMethod: p.receipt_method } : {}),
      date: p.occurred_at_ms,
      recorded: p.recorded_at_ms,
      answered: false,
    };
    const key = prefix(v, account) + draft.id;
    if (await getAppMetaInTx(db, key)) throw hold();
    await setAppMetaInTx(db, key, JSON.stringify(draft));
    // Suppress retries using the ordinary terminal outbox state. Leave the
    // complete original envelope and signature intact as evidence.
    await db.runAsync(
      "UPDATE event_log SET rejected_at=?,last_reject_reason='book_changed' WHERE vault_id=? AND event_id=?",
      Date.now(),
      v,
      draft.id,
    );
    await db.runAsync(
      "DELETE FROM entries WHERE vault_id=? AND id=? AND current_event_id=?",
      v,
      draft.entry,
      draft.id,
    );
  }
  return keep;
}

function check(v: string, account: string | null): asserts account is string {
  if (
    !account ||
    getSessionAccountIdSync() !== account ||
    v !== getActiveVaultIdSyncMaybe() ||
    isLimitedVault(v)
  )
    throw hold();
}

type Count = Extract<CashRecord, { kind: "day" }>;
const cashPrefix = (v: string, account: string) =>
  "rial_cash_review:" + v + ":" + account + ":" + getInstallIdSync() + ":";

// Counts depend on the old day's movements. Never scale or post one.
// A separate, explicit decision can retain an unsent count as a note
// so the user can compare it with the rebuilt cash book.
export async function setAsideCashCount(v: string, seen: Count) {
  const session = await captureCurrentSession();
  const { withBookStore, markBackupChange } = await import("./transaction-store");
  const { cashRecord } = await import("./cash-book-model");
  await withBookStore(session, v, "write", async (db, caps) => {
    check(v, session.accountId);
    if (
      !caps.canAccessTransactions ||
      !(caps.canCreate || caps.canEdit) ||
      !(await getAppMetaInTx(db, "rial_hold:" + v)) ||
      (await getAppMetaInTx(db, "portable_pull:" + v)) ||
      (await getAppMetaInTx(db, "vault_restore:" + v))
    )
      throw hold();
    const row = await db.getFirstAsync<{ pending: string; confirmed: string | null }>(
      `SELECT pending,confirmed FROM book_cashbook WHERE vault_id=? AND account_id=? AND kind='day'
       AND id=? AND pending IS NOT NULL AND sending IS NULL`,
      v,
      session.accountId,
      seen.id,
    );
    if (!row) throw hold();
    const count = cashRecord(JSON.parse(row.pending), true);
    if (count.kind !== "day" || JSON.stringify(count) !== JSON.stringify(seen)) throw hold();
    await db.runAsync(
      "INSERT INTO app_meta(key,value) VALUES(?,?)",
      cashPrefix(v, session.accountId) + count.mutation_id,
      JSON.stringify({ count, answered: false }),
    );
    const action =
      row.confirmed === null
        ? "DELETE FROM book_cashbook"
        : "UPDATE book_cashbook SET pending=NULL,problem=NULL,account_id=''";
    const result = await db.runAsync(
      action +
        " WHERE vault_id=? AND kind='day' AND id=? AND account_id=? AND pending=? AND sending IS NULL",
      v,
      count.id,
      session.accountId,
      row.pending,
    );
    if (result.changes !== 1) throw hold();
    await markBackupChange(db);
  });
}

export async function acknowledgeCashCount(v: string, count: Count) {
  const session = await captureCurrentSession();
  const { withBookStore, markBackupChange } = await import("./transaction-store");
  await withBookStore(session, v, "write", async (db, caps) => {
    check(v, session.accountId);
    if (
      !caps.canAccessTransactions ||
      (await getAppMetaInTx(db, "rial_hold:" + v)) ||
      (await getAppMetaInTx(db, "portable_pull:" + v)) ||
      (await getAppMetaInTx(db, "vault_restore:" + v))
    )
      throw hold();
    const result = await db.runAsync(
      "UPDATE app_meta SET value=? WHERE key=? AND value=?",
      JSON.stringify({ count, answered: true }),
      cashPrefix(v, session.accountId) + count.mutation_id,
      JSON.stringify({ count, answered: false }),
    );
    if (result.changes !== 1) throw hold();
    await markBackupChange(db);
  });
}

export type HeldItem = {
  count?: Count;
  kind: "tally" | "bill" | "cash" | "hawala" | "stock" | "other";
  name: string;
  unit?: string;
  minor?: number;
};
async function heldItems(db: SQLiteTx, v: string, account: string): Promise<HeldItem[]> {
  const lines: HeldItem[] = [];
  const events = await db.getAllAsync<{ name: string | null; kind: string; payload: string }>(
    `SELECT u.display_name name,e.event_type kind,e.payload_json payload FROM event_log e
       LEFT JOIN relationships r ON r.vault_id=e.vault_id AND r.id=e.relationship_id
       LEFT JOIN users u ON u.id=r.user_b_id
     WHERE e.vault_id=? AND e.rejected_at IS NULL AND e.tombstone_reason IS NULL
       AND e.server_acked_at IS NULL AND (e.actor_account_id=? OR e.origin='remote')`,
    v,
    account,
  );
  for (const e of events) {
    const data = readRecord(e.payload);
    if (
      e.kind === "entry_created" &&
      typeof data?.amount_afn === "number" &&
      typeof data.currency === "string"
    ) {
      try {
        lines.push({
          kind: "tally",
          name: e.name ?? "",
          unit: data.currency,
          minor: toMinorUnits(data.amount_afn),
        });
        continue;
      } catch {
        /* Invalid money needs review, never an estimated amount. */
      }
    }
    lines.push({ kind: "other", name: e.name ?? "" });
  }
  const stores = await db.getAllAsync<{ kind: HeldItem["kind"]; data: string; safe: number }>(
    `SELECT 'bill' kind,pending data,0 safe FROM book_transactions WHERE vault_id=? AND account_id=? AND pending IS NOT NULL
     UNION ALL SELECT 'cash',pending,kind='day' AND sending IS NULL FROM book_cashbook WHERE vault_id=? AND account_id=? AND pending IS NOT NULL
     UNION ALL SELECT 'stock',pending,0 FROM book_inventory WHERE vault_id=? AND account_id=? AND pending IS NOT NULL
     UNION ALL SELECT 'hawala',input,0 FROM hawala_outbox WHERE vault_id=? AND account_id=?`,
    v,
    account,
    v,
    account,
    v,
    account,
    v,
    account,
  );
  for (const { kind, data, safe } of stores) {
    const row = readRecord(data);
    if (!row) {
      lines.push({ kind, name: "" });
      continue;
    }
    const day = kind === "cash" && row.kind === "day" && typeof row.id === "string";
    let count: Count | undefined;
    if (day && safe) {
      try {
        const validated = (await import("./cash-book-model")).cashRecord(row, true);
        if (validated.kind === "day") count = validated;
      } catch {
        /* invalid counts stay held */
      }
    }
    const name = day
      ? row.id.slice(4)
      : row.bill?.customer ||
        row.name ||
        row.category ||
        (row.number ? "#" + row.number + " · " + (row.recipient?.name ?? "") : "");
    const unit = day ? row.id.slice(0, 3) : (row.currency ?? row.from_currency);
    lines.push({
      kind,
      count,
      name: typeof name === "string" ? name : "",
      unit: typeof unit === "string" ? unit : undefined,
      minor: day
        ? (row.counted_minor ?? row.opening_minor)
        : (row.amount_minor ?? row.price_minor ?? row.from_minor),
    });
  }
  return lines;
}

export async function dismissRialNotice(v: string, notice: string) {
  const session = await captureCurrentSession();
  await applyForCurrentSession(session, async () => {
    const { applyEventMutex } = await import("./projection");
    await applyEventMutex.runExclusive(async () => {
      check(v, session.accountId);
      await (
        await getDb()
      ).runAsync("DELETE FROM app_meta WHERE key=? AND value=?", "rial_notice:" + v, notice);
    });
  });
}

export async function readRialReview(v: string) {
  const session = await captureCurrentSession();
  return applyForCurrentSession(session, async () => {
    const db = await getDb();
    check(v, session.accountId);
    if (!(await readCurrentTallyNoteRole(db, v, session.accountId))) throw hold();
    const rows = await db.getAllAsync<{ value: string }>(
      "SELECT value FROM app_meta WHERE key GLOB ? ORDER BY key",
      prefix(v, session.accountId) + "*",
    );
    const drafts: Draft[] = [];
    let unreadable = 0;
    for (const row of rows) {
      const d = readRecord(row.value);
      if (
        !d ||
        typeof d.answered !== "boolean" ||
        typeof d.id !== "string" ||
        typeof d.name !== "string" ||
        !otherUnit(d.from) ||
        !["debt", "payment"].includes(d.direction) ||
        ("receiptMethod" in d &&
          (d.direction !== "payment" || !isReceiptMethod(d.receiptMethod))) ||
        (d.note !== null && typeof d.note !== "string") ||
        !Number.isSafeInteger(d.minor) ||
        !Number.isSafeInteger(d.converted)
      ) {
        unreadable++;
        continue;
      }
      drafts.push(d);
    }
    const status = await getAppMetaInTx(db, "rial_hold:" + v);
    const notice = await getAppMetaInTx(db, "rial_notice:" + v);
    const held = status ? await heldItems(db, v, session.accountId) : [];
    for (let i = 0; i < unreadable; i++) held.push({ kind: "other", name: "" });
    const counts: Count[] = [];
    const saved = await db.getAllAsync<{ value: string }>(
      "SELECT value FROM app_meta WHERE key GLOB ?",
      cashPrefix(v, session.accountId) + "*",
    );
    for (const { value } of saved) {
      try {
        const row = JSON.parse(value);
        if (row.answered === true) continue;
        const count = (await import("./cash-book-model")).cashRecord(row.count, true);
        if (count.kind !== "day") throw hold();
        counts.push(count);
      } catch {
        held.push({ kind: "other", name: "" });
      }
    }
    const version = await getAppMetaInTx(db, "rial_version:" + v);
    return {
      status,
      notice,
      held,
      counts,
      version,
      waiting: drafts.filter((d) => !d.answered),
      answered: drafts.filter((d) => d.answered),
    };
  });
}

// Each save and its answer share a transaction. Retrying the whole page
// after a crash skips committed rows and uses the same IDs for the rest.
export async function postRialReview(v: string, seen: Draft[]) {
  const session = await captureCurrentSession();
  const { appendEntryCreated } = await import("./event-log");
  const { hardLimitApplies } = await import("./credit-admission");
  const failed: string[] = [];
  for (const draft of seen) {
    await applyForCurrentSession(session, async () => {
      check(v, session.accountId);
      try {
        const key = prefix(v, session.accountId) + draft.id;
        const raw = await getAppMetaInTx(await getDb(), key);
        if (!raw) throw hold();
        const stored: Draft = JSON.parse(raw);
        if (stored.answered) return;
        if (
          raw !== JSON.stringify(draft) ||
          draft.converted !== scaleMinor(draft.from, draft.minor)
        )
          throw hold();
        const currency = otherUnit(draft.from);
        const guard = () => check(v, session.accountId);
        await appendEntryCreated({
          relationshipId: draft.relationship,
          type: draft.direction,
          note: draft.note,
          receiptMethod: draft.receiptMethod,
          currency,
          amountAfn: fromMinorUnits(draft.converted),
          occurredAtMs: draft.date,
          guard,
          preflight: async (tx) => {
            guard();
            const role = await readCurrentTallyNoteRole(tx, v, session.accountId);
            if (
              !role ||
              role === "viewer" ||
              (await hardLimitApplies(
                tx,
                v,
                draft.relationship,
                role,
                session.accountId,
                currency,
              )) ||
              (await getAppMetaInTx(tx, "vault_restore:" + v)) ||
              (await getAppMetaInTx(tx, "portable_pull:" + v)) ||
              (await tx.getFirstAsync(
                "SELECT 1 FROM entries WHERE vault_id=? AND id=?",
                v,
                replacement(draft.id).entryId,
              )) ||
              (await getAppMetaInTx(tx, "rial_hold:" + v)) ||
              (await getAppMetaInTx(tx, key)) !== raw ||
              (await getAppMetaInTx(tx, "rial_version:" + v)) !== String(draft.version) ||
              !(await tx.getFirstAsync(
                `SELECT 1 FROM relationships WHERE id=? AND vault_id=? AND archived_at IS NULL
              AND NOT EXISTS(SELECT 1 FROM settlements WHERE vault_id=? AND relationship_id=? AND currency=? AND settled_at_ms>=?)`,
                draft.relationship,
                v,
                v,
                draft.relationship,
                currency,
                draft.recorded,
              ))
            )
              throw hold();
          },
          occurrence: {
            ...replacement(draft.id),
            target: "private",
            onPosted: async (tx) => {
              guard();
              // The admission callback also runs for a pending credit request.
              // Answer only when the replacement actually entered this ledger.
              const next = replacement(draft.id);
              if (
                !(await tx.getFirstAsync(
                  "SELECT 1 FROM entries WHERE vault_id=? AND id=? AND current_event_id=? AND currency=? AND is_deleted=0",
                  v,
                  next.entryId,
                  next.eventId,
                  currency,
                ))
              )
                throw hold();
              await setAppMetaInTx(tx, key, JSON.stringify({ ...draft, answered: true }));
            },
          },
        });
      } catch (error) {
        check(v, session.accountId);
        if (error instanceof Error && error.name === "SessionChangedError") throw error;
        failed.push(draft.id);
      }
    });
  }
  if (failed.length) throw Object.assign(hold(), { failed });
}

// The explicit "do not record" answer never deletes or resends the signed row.
export async function skipRialDraft(v: string, draft: Draft) {
  const session = await captureCurrentSession();
  const { withBookStore, markBackupChange } = await import("./transaction-store");
  await withBookStore(session, v, "write", async (db) => {
    check(v, session.accountId);
    const key = prefix(v, session.accountId) + draft.id;
    if (draft.answered || !(await readCurrentTallyNoteRole(db, v, session.accountId))) throw hold();
    const result = await db.runAsync(
      `UPDATE app_meta SET value=? WHERE key=? AND value=?
       AND NOT EXISTS (SELECT 1 FROM app_meta WHERE key IN (?,?,?))`,
      JSON.stringify({ ...draft, answered: true, skipped: true }),
      key,
      JSON.stringify(draft),
      "portable_pull:" + v,
      "vault_restore:" + v,
      "rial_hold:" + v,
    );
    if (result.changes !== 1) throw hold();
    await markBackupChange(db);
  });
}

// Only authenticated pull calls this, in the same transaction as the
// replacement insert. A different event ID, book, account, or previously
// acknowledged local answer is never displaced by a copy.
export async function releaseDuplicateAnswer(db: SQLiteTx, ev: EntryCreatedEvent) {
  const v = ev.vault_id,
    account = ev.actor_account_id;
  if (
    !v ||
    !account ||
    !ev.event_sig_b64 ||
    !ev.signer_device_pubkey ||
    ev.payload.entry_id !== ev.target_id ||
    ev.payload.relationship_id !== ev.relationship_id
  )
    return false;
  if (!verifyEventSignature(ev, ev.event_sig_b64, ev.signer_device_pubkey).valid) return false;
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    "SELECT key,value FROM app_meta WHERE key GLOB ?",
    "rial_review:" + v + ":" + account + ":*",
  );
  for (const row of rows) {
    const draft = readRecord(row.value);
    if (
      !draft ||
      draft.answered !== true ||
      draft.skipped ||
      typeof draft.id !== "string" ||
      !row.key.endsWith(":" + draft.id) ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(draft.id)
    )
      continue;
    const next = replacement(draft.id);
    if (
      next.eventId !== ev.event_id ||
      next.entryId !== ev.target_id ||
      draft.relationship !== ev.relationship_id ||
      draft.direction !== ev.payload.type ||
      otherUnit(draft.from) !== ev.payload.currency ||
      !Number.isSafeInteger(draft.converted) ||
      fromMinorUnits(draft.converted) !== Number(ev.payload.amount_afn)
    )
      continue;
    const removed = await db.runAsync(
      `DELETE FROM event_log WHERE vault_id=? AND event_id=? AND target_id=? AND relationship_id=?
       AND event_type='entry_created' AND origin='local' AND actor_account_id=? AND device_id<>?
       AND server_acked_at IS NULL`,
      v,
      ev.event_id,
      ev.target_id,
      ev.relationship_id,
      account,
      ev.device_id,
    );
    if (removed.changes !== 1) return false;
    await db.runAsync(
      "DELETE FROM entries WHERE vault_id=? AND id=? AND current_event_id=?",
      v,
      ev.target_id,
      ev.event_id,
    );
    await db.runAsync(
      "DELETE FROM credit_admission_intents WHERE vault_id=? AND event_id=?",
      v,
      ev.event_id,
    );
    return true;
  }
  return false;
}

// A portable copy can predate a successful tap on its original phone.
// Only the deterministic replacement in this book answers the draft.
export async function reconcileRialAnswers(db: SQLiteTx, s: Snapshot) {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    "SELECT key,value FROM app_meta WHERE key GLOB ?",
    "rial_review:" + s.vault.id + ":*",
  );
  if (!rows.length) return;
  const entries = new Map(s.entries.map((e) => [e.id, e]));
  const tail = new Map(s.events.map((e) => [e.event_id, e]));
  for (const row of rows) {
    const d = readRecord(row.value);
    if (
      !d ||
      d.answered !== false ||
      typeof d.id !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(d.id) ||
      !Number.isSafeInteger(d.converted) ||
      !row.key.endsWith(":" + d.id)
    )
      continue;
    const next = replacement(d.id);
    const entry = entries.get(next.entryId);
    const event = tail.get(next.eventId);
    const matched =
      entry?.current_event_id === next.eventId &&
      entry.relationship_id === d.relationship &&
      entry.currency === otherUnit(d.from) &&
      entry.type === d.direction &&
      Number(entry.amount_afn) === fromMinorUnits(d.converted);
    const sent =
      event?.event_type === "entry_created" &&
      event.target_id === next.entryId &&
      event.relationship_id === d.relationship &&
      event.payload.currency === otherUnit(d.from) &&
      event.payload.type === d.direction &&
      Number(event.payload.amount_afn) === fromMinorUnits(d.converted);
    if (matched || sent)
      await setAppMetaInTx(db, row.key, JSON.stringify({ ...d, answered: true }));
  }
}
