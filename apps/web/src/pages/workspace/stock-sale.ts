import type { Lang } from "../../lib/i18n";
import {
  BILL_ITEM_LIMIT,
  billBookCopy,
  billNumber,
  calculateBill,
  formatQuantity,
  nextBillNumber,
  parseQuantity,
  prepareBill,
  productNameKey,
  productSearch,
  sameProductCode,
  setBillRate,
  stockKey,
  toAsciiDigits,
  unreadableQuantity,
  type BillDraft,
  type Product,
} from "../../lib/mobile-domain";
import {
  addAmount,
  emptySale,
  lineOf,
  putOnBill,
  saleTotals,
  settleSale,
  wrongRate,
  type SaleBill,
} from "../../lib/mobile-sale";
import { catalogCopy, commaText, parsePrice, say, stockCopy } from "../../lib/mobile-stock";
import type { WebPerson } from "../../lib/web-ledger";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import { posCopy } from "./inventory-pos-copy";
import {
  addUnlistedLine,
  changePOSCurrency,
  currencyParts,
  posSaleChange,
  prepareSplitPOS,
  splitPOSDrafts,
} from "./inventory-pos-model";
import { ratesCopy } from "./rates-copy";
import { stockWebCopy } from "./stock-web-copy";

// The bill of the new Inventory. Its lines come from the phone's own code. Only the website
// can take the money in the currency of each product.

export type Paid = "cash" | "online" | "account";
export type WebSale = SaleBill & {
  /** Every product is paid in its own currency. */
  splitPayment?: boolean;
  /** Prices that were written in such a bill, by product and size. Each one only counts in
   *  the currency it was written in. */
  splitPrices?: Record<string, { price: string; currency: string }>;
  /** Rates that were tapped from today's prices. They end when exchange rates are switched
   *  off. One that somebody typed stays. */
  tappedRates?: Record<string, string>;
};
/** What stops the sale, and the place where it can be put right. */
export type SaleProblem = {
  text: string;
  line?: number;
  place?: "customer" | "discount" | "more" | "rate";
};

export const lineKey = (line: WebSale["items"][number]) =>
  stockKey({ product_id: line.productId ?? "", size_id: line.size_id });

/** The bill with more of a product, or why not. The first product decides the currency, and
 *  a rate that somebody wrote for the last bill counts for the next one too. */
export function addToSale(
  sale: WebSale,
  product: Product,
  sizeId: string | undefined,
  quantity: string,
  currencies: readonly string[],
  last?: WebSale,
): { sale: WebSale } | { problem: "invalidQuantity" | "wholeOnly" | "tooMany" | "limit" } {
  const more = parseQuantity(quantity);
  if (!more) return { problem: "invalidQuantity" };
  const currency =
    [product.currency, currencies[0]].find((code) => currencies.includes(code)) ?? "";
  const there = lineOf(sale, product, sizeId);
  // What can't be read is asked about. It is never replaced by what comes on top.
  if (there && unreadableQuantity(there.quantity)) return { problem: "invalidQuantity" };
  let next: WebSale = putOnBill(sale, product, sizeId, currency);
  if (!sale.items.length && last?.currency === next.currency) {
    for (const [code, rate] of Object.entries(last.rates ?? {}))
      next = setBillRate(next, code, rate);
    next = { ...next, tappedRates: last.tappedRates };
  }
  const line = lineOf(next, product, sizeId);
  if (!line) return { problem: "limit" };
  if (line.size_id && more % 1000) return { problem: "wholeOnly" };
  const total = formatQuantity((parseQuantity(there?.quantity ?? "") ?? 0) + more);
  if (!parseQuantity(total)) return { problem: "tooMany" };
  return { sale: typeQuantity(next, line.key, total) };
}

/** What stands in the field, also while it is only half written. */
export const typeQuantity = (sale: WebSale, key: number, quantity: string): WebSale => ({
  ...sale,
  items: sale.items.map((line) => (line.key === key ? { ...line, quantity } : line)),
});

/** What stands in the price field. An emptied one stays empty and asks for its price. The
 *  last price in the product's own currency also counts when the bill is split again. */
export function typePrice(sale: WebSale, key: number, price: string): WebSale {
  const line = sale.items.find((item) => item.key === key);
  if (!line) return sale;
  const { [lineKey(line)]: older, ...others } = sale.splitPrices ?? {};
  return {
    ...sale,
    items: sale.items.map((item) =>
      item === line ? { ...line, price, ...(line.catalog && { priceOverride: true }) } : item,
    ),
    ...(older && line.catalog?.currency === sale.currency && { splitPrices: others }),
  };
}

/** A rate that somebody typed. */
export function typeRate(sale: WebSale, code: string, rate: string): WebSale {
  const { [code]: _, ...tappedRates } = sale.tappedRates ?? {};
  return { ...setBillRate(sale, code, rate), tappedRates };
}
/** One of today's prices, chosen with a tap. */
export const tapRate = (sale: WebSale, code: string, rate: string): WebSale => ({
  ...setBillRate(sale, code, rate),
  tappedRates: { ...sale.tappedRates, [code]: rate },
});
/** The same bill in another currency. A rate between the two is turned around. */
export function changeSaleCurrency(sale: WebSale, currency: string): WebSale {
  if (currency === sale.currency) return sale;
  const next = changePOSCurrency(sale, currency);
  const turned = sale.tappedRates?.[currency] && next.rates?.[sale.currency];
  return { ...next, tappedRates: turned ? { [sale.currency]: turned } : undefined };
}

/** Without a name the line reads "Amount", as on the phone. */
export const nameLine = (sale: WebSale, key: number, name: string, lang: Lang): WebSale => ({
  ...sale,
  items: sale.items.map((line) =>
    line.key === key
      ? { ...line, name: name || billBookCopy[lang].amount, amountOnly: !name || undefined }
      : line,
  ),
});

/** What was written for the lines of a split bill. Once a product has another currency, its
 *  price has to be written again. */
const writtenPrices = (sale: WebSale) =>
  new Map(
    sale.items.flatMap((line) => {
      const written = sale.splitPrices?.[lineKey(line)];
      if (!written) return [];
      return [[lineKey(line), written.currency === line.catalog?.currency ? written.price : ""]];
    }),
  );

/** One bill for each currency, or none when the whole bill has only one. */
export const saleParts = (sale: WebSale, currencies: readonly string[]) =>
  splitPOSDrafts(sale, currencies, writtenPrices(sale));

/** One more line for an amount without a product. It has no currency of its own, so in a
 *  split bill it would put everything into one currency without a word. */
export function sellAmount(
  sale: WebSale,
  currencies: readonly string[],
  lang: Lang,
): { sale: WebSale; key: number } | { problem: string } {
  if (sale.splitPayment && saleParts(sale, currencies).length > 1)
    return { problem: stockWebCopy[lang].amountOneCurrency };
  const { sale: next, key } = addAmount(sale, billBookCopy[lang].amount, currencies[0] ?? "");
  return key === null ? { problem: posCopy[lang].limit } : { sale: next, key };
}

/** What somebody looked for and the shop doesn't keep, as a line of its own. The bill then
 *  asks for its price. Both counters use it. */
export function sellTyped<T extends BillDraft & { splitPayment?: boolean }>(
  sale: T,
  name: string,
  quantity: string,
  currencies: readonly string[],
  lang: Lang,
): { sale: T; key: number } | { problem: string } {
  const currency = sale.items.length ? sale.currency : (currencies[0] ?? "");
  const added = addUnlistedLine(sale, { name, quantity, price: "", currency }, currencies);
  if ("draft" in added) return { sale: added.draft, key: added.key };
  switch (added.error) {
    case "splitUnavailable":
      return { problem: stockWebCopy[lang].amountOneCurrency };
    case "limit":
      return { problem: posCopy[lang].limit };
    case "invalidQuantity":
      return { problem: commaText(lang, quantity) ?? posCopy[lang].invalidQuantity };
    case "invalidCurrency":
      return { problem: billBookCopy[lang].invalidCurrency };
    default:
      return { problem: billBookCopy[lang].invalidItem };
  }
}

/** The products of a category that fit the search. When it has none, those of all others: the
 *  shop does keep it, and selling it as a typed item would leave its count too high. */
export function searchGoods(products: readonly Product[], category: string, query: string) {
  if (!category) return productSearch(products, query);
  const found = productSearch(products.filter((p) => p.category.trim() === category), query);
  if (!found.length) return productSearch(products, query);
  if (!query.trim() || hasProduct(found, query)) return found;
  // A partial match here must not hide an exact match in another category.
  const exact = products.filter(matchesProduct(query));
  return exact.length ? exact : found;
}

function matchesProduct(name: string) {
  const key = productNameKey(name);
  return (p: Product) =>
    !p.archived && (productNameKey(p.name) === key || (!!p.sku && sameProductCode(p.sku, name)));
}

/** A partial match still lets the shop sell exactly what it typed. */
export function hasProduct(products: readonly Product[], name: string) {
  return products.some(matchesProduct(name));
}

/** Why a buying price can't be read. */
export const costProblem = (lang: Lang, cost = "") =>
  commaText(lang, cost) ?? catalogCopy[lang].invalidPrice;

/** The first buying price that can't be read, in words. The line is known by its place. */
export function wrongCost(draft: BillDraft, lang: Lang) {
  const { invalidCost } = calculateBill(draft);
  if (invalidCost === undefined) return;
  const { cost, key } = draft.items[invalidCost];
  const problem = parsePrice(cost ?? "") ? billBookCopy[lang].costRange : costProblem(lang, cost);
  return { text: `${stockCopy[lang].purchaseCost}: ${problem}`, line: key };
}

/** Whether a tap on the buying price selects all of it, to be typed over. One that kept its
 *  currency when the bill changed has to be emptied first. Only then the next one counts in
 *  the currency of the bill, and the field says so. */
export const typesOverCost = (line: BillDraft["items"][number], currency: string) =>
  !line.costCurrency || line.costCurrency === currency;

export const writeSplitPrice = (
  sale: WebSale,
  line: WebSale["items"][number],
  price: string,
  currency: string,
): WebSale => ({
  ...sale,
  splitPrices: { ...sale.splitPrices, [lineKey(line)]: { price, currency } },
});

/** The whole bill in its one currency again. A price that was written in that currency
 *  stays. In any other one it isn't converted: the line asks for its price, and what was
 *  written comes back when the bill is split again. */
export function joinSale(sale: WebSale): WebSale {
  const written = writtenPrices(sale);
  const splitPrices = { ...sale.splitPrices };
  const items = sale.items.map((line) => {
    const price = written.get(lineKey(line));
    if (price === undefined) return line;
    const same = line.catalog?.currency === sale.currency;
    if (same) delete splitPrices[lineKey(line)];
    else if (line.priceOverride && line.price) return line;
    return { ...line, price: same ? price : "", priceOverride: true };
  });
  return { ...sale, items, splitPayment: undefined, splitPrices };
}

/** A split bill that has only one currency left is an ordinary bill in that currency, at the
 *  prices that stood there. */
function settleSplit(sale: WebSale, currencies: readonly string[]): WebSale {
  if (!sale.splitPayment) return sale;
  const parts = currencyParts(sale, currencies, writtenPrices(sale));
  if (parts.length > 1) return sale;
  if (!parts.length) return sale.items.length ? joinSale(sale) : sale;
  const [{ currency, items }] = parts;
  const same = currency === sale.currency;
  return {
    ...sale,
    currency,
    items,
    rates: same ? sale.rates : undefined,
    tappedRates: same ? sale.tappedRates : undefined,
    paid: same ? sale.paid : null,
    splitPayment: undefined,
    splitPrices: undefined,
  };
}

/** Once exchange rates are off, a rate that came from them goes, and what it had priced asks
 *  for a price. One that somebody typed is their own choice for this bill. */
function withoutTapped(sale: WebSale): WebSale {
  const tapped = Object.keys(sale.tappedRates ?? {});
  if (!tapped.length) return sale;
  const typed = Object.entries(sale.rates ?? {}).filter(([code]) => !tapped.includes(code));
  const items = sale.items.map((line) =>
    line.catalog &&
    line.catalog.currency !== sale.currency &&
    tapped.includes(line.catalog.currency) &&
    !line.priceOverride
      ? { ...line, price: "" }
      : line,
  );
  return {
    ...sale,
    items,
    rates: typed.length ? Object.fromEntries(typed) : undefined,
    tappedRates: undefined,
  };
}

/** A price that was written in a split bill follows its line, also when the product got or
 *  lost its sizes meanwhile. */
function movePrices(before: WebSale, after: WebSale, products: readonly Product[]): WebSale {
  const written = before.splitPrices;
  if (after === before || !written) return after;
  const splitPrices: NonNullable<WebSale["splitPrices"]> = {};
  for (const line of before.items) {
    const price = written[lineKey(line)];
    const [now] = settleSale({ ...before, items: [line] }, products).sale.items;
    if (price) splitPrices[lineKey(now)] ??= price;
  }
  return { ...after, splitPrices };
}

/** The bill as the products, the currencies and the rates of the kaata are now. Without a
 *  change it is the same bill. */
export function currentSale(
  sale: WebSale,
  products: readonly Product[],
  currencies: readonly string[],
  ratesOn: boolean,
) {
  const before = ratesOn ? sale : withoutTapped(sale);
  const now = settleSale(before, products);
  return { ...now, sale: settleSplit(movePrices(before, now.sale, products), currencies) };
}

type Keys = { bill: string; pending: string };
/** The bill that this tab kept. One of the old page goes on here together with its sale that
 *  got no answer, and both are taken from there, so that it can't be sold a second time. */
export function openSale(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  here: Keys,
  there: Keys,
  currencies: readonly string[],
): WebSale {
  if (storage.getItem(here.bill) === null && storage.getItem(here.pending) === null) {
    const old = readSale(storage, there.bill, currencies);
    // First, because without it the bill would look as if it was never sold.
    const sent = storage.getItem(there.pending);
    if (sent !== null) storage.setItem(here.pending, sent);
    if (old.items.length) {
      // There a price that was written had no currency beside it. It was the product's.
      const splitPrices = Object.fromEntries(
        old.items.flatMap((line) => {
          const price: unknown = old.splitPrices?.[lineKey(line)];
          return typeof price === "string"
            ? [[lineKey(line), { price, currency: line.catalog?.currency ?? "" }]]
            : [];
        }),
      );
      storage.setItem(here.bill, JSON.stringify({ ...old, splitPrices }));
    }
    if (old.items.length || sent !== null) {
      storage.removeItem(there.bill);
      storage.removeItem(there.pending);
    }
  }
  return readSale(storage, here.bill, currencies);
}

export function readSale(
  storage: Pick<Storage, "getItem">,
  key: string,
  currencies: readonly string[],
): WebSale {
  const text = (value: unknown) => typeof value === "string";
  try {
    const saved = JSON.parse(storage.getItem(key) ?? "null") as WebSale | null;
    if (
      saved &&
      currencies.includes(saved.currency) &&
      Array.isArray(saved.items) &&
      saved.items.length > 0 &&
      saved.items.length <= BILL_ITEM_LIMIT &&
      saved.items.every(
        ({ key, productId, name, quantity, price }) =>
          Number.isInteger(key) &&
          (productId === undefined || text(productId)) &&
          [name, quantity, price].every(text),
      ) &&
      text(saved.discount) &&
      (saved.paid === null || text(saved.paid))
    )
      return { ...emptySale(saved.currency), ...saved };
  } catch {
    /* Start with an empty bill. */
  }
  return emptySale();
}

type Book = {
  products: readonly Product[];
  currencies: readonly string[];
  people: readonly WebPerson[];
  /** Without them the number comes from the sale itself. */
  records?: ReadonlyMap<string, Transaction>;
  /** Why this person can't sell products now. An amount alone can still be sold. */
  noTrade?: string;
  lang: Lang;
};

function sameNumber(records: Book["records"], value: string) {
  const wanted = toAsciiDigits(value.trim()).toUpperCase();
  return [...(records?.values() ?? [])].some(
    ({ id, bill, deleted }) =>
      !deleted && bill && toAsciiDigits(billNumber(id, bill)).toUpperCase() === wanted,
  );
}
/** The first line that can't be saved yet, in words. */
function unfinished(draft: BillDraft, lang: Lang): SaleProblem | undefined {
  const line = saleTotals(draft).unfinished;
  return (
    line && {
      text:
        commaText(lang, line.quantity, line.price) ??
        say(lang, parsePrice(line.price) ? "writeQuantity" : "writePrice", { name: line.name }),
      line: line.key,
    }
  );
}

/** What will be saved, or what is still missing. `priced` is the bill as it is shown. */
export function prepareSale(
  priced: WebSale,
  day: string,
  { how, paid = "0", by = "cash" }: { how: Paid; paid?: string; by?: "cash" | "bank" },
  { products, currencies, people, records, noTrade, lang }: Book,
): { changes: TransactionChange[] } | { problem: SaleProblem } {
  const b = billBookCopy[lang];
  const p = posCopy[lang];
  const stop = (text: string, more?: Omit<SaleProblem, "text">) => ({ problem: { text, ...more } });
  if (noTrade && priced.items.some((line) => line.productId)) return stop(noTrade);
  const { gone } = settleSale(priced, products);
  if (gone) return stop(`${catalogCopy[lang].missing}: ${gone.name}`, { line: gone.key });
  const number = priced.numbered ? toAsciiDigits(priced.number.trim()) : undefined;
  if (number !== undefined && sameNumber(records, number))
    return stop(b.duplicateNumber, { place: "more" });
  const draft: WebSale = {
    ...priced,
    date: priced.dated ? priced.date : day,
    number: number ?? nextBillNumber([...(records?.values() ?? [])]),
    payment: how === "account" ? by : how === "online" ? "bank" : "cash",
    paid: how === "account" ? paid : null,
  };
  const customer = people.find(({ user_id }) => user_id === priced.customerId);
  const named = (changes: TransactionChange[]) => ({
    changes: number
      ? changes.map((change) => ({ ...change, bill: { ...change.bill!, number } }))
      : changes,
  });

  const parts = priced.splitPayment ? saleParts(priced, currencies) : [];
  if (parts.length) {
    if (how === "account") return stop(stockWebCopy[lang].accountOneCurrency);
    for (const part of parts) {
      const problem = unfinished(part, lang);
      if (problem) return { problem };
    }
    const prepared = prepareSplitPOS(
      draft,
      new Map(products.map((product) => [product.id, product])),
      currencies,
      people,
      records?.values(),
      writtenPrices(priced),
    );
    if ("changes" in prepared) return named(prepared.changes);
    const { error, line } = prepared;
    if (error === "splitFixedDiscount") return stop(p[error], { place: "discount" });
    if (error === "productChanged" || error === "splitFullPayment" || error === "splitUnavailable")
      return stop(p.unavailable);
    return stop(b[error], placeOf(error, draft, line));
  }

  if (!currencies.includes(draft.currency)) return stop(b.invalidCurrency);
  if (wrongRate(draft))
    return stop(ratesCopy[lang].badRate, { place: "rate" });
  const problem = unfinished(draft, lang) ?? wrongCost(draft, lang);
  if (problem) return { problem };
  const prepared = prepareBill(
    draft,
    undefined,
    customer && [
      {
        id: customer.user_id,
        name: customer.name,
        phone: customer.phone_e164,
        shared: false,
        balances: [],
      },
    ],
  );
  if ("error" in prepared)
    return stop(b[prepared.error], placeOf(prepared.error, draft, prepared.line));
  const { input } = prepared;
  const bill = {
    ...input.bill!,
    ...(customer && { relationship_id: customer.relationship_id }),
  };
  return named([posSaleChange({ ...input, bill }, records?.values())]);
}

function placeOf(error: string, draft: BillDraft, line?: number): Omit<SaleProblem, "text"> {
  return {
    line: line === undefined ? undefined : draft.items[line - 1]?.key,
    place:
      error === "invalidDiscount"
        ? "discount"
        : error === "invalidNumber" || error === "invalidCustomer"
          ? "more"
          : error === "choosePrivate" || error === "customerUnavailable"
            ? "customer"
            : undefined,
  };
}
