import assert from "node:assert/strict";
import type { Product } from "../inventory-model";
import {
  parsePrice,
  productSearch,
  projectedStock,
  sameStock,
  stockLevel,
  suggestedAmount,
} from "../inventory-view";

const tea: Product = {
  kind: "product",
  id: "tea",
  revision: 3,
  mutation_id: "write",
  status: "saved",
  name: "چای سبز",
  category: "Drink",
  sku: "T-12",
  unit: "kg",
  archived: false,
  currency: "AFN",
  cost_minor: 75,
  price_minor: 125,
  opening_milli: 10000,
  low_milli: 2000,
  on_hand_milli: 8500,
};
const line = { product_id: tea.id, qty_milli: 1500, unit_minor: tea.price_minor };
assert.deepEqual(productSearch([tea], "T-۱۲ drink چاي"), [tea]);
assert.equal(productSearch([tea], "Milk").length, 0);
assert.equal(parsePrice("۱۲٫۵۰"), 1250);
assert.equal(parsePrice("1.001"), null);
assert.equal(parsePrice("-7"), null);
assert.equal(parsePrice(""), 0);
assert.equal(stockLevel(tea), "onHand");
assert.equal(stockLevel({ ...tea, on_hand_milli: 2000 }), "low");
assert.equal(stockLevel({ ...tea, on_hand_milli: 0 }), "out");
assert.equal(stockLevel({ ...tea, on_hand_milli: -10 }), "below");
assert.equal(stockLevel({ ...tea, archived: true }), "archived");
assert.equal(suggestedAmount([line]), 188);
assert.equal(
  suggestedAmount([line, { ...line, product_id: "coffee", unit_minor: 0 }]),
  null,
  "a product with no price never silently gives a partial invoice",
);
assert.equal(suggestedAmount([{ ...line, qty_milli: 999999999, unit_minor: 999999999999 }]), null);
assert.equal(sameStock([line], [{ ...line }]), true);
assert.equal(sameStock([line], [{ ...line, unit_minor: 200 }]), false);
assert.equal(projectedStock(tea, undefined, line, "out"), 7000);
assert.equal(projectedStock(tea, undefined, line, "in"), 10000);
const previous = { direction: "out", lines: [line] } as const;
assert.equal(projectedStock(tea, previous, line, "out"), 8500, "only one copy of an edited sale");
assert.equal(projectedStock(tea, previous, { ...line, qty_milli: 2500 }, "out"), 7500);
assert.equal(projectedStock(tea, previous, line, "in"), 11500);
assert.equal(projectedStock(tea, previous, undefined, "out"), 10000);
assert.equal(projectedStock(tea, undefined, { ...line, qty_milli: 10000 }, "out"), -1500);
