// Recording a bill again and deleting the old one: what the question says, when the
// old bill may go, and what happens when a new bill is refused. The bill store
// behind it has its own test (bill-posting-selftest.ts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { listBills, type BillRow } from "../bill-book";
import type { BillReplacementNote } from "../bill-replacement";
import { transactionInput } from "../transaction-model";
import { billAgainFixture } from "./bill-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, deferred, settleUI } from "./ui-fixture";

let locale: "en" | "fa" | "ps" = "en";
let account: string | null = "owner";
let gold = true;
const vault = "vault";
const parts = (meta?: Map<string, string>) =>
  billAgainFixture({ vault, meta, locale: () => locale, account: () => account, gold: () => gold });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bill: BillRow = {
  id: id(1),
  mutation_id: id(2),
  revision: 3,
  status: "saved",
  deleted: false,
  kind: "sale",
  amount_minor: 200000,
  currency: "AFN",
  date: "2026-02-10",
  category: "",
  note: "by hand",
  payment_method: "cash",
  stock: [{ product_id: id(9), qty_milli: 2000, unit_minor: 100000, unit_cost_minor: 700 }],
  bill: {
    number: "24",
    customer: "Ahmad",
    customer_id: id(3),
    relationship_id: id(4),
    entry_id: id(5),
    items: [{ name: "Rice", product_id: id(9), qty_milli: 2000, unit_minor: 100000 }],
    discount_minor: 0,
    paid_minor: 50000,
  },
};
const second: BillRow = {
  ...bill,
  id: id(6),
  mutation_id: id(7),
  bill: { ...bill.bill, number: "25", customer: "Karim", customer_id: id(8) },
};
const note = (more: Partial<BillReplacementNote> = {}): BillReplacementNote => ({
  originalId: bill.id,
  replacementId: second.id,
  originalNumber: "24",
  replacementNumber: "25",
  createdAt: 1,
  replacementStatus: "saved",
  removal: { ok: true, value: bill },
  ...more,
});
const refusal = (reason: "changed" | "replacement_conflict", other?: string) =>
  note({
    replacementStatus: "conflict",
    refusal: reason,
    ...(other && { competingReplacementId: other }),
    removal: { ok: false, reason },
  });

function questions() {
  const { again } = parts();
  const words = editWords(locale);
  const ask = (...args: Parameters<typeof again.deleteBillQuestion>) => {
    const question = again.deleteBillQuestion(...args);
    assert.ok(question.red && !question.undo, "A bill does not come back");
    return plain(words.questionText(question).description);
  };
  const say = (key: Parameters<typeof words.editText>[0]) => plain(words.editText(key));
  const debt = plain(
    words.recordText({
      key: "billDebt",
      values: { amount: { money: { minor: 150000, currency: "AFN" } }, name: { text: "Ahmad" } },
    }),
  );
  const full = ask(bill, bill, { sent: true });
  let from = -1;
  for (const line of [say("billSale"), debt, say("stockBack"), say("billSent"), say("cantUndo")]) {
    const at = full.indexOf(line);
    assert.ok(at > from, `${locale}: ${line}`);
    from = at;
  }
  assert.ok(plain(full).startsWith("Ahmad"), "First of all, whose bill it is");
  // Only what is true for this bill is said.
  const paid = { ...bill, stock: undefined, bill: { ...bill.bill, paid_minor: 200000 } };
  for (const line of [debt, say("stockBack"), say("billSent"), say("againLeft")])
    assert.ok(!ask(paid, paid).includes(line));
  const never = ask(bill, undefined);
  for (const line of [say("billSale"), debt, say("stockBack")])
    assert.ok(!never.includes(line), "A bill that never counted takes nothing back");
  assert.ok(never.includes(say("cantUndo")));
  assert.ok(ask(bill, bill, { replaced: true }).includes(say("againLeft")));
  // A change that waits for an answer: the old amount is what counts.
  const waiting = { ...bill, amount_minor: 900000 };
  assert.ok(ask(waiting, bill).includes(debt));
}

function notes() {
  const { again } = parts();
  const rows = [bill, second];
  assert.deepEqual(again.openReplacements([note()], rows), [note()]);
  assert.deepEqual(again.openReplacements([note()], [second]), [], "The old one is gone");
  assert.deepEqual(again.openReplacements([note()], [bill, { ...second, deleted: true }]), []);
  assert.equal(again.replacementOf([note()], bill.id)?.replacementNumber, "25");
  assert.equal(again.replacementOf([note()], second.id), undefined);

  // Somebody else recorded it again first: their bill is the new one.
  const lost = { ...refusal("replacement_conflict", second.id), replacementId: id(50) };
  const [open] = again.openReplacements([{ ...lost, replacementNumber: "30" }], rows);
  for (const pair of [[lost, note()], [note(), lost]])
    assert.deepEqual(again.openReplacements(pair, rows), [open]);
  assert.deepEqual([open.replacementId, open.replacementNumber], [second.id, "25"]);
  assert.deepEqual(again.refusedReplacements([lost], [open]), [], "It is told on the old bill");
  assert.deepEqual(again.refusedReplacements([lost], []), [lost]);
  assert.deepEqual(again.refusedReplacements([note()], []), []);

  // Deleted here, but the server still has to say yes: the old one still counts.
  const leaving: BillRow = {
    ...bill,
    deleted: true,
    status: "pending",
    server: bill,
    posting: {
      type: "entry_deleted",
      entry: id(5),
      relationship: id(4),
      hlc: { pms: 1, l: 0, did: id(11) },
      recorded: 1,
      deferred: true,
    },
  };
  assert.equal(again.openReplacements([note()], [leaving, second]).length, 1);
  assert.equal(again.openReplacements([note()], [{ ...bill, deleted: true }, second]).length, 0);
  assert.deepEqual(
    listBills([leaving, { ...second, deleted: true }], "").map((row) => row.id),
    [bill.id],
    "It stays in the bill book until then",
  );

  // The new one was not accepted: each of the two knows the other.
  const blocked: BillRow = { ...second, status: "blocked", revision: 0 };
  const tied = [note({ replacementStatus: "blocked" })];
  assert.equal(again.neverAccepted(tied, [bill, blocked], bill.id)?.id, second.id);
  assert.equal(again.neverAccepted(tied, rows, bill.id), undefined);
  const changed: BillRow = { ...second, status: "conflict", server: second };
  assert.equal(again.neverAccepted(tied, [bill, changed], bill.id), undefined, "This one counts");
  assert.equal(again.neverAccepted([lost], [bill, { ...blocked, id: id(50) }], bill.id), undefined);
  assert.equal(again.originalOf(tied, [bill, blocked], second.id)?.id, bill.id);
  assert.equal(again.originalOf(tied, [{ ...bill, deleted: true }, blocked], second.id), undefined);
  assert.equal(again.originalOf([], [bill, blocked], second.id), undefined);

  assert.equal(again.recordedAgain([note()], bill.id), true);
  assert.equal(again.recordedAgain([note()], second.id), false);
  assert.equal(again.recordedAgain([note({ replacementStatus: "missing" })], bill.id), false);
  assert.equal(again.recordedAgain([refusal("changed")], bill.id), false);
  assert.equal(again.recordedAgain([lost], bill.id), true);

  // The old bill goes only while a new one is safe.
  const no = (reason: "changed" | "replacement_not_saved" | "balance_locked") =>
    ({ ok: false, reason }) as const;
  const unsent: BillRow = { ...second, revision: 0, status: "pending" };
  assert.equal(again.canGoNow(note(), rows), true);
  const pending = note({
    replacementStatus: "pending",
    removal: no("replacement_not_saved"),
  });
  assert.equal(again.canGoNow(pending, [bill, unsent]), false);
  assert.equal(again.canGoNow(note({ removal: no("balance_locked") }), rows), false);
  assert.equal(again.canGoNow(note({ removal: no("changed") }), rows), true, "Edited since then");
  assert.equal(again.canGoNow(open, rows), true);
  const refusedNew = note({ replacementStatus: "conflict", removal: no("replacement_not_saved") });
  for (const row of [
    unsent,
    { ...second, status: "conflict" as const },
    { ...second, status: "blocked" as const },
    { ...second, deleted: true },
  ])
    assert.equal(again.canGoNow(refusedNew, [bill, row]), false, `${row.status} is not safe`);
  assert.equal(again.canGoNow(refusedNew, [bill]), false);
  assert.equal(again.canGoNow(refusedNew, rows), true);

  // Every reason has a sentence, in every language.
  for (const reason of [
    "missing",
    "pending",
    "stock_forbidden",
    "balance_locked",
    "customer_missing",
    "shared_customer",
    "same_customer",
    "duplicate_number",
    "currency_disabled",
    "replacement_exists",
    "replacement_conflict",
    "replacement_source_alive",
    "replacement_not_saved",
    "changed",
    "unavailable",
  ] as const)
    assert.ok(again.billReasonText(reason, "24").length > 5, reason);
  assert.ok(plain(again.billReasonText("replacement_source_alive", "24")).includes("24"));
}

async function saving() {
  const { again, store } = parts();
  const { stock: _stock, ...rest } = bill;
  const input = transactionInput({
    ...rest,
    stock: undefined,
    bill: {
      customer: "Karim",
      customer_id: id(8),
      items: [{ name: "Rice", qty_milli: 2000, unit_minor: 100000 }],
      discount_minor: 0,
      paid_minor: 50000,
    },
  });
  const copy = { original: { id: bill.id, revision: 3, mutationId: bill.mutation_id } };
  const save = () => again.replaceBill(vault, bill, input);
  store.copy = { ok: true, value: copy };
  store.saved = { ok: true, value: { replacementId: second.id } };
  assert.deepEqual(await save(), { ok: true, id: second.id });
  assert.deepEqual(store.calls.splice(0), [
    ["copy", bill.id, { kind: "customer", customerId: id(8) }],
    ["save", copy, input],
  ]);
  // Without a customer it is a paid sale.
  const walkIn = { ...input.bill!, customer_id: undefined };
  await again.replaceBill(vault, bill, { ...input, bill: walkIn });
  assert.deepEqual(store.calls.splice(0)[0], ["copy", bill.id, { kind: "cash" }]);

  // Changed somewhere else while the form was open: nothing is saved.
  store.copy = { ok: true, value: { original: { ...copy.original, mutationId: id(99) } } };
  assert.deepEqual(await save(), { ok: false, reason: "changed" });
  assert.equal(store.calls.splice(0).length, 1);

  // The first answer was lost: the bill that was saved then is the answer.
  store.copy = { ok: false, reason: "replacement_exists", replacementId: second.id };
  store.notes = [note()];
  assert.deepEqual(await save(), { ok: true, id: second.id });
  assert.deepEqual(
    store.calls.splice(0).map(([call]) => call),
    ["copy"],
    "Never a second bill",
  );

  // The new bill was deleted or not taken: it can be recorded once more.
  for (const gone of [note({ replacementStatus: "missing" }), refusal("changed")]) {
    store.notes = [gone];
    store.copy = { ok: true, value: copy };
    assert.deepEqual(await save(), { ok: true, id: second.id });
    assert.deepEqual(store.calls.splice(0)[0], ["dismiss", bill.id, second.id]);
  }
  // Somebody else has recorded it again: the reminder is never thrown away.
  store.notes = [refusal("replacement_conflict", id(70))];
  store.copy = { ok: false, reason: "replacement_conflict", replacementId: id(70) };
  assert.deepEqual(await save(), { ok: false, reason: "replacement_conflict" });
  assert.deepEqual(
    store.calls.splice(0).map(([call]) => call),
    ["copy"],
  );

  store.removal = { ok: false, reason: "balance_locked" };
  assert.deepEqual(await again.cannotReplace(vault, bill.id), { reason: "balance_locked" });
  store.removal = { ok: true };
  store.notes = [];
  store.copy = { ok: true, value: copy };
  assert.equal(await again.cannotReplace(vault, bill.id), null);
  // Recorded again on another phone before: said before anybody fills in a form.
  for (const reason of ["replacement_conflict", "replacement_exists"] as const) {
    store.copy = { ok: false, reason };
    assert.deepEqual(await again.cannotReplace(vault, bill.id), { reason });
    store.notes = [refusal("changed")];
    assert.equal(await again.cannotReplace(vault, bill.id), null, "That one makes room");
    store.notes = [];
  }
  const blocker = { reason: "replacement_source_alive", sourceId: id(80) };
  store.copy = { ok: false, ...blocker };
  assert.deepEqual(await again.cannotReplace(vault, bill.id), blocker);
  assert.deepEqual(await save(), store.copy);
  // What only the cash sale would trip over is no reason: the form has a customer.
  store.copy = { ok: false, reason: "unavailable" };
  assert.equal(await again.cannotReplace(vault, bill.id), null);
  assert.ok(!store.calls.some(([call]) => call === "save" || call === "dismiss"), "Only read");

  // Without internet nobody waits for the answer of the server.
  store.sync = () => new Promise(() => {});
  await again.sendNewBill(vault, 5);
  store.sync = async () => {
    throw new Error("offline");
  };
  await again.sendNewBill(vault, 60_000);
}

async function kept() {
  const meta = new Map<string, string>();
  const { again, drafts } = parts(meta);
  const from = again.billAgain(bill, [bill, second], true);
  assert.equal(from.draft.number, "26");
  assert.equal(from.photos, true);
  assert.equal(from.of, bill.mutation_id);
  assert.equal(again.billChangedSince(from, bill), false);
  assert.equal(again.billChangedSince(from, { ...bill, mutation_id: id(90) }), true);
  assert.equal(from.draft.customerId, bill.bill.customer_id);
  assert.deepEqual(from.draft.items[0].catalogCost, { currency: "AFN", minor: 700 });
  assert.ok(again.canRecordAgain(bill));
  assert.ok(!again.canRecordAgain({ ...bill, currency: "XAU" }));

  // From the message to the form: only for the same account, only the last one.
  const first = again.holdBill(vault, from);
  assert.equal(again.heldBill(vault, first), from);
  assert.equal(again.heldBill("other", first), null);
  account = "somebody else";
  assert.equal(again.heldBill(vault, first), null);
  account = "owner";
  const next = again.holdBill(vault, from);
  assert.equal(again.heldBill(vault, first), null);
  assert.equal(again.heldBill(vault, next), from);
  assert.equal(again.heldBill(vault, undefined), null);

  // A form that was begun survives a new start of the app.
  again.keepBillDraft(vault, bill.id, from);
  await drafts.draftsWritten();
  const restarted = parts(meta).again;
  assert.deepEqual(restarted.readBillDraft(vault, bill.id), JSON.parse(JSON.stringify(from)));
  assert.equal(restarted.readBillDraft(vault, second.id), null);
  again.keepBillDraft(vault, second.id, { draft: { ...from.draft, items: [] }, photos: false });
  assert.equal(again.readBillDraft(vault, second.id), null, "Half a form is no form");
  again.dropBillDraft(vault, bill.id);
  assert.equal(again.readBillDraft(vault, bill.id), null);

  // A copy that left the phone.
  assert.equal(again.wasBillSent(vault, bill.id), false);
  again.rememberBillSent(vault, bill.id);
  await settleUI();
  assert.ok(parts(meta).again.wasBillSent(vault, bill.id));
  assert.ok(!again.wasBillSent("other", bill.id));
  for (let i = 0; i < 320; i++) again.rememberBillSent(vault, "bill " + i);
  assert.ok(again.wasBillSent(vault, "bill 319"));
  assert.ok(!again.wasBillSent(vault, bill.id), "The list never grows without end");
  const [key] = [...meta].find(([, value]) => value.includes("bill 319"))!;
  meta.set(key, "{broken");
  assert.equal(again.wasBillSent(vault, "bill 319"), false);
}

async function seenBefore() {
  const meta = new Map<string, string>();
  let writes = 0;
  let codes = ["AFN", "XAU"];
  let hawalas = deferred<boolean>();
  const seen = compileUI("../seen-before", {
    "./currency": { getEnabledCurrencies: async () => codes },
    "./db": {
      setAppMeta: async (key: string, value: string) => {
        writes++;
        meta.set(key, value);
      },
    },
    "./db-tx": { getAppMetaSync: (key: string) => meta.get(key) ?? null },
    "./hawalas": { hasHawalas: () => hawalas.promise },
  }) as typeof import("../seen-before");
  assert.equal(seen.seenCurrencies(vault), null, "Never a guess on the first visit");
  assert.deepEqual(await seen.readCurrencies(vault), codes);
  assert.deepEqual(seen.seenCurrencies(vault), codes);
  assert.equal(seen.seenCurrencies("other"), null);
  await seen.readCurrencies(vault);
  assert.equal(writes, 1, "Only a change is written");
  codes = ["USD"];
  await seen.readCurrencies(vault);
  assert.deepEqual(seen.seenCurrencies(vault), ["USD"]);
  for (const broken of ["[", "[]", '["AFN",5]', '{"a":1}']) {
    meta.set([...meta.keys()][0], broken);
    assert.equal(seen.seenCurrencies(vault), null);
  }
  assert.equal(seen.seenHawalas(vault), false);
  hawalas.resolve(true);
  assert.equal(await seen.readHawalas(vault), true);
  assert.equal(seen.seenHawalas(vault), true);
  hawalas = deferred();
  hawalas.resolve(false);
  await seen.readHawalas(vault);
  assert.equal(seen.seenHawalas(vault), false);
}

async function main() {
  for (locale of ["en", "fa", "ps"] as const) {
    questions();
    notes();
  }
  locale = "en";
  await saving();
  await kept();
  await seenBefore();
  console.log(
    "PASS Record again for bills: questions, two bills, refusals, drafts, sent copies, first frames",
  );
  // The phone fixture replaces the native module loader. Give it its own process.
  execFileSync(process.execPath, ["--import", "tsx", require.resolve("./bill-screens-selftest")], {
    stdio: "inherit",
    timeout: 480_000,
  });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
