import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  inventoryRecord,
  inventoryView,
  stockLines,
  type Product,
  type InventoryRow,
} from "../inventory-model";
import {
  validateSizes,
  validateSizeChange,
  splitQuantity,
  stockLineForSize,
  convertMilli,
  suggestPriceMinor,
  stockInCurrentUnits,
  inventoryDevices,
} from "../inventory-units";
import { profitOf } from "../profit";
import { transactionInput, type TransactionRecord } from "../transaction-model";

const [piece, tray, carton] = [randomUUID(), randomUUID(), randomUUID()];
const eggs: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  status: "saved",
  kind: "product",
  name: "Eggs",
  sku: "",
  category: "",
  unit: "carton",
  currency: "AFN",
  price_minor: 18000,
  cost_minor: 10001,
  opening_milli: 3000,
  low_milli: 1000,
  on_hand_milli: 540000,
  archived: false,
  sizes: [
    { id: piece, name: "piece", factor: 1, price_minor: 120 },
    { id: tray, name: "tray", factor: 30 },
    { id: carton, name: "carton", factor: 180 },
  ],
};
assert.ok(validateSizes(eggs));
const edit = { ...eggs, sizes: eggs.sizes!.filter((s) => s.id !== tray) };
assert.equal(validateSizeChange(eggs, edit, []), true);
assert.equal(validateSizeChange(eggs, edit, [{ size_id: tray, milli: 1000 }]), false);
assert.equal(
  validateSizeChange(
    eggs,
    {
      ...eggs,
      sizes: [
        ...edit.sizes.slice(0, 1),
        { id: randomUUID(), name: "tray", factor: 20 },
        edit.sizes[1],
        { ...eggs.sizes![1], retired: true },
      ],
    },
    [{ size_id: tray, milli: 1000 }],
  ),
  true,
);
assert.equal(validateSizeChange({ ...eggs, sizes: undefined }, eggs, [{ milli: 1 }]), false);
assert.equal(suggestPriceMinor(eggs, tray), 3000);
assert.equal(
  suggestPriceMinor({ ...eggs, unit: "piece", price_minor: 999_999_999_999 }, carton),
  0,
);
assert.equal(suggestPriceMinor(eggs, piece), 120);
assert.equal(suggestPriceMinor(eggs, piece, "purchase"), 56);
assert.throws(() => convertMilli(1000, 1, 30));
assert.equal(convertMilli(30000, 1, 30), 1000);
for (const patch of [
  { id: piece },
  { factor: 0 },
  { factor: 4.5 },
  { name: "PIECE" },
  { factor: 24 },
  { price_minor: -1 },
])
  assert.equal(
    validateSizes({
      ...eggs,
      sizes: eggs.sizes!.map((s) => (s.id === tray ? { ...s, ...patch } : s)),
    }),
    false,
  );
assert.throws(() => stockLineForSize(eggs, piece, 500, "sale"));
const pieces = stockLineForSize(eggs, piece, 3000, "sale");
const trays = stockLineForSize(eggs, tray, 1000, "sale");
const mixed = stockLines([pieces, trays], true);
assert.throws(() => stockLines([pieces, pieces], true));
assert.throws(() => stockLines([{ ...pieces, cost_factor: undefined }], true));
assert.equal(inventoryRecord(eggs).kind, "product");
const sale = (stock = mixed): TransactionRecord => ({
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 2,
  deleted: false,
  kind: "sale",
  currency: "AFN",
  date: "2026-12-01",
  note: "",
  category: "",
  amount_minor: 3360,
  stock,
});
const old = sale([
  { product_id: eggs.id, qty_milli: 1000, unit_minor: 18000, unit_cost_minor: 10001 },
]);
const { products } = inventoryView([eggs], [old, sale()]);
assert.deepEqual(splitQuantity(eggs, products[0].on_hand_milli), [
  { name: "carton", qty_milli: 1000 },
  { name: "tray", qty_milli: 4000 },
  { name: "piece", qty_milli: 27000 },
]);
const tally: InventoryRow = {
  kind: "private",
  id: randomUUID(),
  revision: 0,
  mutation_id: randomUUID(),
  status: "pending",
  direction: "in",
  date: old.date,
  voided: false,
  stock: stockLines(mixed),
};
assert.equal(inventoryView([eggs, tally], [old, sale()]).products[0].on_hand_milli, 360000);
assert.equal(
  inventoryView([eggs, tally], [], { [eggs.id]: -213000 }).products[0].on_hand_milli,
  360000,
);
assert.equal(stockInCurrentUnits([eggs], { [eggs.id]: -1000 })?.[eggs.id], -180000);
assert.equal(
  stockInCurrentUnits([eggs], { [eggs.id]: -183000 }, { [eggs.id]: 180 })?.[eggs.id],
  -183000,
);
const disputed = {
  ...eggs,
  sizes: eggs.sizes!.map((s) => (s.name === "carton" ? { ...s, factor: 150 } : s)),
  status: "conflict" as const,
  server: eggs,
};
assert.equal(inventoryView([disputed], [old]).products[0].on_hand_milli, 360000);
assert.equal(stockInCurrentUnits([disputed], { [eggs.id]: -1000 })?.[eggs.id], -180000);
const many = Array.from({ length: 60 }, () => sale([pieces]));
assert.equal(profitOf(many).cost, 10001n);
const prior = profitOf(many.slice(0, 17));
assert.equal(profitOf(many.slice(17), undefined, prior).cost, 10001n);
assert.equal(
  profitOf(
    many.map((r) => ({ ...r, stock: stockLines(r.stock) })),
    new Map([[eggs.id, eggs]]),
  ).cost,
  10001n,
);
assert.equal(profitOf([old]).cost, 10001n);
const items = mixed.map(({ unit_cost_minor: _, cost_factor: __, ...line }) => ({
  ...line,
  name: "Eggs",
}));
const bill = { items, customer: "", discount_minor: 0, paid_minor: 3360 };
assert.deepEqual(transactionInput({ ...sale(), bill }).stock, mixed);
assert.throws(() => transactionInput({ ...sale(), bill: { ...bill, items: items.reverse() } }));
assert.deepEqual(
  inventoryDevices(
    ["3.0.1", "3.1.1", "3.2.0", "3.2.1", "3.3.0", "4.0.0", ""].map((version) => ({
      account_id: eggs.id,
      platform: "android",
      version,
    })),
  ).map((d) => d.older),
  [true, true, true, true, false, false, null],
);
{
  // The phone in your hand knows its version before the server has heard it.
  const me = eggs.id;
  const other = "00000000-0000-4000-8000-0000000000ff";
  const row = (account_id: string, platform = "", version = "") => ({
    account_id,
    platform,
    version,
  });
  const here = row(me, "android", "3.3.0");
  const seen = (...rows: ReturnType<typeof row>[]) =>
    inventoryDevices(rows, here).map((d) => [d.platform, d.version, d.older]);
  assert.deepEqual(seen(row(me)), [["android", "3.3.0", false]]);
  assert.deepEqual(seen(row(me, "android"), row(other), row(other, "android")), [
    ["android", "3.3.0", false],
    ["", "", null],
    ["android", "", null],
  ]);
  // It never speaks for another phone of the same person.
  assert.deepEqual(seen(row(me, "android", "3.2.0"), row(me, "ios")), [
    ["android", "3.2.0", true],
    ["ios", "", null],
  ]);
  assert.deepEqual(seen(row(me, "android"), row(me, "android", "3.3.0")), [
    ["android", "", null],
    ["android", "3.3.0", false],
  ]);
  assert.throws(() => inventoryDevices([null], here), /Invalid device/);
}
console.log("Inventory units, mixed bills, tally quantities and exact costs passed");
