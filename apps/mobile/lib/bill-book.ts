import { toAsciiDigits } from "./digits";
import { catalogPriceMinor, catalogPriceText, type CatalogPrice } from "./exchange-rate";
import { formatQuantity, parseQuantity, type Product, type StockLine } from "./inventory-model";
import { parsePrice, sameStock, stockProblem } from "./inventory-view";
import { fromMinorUnits, toMinorUnits } from "./money";
import { isMetal } from "./receipt-method";
import { normalize } from "./search";
import {
  billDiscount,
  billNumberPattern,
  billNumber,
  billSubtotal,
  transactionInput,
  type Bill,
  type BillItem,
  type BookTransaction,
  type TransactionInput,
} from "./transaction-model";
import {
  formatTransactionAmount,
  needsReview,
  postedSale,
  transactionDay,
} from "./transaction-view";
import type { PersonWithBalance } from "./types";

export type BillRow = BookTransaction & { bill: Bill };
export const BILL_ITEM_LIMIT = 50;
export const billPaperSizes = ["58mm", "80mm", "A4", "A5", "A6"] as const;
export type BillPaperSize = (typeof billPaperSizes)[number];

export function billPaperSize(value: string | null): BillPaperSize {
  return billPaperSizes.find((size) => size === value) ?? "A4";
}

export type BillCustomer = {
  id: string;
  name: string;
  phone: string | null;
  shared: boolean;
  balances: { currency: string; minor: number }[];
};
export type DraftLine = {
  key: number;
  name: string;
  quantity: string;
  price: string;
  productId?: string;
  catalog?: CatalogPrice;
  catalogCost?: CatalogPrice;
  priceOverride?: boolean;
  // Only a draft uses this compact editor. The saved line has a real,
  // localized description and quantity one, just like any other sale.
  amountOnly?: boolean;
};
export type BillDraft = {
  number: string;
  note: string;
  percent: boolean;
  payment?: "cash" | "bank" | "unpaid";
  customer: string;
  customerId?: string;
  date: string;
  currency: string;
  items: DraftLine[];
  rates?: Record<string, string>;
  discount: string;
  // null tracks the total while adding items. An explicit zero means unpaid.
  paid: string | null;
};

export function blankLine(key: number, amountLabel?: string): DraftLine {
  return {
    key,
    name: amountLabel ?? "",
    quantity: "1",
    price: "",
    ...(amountLabel ? { amountOnly: true } : {}),
  };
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
  "id" | "name" | "phone" | "archived_at" | "tab_id" | "tab_closed_at"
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
      shared: !!p.tab_id && p.tab_closed_at == null,
      balances: (p.currency_balances?.length ? p.currency_balances : [p]).flatMap(accountAmounts),
    }));
}

export function hasBillDebt(row?: Pick<BookTransaction, "bill" | "amount_minor">): boolean {
  return !!row?.bill?.customer_id && row.amount_minor > row.bill.paid_minor;
}

export function billStock(items: readonly BillItem[]): StockLine[] {
  return items.flatMap(({ product_id, qty_milli, unit_minor }) =>
    product_id ? [{ product_id, qty_milli, unit_minor }] : [],
  );
}

// Older transactions could carry stock separately from their receipt. Never
// guess a mapping from similar labels or prices and re-write those movements.
export function billStockMatches(row: BillRow): boolean {
  return sameStock(billStock(row.bill.items), row.stock ?? []);
}

export function availableBillProducts(products: readonly Product[], items: readonly DraftLine[]) {
  const chosen = new Set(items.map((item) => item.productId));
  return products.filter(
    (product) => !product.archived && !stockProblem(product) && !chosen.has(product.id),
  );
}

export function setBillRate(draft: BillDraft, source: string, rate: string): BillDraft {
  if (source === draft.currency) return draft;
  const rates = { ...draft.rates, [source]: rate };
  const items = draft.items.map((line) =>
    line.catalog?.currency === source && !line.priceOverride
      ? { ...line, price: catalogPriceText(line.catalog, draft.currency, rate) }
      : line,
  );
  return { ...draft, rates, items };
}

export function changeBillCurrency(draft: BillDraft, currency: string): BillDraft {
  if (currency === draft.currency) return draft;
  const keepPaid = draft.paid === null || (!!draft.paid.trim() && parsePrice(draft.paid) === 0);
  return {
    ...draft,
    currency,
    rates: undefined,
    items: draft.items.map((line) => ({
      ...line,
      priceOverride: undefined,
      price: catalogPriceText(line.catalog, currency),
    })),
    discount: draft.percent ? draft.discount : "",
    paid: keepPaid ? draft.paid : "",
  };
}

export function addBillProduct(draft: BillDraft, product: Product, key: number, quantity = "1") {
  if (!availableBillProducts([product], draft.items).length) return draft.items;
  // A blank placeholder is replaced, never overwrite a partially typed line.
  const last = draft.items.at(-1);
  const keep =
    last &&
    !last.productId &&
    !last.price &&
    last.quantity === "1" &&
    (!last.name || last.amountOnly)
      ? draft.items.slice(0, -1)
      : draft.items.map((line) => (line.amountOnly ? { ...line, amountOnly: false } : line));
  if (keep.length >= BILL_ITEM_LIMIT) return draft.items;
  const line: DraftLine = {
    ...blankLine(key),
    productId: product.id,
    name: product.name,
    quantity,
    catalog: { currency: product.currency, minor: product.price_minor },
    catalogCost: { currency: product.currency, minor: product.cost_minor },
  };
  return [
    ...keep,
    {
      ...line,
      price: catalogPriceText(line.catalog, draft.currency, draft.rates?.[product.currency]),
    },
  ];
}

export function startBill(
  currency: string,
  row?: BillRow,
  amountLabel?: string,
  nextNumber = "1",
): BillDraft {
  const bill = row?.bill;
  return {
    number: row ? billNumber(row.id, bill) : nextNumber,
    note: row?.note ?? "",
    percent: !!bill?.discount_bps,
    currency: row?.currency ?? currency,
    date: row?.date ?? transactionDay(Date.now()),
    customer: bill?.customer ?? "",
    customerId: bill?.customer_id,
    items: bill?.items.map((item, key) => ({
      key,
      ...(bill.items.length === 1 &&
      amountLabel === item.name &&
      !item.product_id &&
      item.qty_milli === 1000
        ? { amountOnly: true }
        : {}),
      name: item.name,
      productId: item.product_id,
      quantity: formatQuantity(item.qty_milli),
      price: String(fromMinorUnits(item.unit_minor)),
    })) ?? [blankLine(0, amountLabel)],
    discount: bill?.discount_bps
      ? String(bill.discount_bps / 100)
      : bill?.discount_minor
        ? String(fromMinorUnits(bill.discount_minor))
        : "",
    paid:
      bill && bill.paid_minor !== row?.amount_minor
        ? String(fromMinorUnits(bill.paid_minor))
        : null,
  };
}

export function readBillLine(line: DraftLine): BillItem {
  return {
    name: line.name.trim(),
    ...(line.productId ? { product_id: line.productId } : {}),
    qty_milli: parseQuantity(line.quantity) ?? 0,
    unit_minor: parsePrice(line.price) ?? 0,
  };
}

export function calculateBill(draft: BillDraft) {
  const items = draft.items.map(readBillLine);
  const subtotal = billSubtotal(items);
  const entered = parsePrice(draft.discount);
  const bps = draft.percent ? entered : null;
  const discount = bps !== null ? billDiscount(subtotal, bps) : entered;
  const total =
    Number.isFinite(subtotal) && discount !== null && discount < subtotal
      ? subtotal - discount
      : null;
  const paid = draft.paid == null ? total : draft.paid.trim() ? parsePrice(draft.paid) : null;
  const due = total !== null && paid !== null && paid <= total ? total - paid : null;
  return { items, subtotal, discount, bps, total, paid, due };
}

export type BillProblem =
  | "invalidNumber"
  | "invalidCustomer"
  | "choosePrivate"
  | "sharedHint"
  | "customerUnavailable"
  | "lockedCustomer"
  | "unmatchedStock"
  | "invalidItem"
  | "invalidTotal"
  | "invalidDiscount"
  | "invalidPaid"
  | "invalidCurrency";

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

export function prepareBill(
  draft: BillDraft,
  original?: BillRow,
  customers: readonly BillCustomer[] = [],
): { input: TransactionInput } | { error: BillProblem; line?: number } {
  const { items, subtotal, total, discount, bps, paid, due } = calculateBill(draft);
  // A linked balance carries its original reference in the signed customer entry.
  const number =
    original && hasBillDebt(original)
      ? billNumber(original.id, original.bill)
      : toAsciiDigits(draft.number.trim());
  if (!billNumberPattern.test(number)) return { error: "invalidNumber" };
  if (!draft.currency || isMetal(draft.currency)) return { error: "invalidCurrency" };
  const customer = draft.customer.trim();
  if (Array.from(customer).length > 100) return { error: "invalidCustomer" };
  const invalid = items.findIndex(
    (item) =>
      !item.name || Array.from(item.name).length > 100 || !item.qty_milli || !item.unit_minor,
  );
  if (invalid >= 0)
    return draft.items[invalid].amountOnly
      ? { error: "invalidTotal" }
      : { error: "invalidItem", line: invalid + 1 };
  if (!Number.isFinite(subtotal) || !subtotal || items.length > BILL_ITEM_LIMIT)
    return { error: "invalidTotal" };
  if (discount === null || total === null) return { error: "invalidDiscount" };
  if (paid === null || due === null) return { error: "invalidPaid" };
  if (
    original &&
    hasBillDebt(original) &&
    (draft.customerId !== original.bill.customer_id || draft.currency !== original.currency)
  )
    return { error: "lockedCustomer" };
  if (due > 0 && !draft.customerId) return { error: "choosePrivate" };
  if (draft.customerId) {
    const selected = customers.find((p) => p.id === draft.customerId);
    if (!selected || !customer) return { error: "customerUnavailable" };
    if (due > 0 && selected.shared) return { error: "sharedHint" };
  }
  if (original && !billStockMatches(original)) return { error: "unmatchedStock" };
  const newCosts = new Map(
    draft.items.flatMap((line) =>
      line.productId && line.catalogCost ? [[line.productId, line.catalogCost] as const] : [],
    ),
  );
  const previousStock = new Map(original?.stock?.map((line) => [line.product_id, line]));
  const stock = billStock(items).map((line) => {
    const previous = original?.currency === draft.currency && previousStock.get(line.product_id);
    const cost = newCosts.get(line.product_id);
    const unitCost = previous
      ? previous.unit_cost_minor
      : catalogPriceMinor(cost, draft.currency, cost && draft.rates?.[cost.currency]);
    return { ...line, ...(unitCost !== undefined && { unit_cost_minor: unitCost }) };
  });
  try {
    return {
      input: transactionInput({
        kind: "sale",
        currency: draft.currency,
        amount_minor: total,
        date: draft.date,
        category: original?.category ?? "",
        note: draft.note,
        // An edit must not reclassify an old payment or change prior cash
        // counts. Default to cash only for a new bill or its first payment.
        payment_method:
          draft.payment === "cash" || draft.payment === "bank"
            ? draft.payment
            : (original?.payment_method ??
              (!original || (!original.bill.paid_minor && paid > 0) ? "cash" : undefined)),
        bill: {
          ...(!original || original.bill.number || number !== billNumber(original.id)
            ? { number }
            : {}),
          ...(bps ? { discount_bps: bps } : {}),
          customer,
          ...(draft.customerId ? { customer_id: draft.customerId } : {}),
          items,
          discount_minor: discount,
          paid_minor: paid,
        },
        ...(stock.length || original?.stock?.length ? { stock } : {}),
      }),
    };
  } catch {
    return { error: "invalidTotal" };
  }
}

export function nextBillNumber(rows: readonly BookTransaction[]) {
  let highest = 0;
  for (const row of rows) {
    const number = toAsciiDigits(row.bill?.number ?? "");
    if (/^\d{1,15}$/.test(number)) highest = Math.max(highest, Number(number));
  }
  return String(highest + 1);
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
      if (!hasBill(row) || (row.deleted && !needsReview(row))) return false;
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
