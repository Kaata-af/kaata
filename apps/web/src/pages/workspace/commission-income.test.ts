import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hawalaCopy,
  makeHawala,
  type HawalaDraft,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import { mergeJournalRows } from "./hawala-journal-model";
import { transactionsCopy } from "./transactions-copy";
import {
  allTransactions,
  hawalaIncomeRows,
  transactionCSV,
  transactionsInView,
  type TransactionFilters,
} from "./transactions-model";

const today = "2026-12-01";
const draft: HawalaDraft = {
  id: crypto.randomUUID(),
  number: "2107",
  direction: "sent",
  origin: "کابل",
  destination: "خوست",
  district: "تڼی",
  address: "Shop 710",
  sender: {
    name: "سیلاب",
    father_name: "رحیم",
    phone: "0700123456",
    relationship_id: crypto.randomUUID(),
    settlement: "cash",
  },
  recipient: {
    name: "قمرالله",
    father_name: "حبیب",
    phone: "0790123456",
    relationship_id: crypto.randomUUID(),
    settlement: "cash",
  },
  currency: "AFN",
  amount: "28030",
  commission: "۲۵٫۷۵",
  calendar: "shamsi",
  occurred_at_ms: new Date(2026, 11, 1, 0, 2).getTime(),
};
function head(revision: number, patch: Partial<HawalaDraft> = {}): HawalaRecord {
  return { ...makeHawala({ ...draft, ...patch }, ["AFN", "USD"]), revision };
}
const cash = head(1);
const ledger = head(2, {
  id: crypto.randomUUID(),
  direction: "received",
  sender: { ...draft.sender, settlement: "ledger" },
  recipient: { ...draft.recipient, settlement: "ledger" },
  commission: "18.31",
  deductCommission: false,
  calendar: "miladi",
  occurred_at_ms: new Date(2026, 10, 30, 23, 57).getTime(),
});
const mixed = head(3, {
  id: crypto.randomUUID(),
  number: "2108",
  sender: ledger.sender,
  commission: "0.39",
});
const usd = head(4, {
  id: crypto.randomUUID(),
  number: "2109",
  commission: "1.01",
  currency: "USD",
});
const manual: Transaction = {
  kind: "income",
  id: crypto.randomUUID(),
  mutation_id: crypto.randomUUID(),
  revision: 5,
  amount_minor: 55,
  currency: "AFN",
  date: today,
  // This label alone must not qualify an ordinary transaction as a linked fee.
  category: transactionsCopy.en.commission,
  note: "Manual entry",
  deleted: false,
};
const removed = {
  ...manual,
  id: crypto.randomUUID(),
  deleted: true,
  amount_minor: 9999,
  note: "Deleted entry",
};

test("cash, ledger and mixed settlements each yield one linked income for the fee alone", () => {
  for (const [source, amount, date] of [
    [cash, 2575, today],
    [ledger, 1831, "2026-11-30"],
    [mixed, 39, today],
    [usd, 101, today],
  ] as const) {
    const projected = hawalaIncomeRows([source], "en");
    assert.equal(projected.length, 1);
    const [income] = projected;
    assert.equal(income.kind, "income");
    assert.equal(income.id, "hawala:" + source.id);
    assert.equal(income.hawalaId, source.id);
    assert.equal(income.revision, source.revision);
    assert.equal(income.date, date);
    assert.equal(income.currency, source.currency);
    assert.equal(income.amount_minor, amount);
    assert.equal(income.deleted, false);
    assert.ok(!("mutation_id" in income));
  }
  for (const commission of [undefined, "", "  ", "۰٫۰۰"]) {
    assert.deepEqual(hawalaIncomeRows([head(2, { commission })], "en"), []);
  }
});

test("merging edits, retries and old pages replaces the fee, while removing it or cancelling removes the income", () => {
  const changed = head(6, {
    number: "2110",
    currency: "USD",
    commission: "2.05",
    deductCommission: false,
    occurred_at_ms: ledger.occurred_at_ms,
  });
  const latest = mergeJournalRows([cash], [cash, changed, changed, cash]);
  const projected = hawalaIncomeRows(latest, "en");
  assert.equal(projected.length, 1);
  assert.equal(projected[0].id, "hawala:" + cash.id);
  assert.equal(projected[0].amount_minor, 205);
  assert.equal(projected[0].date, "2026-11-30");
  assert.equal(projected[0].currency, "USD");
  assert.equal(projected[0].revision, 6);
  assert.match(projected[0].note, /#2110/);
  assert.doesNotMatch(projected[0].note, /#2107/);
  for (const update of [
    head(7, { commission: "", number: "2110" }),
    { ...changed, revision: 7, cancelled: true },
  ]) {
    const merged = mergeJournalRows(latest, [update, changed, update]);
    assert.deepEqual(hawalaIncomeRows(merged, "en"), []);
  }
});

test("commission filters use the hawala link, preserve other income and respect currency and business dates", () => {
  const projected = hawalaIncomeRows([cash, ledger, mixed, usd], "en");
  const expense: Transaction = {
    ...manual,
    id: crypto.randomUUID(),
    kind: "expense",
    amount_minor: 30,
  };
  const sale: Transaction = { ...manual, id: crypto.randomUUID(), kind: "sale", amount_minor: 111 };
  const records = [...projected, manual, expense, sale, removed];
  const view = (filter: Partial<TransactionFilters>, currency = "AFN") =>
    transactionsInView(records, currency, { ...allTransactions, ...filter }, today, "en")!;
  const all = view({});
  assert.equal(all.moneyIn, 4611n);
  assert.equal(all.commission, 4445n);
  assert.equal(all.moneyOut, 30n);
  assert.equal(all.net, 4581n);
  assert.equal(view({ kind: "income" }).net, 4500n);
  assert.equal(view({ kind: "income" }).commission, 4445n);
  assert.equal(view({ kind: "commission" }).net, 4445n);
  assert.equal(view({ period: "today" }).commission, 2614n);
  assert.equal(view({ kind: "commission", period: "today" }).net, 2614n);
  assert.equal(view({ kind: "commission", period: "month" }).net, 2614n);
  assert.equal(
    view({ kind: "commission", period: "custom", from: "2026-11-30", to: "2026-11-30" }).net,
    1831n,
  );
  assert.equal(view({ kind: "commission", query: "#۲۱۰۷" }).net, 4406n);
  assert.equal(view({ kind: "commission", query: "۰٫۳۹" }).net, 39n);
  assert.equal(view({ kind: "commission" }, "USD").net, 101n);
  assert.equal(view({}, "USD").commission, 101n);
  assert.equal(view({ kind: "expense" }).net, -30n);
  assert.equal(view({ kind: "expense" }).commission, 0n);
  assert.equal(view({ kind: "sale" }).net, 111n);
  assert.equal(view({ kind: "purchase" }).rows.length, 0);
});

test("income CSV localizes the fee and reference while keeping party and account details private", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const [income] = hawalaIncomeRows([cash], lang);
    const t = transactionsCopy[lang];
    assert.equal(income.category, t.commission);
    assert.equal(income.note, hawalaCopy[lang].title + " #2107 · " + hawalaCopy[lang].sent);
    assert.equal(
      transactionsInView([income], "AFN", { ...allTransactions, query: t.commission }, today, lang)!
        .commission,
      2575n,
    );
    const csv = transactionCSV([income, manual, removed], lang);
    const lines = csv.split("\r\n");
    assert.equal(lines.length, 3);
    assert.ok(lines[0].includes(t.moneyIn));
    assert.ok(lines[1].includes(t.income));
    assert.ok(lines[1].includes(income.category) && lines[1].includes(income.note));
    assert.match(lines[1], /"25.75","","AFN"/);
    assert.match(lines[2], /"0.55","","AFN","Manual entry"/);
    assert.doesNotMatch(
      csv,
      /Deleted entry|28030|28004|سیلاب|قمرالله|رحیم|حبیب|0700123456|0790123456|Shop 710|کابل|خوست|تڼی/,
    );
    for (const id of [cash.id, cash.sender.relationship_id!, cash.recipient.relationship_id!]) {
      assert.ok(!csv.includes(id));
    }
  }
});
