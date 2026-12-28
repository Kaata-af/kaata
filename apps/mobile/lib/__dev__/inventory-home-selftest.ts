// The Inventory tab as a whole: the example shop, Gold and roles, what opens over what,
// reports, pins, and the running bill from the first tap to the saved sale.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { BILL_ITEM_LIMIT } from "../bill-book";
import { editCopy } from "../edit-copy";
import type { LocaleCode } from "../i18n";
import { inventoryCopy, inventoryPreviewCopy } from "../inventory-copy";
import type { InventoryRow, Product } from "../inventory-model";
import { goldPrimary } from "../primary-theme";
import { stockCopy } from "../stock-copy";
import { countOf, moneyText } from "../stock-text";
import { transactionCopy } from "../transaction-copy";
import type { BookTransaction } from "../transaction-model";
import type { Sale } from "../use-sale";
import { linesIn } from "./bill-fixture";
import { plain } from "./edit-words-fixture";
import { stockOf, stockPage, stockWorld, type StockPage, type StockWorld } from "./stock-fixture";
import { compileUI, deferred, flattenStyle, settleUI, uiHooks } from "./ui-fixture";

const VAULT = "shop";
type Goods = Extract<InventoryRow, { kind: "product" }>;
const goods = (name: string, change: Partial<Product> = {}): Goods =>
  ({
    id: randomUUID(),
    mutation_id: randomUUID(),
    revision: 1,
    status: "saved",
    kind: "product",
    name,
    sku: "",
    unit: "kg",
    category: "",
    currency: "AFN",
    price_minor: 100,
    cost_minor: 50,
    opening_milli: 9000,
    low_milli: 0,
    archived: false,
    ...change,
  }) as Goods;
const tea = goods("Tea", { sku: "036000291452" });
const rice = goods("Rice", { currency: "USD", sku: "rice-1" });
const bill = {
  id: randomUUID(),
  kind: "sale",
  currency: "AFN",
  amount_minor: 200,
  date: "2026-02-10",
  category: "",
  note: "",
  payment_method: "cash",
  deleted: false,
  revision: 1,
  mutation_id: randomUUID(),
  status: "saved",
  stock: [{ product_id: tea.id, qty_milli: 2000, unit_minor: 100 }],
  bill: { number: "57", customer: "Farah", items: [], paid_minor: 200, discount_minor: 0 },
} as unknown as BookTransaction;

const shown = (page: StockPage) =>
  page
    .all("Pressable")
    .flatMap(({ props }) =>
      props.testID?.startsWith("product-row-") ? [props.testID.slice(12)] : [],
    );
const search = (page: StockPage, text: string) => {
  page.all("TextInput")[0].props.onChangeText(text);
  page.render();
};
const shut = (page: StockPage) => {
  page.sheets().at(-1)!.onRequestClose();
  page.render();
};

/** Whatever a person would tap to do it: the control that says so. */
const tapOn = (page: StockPage, text: string) => {
  const control = page.all("Pressable").find((node) => linesIn(node).includes(text));
  assert.ok(control, text + " is there");
  control.props.onPress();
  page.render();
};

/** Which of the two lists is open is kept per account and kaata, on this phone. */
async function keptTab() {
  const stored = new Map<string, string>();
  const slow = deferred<void>();
  const writes: string[] = [];
  let focused = true;
  /** Compiled anew it has nothing in memory, like the app after a restart. */
  const start = (account = "account", vault = VAULT) => {
    const hooks = uiHooks();
    const { useInventoryTab } = compileUI("../use-inventory-tab", {
      react: hooks.react,
      "expo-router": { useIsFocused: () => focused },
      "./db": {
        setAppMeta: async (key: string, value: string) => {
          writes.push(value);
          if (writes.length === 1) await slow.promise;
          stored.set(key, value);
        },
      },
      "./db-tx": { getAppMetaSync: (key: string) => stored.get(key) ?? null },
    });
    let now: [string, (tab: "sell" | "goods") => void];
    const render = () =>
      void hooks.render(() => {
        now = useInventoryTab(JSON.stringify([account, vault]));
        return { type: "Tab", props: {} };
      });
    render();
    return {
      render,
      tab: () => now[0],
      select(tab: "sell" | "goods") {
        now[1](tab);
        render();
      },
    };
  };
  const first = start();
  assert.equal(first.tab(), "goods", "The products stand there on the first frame");
  first.select("sell");
  first.select("goods");
  first.select("sell");
  assert.equal(first.tab(), "sell");
  await settleUI();
  assert.deepEqual(writes, ["pos"]);
  slow.resolve();
  await settleUI();
  assert.deepEqual(writes, ["pos", "products", "pos"], "A slow save never ends as the last one");
  assert.equal(start().tab(), "sell", "After a restart it is there on the first frame");
  assert.equal(start("another").tab(), "goods");
  assert.equal(start("account", "another").tab(), "goods");
  focused = false;
  first.render();
  focused = true;
  first.render();
  assert.equal(first.tab(), "sell");
}

/** Without an account the example shop is there to try: everything opens, nothing is
 *  saved, and the shop's own stock is never read. */
function example(locale: LocaleCode) {
  const words = stockCopy[locale];
  const preview = inventoryPreviewCopy[locale];
  const world = stockWorld(VAULT);
  Object.assign(world.gold, { ready: false, account: null, active: false });
  const inventory = stockOf(world, [tea]);
  const page = stockPage(locale, world, inventory);
  page.tab();
  assert.equal(page.find("LoadingSkeleton")!.variant, "books");
  assert.ok(!page.find("FlatList") && !page.byId("inventory-add-product"));
  world.gold.ready = true;
  page.render();
  assert.ok(page.find("TabHeader") && page.says(preview.preview));
  assert.equal(page.list().onRefresh, undefined);
  const samples = shown(page);
  assert.equal(samples.length, 6);
  for (const name of ["rice", "tea", "soap", "coffee", "oil", "flour"] as const)
    assert.ok(page.says(preview[name]), name);

  const asks = (press: () => void) => {
    press();
    page.render();
    const prompt = page.prompt()!;
    assert.deepEqual(
      [prompt.title, prompt.cancelLabel, prompt.confirmLabel],
      [preview.title, preview.cancel, preview.upgrade],
    );
    assert.equal(world.routes.length, 0, "Only a clear yes leads to Gold");
    for (const form of ["ProductForm", "TradeSheet", "CorrectSheet", "SizesSheet", "BillSheet"])
      assert.equal(page.find(form), undefined);
    prompt.onCancel();
    page.render();
    assert.equal(page.prompt(), undefined);
  };
  asks(page.byId("inventory-add-product")!.onPress);
  page.press("inventory-value");
  assert.deepEqual(page.find("ReportSheet")!.kinds, ["value", "prices", "in", "out"]);
  for (const kind of ["value", "prices", "in", "out"]) {
    page.find("ReportSheet")!.onKind(kind);
    page.render();
    assert.equal(page.find("ReportSheet")!.products.length, 6);
    asks(() => page.find("ReportSheet")!.onExport({ kind }, "pdf"));
    assert.equal(page.find("ReportSheet")!.kind, kind);
  }
  page.find("ReportSheet")!.close();
  page.render();

  page.press("inventory-filter-low");
  assert.equal(shown(page).length, 2);
  page.press("inventory-filter-out");
  assert.equal(shown(page).length, 1);
  page.press("inventory-filter-all");
  assert.deepEqual(shown(page), samples);
  search(page, "not-a-sample-123");
  assert.deepEqual(shown(page), []);
  page.find("EmptyState")!.action.props.onPress();
  page.render();
  assert.deepEqual(shown(page), samples, "One tap leads back to everything");
  search(page, preview.oil);
  const [sample] = shown(page);
  assert.equal(shown(page).length, 1);

  page.openProduct(sample);
  assert.ok(page.says(preview.oil) && !page.byId("product-pin") && !page.byId("product-refresh"));
  assert.equal(page.find("ProtectedModal")!.sheet, "dismissible");
  shut(page);
  assert.equal(page.there(), false);
  assert.deepEqual(shown(page), [sample], "Closing it keeps the search");
  page.openHistory(sample);
  const lines = page.list().data as { delta_milli: number; kind: string }[];
  assert.deepEqual(lines.map((line) => line.kind).sort(), ["opening", "purchase", "sale"]);
  assert.equal(
    lines.reduce((sum, line) => sum + line.delta_milli, 0),
    16000,
    "The lines add up to what is left",
  );
  for (const { props } of page.all("BookLine"))
    assert.deepEqual([props.opens, props.details], [null, null], "No line leads to a real bill");
  shut(page);
  for (const verb of ["sell", "buy", "correct"]) asks(page.byId("product-" + verb)!.onPress);
  asks(page.bar().start!.onPress);
  asks(page.bar().end!.onPress);
  asks(() => tapOn(page, words.addUnits));
  assert.ok(page.there(), "Saying no leaves the product open");
  page.bar().start!.onPress();
  page.render();
  page.prompt()!.onConfirm();
  page.render();
  assert.deepEqual(world.routes.splice(0), ["/pro"]);
  assert.ok(!page.there() && !page.prompt());

  page.press("inventory-tab-sell");
  asks(page.byId("sell-row-" + samples[0])!.onPress);
  assert.equal(page.byId("open-bill"), undefined);
  page.byId("sell-row-" + samples[0])!.onLongPress();
  page.render();
  assert.equal(page.find("BottomSheet")!.actions[0].label, words.openProduct);
  page.press("product-buy");
  assert.equal(page.find("BottomSheet"), undefined);
  asks(page.later);
  tapOn(page, words.amountOnly);
  assert.deepEqual(world.routes.splice(0), [{ pathname: "/bill-book", params: { new: "1" } }]);
  page.ui.unmount();

  // The same page as a screen of its own.
  const alone = stockPage(locale, world, inventory);
  alone.standalone();
  assert.ok(alone.find("SafeAreaView") && !alone.find("TabHeader"));
  alone.find("ScreenHeader")!.onBack();
  assert.deepEqual(world.routes.splice(0), ["back"]);
  assert.equal(flattenStyle(alone.byId("inventory-add-product")!.style({})).bottom, 12);
  alone.ui.unmount();
  assert.equal(world.reads, 0);
  assert.equal(world.exports.length, 0);
}

/** The shop's own stock stays there to look at when Gold ends, and each button leads
 *  to Gold only for somebody whose role could use it then. */
function membership(locale: LocaleCode) {
  const copy = inventoryCopy[locale];
  const words = stockCopy[locale];
  const world = stockWorld(VAULT);
  world.gold.active = false;
  const inventory = Object.assign(stockOf(world, [tea], [bill]), {
    canManage: false,
    canCreate: false,
    roleCanManage: false,
    roleCanUse: false,
  });
  world.ended = true;
  world.gold.account = null;
  const signedOut = stockPage(locale, world, inventory);
  signedOut.standalone();
  assert.deepEqual(shown(signedOut), [tea.id], "signing out keeps the owner's stock visible");
  assert.equal(signedOut.byId("inventory-add-product"), undefined);
  // The session ends before the persisted account cache is cleared.
  world.open.account = "";
  world.signedOut.forEach((notify) => notify());
  signedOut.render();
  assert.deepEqual(shown(signedOut), [tea.id], "the standalone page follows the cleared account");
  signedOut.press("inventory-tab-sell");
  const locked = signedOut.find("EmptyState")!;
  assert.equal(plain(locked.title), plain(editCopy[locale].signedOut));
  locked.action.props.onPress();
  assert.equal(world.routes.pop(), "/sign-in");
  signedOut.press("inventory-tab-goods");
  signedOut.openProduct(tea.id);
  assert.ok(signedOut.says(editCopy[locale].signedOut));
  signedOut.press("product-history");
  const opening = signedOut.tap("opening");
  assert.deepEqual(opening.reasons, [plain(editCopy[locale].signedOut)]);
  assert.equal(opening.bar.start?.label, editCopy[locale].signIn);
  signedOut.ui.unmount();
  world.open.account = "owner";
  world.ended = false;
  world.gold.account = "owner";
  const page = stockPage(locale, world, inventory);
  const add = () => page.byId("inventory-add-product");
  page.tab();
  assert.deepEqual(shown(page), [tea.id]);
  assert.equal(add(), undefined);
  inventory.roleCanManage = inventory.roleCanUse = true;
  world.gold.unavailable = true;
  page.render();
  assert.deepEqual(shown(page), [tea.id]);
  assert.equal(add(), undefined, "Not knowing the membership is no reason to offer it");
  world.gold.unavailable = false;
  page.render();
  assert.equal(add()!.accessibilityLabel, `${words.addProduct} · ${words.needsGold}`);
  const asks = (press: () => void) => {
    press();
    page.render();
    assert.deepEqual(
      [page.prompt()!.title, page.prompt()!.description],
      [copy.goldInventory, copy.goldInventoryHint],
    );
    for (const form of ["ProductForm", "TradeSheet", "CorrectSheet", "BillSheet"])
      assert.equal(page.find(form), undefined);
    page.prompt()!.onCancel();
    page.render();
  };
  asks(add()!.onPress);
  page.openHistory(tea.id);
  assert.equal(page.all("BookLine").length, 2, "The history stays without Gold");
  shut(page);
  for (const button of [page.bar().start!, page.bar().end!]) {
    assert.equal(button.icon, "lock-closed-outline");
    assert.ok(button.accessibilityLabel!.endsWith(words.needsGold));
    asks(button.onPress);
  }
  for (const verb of ["sell", "buy", "correct"] as const) {
    const tile = page.byId("product-" + verb)!;
    assert.equal(tile.accessibilityLabel, `${words[verb]} · ${words.needsGold}`);
    asks(tile.onPress);
    assert.ok(page.there());
  }
  inventory.roleCanManage = false;
  page.render();
  assert.ok(!add() && !page.byId("product-correct"), "Gold would not let this person manage");
  assert.ok(page.byId("product-buy"));
  inventory.roleCanUse = false;
  page.render();
  assert.equal(page.byId("product-buy"), undefined);
  inventory.roleCanUse = true;
  page.render();
  page.press("product-buy");
  page.prompt()!.onConfirm();
  page.render();
  assert.deepEqual(world.routes.splice(0), ["/pro"]);
  assert.ok(!page.there());

  // An owner who never had Gold and has no products sees the example too.
  page.become([], []);
  assert.equal(shown(page).length, 6);
  page.become([tea], [bill]);

  world.gold.active = true;
  Object.assign(inventory, { canCreate: true, unavailable: true, ready: false });
  page.render();
  assert.equal(page.find("EmptyState")!.title, copy.unavailable);
  assert.ok(!page.find("FlatList") && !add());
  Object.assign(inventory, { unavailable: false, ready: true });
  page.render();
  const { syncFailed } = transactionCopy[locale];
  assert.ok(!page.says(syncFailed), "Working offline is no fault");
  inventory.syncWarning = true;
  page.render();
  assert.ok(page.says(syncFailed));
  Object.assign(inventory, { syncWarning: false, loadingError: true });
  page.render();
  assert.ok(page.says(copy.failed) && !page.says(syncFailed));
  inventory.loadingError = false;
  page.render();

  assert.equal(page.find("SearchKeyboardFrame")!.avoidAndroidKeyboard, true);
  assert.equal(page.list().onRefresh, inventory.refresh);
  const space = () => [
    page.list().scrollIndicatorInsets.bottom,
    flattenStyle(page.list().contentContainerStyle).paddingBottom,
  ];
  assert.deepEqual(space(), [94, 94 + 16]);
  inventory.canManage = true;
  page.render();
  const button = add()!;
  assert.equal(button.accessibilityLabel, words.addProduct);
  const style = flattenStyle(button.style({ pressed: false }));
  assert.equal(style.flexDirection, locale === "en" ? "row" : "row-reverse");
  assert.equal(style.backgroundColor, goldPrimary.color);
  assert.deepEqual([style.right, style.bottom], [16, 94 + 12]);
  assert.deepEqual(
    space(),
    [style.height + style.bottom, style.height + style.bottom + 16],
    "The last product is never under the button",
  );
  page.ui.unmount();
}

/** What is open must not outlive the right to it. */
function forms(locale: LocaleCode) {
  const words = stockCopy[locale];
  const world = stockWorld(VAULT);
  const inventory = stockOf(world, [tea]);
  const page = stockPage(locale, world, inventory);
  page.tab();
  page.press("inventory-add-product");
  assert.ok(page.find("ProductForm")!.offerSizes);
  inventory.canManage = false;
  page.render();
  assert.equal(page.find("ProductForm"), undefined);
  inventory.canManage = true;
  page.render();
  assert.equal(page.find("ProductForm"), undefined, "It doesn't come back by itself");

  page.press("inventory-add-product");
  page.find("ProductForm")!.close(goods("Sugar"), "sugar", false);
  page.render();
  assert.equal(world.toasts.at(-1)![1], "success");
  // Somebody who sells it in cartons and pieces goes on to that, once it is saved.
  page.press("inventory-add-product");
  const eggs = goods("Eggs");
  page.find("ProductForm")!.close(eggs, eggs.id, true);
  page.render();
  page.later();
  assert.equal(page.find("SizesSheet"), undefined);
  page.become([tea, eggs]);
  assert.equal(page.find("SizesSheet"), undefined, "Two windows never change places at once");
  page.later();
  assert.equal(page.find("SizesSheet")!.product.id, eggs.id);
  page.find("SizesSheet")!.close();
  page.render();

  page.openProduct(tea.id);
  tapOn(page, words.addUnits);
  assert.equal(page.find("SizesSheet")!.product.id, tea.id);
  page.find("SizesSheet")!.close();
  page.render();
  page.press("product-buy");
  assert.equal(page.find("TradeSheet")!.kind, "purchase");
  inventory.canCreate = false;
  page.render();
  assert.ok(!page.find("TradeSheet") && !page.byId("product-buy"));
  inventory.canCreate = true;
  page.render();
  assert.equal(page.find("TradeSheet"), undefined);
  page.press("product-correct");
  assert.equal(page.find("CorrectSheet")!.product.id, tea.id);
  inventory.canManage = false;
  page.render();
  assert.equal(page.find("CorrectSheet"), undefined);
  inventory.canManage = true;

  // Another phone takes the open product away with everything over it.
  page.press("product-history");
  page.become([eggs]);
  assert.equal(page.sheets().length, 0);
  page.become([tea, eggs]);
  assert.equal(page.sheets().length, 0);

  let refreshed = 0;
  inventory.refresh = () => void refreshed++;
  page.openProduct(tea.id);
  page.press("product-refresh");
  world.open.vault = "another";
  page.press("product-refresh");
  world.open.vault = VAULT;
  assert.equal(refreshed, 1, "An old page never refreshes another kaata");
  inventory.refreshing = true;
  page.render();
  assert.equal(page.byId("product-refresh"), undefined);
  assert.ok(page.find("LoadingIndicator"));
  page.ui.unmount();
}

function reports(locale: LocaleCode) {
  const world = stockWorld(VAULT);
  const inventory = stockOf(world, [tea, rice], [bill]);
  const page = stockPage(locale, world, inventory);
  const report = () => page.find("ReportSheet");
  const turn = (kind: string) => {
    report()!.onKind(kind);
    page.render();
  };
  page.tab();
  page.press("inventory-value");
  turn("out");
  report()!.onExport({ kind: "out" }, "pdf");
  const [check] = world.exports;
  check();
  // A print window that is still open must not print what is no longer this kaata's.
  world.open.vault = "another";
  assert.throws(check, /no longer available/);
  world.open.vault = VAULT;
  check();
  inventory.canAccessTransactions = false;
  page.render();
  assert.equal(report(), undefined);
  assert.throws(check, /no longer available/);
  page.press("inventory-value");
  assert.deepEqual(report()!.kinds, ["value", "prices"], "Sales are not for everybody");
  turn("prices");
  report()!.onExport({ kind: "prices" }, "print");
  world.exports[1]();
  world.focused = false;
  page.render();
  assert.throws(world.exports[1], /no longer available/);
  world.focused = true;
  inventory.canAccessTransactions = true;
  page.render();

  // What is missing from the sum can be written there and then.
  report()!.onMissing(inventory.products[0], "cost");
  page.render();
  assert.deepEqual(
    [page.find("ProductForm")!.original.id, page.find("ProductForm")!.start],
    [inventory.products[0].id, "cost"],
  );
  page.find("ProductForm")!.close();
  page.render();
  report()!.onMissing(inventory.products[0], "stock");
  page.render();
  assert.ok(page.find("CorrectSheet") && report());
  inventory.canManage = false;
  page.render();
  assert.equal(report()!.onMissing, undefined);
  inventory.canManage = true;
  report()!.close();
  page.render();

  page.openHistory(tea.id);
  page.press("product-report-out");
  assert.deepEqual(
    [report()!.singleProduct, report()!.kinds, report()!.products.map((p: Product) => p.id)],
    [true, undefined, [tea.id]],
  );
  report()!.close();
  page.render();
  const sale = page.tap("sale");
  assert.equal(world.routes.length, 0, "A tap opens the line, the bill waits for its button");
  inventory.canAccessTransactions = false;
  page.render();
  assert.deepEqual(
    page.list().data.map((line: { kind: string }) => line.kind),
    ["opening"],
  );
  assert.ok(!page.byId("product-report-out") && !page.byId("product-sell"));
  sale.bar.start!.onPress();
  assert.equal(world.routes.length, 0, "An old button leads nowhere");
  inventory.canAccessTransactions = true;
  page.line("sale").bar.start!.onPress();
  assert.deepEqual(world.routes, [{ pathname: "/bill-book", params: { id: bill.id } }]);
  page.ui.unmount();
}

async function pins(locale: LocaleCode) {
  const words = stockCopy[locale];
  const world = stockWorld(VAULT);
  const earlier = goods("A A");
  const inventory = Object.assign(stockOf(world, [tea, earlier]), { canManage: false });
  const page = stockPage(locale, world, inventory);
  const label = () => page.byId("product-pin")!.accessibilityLabel;
  const stored = () => [...world.meta].find(([key]) => key.startsWith("inventory_product_pins"));
  page.tab();
  await page.settle();
  assert.deepEqual(shown(page), [earlier.id, tea.id]);
  page.openProduct(tea.id);
  assert.equal(label(), words.pin);
  world.open.vault = "another";
  page.press("product-pin");
  await page.settle();
  assert.equal(stored(), undefined, "An old page never pins in another kaata");
  world.open.vault = VAULT;
  page.press("product-pin");
  await page.settle();
  assert.equal(label(), words.unpin, "Everybody pins for themselves, whatever their role");
  assert.deepEqual(shown(page), [tea.id, earlier.id]);
  assert.equal(page.byId("product-row-" + tea.id)!.accessibilityHint, words.pinned);
  assert.equal(stored()![1], JSON.stringify([tea.id]));

  const again = stockPage(locale, world, inventory);
  again.tab();
  assert.deepEqual(shown(again), [tea.id, earlier.id], "On top from the first frame");
  again.press("inventory-tab-sell");
  assert.equal(again.byId("sell-row-" + tea.id)!.accessibilityHint, words.pinned);
  again.press("inventory-tab-goods");
  again.ui.unmount();
  world.gold.account = "another";
  const other = stockPage(locale, world, inventory);
  other.tab();
  await other.settle();
  assert.deepEqual(shown(other), [earlier.id, tea.id], "Pins belong to the account");
  other.ui.unmount();
  world.gold.account = "owner";

  page.become([{ ...tea, archived: true } as InventoryRow, earlier]);
  assert.deepEqual(shown(page), [earlier.id]);
  assert.equal(page.byId("product-pin"), undefined);
  page.become([tea, earlier]);
  assert.deepEqual(shown(page), [tea.id, earlier.id], "Back in the list it is still pinned");
  page.press("product-pin");
  await page.settle();
  assert.deepEqual(shown(page), [earlier.id, tea.id]);
  assert.equal(stored()![1], "[]");
  page.ui.unmount();
}

const [piece, carton] = [randomUUID(), randomUUID()];
const eggs = goods("Eggs", {
  sku: "eggs-1",
  unit: "carton",
  price_minor: 1800,
  opening_milli: 2000,
  sizes: [
    { id: piece, name: "piece", factor: 1, price_minor: 15 },
    { id: carton, name: "carton", factor: 180 },
  ],
});

async function selling(locale: LocaleCode) {
  const copy = inventoryCopy[locale];
  const words = stockCopy[locale];
  const world: StockWorld = stockWorld(VAULT);
  const inventory = stockOf(world, [tea, rice, eggs], [bill]);
  const page = stockPage(locale, world, inventory);
  const sheet = () => page.find("BillSheet");
  const sale = () => sheet()!.sale as Sale;
  const add = (product: InventoryRow) => page.press("sell-row-" + product.id);
  const scan = (code: string) => {
    page.find("ProductBarcodeScanner")!.onScan(code);
    page.render();
  };
  const onBill = () =>
    sale().sale.items.map(({ name, size, quantity, price }) => [name, size, quantity, price]);
  page.tab();
  page.press("inventory-tab-sell");
  assert.equal(page.byId("open-bill"), undefined, "Nothing chosen, no bill");
  scan("0036000291452"); // An iPhone reads the UPC-A code of the tea as EAN-13.
  add(tea);
  add(rice);
  const count = () => page.find("CalculatorTextInput")!;
  scan("eggs-1");
  assert.equal(page.all("TextInput")[0].props.value, "eggs-1");
  const [open] = page
    .all("Pressable")
    .filter(({ props }) => props.accessibilityLabel === `${words.add} · Eggs · carton`);
  open.props.onPress();
  page.render();
  assert.deepEqual([count().value, count().calculatorPrecision], ["1", 0]);
  page.press("open-bill");
  assert.deepEqual(
    onBill(),
    [
      ["Tea", undefined, "2", "1"],
      ["Rice", undefined, "1", ""],
      ["Eggs", "carton", "1", "18"],
    ],
    "A price in another currency is asked for, never converted",
  );
  assert.equal(sale().sale.currency, "AFN");
  sheet()!.close();
  page.render();
  assert.ok(!sheet() && page.byId("open-bill"), "Looking something up keeps the bill");
  search(page, "Tea");
  assert.deepEqual([count().value, count().calculatorPrecision], ["2", 3]);
  count().onChangeText("1.5");
  page.render();
  page.press("open-bill");

  // What is missing is said, and nothing is saved before it is there.
  const missing = async (how: "cash" | "account" = "cash") => {
    assert.equal(await sale().save(how), undefined);
    page.render();
    assert.ok(sale().problem!.text);
    return sale().problem!;
  };
  const riceLine = sale().sale.items[1].key;
  assert.equal((await missing()).line, riceLine);
  sale().price(riceLine, "70");
  page.render();
  assert.equal(sale().problem, undefined);
  page.become([{ ...tea, archived: true } as InventoryRow, rice, eggs]);
  assert.ok((await missing()).text.startsWith(copy.missing));
  page.become([tea, rice, eggs]);
  world.currencies = ["USD"];
  assert.equal((await missing()).text, "entry.currency.disabled");
  world.currencies = ["AFN", "USD"];
  assert.deepEqual(world.calls, []);

  // Two taps on "paid in cash" are one sale.
  const answer = deferred<string>();
  const { save } = inventory.book;
  inventory.book.save = async (input) => {
    await save(input);
    return answer.promise;
  };
  const tapped = [sale().save("cash"), sale().save("cash")];
  await page.settle();
  assert.equal(sale().saving, "cash");
  answer.resolve("receipt");
  assert.deepEqual(await Promise.all(tapped), ["receipt", undefined]);
  page.render();
  assert.equal(world.calls.length, 1);
  const [[, input]] = world.calls as [string, any][];
  assert.deepEqual(
    [input.kind, input.currency, input.amount_minor, input.bill.number, input.payment_method],
    ["sale", "AFN", 150 + 7000 + 1800, "58", "cash"],
  );
  assert.deepEqual(
    input.stock.map((line: Record<string, unknown>) => [line.qty_milli, line.size]),
    [
      [1500, undefined],
      [1000, undefined],
      [1000, "carton"],
    ],
  );
  sheet()!.onSaved("receipt");
  page.render();
  assert.deepEqual(world.routes.splice(0), [{ pathname: "/bill-book", params: { id: "receipt" } }]);
  assert.ok(!sheet() && !page.byId("open-bill"));
  assert.equal(page.all("TextInput")[0].props.value, "", "The next customer starts afresh");
  inventory.book.save = save;

  // Emptying it can be taken back.
  add(rice);
  page.press("open-bill");
  sheet()!.onEmpty();
  page.render();
  assert.ok(!sheet() && !page.byId("open-bill"));
  world.toasts.at(-1)![2]!.run();
  page.render();
  page.press("open-bill");
  assert.equal(sale().sale.currency, "USD", "The first product decides the currency");

  // Losing the right to sell closes the bill. Nothing was sold, so nothing is lost.
  inventory.canAccessTransactions = false;
  page.render();
  assert.ok(!sheet() && !page.byId("open-bill"));
  // They still add goods and correct stock. What is missing is the Daybook.
  const owner = editCopy[locale].ownerWord;
  const why = () => plain(page.find("EmptyState")!.title);
  const noDaybook = stockCopy[locale].noDaybook.replace("{owner}", owner);
  assert.equal(why(), noDaybook);
  inventory.book.canCreate = inventory.canCreate = false;
  page.render();
  assert.equal(why(), editCopy[locale].whyView.replace("{owner}", owner), "Somebody who looks");
  inventory.book.canCreate = inventory.canCreate = true;
  inventory.canAccessTransactions = true;
  page.render();
  assert.equal(sheet(), undefined, "It doesn't open again by itself");
  page.press("open-bill");
  assert.equal(onBill().length, 1);
  world.open.vault = "another";
  assert.equal(await sale().save("cash"), undefined);
  sheet()!.onSaved("late");
  page.render();
  world.open.vault = VAULT;
  assert.equal(world.calls.length, 1);
  assert.equal(world.routes.length, 0, "No receipt of a kaata that is no longer open");
  page.press("open-bill");
  sheet()!.onEmpty();
  page.render();

  // From the product's page and from the menu it lands on the same bill.
  page.press("inventory-tab-goods");
  page.openProduct(eggs.id);
  page.press("product-sell");
  assert.ok(!page.there() && !sheet(), "The page goes first, then the bill comes");
  page.later();
  assert.deepEqual(onBill(), [["Eggs", "carton", "1", "18"]]);
  assert.equal(sale().open, sale().sale.items[0].key);
  sheet()!.close();
  page.render();
  assert.equal(page.byId("inventory-tab-sell")!.accessibilityState.selected, true);
  page.byId("sell-row-" + tea.id)!.onLongPress();
  page.render();
  page.press("product-sell");
  assert.equal(page.find("BottomSheet"), undefined);
  page.later();
  assert.equal(onBill().length, 2);
  sheet()!.close();
  page.render();
  // With large letters the three buttons are rows of the same list, so it can scroll.
  world.fontScale = 1.5;
  page.byId("sell-row-" + rice.id)!.onLongPress();
  page.render();
  const menu = page.find("BottomSheet")!;
  assert.deepEqual(
    [menu.title, menu.children, page.byId("product-sell")],
    ["Rice", null, undefined],
  );
  assert.deepEqual(
    menu.actions.slice(0, 4).map(({ label }: { label: string }) => label),
    [words.sell, words.buy, words.correct, words.openProduct],
  );
  menu.actions[0].onPress();
  page.render();
  page.later();
  assert.equal(onBill().length, 3);
  world.fontScale = 1;
  sheet()!.onEmpty();
  page.render();

  tapOn(page, words.amountOnly);
  assert.equal(sale().sale.items.length, 1);
  assert.equal(sale().sale.items[0].productId, undefined);
  sheet()!.close();
  page.render();
  page.ui.unmount();

  // Gold has the price of the day, so it is sold on its own.
  const ring = goods("Ring", { currency: "XAU" });
  const others = Array.from({ length: BILL_ITEM_LIMIT }, (_, at) => goods(`Product ${at}`));
  const full = stockPage(locale, world, stockOf(world, [ring, tea, ...others]));
  full.tab();
  full.press("inventory-tab-goods");
  full.openProduct(ring.id);
  full.press("product-sell");
  assert.equal(full.find("TradeSheet")!.kind, "sale");
  full.find("TradeSheet")!.close();
  full.render();
  shut(full);
  full.press("inventory-tab-sell");
  assert.equal(full.byId("sell-row-" + ring.id), undefined);
  for (const other of others) full.press("sell-row-" + other.id);
  assert.ok(full.says(copy.limit));
  full.byId("sell-row-" + tea.id)!.onLongPress();
  full.render();
  full.press("product-sell");
  full.later();
  assert.deepEqual(world.toasts.at(-1), [copy.limit]);
  assert.equal(full.find("BillSheet"), undefined);
  full.ui.unmount();

  // Selling belongs to a role as well. The place says who can give it.
  const looking = stockPage(
    locale,
    world,
    Object.assign(stockOf(world, [tea]), { canCreate: false }),
  );
  looking.tab();
  looking.press("inventory-tab-sell");
  assert.equal(looking.byId("sell-row-" + tea.id), undefined);
  assert.equal(looking.find("EmptyState")!.icon, "lock-closed-outline");
  looking.ui.unmount();
}

/** The bill lies open while the shop goes on: other phones change the products, the page
 *  is left, and Android closes the app. */
async function openBill(locale: LocaleCode) {
  const world: StockWorld = stockWorld(VAULT);
  const inventory = stockOf(world, [tea, rice]);
  let page = stockPage(locale, world, inventory);
  const sale = () => page.find("BillSheet")!.sale as Sale;
  const lines = () => sale().sale.items.map(({ size, quantity, price }) => [size, quantity, price]);
  const total = () => sale().totals.totalMinor;
  const start = () => {
    page.tab();
    page.press("inventory-tab-sell");
  };
  /** The phone writes in its own time. */
  const written = async (there: boolean) => {
    const kept = () => [...world.meta.keys()].some((key) => key.startsWith("running_bill"));
    for (let turn = 0; turn < 50 && kept() !== there; turn++) await page.settle();
    assert.equal(kept(), there);
  };
  start();
  page.press("sell-row-" + tea.id);
  page.press("open-bill");
  assert.equal(total(), 100);
  const dearer = { ...tea, revision: 2, price_minor: 300, cost_minor: 200 } as InventoryRow;
  page.become([dearer, rice]);
  assert.deepEqual([total(), sale().repriced], [300, ["Tea"]], "It has the price of now");
  sale().priceSeen();
  page.render();
  assert.deepEqual([total(), sale().repriced], [300, []]);
  // Clearing the number to write another one is not taking the product off.
  sale().quantity(sale().sale.items[0].key, "");
  page.render();
  assert.deepEqual(lines(), [[undefined, "1", "3"]]);
  // A price that somebody wrote is an agreement with the customer.
  sale().price(sale().sale.items[0].key, "2.5");
  page.render();
  page.become([{ ...dearer, revision: 3, price_minor: 400 } as InventoryRow, rice]);
  assert.deepEqual([total(), sale().repriced], [250, []]);

  // It is still there after the page was left, and after Android closed the app.
  page.find("BillSheet")!.close();
  await written(true);
  page.ui.unmount();
  page = stockPage(locale, world, inventory);
  start();
  assert.equal(page.find("CalculatorTextInput")!.value, "1", "The list knows it, too");
  page.press("open-bill");
  assert.deepEqual([lines(), total()], [[[undefined, "1", "2.5"]], 250]);

  // The first sizes come from another phone. The line is one of the original unit then,
  // and selling from the product's page finds it instead of adding a second one.
  const [small, large] = [randomUUID(), randomUUID()];
  const sized = {
    ...dearer,
    revision: 4,
    sizes: [
      { id: small, name: "g", factor: 1, price_minor: 5 },
      { id: large, name: "kg", factor: 1000 },
    ],
  } as InventoryRow;
  page.become([sized, rice]);
  assert.deepEqual(lines(), [["kg", "1", "2.5"]]);
  page.find("BillSheet")!.close();
  page.render();
  page.press("inventory-tab-goods");
  page.openProduct(tea.id);
  page.press("product-sell");
  page.later();
  assert.deepEqual(lines(), [["kg", "1", "2.5"]]);
  await sale().save("cash");
  page.render();
  assert.equal(world.calls.length, 1);
  page.find("BillSheet")?.close();
  page.render();
  assert.equal(page.byId("open-bill"), undefined);

  // Nobody else gets to see it.
  page.press("inventory-tab-sell");
  page.press("sell-row-" + rice.id);
  assert.ok(page.byId("open-bill"));
  world.gold.account = "another";
  page.render();
  page.press("inventory-tab-sell");
  assert.equal(page.byId("open-bill"), undefined, "A bill belongs to an account");
  world.gold.account = "owner";
  page.render();
  assert.ok(page.byId("open-bill"));
  world.ended = true;
  world.signedOut.forEach((tell) => tell());
  await written(false);
  assert.equal(page.byId("open-bill"), undefined, "Signing out ends it");
  page.ui.unmount();
}

/** The app lock empties every window. What somebody was writing in must still be the
 *  same form when it opens again, wherever it was opened from. */
function behindTheLock(locale: LocaleCode) {
  const words = stockCopy[locale];
  const world = stockWorld(VAULT);
  const refused = { ...goods("Refused"), status: "blocked" } as InventoryRow;
  const loose = { ...bill, id: randomUUID(), bill: undefined } as BookTransaction;
  const page = stockPage(locale, world, stockOf(world, [tea, rice, refused], [loose]));
  /** The form is the same one as before the lock, and nothing under it can be read. */
  const stays = (form: string, behind: string) => {
    assert.ok(page.find(form), form + " is open");
    assert.ok(page.byId(behind), behind);
    world.locked = true;
    page.render();
    assert.ok(page.find(form), form + " is still the same one while the app is locked");
    assert.equal(page.byId(behind), undefined, "Nothing behind the lock can be seen");
    world.locked = false;
    page.render();
    assert.ok(page.find(form) && page.byId(behind));
    page.find(form)!.close();
    page.render();
    assert.equal(page.find(form), undefined);
  };
  page.tab();
  page.openProduct(tea.id);
  page.press("product-buy");
  stays("TradeSheet", "product-actions");
  page.press("product-correct");
  stays("CorrectSheet", "product-actions");
  page.bar().start!.onPress();
  page.render();
  stays("ProductForm", "product-actions");
  tapOn(page, words.addUnits);
  stays("SizesSheet", "product-actions");
  page.press("product-history");
  page.line("sale").press();
  page.render();
  page.line("sale").bar.start!.onPress();
  page.render();
  stays("TransactionEditor", "product-report-out");
  page.ui.unmount();
}

/** Searching and scanning for something that is not there, or not to be sold here. */
function lookingFor(locale: LocaleCode) {
  const words = stockCopy[locale];
  const world = stockWorld(VAULT);
  const ring = goods("Ring", { currency: "XAU" });
  const taken = goods("Tahini", { archived: true, sku: "tahini-1" });
  const refused = { ...goods("Tomato"), status: "blocked" } as Goods;
  const inventory = stockOf(world, [tea, ring, taken, refused]);
  const page = stockPage(locale, world, inventory);
  const scan = (code: string) => {
    page.all("ProductBarcodeScanner").at(-1)!.props.onScan(code);
    page.render();
  };
  const typed = () => page.all("TextInput")[0].props.value;
  const form = () => page.find("ProductForm")!;
  const start = () => [form().initialName, form().initialSku];
  page.tab();
  page.press("inventory-tab-sell");

  // The shop has it, so it says why it isn't here, and doesn't offer to add it again.
  for (const [product, why] of [
    [ring, words.metalAlone],
    [taken, words.removed],
    [refused, words.reviewFirst],
  ] as const) {
    search(page, product.name);
    assert.equal(page.byId("sell-elsewhere-" + product.id)?.accessibilityValue.text, why);
    assert.ok(page.says(why));
    assert.ok(!page.says(words.notFound.replace("{text}", product.name)));
    assert.equal(page.byId("sell-add-product"), undefined);
    page.press("sell-elsewhere-" + product.id);
    assert.ok(page.there(), "It leads to the product's own page");
    shut(page);
  }
  search(page, "");
  assert.deepEqual(page.byId("sell-elsewhere-" + ring.id), undefined);
  // Each row says its price and what is left, also to somebody who can't see it.
  const said = page.byId("sell-row-" + tea.id)!.accessibilityValue.text;
  assert.ok(plain(said).includes("1") && plain(said).includes("9"), said);

  // A barcode that nobody has begins the new product with it.
  scan("4006381333931");
  assert.ok(page.says(words.notFound.replace("{text}", "4006381333931")));
  tapOn(page, words.addProduct);
  assert.deepEqual(start(), [undefined, "4006381333931"]);
  const pen = goods("Pen", { sku: "4006381333931" });
  form().close(pen, pen.id, false);
  page.render();
  page.become([tea, ring, taken, refused, pen]);
  assert.equal(typed(), "4006381333931", "The search finds it now, so it stays");
  assert.ok(page.byId("sell-row-" + pen.id));
  // A name begins it with the name. Saved under another one, the whole list shows it.
  search(page, "Honey");
  tapOn(page, words.addProduct);
  assert.deepEqual(start(), ["Honey", undefined]);
  const honey = goods("Bee product");
  form().close(honey, honey.id, false);
  page.render();
  page.become([tea, ring, taken, refused, pen, honey]);
  assert.equal(typed(), "");
  assert.ok(page.byId("sell-row-" + honey.id));

  // The list of products does the same.
  page.press("inventory-tab-goods");
  scan("4012345678901");
  page.press("inventory-add-product");
  assert.deepEqual(start(), [undefined, "4012345678901"]);
  form().close();
  page.render();
  search(page, tea.name);
  page.press("inventory-add-product");
  assert.deepEqual(start(), [undefined, undefined], "What was found is not a new name");
  form().close();
  page.render();

  // A product that waits for a review can't take a cost before that.
  page.press("inventory-value");
  page.find("ReportSheet")!.onMissing(
    inventory.products.find((one) => one.id === refused.id),
    "cost",
  );
  page.render();
  assert.equal(page.find("ProductForm"), undefined);
  const { review } = inventoryCopy[locale];
  assert.ok(page.all("ScreenHeader").some(({ props }) => props.title === review));
  // The form that opens from there stays through the app lock as well.
  page
    .all("Button")
    .find(({ props }) => props.label === inventoryCopy[locale].edit)!
    .props.onPress();
  page.render();
  world.locked = true;
  page.render();
  assert.equal(form()?.original.id, refused.id);
  world.locked = false;
  page.render();
  page.ui.unmount();

  // A shop with nothing but gold is not empty.
  const jeweller = stockPage(locale, stockWorld(VAULT), stockOf(stockWorld(VAULT), [ring]));
  jeweller.tab();
  jeweller.press("inventory-tab-sell");
  assert.ok(jeweller.byId("sell-elsewhere-" + ring.id));
  assert.ok(jeweller.says(words.metalAlone));
  jeweller.ui.unmount();
}

function reviewPrices(locale: LocaleCode) {
  const world = stockWorld(VAULT);
  const product = goods("Tea", {
    unit: "piece", price_minor: 150,
    sizes: [
      { id: piece, name: "piece", factor: 1 },
      { id: carton, name: "carton", factor: 12 },
      { id: randomUUID(), name: "old box", factor: 6, retired: true },
    ],
  });
  const conflict: Goods = {
    ...product, status: "conflict",
    server: { ...product, sizes: [product.sizes![0], { ...product.sizes![1], price_minor: 1600 }] },
  };
  const page = stockPage(locale, world, stockOf(world, [conflict]));
  page.tab();
  page.press("inventory-review");
  const lines = linesIn(page.sheets().at(-1)!.children);
  const cartonLabel = "carton = " + plain(countOf(locale, "piece", 12000));
  assert.equal(lines.filter((line) => line === cartonLabel).length, 2, "Both cartons show their size");
  assert.ok(lines.includes(plain(moneyText(1600, "AFN"))), "Keep the server's own price");
  assert.ok(lines.includes(plain(moneyText(1800, "AFN"))), "Calculate this phone's carton price");
  assert.ok(!lines.includes(stockCopy[locale].noPrice));
  assert.ok(!lines.some((line) => line.includes("old box")));
  page.ui.unmount();

  const unpriced = stockPage(locale, world, stockOf(world, [{
    ...product, status: "blocked",
    sizes: [product.sizes![0], { ...product.sizes![1], price_minor: 0 }],
  }]));
  unpriced.tab();
  unpriced.press("inventory-review");
  const text = linesIn(unpriced.sheets().at(-1)!.children);
  assert.ok(text.includes(stockCopy[locale].noPrice), "Explicit zero follows the product page");
  assert.ok(!text.includes(plain(moneyText(1800, "AFN"))));
  unpriced.ui.unmount();
}

function saveReview(locale: LocaleCode) {
  const copy = inventoryCopy[locale];
  const first: Goods = { ...tea, status: "blocked" };
  const second: Goods = { ...rice, status: "blocked" };
  for (const rows of [[first], [first, second]]) {
    const world = stockWorld(VAULT);
    const page = stockPage(locale, world, stockOf(world, rows));
    page.tab();
    page.press("inventory-review");
    const reviewing = () => page.all("ScreenHeader").some((node) => node.props.title === copy.review);
    const edit = () => {
      page.all("Button").find((node) => node.props.label === copy.edit)!.props.onPress();
      page.render();
      return page.find("ProductForm")!;
    };
    edit().close();
    page.render();
    assert.ok(reviewing(), "Cancel leaves the change to review");
    const form = edit();
    form.close(form.original, form.original.id);
    page.render();
    assert.equal(reviewing(), rows.length > 1, "Save closes only the last review");
    page.ui.unmount();
  }
}

async function main() {
  await keptTab();
  for (const locale of ["en", "fa", "ps"] as const) {
    example(locale);
    membership(locale);
    forms(locale);
    reports(locale);
    await pins(locale);
    await selling(locale);
    await openBill(locale);
    behindTheLock(locale);
    lookingFor(locale);
    reviewPrices(locale);
    saveReview(locale);
  }
  console.log(
    "PASS Inventory: the example shop, Gold and roles, forms, reports, pins, and the running bill to the saved sale in EN/FA/PS",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
