// Every line of the cash book: where a tap leads, what an opened one says, and that
// it can be changed or deleted from there. Also the lines whose customer is not in
// the list any more: nobody could delete those before.
import assert from "node:assert/strict";
import { billNumber } from "../bill-book";
import type { CashBook, CashMovement } from "../cash-book-model";
import { deriveCashBook } from "../cash-book-model";
import type { DeletionUndoStatus } from "../deletion-undo";
import type { LocaleCode } from "../i18n";
import type { BookTransaction } from "../transaction-model";
import { transactionTime } from "../transaction-view";
import { barIn } from "./bill-fixture";
import { askedIn, bookQuestions, canUndoTransaction } from "./book-fixture";
import { cashFixture } from "./cash-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, deferred, nodes, settleUI, uiHooks } from "./ui-fixture";

const { refusedDeletionCopy } = compileUI("../refused-deletion", {
  "./i18n": {},
}) as typeof import("../refused-deletion");
const DAY = "2026-02-10";
const at = (hour: number) => transactionTime(DAY) + (hour - 12) * 3600000;

function movement(id: string, change: Partial<CashMovement> = {}): CashMovement {
  return {
    source: "private",
    id,
    name: "Karim Ahmadi",
    kind: "received",
    amount: 300000n,
    cash: true,
    canClassify: true,
    problem: false,
    customer: { personId: "p1", relationshipId: "r1", name: "Karim Ahmadi", state: "active" },
    date: DAY,
    occurredAt: at(10),
    token: "t-" + id,
    ...change,
  };
}
const removed = { personId: "p2", relationshipId: "r2", name: "Zahra", state: "removed" as const, removedAt: 5 };
const transaction = (id: string, change: Partial<BookTransaction> = {}): BookTransaction => ({
  id,
  kind: "expense",
  currency: "AFN",
  amount_minor: 80000,
  date: DAY,
  category: "Rent",
  note: "",
  payment_method: "cash",
  deleted: false,
  revision: 1,
  mutation_id: "m-" + id,
  status: "saved",
  ...change,
});
const own = (row: BookTransaction, change: Partial<CashMovement> = {}) =>
  movement(row.id, {
    source: "transaction",
    name: row.category,
    kind: row.kind === "expense" || row.kind === "purchase" ? "spent" : "income",
    amount: BigInt(row.amount_minor),
    canClassify: false,
    customer: undefined,
    transaction: row,
    token: row.mutation_id,
    ...change,
  });

function dayBook(rows: CashMovement[], date = DAY): CashBook {
  const empty = deriveCashBook(
    "AFN",
    date,
    ["AFN"],
    ["AFN", "USD"],
    { owner: "owner", canCreate: true, canEdit: true },
    [],
    [],
    [],
    false,
  );
  return { ...empty, rows };
}

type Result = { ok: true; value: any } | { ok: false; reason: string };

function open(
  locale: LocaleCode,
  first: CashBook,
  rights: { canEdit?: boolean; canDelete?: boolean } = {},
) {
  const { hooks, runtime } = cashFixture(locale);
  const words = editWords(locale);
  const routes: any[] = [];
  const said: [string, string][] = [];
  const marks: [string, boolean][] = [];
  const requests: string[][] = [];
  const undone: unknown[] = [];
  const spoken: string[] = [];
  runtime["react-native"].AccessibilityInfo.announceForAccessibility = (text?: string) => {
    if (text) spoken.push(text);
  };
  const state = {
    data: first as CashBook | null,
    shown: first,
    step: "open",
    /** What the data knows about a deletion with Undo. */
    status: { status: "final" } as DeletionUndoStatus,
    comesBack: true,
    classify: async () => {},
    remove: async (): Promise<unknown> => ({ token: { groupId: "g1" }, until: Date.now() + 9000 }),
    restore: async (): Promise<Result> => ({ ok: true, value: { personId: "p2" } }),
    erase: async (): Promise<Result> => ({ ok: true, value: { status: "recorded" } }),
  };
  const line = compileUI("../../components/CashBookLine", {
    ...runtime,
    "../lib/bill-book": { billNumber },
    "../lib/hawala-copy": require("../hawala-copy"),
    "../lib/deletions": {
      useDeletion: (undo: unknown) => (undo ? state.step : null),
      bringBack: async (undo: unknown) => {
        undone.push(undo);
        return state.comesBack;
      },
    },
    "./BookLine": { BookLine: "BookLine" },
  });
  const book = {
    vaultId: "shop",
    rows: first.rows.flatMap((row) => (row.transaction ? [row.transaction] : [])),
    ready: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    canAccessTransactions: true,
    unavailable: false,
    loadingError: false,
    removeWithUndo: () => state.remove(),
    ...rights,
  };
  let enter: () => void = () => {};
  let leave: () => void = () => {};
  const { CashBookPage } = compileUI(
    "../../components/CashBookPage",
    {
      ...runtime,
      "expo-router": { useRouter: () => ({ push: (path: unknown) => routes.push(path) }) },
      "../lib/bill-book": { billNumber },
      "../lib/search": require("../search"),
      "../lib/calendar": { useCalendar: () => "gregorian" },
      "../lib/i18n": {
        getLocale: () => locale,
        t: (key: string, values?: Record<string, string>) =>
          values ? key + ":" + Object.values(values).join() : key,
      },
      "../lib/cash-book": {
        useCashBook: (currency: string, date: string) => {
          requests.push([currency, date]);
          return {
            data: state.data,
            shown: state.shown,
            vaultId: "shop",
            syncFailed: false,
            classify: async (row: CashMovement, cash: boolean) => {
              marks.push([row.id, cash]);
              await state.classify();
            },
          };
        },
      },
      "../lib/db-tx": { getAccountIdSync: () => "owner", getSessionAccountIdSync: () => "owner" },
      "../lib/cash-customer": {
        restoreCashCustomer: () => state.restore(),
        deleteCashCustomerEntry: () => state.erase(),
      },
      "../lib/use-deleted-lines": compileUI("../use-deleted-lines", {
        react: hooks.react,
        "./deletion-undo": { read: async () => state.status },
        "expo-router": {
          useFocusEffect: (run: () => () => void) => {
            enter = () => {
              leave = run();
            };
            hooks.react.useEffect(() => enter(), [run]);
          },
        },
      }),
      "../lib/use-opened-lines": compileUI("../use-opened-lines", {
        react: hooks.react,
        "./reduced-motion": { getReducedMotion: () => false },
      }),
      "./CashBookLine": line,
      "./TallyOpened": { TallyReasons: "Reasons", TallyNotice: "Notice" },
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
      "./CashCount": { CashCount: "CashCount", CashLine: "CashLine", Difference: "Difference" },
      "./CashExchangeEditor": { CashExchangeEditor: "CashExchangeEditor" },
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "./CurrencySelector": { CurrencySelector: "Currency" },
      "./EmptyState": { EmptyState: "EmptyState" },
      "./EntryActionPair": { EntryActionPair: "Actions", ENTRY_ACTION_HEIGHT: 50 },
      "./FlowComparison": { FlowComparison: "Flow" },
      "./OtherCurrencies": { OtherCurrencies: "OtherCurrencies" },
      "./Toast": { useToast: () => ({ push: (...message: [string, string]) => said.push(message) }) },
      "./TransactionEditor": { TransactionEditor: "TransactionEditor" },
    },
    { setTimeout: () => 1, clearTimeout() {} },
  );
  let editor: any;
  const render = () =>
    hooks.render(() => {
      const page = CashBookPage({ book, bottomClearance: 90 });
      const day = typeof page.type === "function" ? page.type(page.props) : page;
      const form = nodes(day).find((n) => n.type?.name === "CashEditor");
      editor = form?.type(form.props);
      return day;
    });
  render();
  const list = () => nodes(hooks.tree).find((n) => n.type === "FlatList")!.props;
  const ids = () => list().data.map((item: any) => item.row.id);
  const draw = (id: string) => {
    const index = ids().indexOf(id);
    assert.ok(index >= 0, id + " is in the list");
    const item = list().renderItem({ item: list().data[index], index });
    return { node: item.type(item.props), props: item.props, index };
  };
  return {
    hooks,
    words,
    state,
    book,
    routes,
    said,
    marks,
    requests,
    undone,
    spoken,
    render,
    list,
    ids,
    draw,
    editor: () => editor,
    leave: () => leave(),
    visit() {
      leave();
      enter();
    },
    find: (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props,
    asked: () => askedIn(hooks.tree, locale),
    header: () => nodes(list().ListHeaderComponent),
    tap(id: string) {
      draw(id).node.props.onPress();
      render();
    },
    line(id: string) {
      const { node, props } = draw(id);
      const { opens, open, details } = node.props;
      const bar = nodes(details).find((n) => n.type?.name === "DeletedCashBar");
      const reasons = nodes(details).find((n) => n.type === "Reasons")?.props.reasons ?? [];
      return {
        opens,
        open,
        struck: props.deleted,
        notice: nodes(details).find((n) => n.type === "Notice")?.props.text as string | undefined,
        question: nodes(details).find((n) => n.type?.name === "CashQuestion")?.props,
        discard: nodes(details).find((n) => n.type === "Button")?.props,
        reasons: reasons.map((reason: any) => plain(words.recordText(reason))),
        deletedBar: bar?.props,
        bar: barIn(details),
      };
    },
    drawDeletedBar(id: string) {
      const bar = nodes(draw(id).node.props.details).find((n) => n.type?.name === "DeletedCashBar")!;
      const own = uiHooks();
      const part = compileUI("../../components/CashBookLine", {
        ...runtime,
        react: own.react,
        "../lib/bill-book": { billNumber },
        "../lib/hawala-copy": require("../hawala-copy"),
        "../lib/deletions": {
          useDeletion: (undo: unknown) => (undo ? state.step : null),
          bringBack: async (undo: unknown) => {
            undone.push(undo);
            return state.comesBack;
          },
        },
        "./BookLine": { BookLine: "BookLine" },
      });
      const again = () => own.render(() => part.DeletedCashBar(bar.props));
      again();
      return { bar: () => barIn(own.tree), again, done: () => own.unmount() };
    },
  };
}

async function checkSources(locale: LocaleCode) {
  const bill = transaction("face1234-5678-4321-abcd-000000000001", {
    kind: "sale",
    bill: { customer: "Farah", items: [], paid_minor: 80000, discount_minor: 0 },
  } as never);
  const rows = [
    movement("tally"),
    movement("shared", { source: "shared", kind: "lent", canClassify: false }),
    own(bill, { name: "Farah" }),
    movement("h1:lent", {
      source: "hawala",
      name: "حواله #108",
      kind: "lent",
      canClassify: false,
      customer: undefined,
      token: "hawala-id",
    }),
    own(transaction("rent")),
    own(transaction("old", { payment_method: undefined }), { cash: true, canClassify: true }),
    movement("swap", {
      source: "exchange",
      kind: "exchangeOut",
      canClassify: false,
      customer: undefined,
      exchange: {
        kind: "exchange",
        date: DAY,
        from_currency: "AFN",
        to_currency: "USD",
        from_minor: 700000,
        to_minor: 10000,
        note: "",
        voided: false,
      },
    }),
  ];
  const page = open(locale, dayBook(rows));
  const { words, line, tap, routes } = page;
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));

  // Nothing is a dead end: a tap on any line opens it or its form.
  assert.deepEqual(
    page.ids().map((id: string) => line(id).opens),
    ["here", "here", "here", "here", "form", "here", "form"],
  );
  for (const id of page.ids()) assert.equal(line(id).open, false);

  tap("tally");
  const tally = line("tally");
  assert.deepEqual(tally.reasons, [say("cashFromTally", { name: "Karim Ahmadi" })]);
  assert.equal(tally.question!.answer, true);
  assert.deepEqual(tally.bar.words, [say("openTally"), null]);
  tally.bar.start!.onPress();
  assert.deepEqual(routes.pop(), {
    pathname: "/person/[id]",
    params: { id: "p1", entry: "tally", currency: "AFN" },
  });

  tap("shared");
  assert.ok(line("tally").open, "Another line stays as it is");
  assert.equal(line("shared").question, undefined);
  assert.deepEqual(line("shared").bar.words, [say("openTally"), null]);

  tap("h1:lent");
  const hawala = line("h1:lent");
  assert.deepEqual(hawala.reasons, [say("whyHawala", { number: "108" })]);
  assert.deepEqual(hawala.bar.words, [say("openHawala", { number: "108" }), null]);
  hawala.bar.start!.onPress();
  assert.deepEqual(routes.pop(), {
    pathname: "/hawala",
    params: { id: "hawala-id", vault: "shop", account: "owner" },
  });

  // A transaction that never said whether it was cash is asked here and edited there.
  tap("old");
  assert.ok(line("old").question);
  assert.deepEqual(line("old").bar.words, [say("edit"), null]);
  line("old").bar.start!.onPress();
  page.render();
  assert.equal(page.editor().type, "TransactionEditor");
  assert.equal(page.editor().props.original.id, "old");
  page.editor().props.close();
  page.render();

  tap("swap");
  assert.equal(page.find("CashExchangeEditor")!.original.id, "swap");
  page.hooks.unmount();
}

/** The customer is not in the list any more, and the tally still counts here. */
async function checkLeftovers(locale: LocaleCode) {
  const rows = [
    movement("mine", { name: "Zahra", customer: removed, canClassify: false }),
    movement("theirs", { name: "Zahra", source: "shared", customer: removed, canClassify: false }),
  ];
  const page = open(locale, dayBook(rows));
  const { words, line, tap, state } = page;
  const say = (...args: Parameters<typeof words.editText>) => plain(words.editText(...args));
  tap("mine");
  assert.deepEqual(line("mine").reasons, [say("cashOrphan", { name: "Zahra" })]);
  assert.deepEqual(line("mine").bar.words, [say("bringBack"), say("delete")]);
  tap("theirs");
  assert.deepEqual(
    line("theirs").bar.words,
    [say("bringBack"), null],
    "A shared tally is not deleted for the other side from here",
  );

  line("mine").bar.end!.onPress();
  page.render();
  const asked = page.asked()!;
  assert.ok(asked.title.includes("3,000 AFN"), asked.title);
  assert.ok(asked.text.startsWith("Zahra"), asked.text);
  assert.ok(asked.text.includes(say("cashMinus", { amount: "3,000 AFN" })));
  assert.ok(asked.text.endsWith(say("cantUndo")), "It can't be undone, and that is said before");
  asked.keep();
  page.render();
  assert.equal(line("mine").struck, false);

  // Refused: the line stays, and it says why.
  state.erase = async () => ({ ok: false, reason: "changed" });
  line("mine").bar.end!.onPress();
  page.render();
  page.asked()!.confirm();
  await settleUI();
  page.render();
  assert.equal(line("mine").struck, false);
  assert.deepEqual(page.said.pop(), [words.editText("changedSince"), "error"]);

  // A credit limit has to be asked first: nothing says "deleted".
  state.erase = async () => ({ ok: true, value: { status: "pending" } });
  line("mine").bar.end!.onPress();
  page.render();
  page.asked()!.confirm();
  await settleUI();
  page.render();
  assert.equal(line("mine").struck, false);
  assert.deepEqual(page.said.pop(), ["credit.pendingChange", "success"]);

  const slow = deferred<Result>();
  state.erase = () => slow.promise;
  line("mine").bar.end!.onPress();
  page.render();
  page.asked()!.confirm();
  page.render();
  assert.ok(line("mine").bar.end!.busy, "The button that works turns");
  assert.ok(line("mine").bar.start!.disabled && line("theirs").bar.start!.disabled);
  slow.resolve({ ok: true, value: { status: "recorded" } });
  await settleUI();
  state.data = state.shown = dayBook(rows.slice(1));
  page.render();
  assert.deepEqual(page.ids(), ["mine", "theirs"], "It keeps its place");
  assert.ok(line("mine").struck);
  assert.equal(line("mine").deletedBar!.line.undo, null);
  const bar = page.drawDeletedBar("mine");
  assert.deepEqual([bar.bar().words, bar.bar().word], [[null, null], say("deletedHere")]);
  bar.done();
  page.visit();
  page.render();
  assert.deepEqual(page.ids(), ["theirs"], "It leaves on the next visit");

  line("theirs").bar.start!.onPress();
  await settleUI();
  page.render();
  assert.deepEqual(page.said.pop(), ["peopleRemoved.restoredToast:Zahra", "success"]);
  assert.deepEqual(
    line("theirs").bar.words,
    [say("openTally"), null],
    "The way to the tally is open at once",
  );
  page.hooks.unmount();

  // Who may only look gets one line instead of buttons that refuse.
  const looking = open(locale, dayBook(rows), { canEdit: false, canDelete: false });
  looking.tap("mine");
  assert.ok(!looking.line("mine").bar.start && !looking.line("mine").bar.end);
  assert.equal(looking.line("mine").reasons.length, 2);
  looking.hooks.unmount();
}

async function checkDeleting() {
  const rent = transaction("rent");
  const rows = [
    movement("early", { occurredAt: at(15) }),
    own(rent, { occurredAt: at(11) }),
    movement("late", { occurredAt: at(9) }),
  ];
  const page = open("en", dayBook(rows));
  const { state, line } = page;
  const remove = async () => {
    page.tap("rent");
    const { book, original, close } = page.editor().props;
    const work = book.remove(original);
    page.render();
    assert.ok(line("rent").struck, "Struck through before the book was read again");
    await work.catch(() => {});
    close();
    await settleUI();
    page.render();
  };
  state.remove = async () => {
    throw new Error("changed");
  };
  await remove();
  assert.equal(line("rent").struck, false, "Nothing was deleted, so nothing looks like it");

  const undo = { token: { groupId: "g1" }, until: Date.now() + 9000 };
  state.remove = async () => undo;
  await remove();
  state.data = state.shown = dayBook(rows.filter((row) => row.id !== "rent"));
  page.render();
  assert.deepEqual(page.ids(), ["early", "rent", "late"], "In its old place, by its time");
  assert.equal(line("rent").opens, null);
  assert.equal(line("rent").deletedBar!.line.undo, undo);
  const bar = page.drawDeletedBar("rent");
  assert.deepEqual([bar.bar().words, bar.bar().word], [["Undo", null], "Deleted"]);
  bar.bar().start!.onPress();
  bar.again();
  assert.ok(bar.bar().start!.busy);
  await settleUI();
  assert.deepEqual(page.undone, [undo]);
  bar.done();
  page.render();
  assert.ok(page.ids().includes("rent") && !line("rent").struck, "Back before the next reading");
  state.data = state.shown = dayBook(rows);
  page.render();
  assert.deepEqual(page.ids(), ["early", "rent", "late"], "And not twice after it");

  // Too late: only the word is left.
  await remove();
  state.step = "final";
  const over = page.drawDeletedBar("rent");
  assert.deepEqual([over.bar().words, over.bar().word], [[null, null], "Deleted"]);
  over.done();
  // Another day and another currency don't show this day's deleted line.
  state.data = state.shown = { ...dayBook([movement("other", { date: "2026-02-09" })], "2026-02-09") };
  page.render();
  assert.deepEqual(page.ids(), ["other"]);
  page.hooks.unmount();
}

/** The server did not let it go: the day's total counts it again, and so does the line. */
async function checkRefused(locale: LocaleCode) {
  const rent = transaction("rent");
  const rows = [
    movement("early", { occurredAt: at(15) }),
    own(rent, { occurredAt: at(11) }),
    movement("late", { name: "Zahra", customer: removed, canClassify: false, occurredAt: at(9) }),
  ];
  const others = rows.filter((row) => row.id !== "rent");
  const copy = refusedDeletionCopy[locale];
  const rights = { canDelete: true };
  const page = open(locale, dayBook(rows), rights);
  const { state, line, ids } = page;
  const reread = async (now: CashMovement[]) => {
    state.data = state.shown = dayBook(now);
    page.render();
    await settleUI();
    page.render();
  };
  const remove = async () => {
    state.status = { status: "open", until: Date.now() + 9000 };
    page.tap("rent");
    const { book, original, close } = page.editor().props;
    await book.remove(original);
    close();
    page.render();
    await reread(rows);
    assert.ok(line("rent").struck, "The book was not read again yet: that is no refusal");
    await reread(others);
    assert.ok(line("rent").struck);
    page.spoken.length = 0;
  };

  await remove();
  state.status = { status: "refused", reason: "refused" };
  await reread(rows);
  assert.deepEqual(ids(), ["early", "rent", "late"], "In its place, once");
  assert.equal(line("rent").struck, false);
  assert.equal(line("rent").deletedBar, undefined);
  assert.equal(line("rent").notice, copy.refused);
  assert.equal(line("rent").opens, "form", "It can be opened like any other line");
  assert.ok(line("rent").open, "The sentence is drawn under it");
  assert.deepEqual(page.spoken, [copy.refused], "Read out once");
  await reread(rows);
  assert.equal(line("rent").notice, copy.refused, "It stays as long as somebody looks at it");
  assert.equal(page.spoken.length, 1);

  // Deleted once more from there, and refused because the right is gone.
  await remove();
  assert.equal(line("rent").notice, undefined);
  page.book.canDelete = false;
  state.status = { status: "refused", reason: "role" };
  await reread(rows);
  assert.equal(line("rent").notice, copy.role);
  page.visit();
  page.render();
  await reread(rows);
  const later = line("rent");
  assert.deepEqual(
    [later.struck, later.notice, later.open],
    [false, undefined, false],
    "On the next visit it is a line like the others",
  );

  // The page was left before the answer came, and the time for Undo is over. It is said
  // on the next visit then.
  state.remove = async () => ({ token: { groupId: "g2" }, until: Date.now() - 1 });
  await remove();
  page.leave();
  state.status = { status: "refused", reason: "changed" };
  await reread([rows[0], own({ ...rent, mutation_id: "newer" }, { occurredAt: at(11) }), rows[2]]);
  assert.deepEqual(page.spoken, [], "Nobody is here to hear it");
  page.visit();
  page.render();
  assert.equal(line("rent").struck, false);
  // No second refresh is required when the answer arrived in the background.
  await settleUI();
  page.render();
  assert.deepEqual(ids(), ["early", "rent", "late"]);
  assert.equal(line("rent").notice, copy.changed);

  // A tally of a customer who is not in the list has no Undo, and no token to ask with.
  page.book.canDelete = true;
  page.tap("late");
  line("late").bar.end!.onPress();
  page.render();
  page.asked()!.confirm();
  await settleUI();
  page.render();
  await reread(rows);
  assert.ok(line("late").struck);
  await reread(others.slice(0, 1));
  assert.ok(line("late").struck);
  await reread(rows);
  assert.equal(line("late").struck, false);
  assert.equal(line("late").notice, copy.refused);
  assert.ok(line("late").bar.end, "With its buttons, because it was open");
  page.hooks.unmount();
}

async function checkAnswers() {
  const rows = [
    movement("a", { cash: null, kind: "lent" }),
    movement("b", { cash: true, problem: true }),
    movement("c", { cash: true }),
  ];
  const page = open("en", dayBook(rows));
  const { line, state, tap } = page;
  assert.deepEqual(page.ids(), ["b", "c"]);
  tap("c");
  const slow = deferred<void>();
  state.classify = () => slow.promise;
  line("c").question!.onAnswer(false);
  page.render();
  assert.equal(line("c").question!.answer, false);
  slow.reject(Object.assign(new Error(), { code: "changed" }));
  await settleUI();
  page.render();
  assert.equal(line("c").question!.answer, true, "A refused answer goes back");
  assert.deepEqual(page.said.pop(), [
    "This has changed since you opened it. Look at it again.",
    "error",
  ]);
  tap("b");
  assert.equal(line("b").discard!.label, "credit.discard", "An answer that was refused can go");
  line("b").discard!.onPress();
  page.render();
  assert.ok(page.find("ConfirmDialog")!.visible);
  page.hooks.unmount();
}

/** The old day stays until the new one is there. Nothing blinks in between. */
async function checkOtherDay() {
  const first = dayBook([movement("a"), movement("b", { occurredAt: at(9) })]);
  const page = open("en", first);
  const { state, tap, header, requests } = page;
  tap("a");
  header().find((n) => n.type === "TextInput")!.props.onChangeText("karim");
  page.render();
  const arrow = (label: string) =>
    header().find((n) => n.props.accessibilityLabel === label)!.props;
  arrow("Previous day").onPress();
  state.data = null;
  page.render();
  assert.equal(requests.at(-1)![1], "2026-02-09");
  assert.deepEqual(page.ids(), ["a", "b"], "The lines stay on the screen");
  assert.ok(!nodes(page.hooks.tree).some((n) => n.type === "LoadingSkeleton"));
  arrow("Previous day").onPress();
  page.render();
  assert.equal(requests.at(-1)![1], "2026-02-08", "A second tap goes a second day");
  tap("a");
  tap("a");
  assert.ok(page.line("a").question!.disabled, "Nothing is written into a day that is leaving");
  const scrolled: unknown[] = [];
  page.list().ref.current = { scrollToOffset: (to: unknown) => scrolled.push(to) };
  state.data = state.shown = dayBook([movement("a", { date: "2026-02-08" })], "2026-02-08");
  page.render();
  assert.equal(page.line("a").open, false, "Another day starts closed");
  assert.equal(header().find((n) => n.type === "TextInput")!.props.value, "");
  assert.deepEqual(scrolled, [{ offset: 0, animated: false }]);
  page.hooks.unmount();
}

/** After a tap the list moves just as far as the buttons need. */
function checkReveal() {
  const run = (reduced: boolean) => {
    const hooks = uiHooks();
    const { useOpenedLines } = compileUI("../use-opened-lines", {
      react: hooks.react,
      "./reduced-motion": { getReducedMotion: () => reduced },
    });
    const own: string[] = [];
    let lines: any;
    const render = (scope = "one") =>
      hooks.render(() => {
        lines = useOpenedLines({
          scope,
          bottomInset: 100,
          handlers: { onScrollBeginDrag: () => own.push("begin"), onScrollEndDrag: () => own.push("end") },
        });
        return { type: "View", props: {} };
      });
    render();
    const moves: any[] = [];
    lines.list.current = {
      getNativeScrollRef: () => ({ measureInWindow: (say: any) => say(0, 50, 320, 600) }),
      scrollToIndex: (to: unknown) => moves.push(to),
    };
    const at = (top: number, height: number) => ({ measureInWindow: (say: any) => say(0, top, 320, height) });
    return { hooks, render, moves, own, at, lines: () => lines };
  };
  const { hooks, render, moves, own, at, lines } = run(false);
  lines().shown("a", 3, at(500, 200));
  assert.deepEqual(moves, [], "A line that is only drawn moves nothing");
  lines().toggle("a");
  render();
  lines().shown("b", 4, at(500, 200));
  assert.deepEqual(moves, []);
  lines().shown("a", 3, at(200, 200));
  assert.deepEqual(moves, [], "The buttons are visible: the list stays");
  lines().toggle("a");
  lines().toggle("a");
  render();
  lines().toggle("c");
  render();
  lines().shown("c", 5, at(450, 200));
  assert.deepEqual(moves.pop(), { index: 5, viewPosition: 1, viewOffset: -112, animated: true });
  lines().shown("c", 5, at(450, 200));
  assert.deepEqual(moves, [], "Once, not whenever the line changes");
  lines().toggle("d");
  render();
  lines().shown("d", 6, at(450, 560));
  assert.deepEqual(moves.pop(), { index: 6, viewPosition: 0, viewOffset: 0, animated: true });

  assert.equal(lines().isScrolling(), false);
  lines().scroll.onScrollBeginDrag({});
  assert.ok(lines().isScrolling());
  lines().scroll.onScrollEndDrag({});
  lines().scroll.onMomentumScrollBegin();
  assert.ok(lines().isScrolling(), "Also while it rolls out");
  lines().scroll.onMomentumScrollEnd();
  assert.equal(lines().isScrolling(), false);
  assert.deepEqual(own, ["begin", "end"], "The dock still hears it");
  assert.ok(lines().opened.has("c"));
  render("two");
  assert.equal(lines().opened.size, 0);
  hooks.unmount();

  const still = run(true);
  still.lines().toggle("a");
  still.render();
  still.lines().shown("a", 0, still.at(600, 100));
  assert.equal(still.moves[0].animated, false, "Reduced motion jumps");
  still.hooks.unmount();
}

/** Deleting an exchange: one button, one question, and a message once it is gone. */
async function checkExchange(locale: LocaleCode) {
  const words = editWords(locale);
  const said: { text: string }[] = [];
  const open = (change: Partial<CashMovement> = {}, canCreate = true) => {
    const { hooks, runtime } = cashFixture(locale);
    const { CashExchangeEditor } = compileUI("../../components/CashExchangeEditor", {
      ...runtime,
      "../lib/calendar": { useCalendar: () => "gregorian" },
      "../lib/deletions": { sayDeleted: (message: { text: string }) => said.push(message) },
      "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "./CurrencySelector": { CurrencySelector: "Currency" },
      "./useDraftDismissal": { useDraftDismissal: () => ({ sheet: "dismissible", dismiss() {} }) },
    });
    const calls = { deleted: 0, discarded: 0, closed: 0 };
    const state = { remove: async () => {} };
    const render = () =>
      hooks.render(() =>
        CashExchangeEditor({
          day: DAY,
          currency: "AFN",
          currencies: ["AFN", "USD"],
          canCreate,
          original: movement("swap", {
            source: "exchange",
            canEditExchange: true,
            canVoidExchange: true,
            exchange: {
              kind: "exchange",
              date: DAY,
              from_currency: "AFN",
              to_currency: "USD",
              from_minor: 700000,
              to_minor: 10000,
              note: "",
              voided: false,
            },
            ...change,
          }),
          save: async () => {},
          voidExchange: async () => {
            calls.deleted++;
            await state.remove();
          },
          discard: async () => {
            calls.discarded++;
          },
          close: () => calls.closed++,
        }),
      );
    render();
    return {
      hooks,
      render,
      calls,
      state,
      bar: () => barIn(hooks.tree),
      asked: () => askedIn(hooks.tree, locale),
      texts: () => nodes(hooks.tree).map((n) => n.props.children),
      find: (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props,
    };
  };
  const form = open();
  assert.deepEqual(form.bar().words, [null, words.editText("delete")]);
  form.state.remove = async () => {
    throw Object.assign(new Error(), { code: "changed" });
  };
  form.bar().end!.onPress();
  assert.equal(form.render().props.sheet, "locked");
  assert.equal(form.asked()!.title, words.editText("deleteExchange"));
  assert.ok(form.find("Button"), "Save stays where it is behind the question");
  form.asked()!.confirm();
  await settleUI();
  form.render();
  assert.equal(form.calls.closed, 0);
  assert.ok(form.texts().includes(words.editText("changedSince")));
  assert.deepEqual(said, []);
  form.state.remove = async () => {};
  form.bar().end!.onPress();
  form.render();
  form.asked()!.confirm();
  await settleUI();
  assert.equal(form.calls.closed, 1);
  assert.deepEqual(
    said.map(({ text }) => text),
    [words.editText("exchangeDeleted")],
  );
  form.hooks.unmount();

  const stuck = open({ problem: true, canVoidExchange: false });
  assert.ok(!stuck.bar().there);
  nodes(stuck.hooks.tree)
    .find((n) => n.type === "Button" && n.props.label === "credit.discard")!
    .props.onPress();
  stuck.render();
  assert.equal(stuck.calls.discarded, 0, "Asked first");
  stuck.find("ConfirmDialog")!.onConfirm();
  await settleUI();
  assert.equal(stuck.calls.discarded, 1);
  stuck.hooks.unmount();

  for (const canCreate of [true, false]) {
    const looking = open({ canEditExchange: false, canVoidExchange: false }, canCreate);
    assert.ok(!looking.bar().there);
    const why = words.editText(canCreate ? "whyAdd" : "whyView", {
      owner: words.editText("ownerWord"),
    });
    assert.ok(looking.texts().includes(why));
    looking.hooks.unmount();
  }
}

/** What is asked, in all three languages, with the real rule for Undo. */
function checkQuestions() {
  for (const locale of ["en", "fa", "ps"] as const) {
    const asks = bookQuestions(locale);
    const words = editWords(locale);
    const read = (question: Parameters<typeof words.questionText>[0]) => {
      const text = words.questionText(question);
      assert.doesNotMatch(text.title + text.description, /\{|undefined|null/, locale);
      return { ...text, title: plain(text.title), description: plain(text.description) };
    };
    const income = transaction("i", { kind: "income", category: "", note: "Haji\nsecond line" });
    const asked = read(asks.deleteTransactionQuestion(income, canUndoTransaction(income)));
    assert.ok(asked.title.includes("800 AFN"));
    assert.ok(asked.description.includes("Haji") && !asked.description.includes("second"));
    assert.ok(asked.description.includes(plain(words.editText("cashMinus", { amount: "800 AFN" }))));
    assert.ok(asked.description.endsWith(words.editText("canUndo")));
    const bank = transaction("b", { payment_method: "bank" });
    assert.ok(!read(asks.deleteTransactionQuestion(bank, true)).description.includes("800 AFN"));
    const swap = read(
      asks.deleteExchangeQuestion({
        kind: "exchange",
        date: DAY,
        from_currency: "AFN",
        to_currency: "USD",
        from_minor: 700000,
        to_minor: 10000,
        note: "",
        voided: false,
      }),
    );
    assert.ok(swap.description.includes("7,000 AFN") && swap.description.includes("100 USD"));
    assert.ok(swap.destructive);
    const product = read(asks.removeProductQuestion({ name: "Rice" }));
    assert.ok(product.title.includes("Rice"));
    assert.equal(product.confirmLabel, words.editText("removeFromList"));
    assert.equal(product.destructive, false, "Black: it can be brought back");
    const back = read(asks.undoAdjustQuestion("+5 kg", "12 kg", DAY, "Counted"));
    assert.ok(back.description.includes("+5 kg") && back.description.includes("12 kg"));
    assert.equal(back.confirmLabel, words.editText("undoAdjust"));
    assert.equal(back.destructive, false);
  }
}

async function main() {
  checkQuestions();
  checkReveal();
  for (const locale of ["en", "fa", "ps"] as const) {
    await checkSources(locale);
    await checkLeftovers(locale);
    await checkExchange(locale);
    await checkRefused(locale);
  }
  await checkDeleting();
  await checkAnswers();
  await checkOtherDay();
  console.log(
    "Cash lines passed: sources, leftovers, deleting with Undo, refused deletions, answers, other days.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
