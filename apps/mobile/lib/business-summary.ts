import type { Calendar } from "./calendar";
import { toMinorUnits } from "./money";
import { isMetal, type ReceiptMethod } from "./receipt-method";
import {
  datePresetRange,
  localDayStart,
  shiftLocalDay,
  type TallyDateRange,
} from "./tally-date-filter";
import type { BookTransaction } from "./transaction-model";
import { isIncome, transactionDay } from "./transaction-view";

export const periods = ["today", "yesterday", "last7", "month"] as const;
export type ReportPeriod = (typeof periods)[number];

export { isMetal };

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
  canAccessTransactions: boolean;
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
  // Sales and costs have a business date, never an inferred time of day.
  const daily = new Map<string, { start: number; incoming: bigint; outgoing: bigint }>();
  const hasTransactionsAccess = books.some((book) => book.canAccessTransactions);
  if (hasTransactionsAccess) {
    for (let start = range.start; start < range.end; start = shiftLocalDay(start, 1))
      daily.set(transactionDay(start), { start, incoming: BigInt(0), outgoing: BigInt(0) });
  }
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
    const bookCollect = BigInt(toMinorUnits(book.balances.collect));
    const bookPay = BigInt(toMinorUnits(book.balances.pay));
    collect += bookCollect;
    pay += bookPay;
    for (const row of book.canAccessTransactions ? book.transactions : []) {
      if (row.currency !== currency || row.date < from || row.date >= until) continue;
      // Match Transactions' local draft totals and surface conflicts explicitly.
      if (row.status === "conflict" || row.status === "blocked") review = true;
      if (row.deleted) continue;
      const day = daily.get(row.date);
      if (!day) continue;
      const value = BigInt(row.amount_minor);
      transactions[row.kind] += value;
      day[isIncome(row.kind) ? "incoming" : "outgoing"] += value;
    }
    return {
      id: book.id,
      name: book.name,
      collect: bookCollect,
      pay: bookPay,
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
    hasTransactionsAccess,
    partialTransactions: books.some((book) => !book.canAccessTransactions),
    transactions,
    businessTrend: [...daily.values()],
    breakdown,
    missing,
    review,
  };
}

// Use the same classified payments as the total. Local clock buckets work
// across DST transitions and month-to-date follows the chosen calendar.
export function collectionTrend(
  report: ReturnType<typeof businessSummary>,
  range: TallyDateRange,
  period: ReportPeriod,
) {
  const hourly = period === "today" || period === "yesterday";
  const points: { start: number; total: bigint }[] = [];
  if (hourly) {
    for (let hour = 0; hour < 24; hour += 4) {
      const time = new Date(range.start);
      points.push({ start: time.setHours(hour, 0, 0, 0), total: BigInt(0) });
    }
  } else {
    for (let day = range.start; day < range.end; day = shiftLocalDay(day, 1))
      points.push({ start: day, total: BigInt(0) });
  }
  const byDay = new Map(points.map((point) => [point.start, point]));
  for (const book of report.breakdown) {
    for (const payment of book.payments) {
      const point = hourly
        ? points[Math.floor(new Date(payment.occurred_at).getHours() / 4)]
        : byDay.get(localDayStart(payment.occurred_at));
      if (point) point.total += BigInt(payment.amount_minor);
    }
  }
  return points;
}
