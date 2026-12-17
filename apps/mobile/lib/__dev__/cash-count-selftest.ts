import assert from "node:assert/strict";
import { billBookCopy } from "../bill-book-copy";
import { type CashDay, deriveCashBook } from "../cash-book-model";
import { cashChange, parseCount, previewCount, sameCountBasis } from "../cash-count";
import { cashCopy } from "../cash-copy";
import { transactionCopy } from "../transaction-copy";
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
      Platform: { OS: "android" },
      Pressable: "Pressable",
      ScrollView: "Scroll",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/cash-copy": { cashCopy },
    "../lib/cash-count": require("../cash-count"),
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-copy": { transactionCopy },
    "../lib/money": require("../money"),
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      textDir: () => ({}),
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      ltrIsolate: String,
    },
    "../lib/format": { formatDate: String },
    "../lib/i18n": { getLocale: () => locale, t: String },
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
  const button = compileUI("../../components/NewBillButton", runtime);
  const routes: unknown[] = [];
  const book = deriveCashBook(
    "USD",
    "2026-02-10",
    ["AFN", "USD"],
    ["AFN", "USD"],
    { owner: "local", canCreate: true, canEdit: true },
    [],
    [],
    [],
    false,
  );
  let data: typeof book | null = null;
  const requests: string[][] = [];
  const saved: unknown[] = [];
  const transactions = {
    vaultId: "shop",
    ready: false,
    canCreate: true,
    canAccessTransactions: true,
    loadingError: false,
    async save(input: unknown) {
      saved.push(input);
      return "bill-1";
    },
  };
  const { CashBookPage } = compileUI(
    "../../components/CashBookPage",
    {
      ...runtime,
      "expo-router": { useRouter: () => ({ push: (path: unknown) => routes.push(path) }) },
      "../lib/calendar": {},
      "../lib/cash-book": {
        useCashBook: (currency: string, date: string) => {
          requests.push([currency, date]);
          return { data, vaultId: "shop" };
        },
      },
      "../lib/currency": { getCurrentCurrencyCode: () => "USD" },
      "../lib/db-tx": {},
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "../lib/transactions": { useTransactions: () => transactions },
      "./BillEditor": { BillEditor: "BillEditor" },
      "./CalendarDayPicker": {},
      "./CashCount": {},
      "./ConfirmDialog": {},
      "./CurrencySelector": {},
      "./EmptyState": { EmptyState: "EmptyState" },
      "./FlowComparison": {},
      "./NewBillButton": button,
      "./OptionSheet": {},
      "./Toast": { useToast: () => ({}) },
      "./TransactionEditor": { TransactionEditor: "TransactionEditor" },
    },
    { setTimeout: () => 1, clearTimeout() {} },
  );
  const header = jsx("Header", {});
  const dock = 94;
  let editor: UINode | undefined;
  const content = () =>
    nodes(hooks.tree).find((n) => n.props.testID === "cash-book-content") ?? hooks.tree;
  const view = (next: typeof data) => {
    data = next;
    const tree = hooks.render(() => {
      const page = CashBookPage({ header, bottomClearance: dock });
      const day = typeof page.type === "function" ? page.type(page.props) : page;
      const nested = nodes(day).find((n) => n.type?.name === "CashEditor");
      editor = nested?.type(nested.props);
      return day;
    });
    assert.equal(content().props.children[0], header);
    return nodes(tree).filter((n) => n.type === button.NewBillButton);
  };
  assert.equal(view(null).length, 0);
  assert.equal(view({ ...book, currency: "" }).length, 0);
  const list = () => nodes(hooks.tree).find((n) => n.type === "FlatList")!.props;
  for (const blocked of [
    { ...book, canCreate: false },
    { ...book, enabled: ["AFN"] },
  ]) {
    assert.equal(view(blocked).length, 0);
    assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, dock + 20);
  }
  const actions = view(book);
  assert.equal(actions.length, 1);
  assert.ok(content().props.children.includes(actions[0]), "action floats outside the list");
  assert.equal(
    nodes(list().ListHeaderComponent).find((n) => n.props.accessibilityRole === "header")?.props
      .children,
    cashCopy[locale].records,
  );
  const renderBillButton = (props: Record<string, unknown>) => {
    const floating = button.NewBillButton(props);
    assert.equal(floating.type, button.FloatingAddButton);
    return floating.type(floating.props);
  };
  const action = renderBillButton(actions[0].props);
  const style = flattenStyle(action.props.style({ pressed: false }));
  assert.equal(action.props.accessibilityRole, "button");
  assert.equal(action.props.accessibilityLabel, billBookCopy[locale].create);
  assert.equal(style.position, "absolute");
  assert.equal(style.right, 16);
  assert.equal(style.bottom, dock + 12);
  assert.equal(style.height, 52);
  const standalone = renderBillButton({ onPress: action.props.onPress });
  assert.equal(flattenStyle(standalone.props.style({ pressed: false })).bottom, 12);
  assert.equal(style.flexDirection, locale === "en" ? "row" : "row-reverse");
  assert.equal(style.backgroundColor, "#000000");
  assert.ok(style.borderRadius >= style.height / 2);
  assert.equal(style.bottom + style.height, dock + button.NEW_BILL_CLEARANCE);
  assert.equal(
    flattenStyle(list().contentContainerStyle).paddingBottom,
    style.bottom + style.height + 20,
  );
  assert.equal(list().scrollIndicatorInsets.bottom, style.bottom + style.height);
  const press = (root: UINode, label: string) =>
    nodes(root)
      .find(
        (n) => n.type === "Pressable" && nodes(n).some((child) => child.props.children === label),
      )!
      .props.onPress();
  const renderEditor = (type: string) => {
    assert.equal(view(book).length, 0, "No second floating action under an editor");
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
  action.props.onPress();
  action.props.onPress();
  press(list().ListHeaderComponent, cashCopy[locale].cashIn);
  opening();
  transactions.ready = true;
  const bill = renderEditor("BillEditor");
  assert.equal(bill.vault, "shop");
  assert.equal(bill.initialCurrency, "USD");
  assert.equal(bill.initialDate, book.day.date);
  assert.equal(bill.original, undefined);
  assert.deepEqual(routes, [], "New bill skips the Bill book route");
  const input = { date: "2026-02-07", currency: "AFN", bill: { customer: "Walk-in" } };
  const id = await bill.book.save(input);
  assert.equal(id, "bill-1");
  assert.deepEqual(saved, [input]);
  bill.close(id, input);
  assert.equal(view(book).length, 1);
  assert.deepEqual(requests.at(-1), ["AFN", input.date]);
  assert.equal(content().props.pointerEvents, "auto");
  assert.equal(editor, undefined);
  assert.deepEqual(routes, [], "Saving stays in Cash book");

  for (const kind of ["sale", "expense"]) {
    transactions.ready = false;
    press(
      list().ListHeaderComponent,
      kind === "sale" ? cashCopy[locale].cashIn : cashCopy[locale].cashOut,
    );
    opening();
    transactions.ready = true;
    bill.close(id, input);
    const form = renderEditor("TransactionEditor");
    assert.equal(form.book, transactions);
    assert.deepEqual(form.cashEntry, { kind, date: book.day.date });
    assert.equal(form.currency, book.currency);
    assert.deepEqual(form.enabled, book.enabled);
    form.close(kind === "sale" ? { date: "2026-02-08", currency: "USD" } : undefined);
    assert.equal(view(book).length, 1);
    assert.deepEqual(requests.at(-1), ["USD", "2026-02-08"]);
  }
  action.props.onPress();
  renderEditor("BillEditor").close();
  view(book);
  assert.deepEqual(requests.at(-1), ["USD", "2026-02-08"], "Cancel preserves the day");
  for (const denied of [
    { vaultId: "other" },
    { canCreate: false },
    { canAccessTransactions: false },
    { ready: false },
    { loadingError: true },
  ]) {
    const before = { ...transactions };
    Object.assign(transactions, denied);
    action.props.onPress();
    opening()();
    Object.assign(transactions, before);
    assert.equal(view(book).length, 1);
    assert.equal(editor, undefined, "A canceled load never opens a delayed editor");
  }
  assert.deepEqual(routes, []);
  press(content(), billBookCopy[locale].title);
  press(content(), transactionCopy[locale].title);
  list()
    .renderItem({ item: { id: "bill-1", transaction: { bill: {} } } })
    .props.open();
  assert.deepEqual(routes, [
    "/bill-book",
    "/transactions",
    { pathname: "/bill-book", params: { id: "bill-1" } },
  ]);
  const original = { id: "income-1", kind: "income" };
  transactions.canCreate = false;
  list()
    .renderItem({ item: { transaction: original } })
    .props.open();
  const detail = renderEditor("TransactionEditor");
  assert.equal(detail.original, original, "Existing transactions can be viewed without creating");
  assert.equal(detail.cashEntry, undefined);
  detail.close();
  hooks.unmount();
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
    nodes(hooks.tree).find((n) => n.type === "Input" && n.props.label === label)!.props;
  assert.equal(view().props.sheet, "dismissible");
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
    "Cash book passed for bill actions, opening, carry, actual, inferred opening and safe edits.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
