import { quote, quoteUnit } from "./exchange-quote";
import { toAsciiDigits } from "./digits";
import { toMinorUnits } from "./money";
import { normalize } from "./search";
import { billNumber, type BookTransaction } from "./transaction-model";
import { formatTransactionAmount, needsReview, postedSale } from "./transaction-view";
import type { BillCustomer, BillRow } from "./bill-draft";
import type { PersonWithBalance } from "./types";

export * from "./bill-draft";

/** One exact printed rate per source. A historical edit can mix two rates
 * for one pair, in which case neither alone describes that bill. */
export function receiptRates({ bill, currency }: Pick<BillRow, "bill" | "currency">) {
  const lines = new Map<string, string>();
  for (const { price_quote } of bill.items) {
    if (!price_quote) continue;
    const [source, rate] = price_quote.split(":");
    const pair = quote(currency, source, rate);
    const [whole, fraction = ""] = pair.value.split(".");
    const value = whole + "." + fraction.padEnd(2, "0");
    const text = quoteUnit(pair) + " = " + value + " " + pair.other;
    lines.set(source, lines.has(source) && lines.get(source) !== text ? "" : text);
  }
  return [...lines.values()].filter(Boolean);
}

export const billPaperSizes = ["58mm", "80mm", "A4", "A5", "A6"] as const;
export type BillPaperSize = (typeof billPaperSizes)[number];

export function billPaperSize(value: string | null): BillPaperSize {
  return billPaperSizes.find((size) => size === value) ?? "A4";
}

type BalanceRow = Partial<
  Pick<
    PersonWithBalance,
    | "currency"
    | "balance"
    | "tab_pending"
    | "tab_pending_count"
    | "tab_unsynced"
    | "tab_pending_balance"
    | "tab_close_pending"
  >
>;
type CustomerRow = Pick<
  PersonWithBalance,
  "id" | "name" | "phone" | "customer_number" | "archived_at" | "tab_id" | "tab_closed_at"
> &
  BalanceRow & {
    currency_balances?: readonly BalanceRow[];
  };

function accountAmounts(row: BalanceRow): BillCustomer["balances"] {
  if (
    !row.currency ||
    !row.balance ||
    row.tab_unsynced ||
    row.tab_pending ||
    row.tab_pending_count ||
    row.tab_pending_balance ||
    row.tab_close_pending
  )
    return [];
  try {
    return [{ currency: row.currency, minor: toMinorUnits(row.balance) }];
  } catch {
    // A malformed or imprecise balance must not prevent picking the account.
    return [];
  }
}

// Do not collapse duplicate names or infer a customer from the printed label.
export function billCustomers(people: readonly CustomerRow[]): BillCustomer[] {
  return people
    .filter((p) => p.archived_at == null)
    .map((p) => ({
      id: p.id,
      name: p.name,
      phone: p.phone,
      ...(p.customer_number ? { customer_number: p.customer_number } : {}),
      shared: !!p.tab_id && p.tab_closed_at == null,
      balances: (p.currency_balances?.length ? p.currency_balances : [p]).flatMap(accountAmounts),
    }));
}

export function billFailure(error: unknown) {
  switch ((error as { code?: unknown } | null)?.code) {
    case "bill_requires_private_customer":
      return "choosePrivate";
    case "bill_customer_missing":
      return "customerUnavailable";
    case "bill_balance_locked":
      return "balanceLocked";
    case "bill_pending":
      return "pending";
    case "credit_limit_exceeded":
      return "creditLimit";
    default:
      return undefined;
  }
}

export function duplicateBillNumber(
  rows: readonly BookTransaction[],
  value: string,
  except?: string,
) {
  const key = toAsciiDigits(value.trim()).toUpperCase();
  return rows.some(
    (row) =>
      row.id !== except &&
      !row.deleted &&
      row.bill &&
      toAsciiDigits(billNumber(row.id, row.bill)).toUpperCase() === key,
  );
}

export { billNumber };

function hasBill(row: BookTransaction | null | undefined): row is BillRow {
  return !!row?.bill;
}

/** A confirmed bill is still on the server until the deletion is acknowledged.
 * Only a deferred posting keeps the old amount in the local totals. */
export const deletionWaits = (row: BookTransaction) =>
  row.deleted && row.status === "pending" && (row.revision > 0 || !!row.server);

// Pending corrections keep the original sale in the totals. Show and search
// that same sale in the list, while opening the draft for review on tap.
export function listedBill(row: BillRow): BillRow {
  const sale = postedSale(row);
  return hasBill(sale) ? sale : row;
}

export function listBills(rows: readonly BookTransaction[], query: string) {
  const terms = normalize(query).replace(/^#/, "").split(/\s+/).filter(Boolean);
  return rows
    .filter((row): row is BillRow => {
      // A deletion that waits for the server has moved nothing, so the bill stays.
      if (!hasBill(row) || (row.deleted && !needsReview(row) && !deletionWaits(row))) return false;
      if (!terms.length) return true;
      const shown = listedBill(row);
      const text = normalize(
        [
          billNumber(row.id, shown.bill),
          shown.note,
          shown.bill.customer,
          shown.date,
          shown.currency,
          formatTransactionAmount(shown.amount_minor).replaceAll(",", ""),
          ...shown.bill.items.map((item) => item.name),
        ].join(" "),
      );
      return terms.every((term) => text.includes(term));
    })
    .sort(
      (a, b) =>
        listedBill(b).date.localeCompare(listedBill(a).date) ||
        Number(a.status === "saved") - Number(b.status === "saved") ||
        b.revision - a.revision,
    );
}

export function canShareBill(row: BookTransaction | undefined): row is BillRow {
  return hasBill(row) && !row.deleted && !needsReview(row) && !row.posting?.deferred;
}
