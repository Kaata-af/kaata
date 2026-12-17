import assert from "node:assert/strict";
import { billBookCopy } from "../bill-book-copy";
import { type CashDay, deriveCashBook } from "../cash-book-model";
import { cashChange, parseCount, previewCount, sameCountBasis } from "../cash-count";
import { cashCopy } from "../cash-copy";
import { transactionCopy } from "../transaction-copy";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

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
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
  };
  return { hooks, runtime };
}

function checkPage(locale: keyof typeof cashCopy) {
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
  const { CashBookPage } = compileUI(
    "../../components/CashBookPage",
    {
      ...runtime,
      "expo-router": { useRouter: () => ({ push: (path: unknown) => routes.push(path) }) },
      "../lib/calendar": {},
      "../lib/cash-book": { useCashBook: () => ({ data }) },
      "../lib/currency": { getCurrentCurrencyCode: () => "AFN" },
      "../lib/db-tx": {},
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "../lib/transactions": {},
      "./CalendarDayPicker": {},
      "./CashCount": {},
      "./ConfirmDialog": {},
      "./CurrencySelector": {},
      "./EmptyState": { EmptyState: "EmptyState" },
      "./FlowComparison": {},
      "./NewBillButton": button,
      "./OptionSheet": {},
      "./Toast": { useToast: () => ({}) },
      "./TransactionEditor": {},
    },
    { setTimeout: () => 1, clearTimeout() {} },
  );
  const header = jsx("Header", {});
  const dock = 94;
  const view = (next: typeof data) => {
    data = next;
    const tree = hooks.render(() => {
      const page = CashBookPage({ header, bottomClearance: dock });
      return typeof page.type === "function" ? page.type(page.props) : page;
    });
    assert.equal(tree.props.children[0], header);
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
  assert.ok(hooks.tree.props.children.includes(actions[0]), "action floats outside the list");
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
  action.props.onPress();
  assert.deepEqual(routes, [
    { pathname: "/bill-book", params: { new: "1", currency: "USD", date: book.day.date } },
  ]);
  hooks.unmount();
}

async function checkModal(locale: keyof typeof cashCopy) {
  const { hooks, runtime } = fixture(locale);
  const c = cashCopy[locale];
  const { CashCount } = compileUI("../../components/CashCount", runtime);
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
  view();
  assert.equal(button("entry.save").disabled, true);
  field(c.counted).onChangeText("۶۵۶۰");
  view();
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
    checkPage(locale);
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
