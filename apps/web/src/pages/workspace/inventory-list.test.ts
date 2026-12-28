import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryView, type Product, type TransactionRecord } from "../../lib/mobile-domain";
import { mergeFeed } from "../../lib/web-feeds";
import {
  filterStock,
  inventoryCSV,
  prioritizePinnedStock,
  stockState,
  priceText,
  unitPrice,
} from "./inventory-list";

const product: Product = {
  kind: "product",
  id: crypto.randomUUID(),
  revision: 1,
  mutation_id: crypto.randomUUID(),
  status: "saved",
  name: "=Lemon",
  sku: "Fruit-2",
  category: "Produce",
  unit: "kg",
  currency: "AFN",
  price_minor: 15050,
  cost_minor: 10000,
  opening_milli: 10500,
  low_milli: 1500,
  on_hand_milli: 10500,
  archived: false,
};

test("stock takes the latest record per source and ignores voided tallies and deleted sales", () => {
  const date = "2026-12-16";
  const line = { product_id: product.id, qty_milli: 2250, unit_minor: 10000 };
  const link = {
    kind: "private",
    id: crypto.randomUUID(),
    revision: 2,
    mutation_id: crypto.randomUUID(),
    direction: "out",
    stock: [line],
    date,
    voided: false,
  } as const;
  const shared = {
    ...link,
    kind: "shared" as const,
    direction: "in" as const,
    revision: 3,
    stock: [{ ...line, qty_milli: 1000 }],
  };
  const privateLink = { ...link, stock: [line] };
  const adjustment = {
    kind: "adjustment" as const,
    id: crypto.randomUUID(),
    revision: 4,
    mutation_id: crypto.randomUUID(),
    product_id: product.id,
    delta_milli: -250,
    note: "Waste",
    date,
  };
  const sale: TransactionRecord = {
    kind: "sale",
    id: crypto.randomUUID(),
    revision: 1,
    mutation_id: crypto.randomUUID(),
    currency: "AFN",
    amount_minor: 22500,
    date,
    deleted: false,
    category: "",
    note: "",
    stock: [line],
  };
  const purchase: TransactionRecord = {
    ...sale,
    kind: "purchase",
    id: crypto.randomUUID(),
    stock: [{ ...line, qty_milli: 5000 }],
  };
  const first = mergeFeed("stock", new Map(), [
    product,
    privateLink,
    shared,
    adjustment,
    privateLink,
  ]);
  const view = inventoryView(
    Array.from(first.values(), (record) => ({ ...record, status: "saved" })),
    [sale, purchase],
  );
  assert.equal(view.products[0].on_hand_milli, 10500 - 2250 + 1000 - 250 - 2250 + 5000);
  assert.equal(view.movements.length, 6);
  const after = mergeFeed("stock", first, [
    { ...privateLink, revision: 5, voided: true },
    privateLink,
  ]);
  const restored = inventoryView(
    Array.from(after.values(), (record) => ({ ...record, status: "saved" })),
    [{ ...sale, deleted: true }, purchase],
  );
  assert.equal(restored.products[0].on_hand_milli, 10500 + 1000 - 250 + 5000);
  assert.equal(restored.movements.length, 4);
});

test("search normalizes localized digits and excludes archived items from alerts", () => {
  const low = { ...product, on_hand_milli: product.low_milli };
  const zero = { ...product, on_hand_milli: 0 };
  const negative = { ...product, on_hand_milli: -700 };
  const archived = { ...zero, archived: true };
  const rows = [product, low, zero, negative, archived];
  assert.deepEqual(filterStock(rows, "fruit-۲", "low"), [low]);
  assert.deepEqual(filterStock(rows, "produce", "out"), [zero, negative]);
  assert.deepEqual(filterStock(rows, "", "archived"), [archived]);
  assert.equal(stockState(negative), "negative");
  const csv = inventoryCSV([negative], "en");
  assert.ok(csv.includes('"\'=Lemon"'));
  // Less than nothing is still a number. What somebody typed never starts a formula.
  assert.ok(csv.includes('"-0.7"'));
  assert.ok(inventoryCSV([{ ...negative, sku: "-0.7" }], "en").includes('"\'-0.7"'));
});

test("unit prices use integer hundredths with no rounding or silent currency conversion", () => {
  assert.equal(unitPrice("۲٫۲۹"), 229);
  assert.equal(unitPrice("٠"), 0);
  for (const input of ["", "2.999", "-1", "1e3", "10000000000"])
    assert.equal(unitPrice(input), null);
  assert.equal(unitPrice(priceText(999999999999)), 999999999999);
});

test("pins move matching products ahead of pagination and preserve the order within both groups", () => {
  const low = product.low_milli;
  const apple = { ...product, id: "apple", name: "Apple" };
  const date = { ...product, id: "date", name: "Date", on_hand_milli: low };
  const lemon = { ...product, id: "lemon", name: "Lemon" };
  const peach = { ...product, id: "peach", name: "Peach", on_hand_milli: low };
  const rows = [apple, date, lemon, peach];
  const pins = new Set([peach.id, lemon.id]);

  assert.deepEqual(prioritizePinnedStock(rows, pins).slice(0, 2), [lemon, peach]);
  assert.deepEqual(prioritizePinnedStock(rows, pins), [lemon, peach, apple, date]);
  assert.deepEqual(prioritizePinnedStock(filterStock(rows, "", "low"), pins), [peach, date]);
  assert.deepEqual(prioritizePinnedStock(filterStock(rows, "apple", "active"), pins), [apple]);
  assert.deepEqual(prioritizePinnedStock(rows, new Set()), rows);

  const archived = [apple, lemon].map((row) => ({ ...row, archived: true }));
  assert.deepEqual(prioritizePinnedStock(archived, pins), archived);
});
