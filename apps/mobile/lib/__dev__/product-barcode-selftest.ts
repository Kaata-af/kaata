import assert from "node:assert/strict";
import { inventoryCopy } from "../inventory-copy";
import { sameProductCode, scannedProductCode } from "../product-barcode";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const upc = "036000291452";
const ean = "0" + upc;
assert.ok(sameProductCode(upc, ean) && sameProductCode(ean, upc));
assert.ok(sameProductCode("Tea-1 ", "tea-1"));
assert.ok(!sameProductCode("000001", "1"));
assert.ok(!sameProductCode("036000291453", "0036000291453"), "invalid GTIN checksum");
for (const [type, value] of [
  ["ean13", ean],
  ["ean8", "00012345"],
  ["upc_a", upc],
  ["upc_e", "01234565"],
  ["code128", "000AB-12"],
])
  assert.equal(scannedProductCode(type, value), value);
for (const [type, value] of [
  ["qr", "https://example.invalid"],
  ["code128", "foo\nbar"],
  ["code128", "a".repeat(51)],
  ["code128", ""],
  ["ean13", "123"],
])
  assert.equal(scannedProductCode(type, value), null);

async function run(locale: keyof typeof inventoryCopy) {
  const hooks = uiHooks();
  let focused = true,
    privateScreen = false,
    requests = 0;
  let permission = deferred<{ granted: boolean }>();
  const scans: string[] = [];
  const state = {
    currentState: "active",
    addEventListener: () => ({ remove() {} }),
  };
  const base = {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      AppState: state,
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      TextInput: "Input",
      StyleSheet: { create: (x: unknown) => x },
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      textDir: () => ({}),
      rowDir: () => ({}),
    },
    "../lib/i18n": { getLocale: () => locale, t: (key: string) => key },
    "../lib/product-barcode": require("../product-barcode"),
    "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
    "./Button": { Button: "Button" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SheetSurface": { SheetSurface: "Surface" },
  };
  const { ProductBarcodeScanner } = compileUI("../../components/ProductBarcodeScanner", {
    ...base,
    "expo-router": { useIsFocused: () => focused },
    "expo-camera": {
      CameraView: "Camera",
      Camera: {
        requestCameraPermissionsAsync: () => {
          requests++;
          return permission.promise;
        },
      },
    },
    "../lib/app-lock-privacy": { getAppLockPrivacy: () => privateScreen },
  });
  const props = (type: string) => nodes(hooks.tree).find((node) => node.type === type)?.props;
  const onScan = (value: string) => scans.push(value);
  hooks.render(() => ProductBarcodeScanner({ onScan }));
  assert.equal(requests, 0);
  assert.ok(!props("Camera"));
  const start = props("Pressable")!.onPress;
  void start();
  void start();
  assert.equal(requests, 1, "only one request on rapid taps");
  permission.resolve({ granted: false });
  await settleUI();
  hooks.render();
  assert.ok(!props("Camera"));
  assert.match(props("Button")!.label, locale === "en" ? /type/i : /\p{Script=Arabic}/u);
  props("Button")!.onPress();
  hooks.render();
  assert.ok(!props("Modal"));
  permission = deferred();
  permission.resolve({ granted: true });
  const open = async () => {
    await props("Pressable")!.onPress();
    hooks.render();
    return props("Camera")!;
  };
  const first = await open();
  assert.equal(props("Modal")!.sheet, "dismissible");
  assert.deepEqual(first.barcodeScannerSettings.barcodeTypes, [
    "ean13",
    "ean8",
    "upc_a",
    "upc_e",
    "code128",
  ]);
  const result = { type: "upc_a", data: upc };
  state.currentState = "background";
  first.onBarcodeScanned(result);
  state.currentState = "active";
  privateScreen = true;
  first.onBarcodeScanned(result);
  privateScreen = false;
  assert.equal(scans.length, 0);
  first.onBarcodeScanned(result);
  first.onBarcodeScanned(result);
  hooks.render();
  assert.deepEqual(scans, [upc]);
  const second = await open();
  first.onBarcodeScanned(result);
  second.onMountError();
  second.onBarcodeScanned(result);
  hooks.render();
  assert.ok(!props("Camera") && props("Button"));
  props("Button")!.onPress();
  hooks.render();
  const third = await open();
  focused = false;
  hooks.render();
  assert.ok(!props("Camera"));
  third.onBarcodeScanned(result);
  assert.deepEqual(scans, [upc]);
  focused = true;
  hooks.render();
  permission = deferred();
  const asking = props("Pressable")!.onPress();
  hooks.unmount();
  permission.resolve({ granted: true });
  await asking;
  assert.equal(hooks.lateWrites, 0);

  const editor = uiHooks();
  const { ProductSearch, ProductEditor } = compileUI("../../components/InventoryControls", {
    ...base,
    react: editor.react,
    "../lib/currency": {
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async (vault: string) => (vault === "multi" ? ["AFN", "USD"] : ["AFN"]),
      hasCurrencyChoice: (code: string, choices: string[]) =>
        choices.some((choice) => choice !== code),
      amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
    },
    "../lib/inventory-copy": require("../inventory-copy"),
    "../lib/inventory-model": require("../inventory-model"),
    "../lib/inventory-view": require("../inventory-view"),
    "../lib/money": require("../money"),
    "../lib/transaction-copy": require("../transaction-copy"),
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./FormField": { FormField: "Field" },
    "./PageSheet": {
      SheetScrollView: "ScrollView",
      SheetKeyboardAvoidingView: "KeyboardAvoidingView",
    },
    "./ProductBarcodeScanner": { ProductBarcodeScanner },
    "./ProductPhoto": { useProductPhotoEditor: () => ({ busy: false }) },
  });
  const search = (scan?: typeof onScan) =>
    nodes(ProductSearch({ value: "", set: onScan, scan })).find(
      (n) => n.type === ProductBarcodeScanner,
    );
  assert.ok(!search());
  search(onScan)!.props.onScan("001");
  assert.deepEqual(scans, [upc, "001"]);
  const saves: any[] = [];
  const inventory = {
    vaultId: "single",
    canManage: true,
    products: [{ id: "item", sku: upc, unit: "kg", category: "Groceries" }],
    saveProduct: async (input: any) => saves.push(input),
  };
  let closed = 0;
  editor.render(() => ProductEditor({ inventory, close: () => closed++ }));
  const modal = () => editor.tree.props;
  assert.equal(modal().sheet, "dismissible");
  const field = (label: string) =>
    nodes(editor.tree).find((n) => n.type === "Field" && n.props.label === label)!.props;
  const save = () => nodes(editor.tree).find((n) => n.type === "Button")!.props;
  const copy = inventoryCopy[locale];
  await settleUI();
  editor.render();
  const currency = () => nodes(editor.tree).find((n) => n.type === "Currency");
  assert.equal(currency(), undefined);
  assert.ok(field(`${copy.salePrice} (AFN)`));
  assert.ok(field(`${copy.costPrice} (AFN)`));
  const sku = () => field(copy.sku);
  field(copy.name).onChangeText("Tea");
  field(copy.unit).onFocus();
  editor.render();
  nodes(editor.tree)
    .find((n) => n.type === "Pressable" && nodes(n).some((child) => child.props.children === "kg"))!
    .props.onPress();
  editor.render();
  assert.equal(field(copy.unit).value, "kg");
  field(copy.unit).onBlur();
  sku().accessory.props.onScan(ean);
  editor.render();
  assert.equal(sku().error, copy.duplicate);
  assert.ok(save().disabled);
  save().onPress();
  assert.equal(saves.length, 0);
  sku().onChangeText("0012");
  editor.render();
  assert.equal(sku().value, "0012", "manual entry still works");
  sku().accessory.props.onScan("000123");
  editor.render();
  assert.ok(!save().disabled);
  assert.equal(modal().sheet, "guarded");
  modal().onRequestClose();
  editor.render();
  const leave = nodes(editor.tree).find((n) => n.type === "Confirm")!.props;
  assert.ok(leave.visible && leave.destructive);
  assert.equal(modal().sheet, "locked");
  leave.onCancel();
  editor.render();
  assert.equal(closed, 0);
  assert.equal(sku().value, "000123");
  save().onPress();
  editor.render();
  assert.equal(modal().sheet, "locked");
  modal().onRequestClose();
  assert.equal(closed, 0);
  await settleUI();
  assert.equal(saves[0].sku, "000123");
  assert.equal(saves[0].currency, "AFN");
  assert.equal(closed, 1);
  inventory.vaultId = "multi";
  editor.render();
  await settleUI();
  editor.render();
  assert.deepEqual(currency()!.props.allowedCurrencies, ["AFN", "USD"]);
  assert.ok(field(copy.salePrice));
  editor.unmount();
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) await run(locale);
  console.log("PASS product barcodes, permissions, manual entry, UPC aliases and stale scans");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
