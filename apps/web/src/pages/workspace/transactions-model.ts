import {
  type Transaction,
  type TransactionKind,
  validTransactionDate,
} from "../../lib/web-transactions";
import { asciiDigits, csvCell, money } from "./model";
import type { Lang } from "../../lib/i18n";
import { workspaceCopy } from "./copy";
import { transactionsCopy } from "./transactions-copy";

export type TransactionFilters = {
  query: string;
  kind: TransactionKind | "";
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

export function transactionsInView(
  records: Iterable<Transaction>,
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
  const rows: Transaction[] = [];
  let moneyIn = 0n,
    moneyOut = 0n;
  for (const row of records) {
    if (row.deleted || row.currency !== currency || (kind && kind !== row.kind)) continue;
    if (period === "today" && row.date !== today) continue;
    if (period === "month" && row.date.slice(0, 7) !== today.slice(0, 7)) continue;
    if (period === "custom" && (row.date < from || row.date > to)) continue;
    const amount = BigInt(row.amount_minor);
    if (q) {
      const formatted = money(amount);
      if (
        ![
          transactionsCopy[lang][row.kind],
          row.category,
          row.note,
          formatted,
          formatted.replaceAll(",", ""),
        ].some((value) => asciiDigits(value).toLowerCase().includes(q))
      )
        continue;
    }
    rows.push(row);
    if (incoming(row.kind)) moneyIn += amount;
    else moneyOut += amount;
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.revision - a.revision);
  return { rows, moneyIn, moneyOut, net: moneyIn - moneyOut };
}

export function transactionCSV(rows: readonly Transaction[], lang: Lang) {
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
