import assert from "node:assert/strict";
import { BILL_ITEM_LIMIT } from "../bill-book";
import { inventoryCopy, inventoryPreviewCopy } from "../inventory-copy";
import type { Product } from "../inventory-model";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const copy = inventoryCopy.en;
const shared = {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": {
    FlatList: "FlatList",
    Keyboard: { dismiss() {} },
    Pressable: "Pressable",
    StyleSheet: { create: (styles: object) => styles },
    Text: "Text",
    View: "View",
  },
  "../lib/colors": { colors: {} },
  "../lib/direction": {
    ltrIsolate: String,
    rowDir: () => ({}),
    textDir: () => ({}),
    useIsRTL: () => false,
  },
  "../lib/i18n": { getLocale: () => "en" },
  "../lib/inventory-copy": { inventoryCopy, inventoryPreviewCopy },
  "../lib/tokens": { space: { sm: 8, lg: 16 }, typography: {} },
};

async function preferences() {
  const stored = new Map<string, string>();
  const pending = deferred<void>();
  const writes: string[] = [];
  const scope = JSON.stringify(["account", "shop"]);
  const module = (hooks: ReturnType<typeof uiHooks>, focused: () => boolean) =>
    compileUI("../../components/InventoryTabs", {
      ...shared,
      react: hooks.react,
      "expo-router": { useIsFocused: focused },
      "../lib/db": {
        setAppMeta: async (key: string, value: string) => {
          writes.push(value);
          if (writes.length === 1) await pending.promise;
          stored.set(key, value);
        },
      },
      "../lib/db-tx": { getAppMetaSync: (key: string) => stored.get(key) ?? null },
    }).InventoryTabs;
  let focused = true;
  const hooks = uiHooks();
  const InventoryTabs = module(hooks, () => focused);
  const props = { scope, products: jsx("Products", {}), pos: jsx("POS", {}) };
  const render = () => hooks.render(() => InventoryTabs(props));
  const tab = (name: "pos" | "products") =>
    nodes(hooks.tree).find((node) => node.props.testID === `inventory-tab-${name}`)!.props;
  render();
  assert.equal(tab("products").accessibilityState.selected, true, "A tab stands on the first frame");
  assert.ok(nodes(hooks.tree).some((node) => node.type === "Products"));
  await settleUI();
  render();
  assert.equal(tab("products").accessibilityState.selected, true);
  tab("pos").onPress();
  render();
  assert.equal(tab("pos").accessibilityState.selected, true);
  assert.ok(
    nodes(hooks.tree).some((node) => node.type === "Products"),
    "Keep an already visited tab mounted",
  );
  tab("products").onPress();
  render();
  tab("pos").onPress();
  render();
  await settleUI();
  assert.deepEqual(writes, ["pos"], "A delayed save cannot overwrite a subsequent selection");
  pending.resolve();
  await settleUI();
  assert.deepEqual(writes, ["pos", "products", "pos"]);

  // A fresh module has no in-memory tab state, like an app restart.
  const restarted = uiHooks();
  const RestartedTabs = module(restarted, () => true);
  restarted.render(() => RestartedTabs(props));
  assert.ok(
    nodes(restarted.tree).some((node) => node.type === "POS"),
    "The tab chosen last time is there on the first frame, not a moment later",
  );
  assert.ok(!nodes(restarted.tree).some((node) => node.type === "Products"));
  await settleUI();
  restarted.render();
  assert.ok(nodes(restarted.tree).some((node) => node.type === "POS"));
  assert.ok(!nodes(restarted.tree).some((node) => node.type === "Products"));
  for (const otherScope of [
    JSON.stringify(["another", "shop"]),
    JSON.stringify(["account", "another"]),
  ]) {
    const other = uiHooks();
    const OtherTabs = module(other, () => true);
    other.render(() => OtherTabs({ ...props, scope: otherScope }));
    await settleUI();
    other.render();
    assert.ok(nodes(other.tree).some((node) => node.type === "Products"));
  }
  focused = false;
  render();
  focused = true;
  render();
  assert.equal(tab("pos").accessibilityState.selected, true);
}

function checkout() {
  const hooks = uiHooks();
  const routes: object[] = [];
  const product = (name: string, currency: string, sku: string): Product => ({
    id: sku,
    sku,
    name,
    currency,
    category: "Food",
    revision: 1,
    mutation_id: sku,
    kind: "product",
    status: "saved",
    unit: "kg",
    price_minor: 100,
    cost_minor: 50,
    opening_milli: 1000,
    on_hand_milli: 1000,
    low_milli: 0,
    archived: false,
  });
  const tea = product("Tea", "AFN", "036000291452");
  const rice = product("Rice", "USD", "rice-1");
  const otherProducts = Array.from({ length: BILL_ITEM_LIMIT }, (_, index) =>
    product(`Product ${index}`, "AFN", `product-${index}`),
  );
  let current = true;
  const inventory = {
    vaultId: "shop",
    canAccessTransactions: true,
    canCreate: true,
    isCurrent: () => current,
    book: {},
    products: [tea, rice, ...otherProducts],
  };
  const { InventoryPOS } = compileUI("../../components/InventoryPOS", {
    ...shared,
    react: { ...hooks.react, createElement: jsx },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-router": { useRouter: () => ({ push: (route: object) => routes.push(route) }) },
    "../lib/bill-book": { BILL_ITEM_LIMIT },
    "../lib/gold-checkout-intent": {
      goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "pos-intent" } }),
    },
    "../lib/inventory-model": require("../inventory-model"),
    "../lib/inventory-view": require("../inventory-view"),
    "../lib/product-barcode": require("../product-barcode"),
    "../lib/transaction-view": require("../transaction-view"),
    "./BillEditor": { BillEditor: "BillEditor" },
    "./Button": { Button: "Button" },
    "./EmptyState": { EmptyState: "EmptyState" },
    "./FormField": { FormField: "FormField" },
    "./InventoryControls": {
      inventoryStyles: {},
      ProductLabel: "ProductLabel",
      ProductSearch: "ProductSearch",
    },
  });
  const render = () => hooks.render(() => InventoryPOS({ inventory, bottomClearance: 0 }));
  const find = (type: string) => nodes(hooks.tree).find((node) => node.type === type)?.props;
  const button = (label: string) =>
    nodes(hooks.tree).find((node) => node.props.label === label)?.props;
  const add = (item: Product) => find("FlatList")!.renderItem({ item }).props.onPress();
  const cartRow = (item: Product, type: string) =>
    nodes(find("FlatList")!.renderItem({ item })).find((node) => node.type === type)!.props;

  render();
  find("ProductSearch")!.scan("0036000291452"); // iOS EAN-13 representation of the UPC-A SKU.
  add(tea);
  add(rice);
  render();
  button(`${copy.posCart} · 2`)!.onPress();
  render();
  assert.equal(cartRow(tea, "FormField").value, "2");
  assert.equal(cartRow(tea, "FormField").calculatorPrecision, 3);
  cartRow(tea, "FormField").onChangeText("0");
  render();
  assert.equal(button(copy.posReview)!.disabled, true);
  cartRow(tea, "FormField").onChangeText("1.5");
  render();
  button(copy.posReview)!.onPress();
  render();
  const editor = find("BillEditor")!;
  assert.equal(editor.mode, "pos");
  assert.deepEqual(editor.initialProducts, [
    { product: tea, quantity: "1.5" },
    { product: rice, quantity: "1" },
  ]);
  assert.deepEqual(routes, []);
  editor.close();
  render();
  assert.equal(cartRow(tea, "FormField").value, "1.5", "Dismissing checkout preserves the cart");

  inventory.products = [{ ...tea, archived: true }, rice, ...otherProducts];
  render();
  assert.equal(button(copy.posReview)!.disabled, true);
  cartRow(tea, "Pressable").onPress();
  render();
  button(copy.posBrowse)!.onPress();
  render();
  for (const item of otherProducts) add(item);
  render();
  assert.ok(button(`${copy.posCart} · ${BILL_ITEM_LIMIT}`));
  button(copy.posReview)!.onPress();
  render();
  find("BillEditor")!.close("receipt");
  render();
  assert.deepEqual(routes, [{ pathname: "/bill-book", params: { id: "receipt" } }]);
  assert.equal(button(copy.posReview), undefined);
  add(rice);
  render();
  button(copy.posReview)!.onPress();
  render();
  inventory.canAccessTransactions = false;
  render();
  assert.equal(find("BillEditor"), undefined);
  inventory.canAccessTransactions = true;
  render();
  assert.equal(find("BillEditor"), undefined, "Restoring access cannot resurrect an old checkout");
  assert.equal(button(copy.posReview), undefined, "Interrupted checkout cannot be sold twice");
  add(rice);
  render();
  button(copy.posReview)!.onPress();
  render();
  current = false;
  find("BillEditor")!.close("another-receipt");
  render();
  assert.equal(routes.length, 1, "Never open the receipt after a scope change");
  assert.equal(button(copy.posReview), undefined, "A posted cart is still cleared");
  hooks.render(() => InventoryPOS({ bottomClearance: 0 }));
  const upgrade = find("EmptyState")!.action;
  assert.equal(upgrade.props.label, inventoryPreviewCopy.en.upgrade);
  upgrade.props.onPress();
  assert.deepEqual(routes.at(-1), { pathname: "/pro", params: { checkout: "pos-intent" } });
}

void preferences().then(() => {
  checkout();
  console.log(
    "PASS POS tab persistence, catalog and cart, mixed checkout, archived products and role changes",
  );
});
