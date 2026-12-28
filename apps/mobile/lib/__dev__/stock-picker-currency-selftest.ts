import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { useStockSelection } from "../../components/StockPicker";
import { inventoryCopy } from "../inventory-copy";
import type { Product, StockLine } from "../inventory-model";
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
  { products = [usd, afn], captureSaleCost = false } = {},
) {
  const inventory = {
    products,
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
      priceInput: (minor: number) => (minor ? String(fromMinorUnits(minor)) : ""),
    },
    "./inventory/ProductForm": { ProductForm: "ProductForm" },
    "./ProductBarcodeScanner": { ProductBarcodeScanner: "Scanner" },
    "./ProductPhoto": { ProductThumbnail: "ProductThumbnail" },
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
        captureSaleCost,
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
  const list = () => details().find((node) => node.type === "FlatList")!.props;
  const lines = () => nodes(list().ListHeaderComponent);
  const field = (label: string) =>
    lines().find((node) => node.props.label === label || node.type === label)!.props;
  return {
    requiresRepricing: selection.invalid,
    add(product: Product) {
      const { data, renderItem } = list();
      assert.ok(data.includes(product));
      renderItem({ item: product }).props.onPress();
    },
    offers: (product: Product) => list().data.includes(product),
    /** What stands in the lines, without the marks that keep a number in its place. */
    reads: () =>
      lines()
        .filter((node) => node.type === "Text")
        .map((node) => String([node.props.children].flat().join("")))
        .join("\n")
        .replace(/[\u200e\u200f\u2066-\u2069]/g, "")
        .replaceAll("\u00a0", " "),
    sizes: () =>
      lines()
        .filter((node) => node.type === "Segments")
        .map((node) => node.props),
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
market = null;

// Eggs come in cartons of six trays with 30 pieces each. Each line says its size.
const [piece, tray, carton] = [1, 30, 180].map((factor, at) => ({
  id: randomUUID(),
  name: ["piece", "tray", "carton"][at],
  factor,
}));
const eggs: Product = {
  ...usd,
  id: randomUUID(),
  name: "Eggs",
  unit: "carton",
  price_minor: 1800,
  cost_minor: 1620,
  on_hand_milli: 361000,
  sizes: [{ ...piece, price_minor: 12 }, tray, carton],
};
const asSize = (size: typeof piece) => ({
  size_id: size.id,
  size: size.name,
  size_factor: size.factor,
});
const shop = { products: [eggs], captureSaleCost: true };
const cost = { unit_cost_minor: 1620, cost_factor: 180 };
const price = copy.price + " · USD";

const eggSale = picker("out", "", undefined, undefined, undefined, shop);
eggSale.add(eggs);
assert.match(eggSale.reads(), /2 cartons, 1 piece/, "What is left is said in its sizes");
assert.equal(eggSale.field(copy.qty + " · carton").calculatorPrecision, 0, "Whole goods");
assert.deepEqual(
  eggSale.sizes().map(({ value, options }) => [value, options.map((o: any) => o.name)]),
  [[carton.id, ["carton", "tray", "piece"]]],
);
eggSale.sizes()[0].onChange(piece.id);
assert.equal(eggSale.field(price).value, "0.12", "The size brings its own price");
eggSale.field(copy.qty + " · piece").onChangeText("5");
assert.match(eggSale.reads(), /1 carton, 5 trays, 26 pieces/);
eggSale.field(copy.qty + " · piece").onChangeText("5.5");
assert.equal(eggSale.applyButton().disabled, true, "Half an egg is not sold");
eggSale.field(copy.qty + " · piece").onChangeText("5");
// The same product once more, in another size. Both lines count against the stock.
eggSale.add(eggs);
assert.deepEqual(
  eggSale.sizes().map(({ value, options }) => [value, options.length]),
  [
    [carton.id, 2],
    [piece.id, 2],
  ],
  "A size with a line of its own is not offered again",
);
eggSale.field(copy.qty + " · carton").onChangeText("2");
assert.match(eggSale.reads(), /Below zero 4 pieces/);
eggSale.add(eggs);
assert.equal(eggSale.offers(eggs), false, "Every size has its line");
eggSale.field(copy.qty + " · tray").onChangeText("1");
assert.equal(eggSale.field(copy.qty + " · tray").value, "1");
assert.deepEqual(eggSale.apply(), {
  amount: "39.6",
  lines: [
    { product_id: eggs.id, qty_milli: 1000, unit_minor: 300, ...asSize(tray), ...cost },
    { product_id: eggs.id, qty_milli: 2000, unit_minor: 1800, ...asSize(carton), ...cost },
    { product_id: eggs.id, qty_milli: 5000, unit_minor: 12, ...asSize(piece), ...cost },
  ],
});

// Changing a recorded line keeps its size, its price and what it cost then.
const recorded = [
  {
    product_id: eggs.id,
    qty_milli: 2000,
    unit_minor: 350,
    ...asSize(tray),
    unit_cost_minor: 1500,
    cost_factor: 180,
  },
];
const eggEdit = picker("out", "7", "USD", recorded, "out", shop);
eggEdit.field(copy.qty + " · tray").onChangeText("3");
assert.deepEqual(eggEdit.apply(), { amount: "10.5", lines: [{ ...recorded[0], qty_milli: 3000 }] });

// A line from before the sizes stays as it was written, also half a carton.
const early = [{ product_id: eggs.id, qty_milli: 500, unit_minor: 1800 }];
const earlier = picker("out", "9", "USD", early, "out", { ...shop, captureSaleCost: false });
assert.deepEqual(earlier.apply(), { amount: "9", lines: early });
earlier.field(copy.qty + " · carton").onChangeText("1.5");
assert.equal(earlier.applyButton().disabled, true);
earlier.sizes()[0].onChange(tray.id);
earlier.field(copy.qty + " · tray").onChangeText("3");
assert.deepEqual(earlier.apply().lines, [
  { product_id: eggs.id, qty_milli: 3000, unit_minor: 300, ...asSize(tray) },
]);
// Added once more, the original unit is taken by the line from before the sizes.
const twice = picker("out", "18", "USD", early, "out", { ...shop, captureSaleCost: false });
twice.add(eggs);
assert.deepEqual(
  twice.sizes().map(({ options }) => options.map((size: { name: string }) => size.name)),
  [
    ["tray", "piece"],
    ["carton", "piece"],
  ],
  "The store takes each size once, so it isn't offered twice",
);
// A size that was taken away can stay on a line, but not in another number.
const gone = { ...eggs, sizes: [piece, carton, { ...tray, retired: true }] };
const old = picker("out", "7", "USD", recorded, "out", { ...shop, products: [gone] });
assert.equal(old.applyButton().disabled, false);
old.field(copy.qty + " · tray").onChangeText("3");
assert.equal(old.applyButton().disabled, true);
old.sizes()[0].onChange(piece.id);
assert.equal(old.applyButton().disabled, false);
assert.equal(old.apply().lines[0].size, "piece");

console.log(
  "PASS stock picker currency quotes, purchase costs, manual amounts, quantity-only movements and sizes",
);
