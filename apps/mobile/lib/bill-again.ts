// "Record again" for bills. Two ways lead to it:
//  - the old bill is gone (deleted, or never accepted): the same lines, date,
//    discount and payment in a new form, with a new number;
//  - money is still open on the old bill, so its customer can't change there. The
//    new bill is saved first (lib/bill-replacement.ts), the old one is deleted
//    after its own question. Until then the old one says that it still counts.
import { captureCurrentSession } from "./auth";
import { ltrIsolate } from "./bidi";
import {
  billNumber,
  billStockMatches,
  hasBillDebt,
  nextBillNumber,
  startBill,
  type BillDraft,
  type BillRow,
  type DraftLine,
} from "./bill-book";
import { billBookCopy } from "./bill-book-copy";
import {
  copyBillForReplacement,
  dismissBillReplacement,
  listBillReplacementNotes,
  readBillRemoval,
  removeOriginalBillForReplacement,
  saveBillReplacement,
  type BillReplacementNote,
  type BillReplacementReason,
} from "./bill-replacement";
import { dropDraft, keepDraft, readDraft } from "./correction-draft";
import { setAppMeta } from "./db";
import { getAccountIdSync, getAppMetaSync } from "./db-tx";
import { getLocale, t } from "./i18n";
import { inventoryCopy } from "./inventory-copy";
import { hasGold } from "./pro";
import { proCopy } from "./pro-copy";
import { isMetal } from "./receipt-method";
import type { RecordQuestion, RecordText, RecordValue } from "./record-view";
import { transactionCopy } from "./transaction-copy";
import type { BookTransaction, TransactionInput } from "./transaction-model";
import { syncTransactions } from "./transaction-sync";
import { needsReview, transactionTime } from "./transaction-view";

/** A form that opens filled in. `photos`: the old bill had some, they stay behind.
 *  `of`: the version of the old bill it was written from. */
export type BillAgain = { draft: BillDraft; photos: boolean; of?: string };

/** What the bill form can't hold is not offered again. */
export const canRecordAgain = (bill: BillRow) => !isMetal(bill.currency) && billStockMatches(bill);

/** What the form holds, as a bill of its own: another number, and the cost of the
 *  products as the old bill had written them down. */
export function againDraft(from: BillDraft, bill: BillRow, number: string): BillDraft {
  const costs = new Map(
    bill.stock?.map((line) => [line.product_id + (line.size_id ?? ""), line.unit_cost_minor]),
  );
  return {
    ...from,
    number,
    payment:
      from.payment ??
      (!bill.bill.paid_minor ? "unpaid" : bill.payment_method === "bank" ? "bank" : "cash"),
    items: from.items.map((line) => {
      const minor =
        line.productId && !line.catalogCost
          ? costs.get(line.productId + (line.size_id ?? ""))
          : undefined;
      return minor === undefined
        ? line
        : { ...line, catalogCost: { currency: bill.currency, minor } };
    }),
  };
}

export function billAgain(
  bill: BillRow,
  rows: readonly BookTransaction[],
  photos = false,
): BillAgain {
  const from = startBill(bill.currency, bill, billBookCopy[getLocale()].amount);
  return { draft: againDraft(from, bill, nextBillNumber(rows)), photos, of: bill.mutation_id };
}

/** Whether the old bill was changed after this form was begun. */
export const billChangedSince = (again: BillAgain | null | undefined, bill: BillRow) =>
  !!again?.of && again.of !== bill.mutation_id;

/** The bill as it is now, in a form that was begun from an older version of it. The
 *  new number and the other customer stay: the form was opened for them. */
export function billAgainFrom(bill: BillRow, typed: BillAgain): BillAgain {
  const { number, customer, customerId } = typed.draft;
  const from = startBill(bill.currency, bill, billBookCopy[getLocale()].amount);
  const draft = againDraft(from, bill, number);
  if (customerId !== bill.bill.customer_id) {
    Object.assign(draft, { customer, customerId });
    // Without a customer the bill has to be paid.
    if (!customerId) Object.assign(draft, { payment: "cash", paid: null });
  }
  return { draft, photos: typed.photos, of: bill.mutation_id };
}

// ─── From the message "Bill 24 deleted" to the form ─────────────────────────
// The message outlives the page, so the form it opens is kept outside the pages.
let waiting: { token: string; scope: string; again: BillAgain } | null = null;
let count = 0;
const scopeOf = (vault: string) => JSON.stringify([getAccountIdSync(), vault]);

export function holdBill(vault: string, again: BillAgain): string {
  waiting = { token: String(++count), scope: scopeOf(vault), again };
  return waiting.token;
}

export function heldBill(vault: string, token: string | undefined): BillAgain | null {
  return token && waiting?.token === token && waiting.scope === scopeOf(vault)
    ? waiting.again
    : null;
}

// ─── A form that was begun and not saved ────────────────────────────────────

const text = (value: unknown): value is string => typeof value === "string";
const optional = (value: unknown) => value === undefined || text(value);

function isLine(value: unknown): value is DraftLine {
  const line = value as DraftLine | null;
  return (
    !!line &&
    Number.isInteger(line.key) &&
    text(line.name) &&
    text(line.quantity) &&
    text(line.price) &&
    optional(line.productId)
  );
}

function isBillDraft(value: unknown): value is BillDraft {
  const draft = value as BillDraft | null;
  return (
    !!draft &&
    text(draft.number) &&
    text(draft.note) &&
    text(draft.customer) &&
    text(draft.date) &&
    text(draft.currency) &&
    text(draft.discount) &&
    typeof draft.percent === "boolean" &&
    (draft.paid === null || text(draft.paid)) &&
    optional(draft.customerId) &&
    optional(draft.payment) &&
    Array.isArray(draft.items) &&
    draft.items.length > 0 &&
    draft.items.every(isLine)
  );
}

/** Known on the first frame of the old bill. */
export function readBillDraft(vault: string, id: string): BillAgain | null {
  const value = readDraft<BillAgain>(vault, id, "bill")?.value;
  if (!value || !isBillDraft(value.draft)) return null;
  return {
    draft: value.draft,
    photos: !!value.photos,
    // Without a version nobody can say that the bill was changed.
    ...(text(value.of) && { of: value.of }),
  };
}
export const keepBillDraft = (vault: string, id: string, value: BillAgain) =>
  keepDraft(vault, { id, kind: "bill", value });
export const dropBillDraft = dropDraft;

// ─── The two bills ──────────────────────────────────────────────────────────

/** Whether a bill still stands in the book: not deleted, or the server has not let it
 *  go (yet). */
export const billStands = (row: BookTransaction) =>
  !row.deleted || (!!row.server && !row.server.deleted);

/** Deleted here, and the server did not accept that. */
export const deletionRefused = (row: BookTransaction) =>
  row.deleted && needsReview(row) && billStands(row);

/** The new bill of this old one, while both count. A new bill that is not there
 *  any more is no second bill. */
export function replacementOf(
  notes: readonly BillReplacementNote[],
  originalId: string,
): BillReplacementNote | undefined {
  return notes.find(
    (note) => note.originalId === originalId && note.replacementStatus !== "missing",
  );
}

/** The new bill is gone from the book, so the old one can be recorded once more. */
const newBillGone = (note: BillReplacementNote) =>
  note.replacementStatus === "missing" || note.refusal === "changed";

/** Whether this bill was already recorded again, here or by somebody else. The data
 *  layer allows one new bill at a time. */
export const recordedAgain = (notes: readonly BillReplacementNote[], originalId: string) =>
  notes.some(
    (note) =>
      note.originalId === originalId &&
      !newBillGone(note) &&
      note.refusal !== "replacement_source_alive",
  );

const billRow = (row: BookTransaction | undefined): BillRow | undefined =>
  row?.bill ? { ...row, bill: row.bill } : undefined;

/** The bill that this one was recorded for, while it still counts. The server takes no
 *  new bill for this one until that one is gone. */
export function earlierBill(
  notes: readonly BillReplacementNote[],
  rows: readonly BookTransaction[],
  id: string,
): BillRow | undefined {
  const source =
    rows.find((row) => row.id === id)?.replaces_bill?.id ??
    notes.find((n) => n.replacementId === id && !n.refusal)?.originalId ??
    notes.find((n) => n.originalId === id && n.refusal === "replacement_source_alive")
      ?.blockingSourceId;
  return billRow(rows.find((row) => row.id === source && billStands(row)));
}

/** Both bills of a note that still stand in the book, one note for an old bill. Where
 *  somebody else was faster, theirs is the new one: ours was not kept. */
export function openReplacements(
  notes: readonly BillReplacementNote[],
  rows: readonly BookTransaction[],
): BillReplacementNote[] {
  if (!notes.length) return [];
  const standing = new Map(rows.filter(billStands).map((row) => [row.id, row]));
  const open = new Map<string, BillReplacementNote>();
  for (const note of notes) {
    const id = note.competingReplacementId ?? note.replacementId;
    const other = standing.get(id);
    if (!other || !standing.has(note.originalId) || note.replacementStatus === "missing") continue;
    // Both the admitted copy and our refusal can arrive. Keep the explanation.
    if (open.has(note.originalId) && !note.refusal) continue;
    open.set(
      note.originalId,
      id === note.replacementId
        ? note
        : { ...note, replacementId: id, replacementNumber: billNumber(id, other.bill) },
    );
  }
  return [...open.values()];
}

/** The new bill of this old one, if the server did not accept it. It never counted,
 *  and what it says goes into the next one. */
export function neverAccepted(
  notes: readonly BillReplacementNote[],
  rows: readonly BookTransaction[],
  originalId: string,
): BillRow | undefined {
  const note = notes.find((n) => n.originalId === originalId && !n.refusal);
  const row = note && rows.find(({ id }) => id === note.replacementId);
  return row && needsReview(row) && !row.server ? billRow(row) : undefined;
}

/** The old bill that still counts, seen from a new one that was not accepted. */
export function originalOf(
  notes: readonly BillReplacementNote[],
  rows: readonly BookTransaction[],
  replacementId: string,
): BillRow | undefined {
  const note = notes.find((n) => n.replacementId === replacementId && !n.refusal);
  return billRow(
    note && rows.find((row) => row.id === note.originalId && !row.deleted && !needsReview(row)),
  );
}

/** New bills the server did not take, which nothing else in the book tells about.
 *  What was typed is still there (readBillDraft). */
export const refusedReplacements = (
  notes: readonly BillReplacementNote[],
  both: readonly BillReplacementNote[],
) => notes.filter((n) => n.refusal && !both.some((open) => open.originalId === n.originalId));

/** Seen. The bill can be recorded once more. */
export async function forgetRefusal(vault: string, note: BillReplacementNote): Promise<void> {
  await dismissBillReplacement(
    await captureCurrentSession(),
    vault,
    note.originalId,
    note.replacementId,
  );
}

/** Both bills stay. Nothing reminds of the old one any more. */
export async function keepBothBills(
  vault: string,
  notes: readonly BillReplacementNote[],
  originalId: string,
): Promise<boolean> {
  const session = await captureCurrentSession();
  let kept = true;
  for (const note of notes) {
    if (note.originalId !== originalId) continue;
    const { ok } = await dismissBillReplacement(session, vault, originalId, note.replacementId);
    kept = ok && kept;
  }
  return kept;
}

/** Whether the old bill can go now. Only when the new one is safe: accepted by the
 *  server, or written on a phone that has no account. If one of the two was changed
 *  since they were tied together, or the server refused to delete the old one before,
 *  it is deleted like any other bill. */
export function canGoNow(note: BillReplacementNote, rows: readonly BookTransaction[]): boolean {
  if (note.removal.ok) return true;
  const again = rows.some((row) => row.id === note.originalId && deletionRefused(row));
  if (note.replacementStatus !== "conflict" && note.removal.reason !== "changed" && !again)
    return false;
  const saved = rows.find((row) => row.id === note.replacementId);
  return !!saved && !saved.deleted && saved.revision > 0 && !needsReview(saved);
}

/** Why there is no new bill. `sourceId`: the bill that has to be deleted before. */
export type NoReplacement = { reason: BillReplacementReason; sourceId?: string };
export type ReplaceResult = { ok: true; id: string } | ({ ok: false } & NoReplacement);

type Session = Awaited<ReturnType<typeof captureCurrentSession>>;

/** The bill before the old one: "counts", "gone", or "pending" while its deletion is
 *  still on this phone only. */
async function earlierState(session: Session, vault: string, sourceId: string | undefined) {
  if (!sourceId) return "counts";
  const check = await readBillRemoval(session, vault, sourceId);
  if (check.ok) return "counts";
  if (check.reason === "already_removed" || check.reason === "missing") return "gone";
  return check.reason === "pending" ? "pending" : "counts";
}

/** Asked before the form is unlocked, so nobody fills it in for nothing. Only read,
 *  nothing is saved. */
export async function cannotReplace(
  vault: string,
  originalId: string,
): Promise<NoReplacement | null> {
  const session = await captureCurrentSession();
  const check = await readBillRemoval(session, vault, originalId);
  if (!check.ok) return { reason: check.reason };
  const ask = async (): Promise<NoReplacement | null> => {
    const copy = await copyBillForReplacement(session, vault, originalId, { kind: "cash" });
    if (copy.ok) return null;
    const { reason, sourceId } = copy;
    if (reason === "replacement_source_alive") {
      const state = await earlierState(session, vault, sourceId);
      // Only its note is left then, and that makes room (replaceBill).
      if (state === "gone") return null;
      return state === "pending" ? { reason: "pending" } : { reason, sourceId };
    }
    if (reason !== "replacement_exists" && reason !== "replacement_conflict") return null;
    const notes = await listBillReplacementNotes(session, vault);
    const mine = notes.ok ? notes.value.filter((note) => note.originalId === originalId) : [];
    // A new bill that is gone makes room for the next one, too.
    return mine.length && mine.every(newBillGone) ? null : { reason };
  };
  const answer = await ask();
  if (answer?.reason !== "pending") return answer;
  await sendNewBill(vault);
  return ask();
}

/** Saves the new bill. The old one is not touched. */
export async function replaceBill(
  vault: string,
  original: BillRow,
  input: TransactionInput,
): Promise<ReplaceResult> {
  const session = await captureCurrentSession();
  const customerId = input.bill?.customer_id;
  const read = async () => {
    const earlier = await listBillReplacementNotes(session, vault);
    for (const note of earlier.ok ? earlier.value : []) {
      if (note.originalId !== original.id) continue;
      const over =
        note.refusal === "replacement_source_alive"
          ? (await earlierState(session, vault, note.blockingSourceId)) === "gone"
          : newBillGone(note);
      if (over) await dismissBillReplacement(session, vault, original.id, note.replacementId);
    }
    return copyBillForReplacement(
      session,
      vault,
      original.id,
      customerId ? { kind: "customer", customerId } : { kind: "cash" },
    );
  };
  let copy = await read();
  if (!copy.ok && copy.reason === "replacement_source_alive") {
    // The earlier one was deleted here a moment ago, and that is still on its way.
    if ((await earlierState(session, vault, copy.sourceId)) === "pending") {
      await sendNewBill(vault);
      copy = await read();
    }
    if (!copy.ok && copy.reason === "replacement_source_alive")
      return (await earlierState(session, vault, copy.sourceId)) === "pending"
        ? { ok: false, reason: "pending" }
        : { ok: false, reason: copy.reason, sourceId: copy.sourceId };
  }
  if (!copy.ok) {
    // Saved the first time after all, and the answer was lost.
    if (copy.reason === "replacement_exists" && copy.replacementId) {
      const notes = await listBillReplacementNotes(session, vault);
      const note = notes.ok && replacementOf(notes.value, original.id);
      if (note && note.replacementId === copy.replacementId)
        return { ok: true, id: note.replacementId };
    }
    return { ok: false, reason: copy.reason };
  }
  if (copy.value.original.mutationId !== original.mutation_id)
    return { ok: false, reason: "changed" };
  const saved = await saveBillReplacement(session, copy.value, input);
  return saved.ok ? { ok: true, id: saved.value.replacementId } : saved;
}

/** The old bill may only go when the server has the new one. With internet that
 *  takes a moment, without it nobody waits. */
export async function sendNewBill(vault: string, wait = 6000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    syncTransactions(vault).catch(() => {}),
    new Promise<void>((done) => {
      timer = setTimeout(done, wait);
    }),
  ]);
  clearTimeout(timer);
}

export async function removeOldBill(vault: string, note: BillReplacementNote) {
  return removeOriginalBillForReplacement(
    await captureCurrentSession(),
    vault,
    note.originalId,
    note.replacementId,
  );
}

/** Why it can't be done, in the words of the bill book. `number`: the bill that has to
 *  be deleted before. */
export function billReasonText(reason: BillReplacementReason, number?: string): string {
  const locale = getLocale();
  const c = billBookCopy[locale];
  switch (reason) {
    case "missing":
    case "already_removed":
      return c.missing;
    case "pending":
      return c.pending;
    case "stock_forbidden":
      return hasGold() ? inventoryCopy[locale].readOnly : proCopy().stockRequired;
    case "balance_locked":
      return c.balanceLocked;
    case "customer_missing":
      return c.customerUnavailable;
    case "shared_customer":
      return c.sharedHint;
    case "same_customer":
      return c.otherCustomer;
    case "duplicate_number":
      return c.duplicateNumber;
    case "currency_disabled":
      return t("entry.currency.disabled");
    case "replacement_exists":
    case "replacement_conflict":
      return c.againOnce;
    case "replacement_source_alive":
      return number
        ? c.deleteFirst.replace("{number}", ltrIsolate(number))
        : transactionCopy[locale].saveFailed;
    case "replacement_not_saved":
      return c.newWaiting;
    default:
      return transactionCopy[locale].saveFailed;
  }
}

// ─── A copy that left the phone ─────────────────────────────────────────────

const sentKey = (vault: string) => `bills_sent:${getAccountIdSync() ?? "local"}:${vault}`;
/** Enough for the bills somebody still changes. The oldest ones go. */
const SENT_LIMIT = 300;

function sentBills(vault: string): string[] {
  try {
    const ids: unknown = JSON.parse(getAppMetaSync(sentKey(vault)) ?? "[]");
    return Array.isArray(ids) ? ids.filter(text) : [];
  } catch {
    return [];
  }
}

/** Printed or sent from this phone, so the customer may have it on paper. */
export const wasBillSent = (vault: string, id: string) => sentBills(vault).includes(id);

export function rememberBillSent(vault: string, id: string): void {
  const ids = sentBills(vault);
  if (ids[0] === id) return;
  const next = [id, ...ids.filter((old) => old !== id)].slice(0, SENT_LIMIT);
  void setAppMeta(sentKey(vault), JSON.stringify(next)).catch(() => {});
}

/** Money of this bill that stands in the customer's account. */
export const openMoney = (bill: BillRow | undefined) =>
  bill && hasBillDebt(bill) ? bill.amount_minor - bill.bill.paid_minor : 0;

/** What deleting this bill does to the money and the stock, all of it known before
 *  the question opens. `counted`: the bill as it counts now, nothing if it never
 *  did. `replaced`: the new bill is saved, this is the old one. */
export function deleteBillQuestion(
  bill: BillRow,
  counted: BillRow | undefined,
  options: { sent?: boolean; replaced?: boolean } = {},
): RecordQuestion {
  const { currency, amount_minor, date, bill: shown } = counted ?? bill;
  const name: RecordValue = { text: shown.customer || billBookCopy[getLocale()].walkIn };
  const open = openMoney(counted);
  const body: RecordText[] = [];
  if (options.replaced) body.push({ key: "againLeft" });
  if (counted) body.push({ key: "billSale" });
  if (open)
    body.push({ key: "billDebt", values: { amount: { money: { minor: open, currency } }, name } });
  if (counted?.stock?.length) body.push({ key: "stockBack" });
  if (options.sent) body.push({ key: "billSent" });
  body.push({ key: "cantUndo" });
  return {
    title: { key: "askDeleteBill", values: { number: { text: billNumber(bill.id, bill.bill) } } },
    about: {
      lead: [name, { money: { minor: amount_minor, currency } }],
      date: transactionTime(date),
      note: null,
    },
    body,
    confirm: "delete",
    red: true,
    undo: false,
  };
}
