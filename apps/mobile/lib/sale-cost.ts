import { extendedStockMinor, type StockLine } from "./inventory-model";

export type CostCatalog = ReadonlyMap<string, { currency: string; cost_minor: number }>;

export function saleCost(
  sale: {
    currency: string;
    bill?: { items: readonly { product_id?: string }[] };
    stock?: readonly StockLine[];
  },
  catalog: CostCatalog | undefined,
): { cost: bigint | null; estimated: boolean } {
  const { stock, bill, currency } = sale;
  if (
    !stock?.length ||
    (bill && (bill.items.length !== stock.length ||
      bill.items.some((item, index) => item.product_id !== stock[index]?.product_id)))
  )
    return { cost: null, estimated: false };
  let cost = 0n;
  let estimated = false;
  for (const line of stock) {
    let unitCost = line.unit_cost_minor;
    if (unitCost === undefined) {
      const product = catalog?.get(line.product_id);
      if (product?.currency !== currency || !product.cost_minor)
        return { cost: null, estimated: false };
      unitCost = product.cost_minor;
      estimated = true;
    }
    cost += extendedStockMinor(line.qty_milli, unitCost);
  }
  return { cost, estimated };
}
