import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Product } from "../inventory-model";
import { prepareTrade, type TradeDraft } from "../inventory-trade";

const product: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  kind: "product",
  status: "saved",
  name: "Tea",
  sku: "T1",
  unit: "kg",
  currency: "USD",
  price_minor: 125,
  cost_minor: 100,
  category: "Groceries",
  opening_milli: 3000,
  on_hand_milli: 3000,
  low_milli: 1000,
  archived: false,
};

const draft: TradeDraft = {
  quantity: "۰٫۵",
  price: "۱٫۲۵",
  date: "2026-01-02",
  note: "  Saturday  ",
};
const sale = prepareTrade(product, "sale", draft);
assert.equal(sale.after, 2500);
assert.deepEqual(sale.input, {
  kind: "sale",
  currency: "USD",
  amount_minor: 63,
  date: draft.date,
  payment_method: "cash",
  category: product.category,
  note: "Saturday",
  stock: [{ product_id: product.id, qty_milli: 500, unit_minor: 125, unit_cost_minor: 100 }],
});
assert.equal(prepareTrade(product, "purchase", draft).after, 3500);
for (const quantity of ["0", "-1", "", "0.0001", "1000000"]) {
  assert.equal(prepareTrade(product, "sale", { ...draft, quantity }).error, "invalidQty");
}
for (const price of ["0", "", "-20", "9.001", "10000000000"]) {
  assert.equal(prepareTrade(product, "purchase", { ...draft, price }).error, "invalidPrice");
}
for (const change of [
  { note: "ا".repeat(501) },
  { date: "2026-02-29" },
  { price: "0.01", quantity: "0.001" },
  { price: "9999999999.99", quantity: "2" },
])
  assert.ok(!prepareTrade(product, "sale", { ...draft, ...change }).input);

console.log("PASS inventory trade: totals, stock effects, written numbers and limits");
