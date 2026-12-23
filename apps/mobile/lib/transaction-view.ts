import type { BookTransaction, TransactionInput } from "./transaction-model";
import { stockSource } from "./inventory-model";
import { fromMinorUnits } from "./money";
import { filterTallies, noteSearchTerms } from "./tally-search";

type Kind = TransactionInput["kind"];

// A transaction is a business day. No UTC conversion when a phone changes zone.
export function transactionDay(ms: number): string {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

export function transactionTime(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, 12).getTime();
}

export function isIncome(kind: Kind): boolean {
  return kind === "sale" || kind === "income";
}

export function needsReview(row: BookTransaction): boolean {
  return row.status === "blocked" || row.status === "conflict";
}

// A rejected bill (or a credit sale awaiting admission) has no local debt.
// Keep the draft visible for correction but total only the accepted sale.
export function postedSale(row: BookTransaction): BookTransaction | null {
  if (!row.bill || (!needsReview(row) && !row.posting?.deferred)) return row;
  return row.server && !row.server.deleted ? { ...row.server, status: "saved" } : null;
}

export function postedCashTransaction(row: BookTransaction): BookTransaction | null {
  const posted = stockSource(row);
  if (posted === row) return row;
  return posted && !posted.deleted ? { ...posted, status: "saved" } : null;
}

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
