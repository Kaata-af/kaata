import { quote, quoteUnit } from "./exchange-quote";
import { setBillRate, type BillDraft, type BillRow } from "./bill-draft";
import type { ExchangeRates } from "./exchange-rates";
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
