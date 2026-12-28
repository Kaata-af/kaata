import { randomUUID } from "expo-crypto";
import { SessionChangedError, type SessionSnapshot } from "./auth";
import {
  canWriteCash,
  cashBase,
  cashCurrency,
  cashDayId,
  cashExchangeCurrencies,
  cashPermission,
  cashRecord,
  cashToken,
  decodeCash,
  deriveCashBook,
  matchesSource,
  mergeCash,
  type CashBook,
  type CashDay,
  type CashExchangeDraft,
  type CashMovement,
  type CashRecord,
  type CashSource,
  type CashState,
  type HawalaCash,
  type StoredCash,
} from "./cash-book-model";
import { cashChange, sameCountBasis } from "./cash-count";
import { getEnabledCurrencies } from "./currency";
import { queuedHawalaCash } from "./hawala-queue";
import { readSaleCosts } from "./profit-data";
import { effectiveEntryCurrencySql } from "./currency-scope";
import { listLedgerCurrencies } from "./db";
import { getActiveVaultIdSyncMaybe, getAppMetaInTx, setAppMetaInTx, type SQLiteTx } from "./db-tx";
import { toMinorUnits } from "./money";
import { unknownHistorySql } from "./tabs/history";
import { shiftLocalDay } from "./tally-date-filter";
import { postedCashTransaction, transactionTime } from "./transaction-view";
import {
  markBackupChange,
  readTransactionRows,
  reportBookAccess,
  TransactionAccessError,
  withBookStore,
  correctTransaction,
  type Access,
  type BookCorrectionResult,
} from "./transaction-store";

// An upgrade must pull exchanges at revisions older clients could not see.
const cursorKey = (vault: string) => "book_cashbook_exchange_cursor:" + vault;
const stockKey = (vault: string) => "book_cashbook_stock:" + vault;
const exchangeKey = (vault: string) => "book_cashbook_supports_exchanges:" + vault;
const denied = () => new TransactionAccessError();
export class CashBookChangedError extends Error {
  readonly code = "changed";

  constructor() {
    super("Cash book changed");
  }
}
const changed = () => new CashBookChangedError();

// A private tally's editable business date is created_at. A shared entry
// keeps its own occurred_at. Count payments across every shared period,
// including pre-link and settled entries, without ever counting a carry.
// Keep the linked name and archive state for cash that already moved.
// Restrict a recheck to one source ID when classifying a displayed row.
export async function customerFlows(
  db: SQLiteTx,
  vault: string,
  owner: string,
  currency: string,
  end: number,
  id?: string,
  start?: number,
  summary = false,
) {
  const args = [vault, currency, end];
  if (start !== undefined) args.push(start);
  if (id) args.push(id);
  // For long reports, collect row IDs from the covering date index first.
  // Reading the wider entry records in rowid order avoids a random table
  // lookup per timestamp. Neither drawer nor receipts use noncash debts.
  const longRange = summary && start !== undefined && !id && end - start > 32 * 86400000;
  const privateRange = longRange
    ? `e.rowid IN (SELECT rowid FROM entries
         WHERE vault_id=? AND deleted_at IS NULL AND created_at<? AND created_at>=?)
       AND ${effectiveEntryCurrencySql("e")}=?
       AND (e.receipt_method IS NULL OR e.receipt_method='cash'
            OR (e.type='payment' AND e.receipt_method='bank'))`
    : `e.vault_id=? AND ${effectiveEntryCurrencySql("e")}=? AND e.created_at<?
       ${start === undefined ? "" : "AND e.created_at>=?"} ${id ? "AND e.id=?" : ""}`;
  // A free member may have never downloaded any inventory. The server
  // supplies only the affected tally keys. Include local offline edits too.
  const stock = await getAppMetaInTx(db, stockKey(vault));
  const pending = "CASE WHEN i.account_id IN ('',?) THEN i.pending END";
  // Once the cash snapshot is available it supersedes old inventory cached
  // on this device, which may have stopped refreshing after Gold expired.
  const inventory = stock === null ? `COALESCE(${pending},i.confirmed)` : pending;
  return db.getAllAsync<CashSource>(
    `WITH movements AS (
   SELECT e.vault_id, e.relationship_id,'private' AS source,e.id,
     CASE e.type WHEN 'payment' THEN 'in' ELSE 'out' END AS direction,
     CAST(ROUND(e.amount_afn * 100) AS INTEGER) AS amount_minor,
     e.created_at AS occurred_at_ms, e.receipt_method AS method, 0 AS pending
   FROM entries e
   WHERE ${privateRange}
     AND e.type IN ('payment','debt') AND e.deleted_at IS NULL AND e.is_deleted=0
     AND e.disputed_at IS NULL AND e.transfer_id IS NULL AND e.transfer_side IS NULL
     AND e.hawala_id IS NULL
     AND json_extract(e.field_hlcs,'$.bill_balance') IS NULL
   UNION ALL
   SELECT tl.vault_id,tl.relationship_id,'shared',te.id,
     CASE WHEN te.direction=CASE tl.role WHEN 'a' THEN 'b_to_a' ELSE 'a_to_b' END THEN 'in' ELSE 'out' END,
     te.amount_minor,te.occurred_at,te.receipt_method,
     (te.status='pending' OR te.local_pending<>0 OR te.local_action_pending<>0)
   FROM tab_links tl JOIN tab_entries te ON te.tab_id=tl.tab_id
   WHERE tl.vault_id=? AND tl.currency=? AND te.occurred_at<?
     ${start === undefined ? "" : "AND te.occurred_at>=?"} ${id ? "AND te.id=?" : ""}
     AND te.kind='entry' AND te.voided_by_entry_id IS NULL AND te.removal_state IS NOT 'approved'
     AND te.status IN ('accepted','recorded','pending') AND te.direction IN ('a_to_b','b_to_a')
  )
  SELECT m.source,m.id,u.display_name AS name,
    ${summary ? "" : "r.user_b_id AS person_id,r.id AS relationship_id,r.archived_at,"}
    m.direction,m.amount_minor,
    m.occurred_at_ms,m.method,m.pending,? AS currency
  FROM movements m
  JOIN relationships r ON r.id=m.relationship_id AND r.vault_id=m.vault_id
  JOIN users u ON u.id=r.user_b_id
  WHERE m.amount_minor>0
    AND m.source||':'||m.id NOT IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (
    SELECT 1 FROM book_inventory i WHERE i.vault_id=m.vault_id AND i.kind=m.source AND i.id=m.id
      AND json_array_length(${inventory},'$.stock')>0
      AND json_extract(${inventory},'$.voided') IS NOT 1)`,
    ...(longRange ? [vault, end, start, currency] : args),
    ...args,
    currency,
    stock ?? "[]",
    owner,
    owner,
  );
}

// The journal keeps these rows (keepHawalas). A hawala that waits on this phone
// moves its cash as soon as it is recorded, like the balances.
export async function hawalaCashCurrencies(db: SQLiteTx, vault: string) {
  const rows = await db.getAllAsync<{ currency: string }>(
    "SELECT DISTINCT currency FROM book_hawala_cash WHERE vault_id=? AND (cash_in OR cash_out)",
    vault,
  );
  return [...rows, ...(await queuedHawalaCash(db, vault))].map((r) => r.currency);
}

export async function hawalaCashRows(
  db: SQLiteTx,
  vault: string,
  currency: string,
  end: number,
  start = 0,
) {
  const saved = await db.getAllAsync<HawalaCash>(
    `SELECT id, number, currency, occurred_at_ms,
      COALESCE(cash_in_minor, CASE WHEN cash_in THEN amount_minor ELSE 0 END) AS cash_in,
      COALESCE(cash_out_minor, CASE WHEN cash_out THEN amount_minor ELSE 0 END) AS cash_out
     FROM book_hawala_cash WHERE vault_id=? AND currency=? AND occurred_at_ms>=? AND occurred_at_ms<?
     AND (cash_in OR cash_out)`,
    vault,
    currency,
    start,
    end,
  );
  const unsent = (await queuedHawalaCash(db, vault)).filter(
    (row) => row.currency === currency && row.occurred_at_ms >= start && row.occurred_at_ms < end,
  );
  return [...saved, ...unsent];
}

export function readCashBook(
  session: SessionSnapshot,
  vault: string,
  requested: string,
  date: string,
) {
  return withBookStore(session, vault, "read", (db, caps) =>
    snapshot(db, caps, vault, requested, date),
  );
}

async function snapshot(
  db: SQLiteTx,
  caps: Access,
  vault: string,
  requested: string,
  date: string,
) {
  if (!caps.canAccessTransactions) throw denied();
  const enabled = (await getEnabledCurrencies(vault)).filter(cashCurrency);
  const tx = await readTransactionRows(db, vault, caps);
  const posted = tx.map(postedCashTransaction);
  const records = await db.getAllAsync<StoredCash>(
    "SELECT * FROM book_cashbook WHERE vault_id=?",
    vault,
  );
  const choices = new Set([
    ...enabled,
    ...(await listLedgerCurrencies(vault)).filter(cashCurrency),
    ...(await hawalaCashCurrencies(db, vault)),
    ...cashExchangeCurrencies(records, caps.owner),
  ]);
  for (const row of posted) {
    if (row && !row.deleted && cashCurrency(row.currency)) choices.add(row.currency);
  }
  for (const row of records) {
    if (row.kind === "day" && (row.confirmed || !row.account_id || row.account_id === caps.owner))
      choices.add(row.id.slice(0, 3));
  }
  const currency = choices.has(requested) ? requested : ([...choices][0] ?? "");
  const missing = currency
    ? !!(await db.getFirstAsync(
        `SELECT 1 FROM tab_links tl JOIN relationships r ON r.id=tl.relationship_id AND r.vault_id=tl.vault_id
    WHERE tl.vault_id=? AND tl.currency=? AND
    (tl.last_synced_at IS NULL OR tl.last_error IS NOT NULL OR (${unknownHistorySql()})) LIMIT 1`,
        vault,
        currency,
      ))
    : false;
  const end = shiftLocalDay(transactionTime(date), 1);
  const customers = currency ? await customerFlows(db, vault, caps.owner, currency, end) : [];
  const costs = caps.canReadInventory
    ? await readSaleCosts(
        db,
        vault,
        caps,
        tx,
        posted.filter((row) => row && row.currency === currency && row.date <= date),
      )
    : null;
  const supportsExchanges = (await getAppMetaInTx(db, exchangeKey(vault))) === "1";
  const book = deriveCashBook(
    currency,
    date,
    [...choices],
    enabled,
    caps,
    records,
    customers,
    tx,
    missing,
    currency ? await hawalaCashRows(db, vault, currency, end) : [],
    supportsExchanges,
    costs ?? undefined,
  );
  // A shop with two drawers must never read one of them as the whole day.
  const others: NonNullable<CashBook["others"]> = [];
  for (const code of choices) {
    if (code === currency) continue;
    const { day, rows } = deriveCashBook(
      code,
      date,
      [...choices],
      enabled,
      caps,
      records,
      await customerFlows(db, vault, caps.owner, code, end),
      tx,
      false,
      await hawalaCashRows(db, vault, code, end),
      supportsExchanges,
    );
    if (rows.some((row) => row.cash === true))
      others.push({ currency: code, amount: cashChange(day) });
  }
  return { ...book, others };
}

async function find(
  db: SQLiteTx,
  vault: string,
  caps: Access,
  kind: CashRecord["kind"],
  id: string,
) {
  const row = await db.getFirstAsync<StoredCash>(
    "SELECT * FROM book_cashbook WHERE vault_id=? AND kind=? AND id=?",
    vault,
    kind,
    id,
  );
  if (row?.account_id && row.account_id !== caps.owner) throw denied();
  return row ? decodeCash(row) : cashBase(null);
}

async function put(
  db: SQLiteTx,
  vault: string,
  owner: string,
  kind: CashRecord["kind"],
  id: string,
  state: CashState,
) {
  if (!state.confirmed && !state.pending) {
    await db.runAsync(
      "DELETE FROM book_cashbook WHERE vault_id=? AND kind=? AND id=?",
      vault,
      kind,
      id,
    );
    return;
  }
  const encode = (r: CashRecord | null) => (r ? JSON.stringify(r) : null);
  await db.runAsync(
    `INSERT INTO book_cashbook(vault_id,kind,id,account_id,confirmed,pending,sending,problem)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(vault_id,kind,id) DO UPDATE SET account_id=excluded.account_id,
    confirmed=excluded.confirmed,pending=excluded.pending,sending=excluded.sending,problem=excluded.problem`,
    vault,
    kind,
    id,
    state.pending ? owner : "",
    encode(state.confirmed),
    encode(state.pending),
    encode(state.sending),
    state.problem,
  );
}

type Change =
  | { day: CashDay; opening: number | null; counted: number | null }
  | { row: CashMovement; cash: boolean }
  | { discard: true; row: CashMovement }
  | { discard: true; day: CashDay };

// Called inside the tally's own SQLite transaction. A shared proposal or
// credit hold may have no visible ledger row yet. The mark is inert until
// that exact amount, date, direction and currency are admitted.
export async function saveOutgoingCash(
  db: SQLiteTx,
  vault: string,
  session: SessionSnapshot,
  kind: "private" | "shared",
  id: string,
  occurredAt: number,
  currency: string,
  amount: number,
  cash: boolean,
) {
  const caps = await reportBookAccess(db, vault, session);
  if (!caps.canAccessTransactions || !caps.canCreate) throw denied();
  const mark = cashRecord(
    {
      kind,
      id,
      mutation_id: randomUUID().toLowerCase(),
      revision: 0,
      direction: "out",
      currency,
      amount_minor: toMinorUnits(amount),
      occurred_at_ms: occurredAt,
      cash,
    },
    true,
  );
  await db.runAsync(
    "INSERT INTO book_cashbook(vault_id,kind,id,account_id,pending) VALUES(?,?,?,?,?)",
    vault,
    kind,
    id,
    caps.owner,
    JSON.stringify(mark),
  );
  await markBackupChange(db);
}

async function stillMatches(
  db: SQLiteTx,
  vault: string,
  owner: string,
  mark: Extract<CashRecord, { kind: "private" | "shared" }>,
) {
  const sources = await customerFlows(
    db,
    vault,
    owner,
    mark.currency,
    mark.occurred_at_ms + 1,
    mark.id,
  );
  return sources.some((source) => matchesSource(mark, source));
}

export function changeCash(
  session: SessionSnapshot,
  vault: string,
  currency: string,
  edit: Change,
) {
  return withBookStore(session, vault, "write", async (db, caps) => {
    if (!caps.canAccessTransactions || !cashCurrency(currency)) throw denied();
    const row = "row" in edit ? edit.row : null;
    const kind = row ? row.source : "day";
    if (kind === "transaction" || kind === "hawala" || kind === "exchange") throw denied();
    const id = "day" in edit ? cashDayId(currency, edit.day.date) : edit.row.id;
    const state = await find(db, vault, caps, kind, id);
    const token = "day" in edit ? edit.day.token : edit.row.token;
    if (token !== cashToken(state)) throw changed();
    if ("discard" in edit) {
      if (!state.problem || !(caps.canCreate || caps.canEdit)) throw denied();
      await put(db, vault, caps.owner, kind, id, cashBase(state.confirmed));
    } else {
      if (!canWriteCash(caps, state)) throw denied();
      // The visible totals can change between tapping Save and obtaining the
      // ledger lock, even when nobody else touched the count itself.
      if ("day" in edit) {
        const current = await snapshot(db, caps, vault, currency, edit.day.date);
        if (current.currency !== currency || !sameCountBasis(edit.day, current.day))
          throw changed();
      }
      const base = {
        kind,
        id,
        mutation_id: randomUUID().toLowerCase(),
        revision: state.confirmed?.revision ?? 0,
      };
      const next = cashRecord(
        "row" in edit
          ? {
              ...base,
              direction: edit.row.kind === "received" ? "in" : "out",
              currency,
              amount_minor: Number(edit.row.amount),
              occurred_at_ms: edit.row.occurredAt,
              cash: edit.cash,
            }
          : { ...base, opening_minor: edit.opening, counted_minor: edit.counted },
        true,
      );
      if ((next.kind === "private" || next.kind === "shared") && !(await stillMatches(db, vault, caps.owner, next)))
        throw changed();
      await put(db, vault, caps.owner, kind, id, { ...state, pending: next, problem: null });
    }
    await markBackupChange(db);
  });
}

export function changeCashExchange(
  session: SessionSnapshot,
  vault: string,
  edit: CashExchangeDraft | "void" | "discard",
  original?: CashMovement,
) {
  return withBookStore(session, vault, "write", async (db, caps) => {
    if (!caps.canAccessTransactions || (original && original.source !== "exchange")) throw denied();
    const id = original?.id ?? randomUUID().toLowerCase();
    const state = await find(db, vault, caps, "exchange", id);
    const current = state.sending ?? state.confirmed ?? state.pending;
    if ((original && (!current || original.token !== cashToken(state))) ||
      (current && current.kind !== "exchange")) throw changed();
    if (edit === "discard") {
      if (!state.problem || !(caps.canCreate || caps.canEdit || caps.canDelete)) throw denied();
      await put(db, vault, caps.owner, "exchange", id, cashBase(state.confirmed));
    } else {
      if ((await getAppMetaInTx(db, exchangeKey(vault))) !== "1") throw denied();
      if (edit === "void" && !state.confirmed && !state.sending) {
        if (!current || !(caps.canCreate || caps.canDelete)) throw denied();
        await put(db, vault, caps.owner, "exchange", id, cashBase(null));
      } else {
        if (current?.voided) throw changed();
        if (edit === "void") {
          if (!current || !caps.canDelete) throw denied();
        } else {
          if (!canWriteCash(caps, state)) throw denied();
          const enabled = await getEnabledCurrencies(vault);
          const choices = new Set([...enabled, current?.from_currency, current?.to_currency]);
          if (!choices.has(edit.from_currency) || !choices.has(edit.to_currency))
            throw denied();
        }
        const next = cashRecord({
          ...(edit === "void" ? current : edit),
          kind: "exchange",
          voided: edit === "void",
          id,
          mutation_id: randomUUID().toLowerCase(),
          revision: state.confirmed?.revision ?? 0,
        }, true);
        await put(db, vault, caps.owner, "exchange", id, { ...state, pending: next, problem: null });
      }
    }
    await markBackupChange(db);
  });
}

async function cashCorrection(vault: string, work: () => Promise<unknown>): Promise<BookCorrectionResult<void>> {
  try {
    await work();
    return { ok: true, value: undefined };
  } catch (error) {
    if (error instanceof CashBookChangedError || error instanceof SessionChangedError ||
        getActiveVaultIdSyncMaybe() !== vault)
      return { ok: false, reason: "changed" };
    return { ok: false, reason: error instanceof TransactionAccessError ? "forbidden" : "unavailable" };
  }
}

export function correctCashCount(
  session: SessionSnapshot,
  vault: string,
  currency: string,
  expected: CashDay,
  edit: "delete" | { opening: number | null; counted: number | null },
): Promise<BookCorrectionResult<void>> {
  const values = edit === "delete" ? { opening: null, counted: null } : edit;
  return cashCorrection(vault, () => changeCash(session, vault, currency, { day: expected, ...values }));
}

export function correctCashExchange(
  session: SessionSnapshot,
  vault: string,
  expected: CashMovement,
  edit: "delete" | CashExchangeDraft,
): Promise<BookCorrectionResult<void>> {
  return cashCorrection(vault, () => changeCashExchange(session, vault, edit === "delete" ? "void" : edit, expected));
}

export async function classifyCashMovement(
  session: SessionSnapshot,
  vault: string,
  currency: string,
  expected: CashMovement,
  cash: boolean,
): Promise<BookCorrectionResult<void>> {
  if (!expected.canClassify) return { ok: false, reason: "forbidden" };
  if (expected.source !== "transaction")
    return cashCorrection(vault, () => changeCash(session, vault, currency, { row: expected, cash }));
  const transaction = expected.transaction;
  if (!transaction || transaction.currency !== currency) return { ok: false, reason: "changed" };
  const result = await correctTransaction(session, vault, transaction, {
    ...transaction, payment_method: cash ? "cash" : "other",
  });
  return result.ok ? { ok: true, value: undefined } : result;
}

export function cashCursor(session: SessionSnapshot, vault: string) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    if (!caps.canAccessTransactions) throw denied();
    const cursor = Number(await getAppMetaInTx(db, cursorKey(vault)));
    return Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
  });
}

export function receiveCash(
  session: SessionSnapshot,
  vault: string,
  records: CashRecord[],
  pull: boolean,
  stockTallies?: string[],
  supportsExchanges?: boolean,
) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    if (!caps.canAccessTransactions) throw denied();
    if (supportsExchanges !== undefined)
      await setAppMetaInTx(db, exchangeKey(vault), supportsExchanges ? "1" : "0");
    if (stockTallies !== undefined) {
      await setAppMetaInTx(db, stockKey(vault), JSON.stringify(stockTallies));
      // A refused or voided append can never move cash. Only retire
      // an unconfirmed mark. A credit hold or pending review can still pass.
      const retired = await db.runAsync(
        `DELETE FROM book_cashbook AS m WHERE vault_id=? AND account_id IN ('',?)
         AND confirmed IS NULL AND pending IS NOT NULL AND (
           (kind='private' AND EXISTS (SELECT 1 FROM event_log ev WHERE ev.vault_id=m.vault_id
             AND ev.target_id=m.id AND ev.event_type='entry_created' AND ev.rejected_at IS NOT NULL))
           OR (kind='shared' AND EXISTS (SELECT 1 FROM tab_failed_ops f WHERE f.vault_id=m.vault_id
             AND f.id=m.id AND f.op='append'))
           OR (kind='shared' AND EXISTS (SELECT 1 FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id
             WHERE l.vault_id=m.vault_id AND e.id=m.id AND e.local_pending=0 AND e.local_action_pending=0
             AND (e.voided_by_entry_id IS NOT NULL OR e.removal_state='approved' OR e.status='disputed')))
         )`,
        vault,
        caps.owner,
      );
      if (retired.changes) await markBackupChange(db);
    }
    if (!records.length) return;
    const rows = await db.getAllAsync<StoredCash>(
      `SELECT * FROM book_cashbook WHERE vault_id=? AND id IN (${records.map(() => "?").join(",")})`,
      vault,
      ...records.map((record) => record.id),
    );
    const existing = new Map(rows.map((row) => [row.kind + ":" + row.id, row]));
    let changed = false;
    for (const record of records) {
      const row = existing.get(record.kind + ":" + record.id);
      const local = row ? decodeCash(row) : cashBase(null);
      const next = mergeCash(local, record);
      if (next !== local) {
        await put(db, vault, row?.account_id || caps.owner, record.kind, record.id, next);
        changed = true;
      }
    }
    if (changed) await markBackupChange(db);
    if (pull)
      await setAppMetaInTx(db, cursorKey(vault), String(records[records.length - 1].revision));
  });
}

/** A mark on a shared tally that the other side has not answered yet. The server
 * takes it only after the answer, so this phone has nothing to send for now.
 * `m` is its row in book_cashbook. */
export const unansweredCash = `(m.kind='shared' AND EXISTS (SELECT 1 FROM tab_entries e
  JOIN tab_links l ON l.tab_id=e.tab_id WHERE l.vault_id=m.vault_id AND e.id=m.id
  AND e.status='pending' AND e.local_pending=0 AND e.local_action_pending=0))`;

export function nextCash(session: SessionSnapshot, vault: string, skip: Set<string>) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    if (!caps.canAccessTransactions) throw denied();
    const row = await db.getFirstAsync<StoredCash>(
      `SELECT * FROM book_cashbook m WHERE vault_id=?
    AND account_id IN ('',?) AND pending IS NOT NULL AND problem IS NULL
    AND (kind IN ('day','exchange')
      OR (kind='private' AND EXISTS (SELECT 1 FROM entries e WHERE e.vault_id=m.vault_id AND e.id=m.id))
      OR (kind='shared' AND EXISTS (SELECT 1 FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id
        WHERE l.vault_id=m.vault_id AND e.id=m.id AND e.status<>'pending'
        AND e.local_pending=0 AND e.local_action_pending=0)))
    AND kind||':'||id NOT IN (SELECT value FROM json_each(?)) ORDER BY rowid LIMIT 1`,
      vault,
      caps.owner,
      JSON.stringify([...skip]),
    );
    if (!row) return null;
    const state = decodeCash(row);
    const request = (state.sending ?? state.pending)!;
    const permission = cashPermission(request);
    const permitted = permission === "entry.delete" ? caps.canDelete : permission === "entry.amend" ? caps.canEdit : caps.canCreate;
    if (!permitted) {
      await put(db, vault, caps.owner, row.kind, row.id, {
        ...state,
        sending: null,
        problem: "blocked",
      });
      return "blocked" as const;
    }
    if (!state.sending)
      await put(db, vault, caps.owner, row.kind, row.id, { ...state, sending: request });
    return request;
  });
}

export function rejectCash(
  session: SessionSnapshot,
  vault: string,
  request: CashRecord,
  conflict: boolean,
) {
  return withBookStore(session, vault, "sync", async (db, caps) => {
    if (!caps.canAccessTransactions) throw denied();
    const { kind, id } = request;
    const state = await find(db, vault, caps, kind, id);
    if (state.sending?.mutation_id !== request.mutation_id) return;
    // When both copies of the tally have changed, its old mark no longer
    // applies anywhere. Only retire that exact rejected draft. Never drop a
    // newer edit, a failed count, or a mark waiting for its parent to sync.
    const obsolete =
      conflict &&
      (request.kind === "private" || request.kind === "shared") &&
      state.pending?.mutation_id === request.mutation_id &&
      !(await stillMatches(db, vault, caps.owner, request));
    await put(
      db,
      vault,
      caps.owner,
      kind,
      id,
      obsolete
        ? cashBase(state.confirmed)
        : { ...state, sending: null, problem: conflict ? "conflict" : "blocked" },
    );
    await markBackupChange(db);
  });
}
