import type { Calendar } from "./calendar";
import type { CashDay } from "./cash-book-model";
import type { StockLine } from "./inventory-model";
import { toMinorUnits } from "./money";
import { isMetal, type ReceiptMethod } from "./receipt-method";
import { profitOf, type Profit, type ProfitRow } from "./profit";
import type { Commission } from "./profit-data";
import { CostRemainder, saleCost, type CostCatalog } from "./sale-cost";
import {
  calendarDay,
  datePresetRange,
  localDayStart,
  shiftLocalDay,
  type TallyDateRange,
} from "./tally-date-filter";
import type { BookTransaction } from "./transaction-model";
import { isIncome, transactionDay } from "./transaction-view";

export const periods = ["today", "yesterday", "last7", "month", "months", "year"] as const;
export type ReportPeriod = (typeof periods)[number];

export { isMetal };

export type SummaryRange = TallyDateRange & { monthStarts?: readonly number[] };

function monthStart(day: number, calendar: Calendar) {
  return shiftLocalDay(day, 1 - calendarDay(day, calendar).day);
}

export function summaryRange(
  period: ReportPeriod,
  now: number,
  calendar: Calendar,
): SummaryRange {
  if (period === "year") {
    const current = calendarDay(now, calendar);
    const monthStarts = new Array<number>(12);
    monthStarts[current.month - 1] = monthStart(now, calendar);
    for (let i = current.month - 2; i >= 0; i--)
      monthStarts[i] = monthStart(shiftLocalDay(monthStarts[i + 1], -1), calendar);
    // Day 32 is always inside the following month in all three calendars.
    for (let i = current.month; i < 12; i++)
      monthStarts[i] = monthStart(shiftLocalDay(monthStarts[i - 1], 31), calendar);
    return { start: monthStarts[0], end: shiftLocalDay(now, 1), monthStarts };
  }
  if (period === "yesterday") return { start: shiftLocalDay(now, -1), end: localDayStart(now) };
  if (period === "months") {
    // Six calendar months, including this one. Calendar months have different
    // boundaries in Gregorian, Solar Hijri and Lunar Hijri books.
    let start = now;
    for (let i = 0; i < 6; i++) {
      const day = i ? shiftLocalDay(start, -1) : start;
      start = monthStart(day, calendar);
    }
    return { start, end: shiftLocalDay(now, 1) };
  }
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
  people: { id: string; name: string; balance: number }[];
  cashDays: CashDay[];
  cashReview: boolean;
  stock?: {
    currency: string;
    available: number;
    low: number;
    out: number;
    products: Map<string, string>;
    costs: Map<string, { currency: string; cost_minor: number }>;
    onHand: bigint | null;
  };
  transactions: (Pick<
    BookTransaction,
    "id" | "kind" | "date" | "currency" | "amount_minor" | "status" | "deleted"
  > & {
    bill?: { customer: string; paid_minor: number; items: { product_id?: string }[] };
    stock?: StockLine[];
    stockOnly?: boolean;
  })[];
  // What goods cost, or null for a member who may not see it.
  costs: CostCatalog | null;
  commissions: Commission[];
  missing: boolean;
};

type Ranked = { book: string; bookName: string; id: string; name: string; value: bigint };
type BillRow = Ranked & { date: string; due: bigint };
type Bucket = { start: number; future?: boolean };
export type TrendPoint = Bucket & { incoming: bigint; outgoing: bigint };

// Only elapsed local days receive a lookup entry. A dated sale and a timed
// receipt therefore agree even on the first or last day of a partial month.
function trendDays(range: SummaryRange) {
  const points: Bucket[] = range.monthStarts?.map((start) => ({ start, future: start >= range.end })) ?? [];
  const index = new Map<number, number>();
  let month = 0;
  for (let day = range.start; day < range.end; day = shiftLocalDay(day, 1)) {
    if (range.monthStarts) {
      if (day === range.monthStarts[month + 1]) month++;
      index.set(day, month);
    } else {
      index.set(day, points.length);
      points.push({ start: day });
    }
  }
  return { points, index };
}

// Match inventory's half-up rounding per line. A blank unit cost is stored
// as zero, so unknown inventory must not silently produce a partial value.
export function addCatalogCost(
  total: bigint | null,
  quantityMilli: number,
  unitMinor?: number,
  factor = 1,
) {
  if (total === null || quantityMilli < 0) return null;
  if (!quantityMilli) return total;
  if (!unitMinor || unitMinor < 0) return null;
  const divisor = 1000n * BigInt(factor);
  return total + (BigInt(quantityMilli) * BigInt(unitMinor) + divisor / 2n) / divisor;
}

export function monthlyPoints(points: TrendPoint[], calendar: Calendar) {
  if (points[0]?.future !== undefined) return points;
  const months: TrendPoint[] = [];
  for (const entry of points) {
    if (!months.length || calendarDay(entry.start, calendar).day === 1)
      months.push({ start: entry.start, incoming: 0n, outgoing: 0n });
    const month = months[months.length - 1];
    month.incoming += entry.incoming;
    month.outgoing += entry.outgoing;
  }
  return months;
}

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

export function businessSummary(
  books: SummaryBook[],
  currency: string,
  range: SummaryRange,
  includeStock = false,
) {
  const from = transactionDay(range.start),
    until = transactionDay(range.end);
  const transactions = {
    sale: BigInt(0),
    income: BigInt(0),
    purchase: BigInt(0),
    expense: BigInt(0),
  };
  // Sales and costs have a business date, never an inferred time of day.
  const daily = new Map<string, TrendPoint>();
  const cashFlow = new Map<string, TrendPoint>();
  const businessTrend: TrendPoint[] = [];
  const cashTrend: TrendPoint[] = [];
  const bills = { total: 0n, paid: 0n, due: 0n, rows: [] as BillRow[] };
  const drawer = {
    received: 0n,
    lent: 0n,
    income: 0n,
    spent: 0n,
    exchangeIn: 0n,
    exchangeOut: 0n,
    counted: 0n,
    counts: 0,
    books: 0,
    review: false,
  };
  const stockRemainder = new CostRemainder();
  const stock = {
    available: 0,
    low: 0,
    out: 0,
    sales: 0n,
    onHand: 0n as bigint | null,
    soldCost: 0n as bigint | null,
    soldCostEstimated: false,
    soldLines: 0,
    books: 0,
    products: [] as Ranked[],
  };
  let profit: Profit | null = profitOf([]);
  let commission = 0n;
  const customers = { collect: [] as Ranked[], pay: [] as Ranked[] };
  const hasTransactionsAccess = books.some((book) => book.canAccessTransactions);
  if (hasTransactionsAccess || range.monthStarts) {
    const { points, index } = trendDays(range);
    for (const point of points) {
      businessTrend.push({ ...point, incoming: 0n, outgoing: 0n });
      cashTrend.push({ ...point, incoming: 0n, outgoing: 0n });
    }
    for (const [start, i] of index) {
      const date = transactionDay(start);
      daily.set(date, businessTrend[i]);
      cashFlow.set(date, cashTrend[i]);
    }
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
    const scope = { book: book.id, bookName: book.name };
    for (const person of book.people) {
      const side = person.balance > 0 ? "collect" : "pay";
      customers[side].push({
        ...scope,
        id: person.id,
        name: person.name,
        value: BigInt(toMinorUnits(Math.abs(person.balance))),
      });
    }
    if (book.canAccessTransactions && !isMetal(currency) && book.currencies.includes(currency)) {
      drawer.books++;
      drawer.review ||= book.cashReview;
      for (const day of book.cashDays) {
        const point = cashFlow.get(day.date);
        if (!point) continue;
        drawer.received += day.received;
        drawer.income += day.income;
        drawer.lent += day.lent;
        drawer.spent += day.spent;
        drawer.exchangeIn += day.exchangeIn;
        drawer.exchangeOut += day.exchangeOut;
        drawer.review ||= day.problem || day.unclassified > 0;
        if (day.counted !== null && day.date === transactionDay(range.end - 1)) {
          drawer.counted += BigInt(day.counted);
          drawer.counts++;
        }
        point.incoming += day.received + day.income + day.exchangeIn;
        point.outgoing += day.spent + day.lent + day.exchangeOut;
      }
    }
    const inventory =
      book.canAccessTransactions && includeStock && book.stock?.currency === currency
        ? book.stock
        : undefined;
    const salesByProduct = new Map<string, bigint>();
    if (inventory) {
      stock.books++;
      stock.onHand =
        inventory.onHand === null || stock.onHand === null ? null : stock.onHand + inventory.onHand;
      stock.available += inventory.available;
      stock.low += inventory.low;
      stock.out += inventory.out;
    }
    const earned: ProfitRow[] = [];
    for (const row of book.canAccessTransactions ? book.commissions : []) {
      const day = row.currency === currency && daily.get(row.date);
      if (!day) continue;
      const value = BigInt(row.amount_minor);
      commission += value;
      day.incoming += value;
      earned.push(row);
    }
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
      earned.push(row);
      if (row.kind !== "sale") continue;
      if (row.bill) {
        const paid = BigInt(row.bill.paid_minor);
        bills.total += value;
        bills.paid += paid;
        bills.due += value - paid;
        bills.rows.push({
          ...scope,
          id: row.id,
          name: row.bill.customer,
          date: row.date,
          value,
          due: value - paid,
        });
      }
      // Count distinct sales containing the product. Product units are not
      // comparable and negotiated prices may differ from line subtotals.
      if (inventory && row.stock?.length) {
        // This subtotal is a subset of sales. A mixed bill's discount cannot
        // reliably be assigned to just its inventory items.
        if (row.stockOnly) stock.sales += value;
        stock.soldLines += row.stock.length;
        if (stock.soldCost !== null) {
          const cost = saleCost(
            { currency: row.currency, stock: row.stock },
            inventory.costs,
            stockRemainder,
          );
          stock.soldCost = cost.cost === null ? null : stock.soldCost + cost.cost;
          stock.soldCostEstimated ||= cost.estimated;
        }
        for (const { product_id: id } of row.stock) {
          if (!inventory.products.has(id)) continue;
          salesByProduct.set(id, (salesByProduct.get(id) ?? 0n) + 1n);
        }
      }
    }
    // One Kaata whose costs are hidden would make the profit of all of them
    // look higher than it is.
    if (book.canAccessTransactions)
      profit = profit && book.costs && profitOf(earned, book.costs, profit);
    for (const [id, value] of salesByProduct) {
      const name = inventory?.products.get(id);
      if (name) stock.products.push({ ...scope, id, name, value });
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
  const highest = (a: Ranked, b: Ranked) =>
    a.value === b.value ? a.name.localeCompare(b.name) : a.value > b.value ? -1 : 1;
  customers.collect.sort(highest);
  customers.pay.sort(highest);
  stock.products.sort(highest);
  bills.rows.sort((a, b) => b.date.localeCompare(a.date));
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
    businessTrend,
    cashTrend,
    customers,
    bills,
    drawer,
    stock,
    commission,
    profit,
    breakdown,
    missing,
    review,
  };
}

// Use the same classified payments as the total. Local clock buckets work
// across DST transitions and month-to-date follows the chosen calendar.
export function collectionTrend(
  report: ReturnType<typeof businessSummary>,
  range: SummaryRange,
  period: ReportPeriod,
) {
  const hourly = period === "today" || period === "yesterday";
  const points: (Bucket & { total: bigint })[] = [];
  const byDay = new Map<number, (typeof points)[number]>();
  if (hourly) {
    for (let hour = 0; hour < 24; hour += 4) {
      const time = new Date(range.start);
      points.push({ start: time.setHours(hour, 0, 0, 0), total: BigInt(0) });
    }
  } else {
    const days = trendDays(range);
    for (const point of days.points) points.push({ ...point, total: 0n });
    for (const [day, i] of days.index) byDay.set(day, points[i]);
  }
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
