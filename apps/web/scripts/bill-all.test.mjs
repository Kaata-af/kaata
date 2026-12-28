import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aboutAmount,
  aboutTotal,
  bySource,
  daysAgo,
  historicalEntries,
  mergeTallies,
  priceText,
  readRates,
} from "../src/pages/bill-all.js";

const row = (name, at, date = at) => ({ at, entry: { date, name } });
const book = (rows, boundaries = []) => ({
  all: rows,
  current: boundaries.length ? rows.filter(({ at }) => at > boundaries[0]) : rows,
  boundary: boundaries[0] ?? null,
  boundaries,
});
const names = (items) =>
  items.map((item) => (item.kind === "entry" ? item.row.entry.name : `line ${item.from}`));

test("all tallies stand in one list, the newest first", () => {
  const dollars = book([row("d3", 30), row("d1", 10)]);
  const afghanis = book([row("a3", 30), row("a2", 20)]);
  const before = JSON.stringify([dollars, afghanis]);
  const items = mergeTallies([dollars, afghanis], false);
  // Tallies of one moment keep the order of the strip.
  assert.deepEqual(names(items), ["d3", "a3", "a2", "d1"]);
  assert.deepEqual(
    items.map(({ from }) => from),
    [0, 1, 1, 0],
  );
  assert.equal(JSON.stringify([dollars, afghanis]), before, "the bill itself stays as it was");
  assert.deepEqual(mergeTallies([book([]), book([])], true), []);
});

test("tallies of one day keep their own order", () => {
  const items = mergeTallies([book([row("later", 12, 5), row("earlier", 11, 5)])], false);
  assert.deepEqual(names(items), ["later", "earlier"]);
});

test("settled tallies come back below the line of their own currency", () => {
  const books = [
    book([row("d4", 40), row("d2", 20), row("d1", 10)], [25, 15]),
    book([row("a3", 30), row("a0", 5)]),
  ];
  assert.deepEqual(names(mergeTallies(books, false)), ["d4", "a3", "a0"]);
  const open = mergeTallies(books, true);
  assert.deepEqual(names(open), ["d4", "a3", "line 0", "d2", "line 0", "d1", "a0"]);
  assert.deepEqual(
    open.filter(({ settled }) => settled).map(({ row }) => row.entry.name),
    ["d2", "d1"],
  );
});

test("a line that rules off nothing is left out, and so is a second one", () => {
  const books = [
    book([row("d4", 40), row("d2", 20)], [27, 26, 10]),
    book([row("a3", 26, 26), row("a1", 1)], [2]),
  ];
  assert.deepEqual(names(mergeTallies(books, true)), ["d4", "line 0", "a3", "d2", "line 1", "a1"]);
});

test("a late backdated tally stays in its own settlement period, sorted by date", () => {
  const account = book([row("late", 60, 1), row("recent", 50, 45), row("old", 10, 70)], [30]);
  assert.deepEqual(names(mergeTallies([account], true)), ["recent", "late", "line 0", "old"]);
  assert.deepEqual(names(mergeTallies([account], false)), ["recent", "late"]);
});

test("earlier accounts run oldest first without moving an entry through a clearance", () => {
  const entries = [40, 20, 30, 10].map((date) => ({ date }));
  const sorted = historicalEntries(entries, new Map([[1, 50]]));
  assert.deepEqual(sorted.map((e) => e.date), [20, 40, 10, 30]);
  assert.deepEqual(entries.map((e) => e.date), [40, 20, 30, 10]);
});

const rates = [
  { unit: "USD", count: 1, other: "AFN", price: "64.35", source: "sarai-shahzada", at: 1 },
  { unit: "IRR", count: 10000, other: "AFN", price: "230", source: "sarai-shahzada", at: 1 },
];

test("one amount is estimated with the price as it is written", () => {
  assert.equal(aboutAmount(2500, "USD", "AFN", rates), 160875);
  assert.equal(aboutAmount(550, "USD", "AFN", rates), 35393);
  assert.equal(aboutAmount(6000, "AFN", "USD", rates), 93.24);
  assert.equal(aboutAmount(1950, "USD", "AFN", rates), 125483, "125482.5 goes up");
  assert.equal(aboutAmount(-1950, "USD", "AFN", rates), -125483, "on either side");
  assert.equal(aboutAmount(1250000000, "IRR", "AFN", rates), 28750000);
  assert.equal(aboutAmount(10, "USD", "USD", rates), null, "its own currency needs no estimate");
  assert.equal(aboutAmount(10, "USD", "EUR", rates), null, "no rate, no estimate");
  assert.equal(aboutAmount(0.01, "IRR", "AFN", rates), null, "less than a cent says nothing");
});

test("the sum is made of the parts that are shown", () => {
  const total = aboutTotal(
    [
      { code: "USD", balance: 1950 },
      { code: "AFN", balance: 35620 },
    ],
    "AFN",
    rates,
  );
  assert.deepEqual(total.parts, [125483, 35620]);
  assert.equal(total.sum, 161103);
  assert.deepEqual(total.used, [rates[0]]);
  assert.deepEqual(total.without, []);

  // What the shop owes takes away from what it is owed.
  const mixed = aboutTotal(
    [
      { code: "USD", balance: -10 },
      { code: "AFN", balance: 643.5 },
    ],
    "AFN",
    rates,
  );
  assert.deepEqual(mixed.parts, [-643.5, 643.5]);
  assert.equal(mixed.sum, 0);
});

test("a currency without a rate stays out of the sum and is named", () => {
  const total = aboutTotal(
    [
      { code: "AFN", balance: 100 },
      { code: "AUM", balance: 4250 },
      { code: "USD", balance: 1 },
      { code: "EUR", balance: 0 },
    ],
    "AFN",
    rates,
  );
  assert.deepEqual(total.parts, [100, null, 64.35, null]);
  assert.equal(total.sum, 164.35);
  assert.deepEqual(total.without, ["AUM"]);

  const none = aboutTotal(
    [
      { code: "AFN", balance: 100 },
      { code: "EUR", balance: 0 },
    ],
    "AFN",
    rates,
  );
  assert.deepEqual([none.used, none.without], [[], ["EUR"]], "a choice never ends in silence");
});

test("a rate that can't be used is left out", () => {
  const good = rates[0];
  assert.deepEqual(
    readRates({
      rates: [good, { ...good, price: "0" }, { ...good, price: "x" }, { ...good, count: 0 }],
    }),
    [good],
  );
  assert.throws(() => readRates({}), "an answer of another kind counts as a failure");
});

test("rates of one source and one minute stand together", () => {
  const world = { ...rates[0], other: "EUR", source: "world", at: 9e7 };
  const later = { ...rates[0], other: "PKR", at: 3e5 };
  assert.deepEqual(
    bySource([rates[0], world, { ...rates[1], at: 59999 }, later]).map((group) => [
      group.source,
      group.at,
      group.rates.map(({ unit, other }) => unit + other),
    ]),
    [
      ["sarai-shahzada", 1, ["USDAFN", "IRRAFN"]],
      ["world", 9e7, ["USDEUR"]],
      ["sarai-shahzada", 3e5, ["USDPKR"]],
    ],
  );
});

test("a price is written as people write it", () => {
  assert.equal(priceText("64.35"), "64.35");
  assert.equal(priceText("64.5"), "64.50");
  assert.equal(priceText("230"), "230");
  assert.equal(priceText("1234567.5"), "1,234,567.5");
  assert.equal(priceText("0.0000123"), "0.0000123");
});

test("today ends at midnight, not after a day", () => {
  const now = new Date(2026, 11, 27, 0, 5).getTime();
  assert.equal(daysAgo(new Date(2026, 11, 27, 0, 1).getTime(), now), 0);
  assert.equal(daysAgo(new Date(2026, 11, 26, 23, 59).getTime(), now), 1);
  assert.equal(daysAgo(new Date(2026, 11, 25, 12, 0).getTime(), now), 2);
});
