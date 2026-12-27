import { matchesSource } from "../../../mobile/lib/cash-book-model";
import type { CashRecord, CashSource, TransactionInput } from "./mobile-domain";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "./web-auth";
import { cashChange } from "./web-cashbook";
import type { WebLedger } from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import { saveCash, saveSales } from "./web-record-saves";
import { transactionChange, type Transaction } from "./web-transactions";

export type WebBookCorrectionResult<Row> =
  | { ok: true; state: "saved" | "pending"; row: Row }
  | { ok: false; reason: "changed" | "forbidden" | "invalid" | "pending" | "unavailable" };

type Place = { session: WebSession; ledger: WebLedger; signal: AbortSignal };
type Version = { id: string; mutation_id: string; revision: number };
export type WebCashEdit =
  | { kind: "day"; opening_minor: number | null; counted_minor: number | null }
  | Pick<Extract<CashRecord, { kind: "exchange" }>,
      "kind" | "date" | "note" | "from_currency" | "to_currency" | "from_minor" | "to_minor">
  | "delete";

function currentSession(place: Place) {
  return !place.signal.aborted && isSameWebSession(getWebSession(), place.session);
}

function sameVersion(expected: Version, current: Version | null) {
  return current?.id === expected.id && current.mutation_id === expected.mutation_id &&
    current.revision >= expected.revision;
}

async function correct<Row extends Version>(
  place: Place,
  baseRevision: number,
  write: () => Promise<Row>,
): Promise<WebBookCorrectionResult<Row>> {
  if (!currentSession(place)) return { ok: false, reason: "changed" };
  try {
    const row = await write();
    if (!currentSession(place)) return { ok: false, reason: "changed" };
    return { ok: true, state: row.revision > baseRevision ? "saved" : "pending", row };
  } catch (error) {
    if (!currentSession(place)) return { ok: false, reason: "changed" };
    if (error instanceof WebApiError) {
      if (error.status === 409) return { ok: false, reason: "changed" };
      if (error.status === 403) return { ok: false, reason: "forbidden" };
      if (error.status === 400) return { ok: false, reason: "invalid" };
      if (!error.status || error.status >= 500) return { ok: false, reason: "pending" };
    }
    if (error instanceof WebLedgerError) {
      if (error.code === "permission_denied") return { ok: false, reason: "forbidden" };
      if (error.code === "transaction_conflict" || error.code === "cashbook_conflict")
        return { ok: false, reason: "changed" };
    }
    return { ok: false, reason: "unavailable" };
  }
}

/** Pass the row the form opened. A fresh feed row can confirm the same pending mutation. */
export async function correctWebTransaction(
  place: Place,
  expected: Transaction,
  edit: TransactionInput | "delete",
  current: Transaction | null = expected,
): Promise<WebBookCorrectionResult<Transaction>> {
  if (!current || !sameVersion(expected, current) || current.deleted)
    return { ok: false, reason: "changed" };
  let change;
  try {
    change = transactionChange(current, edit === "delete" ? null : edit);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  return correct(place, change.base_revision, async () => (await saveSales(place, [change], current))[0]);
}

/** A removed day has no saved amounts. A removed exchange is voided. */
export async function correctWebCashRecord(
  place: Place,
  expected: CashRecord,
  edit: WebCashEdit,
  current: CashRecord | null = expected,
): Promise<WebBookCorrectionResult<CashRecord>> {
  if (!current || expected.kind !== current.kind || !sameVersion(expected, current) ||
      (current.kind === "exchange" && current.voided))
    return { ok: false, reason: "changed" };
  let change: CashRecord;
  try {
    if (current.kind === "day" && (edit === "delete" || edit.kind === "day")) {
      const values = edit === "delete" ? { opening_minor: null, counted_minor: null } : edit;
      change = cashChange({ ...values, kind: "day" }, current.id, current.revision);
    } else if (current.kind === "exchange" && (edit === "delete" || edit.kind === "exchange")) {
      const values = edit === "delete" ? current : edit;
      change = cashChange({ ...values, kind: "exchange", voided: edit === "delete" }, current.id, current.revision);
    } else {
      return { ok: false, reason: "invalid" };
    }
  } catch {
    return { ok: false, reason: "invalid" };
  }
  return correct(place, change.revision, () => saveCash(place, change, current));
}

export async function classifyWebCashSource(
  place: Place,
  source: CashSource,
  cash: boolean,
  expected: CashRecord | null,
  current: CashRecord | null = expected,
): Promise<WebBookCorrectionResult<CashRecord>> {
  if ((expected ? !sameVersion(expected, current) : !!current) ||
      (current && !matchesSource(current, source)) || source.pending || source.method !== null)
    return { ok: false, reason: "changed" };
  let change: CashRecord;
  try {
    change = cashChange({
      kind: source.source, direction: source.direction, currency: source.currency,
      amount_minor: source.amount_minor, occurred_at_ms: source.occurred_at_ms, cash,
    }, source.id, current?.revision);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  return correct(place, change.revision, () => saveCash(place, change, current, source.name));
}
