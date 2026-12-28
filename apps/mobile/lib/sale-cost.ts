import { extendedStockMinor, type StockLine } from "./inventory-model";

import { originalFactor, type InventorySize } from "./inventory-units";

export type CostCatalog = ReadonlyMap<
  string,
  { currency: string; cost_minor: number; unit?: string; sizes?: InventorySize[] }
>;

// Carry the exact residual between sales in one period and currency.
// A sale with any unknown cost must not change this residual.
export class CostRemainder {
  numerator = 0n;
  denominator = 1n;
  add(n: bigint, d: bigint) {
    let a = this.denominator,
      b = d;
    while (b) [a, b] = [b, a % b];
    this.numerator = this.numerator * (d / a) + n * (this.denominator / a);
    this.denominator *= d / a;
  }
  takeRounded() {
    const whole = (this.numerator + this.denominator / 2n) / this.denominator;
    this.numerator -= whole * this.denominator;
    return whole;
  }
}

export function saleCost(
  sale: {
    currency: string;
    bill?: { items: readonly { product_id?: string }[] };
    stock?: readonly StockLine[];
  },
  catalog: CostCatalog | undefined,
  remainder = new CostRemainder(),
): { cost: bigint | null; estimated: boolean } {
  const { stock, bill, currency } = sale;
  if (
    !stock?.length ||
    (bill &&
      (bill.items.length !== stock.length ||
        bill.items.some((item, index) => item.product_id !== stock[index]?.product_id)))
  )
    return { cost: null, estimated: false };
  let cost = 0n;
  const exact = new CostRemainder();
  let estimated = false;
  for (const line of stock) {
    let unitCost = line.unit_cost_minor;
    let divisor = line.cost_factor;
    if (unitCost === undefined) {
      const product = catalog?.get(line.product_id);
      if (product?.currency !== currency || !product.cost_minor)
        return { cost: null, estimated: false };
      if (line.size_id && (!product.unit || !product.sizes))
        return { cost: null, estimated: false };
      if (line.size_id && product.unit)
        divisor = originalFactor({ unit: product.unit, sizes: product.sizes });
      unitCost = product.cost_minor;
      estimated = true;
    }
    if (line.size_factor) {
      if (!divisor) return { cost: null, estimated: false };
      exact.add(
        BigInt(line.qty_milli) * BigInt(line.size_factor) * BigInt(unitCost),
        1000n * BigInt(divisor),
      );
    } else cost += extendedStockMinor(line.qty_milli, unitCost);
  }
  if (exact.numerator) {
    remainder.add(exact.numerator, exact.denominator);
    cost += remainder.takeRounded();
  }
  return { cost, estimated };
}

// Match inventory's half-up rounding per line. A blank unit cost is stored
// as zero, so unknown inventory must not silently produce a partial value.
export function addCatalogCost(
  total: bigint | null,
  quantityMilli: number,
  unitMinor?: number,
  factor = 1,
) {
  if (total === null || quantityMilli < 0) return null;
  if (!quantityMilli) return total;
  if (!unitMinor || unitMinor < 0) return null;
  const divisor = 1000n * BigInt(factor);
  return total + (BigInt(quantityMilli) * BigInt(unitMinor) + divisor / 2n) / divisor;
}
