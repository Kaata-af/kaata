import assert from "node:assert/strict";
import { test } from "node:test";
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
