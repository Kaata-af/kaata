// The page of one product and its history: every line of it. Where a line came from,
// what can be done about it, undoing a stock change with everything the server can
// answer, and taking a product off the list and bringing it back.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { LocaleCode } from "../i18n";
import { inventoryCopy } from "../inventory-copy";
import type { InventoryRow, Product } from "../inventory-model";
import { InventoryChangedError } from "../inventory-state";
import { stockCopy } from "../stock-copy";
import { transactionCopy } from "../transaction-copy";
import type { BookTransaction } from "../transaction-model";
import { linesIn } from "./bill-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { stockOf, stockPage, stockWorld, type Stock } from "./stock-fixture";
import { deferred, settleUI } from "./ui-fixture";

const VAULT = "shop";
const DAY = "2026-02-10";
const TEA = randomUUID();
const tea = (change: Partial<Product> = {}): InventoryRow =>
  ({
    id: TEA,
    mutation_id: randomUUID(),
    revision: 3,
    status: "saved",
    kind: "product",
    name: "Tea",
    sku: "T1",
    unit: "kg",
    category: "",
    currency: "AFN",
    price_minor: 600,
    cost_minor: 400,
    opening_milli: 10000,
    low_milli: 500,
    archived: false,
    ...change,
  }) as InventoryRow;
const adjustment = (id: string, delta_milli: number, change: object = {}): InventoryRow =>
  ({
    id,
    mutation_id: randomUUID(),
    revision: 7,
    status: "saved",
    kind: "adjustment",
    product_id: TEA,
    delta_milli,
    note: "Broken bag",
    date: DAY,
    ...change,
  }) as InventoryRow;
const tallyGoods = (id: string, kind: "private" | "shared"): InventoryRow =>
  ({
    id,
    mutation_id: randomUUID(),
    revision: 1,
    status: "saved",
    kind,
    direction: "out",
    stock: [{ product_id: TEA, qty_milli: 1000, unit_minor: 600 }],
    date: DAY,
    voided: false,
  }) as InventoryRow;
const trade = (id: string, kind: "sale" | "purchase", change: object = {}) =>
  ({
    id,
    kind,
    currency: "AFN",
    amount_minor: 1200,
    date: DAY,
    category: "",
    note: "",
    payment_method: "cash",
    deleted: false,
    revision: 1,
    mutation_id: randomUUID(),
    status: "saved",
    stock: [{ product_id: TEA, qty_milli: 2000, unit_minor: 600 }],
    ...change,
  }) as BookTransaction;

function open(
  locale: LocaleCode,
  rows: InventoryRow[],
  trades: BookTransaction[] = [],
  change: Partial<Stock> = {},
  gold = true,
) {
  const world = stockWorld(VAULT);
  world.gold.active = gold;
  const page = stockPage(locale, world, { ...stockOf(world, rows, trades), ...change });
  page.tab();
  page.openHistory(TEA);
  return page;
}

async function checkSources(locale: LocaleCode) {
  const words = editWords(locale);
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  const bill = trade("face1234-0000-4000-8000-000000000001", "sale", {
    bill: { number: "57", customer: "Farah", items: [], paid_minor: 1200, discount_minor: 0 },
  });
  const page = open(
    locale,
    [tea(), adjustment("a1", -1000), tallyGoods("t1", "private"), tallyGoods("t2", "shared")],
    [bill, trade("s1", "sale"), trade("b1", "purchase")],
  );

  // Not one line is a dead end, and none is open before somebody taps it.
  for (const kind of ["opening", "adjustment", "private", "shared", "purchase"] as const) {
    const line = page.line(kind);
    assert.deepEqual([line.opens, line.open], ["here", false], kind);
    assert.equal(line.details, null, "A closed line draws nothing extra");
  }

  const billLine = page.tap("sale", bill.id);
  assert.equal(billLine.open, true);
  assert.deepEqual(billLine.reasons, [say("whyBill", { number: "57" })]);
  assert.deepEqual(billLine.bar.words, [say("openBill", { number: "57" }), null]);
  billLine.bar.start!.onPress();
  page.render();
  assert.deepEqual(page.world.routes.pop(), { pathname: "/bill-book", params: { id: bill.id } });
  assert.equal(page.there(), false, "The product closes, its bill opens");

  page.openHistory(TEA);
  const sale = page.tap("sale", "s1");
  assert.equal(sale.reasons.length, 1);
  assert.deepEqual(sale.bar.words, [say("openSale"), null]);
  sale.bar.start!.onPress();
  page.render();
  assert.equal(
    page.find("TransactionEditor")!.original.id,
    "s1",
    "The form opens over the product",
  );
  assert.equal(page.there(), true);
  const editor = page.find("TransactionEditor")!;
  await editor.book.remove(editor.original);
  assert.deepEqual(page.inventory.removed, ["s1"]);
  assert.deepEqual(
    page.world.said.map((message) => plain(message.text)),
    [say("deleted", { amount: words.amountText(1200, "AFN") })],
  );
  assert.equal(page.world.said[0].undo, undefined, "Nothing offers an Undo that can't work");
  editor.close();
  page.render();
  assert.equal(page.find("TransactionEditor"), undefined);
  const purchase = page.tap("purchase");
  assert.deepEqual(purchase.bar.words, [say("openPurchase"), null]);
  assert.notDeepEqual(purchase.reasons, sale.reasons);
  assert.equal(page.line("sale", "s1").open, true, "Another line may stay open");

  // A tally: its customer is in the list, or removed, or this phone doesn't have it.
  page.world.tally = { personId: "p1", name: "Karim", currency: "USD", removed: false };
  const tally = page.tap("private");
  assert.deepEqual(page.world.calls.at(-1), [
    "tally",
    VAULT,
    { kind: "customer-entry", id: "t1", entryKind: "private" },
  ]);
  assert.deepEqual(tally.reasons, [say("fromTally", { name: "Karim" })]);
  assert.deepEqual(tally.bar.words, [say("openTally"), null]);
  page.world.tally = { ...page.world.tally, name: "Zahra", personId: "p2", removed: true };
  const removed = page.tap("shared");
  assert.deepEqual(removed.reasons, [say("cashOrphan", { name: "Zahra" })]);
  assert.deepEqual(removed.bar.words, [say("bringBack"), null]);
  const zahra = page.world.tally;
  page.world.bringCustomerBack = async () => {
    await null;
    page.world.tally = { ...zahra, removed: false };
  };
  removed.bar.start!.onPress();
  removed.bar.start!.onPress();
  page.render();
  assert.equal(page.line("shared").bar.start!.busy, true);
  assert.equal(page.line("private").bar.start!.disabled, true);
  await page.settle();
  assert.deepEqual(
    page.world.calls.filter(([what]) => what === "customer back"),
    [["customer back", "p2", VAULT]],
    "Two taps bring the customer back once",
  );
  assert.deepEqual(page.world.toasts, [["peopleRemoved.restoredToast:Zahra", "success"]]);
  // The button can outlive the link that supplied its name.
  page.world.tally = { ...zahra, personId: "p3" };
  removed.bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), [words.editText("changedSince"), "error"]);
  assert.equal(page.world.calls.filter(([what]) => what === "customer back").length, 1);
  // Another phone was faster: there is nothing left to bring back.
  page.world.tally = { ...zahra, removed: false };
  removed.bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), [words.editText("changedSince"), "error"]);
  assert.equal(page.world.calls.filter(([what]) => what === "customer back").length, 1);
  // The call answers nothing, so the tally is read again before anything is said.
  page.world.tally = zahra;
  page.world.bringCustomerBack = async () => {};
  page.line("shared").bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), ["peopleRemoved.restoreFailed", "error"]);
  page.world.bringCustomerBack = async () => {
    page.world.tally = { ...zahra, personId: "p3", removed: false };
  };
  page.line("shared").bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), [words.editText("changedSince"), "error"]);
  page.world.tally = zahra;
  page.render();
  page.world.bringCustomerBack = async () => {
    page.world.tally = null;
  };
  page.line("shared").bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), [words.editText("changedSince"), "error"]);
  page.world.tally = zahra;
  page.world.bringCustomerBack = async () => {
    throw new Error("fixture");
  };
  page.line("shared").bar.start!.onPress();
  await page.settle();
  assert.deepEqual(page.world.toasts.pop(), ["peopleRemoved.restoreFailed", "error"]);
  assert.ok(!page.line("shared").bar.start!.busy, "It can be tried again");
  const messages = page.world.toasts.length;
  const lateRestore = deferred<void>();
  page.world.bringCustomerBack = () => lateRestore.promise;
  page.line("shared").bar.start!.onPress();
  page.world.open.vault = "another kaata";
  lateRestore.reject(new Error("offline"));
  await page.settle();
  assert.equal(page.world.toasts.length, messages, "No late failure in the next kaata");
  page.world.open.vault = VAULT;
  page.inventory.book.canEdit = false;
  assert.deepEqual(page.line("shared").bar.words, [null, null]);
  assert.deepEqual(page.line("shared").reasons, [say("cashOrphan", { name: "Zahra" })]);
  page.inventory.book.canEdit = true;
  page.world.tally = null;
  assert.deepEqual(page.line("private").reasons, [say("fromTallyOnly")]);
  assert.deepEqual(page.line("private").bar.words, [null, null]);
  page.world.tally = { personId: "p1", name: "Karim", currency: "USD", removed: false };
  page.line("private").bar.start!.onPress();
  page.render();
  assert.deepEqual(page.world.routes.pop(), {
    pathname: "/person/[id]",
    params: { id: "p1", entry: "t1", currency: "USD" },
  });

  // A change that was tapped on the product's page is open in the whole history.
  page.openProduct(TEA);
  const [latest] = page.inventory.movements;
  page.press(`product-change-${latest.kind}:${latest.id}`);
  assert.deepEqual(
    page.all("BookLine").map((node) => node.props.open),
    page.inventory.movements.map((movement) => movement === latest),
  );
  const opening = page.tap("opening");
  assert.deepEqual(opening.reasons, [say("fromOpening")]);
  assert.deepEqual(opening.bar.words, [plain(inventoryCopy[locale].adjust), null]);
  opening.bar.start!.onPress();
  page.render();
  assert.equal(page.find("CorrectSheet")!.product.id, TEA, "A wrong first count can be corrected");
  page.ui.unmount();
}

async function checkUndo(locale: LocaleCode) {
  const words = editWords(locale);
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  const adjust = plain(inventoryCopy[locale].adjust);
  const undoWord = say("undoAdjust");
  const rows = [tea(), adjustment("a1", -1000), adjustment("a2", 3000, { date: "2026-02-08" })];
  const page = open(locale, rows);
  assert.equal(page.inventory.products[0].on_hand_milli, 12000);

  const line = page.tap("adjustment", "a1");
  assert.deepEqual(line.reasons, [say("adjustWhy")]);
  assert.deepEqual(line.bar.words, [null, undoWord]);
  line.bar.end!.onPress();
  page.render();
  let asked = page.asked()!;
  assert.equal(asked.title, say("askUndoAdjust"));
  assert.ok(asked.text.includes("− 1 kg") && asked.text.includes("Broken bag"), asked.text);
  assert.ok(asked.text.includes(say("undoAdjustBody", { after: "13 kg" })), asked.text);
  assert.equal(asked.yes, undoWord);
  assert.equal(asked.red, false, "Undoing takes nothing away");
  assert.equal(page.sheets().at(-1)!.sheet, "locked", "The sheet can't leave under it");
  asked.keep();
  page.render();
  assert.equal(page.asked(), null);
  assert.equal(page.world.calls.length, 0, "Keep does nothing");

  // One request, even when the button is hit twice.
  const answer = deferred<{ ok: true }>();
  page.world.undo = () => answer.promise;
  const run = () => {
    page.line("adjustment", "a1").bar.end!.onPress();
    page.render();
    asked = page.asked()!;
    asked.confirm();
  };
  run();
  asked.confirm();
  page.render();
  await page.settle();
  assert.deepEqual(page.world.calls, [["undo", VAULT, "a1", 7]]);
  assert.equal(page.line("adjustment", "a1").bar.end!.busy, true);
  assert.equal(page.tap("adjustment", "a2").bar.end!.disabled, true, "One at a time");
  assert.ok(!page.find("ScreenHeader")!.backDisabled, "The page stays usable meanwhile");
  answer.resolve({ ok: true });
  await page.settle();
  assert.deepEqual(page.line("adjustment", "a1").reasons, [say("adjustUndone")]);
  assert.deepEqual(page.line("adjustment", "a1").bar.words, [null, null]);
  // Both changes stay in the history, and neither offers to undo it again.
  page.become([...rows, adjustment("a3", 1000, { undoes_adjustment_id: "a1" })]);
  assert.deepEqual(page.line("adjustment", "a1").reasons, [say("adjustUndone")]);
  assert.deepEqual(page.tap("adjustment", "a3").reasons, [say("adjustIsUndo")]);
  // It says what it undid, and not the reason alone as if one more had broken.
  const undoing = page.line("adjustment", "a3").texts;
  assert.ok(undoing.includes(say("undoOf", { what: "Broken bag" })), undoing.join(" | "));
  assert.ok(!undoing.includes("Broken bag"), undoing.join(" | "));
  assert.ok(page.line("adjustment", "a1").texts.includes("Broken bag"));
  const latestChange = page
    .all("Pressable")
    .find(({ props }) => props.testID === "product-change-adjustment:a3");
  assert.deepEqual(linesIn(latestChange)[0], say("undoOf", { what: "Broken bag" }), "and there");
  assert.deepEqual(page.line("adjustment", "a3").bar.words, [null, null]);
  page.become(rows);
  page.ui.unmount();

  // Everything the server or this phone can say, and what is left to do then.
  const outcomes = [
    ["pending", "undoAdjustLater", null, undoWord],
    ["changed", "changedSince", null, undoWord],
    ["unavailable", "failed", null, undoWord],
    ["missing", "whyGone", null, null],
    ["product_missing", "whyGone", null, null],
    ["negative_stock", "undoAdjustShort", adjust, null],
    ["not_available_yet", "adjustAgain", adjust, null],
    ["sign_in_required", "signedOut", say("signIn"), null],
    ["already_undone", "adjustUndone", null, null],
    ["is_undo", "adjustIsUndo", null, null],
  ] as const;
  for (const [reason, text, start, end] of outcomes) {
    const again = open(locale, rows);
    again.world.undo = async () => ({ ok: false, reason: reason as never });
    again.tap("adjustment", "a1").bar.end!.onPress();
    again.render();
    again.asked()!.confirm();
    await again.settle();
    const after = again.line("adjustment", "a1");
    assert.deepEqual(after.reasons, [say(text)], reason);
    assert.deepEqual(after.bar.words, [start, end], reason);
    assert.ok(!after.bar.end?.busy);
    again.ui.unmount();
  }
  const thrown = open(locale, rows);
  thrown.world.undo = async () => {
    throw new Error("fixture");
  };
  thrown.tap("adjustment", "a1").bar.end!.onPress();
  thrown.render();
  thrown.asked()!.confirm();
  await thrown.settle();
  assert.deepEqual(thrown.line("adjustment", "a1").reasons, [say("failed")]);
  assert.equal(thrown.line("adjustment", "a1").bar.words[1], undoWord);
  thrown.ui.unmount();

  // What the server said about the stock is true until the stock changes, on any phone.
  for (const [reason, text] of [
    ["negative_stock", "undoAdjustShort"],
    ["not_available_yet", "adjustAgain"],
  ] as const) {
    const more = open(locale, rows);
    more.world.undo = async () => ({ ok: false, reason });
    more.tap("adjustment", "a2").bar.end!.onPress();
    more.render();
    more.asked()!.confirm();
    await more.settle();
    more.become([...rows]);
    assert.deepEqual(more.line("adjustment", "a2").reasons, [say(text)], "Only read once more");
    const added = adjustment("a4", 50000, { status: "pending" });
    more.become([...rows, added]);
    assert.deepEqual(more.line("adjustment", "a2").reasons, [say("adjustWhy")], reason);
    assert.deepEqual(more.line("adjustment", "a2").bar.words, [null, undoWord], reason);
    // Asked again before the new stock was sent: refused, and possible once it is.
    more.line("adjustment", "a2").bar.end!.onPress();
    more.render();
    more.asked()!.confirm();
    await more.settle();
    assert.deepEqual(more.line("adjustment", "a2").reasons, [say(text)]);
    more.become([...rows, { ...added, status: "saved" }]);
    assert.deepEqual(more.line("adjustment", "a2").bar.words, [null, undoWord]);
    more.ui.unmount();

    const waiting = open(locale, rows);
    const reply = deferred<{ ok: false; reason: typeof reason }>();
    waiting.world.undo = () => reply.promise;
    waiting.tap("adjustment", "a2").bar.end!.onPress();
    waiting.render();
    waiting.asked()!.confirm();
    await settleUI();
    waiting.become([...rows, added]);
    reply.resolve({ ok: false, reason });
    await waiting.settle();
    assert.deepEqual(waiting.line("adjustment", "a2").bar.words, [null, undoWord]);
    waiting.ui.unmount();
  }

  // The page is closed before the answer: it is said all the same, with the product.
  const copy = inventoryCopy[locale];
  for (const [reason, text] of [
    [null, copy.changeUndone],
    ["already_undone", copy.changeUndone],
    ["negative_stock", say("undoAdjustShort")],
    ["pending", say("undoAdjustLater")],
    ["changed", copy.changeNotUndone],
    ["pro_required", copy.changeNotUndone],
  ] as const) {
    for (const scope of ["same", "account", "vault"]) {
      const left = open(locale, rows);
      const late = deferred<{ ok: true } | { ok: false; reason: never }>();
      left.world.undo = () => late.promise;
      left.tap("adjustment", "a1").bar.end!.onPress();
      left.render();
      left.asked()!.confirm();
      await settleUI();
      left.ui.unmount();
      if (scope === "account") left.world.open.account = "somebody else";
      if (scope === "vault") left.world.open.vault = "another kaata";
      late.resolve(reason ? { ok: false, reason: reason as never } : { ok: true });
      await settleUI();
      const kind = text === copy.changeUndone ? "success" : "error";
      assert.deepEqual(
        left.world.toasts.map(([said, how]) => [plain(said), how]),
        scope === "same" ? [["Tea: " + text, kind]] : [],
        scope + " / " + String(reason),
      );
      assert.equal(left.ui.lateWrites, 0);
    }
  }

  // The server is older than this app: known before anything is asked.
  const older = open(locale, rows);
  older.world.meta.set(older.world.supportKey, "0");
  const old = older.tap("adjustment", "a1");
  assert.deepEqual(old.reasons, [say("adjustAgain")]);
  assert.deepEqual(old.bar.words, [adjust, null]);
  older.world.meta.delete(older.world.supportKey);
  assert.deepEqual(older.line("adjustment", "a1").reasons, [say("adjustAgain")]);
  older.ui.unmount();
}

/** Undoing goods that came in takes them out again, on every day since. */
function checkNotEnough(locale: LocaleCode) {
  const words = editWords(locale);
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  const came = adjustment("a1", 5000, { date: "2026-02-01" });
  const reasons = (rows: InventoryRow[], trades: BookTransaction[]) => {
    const page = open(locale, [tea({ opening_milli: 0 }), ...rows], trades);
    const { reasons, bar } = page.tap("adjustment", "a1");
    page.ui.unmount();
    return [reasons[0], bar.words] as const;
  };
  const adjust = plain(inventoryCopy[locale].adjust);
  assert.deepEqual(reasons([came], []), [say("adjustWhy"), [null, say("undoAdjust")]]);
  assert.deepEqual(reasons([came], [trade("s1", "sale")]), [
    say("undoAdjustShort"),
    [adjust, null],
  ]);
  // Enough today, but on the day of the sale the shelf would have been below zero.
  assert.deepEqual(
    reasons(
      [came, adjustment("a2", 9000, { date: "2026-02-12" })],
      [trade("s1", "sale", { date: "2026-02-05" })],
    ),
    [say("undoAdjustShort"), [adjust, null]],
  );
  // Goods that went out come back: that is always possible.
  assert.deepEqual(
    reasons([adjustment("a0", 1000), { ...came, delta_milli: -1000 } as InventoryRow], []),
    [say("adjustWhy"), [null, say("undoAdjust")]],
  );
}

async function checkRights(locale: LocaleCode) {
  const words = editWords(locale);
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  const owner = say("ownerWord");
  const copy = inventoryCopy[locale];
  const rows = (change: object = {}) => [tea(change), adjustment("a1", -1000)];
  const upgrade = stockCopy[locale].needsGold;

  const viewer = open(locale, rows(), [], {
    canManage: false,
    roleCanManage: false,
    roleCanUse: false,
    canCreate: false,
  });
  assert.deepEqual(viewer.bar().words, [null, null]);
  assert.equal(viewer.byId("product-correct"), undefined);
  assert.ok(viewer.says(say("whyView", { owner })), "The page says who can");
  assert.deepEqual(viewer.tap("adjustment").reasons, [say("whyView", { owner })]);
  assert.deepEqual(viewer.line("adjustment").bar.words, [null, null]);
  viewer.ui.unmount();

  const expired = open(locale, rows(), [], { canManage: false, canCreate: false }, false);
  const lock = expired.tap("adjustment");
  assert.deepEqual(lock.reasons, [say("adjustWhy")]);
  assert.deepEqual(lock.bar.words, [null, say("undoAdjust")]);
  assert.equal(lock.bar.end!.icon, "lock-closed-outline");
  assert.ok(lock.bar.end!.accessibilityLabel!.includes(upgrade));
  lock.bar.end!.onPress();
  expired.render();
  assert.equal(expired.asked(), null);
  assert.equal(expired.prompt()!.title, copy.goldInventory);
  assert.deepEqual(expired.bar().words, [say("edit"), say("removeFromList")]);
  expired.ui.unmount();

  const waiting = open(locale, [tea(), adjustment("a1", -1000, { status: "pending" })]);
  assert.deepEqual(waiting.tap("adjustment").reasons, [say("whySending")]);
  assert.deepEqual(waiting.line("adjustment").bar.words, [null, null]);
  waiting.ui.unmount();

  // What the server refused: both ways out, and nothing is thrown away unasked.
  const refused = open(locale, [tea(), adjustment("a1", -1000, { status: "blocked" })]);
  assert.deepEqual(refused.tap("adjustment").bar.words, [
    plain(transactionCopy[locale].review),
    null,
  ]);
  refused.line("adjustment").bar.start!.onPress();
  refused.render();
  assert.equal(refused.sheets().length, 3, "What went wrong opens over the history");
  assert.equal(refused.find("ScreenHeader")!.title, copy.review);
  assert.ok(refused.says(transactionCopy[locale].blocked));
  const choose = (label: string) => {
    refused
      .all("Button")
      .find((node) => node.props.label === label)!
      .props.onPress();
    refused.render();
  };
  choose("credit.discard");
  assert.equal(refused.prompt()!.destructive, true);
  assert.deepEqual(refused.world.calls, []);
  refused.prompt()!.onCancel();
  refused.render();
  refused.inventory.retry = async () => {
    throw new Error("fixture");
  };
  choose("common.retry");
  await refused.settle();
  assert.ok(refused.says(copy.saveFailed));
  assert.equal(refused.sheets().length, 3, "It can be tried again");
  choose("credit.discard");
  refused.prompt()!.onConfirm();
  await refused.settle();
  assert.deepEqual(refused.world.calls, [["discard", "a1"]]);
  assert.equal(refused.sheets().length, 2, "The last one closes it");
  refused.ui.unmount();

  const signedOut = open(locale, rows(), [], { onlineAccount: false });
  assert.deepEqual(signedOut.tap("adjustment").reasons, [say("signedOut")]);
  signedOut.line("adjustment").bar.start!.onPress();
  signedOut.render();
  assert.deepEqual(signedOut.world.routes, ["/sign-in"]);
  assert.equal(signedOut.there(), false);
  signedOut.ui.unmount();

  // A product that isn't in the list: bring it back, everything else waits for that.
  const gone = open(locale, rows({ archived: true }));
  assert.deepEqual(gone.tap("adjustment").reasons, [say("whyRemoved", { name: "Tea" })]);
  assert.deepEqual(gone.line("adjustment").bar.words, [null, null]);
  for (const verb of ["sell", "buy", "correct"])
    assert.equal(gone.byId("product-" + verb), undefined);
  assert.deepEqual(gone.bar().words, [say("edit"), say("bringBack")]);
  gone.ui.unmount();
}

async function checkList(locale: LocaleCode) {
  const words = editWords(locale);
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  const page = open(locale, [tea()]);
  const saves: { data: Product; original: Product | null }[] = [];
  assert.equal(
    page.all("ToastHost").length,
    page.sheets().length,
    "A message is seen over what is open, not behind it",
  );
  page.find("ScreenHeader")!.onBack();
  page.render();
  // The first frame has every button.
  for (const verb of ["sell", "buy", "correct"]) assert.ok(page.byId("product-" + verb));
  assert.deepEqual(page.bar().words, [say("edit"), say("removeFromList")]);
  page.bar().start!.onPress();
  page.render();
  assert.equal(page.find("ProductForm")!.original.id, TEA);
  page.find("ProductForm")!.close();
  page.render();

  page.bar().end!.onPress();
  page.render();
  const asked = page.asked()!;
  assert.equal(asked.title, say("askRemoveProduct", { name: "Tea" }));
  assert.ok(asked.text.includes(say("removeProductBody")));
  assert.deepEqual([asked.yes, asked.red], [say("removeFromList"), false]);
  asked.keep();
  page.render();
  assert.equal(page.world.calls.length, 0);

  // It isn't said to be gone before it is, and a refusal leaves the page as it was.
  const saving = deferred<void>();
  page.inventory.saveProduct = async (data, original) => {
    saves.push({ data, original });
    await saving.promise;
  };
  page.bar().end!.onPress();
  page.render();
  page.asked()!.confirm();
  page.render();
  assert.equal(page.bar().end!.disabled, true);
  assert.equal(page.bar().start!.disabled, true);
  assert.equal(page.find("ProtectedModal")!.sheet, "locked");
  assert.equal(page.world.said.length, 0);
  assert.equal(page.there(), true);
  // The error that lib/inventory-store.ts really throws.
  saving.reject(new InventoryChangedError());
  await page.settle();
  assert.deepEqual(page.world.toasts, [[words.editText("changedSince"), "error"]]);
  assert.deepEqual(page.bar().words, [say("edit"), say("removeFromList")]);
  assert.equal(page.world.said.length, 0);
  assert.equal(saves[0].data.archived, true);
  assert.equal(saves[0].original!.id, TEA);

  page.inventory.saveProduct = async (data, original) => void saves.push({ data, original });
  page.bar().end!.onPress();
  page.render();
  page.asked()!.confirm();
  await page.settle();
  assert.equal(page.there(), false, "The page closes with the product");
  assert.deepEqual(
    page.world.said.map(({ text, restored }) => [plain(text), plain(restored!)]),
    [[say("removed", { name: "Tea" }), "peopleRemoved.restoredToast:Tea"]],
  );
  assert.equal(await page.world.said[0].undo!.run(), true);
  assert.deepEqual(page.world.calls, [["product back", VAULT, TEA]]);

  // Later, from "Removed from the list".
  page.become([tea({ archived: true })]);
  page.openProduct(TEA);
  assert.deepEqual(page.bar().words, [say("edit"), say("bringBack")]);
  page.bar().end!.onPress();
  page.render();
  assert.equal(page.asked(), null, "Bringing back needs no question");
  await page.settle();
  assert.equal(saves.at(-1)!.data.archived, false);
  assert.equal(page.there(), true, "The page stays, now with its buttons");
  assert.deepEqual(page.world.toasts.at(-1), ["peopleRemoved.restoredToast:Tea", "success"]);
  page.become([tea()]);
  assert.deepEqual(page.bar().words, [say("edit"), say("removeFromList")]);
  page.ui.unmount();
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) {
    await checkSources(locale);
    await checkUndo(locale);
    checkNotEnough(locale);
    await checkRights(locale);
    await checkList(locale);
  }
  console.log(
    "PASS stock lines: every source opens in place, undo with all answers, days since, rights, Gold, refused changes, removing and bringing back in EN/FA/PS",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
