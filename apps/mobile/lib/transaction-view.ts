import {
  isIncome,
  postedSale,
  type BookTransaction,
  type TransactionInput,
} from "./transaction-model";
import { fromMinorUnits } from "./money";
import { filterTallies, noteSearchTerms } from "./tally-search";
import { transactionTime } from "./transaction-date";

type Kind = TransactionInput["kind"];

export { transactionDay, transactionTime } from "./transaction-date";

export { isIncome, needsReview, postedCashTransaction, postedSale } from "./transaction-model";

// Each amount fits safely in a Number. A busy book's cumulative total may not.
export function transactionTotals(rows: readonly BookTransaction[], currency: string) {
  let income = BigInt(0),
    expenses = BigInt(0);
  for (const draft of rows) {
    const row = postedSale(draft);
    if (!row) continue;
    if (row.deleted || row.currency !== currency) continue;
    if (isIncome(row.kind)) income += BigInt(row.amount_minor);
    else expenses += BigInt(row.amount_minor);
  }
  return { income, expenses, net: income - expenses };
}

export function formatTransactionAmount(value: bigint | number): string {
  const minor = BigInt(value);
  const negative = minor < 0;
  const digits = String(negative ? -minor : minor).padStart(3, "0");
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = digits.slice(-2);
  return (negative ? "−" : "") + whole + (cents === "00" ? "" : "." + cents);
}

export function transactionSearch(
  rows: readonly BookTransaction[],
  query: string,
  labels: Record<Kind, string>,
): readonly BookTransaction[] {
  const terms = noteSearchTerms(query);
  if (!terms.length) return rows;
  // Use the ledger's exact amount and Arabic-script search rules.
  return filterTallies(
    rows.map((row) => ({
      row,
      amount_afn: fromMinorUnits(row.amount_minor),
      note: [
        labels[row.kind],
        row.category,
        row.note,
        row.bill?.number,
        row.bill?.customer,
        ...(row.bill?.items.map((item) => item.name) ?? []),
      ].join(" "),
      created_at: transactionTime(row.date),
    })),
    terms,
  ).map(({ row }) => row);
}
