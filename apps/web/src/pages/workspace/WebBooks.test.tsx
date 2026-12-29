import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider, type Lang } from "../../lib/i18n";
import { cashDayId, editCopy, type Movement, type Product } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import type { Transaction } from "../../lib/web-transactions";
import { prepareWebBillEdit } from "../../lib/web-bill-edit";
import { webCashbookView } from "../../lib/web-cashbook";
import {
  accountEffect,
  isBill,
  linesFixed,
  newBillInput,
  openBillForm,
  readBillForm,
} from "./bill-form";
import {
  deleteGroupQuestion,
  deleteTransactionQuestion,
  removeProductQuestion,
  undoAdjustQuestion,
} from "./book-questions";
import { CashbookEditor, type CashbookAction } from "./CashbookEditor";
import { posSaleChange } from "./inventory-pos-model";
import { StockHistory } from "./StockHistory";
import { tallyWords } from "./tally-words";
import { TransactionLine } from "./TransactionLine";
import { withUnsentTallies } from "../../lib/web-cash-sources";
import { privateSources } from "./use-book-tally";
import { deletedText } from "./use-transaction-removal";

const noop = () => {};
const session = {
  account_id: crypto.randomUUID(),
  install_id: crypto.randomUUID(),
  default_vault_id: null,
  session_jwt: "test",
  user: { has_password: false },
};
const ledger = { vault_id: crypto.randomUUID(), people: [], entries: [] } as unknown as WebLedger;
const words = (lang: Lang) => tallyWords(lang, { incoming: "I received", outgoing: "I gave" });
const day = "2026-12-01";
const stock = { product_id: crypto.randomUUID(), unit_minor: 1234, qty_milli: 1250 };
const bill = {
  status: "saved",
  id: crypto.randomUUID(),
  revision: 8,
  mutation_id: crypto.randomUUID(),
  deleted: false,
  currency: "AFN",
  date: day,
  kind: "sale",
  note: "note",
  category: "Food",
  amount_minor: 1443,
  payment_method: "bank",
  stock: [{ ...stock, unit_cost_minor: 405 }],
  bill: {
    items: [{ name: "Tea", ...stock }],
    customer: "Ali",
    customer_id: crypto.randomUUID(),
    number: "21",
    entry_id: crypto.randomUUID(),
    relationship_id: crypto.randomUUID(),
    paid_minor: 243,
    discount_minor: 100,
  },
} satisfies Transaction & { status: "saved" };

test("bill form keeps exact thousandths, cents and payment, clears a linked balance once", () => {
  assert.ok(isBill(bill));
  assert.equal(linesFixed(bill), false);
  assert.equal(linesFixed({ ...bill, stock: [] }), true);
  const form = openBillForm(bill);
  const read = readBillForm(form);
  assert.equal(read.total, 1443);
  assert.equal(read.due, 1200);
  assert.equal(accountEffect(bill, read), null);
  form.draft.paid = null;
  const paid = readBillForm(form);
  assert.equal(accountEffect(bill, paid), "willClear");
  assert.ok(paid.input);
  const result = prepareWebBillEdit(bill, paid.input);
  assert.ok(result.ok);
  assert.equal(result.edit.change.payment_method, "bank");
  assert.equal(result.edit.change.bill?.number, "21");
  assert.equal(result.edit.balanceCorrection?.type, "entry_deleted");
  form.draft.paid = "14.44";
  assert.equal(readBillForm(form).problem, "invalidPaid");
  form.draft.paid = "0";
  form.draft.date = "2026-02-29";
  assert.equal(readBillForm(form).problem, "date");
});

test("a saved bill shows, changes and clears what a typed item cost", () => {
  const items = [
    { name: "Tomato paste", qty_milli: 300_000, unit_minor: 1_100, unit_cost_minor: 1_000 },
    { name: "Biscuits", qty_milli: 100_000, unit_minor: 2_200 },
  ];
  const row = {
    ...bill,
    amount_minor: 550_000,
    stock: [],
    bill: { ...bill.bill, items, discount_minor: 0, paid_minor: 0 },
  } satisfies Transaction & { status: "saved" };
  assert.equal(linesFixed(row), false);
  const costs = (...typed: (string | undefined)[]) => {
    const form = openBillForm(row);
    assert.deepEqual(form.draft.items.map((line) => line.cost), ["10", undefined]);
    form.draft.items = form.draft.items.map((line, index) => ({ ...line, cost: typed[index] }));
    return readBillForm(form);
  };
  const saved = (...typed: (string | undefined)[]) => {
    const { input } = costs(...typed);
    assert.ok(input);
    const result = prepareWebBillEdit(row, input);
    assert.ok(result.ok);
    // The customer's account is not touched by it.
    assert.equal(result.edit.balanceCorrection, undefined);
    return result.edit.change.bill?.items.map((line) => line.unit_cost_minor);
  };
  assert.deepEqual(saved("10", undefined), [1_000, undefined]);
  assert.deepEqual(saved("9.50", "20"), [950, 2_000]);
  // Left out, the server would keep the old one.
  assert.deepEqual(saved(undefined, undefined), [0, undefined]);
  assert.equal(costs("10", "20.555").problem, "cost");
});

test("record again uses fresh sale, number and tally IDs and retains cost and discount", () => {
  const form = openBillForm(bill);
  assert.ok("error" in newBillInput(bill, form));
  const prepared = newBillInput(bill, form, {
    user_id: bill.bill.customer_id,
    relationship_id: bill.bill.relationship_id,
    name: "Ali",
  });
  assert.ok("input" in prepared);
  const change = posSaleChange(prepared.input, [bill]);
  assert.notEqual(change.id, bill.id);
  assert.equal(change.bill?.number, "22");
  assert.equal(change.base_revision, 0);
  assert.notEqual(change.bill?.entry_id, bill.bill.entry_id);
  assert.equal(change.bill?.paid_minor, 243);
  assert.equal(change.bill?.discount_minor, 100);
  assert.equal(change.stock?.[0].unit_cost_minor, 405);
  assert.equal(change.date, day);
  assert.equal(change.payment_method, "bank");
});

for (const lang of ["en", "fa", "ps"] as const) {
  test(lang + " questions name the record, money, effect and undo rule", () => {
    const w = words(lang);
    const asked = deleteTransactionQuestion(bill, w);
    assert.ok(asked.title.includes("21"));
    assert.ok(asked.lines[0].includes("Ali"));
    assert.ok(asked.lines.join(" ").includes("14.43"));
    assert.ok(asked.lines.join(" ").includes("12 AFN"));
    assert.ok(asked.lines.join(" ").includes(w.edit("stockBack")));
    assert.ok(asked.lines.at(-1)?.endsWith(w.edit("cantUndo")));
    assert.equal(asked.keep, w.edit("keep"));
    assert.equal(asked.red, true);
    const expense = deleteTransactionQuestion(
      {
        ...bill,
        kind: "expense",
        payment_method: "cash",
        stock: [],
        bill: undefined,
      },
      w,
    );
    assert.ok(expense.lines.join(" ").includes("14.43"));
    const group = w.question(deleteGroupQuestion("Tea", 2));
    assert.ok(group.title.includes("Tea") && group.lines.join("").includes("2"));
    assert.equal(w.question(deleteGroupQuestion("Tea", 0)).lines.length, 1);
    assert.ok(w.question(deleteGroupQuestion("Tea", 1)).lines[0].includes(w.edit("groupBodyOne")));
    assert.equal(w.question(removeProductQuestion({ name: "Tea" })).red, false);
    const undo = w.question(undoAdjustQuestion("+2 kg", "5 kg", day, "restock"));
    assert.ok(undo.lines.join("").includes("5 kg"));
    assert.equal(undo.red, false);
    assert.doesNotMatch(
      [deletedText(bill, false, w), ...asked.lines, ...group.lines, ...undo.lines].join(" "),
      /\{\w+\}/,
    );
    assert.notEqual(deletedText(bill, false, w), deletedText(bill, true, w));
  });

  test(lang + " open bills show a summary then Edit and Delete, view-only has neither", () => {
    const draw = (write: boolean, open: boolean) =>
      renderToStaticMarkup(
        <I18nProvider initial={lang}>
          <TransactionLine
            row={bill}
            words={words(lang)}
            open={open}
            unsent={false}
            may={{ create: write, amend: write, delete: write }}
            disabled={false}
            onToggle={noop}
            onEdit={noop}
            onDelete={noop}
          />
        </I18nProvider>,
      );
    const open = draw(true, true);
    assert.match(open, /aria-expanded="true"/);
    const bar = open.indexOf("record-actions");
    assert.ok(bar > open.indexOf("sale-summary") && open.includes("Tea"));
    const first = open.indexOf(editCopy[lang].edit, bar);
    assert.ok(first > bar && open.indexOf(editCopy[lang].delete, first) > first);
    assert.doesNotMatch(draw(false, true), /record-actions|tally-short/);
    const closed = draw(true, false);
    assert.match(closed, /aria-expanded="false"/);
    assert.match(closed, /tally-short/);
    assert.doesNotMatch(closed, /sale-summary|tally-panel/);
  });
}

test("cash deletion names both sides, count zero can be deleted, no count has no delete", () => {
  const snapshot = { sources: [], sourcesIncomplete: false, supportsExchanges: true };
  const enabled = ["AFN", "USD"];
  const { day: basis } = webCashbookView({
    date: day,
    currency: "AFN",
    enabled,
    caps: { create: true, amend: true, delete: true },
    snapshot,
    records: [],
    transactions: [],
    hawalas: [],
  });
  const draw = (action: CashbookAction) =>
    renderToStaticMarkup(
      <I18nProvider initial="en">
        <CashbookEditor
          action={action}
          day={basis}
          currency="AFN"
          enabled={enabled}
          session={session}
          ledger={ledger}
          onClose={noop}
          onSaved={noop}
          onConflict={noop}
          onDenied={noop}
        />
      </I18nProvider>,
    );
  const key = { id: crypto.randomUUID(), mutation_id: crypto.randomUUID(), revision: 1 };
  const exchange: CashbookAction = {
    kind: "exchange",
    canVoid: true,
    void: true,
    previous: {
      ...key,
      kind: "exchange",
      date: day,
      note: "",
      from_currency: "USD",
      to_currency: "AFN",
      from_minor: 123,
      to_minor: 6500,
      voided: false,
    },
  };
  const question = draw(exchange);
  assert.match(question, /1.23 USD/);
  assert.match(question, /65 AFN/);
  assert.match(question, /Keep it/);
  assert.equal(question.match(/<dialog/g)?.length, 1);
  assert.doesNotMatch(question, /<input/);
  const denied = draw({ ...exchange, canVoid: false });
  assert.match(denied, /<button[^>]*disabled=""[^>]*>[^<]*Delete/);
  const count = (value: number | null) =>
    draw({
      kind: "count",
      field: "counted",
      previous: {
        ...key,
        kind: "day",
        id: cashDayId("AFN", day),
        opening_minor: 300,
        counted_minor: value,
      },
    });
  assert.match(count(0), /footer-remove/);
  assert.doesNotMatch(count(null), /footer-remove/);
});

test("a private source uses exact IDs across removed customers and excludes deleted tallies", () => {
  const person = { name: "Ali", relationship_id: "right", archived_at: 1 };
  const map = privateSources({
    people: [{ ...person, relationship_id: "other" }, person],
    entries: [
      { id: "one", relationship_id: "right" },
      { id: "two", relationship_id: "other", is_deleted: true },
    ],
    shared_private_entries: [{ id: "three", relationship_id: "other" }],
  } as unknown as WebLedger);
  assert.equal(map.get("one"), person);
  assert.equal(map.get("three")?.relationship_id, "other");
  assert.equal(map.has("two"), false);
});

test("cash history identifies a removed person even when another person has the same name", () => {
  const removed = { name: "Ali", relationship_id: "right", user_id: "u", archived_at: 1 };
  const sources = withUnsentTallies(
    (["private", "shared"] as const).map((source) => ({
      source,
      id: source,
      name: "",
      relationship_id: "right",
      direction: "in",
      currency: "AFN",
      amount_minor: 100,
      occurred_at_ms: 1,
      method: "cash",
      pending: 0,
    })),
    {
      people: [{ ...removed, user_id: "other", relationship_id: "other", archived_at: null }, removed],
      entries: [],
    } as unknown as WebLedger,
    [],
  );
  assert.equal(sources.length, 2);
  for (const source of sources) {
    assert.equal(source.name, "Ali");
    assert.equal(source.person_id, "u");
    assert.equal(source.archived_at, 1);
  }
});

test("an undone correction says what it undid, not the reason alone", () => {
  const change = (id: string, delta_milli: number, more: Partial<Movement>): Movement => ({
    kind: "adjustment",
    id,
    date: day,
    product_id: "p",
    delta_milli,
    status: "saved",
    note: "Broken",
    ...more,
  });
  const html = renderToStaticMarkup(
    <I18nProvider initial="en">
      <StockHistory
        ledger={ledger}
        session={session}
        product={{ unit: "kg" } as Product}
        links={{}}
        movements={[
          change("undo", 1000, { undoesAdjustmentId: "broken" }),
          change("broken", -1000, { undoneByAdjustmentId: "undo" }),
        ]}
        canWrite
        onAsk={noop}
        undone={new Set()}
      />
    </I18nProvider>,
  );
  assert.match(html.replace(/[\u2066-\u2069]/g, ""), /<strong>Undo of “Broken”<\/strong>/);
  assert.equal(html.match(/<p dir="auto">Broken<\/p>/g)?.length, 1, "only where it broke");
});

test("every stock movement has a named opener without calculating an open panel", () => {
  const kinds: Movement["kind"][] = [
    "private",
    "shared",
    "sale",
    "purchase",
    "opening",
    "adjustment",
  ];
  const html = renderToStaticMarkup(
    <I18nProvider initial="en">
      <StockHistory
        ledger={ledger}
        session={session}
        product={{ unit: "kg" } as Product}
        links={{}}
        movements={kinds.map((kind) => ({
          kind,
          id: kind,
          date: day,
          product_id: "p",
          delta_milli: 1200,
          status: "saved",
          note: "",
        }))}
        canWrite
        onAsk={noop}
        undone={new Set()}
      />
    </I18nProvider>,
  );
  assert.equal(html.match(/aria-expanded="false"/g)?.length, kinds.length);
  assert.doesNotMatch(html, /tally-panel/);
});
