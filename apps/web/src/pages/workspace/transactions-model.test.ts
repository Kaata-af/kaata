import assert from "node:assert/strict";
import { test } from "node:test";
import { profitOf } from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import {
  allTransactions,
  transactionCSV,
  transactionsInView,
  type TransactionFilters,
} from "./transactions-model";

const today = "2026-12-16";
const sale: Transaction = {
  id: crypto.randomUUID(),
  revision: 1,
  mutation_id: crypto.randomUUID(),
  kind: "sale",
  date: today,
  currency: "AFN",
  amount_minor: 101,
  category: "Tea",
  note: "Shop",
  deleted: false,
};
const records: Transaction[] = [
  sale,
  { ...sale, revision: 2, kind: "purchase", amount_minor: 100, date: "2026-11-30" },
  {
    ...sale,
    revision: 3,
    kind: "expense",
    amount_minor: 31,
    date: "2026-12-01",
    category: "Transport",
  },
  { ...sale, revision: 4, kind: "income", amount_minor: 29 },
  { ...sale, revision: 5, currency: "USD", amount_minor: 130000 },
  { ...sale, revision: 6, amount_minor: 19000, deleted: true },
].map((row) => ({ ...row, id: crypto.randomUUID() }) as Transaction);
const view = (changes: Partial<TransactionFilters> = {}, currency = "AFN") =>
  transactionsInView(records, currency, { ...allTransactions, ...changes }, today, "en")!;

test("incoming, outgoing, and negative net are exact for the selected currency", () => {
  const { moneyIn, moneyOut, net, rows } = view();
  assert.equal(moneyIn, 130n);
  assert.equal(moneyOut, 131n);
  assert.equal(net, -1n);
  assert.deepEqual(
    rows.map((row) => row.revision),
    [4, 1, 3, 2],
  );
  assert.equal(view({}, "USD").net, 130000n);
  assert.equal(view({}, "EUR").rows.length, 0);
  const many = Array(10000).fill({ ...sale, amount_minor: 999_999_999_999 });
  assert.equal(
    transactionsInView(many, "AFN", allTransactions, today, "ps")!.moneyIn,
    9_999_999_999_990_000n,
  );
});

test("a sale that was not sent yet is the latest one of its day", () => {
  const unsent = [101, 102].map((amount_minor) => ({ ...sale, revision: 0, amount_minor }));
  const { rows } = transactionsInView(
    [...records, ...unsent],
    "AFN",
    allTransactions,
    today,
    "en",
  )!;
  assert.deepEqual(rows.map((row) => [row.revision, row.amount_minor]).slice(0, 4), [
    [0, 102],
    [0, 101],
    [4, 29],
    [1, 101],
  ]);
});

test("periods use the original business day, inclusive custom dates, and refuse reversed ranges", () => {
  assert.equal(view({ period: "month" }).net, 99n);
  assert.equal(view({ period: "today" }).net, 130n);
  assert.equal(view({ period: "custom", from: "2026-11-30", to: "2026-12-01" }).net, -131n);
  assert.equal(view({ period: "custom", from: "2026-12-02", to: "2026-12-01" }), null);
});

test("search and kind filters apply to totals, including local digits and labels", () => {
  assert.equal(view({ query: "transport" }).net, -31n);
  assert.equal(view({ query: "۰٫۲۹" }).net, 29n);
  assert.equal(view({ query: "1,300" }, "USD").net, 130000n);
  assert.equal(view({ query: "shop", kind: "sale" }).net, 101n);
  assert.equal(
    transactionsInView(records, "AFN", { ...allTransactions, query: "فروش" }, today, "fa")!.net,
    101n,
  );
});

const tea = crypto.randomUUID();
const cable = crypto.randomUUID();
const row = (values: Partial<Transaction>) =>
  ({ ...sale, id: crypto.randomUUID(), ...values }) as Transaction;
const line = (product_id: string, qty_milli: number, unit_cost_minor?: number) => ({
  product_id,
  qty_milli,
  unit_minor: 500_00,
  ...(unit_cost_minor !== undefined && { unit_cost_minor }),
});

test("profit takes the cost of sold goods off a sale instead of adding its whole price", () => {
  const sold = row({ amount_minor: 1_500_00, stock: [line(tea, 3_000, 320_00)] });
  assert.equal(profitOf([sold]).profit, 540_00n);
  assert.equal(profitOf([sold]).cost, 960_00n);
  // A discount lowers the profit, never the cost. A loss is a loss.
  assert.equal(profitOf([{ ...sold, amount_minor: 900_00 }]).profit, -60_00n);
  // 0.333 of a unit rounds half up on each line, as the stock and bills do.
  const weighed = row({ amount_minor: 200, stock: [line(tea, 333, 100), line(cable, 5, 100)] });
  assert.equal(profitOf([weighed]).cost, 34n);
});

test("goods bought for stock wait for their sale, while other purchases count at once", () => {
  const stocked = row({ kind: "purchase", amount_minor: 9_600_00, stock: [line(tea, 30_000)] });
  const bags = row({ kind: "purchase", amount_minor: 40_00 });
  const sold = row({ amount_minor: 1_500_00, stock: [line(tea, 3_000, 320_00)] });
  const { profit, stocked: waiting, purchases } = profitOf([stocked, bags, sold]);
  assert.equal(waiting, 9_600_00n);
  assert.equal(purchases, 40_00n);
  assert.equal(profit, 500_00n);
  assert.equal(profitOf([stocked]).profit, 0n);
});

test("an older sale borrows today's cost price, and an unknown cost keeps the sale out", () => {
  const old = row({ amount_minor: 1_500_00, stock: [line(tea, 3_000)] });
  const catalog = new Map([[tea, { currency: "AFN", cost_minor: 300_00 }]]);
  const estimate = profitOf([old], catalog);
  assert.equal(estimate.profit, 600_00n);
  assert.equal(estimate.estimated, true);
  assert.equal(estimate.unknownSales, 0);
  const both = row({ amount_minor: 2_000_00, stock: [line(tea, 1_000, 1), line(cable, 1_000)] });
  for (const [costs, missing] of [
    [undefined, "cost"],
    [new Map(), "cost"],
    [new Map([[cable, { currency: "AFN", cost_minor: 0 }]]), "cost"],
    // A cost in another currency is no cost here until someone gives a rate.
    [new Map([[cable, { currency: "USD", cost_minor: 5_00 }]]), "rate"],
  ] as const) {
    const { profit, unknown, unknownSales, sales, estimated, needsCost, needsRate } = profitOf(
      [both, row({ kind: "income", amount_minor: 70_00 })],
      costs,
    );
    assert.deepEqual([needsCost, needsRate], [missing === "cost", missing === "rate"]);
    assert.equal(profit, 70_00n);
    assert.equal(unknown, 2_000_00n);
    assert.equal(unknownSales, 1);
    assert.equal(sales, 2_000_00n);
    assert.equal(estimated, false);
  }
});

test("a bill with typed lines still takes off the cost of its products", () => {
  const bill = {
    customer: "",
    items: [
      { name: "Repair", qty_milli: 1_000, unit_minor: 300_00 },
      { name: "Cable", qty_milli: 1_000, unit_minor: 500_00, product_id: cable },
    ],
    discount_minor: 0,
    paid_minor: 800_00,
  };
  const mixed = row({ amount_minor: 800_00, bill, stock: [line(cable, 1_000, 350_00)] });
  assert.equal(profitOf([mixed]).profit, 450_00n);
  const costed = { ...mixed, bill: { ...bill, items: [
    { ...bill.items[0], unit_cost_minor: 235_67 }, bill.items[1],
  ] } };
  assert.equal(profitOf([costed]).profit, 214_33n);
  assert.doesNotMatch(transactionCSV([costed], "en"), /unit_cost_minor|23567|235\.67/);
});

test("without stock the profit is what came in minus what went out", () => {
  const { rows, net } = view();
  const profit = profitOf(rows);
  assert.equal(profit.profit, net);
  assert.deepEqual(
    [profit.sales, profit.income, profit.purchases, profit.expenses, profit.cost],
    [101n, 29n, 100n, 31n, 0n],
  );
});

test("a sale is found by its customer or its bill number", () => {
  const bill = { number: "17", customer: "Zahra", items: [], discount_minor: 0, paid_minor: 101 };
  const found = (query: string) =>
    transactionsInView(
      [
        { ...sale, bill },
        { ...sale, revision: 2 },
      ],
      "AFN",
      { ...allTransactions, query },
      today,
      "en",
    )!.rows.length;
  assert.equal(found("zahra"), 1);
  assert.equal(found("#17"), 1);
  assert.equal(found("#18"), 0);
});

test("CSV uses separate in and out columns and keeps notes and categories inert", () => {
  const csv = transactionCSV(
    [{ ...sale, note: "=1+2", category: '@Tea "3"' }, records[1], records[5]],
    "en",
  );
  assert.equal(csv.split("\r\n").length, 3);
  assert.ok(csv.includes(`"1.01","","AFN","'=1+2"`));
  assert.ok(csv.includes(`"'@Tea ""3"""`));
  assert.ok(csv.includes('"","1","AFN"'));
});
