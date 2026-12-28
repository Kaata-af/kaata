// The add and edit form of the new Inventory: what it saves, and what it never does.
import assert from "node:assert/strict";
import type { Product, ProductInput } from "../inventory-model";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const direction = {
  useIsRTL: () => true,
  textDir: () => ({}),
  rowDir: () => ({}),
  ltrIsolate: (s: string) => s,
};
const eggs: Product = {
  kind: "product",
  id: "eggs",
  mutation_id: "m",
  revision: 3,
  status: "saved",
  name: "تخم مرغ",
  sku: "101",
  unit: "کارتن",
  category: "",
  currency: "AFN",
  price_minor: 180000,
  cost_minor: 162000,
  opening_milli: 4000,
  low_milli: 1000,
  archived: false,
  on_hand_milli: 720000,
  sizes: [
    { id: "00000000-0000-4000-8000-000000000001", name: "دانه", factor: 1, price_minor: 1100 },
    { id: "00000000-0000-4000-8000-000000000002", name: "کارتن", factor: 180 },
  ],
} as Product;

function screen(options: { original?: Product; currencies?: string[]; offerSizes?: boolean } = {}) {
  const hooks = uiHooks();
  const saves: { input: ProductInput; original?: Product; photo?: unknown }[] = [];
  const closed: unknown[][] = [];
  const photo: { draft?: unknown; busy: boolean } = { busy: false };
  const store = { failure: undefined as unknown };
  const words = require("../stock-copy").stockCopy.fa;
  const { ProductForm } = compileUI("../../components/inventory/ProductForm", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (x: unknown) => x },
      Text: "Text",
      View: "View",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../lib/colors": require("../colors"),
    "../../lib/currency": {
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async () => options.currencies ?? ["AFN"],
      hasCurrencyChoice: (value: string, all: string[]) => all.some((code) => code !== value),
      amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
    },
    "../../lib/edit-text": { editText: (key: string) => key },
    "../../lib/i18n": { t: (key: string) => key },
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/inventory-model": require("../inventory-model"),
    "../../lib/inventory-units": require("../inventory-units"),
    "../../lib/inventory-view": require("../inventory-view"),
    "../../lib/product-barcode": require("../product-barcode"),
    "../../lib/stock-text": require("../stock-text"),
    "../../lib/tokens": { space: {}, radius: {}, typography: { labelBold: {}, numRow: {} } },
    "../../lib/transaction-copy": require("../transaction-copy"),
    "../ConfirmDialog": { ConfirmDialog: "Confirm" },
    "../CurrencySelector": { CurrencySelector: "Currency" },
    "../FormField": { FormField: "Field", LTR_INPUT: {} },
    "../InventoryControls": {
      priceInput: (minor: number) => (minor ? String(minor / 100) : ""),
    },
    "../PageSheet": { SheetScrollView: "Scroll", SheetKeyboardAvoidingView: "Keyboard" },
    "../ProductBarcodeScanner": { ProductBarcodeScanner: "Scanner" },
    "../ProductPhoto": { useProductPhotoEditor: () => ({ ...photo, tile: null, notice: null }) },
    "../ProtectedModal": { ProtectedModal: "Modal" },
    "../SettingsScreen": { ScreenHeader: "Header" },
    "../SheetBackdrop": { useSheetMotionPreference: () => true },
    "../SheetSurface": { SheetSurface: "Surface" },
    "../useDraftDismissal": {
      useDraftDismissal: (dirty: boolean, busy: boolean) => ({
        sheet: busy ? "locked" : dirty ? "guarded" : "dismissible",
        dismiss() {},
        dialog: null,
      }),
    },
    "./parts": {
      Heading: "Heading",
      p: {},
      useLocaleText: () => ({ c: words, rtl: true, row: {}, dir: {}, locale: "fa", ...direction }),
    },
  });
  const inventory = {
    vaultId: "shop",
    canManage: true,
    products: [{ ...eggs }, { ...eggs, id: "tea", sku: "555", unit: "کیلو", category: "چای" }],
    saveProduct: async (input: ProductInput, original?: Product, draft?: unknown) => {
      if (store.failure) throw store.failure;
      saves.push({ input, original, photo: draft });
      return "new";
    },
  };
  const render = () =>
    hooks.render(() =>
      ProductForm({
        inventory,
        original: options.original,
        offerSizes: options.offerSizes,
        close: (...answer: unknown[]) => closed.push(answer),
      }),
    );
  const all = (type: string) => nodes(hooks.tree).filter((n) => n.type === type);
  const field = (label: string) =>
    all("Field").find((n) => String(n.props.label).startsWith(label))?.props;
  /** Without the marks that keep a word in its own direction. */
  const titled = (label: string) => field(label)!.label.replace(/[\u2066-\u2069]/g, "");
  /** Chips are small components of the form itself. */
  const chip = (label: string) =>
    nodes(hooks.tree).find((n) => typeof n.type === "function" && n.props.label === label)?.props;
  render();
  return {
    all,
    chip,
    closed,
    field,
    hooks,
    inventory,
    photo,
    render,
    saves,
    store,
    titled,
    words,
    save: () => all("EntrySaveBar")[0].props.action,
    says: () => nodes(all("EntrySaveBar")[0]).map((n) => n.props.children),
    async write(label: string, value: string) {
      field(label)!.onChangeText(value);
      render();
    },
  };
}

async function add() {
  const f = screen({ offerSizes: true });
  const c = f.words;
  await settleUI();
  f.render();
  assert.equal(f.save().disabled, true, "a product needs a name");
  assert.equal(
    f.all("Keyboard")[0].props.saveAction,
    undefined,
    "the number pad must not offer to save the whole product",
  );
  assert.equal(f.all("Field").length, 2, "a name and a price, everything else waits");
  assert.ok(f.titled(c.sellingPrice).includes("فی دانه (AFN)"));
  assert.equal(f.field(c.sellingPrice)!.trailing, undefined, "one currency is no choice");
  await f.write(c.name, " چای سبز ");
  assert.equal(f.save().disabled, false, "a name is enough");
  assert.equal(f.all("Modal")[0].props.sheet, "guarded");
  f.chip("کیلو")!.onPress();
  f.render();
  assert.ok(f.titled(c.sellingPrice).includes("فی کیلو"));
  f.chip(c.barcode)!.onPress();
  f.render();
  assert.equal(f.chip(c.barcode), undefined);
  await f.write(c.barcode, "555");
  assert.equal(f.save().disabled, true, "two products can't have one barcode");
  await f.write(c.barcode, "556");
  f.chip(c.stockNow)!.onPress();
  f.render();
  await f.write(c.stockNow, "2.5");
  f.chip(c.cartonPiece)!.onPress();
  f.render();
  assert.equal(f.save().label, c.saveAndGoOn);
  f.photo.draft = "picture";
  f.render();
  f.save().onPress();
  await settleUI();
  assert.deepEqual(f.saves, [
    {
      input: {
        name: "چای سبز",
        unit: "کیلو",
        category: "",
        sku: "556",
        currency: "AFN",
        opening_milli: 2500,
        low_milli: 0,
        price_minor: 0,
        cost_minor: 0,
        archived: false,
      },
      original: undefined,
      photo: "picture",
    },
  ]);
  assert.deepEqual(f.closed[0].slice(1), ["new", true], "and it goes on to the sizes");
  f.hooks.unmount();
}

async function edit() {
  const f = screen({ original: eggs, currencies: ["AFN", "USD"] });
  const c = f.words;
  await settleUI();
  f.render();
  assert.equal(f.save().disabled, true, "nothing changed yet");
  assert.equal(f.chip("کیلو"), undefined, "the unit of a saved product is fixed");
  assert.equal(f.chip(c.stockNow), undefined, "and so is its first count");
  assert.equal(f.chip(c.cartonPiece), undefined, "its sizes have their own page");
  await f.write(c.name, "تخم");
  f.save().onPress();
  await settleUI();
  assert.deepEqual(f.saves[0].input.sizes, eggs.sizes, "an edit keeps every size and its price");
  assert.equal(f.saves[0].input.opening_milli, 4000);
  assert.equal(f.saves[0].original, eggs);
  f.hooks.unmount();
}

async function currency() {
  const f = screen({ original: eggs, currencies: ["AFN", "USD"] });
  const c = f.words;
  await settleUI();
  f.render();
  const price = () => f.field(c.sellingPrice)!;
  assert.deepEqual(price().trailing.props.allowedCurrencies, ["AFN", "USD"]);
  assert.equal(price().calculatorAccessory.type, "Currency", "it stays while the pad is open");
  assert.equal(f.field(c.purchaseCost)!.calculatorAccessory.type, "Currency");
  const choose = (code: string) => {
    price().calculatorAccessory.props.onChange(code);
    f.render();
  };
  choose("USD");
  assert.equal(price().value, "", "1,800 afghani are not 1,800 dollars");
  assert.equal(f.field(c.purchaseCost)!.value, "");
  choose("AFN");
  assert.equal(price().value, "1800");
  assert.equal(f.field(c.purchaseCost)!.value, "1620");
  await f.write(c.sellingPrice, "26");
  choose("USD");
  assert.equal(price().value, "26", "what somebody just typed is what they mean");
  f.save().onPress();
  await settleUI();
  const [{ input }] = f.saves;
  assert.equal(input.currency, "USD");
  assert.equal(input.price_minor, 2600);
  assert.equal(input.cost_minor, 0);
  assert.deepEqual(
    input.sizes!.map((size) => size.price_minor),
    [undefined, undefined],
    "a piece doesn't keep its afghani price in a dollar product",
  );
  f.hooks.unmount();
}

async function refused() {
  const f = screen({ original: eggs });
  await f.write(f.words.name, "تخم");
  f.store.failure = Object.assign(new Error(), { code: "changed" });
  f.save().onPress();
  await settleUI();
  f.render();
  assert.ok(f.says().includes("changedSince"), "another phone's change is not overwritten");
  assert.equal(f.closed.length, 0);
  assert.equal(f.save().disabled, false, "and what was typed is still there");
  f.hooks.unmount();

  // Only a product that waits for a decision asks before it goes over the other one.
  const waiting = screen({ original: { ...eggs, status: "conflict" } as Product });
  waiting.save().onPress();
  await settleUI();
  waiting.render();
  assert.equal(waiting.saves.length, 0);
  assert.equal(waiting.all("Confirm")[0].props.visible, true);
  waiting.all("Confirm")[0].props.onConfirm();
  await settleUI();
  assert.equal(waiting.saves.length, 1);
  waiting.hooks.unmount();
}

async function main() {
  await add();
  await edit();
  await currency();
  await refused();
  console.log("PASS product form: one field is enough, sizes kept, nothing converted");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
