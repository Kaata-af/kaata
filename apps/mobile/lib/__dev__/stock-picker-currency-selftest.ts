import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { useStockSelection } from "../../components/StockPicker";
import { inventoryCopy } from "../inventory-copy";
import { formatQuantity, type Product, type StockLine } from "../inventory-model";
import { fromMinorUnits } from "../money";
import { compileUI, dollarAt, jsx, nodes, uiHooks } from "./ui-fixture";

const usd: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  kind: "product",
  status: "saved",
  name: "Tea",
  sku: "T1",
  unit: "kg",
  currency: "USD",
  price_minor: 600,
  cost_minor: 450,
  category: "",
  opening_milli: 3000,
  on_hand_milli: 3000,
  low_milli: 0,
  archived: false,
};
const afn: Product = {
  ...usd,
  id: randomUUID(),
  name: "Flour",
  sku: "F1",
  currency: "AFN",
  price_minor: 6500,
  cost_minor: 3250,
};
const copy = inventoryCopy.en;
let market: ReturnType<typeof dollarAt> | null = null;

function picker(
  direction: "in" | "out",
  amount = "",
  originalCurrency?: string,
  originalLines?: StockLine[],
  originalDirection?: "in" | "out",
) {
  const inventory = {
    products: [usd, afn],
    records: [],
    canUse: true,
    ready: true,
    isCurrent: () => true,
  };
  const parent = uiHooks(),
    child = uiHooks();
  let hooks = parent.react;
  const { StockPicker, useStockSelection: select } = compileUI("../../components/StockPicker", {
    react: {
      useState: (initial: unknown) => hooks.useState(initial),
      useRef: (initial: unknown) => hooks.useRef(initial),
      useMemo: (fn: () => unknown, deps: unknown[]) => hooks.useMemo(fn, deps),
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => false,
    },
    "../lib/exchange-rate": require("../exchange-rate"),
    "../lib/exchange-rates-store": { useRates: () => ({ rates: market }) },
    "../lib/i18n": { getLocale: () => "en", t: String },
    "../lib/inventory": { useInventory: () => inventory },
    "../lib/pro": { usePro: () => ({ active: true }) },
    "../lib/pro-copy": { proCopy: () => ({}) },
    "../lib/inventory-copy": { inventoryCopy },
    "../lib/inventory-model": require("../inventory-model"),
    "../lib/inventory-view": require("../inventory-view"),
    "../lib/money": require("../money"),
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "../lib/transaction-view": require("../transaction-view"),
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "FormField" },
    "./InventoryControls": {
      inventoryStyles: {},
      ProductLabel: "ProductLabel",
      ProductSearch: "ProductSearch",
      priceInput: (minor: number) => (minor ? String(fromMinorUnits(minor)) : ""),
      units: (p: Product, qty = p.on_hand_milli) => formatQuantity(qty) + " " + p.unit,
    },
    "./PageSheet": { SheetKeyboardAvoidingView: "Keyboard", SheetFlatList: "FlatList" },
    "./useDraftDismissal": { useDraftDismissal: () => ({ sheet: "dismissible" }) },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SettingsScreen": { ScreenHeader: "ScreenHeader" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SheetSurface": { SheetSurface: "SheetSurface" },
  });
  let selection!: ReturnType<typeof useStockSelection>;
  const render = () => {
    hooks = parent.react;
    return parent.render(() => {
      selection = select({
        scope: "form",
        direction,
        currency: "USD",
        originalCurrency,
        originalLines,
        originalDirection,
        saleToday: !!market,
      });
      return StockPicker({
        selection,
        amount,
        changeAmount: (text: string) => {
          amount = text;
        },
        disabled: false,
      });
    });
  };
  const open = nodes(render()).find((node) => node.type === "Pressable")!;
  open.props.onPress();
  const choice = nodes(render()).find((node) => node.type?.name === "ChooseProducts")!;
  const details = () => {
    hooks = child.react;
    return nodes(child.render(() => choice.type(choice.props)));
  };
  const field = (label: string) => {
    const list = details().find((node) => node.type === "FlatList")!;
    return nodes(list.props.ListHeaderComponent).find(
      (node) => node.props.label === label || node.type === label,
    )!.props;
  };
  return {
    requiresRepricing: selection.invalid,
    add(product: Product) {
      const list = details().find((node) => node.type === "FlatList")!;
      assert.ok(list.props.data.includes(product));
      list.props.renderItem({ item: product }).props.onPress();
    },
    field,
    quote(value: string) {
      field("RateField").onChange(value);
    },
    applyButton: () => details().find((node) => node.props.label?.startsWith(copy.apply))!.props,
    apply() {
      const button = this.applyButton();
      assert.equal(button.disabled, false);
      button.onPress();
      render();
      return { amount, lines: selection.lines };
    },
    useTotal() {
      const button = nodes(render()).find((node) => node.props.label?.startsWith(copy.useTotal))!;
      button.props.onPress();
      return amount;
    },
  };
}

const sale = picker("out");
sale.add(usd);
sale.add(afn);
assert.equal(sale.field(copy.price + " · USD").value, "");
const quantity = sale.field(copy.qty + " · kg");
assert.equal(quantity.calculatorPrecision, 3);
const asked = sale.field("RateField");
assert.deepEqual([asked.currency, asked.code, asked.defaulted], ["USD", "AFN", false]);
quantity.onChangeText("1.5");
sale.quote("۳۲٫۵");
assert.equal(sale.field(copy.price + " · USD").value, "2");
assert.deepEqual(sale.apply(), {
  amount: "9",
  lines: [
    { product_id: afn.id, qty_milli: 1500, unit_minor: 200 },
    { product_id: usd.id, qty_milli: 1000, unit_minor: 600 },
  ],
});

const purchase = picker("in", "33");
purchase.add(usd);
purchase.add(afn);
purchase.quote("32.5");
assert.equal(purchase.field(copy.price + " · USD").value, "1", "Purchases quote catalog cost");
purchase.field(copy.price + " · USD").onChangeText("3");
purchase.quote("16.25");
assert.deepEqual(purchase.apply(), {
  amount: "33",
  lines: [
    { product_id: afn.id, qty_milli: 1000, unit_minor: 300 },
    { product_id: usd.id, qty_milli: 1000, unit_minor: 450 },
  ],
});
assert.equal(purchase.useTotal(), "7.5");

const prior = [{ product_id: afn.id, qty_milli: 1000, unit_minor: 6500 }];
const correction = picker("out", "65", "AFN", prior);
correction.quote("32.5");
assert.equal(
  correction.apply().amount,
  "65",
  "An entered new-currency amount remains independent of the old total",
);
assert.equal(correction.useTotal(), "2");

const quantityOnly = picker("out", "15");
quantityOnly.add(afn);
quantityOnly.quote("0");
assert.equal(quantityOnly.applyButton().disabled, true);
quantityOnly.quote("");
assert.deepEqual(quantityOnly.apply(), {
  amount: "15",
  lines: [{ product_id: afn.id, qty_milli: 1000, unit_minor: 0 }],
});

const historical = picker("out", "7", "USD", [
  { product_id: usd.id, qty_milli: 1000, unit_minor: 700 },
]);
assert.equal(historical.field(copy.price + " · USD").value, "7");
const reversal = picker(
  "in",
  "",
  "USD",
  [{ product_id: usd.id, qty_milli: 1000, unit_minor: 600 }],
  "out",
);
assert.equal(reversal.requiresRepricing, true);
assert.equal(reversal.field(copy.price + " · USD").value, "4.5");
assert.deepEqual(reversal.apply(), {
  amount: "4.5",
  lines: [{ product_id: usd.id, qty_milli: 1000, unit_minor: 450 }],
});
// A newer market price waits for the next sale.
market = dollarAt("64", "66");
const today = picker("out");
today.add(afn);
assert.equal(today.field("RateField").rate, "65");
market = dollarAt("65", "67");
assert.equal(today.field("RateField").rate, "65");
assert.deepEqual(today.apply(), {
  amount: "1",
  lines: [{ product_id: afn.id, qty_milli: 1000, unit_minor: 100 }],
});
console.log(
  "PASS stock picker currency quotes, purchase costs, manual amounts, and quantity-only movements",
);
