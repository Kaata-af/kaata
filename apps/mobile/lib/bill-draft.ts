import {
  originalFactor,
  readSizeFields,
  freeSize,
  sizeFields,
  stockKey,
  suggestPriceMinor,
  type SizeFields,
} from "./inventory-units";
import { toAsciiDigits } from "./digits";
import { catalogPriceMinor, catalogPriceText, type CatalogPrice } from "./exchange-rate";
import { formatQuantity, parseQuantity, type Product, type StockLine } from "./inventory-model";
import { parsePrice, sameStock, stockProblem } from "./inventory-view";
import { fromMinorUnits } from "./money";
import { isMetal } from "./receipt-method";
import {
  billDiscount,
  billNumber,
  billNumberPattern,
  billSubtotal,
  transactionInput,
  type Bill,
  type BillItem,
  type BookTransaction,
  type TransactionInput,
} from "./transaction-model";
import { transactionDay } from "./transaction-date";

export type BillRow = BookTransaction & { bill: Bill };
export const BILL_ITEM_LIMIT = 50;

export type BillCustomer = {
  id: string;
  name: string;
  phone: string | null;
  /** Only to find and tell apart customers here. It never goes into a bill. */
  customer_number?: string | null;
  shared: boolean;
  balances: { currency: string; minor: number }[];
};
export type DraftLine = SizeFields & {
  costFactor?: number;
  key: number;
  name: string;
  quantity: string;
  price: string;
  productId?: string;
  catalog?: CatalogPrice;
  catalogCost?: CatalogPrice;
  priceOverride?: boolean;
  // Private buying price per handwritten unit. Persist only its converted
  // value. A blank edit of a previously costed line explicitly clears it.
  cost?: string;
  costCurrency?: string;
  hadCost?: boolean;
  savedQuote?: { value: string; price: number; currency: string };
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

/** What was typed as the buying price of a handwritten line. Once the field is empty its
 *  currency goes too, so that the next amount counts in the one of the bill. */
export const typeCost = (line: DraftLine, cost: string): Partial<DraftLine> => ({
  cost: cost || undefined,
  costCurrency: cost ? line.costCurrency : undefined,
});

/** The same bill for somebody who may not see what goods cost. */
export const withoutCosts = (draft: BillDraft): BillDraft => ({
  ...draft,
  items: draft.items.map(({ cost: _, costCurrency: _currency, hadCost: _had, ...line }) => line),
});

export function hasBillDebt(row?: Pick<BookTransaction, "bill" | "amount_minor">): boolean {
  return !!row?.bill?.customer_id && row.amount_minor > row.bill.paid_minor;
}

export function billStock(items: readonly BillItem[]): StockLine[] {
  return items.flatMap(({ product_id, qty_milli, unit_minor, ...fields }) =>
    product_id ? [{ product_id, qty_milli, unit_minor, ...readSizeFields(fields, qty_milli) }] : [],
  );
}

// Older transactions could carry stock separately from their receipt. Never
// guess a mapping from similar labels or prices and re-write those movements.
export function billStockMatches(row: BillRow): boolean {
  return sameStock(billStock(row.bill.items), row.stock ?? []);
}

export function availableBillProducts(products: readonly Product[], items: readonly DraftLine[]) {
  return products.filter(
    (product) => !product.archived && !stockProblem(product) && freeBillSize(product, items),
  );
}
/** The size one more line of this product would have on the bill. */
const freeBillSize = (product: Product, items: readonly DraftLine[]) =>
  freeSize(
    product,
    items.filter((item) => item.productId === product.id).map((item) => item.size_id),
  );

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
      ...(line.cost && { costCurrency: line.costCurrency ?? draft.currency }),
      priceOverride: undefined,
      price: catalogPriceText(line.catalog, currency),
    })),
    discount: draft.percent ? draft.discount : "",
    paid: keepPaid ? draft.paid : "",
  };
}

export function addBillProduct(
  draft: BillDraft,
  product: Product,
  key: number,
  quantity = "1",
  sizeId?: string,
) {
  if (!availableBillProducts([product], draft.items).length) return draft.items;
  sizeId ??= freeBillSize(product, draft.items)?.sizeId;
  const fields = sizeFields(product, sizeId);
  if (draft.items.some((l) => l.productId === product.id && l.size_id === fields.size_id))
    return draft.items;
  // A blank placeholder is replaced, never overwrite a partially typed line.
  const last = draft.items.at(-1);
  const keep =
    last &&
    !last.productId &&
    !last.price &&
    !last.cost &&
    last.quantity === "1" &&
    (!last.name || last.amountOnly)
      ? draft.items.slice(0, -1)
      : draft.items.map((line) => (line.amountOnly ? { ...line, amountOnly: false } : line));
  if (keep.length >= BILL_ITEM_LIMIT) return draft.items;
  const line: DraftLine = {
    ...blankLine(key),
    productId: product.id,
    ...fields,
    ...(fields.size_id && { costFactor: originalFactor(product) }),
    name: product.name,
    quantity,
    catalog: { currency: product.currency, minor: suggestPriceMinor(product, sizeId) },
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
      // The single amount has no room for a buying price.
      item.unit_cost_minor === undefined &&
      item.qty_milli === 1000
        ? { amountOnly: true }
        : {}),
      name: item.name,
      productId: item.product_id,
      ...(item.unit_cost_minor !== undefined && {
        cost: item.unit_cost_minor ? String(fromMinorUnits(item.unit_cost_minor)) : "",
        hadCost: true,
      }),
      ...(item.price_quote && {
        savedQuote: { value: item.price_quote, price: item.unit_minor, currency: row!.currency },
      }),
      ...readSizeFields(item, item.qty_milli),
      ...(item.size_id && {
        costFactor: row?.stock?.find(
          (l) => l.product_id === item.product_id && l.size_id === item.size_id,
        )?.cost_factor,
      }),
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

export function nextBillNumber(rows: readonly Pick<BookTransaction, "bill">[]) {
  let highest = 0;
  for (const row of rows) {
    const number = toAsciiDigits(row.bill?.number ?? "");
    if (/^\d{1,15}$/.test(number)) highest = Math.max(highest, Number(number));
  }
  return String(highest + 1);
}

export function readBillLine(line: DraftLine): BillItem {
  return {
    name: line.name.trim(),
    ...(line.productId ? { product_id: line.productId } : {}),
    ...(line.size_id && { size_id: line.size_id, size: line.size, size_factor: line.size_factor }),
    qty_milli: parseQuantity(line.quantity) ?? 0,
    unit_minor: parsePrice(line.price) ?? 0,
  };
}

// Capture only a converted selling price. A rate used just to calculate
// private cost, or a price subsequently written by hand, stays off the receipt.
function priceQuote(draft: BillDraft, line: DraftLine, price: number) {
  if (!line.productId || !price || line.priceOverride) return;
  const saved = line.savedQuote;
  if (saved && saved.currency === draft.currency && saved.price === price) return saved.value;
  const source = line.catalog?.currency;
  if (!source || source === draft.currency) return;
  const rate = draft.rates?.[source];
  if (!rate || catalogPriceMinor(line.catalog, draft.currency, rate) !== price) return;
  const normalized = toAsciiDigits(rate).trim().replace(/[٫,]/g, ".")
    .replace(/^(1\/)?\./, (_, prefix) => (prefix ?? "") + "0.").replace(/\.$/, "");
  return source + ":" + normalized;
}

function handwrittenCost(draft: BillDraft, line: DraftLine) {
  if (line.productId) return;
  if (!line.cost?.trim()) return line.hadCost ? 0 : undefined;
  const minor = parsePrice(line.cost);
  if (minor === null) return null;
  if (!minor) return 0;
  const currency = line.costCurrency ?? draft.currency;
  // A positive cost that rounds below one cent cannot be recorded as a clear.
  return catalogPriceMinor({ currency, minor }, draft.currency, draft.rates?.[currency]) || null;
}

export function calculateBill(draft: BillDraft) {
  let invalidCost: number | undefined;
  const items = draft.items.map((line, index) => {
    const item = readBillLine(line);
    const cost = handwrittenCost(draft, line);
    if (cost === null) invalidCost ??= index;
    else if (cost !== undefined) item.unit_cost_minor = cost;
    const value = priceQuote(draft, line, item.unit_minor);
    if (value) item.price_quote = value;
    return item;
  });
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
  return { items, subtotal, discount, bps, total, paid, due, invalidCost };
}

/** Whether the discount itself is wrong. A bill that lacks a price or a quantity has no
 *  total yet, and that is not the discount's fault. */
export function wrongDiscount({
  subtotal,
  discount,
  bps,
}: Pick<ReturnType<typeof calculateBill>, "subtotal" | "discount" | "bps">) {
  if (Number.isFinite(subtotal)) return discount === null || (subtotal > 0 && discount >= subtotal);
  return discount === null && (bps === null || bps < 0 || bps >= 10_000);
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

export function prepareBill(
  draft: BillDraft,
  original?: BillRow,
  customers: readonly BillCustomer[] = [],
): { input: TransactionInput } | { error: BillProblem; line?: number } {
  const { items, subtotal, total, discount, bps, paid, due, invalidCost } = calculateBill(draft);
  if (invalidCost !== undefined) return { error: "invalidItem", line: invalidCost + 1 };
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
      !!(item.size_id && item.qty_milli % 1000) ||
      !item.name ||
      Array.from(item.name).length > 100 ||
      !item.qty_milli ||
      !item.unit_minor,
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
      line.productId && line.catalogCost
        ? [[line.productId + (line.size_id ?? ""), line] as const]
        : [],
    ),
  );
  const previousStock = new Map(original?.stock?.map((line) => [stockKey(line), line]));
  const stock = billStock(items).map((line) => {
    const previous = original?.currency === draft.currency && previousStock.get(stockKey(line));
    const source = newCosts.get(stockKey(line));
    const cost = source?.catalogCost;
    const unitCost = previous
      ? previous.unit_cost_minor
      : catalogPriceMinor(cost, draft.currency, cost && draft.rates?.[cost.currency]);
    return {
      ...line,
      ...(unitCost !== undefined && {
        unit_cost_minor: unitCost,
        ...(line.size_id && { cost_factor: previous ? previous.cost_factor : source?.costFactor }),
      }),
    };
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
