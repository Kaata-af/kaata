import { inventoryValues } from "./inventory-report";
import type { Product } from "./inventory-model";

/** What the stock cost, and what is missing from that sum. The sum itself is the
 *  report's, so the line above the list and the printed page never differ. */
export function stockValue(products: readonly Product[]) {
  const here = products.filter((product) => !product.archived);
  return {
    totals: inventoryValues(here).flatMap(({ currency, valueMinor }) =>
      valueMinor === null ? [] : [{ currency, minor: valueMinor }],
    ),
    /** Nobody wrote what they cost. */
    withoutCost: here.filter((product) => product.on_hand_milli > 0 && !product.cost_minor),
    /** More was sold than was ever written down. */
    belowZero: here.filter((product) => product.on_hand_milli < 0),
  };
}
export type StockValue = ReturnType<typeof stockValue>;
