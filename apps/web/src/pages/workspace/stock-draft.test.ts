import assert from "node:assert/strict";
import { test } from "node:test";
import { profitOf, type Product, type StockLine } from "../../lib/mobile-domain";
import { badRate, quotedRate } from "./exchange-quote";
import {
  parseDrafts,
  ratesFor,
  repriced,
  suggestedPrice,
  withCosts,
  type StockDraft,
} from "./stock-draft";

const product = (currency: string, price_minor: number, cost_minor: number): Product => ({
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 1,
  kind: "product",
  name: "Goods",
  currency,
  price_minor,
  cost_minor,
  sku: "",
  category: "",
  unit: "piece",
  opening_milli: 0,
  on_hand_milli: 0,
  low_milli: 0,
  archived: false,
  status: "saved",
});
const power = product("USD", 14_00, 9_50);
const sugar = product("AFN", 2_650_00, 2_440_00);
const products = new Map([power, sugar].map((item) => [item.id, item]));
const none = new Map<string, StockLine>();
// Someone answers "How much AFN buys 1 USD?" with 65.5.
const inAFN = { USD: quotedRate("AFN", "USD", "65.5") };
const inUSD = { AFN: quotedRate("USD", "AFN", "65.5") };
const line = ({ id }: Product, unit_minor: number, unit_cost_minor?: number): StockLine => ({
  product_id: id,
  qty_milli: 2_000,
  unit_minor,
  ...(unit_cost_minor !== undefined && { unit_cost_minor }),
});

test("goods leave at their price and arrive at their cost, converted at the given rate", () => {
  assert.equal(suggestedPrice(sugar, "out", "AFN", {}), "2650");
  assert.equal(suggestedPrice(sugar, "in", "AFN", {}), "2440");
  assert.equal(suggestedPrice(power, "out", "AFN", {}), "");
  assert.equal(suggestedPrice(power, "out", "AFN", inAFN), "917");
  assert.equal(suggestedPrice(power, "in", "AFN", inAFN), "622.25");
  assert.equal(suggestedPrice(sugar, "out", "USD", inUSD), "40.46");
  assert.equal(suggestedPrice(power, "out", "AFN", { USD: "1/0" }), "");
  // Without a price of its own there is nothing to convert.
  assert.equal(suggestedPrice(product("USD", 0, 9_50), "out", "AFN", {}), "0");
});

test("a size can have a foreign sale price even if the original unit is unpriced", () => {
  const p = product("USD", 0, 950);
  const carton = { name: "carton", id: crypto.randomUUID(), factor: 12, price_minor: 10000 };
  p.sizes = [{ id: crypto.randomUUID(), name: p.unit, factor: 1 }, carton];
  const catalog = new Map([[p.id, p]]);
  const d = {
    id: p.id,
    quantity: "2",
    price: "",
    suggested: true,
    size_id: carton.id,
    size: carton.name,
    size_factor: carton.factor,
  };
  assert.deepEqual(ratesFor([d], none, catalog, "out", "AFN", true), [
    { code: "USD", price: true, cost: true },
  ]);
  const lines = parseDrafts(repriced([d], catalog, "out", "AFN", inAFN))!;
  assert.equal(lines[0].unit_minor, 655000);
  assert.equal(withCosts(lines, none, catalog, "AFN", inAFN)[0].cost_factor, 1);
  assert.equal(parseDrafts([{ ...d, quantity: "1.5" }]), null);
});

test("a new rate changes the prices it made, never one typed by hand", () => {
  const drafts: StockDraft[] = [
    { id: power.id, quantity: "2", price: "", suggested: true },
    { id: sugar.id, quantity: "1", price: "2650", suggested: true },
  ];
  const priced = repriced(drafts, products, "out", "AFN", inAFN);
  assert.deepEqual(
    priced.map(({ price }) => price),
    ["917", "2650"],
  );
  const typed = priced.map((draft) => ({ ...draft, price: "900", suggested: false }));
  assert.deepEqual(repriced(typed, products, "out", "AFN", {}), typed);
  assert.equal(repriced(priced, products, "out", "AFN", {})[0].price, "");
});

test("a sale keeps the cost of its goods in the money it was paid in", () => {
  const sold = [line(power, 917_00), line(sugar, 2_650_00)];
  const costs = (rates = {}, earlier = none) =>
    withCosts(sold, earlier, products, "AFN", rates).map((row) => row.unit_cost_minor);
  assert.deepEqual(costs(inAFN), [622_25, 2_440_00]);
  // No rate, no guess.
  assert.deepEqual(costs(), [undefined, 2_440_00]);

  // The same sale paid in dollars.
  const dollars = withCosts([line(sugar, 40_46)], none, products, "USD", inUSD);
  assert.equal(dollars[0].unit_cost_minor, 37_25);

  // An earlier line keeps what it was sold with, or today's cost stays an
  // estimate. Only a sale that never had a rate takes its cost from one.
  const known = new Map([
    [power.id, line(power, 917_00, 600_00)],
    [sugar.id, line(sugar, 2_650_00)],
  ]);
  assert.deepEqual(costs(inAFN, known), [undefined, undefined]);
  assert.deepEqual(costs(inAFN, new Map([[power.id, line(power, 917_00)]])), [622_25, 2_440_00]);
});

test("a rate is asked only where it decides a price or a cost", () => {
  const drafts = [power, sugar].map(({ id }) => ({ id, quantity: "1", price: "" }));
  const asked = (direction: "in" | "out", currency: string, costs: boolean, earlier = none) =>
    ratesFor(drafts, earlier, products, direction, currency, costs);
  assert.deepEqual(asked("out", "AFN", true), [{ code: "USD", price: true, cost: true }]);
  assert.deepEqual(asked("in", "AFN", false), [{ code: "USD", price: true, cost: false }]);
  assert.deepEqual(asked("out", "EUR", true), [
    { code: "USD", price: true, cost: true },
    { code: "AFN", price: true, cost: true },
  ]);
  const saved = new Map([[power.id, line(power, 900_00)]]);
  assert.deepEqual(asked("out", "AFN", true, saved), [{ code: "USD", price: false, cost: true }]);
  assert.deepEqual(asked("out", "AFN", false, saved), []);
  const complete = new Map([[power.id, line(power, 900_00, 600_00)]]);
  assert.deepEqual(asked("out", "AFN", true, complete), []);
});

test("a blank rate waits, a wrong one is refused, and local digits are fine", () => {
  for (const typed of ["", " "]) assert.equal(badRate(quotedRate("AFN", "USD", typed)), false);
  for (const typed of ["0", "abc", "6..5", "-3"])
    assert.equal(badRate(quotedRate("AFN", "USD", typed)), true, typed);
  for (const typed of ["۶۵٫۵", "65,5", "65.5"]) {
    assert.equal(badRate(quotedRate("AFN", "USD", typed)), false, typed);
    const rates = { USD: quotedRate("AFN", "USD", typed) };
    assert.equal(suggestedPrice(power, "out", "AFN", rates), "917");
  }
});

test("dollar goods sold for afghanis count in the profit at the rate of that sale", () => {
  const stock = withCosts(
    parseDrafts([{ id: power.id, quantity: "2", price: "917" }])!,
    none,
    products,
    "AFN",
    inAFN,
  );
  const sale = {
    id: crypto.randomUUID(),
    mutation_id: crypto.randomUUID(),
    revision: 1,
    kind: "sale" as const,
    date: "2026-12-25",
    currency: "AFN",
    amount_minor: 1_834_00,
    category: "",
    note: "",
    deleted: false,
    stock,
  };
  // 2 × (917 − 622.25), whatever the product costs tomorrow.
  assert.equal(profitOf([sale]).profit, 589_50n);
  assert.equal(profitOf([sale], new Map([[power.id, product("USD", 1, 1)]])).profit, 589_50n);
});
