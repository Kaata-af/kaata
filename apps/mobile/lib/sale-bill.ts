import {
  addBillProduct,
  BILL_ITEM_LIMIT,
  blankLine,
  calculateBill,
  startBill,
  type BillDraft,
  type DraftLine,
} from "./bill-draft";
import { catalogPriceText } from "./exchange-rate";
import { formatQuantity, parseQuantity, unreadableQuantity, type Product } from "./inventory-model";
import {
  lineMilli,
  originalFactor,
  sizeFields,
  stockKey,
  suggestPriceMinor,
} from "./inventory-units";
import { stockProblem } from "./inventory-view";
import { isMetal } from "./receipt-method";

// The bill that grows while somebody taps products in Inventory. It is an ordinary
// bill draft, saved by the same rules as a bill of the bill book.

export type SaleBill = BillDraft & {
  /** Chosen by hand. Otherwise it is the day and the next number when it is saved. */
  dated?: boolean;
  numbered?: boolean;
};

export const emptySale = (currency = ""): SaleBill => ({
  ...startBill(currency, undefined, undefined, ""),
  items: [],
});

/** What can be sold together on a bill. Gold and silver are sold on their own. */
export const onBill = (product: Product) =>
  !product.archived && !stockProblem(product) && !isMetal(product.currency);

const keyOf = (line: DraftLine) =>
  stockKey({ product_id: line.productId ?? "", size_id: line.size_id });
const nextKey = (items: readonly DraftLine[]) =>
  items.reduce((next, line) => Math.max(next, line.key + 1), 0);
const withLines = (sale: SaleBill, items: DraftLine[]): SaleBill =>
  // A bill without lines is over. Its customer must not end up on the next one.
  items.length ? { ...sale, items } : emptySale();
const patch = (sale: SaleBill, key: number, change: Partial<DraftLine>) => ({
  ...sale,
  items: sale.items.map((line) => (line.key === key ? { ...line, ...change } : line)),
});

export const saleFull = (sale: SaleBill) => sale.items.length >= BILL_ITEM_LIMIT;

/** What the list shows beside each product and size. */
export function chosenOnBill(sale: SaleBill): Record<string, string> {
  return Object.fromEntries(
    sale.items.flatMap((line) => (line.productId ? [[keyOf(line), line.quantity]] : [])),
  );
}

export const lineOf = (sale: SaleBill, product: Product, sizeId?: string) => {
  const key = stockKey({ product_id: product.id, ...sizeFields(product, sizeId) });
  return sale.items.find((line) => line.productId && keyOf(line) === key);
};

/** One more, or the first one. `currency` only counts for a bill that begins here. */
export function putOnBill(
  sale: SaleBill,
  product: Product,
  sizeId: string | undefined,
  currency: string,
): SaleBill {
  const there = lineOf(sale, product, sizeId);
  if (there) return stepLine(sale, there.key, 1);
  // A line that nobody filled in yet has not decided anything.
  const started = sale.items.some((line) => !line.amountOnly || line.price);
  const from = started
    ? sale
    : { ...(sale.items.length ? sale : emptySale()), items: [], currency };
  return { ...from, items: addBillProduct(from, product, nextKey(from.items), "1", sizeId) };
}

/** One less than one takes the line off, as the minus in the list says. */
export function stepLine(sale: SaleBill, key: number, by: 1 | -1): SaleBill {
  const line = sale.items.find((item) => item.key === key);
  if (!line || unreadableQuantity(line.quantity)) return sale;
  const next = (parseQuantity(line.quantity) ?? 0) + by * 1000;
  if (next <= 0) return removeLine(sale, key);
  const quantity = formatQuantity(next);
  return parseQuantity(quantity) ? patch(sale, key, { quantity }) : sale;
}

export function writeQuantity(sale: SaleBill, key: number, value: string): SaleBill {
  // What can't be read stays in its field, which says why. It takes no line away.
  if (parseQuantity(value) || unreadableQuantity(value))
    return patch(sale, key, { quantity: value });
  // Nothing of a product is no line. What was typed by hand would be lost with it.
  return sale.items.find((line) => line.key === key)?.productId ? removeLine(sale, key) : sale;
}

export const removeLine = (sale: SaleBill, key: number) =>
  withLines(
    sale,
    sale.items.filter((line) => line.key !== key),
  );

export function writePrice(sale: SaleBill, key: number, price: string): SaleBill {
  const line = sale.items.find((item) => item.key === key);
  return patch(sale, key, {
    price,
    ...(line?.catalog && { priceOverride: !!price.trim() }),
  });
}

/** The same count in another size, at that size's price. */
export function changeSize(sale: SaleBill, key: number, product: Product, sizeId: string) {
  const line = sale.items.find((item) => item.key === key);
  if (!line || line.size_id === sizeId) return { sale, key };
  const other = lineOf(sale, product, sizeId);
  if (other) {
    if ([line, other].some((item) => unreadableQuantity(item.quantity))) return { sale, key };
    const sum = (parseQuantity(other.quantity) ?? 0) + (parseQuantity(line.quantity) ?? 0);
    const quantity = formatQuantity(sum);
    if (!parseQuantity(quantity)) return { sale, key };
    return { sale: removeLine(patch(sale, other.key, { quantity }), key), key: other.key };
  }
  const [fresh] = addBillProduct({ ...sale, items: [] }, product, key, line.quantity, sizeId);
  return fresh
    ? { sale: patch(sale, key, { ...fresh, priceOverride: undefined }), key }
    : { sale, key };
}

/** A line with a price and no product. An empty one that is there already is used. */
export function addAmount(sale: SaleBill, name: string, currency: string) {
  const last = sale.items.at(-1);
  if (last && !last.productId && !last.price && last.name === name) return { sale, key: last.key };
  if (saleFull(sale)) return { sale, key: null };
  const from = sale.items.length ? sale : emptySale(currency);
  const key = nextKey(from.items);
  return { sale: { ...from, items: [...from.items, blankLine(key, name)] }, key };
}

/** The line as its product is now, or nothing when it can't be sold any more. */
function followProduct(sale: SaleBill, line: DraftLine, product: Product | undefined) {
  if (!product || !onBill(product)) return;
  const size = product.sizes?.find((item) => item.id === line.size_id && !item.retired);
  // What was counted in the original unit still is, when sizes came or went.
  if (!size && line.size_id && line.size !== product.unit) return;
  const { size_id, size: _, size_factor, costFactor, ...rest } = line;
  const fields = sizeFields(product, size?.id);
  const catalog = {
    currency: product.currency,
    minor: suggestPriceMinor(product, fields.size_id),
  };
  const samePrice =
    line.catalog?.minor === catalog.minor && line.catalog.currency === catalog.currency;
  const next: DraftLine = {
    ...rest,
    ...fields,
    ...(fields.size_id && { costFactor: originalFactor(product) }),
    name: product.name,
    catalog,
    catalogCost: { currency: product.currency, minor: product.cost_minor },
    // An empty price field is being written in, so only a new price fills it.
    price:
      samePrice || line.priceOverride
        ? line.price
        : catalogPriceText(catalog, sale.currency, sale.rates?.[product.currency]),
  };
  return { next, repriced: !samePrice && !line.priceOverride && !!line.catalog?.minor };
}
const sameLine = (a: DraftLine, b: DraftLine) =>
  (Object.keys({ ...a, ...b }) as (keyof DraftLine)[]).every(
    (name) => JSON.stringify(a[name]) === JSON.stringify(b[name]),
  );

/** The products can change while the bill is open: another price, another name, sizes
 *  added or retired, taken off the list. Every line follows its product, and only a price
 *  that was written by hand stays. `gone` is a line that can't be sold any more, `repriced`
 *  has the names of what costs something else now. Without a change it is the same bill. */
export function settleSale(sale: SaleBill, products: readonly Product[]) {
  let gone: DraftLine | undefined;
  let changed = false;
  const repriced: string[] = [];
  const items: DraftLine[] = [];
  for (const line of sale.items) {
    const now =
      line.productId &&
      followProduct(
        sale,
        line,
        products.find((item) => item.id === line.productId),
      );
    if (!now) {
      if (line.productId) gone ??= line;
      items.push(line);
      continue;
    }
    const { next } = now;
    if (now.repriced) repriced.push(next.name);
    const at = items.findIndex((item) => item.productId && keyOf(item) === keyOf(next));
    if (at < 0) {
      items.push(sameLine(line, next) ? line : next);
      changed ||= items.at(-1) !== line;
      continue;
    }
    // Two lines became the same size, and a bill has one line for each.
    const there = items[at];
    if (there.price !== next.price) repriced.push(next.name);
    const sum = (parseQuantity(there.quantity) ?? 0) + (parseQuantity(next.quantity) ?? 0);
    // One that can't be read stays, so that the bill asks for it.
    const unread = [there, next].find((item) => unreadableQuantity(item.quantity));
    items[at] = {
      ...(next.priceOverride && !there.priceOverride ? { ...next, key: there.key } : there),
      quantity: unread?.quantity ?? (sum ? formatQuantity(sum) : there.quantity),
    };
    changed = true;
  }
  return { sale: changed ? { ...sale, items } : sale, gone, repriced: [...new Set(repriced)] };
}

/** Lines that ask for more than there is, by line key, with what is left of the product. */
export function beyondStock(sale: SaleBill, products: readonly Product[]) {
  const asked = new Map<string, number>();
  const milliOf = (line: DraftLine, product: Product) => {
    const qty_milli = parseQuantity(line.quantity);
    try {
      return qty_milli
        ? lineMilli(product, { size_factor: line.size_factor, size_id: line.size_id, qty_milli })
        : 0;
    } catch {
      return 0;
    }
  };
  const sold = sale.items.flatMap((line) => {
    const product = line.productId && products.find((item) => item.id === line.productId);
    return product ? [{ line, product }] : [];
  });
  for (const { line, product } of sold)
    asked.set(product.id, (asked.get(product.id) ?? 0) + milliOf(line, product));
  return new Map(
    sold.flatMap(({ line, product }) =>
      (asked.get(product.id) ?? 0) > product.on_hand_milli ? [[line.key, product] as const] : [],
    ),
  );
}

/** The total is only said when every line has its quantity and price. */
export function saleTotals(priced: BillDraft) {
  const values = calculateBill(priced);
  const unfinished = values.items.findIndex(
    (item) => !item.qty_milli || !item.unit_minor || !!(item.size_id && item.qty_milli % 1000),
  );
  return {
    ...values,
    unfinished: unfinished < 0 ? undefined : priced.items[unfinished],
    totalMinor: unfinished < 0 && priced.items.length ? values.total : null,
  };
}
