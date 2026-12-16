import type { Calendar } from "./calendar";
import { toMinorUnits } from "./money";
import { canClassifyReceipt, type ReceiptMethod } from "./receipt-method";
import {
  datePresetRange,
  localDayStart,
  shiftLocalDay,
  type TallyDateRange,
} from "./tally-date-filter";
import type { BookTransaction } from "./transaction-model";
import { transactionDay } from "./transaction-view";

export const periods = ["today", "yesterday", "last7", "month"] as const;
export type ReportPeriod = (typeof periods)[number];

export const isMetal = (currency: string) => !canClassifyReceipt("payment", currency, false);

export function summaryRange(
  period: ReportPeriod,
  now: number,
  calendar: Calendar,
): TallyDateRange {
  if (period === "yesterday") return { start: shiftLocalDay(now, -1), end: localDayStart(now) };
  const { start } = datePresetRange(period, now, calendar);
  // Month-to-date. A future-dated entry isn't money received yet.
  return { start, end: shiftLocalDay(now, 1) };
}

export type Receipt = {
  id: string;
  source: "private" | "shared";
  person: string;
  currency: string;
  occurred_at: number;
  amount_minor: number;
  method: ReceiptMethod | null;
  pending: number;
};

export type SummaryBook = {
  id: string;
  name: string;
  currencies: string[];
  receipts: Receipt[];
  balances: { collect: number; pay: number; pending: boolean };
  transactions: Pick<
    BookTransaction,
    "kind" | "date" | "currency" | "amount_minor" | "status" | "deleted"
  >[];
  missing: boolean;
};

export function collections(rows: Receipt[], currency: string, range: TallyDateRange) {
  const payments: Receipt[] = [];
  let cash = BigInt(0),
    bank = BigInt(0),
    unclassified = BigInt(0),
    pending = BigInt(0);
  for (const row of rows) {
    if (
      isMetal(currency) ||
      row.currency !== currency ||
      row.occurred_at < range.start ||
      row.occurred_at >= range.end ||
      row.method === "other"
    )
      continue;
    const amount = BigInt(row.amount_minor);
    if (row.pending) pending += amount;
    else if (row.method !== "cash" && row.method !== "bank") unclassified += amount;
    else {
      payments.push(row);
      if (row.method === "cash") cash += amount;
      else bank += amount;
    }
  }
  return { cash, bank, payments, total: cash + bank, unclassified, pending };
}

export function businessSummary(books: SummaryBook[], currency: string, range: TallyDateRange) {
  const from = transactionDay(range.start),
    until = transactionDay(range.end);
  const transactions = {
    sale: BigInt(0),
    income: BigInt(0),
    purchase: BigInt(0),
    expense: BigInt(0),
  };
  let cash = BigInt(0),
    bank = BigInt(0),
    collect = BigInt(0),
    pay = BigInt(0);
  let pending = BigInt(0),
    unclassified = BigInt(0),
    count = 0;
  let missing = false,
    review = false;
  const breakdown = books.map((book) => {
    const receipts = collections(book.receipts, currency, range);
    cash += receipts.cash;
    bank += receipts.bank;
    count += receipts.payments.length;
    pending += receipts.pending;
    unclassified += receipts.unclassified;
    missing ||= book.missing || book.balances.pending;
    // Balance is always current, independent of the selected activity period.
    collect += BigInt(toMinorUnits(book.balances.collect));
    pay += BigInt(toMinorUnits(book.balances.pay));
    for (const row of book.transactions) {
      if (row.currency !== currency || row.date < from || row.date >= until) continue;
      // Match Transactions' local draft totals and surface conflicts explicitly.
      if (row.status === "conflict" || row.status === "blocked") review = true;
      if (!row.deleted) transactions[row.kind] += BigInt(row.amount_minor);
    }
    return {
      id: book.id,
      name: book.name,
      ...receipts,
      missing: book.missing || book.balances.pending,
    };
  });
  // A sale has no relationship to a repayment. Never sum those two sources.
  return {
    cash,
    bank,
    total: cash + bank,
    collect,
    pay,
    pending,
    unclassified,
    count,
    transactions,
    breakdown,
    missing,
    review,
  };
}
