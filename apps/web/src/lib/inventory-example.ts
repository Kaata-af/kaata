import { stockTotal } from "../../../mobile/lib/inventory-model";
import { typedMinor } from "./example-amounts";

// The rice example matches the mobile sample inventory. The other two shops
// show fractional quantities and wholesale lots. Prices are in minor AFN.
export const products = {
  rice: { opening: 18, unitMinor: 165000, step: 1, quantity: 2 },
  cloth: { opening: 40, unitMinor: 24000, step: 0.5, quantity: 3.5 },
  bricks: { opening: 12000, unitMinor: 600, step: 500, quantity: 1000 },
} as const;

export type Goods = keyof typeof products;

/** What a bill for these goods comes to, and what it leaves in the stockroom. */
export function sampleBill(item: Goods, quantity: number) {
  const { opening, step, unitMinor } = products[item];
  if (!Number.isInteger(quantity / step) || quantity < step || quantity > opening) {
    throw new RangeError("Invalid sample quantity");
  }
  const total = stockTotal([
    { product_id: item, qty_milli: quantity * 1000, unit_minor: unitMinor },
  ]);
  return { total, remaining: opening - quantity };
}

/** Cash and credit always make up the total, whichever of the two was typed. */
export function splitBill(total: number, typed: "cash" | "left", text: string) {
  const part = Math.min(typedMinor(text), total);
  return typed === "cash" ? { cash: part, left: total - part } : { cash: total - part, left: part };
}
