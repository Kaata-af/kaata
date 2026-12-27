import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inventoryCopy } from "../inventory-copy";
import { formatQuantity, type Product } from "../inventory-model";
import { prepareTrade, type TradeDraft, type TradeKind } from "../inventory-trade";
import { fromMinorUnits } from "../money";
import { transactionCopy } from "../transaction-copy";
import type { TransactionInput } from "../transaction-model";
import * as dates from "../transaction-view";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const product: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  kind: "product",
  status: "saved",
  name: "Tea",
  sku: "T1",
  unit: "kg",
  currency: "USD",
  price_minor: 125,
  cost_minor: 100,
  category: "Groceries",
  opening_milli: 3000,
  on_hand_milli: 3000,
  low_milli: 1000,
  archived: false,
};

const draft: TradeDraft = {
  quantity: "۰٫۵",
  price: "۱٫۲۵",
  date: "2026-01-02",
  note: "  Saturday  ",
};
const sale = prepareTrade(product, "sale", draft);
assert.equal(sale.after, 2500);
assert.deepEqual(sale.input, {
  kind: "sale",
  currency: "USD",
  amount_minor: 63,
  date: draft.date,
  payment_method: "cash",
  category: product.category,
  note: "Saturday",
  stock: [{ product_id: product.id, qty_milli: 500, unit_minor: 125, unit_cost_minor: 100 }],
});
assert.equal(prepareTrade(product, "purchase", draft).after, 3500);
for (const quantity of ["0", "-1", "", "0.0001", "1000000"]) {
  assert.equal(prepareTrade(product, "sale", { ...draft, quantity }).error, "invalidQty");
}
for (const price of ["0", "", "-20", "9.001", "10000000000"]) {
  assert.equal(prepareTrade(product, "purchase", { ...draft, price }).error, "invalidPrice");
}
for (const change of [
  { note: "ا".repeat(501) },
  { date: "2026-02-29" },
  { price: "0.01", quantity: "0.001" },
  { price: "9999999999.99", quantity: "2" },
])
  assert.ok(!prepareTrade(product, "sale", { ...draft, ...change }).input);

async function editor(
  kind: TradeKind = "sale",
  locale: "en" | "fa" | "ps" = "en",
  currency = "USD",
) {
  const hooks = uiHooks();
  const transactions: TransactionInput[] = [];
  const state = {
    active: true,
    closes: 0,
    checks: 0,
    product: { ...product, currency },
    currencies: Promise.resolve([currency]),
    inventory: {
      vaultId: "shop",
      canCreate: true,
      canAccessTransactions: true,
      isCurrent: (): boolean => state.active,
      book: {
        save: async (input: TransactionInput) => {
          transactions.push(input);
          return "saved";
        },
      },
    },
  };
  const { InventoryTrade } = compileUI("../../components/InventoryTrade", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "android" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/colors": { colors: {} },
    "../lib/tokens": { space: {} },
    "../lib/currency": {
      getCurrencyLabel: (code: string) =>
        require("../currency-catalog").getCurrencyUnitForLocale(code, locale),
      getEnabledCurrencies(vault: string) {
        assert.equal(vault, "shop");
        state.checks++;
        return state.currencies;
      },
    },
    "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/format": { formatDate: dates.transactionDay },
    "../lib/inventory-copy": { inventoryCopy },
    "../lib/inventory-trade": require("../inventory-trade"),
    "../lib/transaction-copy": { transactionCopy },
    "../lib/transaction-view": dates,
    "./InventoryControls": {
      inventoryStyles: {},
      ProductLabel: "ProductLabel",
      units: (p: Product, qty: number) => formatQuantity(qty) + " " + p.unit,
      priceInput: (n: number) => (n ? String(fromMinorUnits(n)) : ""),
    },
    "./SettingsScreen": { ScreenHeader: "ScreenHeader" },
    "./PageSheet": {
      SheetScrollView: "ScrollView",
      SheetKeyboardAvoidingView: "KeyboardAvoidingView",
    },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SheetSurface": { SheetSurface: "SheetSurface" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./FormField": { FormField: "FormField" },
    "./Button": { Button: "Button" },
    "./CalendarDayPicker": { CalendarDayPicker: "CalendarDayPicker" },
    "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
  });
  const render = () =>
    hooks.render(() =>
      InventoryTrade({
        ...state,
        kind,
        close: () => state.closes++,
      }),
    );
  render();
  const one = (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props;
  const fields = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "FormField")
      .map((n) => n.props);
  const text = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Text")
      .map((n) => n.props.children);
  const review = () => {
    one("Button")!.onPress();
    render();
    const dialog = one("ConfirmDialog")!;
    assert.ok(dialog.visible);
    assert.equal(transactions.length, 0, "The first press only reviews the trade");
    return dialog;
  };
  assert.equal(one("ProtectedModal")!.animationType, "none");
  assert.equal(one("ProtectedModal")!.sheet, "dismissible");
  return { hooks, render, state, transactions, one, fields, text, review };
}

async function main() {
  const sell = await editor();
  assert.equal(sell.fields()[1].value, "1.25");
  assert.match(sell.fields()[1].label, /USD/);
  assert.equal(sell.one("ReceiptMethodPicker"), undefined);
  sell.fields()[0].onChangeText("4");
  sell.fields()[1].onChangeText("2,30");
  sell.fields()[2].onChangeText("  Special price  ");
  sell.one("Pressable")!.onPress();
  sell.render();
  const picker = sell.one("CalendarDayPicker")!;
  picker.onTyping(true);
  sell.one("Button")!.onPress();
  sell.render();
  assert.ok(!sell.one("ConfirmDialog")!.visible, "Half a typed date is not reviewed");
  assert.ok(sell.text().includes("person.date.typeFinish"));
  picker.onTyping(false);
  const businessDate = new Date(2026, 1, 1, 23, 30).getTime();
  picker.onChange(businessDate);
  sell.render();
  assert.ok(sell.text().includes("-1 kg"));
  assert.ok(sell.text().includes(inventoryCopy.en.negative));
  assert.ok(sell.text().includes("9.20 USD"));
  assert.equal(sell.one("ProtectedModal")!.sheet, "guarded");
  sell.one("ProtectedModal")!.onRequestClose();
  sell.render();
  assert.ok(sell.one("ConfirmDialog")!.visible && sell.one("ConfirmDialog")!.destructive);
  sell.one("ConfirmDialog")!.onCancel();
  sell.render();
  assert.equal(sell.state.closes, 0);
  assert.equal(sell.fields()[0].value, "4");
  const canceled = sell.review();
  canceled.onCancel();
  canceled.onConfirm();
  sell.render();
  assert.equal(sell.state.checks, 0);
  const dialog = sell.review();
  assert.ok(dialog.description.includes("2026-02-01"));
  assert.doesNotMatch(dialog.description, /Cash|Bank|Other/);
  assert.ok(dialog.description.includes(inventoryCopy.en.negative));
  dialog.onConfirm();
  dialog.onConfirm();
  sell.render();
  assert.equal(sell.one("ProtectedModal")!.sheet, "locked");
  sell.one("ProtectedModal")!.onRequestClose();
  assert.equal(sell.state.closes, 0);
  await settleUI();
  assert.equal(sell.state.closes, 1);
  assert.equal(sell.state.checks, 1);
  assert.deepEqual(sell.transactions, [
    {
      kind: "sale",
      currency: "USD",
      amount_minor: 920,
      date: "2026-02-01",
      category: product.category,
      payment_method: "cash",
      note: "Special price",
      stock: [{ product_id: product.id, qty_milli: 4000, unit_minor: 230, unit_cost_minor: 100 }],
    },
  ]);

  for (const locale of ["fa", "ps"] as const) {
    const buy = await editor("purchase", locale);
    assert.equal(buy.one("ScreenHeader")!.title, inventoryCopy[locale].buy);
    assert.equal(buy.fields()[1].value, "1");
    assert.ok(buy.text().includes("4 kg"));
    assert.ok(buy.one("ScreenHeader")!.isRTL);
    buy.review().onConfirm();
    await settleUI();
    assert.equal(buy.transactions[0].kind, "purchase");
    assert.equal(buy.transactions[0].payment_method, "cash");
    assert.equal(buy.transactions[0].amount_minor, 100);
  }
  const metal = await editor("purchase", "en", "XAG");
  assert.equal(metal.one("ReceiptMethodPicker"), undefined);
  metal.review().onConfirm();
  await settleUI();
  assert.equal(metal.transactions[0].payment_method, undefined);

  const disabled = await editor();
  disabled.state.currencies = Promise.resolve(["AFN"]);
  disabled.review().onConfirm();
  await settleUI();
  disabled.render();
  assert.ok(disabled.text().includes("entry.currency.disabled"));
  assert.equal(disabled.transactions.length, 0);

  const changed = await editor();
  const stale = changed.review();
  changed.state.product = { ...product, price_minor: 900 };
  changed.render();
  assert.ok(changed.one("Button")!.disabled);
  assert.ok(!changed.one("ConfirmDialog")!.visible);
  stale.onConfirm();
  changed.one("ScreenHeader")!.onBack();
  assert.equal(changed.state.closes, 1);
  assert.equal(changed.state.checks, 0);

  const revised = await editor();
  const staleStock = revised.review();
  revised.state.product = { ...product, on_hand_milli: 0 };
  revised.render();
  assert.ok(!revised.one("ConfirmDialog")!.visible);
  assert.ok(revised.text().includes(inventoryCopy.en.negative));
  staleStock.onConfirm();
  assert.equal(revised.state.checks, 0);
  revised.review().onConfirm();
  await settleUI();
  assert.equal(revised.transactions.length, 1, "The new stock preview needs fresh confirmation");

  const invalid = await editor();
  invalid.fields()[1].onChangeText("");
  invalid.render();
  invalid.one("Button")!.onPress();
  invalid.render();
  assert.ok(invalid.text().includes(inventoryCopy.en.invalidPrice));
  assert.equal(invalid.state.checks, 0);
  invalid.one("ProtectedModal")!.onRequestClose();
  invalid.render();
  assert.equal(invalid.one("ConfirmDialog")!.destructive, true);
  invalid.one("ConfirmDialog")!.onConfirm();
  assert.equal(invalid.state.closes, 1);
  assert.equal(invalid.transactions.length, 0);

  for (const reason of [
    "permission",
    "create",
    "price",
    "archive",
    "conflict",
    "stock",
    "vault",
    "account",
    "unmount",
  ]) {
    const trade = await editor();
    const read = deferred<string[]>();
    trade.state.currencies = read.promise;
    trade.review().onConfirm();
    assert.equal(trade.state.checks, 1);
    const { state } = trade;
    if (reason === "permission") state.inventory.canAccessTransactions = false;
    if (reason === "create") state.inventory.canCreate = false;
    if (reason === "price") state.product.price_minor++;
    if (reason === "archive") state.product.archived = true;
    if (reason === "conflict") state.product.status = "conflict";
    if (reason === "stock") state.product.on_hand_milli = 999;
    if (reason === "vault") state.inventory.vaultId = "another";
    if (reason === "account") state.active = false;
    if (reason === "unmount") trade.hooks.unmount();
    else trade.render();
    read.resolve(["USD"]);
    await settleUI();
    assert.equal(trade.transactions.length, 0, reason);
    assert.equal(trade.hooks.lateWrites, 0);
  }
  console.log(
    "PASS inventory trade totals, stock effects, date, cash defaults, confirmations and stale permissions",
  );
}

void main();
