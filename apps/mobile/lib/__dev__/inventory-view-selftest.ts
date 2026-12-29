import assert from "node:assert/strict";
import { inventoryBase, mergeInventory } from "../inventory-state";
import { sameTradeProduct } from "../inventory-trade";
import { inventoryView, stockSource, type Product } from "../inventory-model";
import { stockMovementSource } from "../ledger-source";
import type { BookTransaction } from "../transaction-model";
import {
  parsePrice,
  orderCatalog,
  closingQuantities,
  productSearch,
  productSuggestions,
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
assert.equal(productSearch([{ ...tea, sku: "036000291452" }], "0036000291452").length, 1);
assert.deepEqual(
  productSuggestions(
    [tea, { ...tea, category: "drink" }, { ...tea, category: "Dairy", archived: true }],
    "category",
    "D",
  ),
  ["Drink"],
);
assert.deepEqual(productSuggestions([{ ...tea, unit: "کیلو" }, tea], "unit", "كي"), ["کیلو"]);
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

const sale: BookTransaction = {
  id: "bill",
  mutation_id: "change",
  revision: 1,
  status: "saved",
  kind: "sale",
  currency: "AFN",
  date: "2026-12-17",
  amount_minor: 188,
  note: "original",
  category: "",
  deleted: false,
  stock: [line],
  bill: {
    number: "24",
    customer: "Buyer",
    items: [{ name: tea.name, ...line }],
    discount_minor: 0,
    paid_minor: 188,
  },
};
const purchase: BookTransaction = {
  ...sale, kind: "purchase", revision: 0, status: "pending", bill: undefined,
};
const emptyCost = { ...tea, cost_minor: 0 };
const cost = (...rows: BookTransaction[]) => inventoryView([emptyCost], rows).products[0].cost_minor;
assert.equal(cost(purchase), line.unit_minor);
assert.equal(cost({ ...purchase, currency: "USD" }), 0);
assert.equal(cost({ ...purchase, deleted: true }), 0);
assert.equal(cost({ ...purchase, status: "blocked" }), 0);
const saved = { ...purchase, status: "saved" as const, revision: 2 };
assert.equal(cost(saved), line.unit_minor);
const corrected = { ...saved, revision: 4, stock: [{ ...line, unit_minor: 99 }] };
const later = { ...purchase, id: "later", date: "2026-12-18", stock: [{ ...line, unit_minor: 64 }] };
assert.equal(cost(later, corrected), 99);
assert.equal(cost(corrected, later), 99);
assert.equal(cost({ ...later, date: saved.date }, corrected), 99, "stable ID breaks date ties");
assert.equal(cost({ ...corrected, deleted: true }, later), 64);
assert.equal(cost({ ...corrected, status: "conflict", server: saved }), line.unit_minor);
assert.equal(cost({ ...saved, stock: [{ ...line, unit_minor: 0 }] }, later), 64);
assert.equal(inventoryView([tea], [purchase]).products[0].cost_minor, 75);
assert.equal(inventoryView([emptyCost], [saved], { tea: 2000 }).products[0].cost_minor, 0,
  "an inventory-only seat never derives a Daybook price");
const derived = inventoryView([emptyCost], [saved]).products[0];
assert.equal(emptyCost.cost_minor, 0, "the stored row is unchanged");
assert.ok(sameTradeProduct(emptyCost, derived), "a purchase arriving cannot close a trade");
assert.ok(!sameTradeProduct(tea, derived));
const carton = { id: "11111111-1111-4111-8111-111111111111", name: "carton", factor: 12 };
const inCartons = { ...saved, stock: [{
  ...line, unit_minor: 1206, qty_milli: 1000, size_id: carton.id, size: carton.name, size_factor: carton.factor,
}] };
assert.equal(inventoryView([{ ...emptyCost, sizes: [carton] }], [inCartons]).products[0].cost_minor, 101);
assert.equal(cost(inCartons, later), 64, "a discarded size contributes neither stock nor cost");
const view = (transaction: BookTransaction) => inventoryView([tea], [transaction]);
assert.equal(view(sale).movements.find((m) => m.kind === "sale")?.bill, true);
assert.deepEqual(stockMovementSource(view(sale).movements[0]), {
  kind: "bill", id: sale.id, number: "24",
});
assert.deepEqual(stockMovementSource(view({ ...sale, kind: "purchase", bill: undefined }).movements[0]), {
  kind: "transaction", id: sale.id, transactionKind: "purchase",
});
const tally = inventoryView([tea, {
  kind: "shared", id: "shared-tally", mutation_id: "saved", revision: 1, status: "saved",
  stock: [line], direction: "out", voided: false, date: sale.date,
}], []);
assert.deepEqual(stockMovementSource(tally.movements[0]), {
  kind: "customer-entry", id: "shared-tally", entryKind: "shared",
});
assert.equal(stockMovementSource(tally.movements[1]), null);

// The server sends each feed oldest revision first. A restored phone and a
// phone that recorded the same lines offline may have opposite row orders.
const firstLink = {
  kind: "private", id: "first", mutation_id: "m", revision: 2, status: "saved",
  stock: [line], direction: "out", voided: false, date: sale.date,
} as const;
const lastLink = { ...firstLink, kind: "shared" as const, revision: 4, id: "last" };
const laterBuy = { ...saved, id: "buy", revision: 75 };
for (const reverse of [false, true]) {
  const links = [{ ...firstLink, stock: [line] }, { ...lastLink, stock: [line] }];
  const transactions = [sale, laterBuy];
  if (reverse) {
    links.reverse();
    transactions.reverse();
  }
  const history = inventoryView([tea, ...links], [
    ...transactions, { ...laterBuy, id: "waiting", revision: 0, status: "pending" },
    { ...laterBuy, id: "yesterday", revision: 90, date: "2026-12-16" },
  ]).movements;
  assert.deepEqual(history.map((m) => m.id), [
    "last", "first", "waiting", "buy", "bill", "yesterday", tea.id,
  ]);
}
// Revisions come from separate clocks. Unknown times retain their legacy slots.
const legacyLink = { ...firstLink, stock: [line] };
const timedLink = { ...legacyLink, recorded_at_us: 1001 };
assert.deepEqual(mergeInventory(inventoryBase(legacyLink), timedLink).confirmed, timedLink);
assert.equal(mergeInventory({ ...inventoryBase(null), pending: { ...legacyLink, revision: 0 } },
  timedLink).pending, null, "read-only time cannot make an acknowledgment conflict");
const timed = inventoryView([
  tea,
  { ...firstLink, stock: [line], recorded_at_us: 1001 },
  { ...lastLink, stock: [line] },
], [
  { ...sale, recorded_at_us: 1002 }, { ...laterBuy, recorded_at_us: 1000 },
  { ...sale, id: "earlier", date: "2026-12-16", recorded_at_us: 5000 },
]);
assert.deepEqual(timed.movements.map(m => m.id), ["last", "bill", "first", "buy", "earlier", tea.id]);
assert.equal(timed.products[0].on_hand_milli,
  inventoryView([tea, { ...firstLink, stock: [line] }, { ...lastLink, stock: [line] }],
    [sale, laterBuy, { ...sale, id: "earlier" }]).products[0].on_hand_milli);
const historical = inventoryView(
  [{ ...tea, price_minor: 800 }],
  [{ ...sale, currency: "USD" }],
).movements;
assert.equal(historical[0].unit_minor, line.unit_minor);
assert.equal(historical[0].currency, "USD");
const older = { ...historical[0], id: "older", date: "2026-12-16" };
assert.deepEqual(closingQuantities(tea, [historical[0], historical[0], older, historical[1]]), [
  8500,
  null,
  11500,
  null,
]);
const other = { ...tea, id: "another", sku: "A", on_hand_milli: 0 };
const updates = [{ ...older, product_id: other.id }, ...historical];
assert.equal(orderCatalog([other, tea], updates, "recent")[0], tea);
assert.equal(orderCatalog([other, tea], updates, "earliest")[0], other);
assert.equal(orderCatalog([other, tea], updates, "stockAsc")[0], other);
assert.equal(orderCatalog([other, tea], updates, "stockDesc")[0], tea);
const cleaner = { ...tea, id: "cleaner", name: "Cleaner", on_hand_milli: 3800 };
const archived = { ...tea, id: "old", name: "Old stock", on_hand_milli: -1, archived: true };
const pins = new Set(["tea", "cleaner", "old", "missing"]);
const ordered = orderCatalog([other, cleaner, archived, tea], updates, "stockAsc", pins);
assert.deepEqual(ordered.map((item) => item.id), ["cleaner", "tea", "old", "another"]);
assert.deepEqual(productSearch(ordered, "T-12").map((item) => item.id), ["cleaner", "tea", "old"]);
assert.deepEqual(orderCatalog([other, tea], updates, "stockAsc", new Set()), [other, tea]);
const ordinary = view({ ...sale, bill: undefined });
assert.equal(ordinary.movements.find((m) => m.kind === "sale")?.bill, undefined);
const changed = { ...line, qty_milli: 2500 };
const edit: BookTransaction = {
  ...sale,
  amount_minor: 313,
  note: "pending",
  stock: [changed],
  bill: { ...sale.bill!, items: [{ name: tea.name, ...changed }] },
};
const deferred: BookTransaction = {
  ...edit,
  status: "pending",
  posting: {
    type: "entry_created",
    recorded: 1234,
    entry: "e",
    relationship: "r",
    hlc: { pms: 1234, l: 0, did: "phone" },
    deferred: true,
  },
};
for (const pending of [
  { ...edit, status: "conflict" as const },
  { ...edit, status: "blocked" as const },
  { ...edit, bill: undefined, status: "conflict" as const },
  deferred,
]) {
  assert.equal(
    view(pending).products[0].on_hand_milli,
    10000,
    "Unapproved sales have no outgoing movement",
  );
  assert.ok(!view(pending).movements.some((m) => m.kind === "sale"));
  const correction = { ...pending, server: sale };
  const prior = view(correction);
  assert.equal(
    prior.products[0].on_hand_milli,
    8500,
    "A failed correction leaves the accepted movement in place",
  );
  assert.deepEqual(
    prior.movements.filter((m) => m.kind === "sale").map((m) => m.note),
    ["original"],
  );
  assert.equal(
    projectedStock(
      prior.products[0],
      { direction: "out", lines: stockSource(correction)?.stock ?? [] },
      changed,
      "out",
    ),
    7500,
  );
  assert.equal(
    view({ ...correction, deleted: true }).products[0].on_hand_milli,
    8500,
    "A deferred cancellation cannot return stock early",
  );
  assert.deepEqual(stockMovementSource(view({ ...correction, deleted: true }).movements[0]), {
    kind: "bill", id: sale.id, number: "24",
  });
  assert.equal(
    view({ ...correction, server: { ...sale, deleted: true } }).products[0].on_hand_milli,
    10000,
  );
}
assert.equal(
  view({ ...edit, status: "pending", server: sale }).products[0].on_hand_milli,
  7500,
  "Normal offline edits apply exactly once",
);
assert.equal(view({ ...sale, deleted: true }).products[0].on_hand_milli, 10000);
const privateView = inventoryView([tea], [sale], { tea: -1500 });
assert.equal(privateView.products[0].on_hand_milli, 8500);
assert.ok(
  !privateView.movements.some((m) => m.bill),
  "Stock-only access reveals no bill movements",
);
