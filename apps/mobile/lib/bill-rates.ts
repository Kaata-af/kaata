import { setBillRate, type BillDraft } from "./bill-draft";
import type { ExchangeRates } from "./exchange-rates";
import { saleRateDefaults } from "./rates-model";

// The currencies whose products need a rate before the bill has their price.
export function billRateCurrencies(draft: BillDraft) {
  return [
    ...new Set(
      draft.items.flatMap(({ catalog: price, catalogCost: cost }) =>
        price && (price.minor || cost?.minor) && price.currency !== draft.currency
          ? [price.currency]
          : [],
      ),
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
