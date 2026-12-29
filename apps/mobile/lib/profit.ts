import type { StockLine } from "./inventory-model";
import { CostRemainder, handwrittenCosts, saleCost, type CostBill, type CostCatalog } from "./sale-cost";

/** One record of the books. A hawala's commission is income with its ID. */
export type ProfitRow = {
  kind: "sale" | "income" | "purchase" | "expense";
  currency: string;
  amount_minor: number;
  stock?: readonly StockLine[];
  bill?: CostBill;
  hawalaId?: string;
};

const nothing = {
  remainder: new CostRemainder(),
  sales: 0n,
  unknown: 0n,
  unknownSales: 0,
  needsCost: false,
  needsRate: false,
  cost: 0n,
  estimated: false,
  income: 0n,
  commission: 0n,
  expenses: 0n,
  purchases: 0n,
  stocked: 0n,
};

// What these records earned, in their one currency. Goods bought for stock
// still belong to the shop, so their cost counts on the day they sell. A sale
// of goods whose cost nobody knows stays out until a cost is added: counting
// its full price would show earnings the shop never had. A second Kaata adds
// to the result of the first, with the costs of its own products.
export function profitOf(
  rows: Iterable<ProfitRow>,
  catalog?: CostCatalog,
  before: typeof nothing = nothing,
) {
  const total = { ...before, remainder: Object.assign(new CostRemainder(), before.remainder) };
  for (const row of rows) {
    const amount = BigInt(row.amount_minor);
    if (row.hawalaId) total.commission += amount;
    else if (row.kind === "income") total.income += amount;
    else if (row.kind === "expense") total.expenses += amount;
    else if (row.kind === "purchase") total[row.stock?.length ? "stocked" : "purchases"] += amount;
    else {
      total.sales += amount;
      // Blank handwritten costs keep their previous treatment. An unknown
      // inventory cost still excludes the entire sale, including typed goods.
      const typed = handwrittenCosts(row.bill);
      if (!row.stock?.length) {
        total.cost += typed;
        continue;
      }
      const { cost, estimated } = saleCost(
        { currency: row.currency, stock: row.stock },
        catalog,
        total.remainder,
      );
      if (cost === null) {
        total.unknown += amount;
        total.unknownSales++;
        for (const line of row.stock) {
          if (line.unit_cost_minor !== undefined) continue;
          const product = catalog?.get(line.product_id);
          if (!product?.cost_minor) total.needsCost = true;
          else if (product.currency !== row.currency) total.needsRate = true;
        }
      } else {
        total.cost += cost + typed;
        total.estimated ||= estimated;
      }
    }
  }
  const earned = total.sales - total.unknown - total.cost + total.income + total.commission;
  return { ...total, profit: earned - total.expenses - total.purchases };
}
export type Profit = ReturnType<typeof profitOf>;
