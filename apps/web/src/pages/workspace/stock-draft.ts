import {
  originalFactor,
  readSizeFields,
  suggestPriceMinor,
  stockKey,
  type SizeFields,
  catalogPriceMinor,
  parseQuantity,
  stockTotal,
  type Product,
  type StockLine,
} from "../../lib/mobile-domain";
import { priceText, unitPrice } from "./inventory-list";

// Forms keep raw decimal text until save so an intermediate decimal point
// and an invalid quantity cannot turn into a different, valid stock change.
export type StockDraft = SizeFields & {
  id: string;
  quantity: string;
  price: string;
  // The price came from the catalog, so an exchange rate may still change it.
  suggested?: boolean;
};
export type Direction = "in" | "out";
// How much of a product's currency buys one unit of the entry's own.
export type Rates = Readonly<Record<string, string>>;
type Products = ReadonlyMap<string, Product>;

export function parseDrafts(drafts: readonly StockDraft[]) {
  const lines: StockLine[] = [];
  for (const { id, quantity, price, ...fields } of drafts) {
    const qty_milli = parseQuantity(quantity),
      unit_minor = unitPrice(price);
    if (!qty_milli || unit_minor === null) return null;
    try {
      lines.push({ product_id: id, qty_milli, unit_minor, ...readSizeFields(fields, qty_milli) });
    } catch {
      return null;
    }
  }
  return lines;
}

export function amountFor(lines: StockLine[] | null) {
  if (!lines?.length) return null;
  const amount = stockTotal(lines);
  return amount > 0 && amount <= 999999999999 ? amount : null;
}

// Goods leave at their price and arrive at their cost. Blank until the rate
// of a product priced in another currency is known.
export function suggestedPrice(
  product: Product,
  direction: Direction,
  currency: string,
  rates: Rates,
  sizeId?: string,
) {
  const minor = suggestPriceMinor(product, sizeId, direction === "out" ? "sale" : "purchase");
  if (product.currency === currency || !minor) return priceText(minor);
  const price = catalogPriceMinor(
    { currency: product.currency, minor },
    currency,
    rates[product.currency],
  );
  return price ? priceText(price) : "";
}

// A price typed by hand stays as it is.
export function repriced(
  drafts: readonly StockDraft[],
  products: Products,
  direction: Direction,
  currency: string,
  rates: Rates,
) {
  return drafts.map((draft) => {
    const product = draft.suggested ? products.get(draft.id) : undefined;
    return product
      ? { ...draft, price: suggestedPrice(product, direction, currency, rates, draft.size_id) }
      : draft;
  });
}

// A sale keeps what each product cost that day, so a later catalog edit cannot
// change its profit. An earlier line keeps its own cost. One that was sold
// without an exchange rate can still get its cost once somebody gives the rate.
const takesCost = (product: Product, currency: string, earlier?: StockLine) =>
  product.cost_minor > 0 &&
  (!earlier || (earlier.unit_cost_minor === undefined && product.currency !== currency));

export function withCosts(
  lines: readonly StockLine[],
  earlier: ReadonlyMap<string, StockLine>,
  products: Products,
  currency: string,
  rates: Rates,
): StockLine[] {
  return lines.map((line) => {
    const product = products.get(line.product_id);
    if (!product || !takesCost(product, currency, earlier.get(stockKey(line)))) return line;
    const cost = catalogPriceMinor(
      { currency: product.currency, minor: product.cost_minor },
      currency,
      rates[product.currency],
    );
    return cost === undefined
      ? line
      : {
          ...line,
          unit_cost_minor: cost,
          ...(line.size_id && { cost_factor: originalFactor(product) }),
        };
  });
}

// The exchange rates worth asking for, each with what it would work out.
export function ratesFor(
  drafts: readonly StockDraft[],
  earlier: ReadonlyMap<string, StockLine>,
  products: Products,
  direction: Direction,
  currency: string,
  costs: boolean,
) {
  const needed = new Map<string, { price: boolean; cost: boolean }>();
  for (const { id, size_id } of drafts) {
    const product = products.get(id);
    if (!product || product.currency === currency) continue;
    const key = stockKey({ product_id: id, size_id });
    const price =
      !earlier.has(key) &&
      suggestPriceMinor(product, size_id, direction === "out" ? "sale" : "purchase") > 0;
    const cost = costs && takesCost(product, currency, earlier.get(key));
    if (!price && !cost) continue;
    const other = needed.get(product.currency);
    needed.set(product.currency, {
      price: price || !!other?.price,
      cost: cost || !!other?.cost,
    });
  }
  return [...needed].map(([code, uses]) => ({ code, ...uses }));
}
