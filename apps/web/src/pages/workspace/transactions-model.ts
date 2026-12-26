import {
  type Transaction,
  type TransactionKind,
  validTransactionDate,
} from "../../lib/web-transactions";
import {
  billNumber,
  hawalaAmounts,
  hawalaCopy,
  saleCost,
  type CostCatalog,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { asciiDigits, csvCell, localDateValue, money } from "./model";
import type { Lang } from "../../lib/i18n";
import { workspaceCopy } from "./copy";
import { transactionsCopy } from "./transactions-copy";

export type TransactionFilters = {
  query: string;
  kind: TransactionKind | "commission" | "";
  period: "all" | "today" | "month" | "custom";
  from: string;
  to: string;
};
export const allTransactions: TransactionFilters = {
  query: "",
  kind: "",
  period: "all",
  from: "",
  to: "",
};
export function incoming(kind: TransactionKind) {
  return kind === "sale" || kind === "income";
}

// The journal owns this income. A derived row has no mutation ID and cannot
// be saved, edited or deleted as a separate transaction. Never copy the slip's
// contacts, account IDs, settlement details or private notes into the report.
type CommissionIncome = Pick<
  Transaction,
  "id" | "revision" | "date" | "currency" | "amount_minor" | "category" | "note"
> & {
  kind: "income";
  deleted: false;
  hawalaId: string;
};
type DaybookRow = Transaction | CommissionIncome;

export function hawalaIncomeRows(heads: readonly HawalaRecord[], lang: Lang): CommissionIncome[] {
  const rows: CommissionIncome[] = [];
  const t = hawalaCopy[lang];
  for (const row of heads) {
    if (row.cancelled || !row.commission_minor) continue;
    rows.push({
      id: "hawala:" + row.id,
      hawalaId: row.id,
      revision: row.revision,
      kind: "income",
      deleted: false,
      date: localDateValue(row.occurred_at_ms),
      currency: row.currency,
      amount_minor: hawalaAmounts(row).commission,
      category: transactionsCopy[lang].commission,
      note: t.title + " #" + row.number + " · " + t[row.direction],
    });
  }
  return rows;
}

export function transactionsInView(
  records: Iterable<DaybookRow>,
  currency: string,
  filters: TransactionFilters,
  today: string,
  lang: Lang,
) {
  const { query, kind, period, from, to } = filters;
  if (
    period === "custom" &&
    (!validTransactionDate(from) || !validTransactionDate(to) || from > to)
  )
    return null;
  const q = asciiDigits(query).trim().replaceAll("٫", ".").toLowerCase();
  const rows: DaybookRow[] = [];
  let commission = 0n,
    moneyIn = 0n,
    moneyOut = 0n;
  for (const row of records) {
    if (row.deleted || row.currency !== currency) continue;
    if (kind === "commission" ? !("hawalaId" in row) : kind && kind !== row.kind) continue;
    if (period === "today" && row.date !== today) continue;
    if (period === "month" && row.date.slice(0, 7) !== today.slice(0, 7)) continue;
    if (period === "custom" && (row.date < from || row.date > to)) continue;
    const amount = BigInt(row.amount_minor);
    if (q) {
      const formatted = money(amount);
      const bill = "hawalaId" in row ? undefined : row.bill;
      if (
        ![
          transactionsCopy[lang][row.kind],
          row.category,
          row.note,
          formatted,
          formatted.replaceAll(",", ""),
          bill ? bill.customer + "\n#" + billNumber(row.id, bill) : "",
        ].some((value) => asciiDigits(value).toLowerCase().includes(q))
      )
        continue;
    }
    rows.push(row);
    if ("hawalaId" in row) commission += amount;
    if (incoming(row.kind)) moneyIn += amount;
    else moneyOut += amount;
  }
  // The latest comes first. What was not sent yet has no revision, and stands at
  // the end of the records in the order it was entered.
  const place = ({ revision }: DaybookRow) => revision || Number.MAX_SAFE_INTEGER;
  rows.reverse().sort((a, b) => b.date.localeCompare(a.date) || place(b) - place(a));
  return { rows, moneyIn, moneyOut, net: moneyIn - moneyOut, commission };
}

// Lines did not always keep what their product cost on the day of the sale.
export function lacksCosts(row: Transaction) {
  return (
    row.kind === "sale" &&
    !row.deleted &&
    !!row.stock?.some((line) => line.unit_cost_minor === undefined)
  );
}

// What the rows on the page earned, in their one currency. Goods bought for
// stock still belong to the shop, so their cost counts on the day they sell.
// A sale of goods whose cost nobody knows stays out until a cost is added:
// counting its full price would show earnings the shop never had.
export function profitOf(rows: readonly DaybookRow[], catalog?: CostCatalog) {
  const total = {
    sales: 0n,
    unknown: 0n,
    unknownSales: 0,
    needsCost: false,
    needsRate: false,
    cost: 0n,
    estimated: false,
    income: 0n,
    commission: 0n,
    expenses: 0n,
    purchases: 0n,
    stocked: 0n,
  };
  for (const row of rows) {
    const amount = BigInt(row.amount_minor);
    if ("hawalaId" in row) total.commission += amount;
    else if (row.kind === "income") total.income += amount;
    else if (row.kind === "expense") total.expenses += amount;
    else if (row.kind === "purchase") total[row.stock?.length ? "stocked" : "purchases"] += amount;
    else {
      total.sales += amount;
      if (!row.stock?.length) continue;
      // Leave the bill out: its typed lines have no cost of their own, like a
      // sale without products, but its products still do.
      const { cost, estimated } = saleCost({ currency: row.currency, stock: row.stock }, catalog);
      if (cost === null) {
        total.unknown += amount;
        total.unknownSales++;
        for (const line of row.stock) {
          if (line.unit_cost_minor !== undefined) continue;
          const product = catalog?.get(line.product_id);
          if (!product?.cost_minor) total.needsCost = true;
          else if (product.currency !== row.currency) total.needsRate = true;
        }
      } else {
        total.cost += cost;
        total.estimated ||= estimated;
      }
    }
  }
  const earned = total.sales - total.unknown - total.cost + total.income + total.commission;
  return { ...total, profit: earned - total.expenses - total.purchases };
}
export type Profit = ReturnType<typeof profitOf>;

export function transactionCSV(rows: readonly DaybookRow[], lang: Lang) {
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const data = [[c.date, t.type, t.category, t.moneyIn, t.moneyOut, c.currency, c.note]];
  for (const row of rows) {
    if (row.deleted) continue;
    const value = money(BigInt(row.amount_minor)).replaceAll(",", "");
    data.push([
      row.date,
      t[row.kind],
      row.category,
      incoming(row.kind) ? value : "",
      incoming(row.kind) ? "" : value,
      row.currency,
      row.note,
    ]);
  }
  return "\ufeff" + data.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
