// Exercise both in-place creation paths without writing a ledger or device contacts.
import assert from "node:assert/strict";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";
import type { BillCustomer } from "../bill-book";

const common = {
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "react-native": {
    Keyboard: { dismiss() {} },
    Platform: { OS: "ios" },
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 },
  },
  "../lib/bill-book-copy": require("../bill-book-copy"),
  "../lib/colors": require("../colors"),
  "../lib/customer-reference": { customerReference: (item: BillCustomer) => item.phone || item.id },
  "../lib/digits": require("../digits"),
  "../lib/direction": {
    useIsRTL: () => false,
    textDir: () => ({}),
    rowDir: () => ({}),
    ltrIsolate: (s: string) => s,
    bidiIsolate: (s: string) => s,
  },
  "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
  "../lib/inventory-copy": require("../inventory-copy"),
  "../lib/inventory-model": require("../inventory-model"),
  "../lib/inventory-view": require("../inventory-view"),
  "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
  "./Button": { Button: "Button" },
  "./FormField": { FormField: "Field" },
  "./ProductBarcodeScanner": { ProductBarcodeScanner: "Scanner" },
  "./PageSheet": {
    SheetScrollView: "Scroll",
    SheetFlatList: "List",
    SheetKeyboardAvoidingView: "Keyboard",
  },
  "./ProtectedModal": { ProtectedModal: "Modal" },
  "./SettingsScreen": { ScreenHeader: "Header" },
  "./SheetBackdrop": { useSheetMotionPreference: () => true },
  "./SheetSurface": { SheetSurface: "Surface" },
};
const props = (hooks: ReturnType<typeof uiHooks>, type: string, i = 0) =>
  nodes(hooks.tree).filter((n) => n.type === type)[i]?.props;

async function product() {
  const hooks = uiHooks();
  const { BillPicker } = compileUI("../../components/BillPicker", {
    ...common,
    react: hooks.react,
    "../lib/search": require("../search"),
    "../lib/transaction-view": require("../transaction-view"),
    "./BillAddCustomer": { BillAddCustomer: "Customer", useBillCustomerAccess: () => false },
    "./InventoryControls": { ProductEditor: "Editor" },
  });
  const current = { value: false };
  const products = [{ id: "old", name: "Soap", sku: "001" }];
  const inventory = {
    canManage: true,
    vaultId: "shop",
    products,
    isCurrent: () => current.value,
    saveProduct: async () => "new",
  };
  const selected: string[] = [];
  const render = () =>
    hooks.render(() =>
      BillPicker({
        mode: "product",
        products,
        inventory,
        vault: "shop",
        currency: "USD",
        close: assert.fail,
        select: (p: { id: string }) => selected.push(p.id),
      }),
    );
  const add = () => props(hooks, "List").ListHeaderComponent?.props;
  render();
  assert.ok(!add(), "an expired Gold session cannot create products");
  current.value = true;
  inventory.canManage = false;
  render();
  assert.ok(!add(), "an inventory viewer cannot create products");
  inventory.canManage = true;
  render();
  props(hooks, "Field").onChangeText("Soap");
  add().onPress();
  render();
  assert.equal(props(hooks, "Editor").initialName, "Soap");
  props(hooks, "Editor").close();
  render();
  assert.equal(props(hooks, "Field").value, "Soap");
  props(hooks, "Field").accessory.props.onScan("000234");
  add().onPress();
  render();
  const editor = props(hooks, "Editor");
  assert.equal(editor.initialSku, "000234");
  assert.equal(editor.currency, "USD");
  const form = uiHooks();
  const { ProductEditor } = compileUI("../../components/InventoryControls", {
    ...common,
    react: form.react,
    "../lib/currency": { getEnabledCurrencies: async () => ["USD"] },
    "../lib/money": require("../money"),
    "../lib/product-barcode": require("../product-barcode"),
    "../lib/transaction-copy": require("../transaction-copy"),
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
  });
  form.render(() => ProductEditor(editor));
  assert.equal(props(form, "Field", 1).value, "000234");
  props(form, "Field").onChangeText("Soap");
  form.render();
  props(form, "Button").onPress();
  await settleUI();
  render();
  assert.deepEqual(selected, [], "never infer the ID by name from stale inventory");
  products.push({ id: "new", name: "Soap", sku: "000234" });
  render();
  render();
  assert.deepEqual(selected, ["new"]);
  form.unmount();
  hooks.unmount();
}

async function customer() {
  const hooks = uiHooks();
  let active = "shop";
  let allowed = true;
  const guard = deferred<{ state: string }>();
  const selected: BillCustomer[] = [];
  const customers: BillCustomer[] = [
    { id: "existing", name: "Ali", phone: "+93701234567", shared: true, balances: [] },
  ];
  const writes: unknown[][] = [];
  const { BillAddCustomer } = compileUI("../../components/BillAddCustomer", {
    ...common,
    react: hooks.react,
    "../lib/contacts-sync": {
      splitName: (name: string) => ({ firstName: name, lastName: null }),
    },
    "../lib/db": {
      getActiveVaultArchivedState: () => guard.promise,
      createPerson: async (...args: unknown[]) => {
        writes.push(args);
        return { ok: true, id: "created" };
      },
    },
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => active,
      getSessionAccountIdSync: () => "owner",
      onAccountIdentityChanged: () => () => {},
    },
    "../lib/event-log": {},
    "../lib/use-vault-role": {},
    "../lib/phone": compileUI("../phone", {
      "./db": {},
      "./digits": require("../digits"),
      "./phone-countries": require("../phone-countries"),
      "libphonenumber-js/core": require("libphonenumber-js/core"),
      "libphonenumber-js/metadata.min.json": require("libphonenumber-js/metadata.min.json"),
    }),
    "../lib/person-new-matches": require("../person-new-matches"),
    "./CountryPickerSheet": { CountryPickerSheet: "Country" },
  });
  const setSaving = () => {};
  const render = () =>
    hooks.render(() =>
      BillAddCustomer({
        vault: "shop",
        allowed,
        due: true,
        query: "۰۷۰۱۲۳۴۵۶۷",
        setSaving,
        customers: [...customers],
        select: (customer: BillCustomer) => selected.push(customer),
      }),
    );
  render();
  const button = () => props(hooks, "Button");
  assert.equal(props(hooks, "Field", 1).value, "0701234567");
  props(hooks, "Field").onChangeText("Ali");
  render();
  assert.ok(button().disabled);
  const shared = props(hooks, "Pressable", 1);
  assert.ok(shared.disabled, "a shared match cannot carry the bill balance");
  shared.onPress();
  assert.equal(selected.length, 0);
  props(hooks, "Field", 1).onChangeText("");
  render();
  assert.equal(button().label, "Add a separate customer");
  const stale = button().onPress();
  active = "other";
  guard.resolve({ state: "ok" });
  await stale;
  assert.deepEqual(writes, [], "a delayed archive check cannot write in another book");
  active = "shop";
  allowed = false;
  render();
  await button().onPress();
  assert.deepEqual(writes, []);
  allowed = true;
  render();
  await Promise.all([button().onPress(), button().onPress()]);
  assert.deepEqual(writes, [["Ali", null, null, "AF"]]);
  render();
  assert.equal(selected.length, 0, "save waits for a directory containing the new customer");
  assert.equal(button().disabled, true);
  customers.push({ id: "created", name: "Ali", phone: null, shared: false, balances: [] });
  render();
  render();
  assert.deepEqual(
    selected.map((c) => c.id),
    ["created"],
  );
  hooks.unmount();
}

void Promise.all([customer(), product()]).then(() =>
  console.log(
    "PASS bill picker creation, scope, duplicate contacts, Gold access and exact product identity",
  ),
);
