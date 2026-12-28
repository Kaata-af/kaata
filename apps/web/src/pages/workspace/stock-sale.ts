import type { Lang } from "../../lib/i18n";
import {
  BILL_ITEM_LIMIT,
  billBookCopy,
  billNumber,
  formatQuantity,
  nextBillNumber,
  parseQuantity,
  prepareBill,
  setBillRate,
  stockKey,
  toAsciiDigits,
  unreadableQuantity,
  type BillDraft,
  type Product,
} from "../../lib/mobile-domain";
import {
  billRateCurrencies,
  emptySale,
  lineOf,
  putOnBill,
  saleTotals,
  settleSale,
  type SaleBill,
} from "../../lib/mobile-sale";
import { catalogCopy, commaText, say } from "../../lib/mobile-stock";
import type { WebPerson } from "../../lib/web-ledger";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import { badRate } from "./exchange-quote";
import { posCopy } from "./inventory-pos-copy";
import { posSaleChange, prepareSplitPOS, splitPOSDrafts } from "./inventory-pos-model";
import { ratesCopy } from "./rates-copy";
import { stockWebCopy } from "./stock-web-copy";

// The bill of the new Inventory. Its lines come from the phone's own code. Only the website
// can take the money in the currency of each product.

export type Paid = "cash" | "online" | "account";
export type WebSale = SaleBill & {
  /** Every product is paid in its own currency. */
  splitPayment?: boolean;
  /** Prices that were written in such a bill, by product and size. */
  splitPrices?: Record<string, string>;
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
  last?: SaleBill,
): { sale: WebSale } | { problem: "invalidQuantity" | "wholeOnly" | "tooMany" | "limit" } {
  const more = parseQuantity(quantity);
  if (!more) return { problem: "invalidQuantity" };
  const currency =
    [product.currency, currencies[0]].find((code) => currencies.includes(code)) ?? "";
  const there = lineOf(sale, product, sizeId);
  // What can't be read is asked about. It is never replaced by what comes on top.
  if (there && unreadableQuantity(there.quantity)) return { problem: "invalidQuantity" };
  let next: WebSale = putOnBill(sale, product, sizeId, currency);
  if (!sale.items.length && last?.currency === next.currency)
    for (const [code, rate] of Object.entries(last.rates ?? {}))
      next = setBillRate(next, code, rate);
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

/** Without a name the line reads "Amount", as on the phone. */
export const nameLine = (sale: WebSale, key: number, name: string, lang: Lang): WebSale => ({
  ...sale,
  items: sale.items.map((line) =>
    line.key === key
      ? { ...line, name: name || billBookCopy[lang].amount, amountOnly: !name || undefined }
      : line,
  ),
});

/** One bill for each currency, or none when the whole bill has only one. */
export const saleParts = (sale: WebSale, currencies: readonly string[]) =>
  splitPOSDrafts(sale, currencies, new Map(Object.entries(sale.splitPrices ?? {})));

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
        commaText(lang, line.quantity) ??
        say(lang, line.price.trim() ? "writeQuantity" : "writePrice", { name: line.name }),
      line: line.key,
    }
  );
}

/** What will be saved, or what is still missing. `priced` is the bill as it is shown. */
export function prepareSale(
  priced: WebSale,
  day: string,
  { how, paid = "0", by = "cash" }: { how: Paid; paid?: string; by?: "cash" | "bank" },
  { products, currencies, people, records, lang }: Book,
): { changes: TransactionChange[] } | { problem: SaleProblem } {
  const b = billBookCopy[lang];
  const p = posCopy[lang];
  const stop = (text: string, more?: Omit<SaleProblem, "text">) => ({ problem: { text, ...more } });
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
      new Map(Object.entries(priced.splitPrices ?? {})),
    );
    if ("changes" in prepared) return named(prepared.changes);
    const { error, line } = prepared;
    if (error === "splitFixedDiscount") return stop(p[error], { place: "discount" });
    if (error === "productChanged" || error === "splitFullPayment" || error === "splitUnavailable")
      return stop(p.unavailable);
    return stop(b[error], placeOf(error, draft, line));
  }

  if (!currencies.includes(draft.currency)) return stop(b.invalidCurrency);
  if (billRateCurrencies(draft).some((code) => badRate(draft.rates?.[code])))
    return stop(ratesCopy[lang].badRate, { place: "rate" });
  const problem = unfinished(draft, lang);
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
