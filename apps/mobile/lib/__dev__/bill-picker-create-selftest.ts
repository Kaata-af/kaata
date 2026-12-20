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
  "../lib/customer-picker-search": require("../customer-picker-search"),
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
  "./ProductPhoto": {
    ProductThumbnail: "ProductThumbnail",
    useProductPhotoEditor: () => ({ busy: false }),
  },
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
    "../lib/db-tx": { getSessionAccountIdSync: () => "owner" },
    "../lib/transaction-view": require("../transaction-view"),
    "./BillAddCustomer": { BillAddCustomer: "Customer", useBillCustomerAccess: () => false },
    "./InventoryControls": { ProductEditor: "Editor" },
  });
  const current = { value: false };
  const products = [{ id: "old", name: "Soap", sku: "001" }];
  const photo = { id: "photo", uri: "file:///soap.jpg", kind: "image", content_type: "image/jpeg" };
  const savedPhotos: unknown[] = [];
  const inventory = {
    canManage: true,
    vaultId: "shop",
    products,
    isCurrent: () => current.value,
    saveProduct: async (_input: unknown, _original: unknown, draft: unknown) => {
      savedPhotos.push(draft);
      return "new";
    },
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
  const image = { busy: true, draft: photo };
  const { ProductEditor } = compileUI("../../components/InventoryControls", {
    ...common,
    react: form.react,
    "./ProductPhoto": { useProductPhotoEditor: () => image },
    "../lib/currency": {
      getEnabledCurrencies: async () => ["USD"],
      hasCurrencyChoice: (value: string, allowed: string[]) => allowed.some((code) => code !== value),
      amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
    },
    "../lib/money": require("../money"),
    "../lib/product-barcode": require("../product-barcode"),
    "../lib/transaction-copy": require("../transaction-copy"),
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
  });
  form.render(() => ProductEditor(editor));
  assert.equal(props(form, "Modal").sheet, "locked", "Opening the camera locks sheet dismissal");
  assert.equal(props(form, "Field", 1).value, "000234");
  props(form, "Field").onChangeText("Soap");
  form.render();
  assert.equal(props(form, "Button").disabled, true);
  props(form, "Button").onPress();
  await settleUI();
  assert.deepEqual(savedPhotos, [], "cannot submit while the camera is still open");
  image.busy = false;
  form.render();
  assert.equal(props(form, "Modal").sheet, "guarded", "An unsaved photo must not be discarded");
  props(form, "Modal").onRequestClose();
  form.render();
  assert.equal(props(form, "Confirm").visible, true, "A swipe requests discard confirmation");
  props(form, "Confirm").onCancel();
  form.render();
  assert.equal(props(form, "Modal").sheet, "guarded");
  props(form, "Button").onPress();
  await settleUI();
  assert.deepEqual(savedPhotos, [photo], "the product created during billing keeps its photo");
  render();
  assert.deepEqual(selected, [], "never infer the ID by name from stale inventory");
  products.push({ id: "new", name: "Soap", sku: "000234" });
  render();
  render();
  assert.deepEqual(selected, ["new"]);
  form.unmount();
  hooks.unmount();
}

function customerSearch() {
  const hooks = uiHooks();
  let vault = "shop",
    account = "owner",
    limited = false;
  const { BillPicker } = compileUI("../../components/BillPicker", {
    ...common,
    react: hooks.react,
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => vault,
      getSessionAccountIdSync: () => account,
      isLimitedVault: () => limited,
    },
    "../lib/transaction-view": require("../transaction-view"),
    "./BillAddCustomer": { BillAddCustomer: "Customer", useBillCustomerAccess: () => true },
    "./InventoryControls": { ProductEditor: "Editor" },
  });
  const customers: BillCustomer[] = [
    { id: "phone", name: "Ali", phone: "+93701234567", shared: false, balances: [] },
    { id: "long", name: "Shop 123 North", phone: null, shared: false, balances: [] },
    { id: "exact", name: "Shop ١٢٣", phone: null, shared: false, balances: [] },
  ];
  const picked: BillCustomer[] = [];
  const render = () =>
    hooks.render(() =>
      BillPicker({
        mode: "customer",
        vault: "shop",
        customers: [...customers],
        initialCustomerName: " Shop ۱۲۳ ",
        due: true,
        close: assert.fail,
        select: (person: BillCustomer) => picked.push(person),
      }),
    );
  const list = () => props(hooks, "List");
  render();
  assert.equal(props(hooks, "Field").value, "Shop ۱۲۳");
  assert.deepEqual(list().data, [customers[2], customers[1]]);
  assert.equal(list().ListHeaderComponent, undefined);
  assert.equal(list().ListFooterComponent.props.testID, "bill-picker-create");
  assert.deepEqual(picked, [], "a suggested name is never an automatic selection");
  const pick = list().renderItem({ item: customers[2] }).props.onPress;
  vault = "other";
  pick();
  vault = "shop";
  account = "other";
  pick();
  account = "owner";
  limited = true;
  pick();
  limited = false;
  customers[2] = { ...customers[2], shared: true };
  render();
  pick();
  assert.deepEqual(picked, [], "an old row cannot bypass current scope or shared restrictions");
  props(hooks, "Field").onChangeText("۰۷۰۱ ۲۳۴ ۵۶۷");
  render();
  assert.deepEqual(list().data, [customers[0]]);
  props(hooks, "Field").onChangeText("");
  render();
  assert.deepEqual(list().data, customers);
  list().ListHeaderComponent.props.onPress();
  render();
  assert.equal(props(hooks, "Customer").query, "", "clearing the seed also clears the prefill");
  hooks.unmount();
}

async function customer() {
  const hooks = uiHooks();
  let active = "shop";
  let allowed = true;
  let due = true;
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
        if (args[2])
          return { ok: false, error: "phone_conflict", existing: { id: "other", name: "Sam" } };
        return { ok: true, id: "created" };
      },
    },
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => active,
      getSessionAccountIdSync: () => "owner",
      isLimitedVault: () => false,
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
        due,
        query: "۰۷۰۱۲۳۴۵۶۷",
        setSaving,
        customers: [...customers],
        select: (customer: BillCustomer) => selected.push(customer),
      }),
    );
  render();
  const button = () => props(hooks, "Button");
  assert.equal(props(hooks, "Field", 1).value, "0701234567");
  due = false;
  render();
  assert.equal(button().label, "peopleSearch.existingContact");
  assert.equal(button().disabled, false);
  const useExisting = button().onPress;
  active = "other";
  await useExisting();
  assert.equal(selected.length, 0);
  active = "shop";
  await useExisting();
  assert.equal(selected.pop(), customers[0], "a fully paid bill can reuse the shared customer");
  assert.deepEqual(writes, []);
  due = true;
  props(hooks, "Field").onChangeText("Ali");
  render();
  await useExisting();
  await button().onPress();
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
  props(hooks, "Field", 1).onChangeText("0701111111");
  render();
  await button().onPress();
  render();
  assert.equal(button().disabled, true, "wait for the conflicting phone's real ledger row");
  await button().onPress();
  assert.equal(writes.length, 1, "a delayed directory refresh cannot create another customer");
  customers.push({ id: "other", name: "Sam", phone: "+93701111111", shared: false, balances: [] });
  render();
  await button().onPress();
  assert.equal(selected.pop(), customers[1]);
  assert.equal(writes.length, 1, "reuse does not write or rename a contact");
  writes.length = 0;
  props(hooks, "Field", 1).onChangeText("");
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

customerSearch();
void Promise.all([customer(), product()]).then(() =>
  console.log(
    "PASS bill picker creation, scope, duplicate contacts, Gold access and exact product identity",
  ),
);
