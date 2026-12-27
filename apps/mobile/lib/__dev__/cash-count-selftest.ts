import assert from "node:assert/strict";
import { billNumber } from "../bill-book";
import { billBookCopy } from "../bill-book-copy";
import { type CashDay, deriveCashBook } from "../cash-book-model";
import { cashChange, parseCount, previewCount, sameCountBasis } from "../cash-count";
import { cashCopy } from "../cash-copy";
import { colors } from "../colors";
import { transactionCopy } from "../transaction-copy";
import type { BookTransaction } from "../transaction-model";
import { transactionTime } from "../transaction-view";
import {
  compileUI,
  deferred,
  flattenStyle,
  jsx,
  nodes,
  settleUI,
  uiHooks,
  type UINode,
} from "./ui-fixture";

const base: CashDay = {
  ...deriveCashBook(
    "AFN",
    "2026-12-17",
    ["AFN"],
    ["AFN"],
    { owner: "local", canCreate: true, canEdit: true },
    [],
    [],
    [],
    false,
  ).day,
  income: 240000n,
  received: 160000n,
  spent: 44000n,
  lent: 200000n,
};
assert.equal(cashChange(base), 156000n);
assert.deepEqual(previewCount(base, 500000, 651000), {
  net: 156000n,
  expected: 656000n,
  difference: -5000n,
  inferred: null,
});
assert.equal(previewCount(base, 500000, 670000).difference, 14000n);
assert.equal(previewCount(base, 500000, 656000).difference, 0n);
assert.equal(previewCount(base, 0, 0).difference, -156000n);
assert.deepEqual(previewCount(base, null, 656000), {
  net: 156000n,
  expected: null,
  difference: null,
  inferred: 500000n,
});
assert.equal(previewCount(base, null, 0).inferred, -156000n);
assert.equal(
  previewCount({ ...base, noBaseline: false, carry: 450000n }, null, 656000).difference,
  50000n,
);
assert.equal(
  previewCount({ ...base, noBaseline: false, carry: 450000n }, 0, 656000).expected,
  156000n,
);
assert.equal(previewCount({ ...base, carry: 123n }, null, 656000).inferred, 500000n);
assert.equal(
  previewCount({ ...base, received: 9007199254740993n }, 0, 0).difference,
  -9007199254736993n,
);
assert.equal(sameCountBasis(base, { ...base, income: 1n }), false);
assert.equal(sameCountBasis(base, { ...base, token: "newer" }), false);
for (const value of ["0", "۰", "٠٫٠٠", ".00", "0,0"]) assert.equal(parseCount(value), 0);
assert.equal(parseCount("   "), null);
assert.equal(parseCount("٢٩٫٥٠"), 2950);
assert.equal(parseCount("۰٫۲۹"), 29);
assert.equal(parseCount("9999999999.99"), 999999999999);
for (const bad of ["-1", "-0", "1e2", "1.001", "00.000", "0,000", "10000000000", "NaN", "x"])
  assert.equal(parseCount(bad), undefined);

function fixture(locale: keyof typeof cashCopy) {
  const hooks = uiHooks();
  const runtime = {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      ActivityIndicator: "ActivityIndicator",
      AppState: { addEventListener: () => ({ remove() {} }) },
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "Avoid",
      Platform: { OS: "android", select: (styles: { android?: object }) => styles.android },
      Pressable: "Pressable",
      ScrollView: "Scroll",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/cash-copy": { cashCopy },
    "../lib/cash-count": require("../cash-count"),
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-copy": { transactionCopy },
    "../lib/money": require("../money"),
    "../lib/colors": { colors },
    "../lib/currency": {
      getCurrencyLabel: (code: string) => code,
      amountLabelWithCurrency: (label: string, currency: string) => `${label} (${currency})`,
      hasCurrencyChoice: (currency: string, codes: string[]) =>
        codes.some((code) => code !== currency),
      getCurrentCurrencyCode: () => "USD",
    },
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      textDir: () => ({}),
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      trackingSafe: (rtl: boolean) => (rtl ? { letterSpacing: 0 } : null),
      ltrIsolate: String,
    },
    "../lib/format": { formatDate: String, formatTime: String },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/fonts": {
      fonts: { sansSemi: "Semi" },
      sansLineHeight: (_: number, height: number) => height,
    },
    "../lib/tokens": compileUI("../tokens", {
      "./fonts": { fonts: {}, monoLineHeight: Number, sansLineHeight: Number },
    }),
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "Input", LTR_INPUT: {} },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./PageSheet": {
      SheetKeyboardAvoidingView: "Avoid",
      SheetScrollView: "ScrollView",
      SheetFlatList: "FlatList",
    },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
  };
  return { hooks, runtime };
}

async function checkPage(locale: keyof typeof cashCopy) {
  const { hooks, runtime } = fixture(locale);
  const c = cashCopy[locale];
  const routes: unknown[] = [];
  const legacy: BookTransaction = {
    id: "legacy",
    kind: "income",
    currency: "USD",
    amount_minor: 3500,
    date: "2026-02-10",
    category: "Rent",
    note: "",
    deleted: false,
    revision: 1,
    mutation_id: "saved",
    status: "saved",
  };
  const expense: BookTransaction = {
    ...legacy,
    id: "expense",
    kind: "expense",
    category: "Paper",
    note: "Delivery",
    payment_method: "cash",
  };
  const bill: BookTransaction = {
    ...legacy,
    id: "face1234-5678-4321-abcd-000000000001",
    amount_minor: 200000,
    payment_method: "cash",
    kind: "sale",
    bill: {
      customer: "Farah",
      items: [{ name: "Rice", unit_minor: 200000, qty_milli: 1000 }],
      paid_minor: 125000,
      discount_minor: 0,
    },
  };
  const book = deriveCashBook(
    "USD",
    "2026-02-10",
    ["AFN", "USD"],
    ["AFN", "USD"],
    { owner: "local", canCreate: true, canEdit: true },
    [],
    [
      {
        source: "private",
        id: "cef07896-ca12-4030-8ffa-000000000002",
        name: "Samir",
        currency: "USD",
        occurred_at_ms: transactionTime(legacy.date),
        amount_minor: 6500,
        direction: "out",
        method: null,
        pending: 0,
      },
    ],
    [legacy, expense, bill],
    false,
  );
  book.history = [{ ...base, date: "2026-02-09", explicitOpening: 500000, counted: 651000 }];
  let data: typeof book | null = null;
  const requests: string[][] = [];
  const marks: unknown[][] = [];
  const transactions = {
    vaultId: "shop",
    rows: [],
    ready: false,
    canCreate: true,
    canAccessTransactions: true,
    unavailable: false,
    loadingError: false,
  };
  const entryActions = compileUI("../../components/EntryActionPair", runtime);
  const cashJsx = (type: any, props: any) =>
    type === entryActions.EntryActionPair ? type(props) : jsx(type, props);
  const { CashBookPage } = compileUI(
    "../../components/CashBookPage",
    {
      ...runtime,
      "react/jsx-runtime": { jsx: cashJsx, jsxs: cashJsx, Fragment: "Fragment" },
      "expo-router": { useRouter: () => ({ push: (path: unknown) => routes.push(path) }) },
      "../lib/bill-book": { billNumber },
      "../lib/search": require("../search"),
      "../lib/calendar": { useCalendar: () => "gregorian" },
      "../lib/cash-book": {
        useCashBook: (currency: string, date: string) => {
          requests.push([currency, date]);
          return {
            data,
            vaultId: "shop",
            syncFailed: false,
            classify: async (...args: unknown[]) => marks.push(args),
          };
        },
      },
      "../lib/db-tx": {},
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
      "./CashCount": { CashCount: "CashCount", CashLine: "CashLine", Difference: "Difference" },
      "./CashExchangeEditor": { CashExchangeEditor: "CashExchangeEditor" },
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "./CurrencySelector": { CurrencySelector: "Currency" },
      "./EmptyState": { EmptyState: "EmptyState" },
      "./EntryActionPair": entryActions,
      "./FlowComparison": { FlowComparison: "Flow" },
      "./OtherCurrencies": { OtherCurrencies: "OtherCurrencies" },
      "./OptionSheet": { OptionSheet: "OptionSheet" },
      "./Toast": { useToast: () => ({}) },
      "./TransactionEditor": { TransactionEditor: "TransactionEditor" },
    },
    { setTimeout: () => 1, clearTimeout() {} },
  );
  let dock = 94;
  let locked = false;
  const onEditorChange = (open: boolean) => {
    locked = open;
  };
  let editor: UINode | undefined;
  let history: UINode | undefined;
  const content = () =>
    nodes(hooks.tree).find((n) => n.props.testID === "cash-book-content") ?? hooks.tree;
  const view = (next: typeof data) => {
    data = next;
    const tree = hooks.render(() => {
      const page = CashBookPage({ book: transactions, bottomClearance: dock, onEditorChange });
      const day = typeof page.type === "function" ? page.type(page.props) : page;
      const nested = nodes(day).find((n) => n.type?.name === "CashEditor");
      editor = nested?.type(nested.props);
      const archive = nodes(day).find((n) => n.type?.name === "CashHistory");
      history = archive?.type(archive.props);
      return day;
    });
    assert.ok(!nodes(tree).some((n) => n.type === "Header"));
    return nodes(tree).filter((n) => n.props.testID?.startsWith("cash-action-"));
  };
  assert.equal(view(null).length, 0);
  assert.equal(nodes(hooks.tree).find((n) => n.type === "LoadingSkeleton")?.props.variant, "books");
  assert.equal(view({ ...book, currency: "" }).length, 0);
  assert.ok(nodes(hooks.tree).some((n) => n.props.title === c.noCurrency));
  const list = () => nodes(hooks.tree).find((n) => n.type === "FlatList")!.props;
  for (const blocked of [
    { ...book, canCreate: false },
    { ...book, enabled: ["AFN"] },
  ]) {
    assert.equal(view(blocked).length, 0);
    assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, dock + 20);
  }
  const header = () => nodes(list().ListHeaderComponent);
  view({ ...book, currencies: ["USD"], enabled: ["USD"] });
  assert.ok(!header().some((n) => n.type === "Currency"));
  assert.ok(header().some((n) => n.props.children === `${c.net} (USD)`));
  const action = (kind: "income" | "expense") =>
    nodes(content()).find((n) => n.props.testID === "cash-action-" + kind)!.props;
  const actions = view(book);
  assert.deepEqual(
    actions.map((node) => node.props.testID),
    ["cash-action-income", "cash-action-expense"],
  );
  assert.deepEqual(header().find((n) => n.type === "Currency")!.props.allowedCurrencies, [
    "AFN",
    "USD",
  ]);
  assert.equal(
    flattenStyle(list().contentContainerStyle).paddingTop,
    runtime["../lib/tokens"].space.md,
    "Leave space between the Books divider and the date and currency controls",
  );
  assert.equal(
    header().find((n) => n.props.accessibilityRole === "header")?.props.children,
    c.records,
  );
  const buttons = () => content().props.children.find((n: UINode) => n?.type === "View");
  const pair = flattenStyle(buttons().props.style);
  assert.equal(pair.position, "absolute");
  assert.equal(pair.flexDirection, "row", "Cash in stays physical left in every locale");
  assert.equal(pair.bottom, dock + 12);
  for (const kind of ["income", "expense"] as const) {
    const button = action(kind);
    assert.equal(button.accessibilityRole, "button");
    const income = kind === "income";
    const elements = nodes(button.children);
    const label = elements.find((node) => node.type === "Text")!.props;
    assert.equal(label.children, income ? c.cashIn : c.cashOut);
    assert.equal(flattenStyle(label.style).letterSpacing, locale === "en" ? 0.2 : 0);
    assert.equal(
      elements.find((node) => node.type === "Icon")!.props.name,
      income ? "arrow-down-outline" : "arrow-up-outline",
    );
    const style = flattenStyle(button.style({ pressed: false }));
    assert.equal(style.backgroundColor, income ? colors.entryActionReceived : colors.payBg);
    assert.equal(list().scrollIndicatorInsets.bottom, pair.bottom + style.minHeight);
    assert.equal(
      flattenStyle(list().contentContainerStyle).paddingBottom,
      pair.bottom + style.minHeight + 20,
    );
  }
  buttons().props.onLayout({ nativeEvent: { layout: { height: 82 } } });
  view(book);
  assert.equal(
    list().scrollIndicatorInsets.bottom,
    pair.bottom + 82,
    "Larger actions clear the list",
  );
  buttons().props.onLayout({
    nativeEvent: { layout: { height: entryActions.ENTRY_ACTION_HEIGHT } },
  });
  dock = 0;
  view(book);
  assert.equal(flattenStyle(buttons().props.style).bottom, 12, "Controls follow the changing dock");
  assert.equal(list().scrollIndicatorInsets.bottom, 12 + entryActions.ENTRY_ACTION_HEIGHT);
  const renderEditor = (type: string) => {
    assert.deepEqual(
      view(book).map((node) => node.props.testID),
      ["cash-action-income", "cash-action-expense"],
      "The cash actions stay mounted behind the editor",
    );
    assert.equal(flattenStyle(buttons().props.style).bottom, 12);
    assert.equal(locked, true);
    assert.equal(content().props.pointerEvents, "none");
    assert.ok(content().props.accessibilityElementsHidden);
    assert.equal(content().props.importantForAccessibility, "no-hide-descendants");
    assert.equal(editor?.type, type);
    return editor!.props;
  };
  const opening = () => {
    const props = renderEditor("View");
    assert.equal(props.testID, "cash-editor-opening");
    assert.ok(props.accessibilityViewIsModal);
    assert.ok(
      !nodes(editor).some((n) => n.type === "Modal"),
      "Loading never opens a second native modal",
    );
    return nodes(editor).find((n) => n.type === "Button")!.props.onPress;
  };
  let staleClose: ((saved: { date: string; currency: string }) => void) | undefined;
  for (const kind of ["income", "expense"] as const) {
    const other = kind === "income" ? "expense" : "income";
    transactions.ready = false;
    action(kind).onPress();
    action(other).onPress();
    opening();
    transactions.ready = true;
    staleClose?.({ date: "2020-03-01", currency: "USD" });
    const form = renderEditor("TransactionEditor");
    assert.equal(form.book, transactions);
    assert.deepEqual(form.cashEntry, { kind, date: book.day.date });
    assert.equal(form.currency, book.currency);
    assert.deepEqual(form.enabled, book.enabled);
    action(other).onPress();
    assert.equal(
      renderEditor("TransactionEditor").cashEntry.kind,
      kind,
      "An action behind the open form cannot replace it",
    );
    staleClose = form.close;
    form.close(kind === "income" ? { date: "2026-02-08", currency: "AFN" } : undefined);
    assert.equal(view(book).length, 2);
    assert.equal(content().props.pointerEvents, "auto");
    assert.equal(locked, false);
    assert.deepEqual(
      requests.at(-1),
      ["AFN", "2026-02-08"],
      "Saving selects the day. Cancel and stale callbacks preserve it.",
    );
  }
  for (const denied of [
    { vaultId: "other" },
    { canCreate: false },
    { canAccessTransactions: false },
    { unavailable: true },
    { ready: false },
    { loadingError: true },
  ]) {
    const before = { ...transactions };
    Object.assign(transactions, denied);
    action("income").onPress();
    opening()();
    Object.assign(transactions, before);
    assert.equal(view(book).length, 2);
    assert.equal(editor, undefined, "A canceled load never opens a delayed editor");
    assert.equal(locked, false);
  }
  assert.deepEqual(routes, []);
  const press = (label: string) =>
    header()
      .find(
        (n) => n.type === "Pressable" && nodes(n).some((child) => child.props.children === label),
      )!
      .props.onPress();
  const modal = (type: string) => nodes(hooks.tree).find((n) => n.type === type)!.props;
  const flow = header().find((n) => n.type === "Flow")!.props;
  assert.deepEqual(
    [flow.incoming, flow.outgoing],
    [125000n, 3500n],
    "Only the paid part of a bill counts",
  );
  header()
    .find((n) => n.props.accessibilityState?.expanded === false)!
    .props.onPress();
  view(book);
  assert.deepEqual(
    header()
      .filter((n) => n.type === "CashLine")
      .map((n) => n.props.value),
    [125000n, -3500n, 200000n],
  );
  press(c.setOpening);
  view(book);
  assert.equal(modal("CashCount").firstField, "opening");
  assert.equal(locked, true);
  modal("CashCount").close();
  view(book);
  header()
    .find((n) => n.type === "Button" && n.props.label === c.count)!
    .props.onPress();
  view(book);
  assert.equal(modal("CashCount").firstField, "counted");
  assert.equal(modal("CashCount").warning, true, "Unclassified entries make the count tentative");
  view({ ...book, canSave: false });
  assert.equal(locked, false, "Losing write access during a count releases the swipe lock");
  view(book);
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "CashCount"), "A closed count stays closed");
  assert.equal(locked, false);
  press(c.history);
  view(book);
  assert.equal(locked, true);
  const historyList = nodes(history).find((n) => n.type === "FlatList")!.props;
  assert.equal(historyList.data, book.history);
  const previous = historyList.renderItem({ item: book.history[0] });
  assert.equal(nodes(previous).find((n) => n.type === "Difference")!.props.value, -5000n);
  previous.props.onPress();
  view(book);
  assert.equal(locked, false);
  assert.deepEqual(requests.at(-1), ["USD", "2026-02-09"]);
  const ids = () => list().data.map((item: { id: string }) => item.id);
  const search = (query: string) => {
    const field = header().find((n) => n.type === "TextInput")!.props;
    assert.equal(field.accessibilityLabel, c.search);
    field.onChangeText(query);
    view(book);
    return ids();
  };
  const row = (id: string) => {
    const item = list().data.find((entry: { id: string }) => entry.id === id);
    const entry = list().renderItem({ item });
    return entry.type(entry.props);
  };
  assert.deepEqual(ids(), [expense.id, bill.id]);
  assert.ok(nodes(row(expense.id)).some((n) => n.props.children === "Paper"));
  assert.deepEqual(search("paper"), [expense.id]);
  assert.deepEqual(search("DELIVERY"), [expense.id]);
  assert.deepEqual(search("1,250"), [bill.id]);
  assert.deepEqual(search(billNumber(bill.id)), [bill.id]);
  assert.ok(
    nodes(row(bill.id)).some((n) => String(n.props.children).includes(billBookCopy[locale].bill)),
  );
  row(bill.id).props.onPress();
  assert.deepEqual(routes, [{ pathname: "/bill-book", params: { id: bill.id } }]);
  press(c.review + " (2)");
  view(book);
  const customer = book.rows.find((r) => r.source === "private")!;
  assert.deepEqual(
    ids(),
    [customer.id, legacy.id],
    "Review keeps separate, searchable legacy entries",
  );
  assert.deepEqual(search("samir"), [customer.id]);
  assert.deepEqual(search("rent"), [legacy.id]);
  search("");
  for (const movement of [customer, book.rows.find((r) => r.id === legacy.id)!]) {
    row(movement.id).props.onPress();
    view(book);
    const sheet = modal("OptionSheet");
    assert.ok(sheet.visible && locked);
    assert.equal(sheet.options[0].label, movement === customer ? c.markOut : c.markIn);
    sheet.onSelect(movement === customer ? "other" : "cash");
    await settleUI();
    view(book);
    assert.equal(locked, false);
    assert.deepEqual(marks.at(-1), [movement, movement !== customer]);
  }
  press(c.records);
  transactions.canCreate = false;
  view(book);
  row(expense.id).props.onPress();
  const detail = renderEditor("TransactionEditor");
  assert.equal(detail.original, expense, "Existing transactions can be viewed without creating");
  assert.equal(detail.cashEntry, undefined);
  detail.close();
  view(book);
  assert.equal(locked, false);
  row(expense.id).props.onPress();
  const leaving = renderEditor("TransactionEditor");
  hooks.unmount();
  assert.equal(locked, false, "Leaving the page releases the swipe lock");
  leaving.close({ date: "2026-01-01", currency: "AFN" });
  assert.equal(hooks.lateWrites, 0, "A late editor completion cannot select another day");
}

async function checkModal(locale: keyof typeof cashCopy) {
  const { hooks, runtime } = fixture(locale);
  const c = cashCopy[locale];
  const { CashCount } = compileUI("../../components/CashCount", {
    ...runtime,
    "./useDraftDismissal": compileUI("../../components/useDraftDismissal", {
      ...runtime,
      "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    }),
  });
  const pending = deferred<void>();
  let closed = 0;
  const saves: unknown[][] = [];
  let day = { ...base };
  const view = () =>
    hooks.render(() =>
      CashCount({
        day,
        currency: "AFN",
        warning: false,
        firstField: "counted",
        close: () => closed++,
        save: async (...args: unknown[]) => {
          saves.push(args);
          await pending.promise;
        },
      }),
    );
  const button = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Button" && n.props.label === label)!.props;
  const field = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === "Input" && n.props.label === `${label} (AFN)`)!.props;
  assert.equal(view().props.sheet, "dismissible");
  const focused: string[] = [];
  field(c.opening).ref.current = { focus: () => focused.push("opening") };
  field(c.counted).ref.current = { focus: () => focused.push("counted") };
  assert.equal(field(c.counted).autoFocus, undefined);
  hooks.tree.props.onShow();
  assert.deepEqual(focused, ["counted"], "The calculator opens after the parent sheet presents");
  assert.equal(button("entry.save").disabled, true);
  field(c.counted).onChangeText("۶۵۶۰");
  const edited = view();
  assert.equal(edited.props.sheet, "guarded");
  edited.props.onRequestClose();
  assert.equal(view().props.sheet, "locked");
  const confirm = nodes(hooks.tree).find((n) => n.type === "ConfirmDialog")!.props;
  assert.ok(confirm.visible && confirm.destructive);
  confirm.onCancel();
  assert.equal(view().props.sheet, "guarded");
  assert.equal(field(c.counted).value, "۶۵۶۰");
  assert.equal(closed, 0);
  assert.ok(button(c.useOpening));
  assert.equal(field(c.opening).value, "", "reverse calculation must be opt-in");
  button(c.useOpening).onPress();
  view();
  assert.equal(field(c.opening).value, "5000");
  field(c.counted).onChangeText("-10");
  view();
  assert.equal(button("entry.save").disabled, true);
  field(c.counted).onChangeText("6510");
  view();
  const initial = day;
  day = { ...initial, lent: 0n };
  view();
  assert.equal(button("entry.save").disabled, true);
  await button("entry.save").onPress();
  assert.equal(saves.length, 0);
  day = initial;
  view();
  const save = button("entry.save").onPress;
  const work = save();
  void save();
  assert.deepEqual(saves, [[500000, 651000, initial]]);
  assert.equal(closed, 0);
  pending.resolve();
  await work;
  await settleUI();
  assert.equal(closed, 1);
  hooks.unmount();
}
async function main() {
  for (const locale of ["en", "fa", "ps"] as const) {
    await checkPage(locale);
    await checkModal(locale);
  }
  console.log(
    "Cash book passed for pinned cash actions, history, review, opening, actual, inferred opening and safe edits.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
