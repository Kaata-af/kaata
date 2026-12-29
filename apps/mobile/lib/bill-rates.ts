import { badRate, quote, quoteUnit } from "./exchange-quote";
import { setBillRate, type BillDraft, type BillRow } from "./bill-draft";
import type { ExchangeRates } from "./exchange-rates";
import { parsePrice } from "./inventory-view";
import { saleRateDefaults } from "./rates-model";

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

// Include private cost currencies when asking for rates, never when printing them.
export function billRateCurrencies(draft: BillDraft) {
  return [
    ...new Set(
      draft.items.flatMap((line) => {
        const { catalog, catalogCost, costCurrency } = line;
        if (!line.productId && line.cost?.trim() && costCurrency && costCurrency !== draft.currency)
          return [costCurrency];
        return catalog && (catalog.minor || catalogCost?.minor) && catalog.currency !== draft.currency
          ? [catalog.currency]
          : [];
      }),
    ),
  ];
}

/** Whether a rate prices something on this bill, or is only there for a buying price. */
export const ratePrices = (draft: BillDraft, code: string) =>
  draft.items.some((line) => line.catalog?.currency === code);

/** The currency whose rate can't be read, or is missing for a buying price. A price can be
 *  written by hand instead, and then its rate may stay empty. */
export const wrongRate = (draft: BillDraft) =>
  billRateCurrencies(draft).find((code) => {
    const rate = draft.rates?.[code];
    return (
      badRate(rate) ||
      (!rate?.trim() &&
        draft.items.some(
          (line) => !line.productId && line.costCurrency === code && parsePrice(line.cost ?? ""),
        ))
    );
  });

// Derive prices for review and checkout. Only rates that somebody entered are
// stored or carried to the next sale.
export function pricedBillDraft(draft: BillDraft, board: ExchangeRates | null): BillDraft {
  const entered = draft.rates ?? {};
  const codes = billRateCurrencies(draft);
  const rates = saleRateDefaults(board, draft.currency, codes, entered);
  if (rates === entered) return draft;
  let priced = draft;
  for (const code of codes) {
    if (rates[code] !== undefined && !Object.hasOwn(entered, code))
      priced = setBillRate(priced, code, rates[code]);
  }
  return priced;
}
