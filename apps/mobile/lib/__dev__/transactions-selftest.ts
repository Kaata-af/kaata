// In-memory SQLite + simulated two-phone responses. No Expo app or live account.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";
import { Mutex } from "../util/mutex";
import * as model from "../transaction-model";
import * as inventory from "../inventory-model";
import * as grants from "../transaction-access";
import * as inventoryState from "../inventory-state";
import { profitCopy } from "../profit-copy";
import { transactionCopy } from "../transaction-copy";
import {
  formatTransactionAmount,
  transactionDay,
  transactionSearch,
  transactionTime,
  transactionTotals,
} from "../transaction-view";

const sale: model.TransactionInput = {
  kind: "sale",
  amount_minor: 29,
  currency: "AFN",
  category: "Food",
  date: "2024-02-29",
  note: "Bread",
};
const example: model.BookTransaction = {
  ...sale,
  deleted: false,
  id: randomUUID(),
  revision: 1,
  mutation_id: randomUUID(),
  status: "saved",
};
const stockLine = { product_id: randomUUID(), qty_milli: 1000, unit_minor: 29 };
const receipt: model.BookTransaction = {
  ...example,
  id: randomUUID(),
  category: "Bill only",
  stock: [stockLine],
  bill: {
    customer: "Samira",
    items: [{ name: "Tea", ...stockLine }],
    discount_minor: 0,
    paid_minor: 0,
  },
};
const hasCurrencyChoice = (currency: string, codes: string[]) =>
  codes.some((code) => code !== currency);

async function checkTransactionsPage(embedded: boolean, locale: "en" | "fa" | "ps") {
  const hooks = uiHooks();
  const copy = transactionCopy[locale];
  const trade: model.BookTransaction = {
    ...example,
    id: randomUUID(),
    kind: "purchase",
    stock: [stockLine],
    payment_method: "bank",
    revision: 2,
  };
  const blockedBill: model.BookTransaction = {
    ...receipt,
    id: randomUUID(),
    currency: "USD",
    status: "blocked",
  };
  const book = {
    vaultId: "shop",
    ready: true,
    canAccessTransactions: true,
    canCreate: true,
    syncFailed: false,
    syncWarning: false,
    loadingError: false,
    rows: [example, receipt, blockedBill, trade],
    // The tea in the bill cost 20.
    costs: new Map([[stockLine.product_id, { currency: "AFN", cost_minor: 20 }]]) as Map<
      string,
      { currency: string; cost_minor: number }
    > | null,
    commissions: [] as unknown[],
    canReadInventory: true,
    refresh: async () => {},
  };
  const rtl = locale !== "en";
  const android = locale === "ps";
  let dismissed = 0;
  let back = "";
  let recurringDestination: unknown;
  let clearance = 92;
  const sheets: boolean[] = [];
  const onEditorChange = (open: boolean) => sheets.push(open);
  const screen = compileUI("../../app/transactions", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Platform: { OS: android ? "android" : "ios" },
      useWindowDimensions: () => ({ width: android ? 320 : 390, fontScale: 1 }),
      AppState: { addEventListener: () => ({ remove() {} }) },
      StyleSheet: { create: (s: unknown) => s },
      Keyboard: { dismiss: () => dismissed++ },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      FlatList: "FlatList",
      View: "View",
      Text: "Text",
      TextInput: "TextInput",
      Pressable: "Pressable",
      ActivityIndicator: "Spinner",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useRouter: () => ({
        canGoBack: () => true,
        back: () => (back = "back"),
        replace: (path: string) => (back = path),
        push: (destination: unknown) => { recurringDestination = destination; },
      }),
    },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../components/FlowComparison": { FlowComparison: "Flow" },
    "../components/OtherCurrencies": { OtherCurrencies: "OtherCurrencies" },
    "../components/Button": { Button: "Button" },
    "../components/CurrencySelector": { CurrencySelector: "Currency" },
    "../components/EmptyState": { EmptyState: "EmptyState" },
    "../components/NewBillButton": { FloatingAddButton: "FloatingAdd", FLOATING_ADD_CLEARANCE: 64 },
    "../components/OptionSheet": { OptionSheet: "Sheet" },
    "../components/ProfitDetails": { ProfitDetails: "Profit" },
    "../lib/profit": require("../profit"),
    "../lib/profit-copy": require("../profit-copy"),
    "../components/TransactionDates": { TransactionDates: "Dates" },
    "../components/TransactionEditor": { TransactionEditor: "Editor" },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/colors": require("../colors"),
    "../lib/currency": {
      getCurrencyLabel: (code: string) => code,
      amountLabelWithCurrency: (label: string, currency: string) => `${label} (${currency})`,
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async () => ["AFN"],
      hasCurrencyChoice,
    },
    "../lib/db-tx": { getAccountIdSync: () => "account" },
    "../lib/direction": {
      useIsRTL: () => rtl,
      rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
      textDir: (r: boolean) => ({ textAlign: r ? "right" : "left" }),
      ltrIsolate: String,
    },
    "../lib/format": { formatDate: String },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/ledger-events": { useLedgerRefresh: () => {} },
    "../lib/recurring-copy": require("../recurring-copy"),
    "../lib/tally-date-filter": require("../tally-date-filter"),
    "../lib/tokens": { radius: {}, space: { lg: 16 }, TOUCH_MIN: 44, typography: {} },
    "../lib/transaction-copy": { transactionCopy },
    "../lib/transactions": {
      useTransactions: () => {
        assert.ok(!embedded, "The shared tab reuses its parent's subscription");
        return book;
      },
    },
    "../lib/transaction-view": require("../transaction-view"),
  });
  function expand(node: any): any {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return jsx(node.type, { ...node.props, children: expand(node.props.children) });
  }
  const render = () =>
    hooks.render(() =>
      expand(
        embedded
          ? screen.TransactionSection({
              book,
              embedded,
              bottomClearance: clearance,
              onEditorChange,
            })
          : screen.default(),
      ),
    );
  const get = (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props;
  const create = () =>
    nodes(hooks.tree).filter(
      (n) => n.props.label === copy.create || n.props.accessibilityLabel === copy.create,
    );
  const list = () => get("FlatList")!;
  const controls = () => nodes(expand(list().ListHeaderComponent));
  try {
    render();
    assert.equal(create().length, 0, "Wait for enabled currencies before allowing entry");
    await settleUI();
    render();
    assert.equal(!!get("SafeAreaView"), !embedded);
    assert.equal(!!get("Header"), !embedded);
    if (embedded) {
      assert.ok(!nodes(hooks.tree).some((n) => n.props.accessibilityRole === "header"));
      assert.equal(get("FloatingAdd")!.label, copy.create);
      assert.equal(get("FloatingAdd")!.bottomClearance, clearance);
    } else {
      assert.equal(get("Header")!.title, copy.title);
      get("Header")!.onBack();
      assert.equal(back, "back");
      assert.equal(get("Button")!.label, copy.create);
    }
    assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, embedded ? 172 : 16);
    assert.equal(list().scrollIndicatorInsets.bottom, embedded ? 156 : 0);
    assert.equal(list().automaticallyAdjustKeyboardInsets, true);
    assert.equal(get("KeyboardAvoidingView")!.enabled, android);
    assert.equal(create().length, 1, "One create action in either layout");
    assert.ok(controls().some((n) => n.type === "Dates"));
    const repeatButton = controls().find((n) => n.props.icon === "repeat-outline");
    assert.ok(repeatButton);
    repeatButton.props.onPress();
    assert.deepEqual(recurringDestination, { pathname: "/recurring", params: { kind: "transaction" } });
    book.syncFailed = true;
    render();
    assert.ok(!controls().some((n) => n.props.children === copy.syncFailed));
    book.syncWarning = true;
    render();
    assert.ok(controls().some((n) => n.props.children === copy.syncFailed));
    book.syncWarning = false;
    book.loadingError = true;
    render();
    assert.ok(controls().some((n) => n.props.children === copy.failed));
    book.loadingError = false;
    book.syncFailed = false;
    render();
    assert.deepEqual(list().data, [trade, example], "Stock trades stay, itemized bills do not");
    const totals = controls().find((n) => n.type === "Flow")!.props;
    assert.deepEqual([totals.incoming, totals.outgoing], [58n, 29n], "Bills count in the totals");
    const earned = () => controls().find((n) => n.type === "Profit")?.props.profit;
    assert.equal(earned().profit, 38n, "Goods bought for stock are no loss, goods sold cost 20");
    assert.equal(earned().stocked, 29n);
    // USD has only a bill that was not accepted.
    assert.ok(!controls().some((n) => n.type === "Currency"));
    assert.ok(controls().some((n) => n.props.children === `${profitCopy[locale].profit} (AFN)`));
    assert.ok(controls().some((n) => n.props.children === copy.withBills));
    book.commissions = [
      { kind: "income", hawalaId: "one", currency: "AFN", amount_minor: 12, date: example.date },
    ];
    render();
    assert.equal(earned().profit, 50n, "The commission of a hawala is earned too");
    assert.ok(
      controls().some((n) => n.props.children === copy.withBills + " " + copy.withCommission),
    );
    book.commissions = [];
    book.costs = null;
    render();
    assert.equal(earned(), undefined, "A member who may not see costs gets income minus expenses");
    assert.ok(controls().some((n) => n.props.children === `${copy.net} (AFN)`));
    book.costs = new Map();
    render();
    assert.deepEqual([earned().unknownSales, earned().profit], [1, 29n]);
    book.rows = [example, trade, { ...example, id: "historical", currency: "USD" }];
    render();
    assert.deepEqual(
      controls().find((n) => n.type === "Currency")!.props.allowedCurrencies,
      ["AFN", "USD"],
      "The history filter still exposes older recorded currencies",
    );
    assert.ok(!controls().some((n) => n.props.children === copy.review));
    const tradeRow = nodes(expand(list().renderItem({ item: trade })));
    assert.ok(tradeRow.some((n) => n.props.children === copy.purchase));
    assert.ok(!tradeRow.some((n) => n.props.children === "Bank"));
    book.rows = [receipt, blockedBill];
    render();
    assert.equal(list().ListEmptyComponent.props.title, copy.empty);
    assert.ok(!controls().some((n) => n.type === "TextInput"));
    book.rows = [example, trade];
    render();
    controls()
      .find((n) => n.type === "TextInput")!
      .props.onChangeText("elsewhere");
    clearance = 0;
    render();
    assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, embedded ? 80 : 16);
    assert.equal(list().data.length, 0);
    create()[0].props.onPress();
    render();
    assert.equal(dismissed, 1);
    assert.equal(get("Editor")!.currency, "AFN");
    if (embedded) assert.deepEqual(sheets, [true]);
    get("Editor")!.close(sale);
    render();
    assert.deepEqual(
      list().data,
      [trade, example],
      "Saving resets a search that would hide the entry",
    );
    controls()
      .find((n) => n.props.accessibilityLabel === copy.allKinds)!
      .props.onPress();
    render();
    assert.equal(get("Sheet")!.visible, true);
    get("Sheet")!.onSelect("expense");
    render();
    assert.ok(!earned(), "A filter compares only what is listed");
    assert.equal(list().data.length, 0);
    if (embedded) assert.deepEqual(sheets, [true, false, true, false]);
    get("Sheet")!.onSelect("");
    book.canCreate = false;
    render();
    assert.equal(create().length, 0);
    assert.equal(list().scrollIndicatorInsets.bottom, 0);
    list().renderItem({ item: example }).props.onOpen();
    render();
    assert.equal(get("Editor")!.original, example, "Viewers can inspect entries");
    book.canAccessTransactions = false;
    render();
    assert.equal(get("Editor"), undefined);
    assert.equal(get("FlatList"), undefined);
    assert.equal(get("EmptyState")!.title, copy.unavailable);
  } finally {
    hooks.unmount();
  }
  if (embedded) assert.equal(sheets.at(-1), false);
}

async function checkTransactionEditors() {
  let hooks = uiHooks();
  const recurringHooks = uiHooks();
  const { RecurringEditor, scheduleFromRecurringDraft } = compileUI("../../components/RecurringEditor", {
    react: recurringHooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
      Switch: "Switch",
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/colors": require("../colors"),
    "../lib/digits": require("../digits"),
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
    "../lib/i18n": { getLocale: () => "en", t: String },
    "../lib/jalali": { formatCalendarDate: String },
    "../lib/recurring-copy": require("../recurring-copy"),
    "../lib/recurring-schedule": require("../recurring-schedule"),
    "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./OptionSheet": { OptionSheet: "OptionSheet" },
  });
  const { TransactionEditor } = compileUI("../../components/TransactionEditor", {
    react: {
      useMemo: (...args: Parameters<typeof hooks.react.useMemo>) => hooks.react.useMemo(...args),
      useRef: (value: unknown) => hooks.react.useRef(value),
      useState: (value: unknown) => hooks.react.useState(value),
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Platform: { OS: "android" },
      StyleSheet: { create: (styles: unknown) => styles },
      Keyboard: { dismiss() {} },
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/colors": require("../colors"),
    "../lib/currency": { hasCurrencyChoice },
    "../lib/direction": {
      useIsRTL: () => false,
      rowDir: () => ({}),
      textDir: () => ({}),
      ltrIsolate: String,
      bidiIsolate: String,
    },
    "../lib/format": { formatDate: transactionDay },
    "../lib/i18n": {
      getLocale: () => "en",
      t: (key: string, params?: { code: string }) =>
        key === "entry.amount.labelTemplate" ? `Amount (${params?.code})` : key,
    },
    "../lib/money": require("../money"),
    "../lib/recurring-copy": require("../recurring-copy"),
    "../lib/receipt-method": { isMetal: require("../receipt-method").isMetal },
    "../lib/cash-copy": require("../cash-copy"),
    "../lib/entry-editor-styles": compileUI("../entry-editor-styles", {
      "./colors": require("../colors"),
      "./fonts": {
        fonts: { monoBold: "mono-bold", sansRegular: "sans-regular" },
        sansLineHeight: (_: number, height: number) => height,
      },
      "./tokens": { radius: { md: 12 } },
    }),
    "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/transaction-copy": { transactionCopy },
    "../lib/transaction-view": require("../transaction-view"),
    "./Button": { Button: "Button" },
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./FormField": { FormField: "Field" },
    "./PageSheet": { SheetScrollView: "Scroll", SheetKeyboardAvoidingView: "Keyboard" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./RecurringEditor": { RecurringEditor: "Recurring", scheduleFromRecurringDraft },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./StockPicker": {
      StockPicker: "Stock",
      StockSummary: "StockSummary",
      useStockSelection: () => ({
        gold: true,
        dirty: false,
        invalid: false,
        lines: [],
        inventory: { products: [] },
      }),
    },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Sheet" },
  });
  async function save(
    options: {
      original?: model.BookTransaction;
      cashEntry?: { kind: "income" | "expense"; date: string };
      currency?: string;
      enabled?: string[];
    },
    item = "",
    plainExpense = false,
  ) {
    hooks = uiHooks();
    const saved: model.TransactionInput[] = [];
    const book = {
      vaultId: "shop",
      rows: [receipt],
      canCreate: true,
      canEdit: true,
      save: async (input: model.TransactionInput, original?: model.BookTransaction) => {
        assert.equal(original, options.original);
        saved.push(model.transactionInput(input));
      },
    };
    const render = () =>
      hooks.render(() =>
        TransactionEditor({
          book,
          currency: "AFN",
          enabled: ["AFN", "USD", "XAU"],
          close() {},
          ...options,
        }),
      );
    const one = (type: string) => nodes(hooks.tree).find((node) => node.type === type)!.props;
    render();
    if (plainExpense) {
      const expense = nodes(hooks.tree).find((node) => node.props.accessibilityRole === "radio" &&
        nodes(node).some((child) => child.props.children === transactionCopy.en.expense));
      assert.ok(expense);
      expense.props.onPress();
      render();
      const recurring = one("Recurring");
      assert.equal(recurring.value, null, "Repeat is disabled by default even for recurring-eligible expenses");
      recurringHooks.render(() => RecurringEditor(recurring));
      const repeat = nodes(recurringHooks.tree).find((node) => node.type === "Switch");
      assert.equal(repeat?.props.value, false);
      assert.ok(!nodes(recurringHooks.tree).some((node) => node.type === "Field"));
      recurringHooks.unmount();
    }
    const fields = nodes(hooks.tree).filter((node) => node.type === "Field");
    assert.equal(fields[0].props.keyboardType, "decimal-pad");
    const postedCurrency = options.original?.currency ?? options.currency ?? "AFN";
    const enabled = options.enabled ?? ["AFN", "USD", "XAU"];
    const currencyControl = fields[0].props.trailing;
    const selector = currencyControl?.props;
    assert.equal(fields[0].props.label, `Amount (${postedCurrency})`);
    assert.equal(
      !!selector,
      enabled.some((code) => code !== postedCurrency),
    );
    if (selector) {
      assert.equal(currencyControl.type, "Currency", "Currency shares the input row");
      assert.equal(selector.compact, true);
    }
    assert.equal(flattenStyle(fields[0].props.style).lineHeight, undefined);
    assert.equal(one("Modal").sheet, plainExpense ? "guarded" : "dismissible");
    assert.equal(one("Modal").presentationStyle, options.cashEntry ? "fullScreen" : undefined);
    const radios = nodes(hooks.tree).filter((node) => node.props.accessibilityRole === "radio");
    assert.equal(radios.length, options.cashEntry ? 0 : 4);
    assert.equal(
      nodes(hooks.tree).some((n) => n.type === "Stock"),
      !options.cashEntry,
    );
    assert.ok(!nodes(hooks.tree).some((n) => n.props.children === receipt.category));
    assert.equal(fields.length, 3);
    assert.equal(fields[2].props.label, "entry.note.label");
    assert.equal(fields[2].props.multiline, true);
    const datePicker = nodes(hooks.tree).find(
      (n) => n.props.accessibilityState?.expanded === false,
    );
    if (options.cashEntry) {
      const amountStyle = flattenStyle(fields[0].props.style);
      assert.equal(amountStyle.fontSize, 28, "Cash uses the add-tally amount typography");
      assert.equal(amountStyle.minHeight, 64);
      assert.equal(flattenStyle(one("Scroll").contentContainerStyle).maxWidth, 640);
      const saveButton = nodes(hooks.tree).find((n) => n.type === "Button")!;
      assert.equal(saveButton.props.size, undefined, "Cash Save uses the standard unraised button");
      assert.equal(saveButton.props.fullWidth, true);
      const saveBar = nodes(hooks.tree).find(
        (node) => node.type === "EntrySaveBar" && nodes(node).includes(saveButton),
      )!;
      assert.ok(saveBar, "Cash shares the tally Save bar");
      assert.equal(datePicker, undefined, "Cash uses the date already selected in the cash book");
      assert.equal(fields[1].props.label, transactionCopy.en.cashItem);
      assert.equal(fields[1].props.value, "");
      if (selector) {
        assert.equal(selector.value, "AFN");
        selector.onChange("USD");
      }
      fields[1].props.onChangeText(item);
    } else {
      assert.equal(one("Button").size, undefined);
      assert.ok(nodes(hooks.tree).some((node) => node.type === "EntrySaveBar"));
      assert.ok(datePicker);
      assert.equal(fields[1].props.label, transactionCopy.en.category);
      if (options.original) {
        assert.equal(fields[1].props.value, options.original.category);
        assert.equal(fields[2].props.value, options.original.note);
        datePicker.props.onPress();
        render();
        one("Calendar").onTyping(true);
        one("Button").onPress();
        render();
        assert.equal(saved.length, 0, "Save waits for a date that is still being typed");
        assert.ok(
          nodes(hooks.tree).some((node) => node.props.children === "person.date.typeFinish"),
        );
        one("Calendar").onTyping(false);
        one("Calendar").onChange(transactionTime("2024-03-01"));
      }
    }
    fields[0].props.onChangeText("12.30");
    const amountOnly = options.cashEntry && !item;
    if (!amountOnly) fields[2].props.onChangeText("  Delivery  ");
    render();
    assert.equal(one("Modal").sheet, "guarded");
    one("Button").onPress();
    render();
    assert.equal(one("Modal").sheet, "locked");
    await settleUI();
    hooks.unmount();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].amount_minor, 1230);
    assert.equal(saved[0].note, amountOnly ? "" : "Delivery");
    return saved[0];
  }
  assert.equal((await save({})).payment_method, "cash");
  const plainExpense = await save({}, "", true);
  assert.equal(plainExpense.kind, "expense");
  assert.equal(plainExpense.payment_method, "cash", "Repeat off still records the ordinary transaction");
  const cashEntry = { kind: "income" as const, date: sale.date };
  assert.equal((await save({ cashEntry, enabled: ["AFN"] })).currency, "AFN");
  assert.equal((await save({ cashEntry, enabled: ["USD"] })).currency, "USD");
  assert.equal(
    (await save({ original: { ...example, currency: "USD" }, enabled: ["AFN"] })).currency,
    "USD",
  );
  assert.equal((await save({ currency: "XAU" })).payment_method, undefined);
  for (const kind of ["income", "expense"] as const) {
    const cash = await save({ cashEntry: { kind, date: sale.date } }, "  Paper  ");
    assert.equal(cash.kind, kind);
    assert.equal(cash.date, sale.date);
    assert.equal(cash.currency, "USD");
    assert.equal(cash.payment_method, "cash");
    assert.equal(cash.category, "Paper");
    assert.equal(cash.stock, undefined);
    assert.equal(cash.bill, undefined);
    const edit = await save({ original: { ...example, ...cash } });
    assert.equal(edit.date, "2024-03-01");
    assert.equal(edit.category, cash.category);
    assert.equal(edit.note, cash.note);
    assert.equal(edit.currency, cash.currency);
    assert.equal(edit.kind, kind);
  }
  const amountOnly = await save({ cashEntry: { kind: "income", date: sale.date } });
  assert.equal(amountOnly.category, "", "An item and note are optional");
  for (const payment_method of ["bank", "other", "cash", undefined] as const) {
    const edit = await save({ original: { ...example, payment_method } });
    assert.equal(edit.payment_method, payment_method, "Editing never reclassifies old entries");
  }
}

async function checkAccessAcrossFocus() {
  const hooks = uiHooks();
  const vault = randomUUID();
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  const grant = (allowed: boolean) =>
    grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), allowed, false);
  const access = () => grants.canAccessTransactions(session, vault, false);
  const noSubscription = () => () => {};
  const identity = new Set<() => void>();
  let focused = true;
  let reads = 0;
  let pending: Promise<void> | undefined;
  let stockReady = false;
  const initialStockSync = deferred<void>();
  class TransactionAccessError extends Error {}
  const { useTransactionAccess, useTransactions } = compileUI("../transactions", {
    react: hooks.react,
    "expo-router": {
      useFocusEffect: (run: () => () => void) =>
        hooks.react.useEffect(() => (focused ? run() : undefined), [focused, run]),
    },
    "react-native": {
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    },
    "./auth": {
      captureCurrentSession: async () => {
        reads++;
        await pending;
        return session;
      },
    },
    "./db-tx": {
      getAccountIdSync: () => session.accountId,
      getActiveVaultIdSyncMaybe: () => vault,
      isLimitedVault: () => false,
      onAccountIdentityChanged: (listener: () => void) => {
        identity.add(listener);
        return () => identity.delete(listener);
      },
      onLimitedAccessChanged: noSubscription,
    },
    "./ledger-events": { useLedgerRefresh: () => {} },
    "./inventory-access": { onInventoryAccessChanged: noSubscription },
    "./pro": { usePro: () => ({ active: false, account: session.accountId }) },
    "./use-book-sync-status": compileUI("../use-book-sync-status", {
      react: hooks.react,
      "expo-network": { useNetworkState: () => ({ isConnected: true }) },
      "react-native": { AppState: { currentState: "active" } },
    }),
    "./transaction-access": grants,
    "./transaction-store": {
      transactionAccess: access,
      readTransactions: async (_session: unknown, _vault: string, includeInventory: boolean) => {
        if (includeInventory) {
          if (!stockReady) throw new Error("Inventory stock totals have not synced yet");
          return { inventory: [], rows: [], canAccessTransactions: false };
        }
        if (!access()) throw new TransactionAccessError();
        return { rows: [example], canAccessTransactions: true };
      },
      TransactionAccessError,
    },
    "./transaction-sync": {
      subscribeTransactions: noSubscription,
      syncTransactions: async (_vault: string, _cash: boolean, includeInventory: boolean) => {
        if (includeInventory) await initialStockSync.promise;
      },
    },
  });
  const renderAccess = () =>
    hooks.render(() =>
      jsx("Access", {
        tab: useTransactionAccess(vault),
        book: useTransactions(),
        inventory: useTransactions(true),
      }),
    ).props;
  function expectAccess(allowed: boolean, message: string) {
    const state = renderAccess();
    assert.equal(state.tab === true, allowed, message);
    assert.equal(state.book.canAccessTransactions, allowed, message);
    assert.deepEqual(state.book.rows, allowed ? [example] : [], message);
  }
  try {
    grant(true);
    expectAccess(false, "Initial render waits for permission");
    await settleUI();
    expectAccess(true, "Verified member can read the ledger");
    const waitingForStock = renderAccess().inventory;
    assert.equal(waitingForStock.ready, false);
    assert.equal(waitingForStock.unavailable, false);
    assert.equal(waitingForStock.checkingInventory, true);
    stockReady = true;
    initialStockSync.resolve();
    await settleUI();
    assert.equal(renderAccess().inventory.ready, true);
    assert.equal(renderAccess().inventory.checkingInventory, false);
    focused = false;
    expectAccess(true, "Covering the screen preserves the authorized transition");
    const before = reads;
    grant(false);
    assert.equal(reads, before, "Revocation under another screen performs no background reads");
    focused = true;
    expectAccess(false, "The first frame back cannot expose a revoked tab or cached rows");
    await settleUI();
    expectAccess(false, "Denial persists after the permission check");

    const verification = deferred<void>();
    pending = verification.promise;
    grant(true);
    await settleUI();
    expectAccess(false, "A grant notification alone cannot reveal rows");
    verification.resolve();
    await settleUI();
    expectAccess(true, "Fresh verification restores the tab and its rows");
    focused = false;
    expectAccess(true, "Authorized at blur");
    session.bindingVersion++;
    identity.forEach((listener) => listener());
    focused = true;
    expectAccess(false, "Rebinding the same account while covered clears prior grants");
    await settleUI();
    expectAccess(false, "The previous session cannot authorize a new one");
  } finally {
    hooks.unmount();
    assert.equal(identity.size, 0);
  }
}

async function main() {
  await checkAccessAcrossFocus();
  await checkTransactionEditors();
  await checkTransactionsPage(false, "en");
  for (const locale of ["en", "fa", "ps"] as const) await checkTransactionsPage(true, locale);
  const mixed: model.BookTransaction[] = [
    example,
    { ...example, kind: "income", amount_minor: 51 },
    { ...example, kind: "purchase", amount_minor: 9 },
    { ...example, kind: "expense", amount_minor: 12 },
    { ...example, currency: "IRT" },
    { ...example, deleted: true },
  ];
  assert.deepEqual(transactionTotals(mixed, "AFN"), {
    income: BigInt(80),
    expenses: BigInt(21),
    net: BigInt(59),
  });
  assert.equal(formatTransactionAmount(-345020), "−3,450.20");
  assert.equal(formatTransactionAmount(BigInt("9007199254740993")), "90,071,992,547,409.93");
  assert.equal(transactionDay(transactionTime(sale.date)), sale.date);
  assert.deepEqual(transactionSearch([example], "food ۰٫۲۹", transactionCopy.en), [example]);
  assert.deepEqual(transactionSearch([example, receipt], "samira tea", transactionCopy.en), [
    receipt,
  ]);
  for (const invalid of [
    { amount_minor: -1 },
    { amount_minor: 0 },
    { amount_minor: 1.5 },
    { amount_minor: 1000000000000 },
    { date: "2026-02-29" },
    { date: "1899-01-01" },
    { note: "\0" },
    { category: "a".repeat(61) },
    { currency: "usd" },
    { kind: "debt" },
  ])
    assert.throws(() => model.transactionInput({ ...sale, ...invalid } as model.TransactionInput));
  const withCost = model.transactionRecord({ ...example, stock: [{ ...stockLine, unit_cost_minor: 0 }] });
  const withoutCost = model.transactionRecord({ ...example, stock: [stockLine] });
  assert.equal(withCost.stock?.[0].unit_cost_minor, 0);
  assert.throws(() => model.transactionInput({ ...sale, stock: [{ ...stockLine, unit_cost_minor: -1 }] }));
  assert.equal(model.mergeTransaction(model.confirmedState(withoutCost), withCost).confirmed, withCost);
  assert.equal(model.mergeTransaction(model.confirmedState(withCost), withoutCost).confirmed, withoutCost);
  const sql = new DatabaseSync(":memory:");
  const schema = readFileSync(require.resolve("../db"), "utf8").match(
    /CREATE TABLE IF NOT EXISTS book_transactions [^`]+/,
  )?.[0];
  assert.ok(schema);
  sql.exec(schema);
  sql.exec(
    readFileSync(require.resolve("../db"), "utf8").match(
      /CREATE TABLE IF NOT EXISTS tally_media_outbox [^`]+/,
    )![0],
  );
  const stockSchema = readFileSync(require.resolve("../db"), "utf8").match(
    /CREATE TABLE IF NOT EXISTS book_inventory [^`]+/,
  )?.[0];
  assert.ok(stockSchema);
  sql.exec(stockSchema);
  sql.exec(`CREATE TABLE entries(id,vault_id,type,is_deleted);
    CREATE TABLE event_log(event_id,vault_id,target_id,event_type,rejected_at,server_acked_at);
    CREATE TABLE credit_admission_intents(event_id,vault_id,status);
    CREATE TABLE tab_entries(id,tab_id,voided_by_entry_id,local_pending,local_action_pending);
    CREATE TABLE tab_links(tab_id,vault_id);
    CREATE TABLE tab_outbox(id,vault_id,op);
    CREATE TABLE tab_failed_ops(id,vault_id,op);`);
  sql.exec("CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT)");
  const db = {
    runAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).run(...args),
    getFirstAsync: async (query: string, ...args: SQLInputValue[]) =>
      sql.prepare(query).get(...args),
    getAllAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).all(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const vault = randomUUID();
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  let active: string = vault,
    gold = true,
    forbidden = false,
    stockDenied = false,
    edgeBlocked: "inventory" | "transactions" | null = null,
    stockGrant = "legacy",
    inventoryPermissions = ["entry.create", "entry.amend"],
    hiddenStock: Record<string, number> = {},
    limited = false,
    role: string | null = "owner";
  const guard = async (s: typeof session, run: () => Promise<unknown>) => {
    assert.equal(s, session);
    return run();
  };
  const common = {
    "./pro": { hasGold: () => gold },
    "./inventory-model": inventory,
    "./transaction-access": grants,
    "./inventory-access": {
      ...(require("../inventory-access") as typeof import("../inventory-access")),
      getInventoryAccess: (_session: unknown, _vault: string, owner: boolean) =>
        owner ? "manage" : stockGrant,
    },
    "./receipt-method": require("../receipt-method"),
    "./auth": {
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./db-tx": {
      getDb: async () => db,
      getActiveVaultIdSyncMaybe: () => active,
      isLimitedVault: () => limited,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
    "./transaction-model": model,
  };
  const inventoryStore = {};
  const forgotten: unknown[][] = [];
  const store = compileUI("../transaction-store", {
    "./profit-data": { readSaleCosts: async () => new Map(), readCommissions: async () => [] },
    ...common,
    "./hawala-queue": {
      forgetHawalas: async (_: unknown, ...args: unknown[]) => forgotten.push(args),
    },
    "./ledger-events": { emitLedgerApplied: () => {} },
    "./inventory-store": inventoryStore,
    "expo-crypto": { randomUUID },
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => role },
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
    "./vault-roles": require("../vault-roles"),
  });
  const photoNotifications: string[] = [];
  let photoFlushes = 0;
  const stock = Object.assign(
    inventoryStore,
    compileUI("../inventory-store", {
      ...common,
      "expo-crypto": { randomUUID },
      "./transaction-store": store,
      "./inventory-state": inventoryState,
      "./tally-media": {
        notifyTallyMedia: (id: string) => photoNotifications.push(id),
        flushTallyMedia: async () => {
          photoFlushes++;
        },
      },
    }),
  );
  const write = (
    edit: model.TransactionInput | "delete" | "discard",
    original?: model.BookTransaction,
  ) => store.writeTransaction(session, vault, edit, original);
  const rows = async (): Promise<model.BookTransaction[]> =>
    (await store.readTransactions(session, vault)).rows;
  let remote: model.TransactionRecord | undefined;
  let puts = 0;
  const sync = compileUI(
    "../transaction-sync",
    {
      ...common,
      "./hawala-sync": { syncHawalas: async () => {}, hawalaBooksDue: async () => [] },
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./transaction-store": store,
      "./inventory-store": stock,
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        const stockEndpoint = "https://fixture.invalid/v1/vaults/" + vault + "/inventory";
        if (url.startsWith(stockEndpoint + "/") && init.method === "PUT") {
          const [kind, id] = url.slice(stockEndpoint.length + 1).split("/");
          const { base_revision, ...fields } = JSON.parse(String(init.body));
          return Response.json({ ...fields, kind, id, revision: base_revision + 1 });
        }
        if (url.startsWith(stockEndpoint + "?")) {
          if (edgeBlocked === "inventory") return new Response("Forbidden", { status: 403 });
          if (stockDenied) return Response.json({ error_code: "pro_required" }, { status: 403 });
          return Response.json({
            records: [],
            ...(forbidden && { transaction_stock_milli: hiddenStock }),
            has_more: false,
            permissions: inventoryPermissions,
          });
        }
        const endpoint = "https://fixture.invalid/v1/vaults/" + vault + "/transactions";
        assert.ok(url.startsWith(endpoint));
        if (init.method === "GET") {
          if (edgeBlocked === "transactions") return new Response("Forbidden", { status: 403 });
          if (forbidden)
            return Response.json({ error_code: "transaction_forbidden" }, { status: 403 });
          const after = Number(new URL(url).searchParams.get("after"));
          return Response.json({
            can_access_transactions: true,
            supports_cashbook: true,
            supports_bill_links: true,
            transactions: remote && remote.revision > after ? [remote] : [],
            has_more: false,
            permissions: ["entry.create", "entry.amend", "entry.delete"],
          });
        }
        const { base_revision, ...fields } = JSON.parse(String(init.body));
        assert.equal(base_revision, remote?.revision ?? 0);
        assert.equal(init.method, "PUT");
        if (fields.deleted)
          assert.deepEqual(model.transactionInput(fields), model.transactionInput(remote!));
        remote = model.transactionRecord({
          ...fields,
          id: url.split("/").pop(),
          revision: base_revision + 1,
        });
        if (++puts === 1) throw new Error("lost reply");
        return Response.json(remote);
      },
    },
  );
  try {
    gold = false;
    assert.deepEqual((await store.readTransactions(session, vault, true)).inventory, []);
    gold = true;
    const transactionId = await write(sale);
    const [first] = await rows();
    assert.equal(transactionId, first.id, "The receipt should open the exact saved sale");
    assert.equal(first.status, "pending");
    assert.equal(
      sql.prepare("SELECT value FROM app_meta WHERE key='book_transactions_changes'").get()?.value,
      "1",
      "a sale alone counts as new data for a portable cloud backup",
    );
    await write("delete", first);
    assert.equal((await rows()).length, 0);
    await write(sale);
    stockDenied = true;
    await assert.rejects(sync.syncTransactions(vault), /lost reply/);
    stockDenied = false;
    await write({ ...sale, amount_minor: 60 }, (await rows())[0]);
    await sync.syncTransactions(vault);
    const [saved] = await rows();
    assert.equal(puts, 2, "only create and its following edit are sent");
    assert.equal(saved.status, "saved");
    assert.equal(saved.amount_minor, 60);
    assert.equal(
      await store.transactionCursor(session, vault),
      1,
      "PUT never skips unread changes",
    );
    await write({ ...sale, amount_minor: 75 }, saved);
    remote = { ...remote!, revision: 3, amount_minor: 71, mutation_id: randomUUID() };
    await sync.syncTransactions(vault);
    const [conflict] = await rows();
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.amount_minor, 75);
    assert.equal(conflict.server?.amount_minor, 71);
    await assert.rejects(write(sale, saved));
    await write("discard", conflict);
    assert.equal((await rows())[0].amount_minor, 71);
    await write(sale, (await rows())[0]);
    await write("delete", (await rows())[0]);
    await sync.syncTransactions(vault);
    assert.equal((await rows()).length, 0);
    assert.equal(puts, 3);
    const product = {
      kind: "product",
      name: "Rice",
      sku: "R",
      unit: "kg",
      category: "Food",
      opening_milli: 10000,
      currency: "AFN",
      price_minor: 1000,
      cost_minor: 800,
      low_milli: 2000,
      archived: false,
    };
    await stock.saveInventory(session, vault, product);
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "r" }));
    const view = async () => {
      const snapshot = await store.readTransactions(session, vault, true);
      return inventory.inventoryView(snapshot.inventory, snapshot.rows);
    };
    const [rice] = (await view()).products;
    const onHand = async () => (await view()).products[0].on_hand_milli;
    const line = { product_id: rice.id, qty_milli: 1500, unit_minor: rice.price_minor };
    for (const resource of ["inventory", "transactions"] as const) {
      edgeBlocked = resource;
      await assert.rejects(sync.syncTransactions(vault));
      assert.equal(await onHand(), 10000, `An uncoded ${resource} 403 preserves local stock`);
    }
    edgeBlocked = null;
    gold = false;
    assert.equal(await onHand(), 10000, "Free owners retain the catalog and stock counts");
    const freeOwner = await store.readTransactions(session, vault, true);
    assert.equal(freeOwner.inventoryRoleCanManage, true);
    assert.equal(freeOwner.canManageInventory, false);
    await assert.rejects(write({ ...sale, stock: [line] }));
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "Free" }));
    role = "manager";
    stockGrant = "view";
    await assert.rejects(
      store.readTransactions(session, vault, true),
      (error) => error instanceof Error && !(error instanceof store.TransactionAccessError),
      "Waiting for redacted net stock is a load failure, not a permission denial",
    );
    await store.saveTransactionStock(session, vault, {}, ["entry.amend", "inventory.read"]);
    const viewOnly = await store.readTransactions(session, vault, true);
    assert.equal(viewOnly.inventory.length, 1);
    assert.equal(viewOnly.inventoryRoleCanManage, false);
    assert.equal(viewOnly.canUseInventory, false);
    stockGrant = "hidden";
    await assert.rejects(store.readTransactions(session, vault, true));
    stockGrant = "legacy";
    await assert.rejects(store.readTransactions(session, vault, true));
    role = "owner";
    gold = true;
    await store.saveTransactionStock(session, vault, {}, [
      "inventory.read",
      "inventory.use",
      "inventory.manage",
    ]);
    await sync.syncTransactions(vault);
    await write({ ...sale, stock: [{ ...line, unit_cost_minor: rice.cost_minor }] });
    assert.equal(await store.nextTransaction(session, vault, true, true, true, [], true, false), null);
    await write("delete", (await rows())[0]);
    await write({ ...sale, stock: [line] });
    assert.equal(await onHand(), 8500);
    await write({ ...sale, note: "price only" }, (await rows())[0]);
    assert.equal(await onHand(), 8500);
    await write({ ...sale, stock: [{ ...line, qty_milli: 2500 }] }, (await rows())[0]);
    assert.equal(await onHand(), 7500);
    await write({ ...sale, kind: "purchase", stock: [line] }, (await rows())[0]);
    assert.equal(await onHand(), 11500);
    await write({ ...sale, stock: [] }, (await rows())[0]);
    assert.equal(await onHand(), 10000);
    await write("delete", (await rows())[0]);
    await stock.saveInventory(session, vault, {
      kind: "adjustment",
      product_id: rice.id,
      delta_milli: -500,
      note: "Damage",
      date: sale.date,
    });
    assert.equal(await onHand(), 9500);
    const entry = randomUUID(),
      event = randomUUID();
    sql.prepare("INSERT INTO entries VALUES (?,?,'debt',0)").run(entry, vault);
    sql
      .prepare("INSERT INTO event_log VALUES (?,?,?,'entry_created',NULL,NULL)")
      .run(event, vault, entry);
    const attach = () =>
      stock.saveTallyInventory(
        db,
        vault,
        session,
        entry,
        "private",
        "debt",
        sale.date,
        { stock: [line] },
        false,
        event,
      );
    await assert.rejects(
      db.withTransactionAsync(async () => {
        await attach();
        throw new Error("aborted");
      }),
    );
    assert.equal(await onHand(), 9500);
    await attach();
    assert.equal(await onHand(), 8000);
    sql.prepare("INSERT INTO credit_admission_intents VALUES (?,?,'pending')").run(event, vault);
    assert.equal(await onHand(), 9500, "credit holds do not sell goods");
    sql.exec("DELETE FROM credit_admission_intents");
    const amendment = randomUUID();
    sql
      .prepare("INSERT INTO event_log VALUES (?,?,?,'entry_amended',NULL,NULL)")
      .run(amendment, vault, entry);
    const original = (await store.readTransactions(session, vault, true)).inventory.find(
      (item: inventory.InventoryRow) => item.kind === "private",
    );
    await stock.saveTallyInventory(
      db,
      vault,
      session,
      entry,
      "private",
      "debt",
      sale.date,
      { stock: [{ ...line, qty_milli: 3000 }], original },
      true,
      amendment,
    );
    assert.equal(await onHand(), 6500);
    sql.prepare("UPDATE event_log SET rejected_at=1 WHERE event_id=?").run(amendment);
    assert.equal(
      await onHand(),
      8000,
      "a refused second edit restores the original offline stock quantity",
    );
    sql.exec("UPDATE entries SET is_deleted=1");
    assert.equal(await onHand(), 9500, "deleting a loan restores units");
    sql.exec("UPDATE entries SET is_deleted=0");
    sql.exec("UPDATE event_log SET rejected_at=1");
    assert.equal(await onHand(), 9500, "a refused loan has no effect");
    const shared = randomUUID();
    sql.prepare("INSERT INTO tab_links VALUES ('t',?)").run(vault);
    sql.prepare("INSERT INTO tab_entries VALUES (?,'t',NULL,1,0)").run(shared);
    await stock.saveTallyInventory(
      db,
      vault,
      session,
      shared,
      "shared",
      "payment",
      sale.date,
      { stock: [line] },
      false,
    );
    assert.equal(await onHand(), 11000);
    sql.exec("UPDATE tab_entries SET voided_by_entry_id='void'");
    assert.equal(await onHand(), 9500, "voids reverse received stock");
    role = "manager";
    await assert.rejects(rows(), "an old owner decision is not a manager grant");
    await assert.rejects(write(sale));
    role = "viewer";
    const older = grants.beginTransactionCheck();
    await assert.rejects(store.receiveTransactions(session, vault, [], ["entry.create"]));
    const seat = {
      vault_id: vault,
      role: "viewer",
      name: "Shop",
      members_count: 2,
      created_at_ms: 1,
      vault_epoch: 1,
    };
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), [seat]);
    await assert.rejects(rows(), "missing grant on an older server fails closed");
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), [
      { ...seat, can_access_transactions: true },
    ]);
    assert.equal((await rows()).length, 0);
    assert.equal(
      grants.canAccessTransactions({ ...session, bindingVersion: 2 }, vault, false),
      false,
    );
    assert.equal(
      grants.canAccessTransactions({ ...session, accountId: randomUUID() }, vault, false),
      false,
    );
    await assert.rejects(write(sale));
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "X" }));
    role = "clerk";
    await write(sale);
    await assert.rejects(write("delete", (await rows())[0]));
    forbidden = true;
    hiddenStock = { [rice.id]: -500 };
    forgotten.length = 0;
    await store.setBookDenied(session, vault, true);
    assert.deepEqual(forgotten, [[vault, session.accountId, false]]);
    await sync.syncTransactions(vault);
    grants.setTransactionAccess(session, vault, older, true, false);
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    const redacted = await store.readTransactions(session, vault, true);
    assert.equal(redacted.canAccessTransactions, false);
    assert.deepEqual(redacted.rows, []);
    const privateStock = inventory.inventoryView(
      redacted.inventory,
      redacted.rows,
      redacted.transactionStockMilli,
    );
    assert.equal(privateStock.products[0].on_hand_milli, 9000);
    assert.ok(privateStock.movements.every((m) => m.kind !== "sale" && m.kind !== "purchase"));
    assert.throws(() => inventory.parseTransactionStock({ bad: 5 }));
    assert.throws(() => inventory.parseTransactionStock({ [rice.id]: 0.5 }));

    // The seat used to have read-only cashbook access. Its current entry
    // permissions arrive only with the redacted inventory page.
    await store.receiveTransactions(session, vault, [], [], true);
    role = "manager";
    inventoryPermissions = [];
    await sync.syncTransactions(vault);
    assert.equal((await store.readTransactions(session, vault, true)).canEdit, false);
    inventoryPermissions = ["entry.amend"];
    await sync.syncTransactions(vault);
    const editor = await store.readTransactions(session, vault, true);
    assert.equal(editor.canEdit, true, "Inventory can reflect a promotion without cashbook access");
    assert.equal(editor.canCreate, false);
    assert.equal(editor.canAccessTransactions, false);
    assert.deepEqual(editor.rows, []);
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    await stock.saveInventory(session, vault, { ...product, sku: "X" });
    inventoryPermissions = [];
    await sync.syncTransactions(vault);
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "Y" }));
    inventoryPermissions = ["entry.create", "entry.amend", "entry.delete"];
    role = "viewer";
    await sync.syncTransactions(vault);
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "Z" }));
    role = "manager";
    grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, false);
    assert.equal((await rows()).length, 1, "denial preserved the member's unsynced work");
    await assert.rejects(write(sale), "inventory permissions never replace cashbook permissions");
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), []);
    await assert.rejects(rows(), "a removed seat loses access before the next transaction request");
    limited = true;
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    limited = false;
    role = null;
    await assert.rejects(rows());
    role = "owner";
    // A new product can still be waiting after the 100-write inventory pass.
    // Its bill must remain editable and pending until the next pass.
    forbidden = false;
    remote = undefined;
    sql.exec("DELETE FROM book_transactions; DELETE FROM book_inventory; DELETE FROM app_meta;");
    await sync.syncTransactions(vault);
    for (let i = 0; i < 101; i++)
      await stock.saveInventory(session, vault, { ...product, sku: "", name: "Rice " + i });
    const last = (await view()).products.find((p) => p.name === "Rice 100")!;
    const linked = { ...line, product_id: last.id };
    const receiptID = await write({
      ...sale,
      amount_minor: 1500,
      stock: [linked],
      bill: {
        customer: "",
        items: [{ name: last.name, ...linked }],
        discount_minor: 0,
        paid_minor: 1500,
      },
    });
    const before = puts;
    await sync.syncTransactions(vault);
    assert.equal(puts, before, "no bill upload before the product");
    assert.equal((await rows())[0].status, "pending");
    assert.equal((await view()).products.find((p) => p.id === last.id)?.status, "pending");
    await sync.syncTransactions(vault);
    assert.equal(puts, before + 1);
    assert.equal((await rows())[0].id, receiptID);
    assert.equal((await rows())[0].status, "saved");
    assert.equal((await view()).products.find((p) => p.id === last.id)?.on_hand_milli, 8500);

    // Use the real photo writer inside the inventory transaction. Only the file
    // source and post-commit upload worker are simulated.
    const media = compileUI("../tally-media", {
      ...common,
      "./db-tx": { ...common["./db-tx"], getInstallIdSync: () => "install" },
      "./api": {},
      "./util/mutex": { Mutex },
      "./tally-media-format": require("../tally-media-format"),
      "./product-photo-cache": {},
      "expo-crypto": { randomUUID },
      "expo-file-system": {
        File: class {
          exists = true;
          size = 4;
          bytes = async () => new Uint8Array([255, 216, 255, 217]);
        },
      },
    });
    const preparePhoto = (id: string) =>
      media.prepareProductPhoto(
        { id, kind: "image", content_type: "image/jpeg", uri: "file:///test.jpg" },
        session,
        vault,
      );
    const gate = (id: string) =>
      sql
        .prepare("SELECT bill_mutation FROM tally_media_outbox WHERE scope='product' AND id=?")
        .get(id)?.bill_mutation;
    const imageId = randomUUID();
    const photo = await preparePhoto(imageId);
    gold = false;
    await assert.rejects(
      stock.saveInventory(session, vault, product, undefined, photo),
      /pro_required/,
    );
    gold = true;
    await assert.rejects(
      stock.saveInventory(session, vault, product, undefined, async (...args: unknown[]) => {
        await photo(...args);
        throw new Error("abort product write");
      }),
      /abort product write/,
    );
    assert.equal(gate(imageId), undefined);
    assert.ok(!(await view()).products.some((p) => p.sku === product.sku));

    const productId = await stock.saveInventory(session, vault, product, undefined, photo);
    const create = await stock.nextInventory(session, vault, new Set());
    assert.equal(create.id, productId);
    assert.equal(gate(imageId), create.mutation_id);
    const pending = (await view()).products.find((p) => p.id === productId);
    await stock.saveInventory(session, vault, { ...product, name: "Brown rice" }, pending);
    const edited = (await view()).products.find((p) => p.id === productId)!;
    assert.notEqual(edited.mutation_id, create.mutation_id);
    assert.equal(
      gate(imageId),
      edited.mutation_id,
      "a pending photo follows the latest product edit",
    );
    await stock.receiveInventory(session, vault, [{ ...create, revision: 1 }], false);
    assert.equal(gate(imageId), edited.mutation_id, "an earlier acknowledgement cannot release it");
    assert.equal(photoFlushes, 0);
    await sync.syncTransactions(vault);
    assert.equal(gate(imageId), null, "upload only after the edited product has synced");
    assert.deepEqual(photoNotifications, [vault]);
    assert.equal(photoFlushes, 1);

    const refusedImage = randomUUID();
    const refusedId = await stock.saveInventory(
      session,
      vault,
      { ...product, sku: "W" },
      undefined,
      await preparePhoto(refusedImage),
    );
    const refused = await stock.nextInventory(session, vault, new Set());
    assert.equal(refused.id, refusedId);
    await stock.rejectInventory(session, vault, refused, false);
    assert.equal(gate(refusedImage), refused.mutation_id);
    const blocked = (await view()).products.find((p) => p.id === refusedId)!;
    assert.equal(blocked.status, "blocked");
    await stock.resolveInventory(session, vault, blocked, true);
    assert.equal(gate(refusedImage), undefined, "discarding a rejected product clears its photo");
    assert.equal(gate(imageId), null, "the other product's queued photo is untouched");
    assert.equal(photoFlushes, 1);

    const expense = { ...sale, kind: "expense", category: "Rent" } as const;
    const occurrence = { entryId: randomUUID(), eventId: randomUUID() };
    const failedOccurrence = { entryId: randomUUID(), eventId: randomUUID() };
    await assert.rejects(
      store.writeTransaction(session, vault, expense, undefined, undefined, {
        ...failedOccurrence,
        onPosted: async (tx: typeof db) => {
          await tx.runAsync("INSERT INTO app_meta VALUES('failed_occurrence','posted')");
          throw new Error("advance failed");
        },
      }),
      /advance failed/,
    );
    assert.equal(sql.prepare("SELECT id FROM book_transactions WHERE id=?").get(failedOccurrence.entryId), undefined);
    assert.equal(sql.prepare("SELECT value FROM app_meta WHERE key='failed_occurrence'").get(), undefined);

    let acknowledgements = 0;
    const confirm = (amount_minor: number) =>
      store.writeTransaction(session, vault, { ...expense, amount_minor }, undefined, undefined, {
        ...occurrence,
        onPosted: async () => { acknowledgements++; },
      });
    assert.deepEqual(await Promise.all([confirm(500), confirm(600)]), [occurrence.entryId, occurrence.entryId]);
    const [posted] = (await rows()).filter((row) => row.id === occurrence.entryId);
    assert.equal(posted.mutation_id, occurrence.eventId);
    assert.equal(posted.amount_minor, 500);
    const { status: _status, ...record } = posted;
    await store.receiveTransactions(session, vault, [{ ...record, revision: 20 }], null);
    await store.receiveTransactions(session, vault, [{
      ...record, revision: 21, mutation_id: randomUUID(), deleted: true,
    }], null);
    assert.equal(await confirm(700), occurrence.entryId);
    assert.equal(acknowledgements, 3);
    assert.ok(!(await rows()).some((row) => row.id === occurrence.entryId), "a replay must not resurrect deleted rent");

    active = randomUUID();
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    console.log("PASS transactions, inventory, access and product photo sync");
  } finally {
    sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
