import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  addBillProduct,
  availableBillProducts,
  billCustomers,
  billFailure,
  billNumber,
  duplicateBillNumber,
  nextBillNumber,
  billStockMatches,
  calculateBill,
  canShareBill,
  changeBillCurrency,
  listBills,
  prepareBill,
  setBillRate,
  startBill,
  type BillDraft,
  type BillPaperSize,
  type BillRow,
} from "../bill-book";
import { billBookCopy } from "../bill-book-copy";
import { ltrIsolate } from "../bidi";
import { colors } from "../colors";
import { parseExchangeRate } from "../exchange-rate";
import { inventoryCopy, inventoryPreviewCopy } from "../inventory-copy";
import { inventoryView, type Product } from "../inventory-model";
import { goldPrimary, standardPrimary } from "../primary-theme";
import { transactionCopy } from "../transaction-copy";
import {
  changeTransaction,
  confirmedState,
  mergeTransaction,
  visibleTransaction,
} from "../transaction-model";
import { transactionDay, transactionTime } from "../transaction-view";
import type { BillAgain } from "../bill-again";
import type { BillReplacementNote } from "../bill-replacement";
import { barIn, billAgainFixture, linesIn, recordBar } from "./bill-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { stockLineIn, stockParts, stockWorld } from "./stock-fixture";
import {
  compileUI,
  deferred,
  dollarAt,
  flattenStyle,
  jsx,
  nodes,
  settleUI,
  uiHooks,
} from "./ui-fixture";

const person = {
  id: randomUUID(),
  name: "Ali & Sons",
  phone: "+93700456789",
  archived_at: null,
  tab_id: null,
  tab_closed_at: null,
  currency: "AFN",
  balance: 450,
  currency_balances: [
    { currency: "AFN", balance: 450 },
    { currency: "USD", balance: -12.05 },
    { currency: "EUR", balance: 300, tab_unsynced: 1 as const },
  ],
};
const duplicate = {
  ...person,
  id: randomUUID(),
  phone: "+93700987654",
  currency_balances: [],
  currency: "USD",
  balance: 123.45,
};
const sharedPerson = {
  ...person,
  id: randomUUID(),
  name: "Omar",
  phone: null,
  tab_id: randomUUID(),
};
const people = [person, duplicate, sharedPerson, { ...person, id: randomUUID(), archived_at: 1 }];
const customers = billCustomers(people);
assert.deepEqual(
  customers.map((p) => p.id),
  [person.id, duplicate.id, sharedPerson.id],
);
assert.ok(customers[2].shared);
assert.deepEqual(customers[0].balances, [
  { currency: "AFN", minor: 45000 },
  { currency: "USD", minor: -1205 },
]);
for (const unknown of [
  { balance: 0 },
  { balance: 1.001 },
  { balance: Infinity },
  { currency: undefined },
  { tab_pending: 1 },
  { tab_close_pending: 1 },
  { tab_unsynced: 1 as const },
  { tab_pending_count: 1 },
])
  assert.deepEqual(billCustomers([{ ...duplicate, ...unknown }])[0].balances, []);
const product: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 3,
  status: "saved",
  kind: "product",
  name: "Tea",
  sku: "T1",
  unit: "kg",
  category: "",
  currency: "USD",
  price_minor: 600,
  cost_minor: 400,
  opening_milli: 3000,
  low_milli: 500,
  archived: false,
  on_hand_milli: 3000,
};
const draft = startBill("AFN");
draft.items = [
  { key: 0, name: "<Honey>", quantity: "۰٫۵", price: "۰٫۲۹" },
  { key: 1, name: "Bread", quantity: "0.5", price: "0.29" },
];
draft.date = "2024-02-29";
draft.customer = "Ali & Sons";
draft.discount = "0.03";
assert.equal(calculateBill(draft).subtotal, 30, "Round half up per line, not after adding both");
assert.equal(calculateBill(draft).paid, 27, "Full payment follows the discounted total");
assert.equal(calculateBill({ ...draft, paid: "0" }).due, 27);
const walkIn = prepareBill(draft);
assert.ok("input" in walkIn && !walkIn.input.bill?.customer_id, "A typed name is still a walk-in");
assert.ok("input" in prepareBill({ ...draft, customer: "" }));
assert.ok(
  "input" in
    prepareBill(
      { ...draft, customerId: sharedPerson.id, customer: sharedPerson.name },
      undefined,
      customers,
    ),
);
draft.paid = "0.1";
assert.deepEqual(prepareBill(draft, undefined, customers), { error: "choosePrivate" });
assert.deepEqual(prepareBill({ ...draft, customerId: sharedPerson.id }, undefined, customers), {
  error: "sharedHint",
});
assert.deepEqual(prepareBill({ ...draft, customerId: people[3].id }, undefined, customers), {
  error: "customerUnavailable",
});
draft.customerId = person.id;
const prepared = prepareBill(draft, undefined, customers);
assert.ok("input" in prepared && prepared.input.bill);
assert.equal(prepared.input.bill.customer_id, person.id);
assert.equal(prepared.input.bill.entry_id, undefined, "Only storage assigns entry IDs");
assert.equal(prepared.input.kind, "sale");
assert.equal(prepared.input.payment_method, "cash");
assert.equal(prepared.input.amount_minor, 27);
assert.equal(prepared.input.bill.paid_minor, 10);
assert.equal(prepared.input.stock, undefined);
assert.equal(calculateBill(draft).due, 17);
for (const override of [
  { discount: ".30" },
  { discount: "-1" },
  { paid: "0.28" },
  { paid: "" },
  { paid: "-3" },
  { currency: "AUM" },
  { date: "2026-02-30" },
  { customer: "x".repeat(101) },
  { items: [] },
  { items: Array(51).fill(draft.items[0]) },
  ...[
    { price: "0" },
    { price: "0.001" },
    { name: " " },
    { quantity: "0.0001" },
    { quantity: "0" },
    { quantity: "99", price: "9999999999.99" },
  ].map((patch) => ({ items: [{ ...draft.items[0], ...patch }] })),
])
  assert.ok("error" in prepareBill({ ...draft, ...override }, undefined, customers));
const row: BillRow = {
  ...prepared.input,
  bill: {
    ...prepared.input.bill,
    number: undefined,
    entry_id: randomUUID(),
    relationship_id: randomUUID(),
  },
  id: randomUUID(),
  mutation_id: randomUUID(),
  note: "private staff note",
  revision: 1,
  status: "pending",
  deleted: false,
};
assert.ok("input" in prepareBill(startBill("USD", row), row, customers));
assert.deepEqual(prepareBill({ ...draft, customerId: duplicate.id }, row, customers), {
  error: "lockedCustomer",
});
assert.deepEqual(prepareBill({ ...draft, currency: "USD" }, row, customers), {
  error: "lockedCustomer",
});
const numbered = { ...row, bill: { ...row.bill, number: "۹" } };
assert.equal(nextBillNumber([row, numbered]), "10");
assert.ok(duplicateBillNumber([numbered], "9"));
assert.ok(!duplicateBillNumber([numbered], "9", row.id));
assert.equal(listBills([numbered], "#۹").length, 1);
assert.deepEqual(prepareBill({ ...draft, number: " " }, undefined, customers), {
  error: "invalidNumber",
});
const rate = { ...draft, number: "INV-۲", percent: true, discount: "15", payment: "bank" as const };
const discounted = prepareBill(rate, undefined, customers);
assert.ok("input" in discounted && discounted.input.bill);
assert.equal(discounted.input.bill.discount_minor, 5, "4.5 minor units rounds to five");
assert.equal(discounted.input.bill.discount_bps, 1500);
assert.equal(discounted.input.payment_method, "bank");
assert.equal(discounted.input.bill.number, "INV-2");
const restoredRate = startBill("USD", { ...row, ...discounted.input, bill: discounted.input.bill });
assert.equal(restoredRate.discount, "15");
assert.ok(restoredRate.percent);
assert.equal(calculateBill({ ...restoredRate, paid: null }).paid, 25);
assert.deepEqual(prepareBill({ ...rate, discount: "100" }, undefined, customers), {
  error: "invalidDiscount",
});
assert.deepEqual(prepareBill({ ...rate, paid: "0.26" }, undefined, customers), {
  error: "invalidPaid",
});
const legacy: BillRow = {
  ...row,
  bill: { ...row.bill, customer_id: undefined, entry_id: undefined, relationship_id: undefined },
};
assert.deepEqual(prepareBill(startBill("USD", legacy), legacy, customers), {
  error: "choosePrivate",
});
assert.ok("input" in prepareBill(draft, legacy, customers));
const paidCorrection = prepareBill({ ...draft, paid: null }, row, customers);
assert.ok("input" in paidCorrection && !paidCorrection.input.bill?.entry_id);
const unpaid = { ...row, payment_method: undefined, bill: { ...row.bill, paid_minor: 0 } };
const correcting = startBill("USD", unpaid);
const unchangedUnpaid = prepareBill(correcting, unpaid, customers);
assert.ok("input" in unchangedUnpaid && unchangedUnpaid.input.payment_method === undefined);
const unclassified = { ...row, payment_method: undefined };
const oldSale = prepareBill({ ...draft, discount: "0.01" }, unclassified, customers);
assert.ok(
  "input" in oldSale && oldSale.input.payment_method === undefined,
  "Editing an unclassified payment cannot add it to an earlier cash count",
);
for (const method of [undefined, "bank", "other"] as const) {
  const updated = prepareBill(
    { ...correcting, paid: "0.1" },
    { ...unpaid, payment_method: method },
    customers,
  );
  assert.ok("input" in updated && updated.input.payment_method === (method ?? "cash"));
}
{
  // One part of a sale in several currencies, corrected here. The server fills
  // in how the parts belong together. 3.1.1 kept its rows without that.
  const link = { checkout_id: randomUUID(), checkout_size: 2 };
  const { customer_id, relationship_id, entry_id, ...paid } = row.bill;
  const saved = { ...row, bill: { ...paid, number: "12", paid_minor: row.amount_minor } };
  const { status, ...stored } = saved;
  const part = { ...stored, deleted: false, bill: { ...saved.bill, ...link } };
  for (const known of [part, { ...part, bill: saved.bill }]) {
    const original = visibleTransaction(confirmedState(known)) as BillRow;
    const edited = prepareBill({ ...startBill("AFN", original), note: "Door 3" }, original);
    assert.ok("input" in edited);
    const { input } = edited;
    const id = randomUUID();
    const waiting = changeTransaction(confirmedState(known), original, input, known.id, id);
    const answer = { ...part, ...input, mutation_id: id, revision: known.revision + 1 };
    answer.bill = { ...input.bill!, ...link };
    assert.deepEqual(mergeTransaction(waiting, answer), confirmedState(answer));
    const other = { ...answer, note: "Somebody else", mutation_id: randomUUID() };
    assert.equal(mergeTransaction(waiting, other).problem, "conflict");
    const strange = { ...answer, bill: { ...answer.bill, customer: "Somebody else" } };
    assert.equal(mergeTransaction(waiting, strange).problem, "conflict");
  }
}
assert.equal(startBill("USD", row).currency, "AFN");
assert.equal(startBill("USD", row).paid, "0.1");
assert.equal(billNumber(row.id).length, 10);
for (const search of ["#" + billNumber(row.id), "ALI", "honey", "Bread AFN"]) {
  assert.deepEqual(
    listBills([row, { ...row, bill: undefined }, { ...row, status: "saved", deleted: true }], search),
    [row],
  );
}
assert.ok(canShareBill(row));
assert.ok(!canShareBill({ ...row, status: "conflict" }));
assert.ok(!canShareBill({ ...row, deleted: true }));

const quick = startBill("USD", undefined, "Bill amount");
assert.equal(addBillProduct(quick, product, 1).length, 1, "Stock replaces a blank amount only");
quick.items[0].price = "4";
quick.items = addBillProduct(quick, product, 1);
assert.equal(quick.items.length, 2, "Adding stock cannot overwrite a typed amount");
assert.ok(!quick.items[0].amountOnly, "The typed amount is now a visible editable item");
const plusStock = prepareBill(quick);
assert.ok("input" in plusStock);
assert.equal(plusStock.input.bill?.items[0].name, "Bill amount");
assert.equal(plusStock.input.amount_minor, 1000);
assert.equal(plusStock.input.stock?.length, 1);
const mixed = startBill("USD");
mixed.items = addBillProduct(mixed, product, 1);
assert.equal(mixed.items.length, 1);
assert.equal(mixed.items[0].price, "6");
assert.equal(
  addBillProduct(startBill("AFN"), product, 0)[0].price,
  "",
  "Never reuse a price in a different currency",
);
assert.deepEqual(
  availableBillProducts(
    [
      product,
      { ...product, id: randomUUID(), archived: true },
      { ...product, id: randomUUID(), status: "conflict" },
    ],
    mixed.items,
  ),
  [],
);
assert.deepEqual(
  addBillProduct(mixed, product, 2),
  mixed.items,
  "Duplicate products cannot be selected",
);
const afnProduct: Product = {
  ...product,
  id: randomUUID(),
  name: "Flour",
  currency: "AFN",
  price_minor: 6500,
};
const afnSecond: Product = { ...afnProduct, id: randomUUID(), name: "Rice", price_minor: 19500 };
const eurProduct: Product = {
  ...product,
  id: randomUUID(),
  name: "Tea",
  currency: "EUR",
  price_minor: 500,
};
let quoted: BillDraft = {
  ...startBill("USD"),
  customer: person.name,
  customerId: person.id,
  paid: "3",
};
quoted.items = addBillProduct(quoted, afnProduct, 0, "1.5");
quoted.items = addBillProduct(quoted, product, 1);
assert.deepEqual(prepareBill(quoted, undefined, customers), { error: "invalidItem", line: 1 });
quoted = setBillRate(quoted, "AFN", "۳۲٫۵");
quoted.items = addBillProduct(quoted, afnSecond, 2, ".25");
quoted.items = addBillProduct(quoted, eurProduct, 3);
quoted = setBillRate(quoted, "EUR", "0.8");
assert.deepEqual(
  quoted.items.map((line) => line.price),
  ["2", "6", "6", "6.25"],
);
const quotedSale = prepareBill(quoted, undefined, customers);
assert.ok("input" in quotedSale);
assert.equal(quotedSale.input.currency, "USD");
assert.equal(quotedSale.input.amount_minor, 1675);
assert.equal(quotedSale.input.bill?.paid_minor, 300);
assert.equal(quotedSale.input.bill?.customer_id, person.id);
assert.deepEqual(quotedSale.input.stock?.map((line) => line.unit_cost_minor), [12, 400, 12, 500]);
assert.deepEqual(
  quotedSale.input.stock?.map(({ qty_milli, unit_minor }) => [qty_milli, unit_minor]),
  [
    [1500, 200],
    [1000, 600],
    [250, 600],
    [1000, 625],
  ],
);
assert.equal(afnProduct.price_minor, 6500, "A sale does not reprice the catalog");
quoted.items[0] = { ...quoted.items[0], price: "3", priceOverride: true };
quoted = setBillRate(quoted, "AFN", "16.25");
assert.deepEqual(
  quoted.items.map((line) => line.price),
  ["3", "6", "12", "6.25"],
);
quoted = setBillRate(quoted, "AFN", "999999999999");
assert.equal(quoted.items[2].price, "", "Missing or sub-cent prices require an agreed unit price");
quoted = setBillRate(quoted, "AFN", "0.000000000001");
assert.equal(quoted.items[2].price, "", "A quote cannot overflow the maximum price");
assert.equal(parseExchangeRate("0"), null);
assert.equal(parseExchangeRate("-1"), null);
assert.equal(parseExchangeRate("1.0000000000001"), null);
assert.equal(parseExchangeRate("1e10"), null);
const repriced = changeBillCurrency({ ...quoted, discount: "5" }, "AFN");
assert.deepEqual(
  repriced.items.map((line) => line.price),
  ["65", "", "195", ""],
);
assert.equal(repriced.customerId, person.id);
assert.equal(repriced.discount, "");
assert.equal(repriced.paid, "");
assert.equal(repriced.rates, undefined);
const repricedUnpaid = changeBillCurrency(
  { ...quoted, paid: "0", discount: "5", percent: true },
  "AFN",
);
assert.equal(repricedUnpaid.paid, "0");
assert.equal(repricedUnpaid.discount, "5");
const halfCentProduct = { ...afnProduct, price_minor: 5 };
const halfCent = startBill("USD");
halfCent.items = addBillProduct(halfCent, halfCentProduct, 0);
assert.equal(setBillRate(halfCent, "AFN", "2").items[0].price, "0.03", "Round a half cent up");
mixed.items[0].quantity = "1.5";
mixed.items[0].price = "8";
mixed.items.push({ key: 2, name: "Wrapping", quantity: "1", price: "0.5" });
mixed.discount = "0.5";
const withStock = prepareBill(mixed);
assert.ok("input" in withStock && withStock.input.bill);
assert.deepEqual(withStock.input.stock, [
  { product_id: product.id, qty_milli: 1500, unit_minor: 800, unit_cost_minor: 400 },
]);
const stockRow: BillRow = { ...row, ...withStock.input, bill: withStock.input.bill };
assert.equal(stockRow.amount_minor, 1200);
assert.ok(billStockMatches(stockRow));
assert.equal(inventoryView([product], [stockRow]).products[0].on_hand_milli, 1500);
const changed = startBill("USD", stockRow);
changed.items[0].quantity = "2";
const next = prepareBill(changed, stockRow);
assert.ok("input" in next);
assert.equal(next.input.stock?.[0].unit_cost_minor, 400, "Editing a quantity preserves its cost snapshot");
assert.equal(
  inventoryView([product], [{ ...stockRow, ...next.input }]).products[0].on_hand_milli,
  1000,
);
changed.items.shift();
changed.discount = "";
const restored = prepareBill(changed, stockRow);
assert.ok("input" in restored);
assert.deepEqual(
  restored.input.stock,
  [],
  "Removing the last product must explicitly clear the old movement",
);
assert.equal(
  inventoryView([product], [{ ...stockRow, ...restored.input }]).products[0].on_hand_milli,
  3000,
);
assert.equal(
  inventoryView([product], [{ ...stockRow, deleted: true }]).products[0].on_hand_milli,
  3000,
);
assert.deepEqual(prepareBill(draft, { ...row, stock: stockRow.stock }, customers), {
  error: "unmatchedStock",
});
for (const code of [
  "bill_customer_missing",
  "bill_requires_private_customer",
  "bill_balance_locked",
  "bill_pending",
  "credit_limit_exceeded",
])
  assert.ok(billFailure({ code }));

const vault = randomUUID();
let account = "owner";
let focused = true;
let gold = false;
let locale: "en" | "fa" | "ps" = "en";
const db = {
  listAllPeopleForSearch: async () => people,
  listActiveVaults: async () => [{ id: vault, name: "Shop <Sample>" }],
};
const dbTx = {
  getAccountIdSync: () => account,
  getActiveVaultIdSyncMaybe: () => vault,
  onAccountIdentityChanged: () => () => {},
  onLimitedAccessChanged: () => () => {},
};
const native = {
  AccessibilityInfo: { announceForAccessibility() {} },
  AppState: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "android" },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  Keyboard: { dismiss() {} },
  KeyboardAvoidingView: "KeyboardAvoidingView",
  TextInput: "TextInput",
  ActivityIndicator: "Spinner",
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  FlatList: "FlatList",
};
const shared = {
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "react-native": native,
  "./PageSheet": {
    SheetScrollView: "ScrollView",
    SheetFlatList: "FlatList",
    SheetKeyboardAvoidingView: "KeyboardAvoidingView",
  },
  "../lib/bill-book": require("../bill-book"),
  "../lib/bill-book-copy": { billBookCopy },
  "../lib/inventory-copy": { inventoryCopy, inventoryPreviewCopy },
  "../lib/inventory-model": require("../inventory-model"),
  "../lib/inventory-view": require("../inventory-view"),
  "../lib/pro": { usePro: () => ({ active: gold }) },
  "../lib/gold-checkout-intent": {
    goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "bill-intent" } }),
  },
  "../lib/pro-copy": {
    proCopy: () => ({ title: "Kaata Gold", stockRequired: "stock requires Gold" }),
  },
  "../lib/colors": require("../colors"),
  "../lib/exchange-rate": require("../exchange-rate"),
  "../lib/customer-reference": compileUI("../customer-reference", {
    "./direction": { ltrIsolate },
  }),
  "../lib/direction": {
    ltrIsolate: String,
    bidiIsolate: String,
    useIsRTL: () => locale !== "en",
    textDir: (rtl: boolean) => ({ textAlign: rtl ? "right" : "left" }),
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
  },
  "../lib/i18n": { getLocale: () => locale, t: String },
  "../lib/exchange-rates-store": { useRates: () => ({ rates: market }) },
  "../lib/format": { formatDate: String },
  "../lib/tokens": {
    space: { md: 12, xl: 20 },
    radius: {},
    typography: { label: {} },
    TOUCH_MIN: 44,
  },
  "../lib/transaction-copy": { transactionCopy },
  "../lib/transaction-model": require("../transaction-model"),
  "../lib/transaction-view": require("../transaction-view"),
  "../lib/receipt-method": require("../receipt-method"),
};
const actions = (meta?: Map<string, string>) =>
  billAgainFixture({
    vault,
    meta,
    locale: () => locale,
    account: () => account,
    gold: () => gold,
  });
/** None in a kaata without exchange rates. */
let market: ReturnType<typeof dollarAt> | null = null;
const commonComponents = {
  Button: "Button",
  ConfirmDialog: "ConfirmDialog",
  SettingsScreen: "ScreenHeader",
};
function components(prefix: string, types: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(types).map(([path, name]) => [prefix + path, { [name]: name }]),
  );
}

function editorMocks(options: {
  react: ReturnType<typeof uiHooks>["react"];
  router?: { focused: () => boolean; push: (path: any) => void };
  media: { busy: boolean; drafts: unknown[]; savedCount: number };
  currencies: () => string[];
  seen?: string[];
  products: () => Product[];
  readPeople?: () => Promise<typeof people>;
  parts?: ReturnType<typeof actions>;
}) {
  return {
    ...shared,
    react: options.react,
    "./useFieldProblem": compileUI("../../components/useFieldProblem", { react: options.react }),
    "expo-router": {
      useIsFocused: () => options.router?.focused() ?? true,
      useRouter: () => ({ push: options.router?.push }),
    },
    ...components("./", {
      ...commonComponents,
      CalendarDayPicker: "CalendarDayPicker",
      CurrencySelector: "CurrencySelector",
      ProtectedModal: "ProtectedModal",
      SheetSurface: "SheetSurface",
    }),
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./BillPicker": { BillPicker: "BillPicker" },
    "./BillAttachments": {
      BillAttachments: "BillAttachments",
      useBillAttachments: () => options.media,
    },
    "./RecordActions": recordBar(locale),
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "../lib/bill-again": (options.parts ?? actions()).again,
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/edit-text": editWords(locale),
    "../lib/seen-before": {
      seenCurrencies: () => options.seen ?? null,
      readCurrencies: async () => options.currencies(),
    },
    "../lib/currency": {
      amountLabelWithCurrency: (label: string, currency: string) =>
        `${label} (${locale === "en" ? currency : ltrIsolate(currency)})`,
      getCurrentCurrencyCode: () => "AFN",
      hasCurrencyChoice: (currency: string, codes: string[]) =>
        codes.some((code) => code !== currency),
    },
    "../lib/db": { ...db, listAllPeopleForSearch: options.readPeople ?? db.listAllPeopleForSearch },
    "../lib/inventory": {
      useInventory: () => ({
        vaultId: vault,
        ready: gold,
        canUse: gold,
        products: gold ? options.products() : [],
      }),
    },
    "../lib/ledger-events": { useLedgerRefresh: () => {} },
    "../lib/money": require("../money"),
    "../lib/search": require("../search"),
  };
}

async function editorTest(
  original?: BillRow,
  amountOnly = false,
  singleCurrency = false,
  pos = false,
) {
  const hooks = uiHooks();
  const pushed: string[] = [];
  let focused = true;
  const media = { busy: false, drafts: [] as unknown[], savedCount: 0 };
  let enabled = singleCurrency ? ["AFN"] : ["AFN", "USD", "XAU"];
  const initialProducts = pos
    ? [
        { product: afnProduct, quantity: "1.5" },
        { product, quantity: "1" },
      ]
    : undefined;
  const fixed = (label: string, currency: string) =>
    `${label} (${locale === "en" ? currency : ltrIsolate(currency)})`;
  const { BillEditor } = compileUI(
    "../../components/BillEditor",
    editorMocks({
      react: hooks.react,
      router: { focused: () => focused, push: (path) => pushed.push(path) },
      media,
      currencies: () => enabled,
      products: () => (pos ? [afnProduct, product] : [product]),
    }),
  );
  const saved: any[] = [];
  const closes: string[] = [];
  let savedDay: unknown;
  const wait = deferred<string>();
  const book = {
    rows: [] as BillRow[],
    canAccessTransactions: true,
    ready: true,
    vaultId: vault,
    refreshing: false,
    syncFailed: false,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    billNotes: [],
    save: (...args: any[]) => {
      saved.push(args);
      return wait.promise;
    },
  };
  const render = (initialCurrency = "USD", initialDate = "2024-02-29", initialProduct?: Product) =>
    hooks.render(() =>
      BillEditor({
        original,
        initialProduct,
        initialProducts,
        mode: pos ? "pos" : undefined,
        initialCurrency,
        initialDate,
        book,
        vault,
        close: (id: string, day: unknown) => {
          closes.push(id);
          savedDay = day;
        },
      }),
    );
  const editorNodes = () => {
    const tree = nodes(hooks.tree);
    return [
      ...tree,
      ...tree.filter((node) => node.type === "Field").flatMap((node) => nodes(node.props.trailing)),
    ];
  };
  const get = (label: string) =>
    editorNodes().find(
      (n) => n.type === label || n.props.label === label || n.props.accessibilityLabel === label,
    )!.props;
  const has = (label: string) =>
    editorNodes().some(
      (n) =>
        n.props.label === label ||
        n.props.accessibilityLabel === label ||
        n.props.children === label,
    );
  const c = billBookCopy[locale];
  const stockAction = c.addStock + " · Kaata Gold";
  const hasCurrencySelector = () => editorNodes().some((n) => n.type === "CurrencySelector");
  if (pos && market) {
    const previousGold = gold;
    gold = true;
    const day = transactionDay(Date.now());
    const rate = () => {
      render("USD", day);
      return get("RateField").rate;
    };
    render("USD", day);
    await settleUI();
    market = dollarAt("64", "66");
    assert.equal(rate(), "65");
    market = dollarAt("65", "67");
    assert.equal(rate(), "65", "The customer has seen this total");
    market = null;
    assert.equal(rate(), undefined, "Switched off means off, for an open sale too");
    market = dollarAt("65", "67");
    assert.equal(rate(), "66");
    market = null;
    gold = previousGold;
    hooks.unmount();
    return;
  }
  if (pos) {
    const previousGold = gold;
    gold = true;
    render();
    await settleUI();
    render();
    assert.equal(get("ScreenHeader").title, c.checkout);
    assert.equal(get("CurrencySelector").value, "USD");
    assert.deepEqual(
      editorNodes()
        .filter((node) => node.props.label === fixed(c.price, "USD"))
        .map((node) => node.props.value),
      ["", "6"],
    );
    assert.equal(get(c.quantity).value, "1.5");
    assert.equal(get(c.quantity).calculatorPrecision, 3);
    const quote = get("RateField");
    assert.deepEqual([quote.currency, quote.code, quote.defaulted], ["USD", "AFN", false]);
    quote.onChange("32.5");
    render();
    const submit = get(c.completeSale).onPress();
    wait.resolve(row.id);
    await submit;
    assert.equal(saved[0][0].amount_minor, 900);
    assert.equal(saved[0][0].bill.paid_minor, 900);
    assert.deepEqual(saved[0][0].stock, [
      { product_id: afnProduct.id, qty_milli: 1500, unit_minor: 200, unit_cost_minor: 12 },
      { product_id: product.id, qty_milli: 1000, unit_minor: 600, unit_cost_minor: 400 },
    ]);
    gold = previousGold;
    hooks.unmount();
    return;
  }
  if (original) {
    render();
    await settleUI();
    render();
    await settleUI();
    render();
    assert.equal(hasCurrencySelector(), false, "A saved bill keeps its original currency");
    if (original === row) {
      assert.ok(!has(c.chooseAccount) && !has(c.unlink) && has(c.cash));
      const say = editWords(locale).editText;
      assert.ok(linesIn(hooks.tree).includes(say("billCustomer")), "It says why it is locked");
      assert.deepEqual(barIn(hooks.tree, "bill-again").words, [say("recordAgain"), null]);
      assert.equal(get(c.number).editable, false);
      assert.ok(get("entry.saveChanges").disabled, "Nothing changed yet");
      assert.ok(has(say("unchanged")));
      get(c.full).onPress();
      render();
      assert.ok(has(c.willClear));
      get("ProtectedModal").onRequestClose();
      render();
      assert.ok(get("ConfirmDialog").visible && get("ConfirmDialog").destructive);
      get("ConfirmDialog").onConfirm();
      assert.equal(closes.length, 1);
      assert.equal(saved.length, 0, "Discarding an edit leaves the original bill alone");
    } else if (original === legacy) {
      assert.ok(has(c.legacy));
      assert.ok(has(c.chooseAccount));
      assert.ok(!has("entry.saveChanges"), "No silent legacy debt posting");
      get(c.full).onPress();
      render();
      assert.equal(get(c.customerHint).value, legacy.bill.customer);
      assert.ok(has("entry.saveChanges"), "A legacy walk-in can explicitly become paid in full");
    } else {
      assert.ok(has(stockAction), "The locked inventory option stays discoverable");
      assert.ok(!has(c.remove + " 1"), "Existing stock stays locked");
      assert.equal(get(c.quantity).editable, false);
      assert.equal(get(fixed(c.price, original.currency)).editable, false);
      assert.ok(get("entry.saveChanges").disabled, "Nothing changed yet");
      get(c.note).onChangeText("paid at the door");
      render();
      assert.ok(!get("entry.saveChanges").disabled);
      const promise = get("entry.saveChanges").onPress();
      assert.equal(saved[0][0].note, "paid at the door");
      assert.deepEqual(
        saved[0][0].stock,
        stockRow.stock,
        "Payment edits keep existing movements on Gold lapse",
      );
      wait.reject({ code: "bill_pending" });
      await promise;
      render();
      assert.ok(has(c.pending));
    }
    hooks.unmount();
    return;
  }
  if (singleCurrency) {
    render();
    await settleUI();
    render();
    assert.equal(hasCurrencySelector(), false);
    get(fixed(c.amount, "AFN")).onChangeText("10");
    render();
    assert.equal(get(fixed(c.advance, "AFN")).value, "10");
    editorNodes()
      .find(
        (n) =>
          n.props.accessibilityState?.expanded === false &&
          nodes(n).some((icon) => icon.props.name === "calendar-outline"),
      )!
      .props.onPress();
    render();
    const day = get("CalendarDayPicker");
    day.onTyping(true);
    await get(c.save).onPress();
    render();
    assert.equal(saved.length, 0, "Save waits for a date that is still being typed");
    assert.ok(has("person.date.typeFinish"));
    day.onTyping(false);
    render();
    assert.ok(!has("person.date.typeFinish"));
    const submit = get(c.save).onPress();
    wait.resolve(row.id);
    await submit;
    assert.equal(saved[0][0].currency, "AFN");
    assert.equal(saved[0][0].amount_minor, 1000);
    hooks.unmount();
    return;
  }
  gold = true;
  render("AFN", undefined, product);
  await settleUI();
  render("AFN", undefined, product);
  assert.equal(
    get("CurrencySelector").value,
    "AFN",
    "The bill keeps the chosen settlement currency",
  );
  assert.equal(get(fixed(c.price, "AFN")).value, "");
  get("RateField").onChange("۰٫۲۵");
  render("AFN", undefined, product);
  assert.equal(get(fixed(c.price, "AFN")).value, "24");
  get("CurrencySelector").onChange("USD");
  render("AFN", undefined, product);
  assert.equal(get("CurrencySelector").value, "USD", "A stock line still allows changing currency");
  assert.ok(has(c.reviewCurrencyAmounts));
  assert.equal(get(fixed(c.price, product.currency)).value, "6");
  assert.equal(get(c.quantity).value, "1");
  assert.ok(has(c.stockHint) && !has(c.item + " 1"));
  assert.equal(saved.length, 0, "Opening a prefilled bill does not sell the product");
  enabled = ["AFN"];
  await get(c.save).onPress();
  render("AFN", undefined, product);
  assert.equal(saved.length, 0, "A currency disabled while the bill was open cannot post");
  assert.ok(has("entry.currency.disabled"));
  assert.deepEqual(get("CurrencySelector").allowedCurrencies, ["AFN"]);
  enabled = ["AFN", "USD", "XAU"];
  gold = false;
  render("XAU", "2025-02-29");
  await settleUI();
  render("XAU", "2025-02-29");
  assert.equal(get("CurrencySelector").value, "AFN");
  render();
  await settleUI();
  render();
  assert.equal(get("CurrencySelector").value, "USD");
  assert.equal(get("ProtectedModal").sheet, "dismissible");
  assert.deepEqual(get("CurrencySelector").allowedCurrencies, ["AFN", "USD"]);
  const amount = get(c.amount);
  assert.equal(amount.trailing.type, "CurrencySelector", "Currency shares the input row");
  assert.equal(amount.placeholder, "0");
  assert.equal(flattenStyle(amount.style).lineHeight, undefined, "Use native input line metrics");
  assert.ok(!has("Party") && has(c.chooseAccount) && has(c.number) && has(c.note));
  assert.ok(has(c.amount) && has(c.manual) && has(stockAction));
  assert.equal(get(c.number).value, "1");
  assert.ok(!has(c.paid) && !has(c.unpaid) && !has(c.quantity));
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "ReceiptMethodPicker"));
  if (amountOnly) {
    await get(c.save).onPress();
    render();
    assert.ok(has(c.invalidTotal));
    assert.equal(get(c.amount).error, c.invalidTotal);
    get(c.amount).onChangeText("۱۲۰");
    get(c.discount).onPress();
    render();
    get("15%").onPress();
    render();
    assert.equal(get(c.advance).value, "102");
    get(c.online).onPress();
    get(c.note).onChangeText("private bill details");
    get(c.number).onChangeText("۹");
    render();
    book.rows.push(numbered);
    await get(c.save).onPress();
    render();
    assert.ok(has(c.duplicateNumber) && !saved.length);
    assert.equal(get(c.number).error, c.duplicateNumber);
    get(c.number).onChangeText("INV-۲");
    get(c.fixed).onPress();
    render();
    get(c.fixed).onChangeText("۵");
    render();
    book.canCreate = false;
    await get(c.save).onPress();
    assert.equal(saved.length, 0);
    book.canCreate = true;
    book.canAccessTransactions = false;
    await get(c.save).onPress();
    assert.equal(saved.length, 0);
    book.canAccessTransactions = true;
    const submit = get(c.save).onPress();
    wait.resolve(row.id);
    await submit;
    assert.equal(saved.length, 1);
    const input = saved[0][0];
    assert.equal(input.bill.customer_id, undefined);
    assert.equal(input.amount_minor, 11500);
    assert.equal(input.bill.paid_minor, 11500);
    assert.equal(input.payment_method, "bank");
    assert.equal(input.bill.number, "INV-2");
    assert.equal(input.note, "private bill details");
    assert.equal(input.stock, undefined);
    assert.deepEqual(input.bill.items, [{ name: c.amount, qty_milli: 1000, unit_minor: 12000 }]);
    hooks.unmount();
    return;
  }
  get(c.walkIn).onPress();
  render();
  get(c.customerHint).onChangeText(person.name);
  get(c.amount).onChangeText("۱۲");
  render();
  assert.ok(!has(c.unlink), "Typing an exact match never links a name");
  const prompt = () =>
    nodes(hooks.tree).find((n) => n.type === "ConfirmDialog" && n.props.visible)?.props;
  get(stockAction).onPress();
  render();
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "BillPicker"));
  assert.equal(prompt()?.description, c.inventoryGold);
  prompt()!.onCancel();
  render();
  assert.deepEqual(pushed, []);
  get(stockAction).onPress();
  render();
  prompt()!.onConfirm();
  assert.deepEqual(pushed, [{ pathname: "/pro", params: { checkout: "bill-intent" } }]);
  focused = false;
  render();
  assert.equal(get("ProtectedModal").visible, false);
  focused = true;
  render();
  assert.ok(get("ProtectedModal").visible);
  assert.equal(get(c.amount).value, "۱۲", "Viewing Gold keeps the in-progress bill");
  assert.equal(get("ProtectedModal").sheet, "guarded");
  get("ProtectedModal").onRequestClose();
  render();
  assert.ok(get("ConfirmDialog").visible);
  assert.equal(get("ConfirmDialog").emphasizeCancel, true);
  assert.equal(get("ProtectedModal").sheet, "locked");
  assert.equal(closes.length, 0);
  get("ConfirmDialog").onCancel();
  render();
  assert.ok(!get("ConfirmDialog").visible);
  assert.equal(get(c.customerHint).value, person.name);
  assert.equal(get("ProtectedModal").sheet, "guarded");
  get(c.manual).onPress();
  render();
  assert.equal(get(fixed(c.price, "USD")).value, "۱۲", "Expanding the manual line keeps its price");
  get(c.item + " 1").onChangeText("Bread");
  get(fixed(c.price, "USD")).onChangeText("۱۲");
  render();
  assert.equal(get(c.item + " 1").value, "Bread", "Adjacent input events preserve both edits");
  get(c.manual).onPress();
  render();
  get(c.remove + " 2").onPress();
  render();
  gold = true;
  render();
  get(stockAction).onPress();
  render();
  assert.deepEqual(get("BillPicker").products, [product]);
  get("BillPicker").select(product);
  render();
  assert.ok(has(c.stockHint));
  assert.equal(
    nodes(hooks.tree).filter((n) => n.props.label === fixed(c.price, "USD"))[1].props.value,
    "6",
  );
  nodes(hooks.tree)
    .filter((n) => n.props.label === c.quantity)[1]
    .props.onChangeText("1.5");
  render();
  gold = false;
  render();
  await get(c.save).onPress();
  render();
  assert.equal(saved.length, 0, "An expired grant blocks a new product movement");
  assert.ok(has("stock requires Gold"));
  gold = true;
  render();
  get(c.chooseAccount).onPress();
  render();
  await settleUI();
  render();
  assert.equal(get("BillPicker").mode, "customer");
  assert.equal(get("BillPicker").initialCustomerName, person.name);
  get("BillPicker").close();
  render();
  assert.ok(has(c.save), "A customer is optional for a paid bill");
  const advance = fixed(c.advance, "USD");
  assert.equal(get(advance).value, "21");
  assert.ok(get(c.full).disabled);
  get(c.unpaid).onPress();
  render();
  assert.ok(!has(advance) && get(c.unpaid).accessibilityState.checked);
  assert.ok(has(c.choosePrivate) && !has(c.save));
  get(c.online).onPress();
  render();
  get(advance).onChangeText("2.50");
  render();
  assert.equal(get(advance).value, "2.50");
  assert.ok(!get(c.full).disabled);
  get(c.full).onPress();
  render();
  assert.equal(get(advance).value, "21");
  assert.ok(has(c.save));
  get(c.unpaid).onPress();
  render();
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "ReceiptMethodPicker"));
  assert.ok(has(c.choosePrivate) && !has(c.save));
  get(c.chooseAccount).onPress();
  render();
  await settleUI();
  render();
  assert.deepEqual(get("BillPicker").customers, customers);
  assert.equal(get("BillPicker").balanceCurrency, "USD");
  book.refreshing = true;
  render();
  assert.equal(get("BillPicker").balanceCurrency, undefined);
  book.refreshing = false;
  book.syncFailed = true;
  render();
  assert.equal(get("BillPicker").balanceCurrency, undefined);
  book.syncFailed = false;
  book.canAccessTransactions = false;
  render();
  assert.equal(get("BillPicker").balanceCurrency, undefined);
  book.canAccessTransactions = true;
  render();
  assert.ok(get("BillPicker").due);
  get("BillPicker").select(customers[2]);
  render();
  assert.ok(!has(c.save), "A shared account cannot receive a private debt");
  get("BillPicker").select(customers[1]);
  render();
  assert.ok(has(c.unlink));
  assert.equal(
    get(c.chooseAccount).accessibilityValue.text,
    `${duplicate.name} · ${ltrIsolate(duplicate.phone)}`,
  );
  get(c.cash).onPress();
  render();
  get(advance).onChangeText("3");
  render();
  get(c.online).onPress();
  render();
  assert.equal(get(advance).value, "3");
  assert.ok(
    has(c.unlink) && has(c.save) && has(c.willPost),
    "Payment changes preserve the selected customer",
  );
  get(c.unpaid).onPress();
  render();
  get(c.unlink).onPress();
  render();
  assert.ok(!has(c.save));
  get(c.chooseAccount).onPress();
  render();
  await settleUI();
  render();
  get("BillPicker").select(customers[0]);
  render();
  media.drafts.push({ kind: "pdf" });
  const save = get(c.save).onPress;
  const submitted = save();
  render();
  assert.equal(get("ProtectedModal").sheet, "locked");
  get("ProtectedModal").onRequestClose();
  await save();
  assert.equal(saved.length, 1, "Repeated save never creates a second bill");
  assert.equal(saved[0][0].date, "2024-02-29");
  assert.equal(saved[0][0].currency, "USD");
  assert.equal(saved[0][0].bill.paid_minor, 0);
  assert.deepEqual(saved[0][2], media.drafts);
  assert.equal(saved[0][0].payment_method, "cash");
  assert.equal(saved[0][0].amount_minor, 2100);
  assert.equal(saved[0][0].bill.customer_id, person.id);
  assert.deepEqual(saved[0][0].stock, [
    { product_id: product.id, qty_milli: 1500, unit_minor: 600, unit_cost_minor: 400 },
  ]);
  assert.equal(closes.length, 0);
  wait.resolve(row.id);
  await submitted;
  assert.deepEqual(closes, [row.id]);
  assert.deepEqual(savedDay, { date: saved[0][0].date, currency: saved[0][0].currency });
  gold = false;
  hooks.unmount();
}

function pickerTest() {
  const hooks = uiHooks();
  const { BillPicker } = compileUI("../../components/BillPicker", {
    ...shared,
    react: hooks.react,
    ...components("./", {
      SettingsScreen: "ScreenHeader",
      ProtectedModal: "ProtectedModal",
      SheetSurface: "SheetSurface",
    }),
    "./FormField": { FormField: "Field" },
    "./ProductBarcodeScanner": { ProductBarcodeScanner: "Scanner" },
    "./ProductPhoto": { ProductThumbnail: "ProductThumbnail" },
    "./InventoryControls": { ProductEditor: "ProductEditor" },
    "./BillAddCustomer": { BillAddCustomer: "BillAddCustomer", useBillCustomerAccess: () => false },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/db-tx": {
      ...dbTx,
      getSessionAccountIdSync: () => account,
      isLimitedVault: () => false,
    },
  });
  const selected: string[] = [];
  const pick = { select: (item: typeof person) => selected.push(item.id), close: () => {} };
  const render = (mode = "customer", due = true, balanceCurrency?: string) =>
    hooks.render(() =>
      BillPicker({
        ...pick,
        vault,
        inventory: { canManage: false },
        mode,
        customers,
        due,
        balanceCurrency,
        products: [product],
      }),
    );
  const get = (type: string) => nodes(hooks.tree).find((n) => n.type === type)!.props;
  const option = (index: number) =>
    get("FlatList").renderItem({ item: get("FlatList").data[index] }).props;
  const amounts = (i: number) =>
    nodes(option(i).children)
      .map((n) => n.props?.children)
      .filter((v) => typeof v === "string" && v.startsWith("home.tab."));
  render();
  assert.equal(get("ProtectedModal").sheet, "dismissible");
  assert.deepEqual(amounts(0), []);
  for (const [i, reference] of [
    person.phone,
    duplicate.phone,
    "#" + sharedPerson.id.slice(-8).toUpperCase(),
  ].entries()) {
    assert.ok(
      nodes(option(i).children).some((n) => n.props.children?.includes?.(ltrIsolate(reference))),
    );
  }
  render("customer", true, "USD");
  assert.deepEqual(amounts(0), ["home.tab.pay · 12.05 USD"]);
  assert.deepEqual(amounts(1), ["home.tab.collect · 123.45 USD"]);
  assert.deepEqual(amounts(2), [], "No balance on a disabled shared option");
  render("customer", true, "AFN");
  assert.deepEqual(amounts(0), ["home.tab.collect · 450 AFN"]);
  assert.deepEqual(amounts(1), [], "No fallback from a different currency");
  render("customer", true, "EUR");
  assert.deepEqual(amounts(0), [], "Unsynced rows remain unknown");
  assert.ok(option(2).disabled);
  option(2).onPress();
  assert.equal(selected.length, 0);
  render("customer", false);
  assert.ok(!option(2).disabled);
  get("Field").onChangeText("۰۷۰۰۹۸۷۶۵۴");
  render();
  assert.deepEqual(get("FlatList").data, [customers[1]]);
  option(0).onPress();
  assert.equal(get("Field").accessory, undefined);
  render("product");
  get("Field").accessory.props.onScan("T1");
  render("product");
  option(0).onPress();
  assert.deepEqual(selected, [duplicate.id, product.id]);
  hooks.unmount();
}

function screenTest(
  params: Record<string, string> = {},
  bottomClearance?: number,
  preferences = new Map<string, string>(),
  options: { book?: object; parts?: ReturnType<typeof actions> } = {},
) {
  const hooks = uiHooks(),
    routes: any[] = [];
  const parts = options.parts ?? actions(preferences);
  const said: { text: string; undo?: unknown; again?: (() => void) | null }[] = [];
  const outputs: [string, BillPaperSize][] = [];
  const editorChanges: boolean[] = [];
  const onEditorChange = (open: boolean) => editorChanges.push(open);
  const book = {
    vaultId: vault,
    rows: [row],
    ready: true,
    canAccessTransactions: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    billNotes: [],
    fresh: true,
    reload: async () => {},
    stillCounts: async (_id: string) => false,
    unavailable: false,
    loadingError: false,
    refreshing: false,
    refresh: () => {},
    remove: async (_row: BillRow): Promise<unknown> => row.id,
    discard: async (_row: BillRow): Promise<unknown> => row.id,
    canUseInventory: true,
    ...options.book,
  };
  const mocks = {
    ...shared,
    react: hooks.react,
    "../components/TransactionDates": { TransactionDates: "TransactionDates" },
    "../components/BillAttachments": {
      BillAttachmentList: "BillAttachmentList",
      useBillFiles: () => ({ count: 0 }),
    },
    "../components/RecordActions": recordBar(locale),
    "../components/RecordQuestion": { RecordQuestion: "RecordQuestion" },
    "../lib/bill-again": parts.again,
    "../lib/deletions": { sayDeleted: (message: (typeof said)[0]) => said.push(message) },
    "../lib/edit-text": editWords(locale),
    "../components/BillListHeader": { BillListHeader: "BillListHeader" },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/tally-date-filter": require("../tally-date-filter"),
    "../components/NewBillButton": { NewBillButton: "NewBillButton", NEW_BILL_CLEARANCE: 64 },
    "../components/Toast": { ToastHost: "ToastHost" },
    ...components("../components/", {
      ...commonComponents,
      BillEditor: "BillEditor",
      EmptyState: "EmptyState",
      OptionSheet: "OptionSheet",
    }),
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      router: { push: (path: any) => routes.push(path) },
      useLocalSearchParams: () => params,
      useIsFocused: () => focused,
      useRouter: () => ({
        canGoBack: () => true,
        back: () => routes.push("back"),
        replace: (path: any) => routes.push(path),
        push: (path: any) => routes.push(path),
      }),
    },
    "../lib/db": {
      setAppMeta: async (key: string, value: string) => preferences.set(key, value),
    },
    "../lib/db-tx": { ...dbTx, getAppMetaSync: (key: string) => preferences.get(key) ?? null },
    "../lib/transactions": {
      useTransactions: () => {
        assert.equal(bottomClearance, undefined, "An embedded section must reuse the parent book");
        return book;
      },
    },
    "../lib/inventory-model": require("../inventory-model"),
    "../lib/bill-receipt": {
      outputBill: async (
        action: string,
        _vault: string,
        _row: BillRow,
        _current: unknown,
        size: BillPaperSize,
      ) => {
        outputs.push([action, size]);
      },
    },
  };
  const screen = compileUI("../../app/bill-book", mocks, {
    Date: { now: () => new Date(2024, 1, 29, 12).getTime() },
  });
  function expand(node: any): any {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return jsx(node.type, { ...node.props, children: expand(node.props.children) });
  }
  // The very first picture, before any effect or answer.
  let first: any;
  const render = () =>
    hooks.render(() => {
      const tree = expand(
        bottomClearance === undefined
          ? screen.default()
          : screen.BillBookSection({ book, bottomClearance, onEditorChange }),
      );
      first ??= tree;
      return tree;
    });
  const get = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === label || n.props.label === label)?.props;
  const bar = () => barIn(hooks.tree, "bill-bar");
  const asked = () => {
    const question = get("RecordQuestion")?.question;
    return question ? plain(editWords(locale).questionText(question).description) : null;
  };
  render();
  return {
    book,
    render,
    get,
    routes,
    hooks,
    editorChanges,
    outputs,
    bar,
    asked,
    said,
    parts,
    first,
    lines: () => linesIn(hooks.tree),
  };
}

const saleNumber = (item: BillRow, number: string, id = randomUUID()): BillRow => ({
  ...item,
  id,
  mutation_id: randomUUID(),
  status: "saved",
  bill: { ...item.bill, number },
});
const noteOf = (
  old: BillRow,
  id: string,
  more: Partial<BillReplacementNote> = {},
): BillReplacementNote => ({
  originalId: old.id,
  replacementId: id,
  originalNumber: billNumber(old.id, old.bill),
  replacementNumber: "25",
  createdAt: 1,
  replacementStatus: "saved",
  removal: { ok: true, value: old },
  ...more,
});
const typedDraft = (item: BillRow, note: string): BillAgain => ({
  draft: { ...startBill("AFN", item), number: "25", note },
  photos: false,
});

/** Deleted by a member who needs a yes from the server first. */
const leavingBill = (item: BillRow): BillRow => ({
  ...item,
  deleted: true,
  status: "pending",
  mutation_id: randomUUID(),
  server: item,
  posting: {
    type: "entry_deleted",
    entry: randomUUID(),
    relationship: randomUUID(),
    hlc: { pms: 1, l: 0, did: randomUUID() },
    recorded: 1,
    deferred: true,
  },
});

/** Every state of a bill, as it stands there on the very first frame. */
async function barStatesTest() {
  const c = billBookCopy[locale];
  const say = editWords(locale).editText;
  const [edit, remove, again] = [say("edit"), say("delete"), say("recordAgain")];
  const bill = saleNumber(row, "24");
  const other = saleNumber({ ...row, bill: { ...row.bill, customer_id: duplicate.id } }, "25");
  const goods = saleNumber(stockRow, "26");
  const waiting = {
    ok: false as const,
    reason: "replacement_not_saved" as const,
  };
  const owner = say("ownerWord");
  type State = {
    rows?: BillRow[];
    book?: object;
    gold?: boolean;
    typed?: boolean;
    words: (string | null)[];
    why?: string;
    print?: boolean;
  };
  const open25 = plain(editWords(locale).editText("openBill", { number: "25" }));
  const states: Record<string, State> = {
    ordinary: { words: [edit, remove] },
    "waiting to be sent": { rows: [{ ...bill, status: "pending" }], words: [edit, remove] },
    "products with Gold": { rows: [goods], gold: true, words: [edit, remove] },
    "products without Gold": { rows: [goods], words: [edit, remove] },
    "no right to move products": {
      rows: [goods],
      gold: true,
      book: { canUseInventory: false },
      words: [edit, null],
      why: inventoryCopy[locale].readOnly,
    },
    "products written separately": {
      rows: [{ ...bill, stock: stockRow.stock }],
      gold: true,
      words: [null, remove],
      why: c.unmatchedStock,
    },
    "only looking": {
      book: { canEdit: false, canDelete: false, canCreate: false },
      words: [null, null],
      why: say("whyView", { owner }),
    },
    "may only correct": { book: { canDelete: false }, words: [edit, null] },
    "may only delete": { book: { canEdit: false }, words: [null, remove] },
    "never accepted": {
      rows: [{ ...bill, revision: 0, status: "blocked" }],
      words: [again, remove],
      why: transactionCopy[locale].blockedHint,
      print: false,
    },
    "a change that was not accepted": {
      rows: [{ ...bill, status: "conflict", server: bill }],
      words: [null, c.discard],
      why: transactionCopy[locale].conflictHint,
      print: false,
    },
    "recorded again, both count": {
      rows: [bill, other],
      book: { billNotes: [noteOf(bill, other.id)] },
      words: [open25, remove],
      why: say("againLeft"),
    },
    "recorded again, not sent yet": {
      rows: [bill, { ...other, status: "pending", revision: 0 }],
      book: {
        billNotes: [noteOf(bill, other.id, { replacementStatus: "pending", removal: waiting })],
      },
      words: [open25, remove],
      why: c.newWaiting,
    },
    "somebody else was faster": {
      rows: [bill, other],
      book: {
        billNotes: [
          noteOf(bill, randomUUID(), {
            replacementNumber: "27",
            replacementStatus: "conflict",
            refusal: "replacement_conflict",
            competingReplacementId: other.id,
            removal: { ok: false, reason: "replacement_conflict", replacementId: other.id },
          }),
        ],
      },
      words: [open25, remove],
      why: c.newTaken.replace("{number}", "24"),
    },
    "the bill of the other phone is gone": {
      book: {
        billNotes: [
          noteOf(bill, randomUUID(), {
            replacementStatus: "conflict",
            refusal: "replacement_conflict",
            competingReplacementId: randomUUID(),
            removal: { ok: false, reason: "replacement_conflict" },
          }),
        ],
      },
      words: [edit, remove],
      why: c.newTakenGone.replace("{number}", "24"),
    },
    // Its customer is over the limit, for example. That comes first, and the old
    // bill can't go while nothing stands in its place.
    "the new bill was not accepted": {
      rows: [bill, { ...other, status: "blocked", revision: 0 }],
      book: {
        billNotes: [noteOf(bill, other.id, { replacementStatus: "blocked", removal: waiting })],
      },
      words: [open25, null],
      why: c.newFirst.replace("{number}", "25"),
    },
    "its deletion waits for the server": {
      rows: [leavingBill(bill)],
      words: [null, null],
      why: c.deleteWaits,
      print: false,
    },
    "ordinary deletion waits for sync": {
      rows: [{ ...bill, deleted: true, status: "pending" }],
      words: [null, null],
      why: c.deletePending,
      print: false,
    },
    "the new bill was not taken": {
      typed: true,
      book: {
        billNotes: [
          noteOf(bill, randomUUID(), {
            replacementStatus: "conflict",
            refusal: "changed",
            removal: { ok: false, reason: "changed" },
          }),
        ],
      },
      words: [say("goOn"), remove],
      why: c.newRefused.replace("{number}", "25"),
    },
    "a form was begun": { typed: true, words: [say("goOn"), remove], why: say("againOpen") },
    "the new bill was deleted": {
      book: {
        billNotes: [
          noteOf(bill, randomUUID(), {
            replacementStatus: "missing",
            removal: { ok: false, reason: "replacement_missing" },
          }),
        ],
      },
      words: [edit, remove],
    },
  };
  for (const [name, state] of Object.entries(states)) {
    gold = !!state.gold;
    const rows = state.rows ?? [bill];
    const parts = actions();
    if (state.typed) parts.again.keepBillDraft(vault, bill.id, typedDraft(bill, "typed"));
    const page = screenTest({ id: rows[0].id }, undefined, new Map(), {
      parts,
      book: { rows, ...state.book },
    });
    const label = `${locale}: ${name}`;
    for (const [moment, tree] of [
      ["first frame", page.first],
      ["after everything was read", page.hooks.tree],
    ] as const) {
      assert.deepEqual(barIn(tree, "bill-bar").words, state.words, `${label}, ${moment}`);
      const footer = nodes(tree).find((node) => node.props.testID === "bill-footer");
      assert.ok(footer, "The buttons stand outside the part that scrolls");
      const scroll = nodes(tree).find((node) => node.type === "ScrollView");
      assert.equal(barIn(scroll).there, false);
      // One line at most says why something is missing or waiting.
      assert.deepEqual(linesIn(footer), state.why ? [plain(state.why)] : [], `${label}, ${moment}`);
      const outputs = nodes(footer).filter((node) => [c.print, c.share].includes(node.props.label));
      assert.equal(outputs.length, state.print === false ? 0 : 2, label);
      for (const { props } of outputs) assert.equal(props.variant, "secondary");
      assert.ok(!nodes(tree).some((node) => node.type === "LoadingSkeleton"), label);
      assert.equal(
        plain(nodes(tree).find((node) => node.type === "ScreenHeader")!.props.title),
        plain(c.numbered.replace("{number}", billNumber(rows[0].id, rows[0].bill))),
      );
    }
    for (const button of [page.bar().start, page.bar().end])
      assert.ok(!button || !button.disabled, "What is shown can be pressed");
    page.hooks.unmount();
  }
  gold = false;

  // The new bill, and the list, lead to the old one while both count.
  const book = { rows: [bill, other], billNotes: [noteOf(bill, other.id)] };
  const line = plain(c.oldCounts.replace("{number}", "24"));
  const fresh = screenTest({ id: other.id }, undefined, new Map(), { book });
  assert.ok(linesIn(fresh.first).includes(line));
  assert.deepEqual(fresh.bar().words, [edit, remove]);
  const press = (tree: any, text: string) =>
    nodes(tree)
      .filter((node) => node.type === "Pressable" && linesIn(node).includes(text))
      .at(-1)!
      .props.onPress();
  press(fresh.hooks.tree, line);
  assert.deepEqual(fresh.routes, [
    { pathname: "/bill-book", params: { id: bill.id, from: other.id } },
  ]);
  fresh.hooks.unmount();
  const list = screenTest({}, undefined, new Map(), { book });
  const header = () => list.get("FlatList")!.ListHeaderComponent;
  const drawn = (node: any): any =>
    Array.isArray(node)
      ? node.map(drawn)
      : typeof node?.type === "function"
        ? drawn(node.type(node.props))
        : node?.props
          ? jsx(node.type, { ...node.props, children: drawn(node.props.children) })
          : node;
  press(drawn(header()), line);
  assert.deepEqual(list.routes, [{ pathname: "/bill-book", params: { id: bill.id } }]);
  list.hooks.unmount();

  // A new bill that was not taken is told about in the list, and what was typed
  // is still there when the old bill is gone too.
  const lost = noteOf(bill, randomUUID(), {
    replacementStatus: "conflict",
    refusal: "changed",
    removal: { ok: false, reason: "changed" },
  });
  const parts = actions();
  parts.again.keepBillDraft(vault, bill.id, typedDraft(bill, "typed"));
  const after = screenTest({}, undefined, new Map(), {
    parts,
    book: { rows: [], billNotes: [lost] },
  });
  const refusedLine = plain(c.newRefused.replace("{number}", "25"));
  press(drawn(after.get("FlatList")!.ListHeaderComponent), refusedLine);
  after.render();
  assert.equal(after.get("BillEditor")!.again.draft.note, "typed");
  after.get("BillEditor")!.close();
  after.render();
  await settleUI();
  assert.deepEqual(parts.store.calls, [], "Closing the form keeps the only way back");
  press(drawn(after.get("FlatList")!.ListHeaderComponent), refusedLine);
  after.render();
  assert.equal(after.get("BillEditor")!.again.draft.note, "typed");
  parts.again.dropBillDraft(vault, bill.id);
  after.get("BillEditor")!.close();
  await settleUI();
  assert.deepEqual(parts.store.calls, [["dismiss", bill.id, lost.replacementId]]);
  after.hooks.unmount();

  // Another phone has finished it already: the old bill is gone, also from its page.
  const beaten = noteOf(bill, randomUUID(), {
    replacementStatus: "conflict",
    refusal: "replacement_conflict",
    competingReplacementId: other.id,
    removal: { ok: false, reason: "replacement_conflict", replacementId: other.id },
  });
  const beatenLine = plain(c.newTaken.replace("{number}", "24"));
  const route = { pathname: "/bill-book", params: { id: other.id } };
  const told = screenTest({}, undefined, new Map(), {
    book: { rows: [other], billNotes: [beaten] },
  });
  press(drawn(told.get("FlatList")!.ListHeaderComponent), beatenLine);
  assert.deepEqual(told.routes, [route], "The list leads to the bill that counts");
  told.hooks.unmount();
  for (const [note, text, word] of [
    [beaten, beatenLine, open25],
    [lost, refusedLine, plain(say("goOn"))],
  ] as const) {
    const gone = actions();
    gone.again.keepBillDraft(vault, bill.id, typedDraft(bill, "typed"));
    const page = screenTest({ id: bill.id }, undefined, new Map(), {
      parts: gone,
      book: { rows: [other], billNotes: [note] },
    });
    const empty = nodes(page.first).find((node) => node.type === "EmptyState")!.props;
    assert.equal(plain(empty.title), text, "It says why, not only that the bill is gone");
    assert.equal(plain(empty.action.props.label), word);
    empty.action.props.onPress();
    page.render();
    if (note === beaten) assert.deepEqual(page.routes, [route]);
    else {
      assert.equal(page.get("BillEditor")!.again.draft.note, "typed");
      page.get("BillEditor")!.close(other.id);
      assert.deepEqual(page.routes, [route], "Saved: its page takes the place of this one");
    }
    page.hooks.unmount();
  }
  const none = screenTest({ id: bill.id }, undefined, new Map(), { book: { rows: [other] } });
  assert.equal(none.get("EmptyState")!.title, c.missing);
  none.hooks.unmount();
}

/** Deleting, from the question to the filled-in form of the message. */
async function deletingTest() {
  const words = editWords(locale);
  const bill = saleNumber(stockRow.bill.customer_id ? stockRow : row, "24");
  const preferences = new Map<string, string>();
  const parts = actions(preferences);
  const page = screenTest({ id: bill.id }, undefined, preferences, {
    parts,
    book: { rows: [bill] },
  });
  const settled = async () => {
    await settleUI();
    page.render();
  };
  // Printed first: the customer has a copy that does not change.
  await page.get(billBookCopy[locale].print)!.onPress();
  page.render();
  const press = () => {
    page.bar().end!.onPress();
    page.render();
  };
  press();
  const question = page.get("RecordQuestion")!.question;
  const text = words.questionText(question);
  assert.equal(
    plain(text.title),
    plain(words.editText("askDeleteBill", { number: "24" })),
    "The question names the bill",
  );
  assert.ok(plain(text.description).startsWith(plain(row.bill.customer)));
  for (const key of ["billSale", "billSent", "cantUndo"] as const)
    assert.ok(page.asked()!.includes(plain(words.editText(key))), key);
  assert.ok(!page.asked()!.includes(plain(words.editText("stockBack"))));

  const removed: BillRow[] = [];
  let answer = deferred<unknown>();
  page.book.remove = (item) => {
    removed.push(item);
    return answer.promise;
  };
  // It fails: the bill stands there as before, and says so.
  page.get("RecordQuestion")!.onConfirm(question);
  page.render();
  assert.ok(page.bar().end!.busy && page.bar().start!.disabled, "Nothing else goes meanwhile");
  answer.reject(new Error("offline store"));
  await settled();
  assert.deepEqual(page.bar().words, [words.editText("edit"), words.editText("delete")]);
  assert.ok(page.lines().includes(plain(transactionCopy[locale].saveFailed)));
  assert.deepEqual([page.said, page.routes], [[], []]);

  // It works: the page never says "missing" before it is left.
  answer = deferred();
  press();
  page.get("RecordQuestion")!.onConfirm(page.get("RecordQuestion")!.question);
  page.render();
  page.book.rows = [];
  page.render();
  assert.equal(page.get("EmptyState"), undefined, "The bill stays until the page is gone");
  assert.ok(page.lines().some((line) => line.includes("<Honey>")));
  answer.resolve(bill.id);
  await settled();
  assert.deepEqual(removed, [bill, bill]);
  assert.equal(page.routes.join(), "back");
  assert.equal(page.said.length, 1);
  assert.equal(plain(page.said[0].text), plain(words.editText("billDeleted", { number: "24" })));
  assert.equal(page.said[0].undo, undefined, "A bill has no Undo, it says so before");
  page.hooks.unmount();

  // A member whose deletion needs a yes: nothing says "deleted" before it is there.
  const asks = actions();
  const slow = screenTest({ id: bill.id }, undefined, new Map(), {
    parts: asks,
    book: { rows: [bill] },
  });
  let counts = true;
  slow.book.stillCounts = async () => counts;
  slow.book.remove = async () => void (slow.book.rows = [leavingBill(bill)]);
  const confirm = async () => {
    slow.bar().end!.onPress();
    slow.render();
    slow.get("RecordQuestion")!.onConfirm(slow.get("RecordQuestion")!.question);
    await settleUI();
    slow.render();
  };
  await confirm();
  assert.equal(asks.store.syncs, 1, "It is sent at once");
  assert.deepEqual([slow.said, slow.routes], [[], []]);
  assert.deepEqual(slow.bar().words, [null, null]);
  assert.ok(slow.lines().includes(plain(billBookCopy[locale].deleteWaits)));
  assert.ok(!slow.lines().includes(plain(billBookCopy[locale].deferred)));
  slow.book.rows = [bill];
  slow.render();
  asks.store.sync = async () => void (counts = false);
  await confirm();
  assert.equal(slow.routes.join(), "back");
  assert.equal(slow.said.length, 1);
  slow.hooks.unmount();

  // Record again: the same bill in a new form, with the next number. It works
  // after the page is gone, and only in the same kaata and account.
  const [stay, routes] = [account, page.routes.splice(0)];
  assert.equal(routes.length, 1);
  account = "somebody else";
  page.said[0].again!();
  assert.equal(page.routes.length, 0);
  account = stay;
  page.said[0].again!();
  const [{ params }] = page.routes;
  assert.equal(params.new, "1");
  const form = screenTest(params, undefined, preferences, { parts, book: { rows: [] } });
  const { draft } = form.get("BillEditor")!.again as BillAgain;
  const was = startBill("AFN", bill);
  assert.deepEqual(
    [draft.customerId, draft.date, draft.discount, draft.paid, draft.payment, draft.note],
    [was.customerId, was.date, was.discount, was.paid, "cash", was.note],
  );
  assert.deepEqual(draft.items, was.items);
  assert.equal(draft.number, "25", "A number is never used twice");
  form.hooks.unmount();
}

/** Two bills: the new one is saved, and the old one has its own question. */
async function twoBillsTest() {
  const words = editWords(locale);
  const c = billBookCopy[locale];
  const bill = saleNumber(row, "24");
  const other = saleNumber({ ...row, bill: { ...row.bill, customer_id: duplicate.id } }, "25");
  const parts = actions();
  const page = screenTest({ id: bill.id }, undefined, new Map(), { parts, book: { rows: [bill] } });
  const removed: BillRow[] = [];
  page.book.remove = async (item) => removed.push(item);
  page.bar().start!.onPress();
  page.render();
  // Offline: the new bill is on this phone only.
  const waiting = noteOf(bill, other.id, {
    replacementStatus: "pending",
    removal: { ok: false, reason: "replacement_not_saved" },
  });
  const book = page.book as unknown as { rows: BillRow[]; billNotes: BillReplacementNote[] };
  book.rows = [bill, { ...other, status: "pending", revision: 0 }];
  book.billNotes = [waiting];
  page.get("BillEditor")!.close(other.id, { date: "", currency: "", replaced: true });
  page.render();
  assert.equal(page.get("BillEditor"), undefined);
  assert.equal(page.asked(), null, "The old bill never goes before the new one is safe");
  assert.ok(page.lines().includes(plain(c.newWaiting)));
  assert.ok(!page.lines().includes(plain(words.editText("againLeft"))));
  const press = async () => {
    page.bar().end!.onPress();
    page.render();
    await settleUI();
    page.render();
  };
  await press();
  assert.equal(parts.store.syncs, 1, "It tries to send the new one first");
  assert.equal(page.asked(), null);
  assert.equal(page.lines().filter((line) => line === plain(c.newWaiting)).length, 1);
  // With internet the same press leads to the question.
  parts.store.sync = async () => {
    book.rows = [bill, other];
    book.billNotes = [noteOf(bill, other.id)];
  };
  await press();
  assert.ok(page.asked()!.includes(plain(words.editText("againLeft"))));
  assert.ok(page.asked()!.includes(plain(words.editText("cantUndo"))));
  page.get("RecordQuestion")!.onKeep();
  page.render();
  assert.equal(page.asked(), null);
  assert.deepEqual([removed, parts.store.calls], [[], []], "Nothing goes without a yes");
  assert.ok(page.lines().includes(plain(words.editText("againLeft"))), "The reminder stays");

  // Refused in the last moment: both stay, and it says why.
  parts.store.removed = { ok: false, reason: "balance_locked" };
  await press();
  page.get("RecordQuestion")!.onConfirm(page.get("RecordQuestion")!.question);
  await settleUI();
  page.render();
  assert.ok(page.lines().includes(plain(c.balanceLocked)));
  assert.deepEqual([page.said, page.routes, removed], [[], [], []]);

  parts.store.calls.length = 0;
  parts.store.removed = { ok: true, value: "pending" };
  await press();
  const stands = page.bar().words;
  page.book.reload = async () => {
    book.rows = [other];
    book.billNotes = [];
    page.render();
    assert.deepEqual(page.bar().words, stands, "Nothing changes on the page that is left");
    assert.ok(page.bar().end!.busy);
  };
  parts.store.syncs = 0;
  parts.store.sync = async () => {};
  page.get("RecordQuestion")!.onConfirm(page.get("RecordQuestion")!.question);
  await settleUI();
  await settleUI();
  assert.equal(parts.store.syncs, 1, "The server's answer is waited for: two bills would count");
  assert.deepEqual(book.rows, [other]);
  page.render();
  assert.deepEqual(parts.store.calls, [["remove", bill.id, other.id]]);
  assert.deepEqual(removed, [], "It goes the way that checks the new bill once more");
  assert.deepEqual(page.routes, [{ pathname: "/bill-book", params: { id: other.id } }]);
  assert.equal(page.said.length, 1);
  assert.ok(!page.said[0].again, "It is recorded already");
  page.hooks.unmount();

  // Online the question is there right after saving.
  const quick = screenTest({ id: bill.id }, undefined, new Map(), { book: { rows: [bill] } });
  quick.bar().start!.onPress();
  quick.render();
  Object.assign(quick.book, { rows: [bill, other], billNotes: [noteOf(bill, other.id)] });
  quick.get("BillEditor")!.close(other.id, { date: "", currency: "", replaced: true });
  quick.render();
  assert.ok(quick.asked()!.includes(plain(words.editText("againLeft"))));
  quick.hooks.unmount();

  // The new bill was not accepted. Recording it once more keeps the two together.
  const blocked: BillRow = { ...other, status: "blocked", revision: 0 };
  const tied = noteOf(bill, other.id, { replacementStatus: "blocked", removal: waiting.removal });
  const stuck = screenTest({ id: other.id }, undefined, new Map(), {
    book: { rows: [bill, blocked], billNotes: [tied] },
  });
  assert.deepEqual(stuck.bar().words, [words.editText("recordAgain"), words.editText("delete")]);
  stuck.bar().start!.onPress();
  stuck.render();
  const again = stuck.get("BillEditor")!;
  assert.equal(again.original.id, bill.id, "It is still the new bill of the old one");
  assert.equal(again.again.draft.customerId, duplicate.id);
  again.close("third", { date: "", currency: "", replaced: true });
  assert.deepEqual(stuck.routes, [{ pathname: "/bill-book", params: { id: "third" } }]);
  stuck.hooks.unmount();

  // A refused sale without a replacement note is discarded before navigating.
  // Even when discarding fails the next action opens the saved sale, never another copy.
  for (const fail of [false, true]) {
    const page = screenTest({ id: blocked.id }, undefined, new Map(), {
      book: { rows: [blocked, bill] },
    });
    const pending = deferred<string>();
    page.book.discard = (item) => {
      assert.equal(item.id, blocked.id);
      return pending.promise;
    };
    page.bar().start!.onPress();
    page.render();
    page.get("BillEditor")!.close(bill.id);
    page.render();
    assert.equal(page.routes.length, 0);
    if (fail) pending.reject(new Error("discard failed"));
    else pending.resolve(blocked.id);
    await settleUI();
    page.render();
    if (fail) {
      assert.equal(page.routes.length, 0);
      assert.equal(page.bar().words[0], plain(words.editText("openBill", { number: "24" })));
      assert.ok(page.lines().includes(plain(billBookCopy[locale].newSaved.replace("{number}", "24"))));
    } else assert.deepEqual(page.routes, [{ pathname: "/bill-book", params: { id: bill.id } }]);
    page.hooks.unmount();
  }

  // A bill that never counted can be deleted as well. It is recorded again from the
  // message, or from the old bill it belongs to.
  for (const notes of [[], [tied]]) {
    const never = screenTest({ id: other.id }, undefined, new Map(), {
      book: { rows: [bill, blocked], billNotes: notes },
    });
    const dropped: BillRow[] = [];
    never.book.discard = async (item) => dropped.push(item);
    never.bar().end!.onPress();
    never.render();
    assert.ok(!never.asked()!.includes(plain(words.editText("billSale"))));
    never.get("RecordQuestion")!.onConfirm(never.get("RecordQuestion")!.question);
    await settleUI();
    assert.deepEqual(dropped, [blocked]);
    assert.equal(never.routes.join(), "back");
    const [message] = never.said;
    assert.equal(plain(message.text), plain(words.editText("billDeleted", { number: "25" })));
    assert.equal(!!message.again, !notes.length);
    never.hooks.unmount();
  }

  // A new bill the server did not take is told about until the page was seen.
  const refusal = noteOf(bill, other.id, {
    replacementStatus: "conflict",
    refusal: "changed",
    removal: { ok: false, reason: "changed" },
  });
  const told = screenTest({ id: bill.id }, undefined, new Map(), {
    book: { rows: [bill], billNotes: [refusal] },
  });
  assert.deepEqual(told.parts.store.calls, []);
  told.hooks.unmount();
  await settleUI();
  assert.deepEqual(told.parts.store.calls, [["dismiss", bill.id, other.id]]);
}

/** The form: there on the first frame, and unlocked for another customer. */
async function recordAgainTest() {
  const c = billBookCopy[locale];
  const words = editWords(locale);
  const bill = saleNumber(row, "24");
  const parts = actions();
  const open = (more: {
    original?: BillRow;
    again?: BillAgain;
    initialProduct?: Product;
    products?: () => Product[];
    seen?: string[];
    notes?: BillReplacementNote[];
    rows?: BillRow[];
    canDelete?: boolean;
    readPeople?: () => Promise<typeof people>;
    currencies?: () => string[];
  }) => {
    const hooks = uiHooks();
    const media = { busy: false, drafts: [], savedCount: 0 };
    const { BillEditor } = compileUI(
      "../../components/BillEditor",
      editorMocks({
        react: hooks.react,
        media,
        parts,
        currencies: more.currencies ?? (() => ["AFN", "USD"]),
        products: more.products ?? (() => [product]),
        seen: more.seen,
        readPeople: more.readPeople,
      }),
    );
    const saved: any[] = [];
    const closes: unknown[][] = [];
    const book = {
      rows: more.rows ?? [bill],
      canAccessTransactions: true,
      ready: true,
      vaultId: vault,
      canCreate: true,
      canEdit: true,
      canDelete: more.canDelete ?? true,
      billNotes: more.notes ?? [],
      reload: async () => {},
      save: async (...args: any[]) => {
        saved.push(args);
        return bill.id;
      },
      discard: async (item: BillRow) => parts.store.calls.push(["discard", item.id]),
    };
    const frames: any[] = [];
    const render = () =>
      hooks.render(() => {
        const tree = BillEditor({
          book,
          vault,
          original: more.original,
          again: more.again,
          initialProduct: more.initialProduct,
          close: (...args: unknown[]) => closes.push(args),
        });
        frames.push(tree);
        return tree;
      });
    const find = (label: string, tree = hooks.tree) =>
      nodes(tree).find((n) => [n.type, n.props.label, n.props.accessibilityLabel].includes(label))
        ?.props;
    const settled = async () => {
      await settleUI();
      render();
      await settleUI();
      render();
    };
    render();
    const lines = () => linesIn(hooks.tree);
    return { hooks, book, saved, closes, frames, render, find, settled, lines };
  };

  // Known currencies: no skeleton, and nothing that was typed is reset.
  for (const original of [undefined, bill]) {
    const form = open({ original, seen: ["AFN", "USD", "XAU"] });
    const [first] = form.frames;
    assert.ok(!nodes(first).some((node) => node.type === "LoadingSkeleton"));
    assert.ok(nodes(first).some((node) => node.type === "Field"));
    form.find(c.note)!.onChangeText("typed at once");
    form.render();
    await form.settled();
    assert.equal(form.find(c.note)!.value, "typed at once");
    form.hooks.unmount();
  }
  const cold = open({});
  assert.ok(nodes(cold.frames[0]).some((node) => node.type === "LoadingSkeleton"));
  await cold.settled();
  assert.ok(!cold.find("LoadingSkeleton"));
  cold.hooks.unmount();
  // Switched off since the last visit, before anybody typed.
  const off = open({ seen: ["AFN", "USD"], currencies: () => ["USD"] });
  await off.settled();
  assert.equal(off.find(c.save)!.disabled, false);
  assert.ok(!off.find("CurrencySelector"), "Only one currency is left to choose");
  off.hooks.unmount();

  // The customer of a saved bill is there before the list of customers is read.
  const list = deferred<typeof people>();
  const slow = open({ original: bill, seen: ["AFN"], readPeople: () => list.promise });
  const height = () => nodes(slow.hooks.tree).filter((node) => node.type === "Text").length;
  const before = height();
  assert.ok(slow.lines().includes(plain(bill.bill.customer)));
  assert.ok(!slow.find("LoadingIndicator"));
  slow.find(c.note)!.onChangeText("Door 3");
  slow.render();
  const waiting = slow.find("entry.saveChanges")!.onPress();
  slow.render();
  assert.equal(slow.saved.length, 0, "Saving waits for the list of customers");
  assert.ok(slow.find("entry.saveChanges")!.loading);
  list.resolve(people);
  await waiting;
  slow.render();
  assert.equal(slow.saved.length, 1);
  assert.equal(slow.saved[0][0].note, "Door 3");
  assert.equal(height(), before, "Nothing moves when they arrive");
  slow.hooks.unmount();

  // Money is open, so the customer is locked and Record again unlocks the form.
  const form = open({ original: bill, seen: ["AFN", "USD"] });
  await form.settled();
  const unlock = () => barIn(form.hooks.tree, "bill-again").start!;
  const again = words.editText("recordAgain");
  assert.deepEqual(barIn(form.frames[0], "bill-again").words, [again, null]);
  assert.ok(form.lines().includes(plain(words.editText("billCustomer"))));
  parts.store.removal = { ok: false, reason: "pending" };
  unlock().onPress();
  form.render();
  assert.ok(unlock().busy);
  await form.settled();
  assert.ok(form.lines().includes(plain(c.pending)), "It says why before anybody types");
  assert.equal(form.find("ScreenHeader")!.title, c.edit);
  parts.store.removal = { ok: true };
  // Recorded again before, by a bill that is gone since: said before anybody types.
  parts.store.copy = { ok: false, reason: "replacement_conflict" };
  unlock().onPress();
  await form.settled();
  assert.ok(form.lines().includes(plain(c.againOnce)));
  assert.equal(form.find("ScreenHeader")!.title, c.edit);
  parts.store.copy = { ok: true, value: {} };
  unlock().onPress();
  await form.settled();
  assert.equal(form.find("ScreenHeader")!.title, words.editText("recordAgain"));
  assert.equal(barIn(form.hooks.tree, "bill-again").there, false);
  assert.equal(form.find(c.number)!.value, "25");
  assert.equal(form.find(c.number)!.editable, true);
  assert.ok(form.lines().includes(plain(c.againHow.replace("{number}", "24"))));
  assert.ok(form.lines().includes(plain(c.otherCustomer)), "The same one would change nothing");
  assert.ok(!form.find("BillAttachments"));
  form.find(c.note)!.onChangeText("for the right one");
  form.render();
  // A phone that runs empty here: the old bill opens the same form again.
  form.hooks.unmount();
  assert.equal(parts.again.readBillDraft(vault, bill.id)!.draft.note, "for the right one");
  const goOn = parts.again.readBillDraft(vault, bill.id)!;
  const next = open({ original: bill, again: goOn, seen: ["AFN", "USD"] });
  assert.equal(next.find(c.note, next.frames[0])!.value, "for the right one");
  assert.equal(next.find("ScreenHeader")!.title, words.editText("recordAgain"));
  await next.settled();
  next.find(c.chooseAccount)!.onPress();
  next.render();
  await next.settled();
  next.find("BillPicker")!.select(customers[1]);
  next.render();
  assert.ok(!next.lines().includes(plain(c.otherCustomer)));
  parts.store.calls.length = 0;
  // Refused: it says why, and everything typed stays.
  parts.store.copy = { ok: false, reason: "customer_missing" };
  await next.find(c.save)!.onPress();
  next.render();
  assert.ok(next.lines().includes(plain(c.customerUnavailable)));
  assert.equal(next.find(c.note)!.value, "for the right one");
  assert.deepEqual([next.closes, next.saved], [[], []]);
  const copy = { original: { id: bill.id, revision: 1, mutationId: bill.mutation_id } };
  parts.store.copy = { ok: true, value: copy };
  parts.store.saved = { ok: true, value: { replacementId: "new" } };
  parts.store.calls.length = 0;
  await next.find(c.save)!.onPress();
  const target = { kind: "customer", customerId: duplicate.id };
  assert.deepEqual(parts.store.calls[0], ["copy", bill.id, target]);
  const [step, from, input] = parts.store.calls[1] as [string, object, any];
  assert.deepEqual([step, from], ["save", copy]);
  assert.equal(parts.store.calls.length, 2, "The old bill is not touched");
  assert.deepEqual(next.saved, [], "And it is never saved over");
  assert.equal(input.bill.customer_id, duplicate.id);
  assert.equal(input.bill.number, "25");
  assert.equal(input.bill.entry_id, undefined);
  assert.equal(input.note, "for the right one");
  assert.deepEqual(
    [input.amount_minor, input.bill.paid_minor, input.date, input.currency],
    [bill.amount_minor, bill.bill.paid_minor, bill.date, bill.currency],
  );
  assert.deepEqual(input.bill.items, bill.bill.items);
  assert.deepEqual(next.closes, [["new", { date: bill.date, currency: "AFN", replaced: true }]]);
  next.hooks.unmount();
  assert.ok(parts.again.readBillDraft(vault, bill.id), "Typed work is kept until it is accepted");

  // The first new bill was not accepted. It makes room before the next one is saved.
  const refused: BillRow = {
    ...bill,
    id: randomUUID(),
    status: "blocked",
    revision: 0,
    bill: { ...bill.bill, number: "25", customer_id: duplicate.id },
  };
  const third = { ...goOn, draft: { ...goOn.draft, number: "26", customerId: duplicate.id } };
  const retry = open({
    original: bill,
    again: third,
    seen: ["AFN"],
    rows: [bill, refused],
    notes: [noteOf(bill, refused.id, { replacementStatus: "blocked" })],
  });
  await retry.settled();
  parts.store.calls.length = 0;
  await retry.find(c.save)!.onPress();
  assert.deepEqual(
    parts.store.calls.map(([call, id]) => [call, call === "save" ? null : id]),
    [
      ["discard", refused.id],
      ["copy", bill.id],
      ["save", null],
    ],
  );
  retry.hooks.unmount();

  // A correction arrives while typing. The choice is in the same form, in all
  // three languages, and saving is possible only after the current revision is seen.
  const corrected = { ...bill, mutation_id: randomUUID(), note: "corrected" };
  const live = open({ original: bill, again: third, seen: ["AFN"] });
  await live.settled();
  live.find(c.note)!.onChangeText("keep my changes");
  live.book.rows = [corrected];
  live.render();
  await live.find(c.save)!.onPress();
  live.render();
  assert.equal(live.find(c.save), undefined);
  assert.ok(live.find(c.fromCurrent)!.fullWidth);
  assert.equal(live.find(c.fromTyped)!.variant, "secondary");
  live.find(c.fromTyped)!.onPress();
  live.render();
  assert.equal(live.find(c.note)!.value, "keep my changes");
  parts.store.copy = {
    ok: true,
    value: { original: { ...copy.original, mutationId: corrected.mutation_id } },
  };
  await live.find(c.save)!.onPress();
  assert.equal(live.closes.length, 1);
  live.hooks.unmount();

  // Given up: nothing waits any more.
  const given = open({ original: bill, again: goOn, seen: ["AFN"] });
  given.find("ProtectedModal")!.onRequestClose();
  given.render();
  assert.ok(given.find("ConfirmDialog")!.visible, "What is filled in is not lost by a slip");
  given.find("ConfirmDialog")!.onConfirm();
  given.hooks.unmount();
  assert.equal(parts.again.readBillDraft(vault, bill.id), null);
  assert.deepEqual(given.closes, [[]]);

  // Without the right to delete, or recorded again already, there is no button.
  const locked = open({ original: bill, seen: ["AFN"], canDelete: false });
  assert.equal(barIn(locked.hooks.tree, "bill-again").there, false);
  locked.hooks.unmount();
  const once = open({
    original: bill,
    seen: ["AFN"],
    notes: [noteOf(bill, "x", { refusal: "replacement_conflict", replacementStatus: "conflict" })],
  });
  assert.equal(barIn(once.hooks.tree, "bill-again").there, false);
  assert.ok(once.lines().some((line) => line.includes(plain(c.againOnce))));
  once.hooks.unmount();

  // A stock refresh can arrive before the save finishes and the sheet closes.
  const previousGold = gold;
  gold = true;
  for (const mode of ["new", "edit", "again", "failed"]) {
    const original = mode === "new" || mode === "failed" ? undefined : saleNumber(stockRow, "24");
    const again = original && mode === "again" ? parts.again.billAgain(original, [original]) : undefined;
    let onHand = 7000;
    const form = open({
      original,
      again,
      rows: original ? [original] : [],
      initialProduct: original ? undefined : product,
      products: () => [{ ...product, on_hand_milli: onHand }],
    });
    await form.settled();
    if (again) {
      form.find(c.chooseAccount)!.onPress();
      await form.settled();
      form.find("BillPicker")!.select(customers[1]);
      form.render();
    }
    // Editing replaces a previous 1.5 kg sale. Recording again keeps it.
    form.find(c.quantity)!.onChangeText(mode === "edit" ? "3.5" : "2");
    form.render();
    const left = () => form.lines().find((line) => line.includes(inventoryCopy[locale].after));
    const before = left();
    assert.ok(before?.includes("5 kg"), mode + ": " + before);
    const gate = deferred<void>();
    form.book.save = async () => {
      await gate.promise;
      return "new";
    };
    parts.store.sync = () => gate.promise;
    if (original) parts.store.copy = {
      ok: true,
      value: { original: { ...copy.original, id: original.id, mutationId: original.mutation_id } },
    };
    const action = mode === "edit" ? "entry.saveChanges" : c.save;
    const saving = form.find(action)!.onPress();
    await settleUI();
    onHand = 5000;
    form.render();
    assert.ok(form.find(action)?.loading, mode + ": " + form.lines().join(" / "));
    assert.equal(left(), before, mode + " during save");
    assert.equal(form.closes.length, 0);
    if (mode === "failed") gate.reject({ code: "bill_pending" });
    else gate.resolve();
    await saving;
    form.render();
    assert.equal(form.closes.length, mode === "failed" ? 0 : 1, mode);
    if (mode === "failed") assert.ok(left()?.includes("3 kg"), "Live stock after a refusal");
    else assert.equal(left(), before, mode + " until unmount");
    form.hooks.unmount();
  }
  gold = previousGold;
}

const papers: Record<BillPaperSize, [number, number?]> = {
  "58mm": [58],
  "80mm": [80],
  A4: [210, 297],
  A5: [148, 210],
  A6: [105, 148],
};

async function paperSelectionTest() {
  const c = billBookCopy[locale];
  const preferences = new Map<string, string>();
  const open = () => screenTest({ id: row.id }, undefined, preferences);
  const detail = open();
  const control = () =>
    nodes(detail.hooks.tree).find((n) => n.props.accessibilityLabel === c.paperSize)!.props;
  const sheet = () => detail.get("OptionSheet")!;
  assert.equal(control().accessibilityValue.text, "A4");
  control().onPress();
  detail.render();
  assert.ok(sheet().visible);
  assert.equal(sheet().isRTL, locale !== "en");
  assert.deepEqual(
    sheet()
      .options.map((o: { key: string }) => o.key)
      .sort(),
    Object.keys(papers).sort(),
  );
  sheet().onSelect("58mm");
  await settleUI();
  detail.render();
  assert.equal(sheet().visible, false);
  assert.equal(
    sheet().selected,
    "58mm",
    "Loading the saved preference cannot override a new choice",
  );
  assert.ok(control().accessibilityValue.text.includes(c.receiptRoll));
  await detail.get(c.print)!.onPress();
  await detail.get(c.share)!.onPress();
  assert.deepEqual(detail.outputs, [
    ["print", "58mm"],
    ["share", "58mm"],
  ]);
  control().onPress();
  detail.render();
  const stale = sheet().onSelect;
  detail.book.canAccessTransactions = false;
  detail.render();
  stale("80mm");
  detail.hooks.unmount();

  // Read before the first frame, so the size never changes under somebody's eyes.
  const reopened = open();
  assert.equal(
    reopened.get("OptionSheet")!.selected,
    "58mm",
    "A revoked picker cannot overwrite the saved paper",
  );
  reopened.hooks.unmount();
}

function embeddedBillsTest() {
  const dock = 91;
  const { book, render, hooks, get, routes, editorChanges } = screenTest({}, dock);
  const list = () => get("FlatList")!;
  const header = (name: string) =>
    nodes(list().ListHeaderComponent).find((n) => n.type === name)!.props;
  const period = (range: string | { start: number; end: number }) => {
    header("TransactionDates").onChange(range);
    render();
    assert.deepEqual(header("TransactionDates").value, range);
  };
  const expectRows = (...expected: BillRow[]) => {
    const ids = (rows: BillRow[]) => rows.map((bill) => bill.id).sort();
    assert.deepEqual(ids(list().data), ids(expected));
    assert.equal(header("BillListHeader").bills, list().data, "Totals follow the filtered list");
  };
  for (const component of ["SafeAreaView", "ScreenHeader", "ToastHost"])
    assert.equal(get(component), undefined, "The wallet supplies shared page chrome");
  assert.equal(get("NewBillButton")!.bottomClearance, dock);
  assert.equal(list().scrollIndicatorInsets.bottom, dock + 64);
  assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, dock + 64 + 20);
  assert.equal(list().onRefresh, book.refresh);
  assert.deepEqual(editorChanges, []);

  const dated = (date: string): BillRow => ({ ...row, date, id: randomUUID() });
  const january = dated("2024-01-31");
  const february = dated("2024-02-01");
  const march = dated("2024-03-01");
  const conflict: BillRow = {
    ...dated(march.date),
    status: "conflict",
    amount_minor: 30,
    bill: { ...row.bill, customer: "Proposed", discount_minor: 0 },
  };
  conflict.server = { ...row, id: conflict.id, bill: { ...row.bill, customer: "Accepted" } };
  const held: BillRow = {
    ...dated(row.date),
    posting: {
      type: "entry_amended",
      entry: row.bill.entry_id!,
      relationship: row.bill.relationship_id!,
      hlc: { pms: 1, l: 0, did: randomUUID() },
      recorded: 1,
      deferred: true,
    },
  };
  held.server = { ...march, id: held.id };
  const blocked: BillRow = { ...dated(row.date), status: "blocked" };
  book.rows = [january, february, row, march, conflict, held, blocked];
  render();
  assert.equal(header("TransactionDates").value, "all");
  expectRows(...book.rows);
  // A correction belongs to the posted day until accepted. An unsent
  // draft without a previous sale remains reachable by its own date.
  period("today");
  expectRows(row, conflict, blocked);
  const review = list().renderItem({ item: conflict });
  const text = nodes(review).map((node) => node.props.children);
  assert.ok(text.includes("Accepted") && !text.includes("Proposed"));
  assert.ok(text.includes(String(transactionTime(row.date))));
  assert.ok(text.includes("0.27 AFN") && !text.includes("0.30 AFN"));
  assert.ok(text.includes(transactionCopy[locale].review), "The draft status remains visible");
  header("TextInput").onChangeText("Accepted");
  render();
  expectRows(conflict);
  header("TextInput").onChangeText("Proposed");
  render();
  expectRows();
  header("TextInput").onChangeText("");
  render();
  period("month");
  expectRows(february, row, conflict, blocked);
  period({ start: new Date(2024, 2, 1).getTime(), end: new Date(2024, 2, 2).getTime() });
  expectRows(march, held);
  header("TextInput").onChangeText("#" + billNumber(march.id));
  render();
  expectRows(march);
  period("today");
  expectRows();
  assert.equal(list().ListEmptyComponent.props.title, billBookCopy[locale].noMatches);
  header("TextInput").onChangeText("");
  render();
  expectRows(row, conflict, blocked);
  period("all");

  const create = get("NewBillButton")!.onPress;
  book.canCreate = false;
  render();
  create();
  render();
  assert.equal(get("BillEditor"), undefined);
  assert.equal(get("NewBillButton"), undefined);
  assert.equal(list().scrollIndicatorInsets.bottom, dock);
  assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, dock + 20);
  assert.equal(editorChanges.length, 0, "A stale create tap cannot lock the wallet");
  book.canCreate = true;
  render();
  get("NewBillButton")!.onPress();
  render();
  assert.equal(get("BillEditor")!.book, book);
  assert.equal(get("BillEditor")!.vault, vault);
  assert.equal(get("NewBillButton"), undefined);
  focused = false;
  render();
  get("BillEditor")!.close(row.id);
  render();
  assert.equal(routes.length, 0, "A late close cannot open a receipt behind another page");
  assert.equal(get("BillEditor"), undefined, "But the form is over, whatever is in front");
  focused = true;
  render();
  assert.deepEqual(editorChanges, [true, false], "And the pager is free again");
  assert.deepEqual(routes, [], "Coming back stays on the list, where the bill stands");
  get("NewBillButton")!.onPress();
  render();
  focused = false;
  render();
  focused = true;
  render();
  assert.deepEqual(editorChanges.splice(0), [true, false, true], "Locked across focus changes");
  get("BillEditor")!.close();
  render();
  assert.deepEqual(editorChanges.splice(0), [false]);
  assert.deepEqual(routes, [], "Cancel stays on the embedded list");
  get("NewBillButton")!.onPress();
  render();
  get("BillEditor")!.close(march.id);
  render();
  assert.deepEqual(routes, [{ pathname: "/bill-book", params: { id: march.id } }]);
  assert.deepEqual(editorChanges, [true, false]);
  get("NewBillButton")!.onPress();
  render();
  hooks.unmount();
  assert.deepEqual(editorChanges.slice(-2), [true, false], "Unmount releases the pager lock");

  const denied = screenTest({}, dock);
  denied.book.ready = false;
  denied.render();
  assert.equal(denied.get("LoadingSkeleton")?.variant, "books");
  assert.ok(!denied.get("FlatList"));
  denied.book.loadingError = true;
  denied.render();
  assert.equal(denied.get("EmptyState")!.title, transactionCopy[locale].failed);
  denied.book.ready = true;
  denied.book.canAccessTransactions = false;
  denied.render();
  assert.equal(denied.get("EmptyState")!.title, transactionCopy[locale].unavailable);
  assert.equal(denied.get("EmptyState")!.action.props.onPress, denied.book.refresh);
  assert.ok(!denied.get("FlatList") && !denied.get("NewBillButton"));
  denied.hooks.unmount();
}

function navigationTest() {
  const c = billBookCopy[locale];
  const create = screenTest();
  assert.equal(create.get("FlatList")!.scrollIndicatorInsets.bottom, 64);
  assert.equal(create.get("FlatList")!.contentContainerStyle.at(-1).paddingBottom, 20 + 64);
  assert.equal(create.get("ToastHost")!.bottom, 12 + 64);
  create.get("NewBillButton")!.onPress();
  create.render();
  assert.ok(create.get("BillEditor"));
  assert.equal(create.get("NewBillButton"), undefined);
  const list = screenTest();
  const newBill = list.get("NewBillButton")!.onPress;
  const open = list.get("FlatList")!.renderItem({ item: row }).props.onPress;
  focused = false;
  list.render();
  open();
  newBill();
  list.render();
  assert.equal(list.get("BillEditor"), undefined);
  assert.equal(list.routes.length, 0);
  focused = true;
  list.render();
  open();
  assert.deepEqual(list.routes, [{ pathname: "/bill-book", params: { id: row.id } }]);
  list.book.canCreate = false;
  list.render();
  assert.equal(list.get("NewBillButton"), undefined);
  assert.equal(list.get("FlatList")!.scrollIndicatorInsets.bottom, 0);
  list.book.canAccessTransactions = false;
  list.render();
  assert.equal(list.get("FlatList"), undefined);
  const fresh = screenTest({ new: "1", date: "2024-02-29", currency: "USD" });
  const editor = fresh.get("BillEditor")!;
  assert.equal(editor.initialDate, "2024-02-29");
  assert.equal(editor.initialCurrency, "USD");
  editor.close(row.id);
  assert.deepEqual(fresh.routes, [{ pathname: "/bill-book", params: { id: row.id } }]);
  const detail = screenTest({ id: row.id });
  const note = (text: string) => nodes(detail.hooks.tree).some((n) => n.props.children === text);
  const words = editWords(locale);
  const debt = plain(
    words.recordText({
      key: "billDebt",
      values: {
        amount: { money: { minor: row.amount_minor - row.bill.paid_minor, currency: "AFN" } },
        name: { text: row.bill.customer },
      },
    }),
  );
  assert.ok(note(c.posted));
  detail.get(c.account)!.onPress();
  assert.deepEqual(detail.routes, [
    { pathname: "/person/[id]", params: { id: person.id, currency: "AFN" } },
  ]);
  detail.book.rows = [legacy];
  detail.render();
  assert.ok(note(c.noDebt));
  assert.ok(!detail.get(c.account));
  detail.book.rows = [
    {
      ...row,
      posting: {
        type: "entry_created",
        entry: row.bill.entry_id!,
        relationship: row.bill.relationship_id!,
        hlc: { pms: 1, l: 0, did: randomUUID() },
        recorded: 1,
        deferred: true,
      },
    },
  ];
  detail.render();
  const posting = detail.book.rows[0].posting!;
  assert.ok(note(c.deferred) && !note(c.posted));
  assert.ok(!canShareBill(detail.book.rows[0]));
  assert.ok(detail.get(c.share)?.disabled && detail.get(c.print)?.disabled);
  const edit = words.editText("edit"),
    remove = words.editText("delete");
  assert.deepEqual(detail.bar().words, [edit, remove], "Deferred drafts can be corrected");
  detail.bar().end!.onPress();
  detail.render();
  assert.ok(detail.asked());
  assert.ok(!detail.asked()!.includes(debt), "An unposted balance cannot be reversed");
  detail.get("RecordQuestion")!.onKeep();
  for (const [refusal, label] of [
    ["credit_limit_exceeded", c.creditLimit],
    ["bill_requires_private_customer", c.sharedHint],
  ] as const) {
    detail.book.rows = [{ ...row, status: "blocked", posting: { ...posting, refusal } }];
    detail.render();
    assert.ok(note(label));
  }
  detail.book.rows = [{ ...row, stock: stockRow.stock }];
  detail.render();
  assert.deepEqual(detail.bar().words, [null, remove], "What can't be edited can still be deleted");
  assert.ok(note(c.unmatchedStock));
  detail.book.rows = [stockRow];
  detail.render();
  assert.deepEqual(detail.bar().words, [edit, remove]);
  const goldPrompt = () =>
    nodes(detail.hooks.tree).find((n) => n.props.description === c.deleteGold)!.props;
  detail.bar().end!.onPress();
  detail.render();
  assert.equal(detail.asked(), null, "Without Gold nothing goes back into the stock");
  assert.ok(goldPrompt().visible);
  goldPrompt().onCancel();
  gold = true;
  detail.render();
  detail.bar().end!.onPress();
  detail.render();
  assert.ok(!goldPrompt().visible);
  assert.ok(detail.asked()!.includes(words.editText("stockBack")));
  gold = false;
  detail.render();
  assert.equal(detail.asked(), null);
  detail.book.rows = [row];
  detail.render();
  assert.ok(!detail.get(c.share)?.disabled && !detail.get(c.print)?.disabled);
  assert.ok(detail.get(c.share) && detail.get(c.print));
  assert.deepEqual(detail.bar().words, [edit, remove]);
  detail.bar().end!.onPress();
  detail.render();
  assert.ok(detail.asked()!.includes(debt));
  detail.book.rows = [{ ...row, mutation_id: randomUUID() }];
  detail.render();
  assert.equal(detail.asked(), null, "A changed bill needs fresh consent");
  detail.book.canEdit = detail.book.canDelete = false;
  detail.render();
  assert.deepEqual(detail.bar().words, [null, null]);
  detail.book.rows = [{ ...row, status: "conflict", server: row }];
  detail.render();
  assert.equal(detail.get(c.share), undefined);
  assert.deepEqual(detail.bar().words, [null, c.discard]);
  detail.book.canAccessTransactions = false;
  detail.render();
  assert.equal(detail.get(c.print), undefined);
  assert.equal(detail.get("EmptyState")!.title, transactionCopy[locale].unavailable);
  list.hooks.unmount();
  fresh.hooks.unmount();
  detail.hooks.unmount();
}

async function inventoryNavigationTest() {
  const routes: any[] = [];
  let focused = true;
  let validGrant = true;
  let refreshes = 0;
  const exportChecks: (() => void)[] = [];
  const adjustments: unknown[] = [];
  const pinPreferences = new Map<string, string>();
  const inventoryPins = compileUI("../inventory-pins", {
    "./db": {
      getAppMeta: async (key: string) => pinPreferences.get(key) ?? null,
      setAppMeta: async (key: string, value: string) => pinPreferences.set(key, value),
    },
    "./db-tx": { getAppMetaSync: (key: string) => pinPreferences.get(key) ?? null },
    "./util/mutex": require("../util/mutex"),
  }) as typeof import("../inventory-pins");
  const copyModule = require("../inventory-copy") as typeof import("../inventory-copy");
  const inventory = {
    ...inventoryView([product], [stockRow]),
    vaultId: vault,
    ready: true,
    canManage: false,
    unavailable: false,
    failed: false,
    loadingError: false,
    syncWarning: false,
    refreshing: false,
    refresh: () => refreshes++,
    records: [product],
    canAccessTransactions: true,
    canCreate: true,
    roleCanUse: false,
    roleCanManage: false,
    book: { canCreate: true },
    isCurrent: () => validGrant,
    adjust: async (data: unknown) => {
      adjustments.push(data);
    },
  };
  const gold = { active: false, ready: false, account: null as string | null, unavailable: false };
  let reads = 0;
  const runtime = {
    ...shared,
    "react-native": { ...native, useWindowDimensions: () => ({ fontScale: 1 }) },
    "../lib/tokens": {
      ...shared["../lib/tokens"],
      icon: { row: 22 },
      space: { sm: 8, md: 12, lg: 16, xl: 20 },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Redirect: "Redirect",
      useIsFocused: () => focused,
      useRouter: () => ({ push: (path: any) => routes.push(path) }),
    },
    "../lib/pro": { usePro: () => gold },
    "../lib/gold-checkout-intent": {
      goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "inventory-intent" } }),
    },
    "../lib/primary-theme": { usePrimary: () => (gold.active ? goldPrimary : standardPrimary) },
    "../lib/inventory": {
      useInventory: () => {
        reads++;
        return inventory;
      },
    },
    "../lib/inventory-copy": copyModule,
    "../lib/inventory-pins": inventoryPins,
    "../lib/inventory-preview": require("../inventory-preview"),
    "../lib/inventory-report": require("../inventory-report"),
    "../lib/inventory-report-copy": require("../inventory-report-copy"),
    "../lib/product-barcode": require("../product-barcode"),
    "../lib/inventory-output": {
      outputInventoryReport: (_doc: unknown, _action: string, check: () => void) => {
        assert.ok(gold.active, "No sample exports");
        check();
        exportChecks.push(check);
      },
    },
    "./InventoryReport": { InventoryReport: "InventoryReport" },
    "./BillEditor": { BillEditor: "BillEditor" },
    "./CalendarDayPicker": { CalendarDayPicker: "CalendarDayPicker" },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "./InventoryTrade": { InventoryTrade: "InventoryTrade" },
    "./InventoryTabs": { InventoryTabs: ({ products }: { products: unknown }) => products },
    "./InventoryPOS": { InventoryPOS: "InventoryPOS" },
    "./InventoryArtwork": { StockArtwork: "StockArtwork", SamplePack: "SamplePack" },
    "./ProductPhoto": { ProductThumbnail: "ProductThumbnail" },
    "./LoadingIndicator": { LoadingIndicator: "LoadingIndicator" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "./SearchKeyboardMotion": { SearchKeyboardFrame: "SearchKeyboardFrame" },
    "./InventoryControls": {
      inventoryStyles: {},
      units: String,
      ProductEditor: "ProductEditor",
      ProductSearch: "ProductSearch",
      ProductLabel: "ProductLabel",
    },
    ...components("./", {
      ...commonComponents,
      EmptyState: "EmptyState",
      FormField: "FormField",
      ProtectedModal: "ProtectedModal",
      SheetSurface: "SheetSurface",
    }),
  };
  const expand = (node: any): any => {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    return typeof node.type === "function"
      ? expand(node.type(node.props))
      : jsx(node.type, { ...node.props, children: expand(node.props.children) });
  };
  const dock = 94;
  const page = () => {
    const hooks = uiHooks();
    const { InventoryPage } = compileUI("../../components/InventoryPage", {
      ...runtime,
      ...stockParts(runtime, hooks.react, locale, stockWorld(vault)),
      "./useDraftDismissal": compileUI("../../components/useDraftDismissal", {
        ...runtime,
        react: hooks.react,
        "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
        "../lib/transaction-copy": require("../transaction-copy"),
      }),
      react: hooks.react,
      "./NewBillButton": compileUI("../../components/NewBillButton", runtime),
    });
    const standalone = compileUI("../../app/inventory", {
      ...runtime,
      react: hooks.react,
      "../components/InventoryControls": runtime["./InventoryControls"],
      "../components/InventoryPage": { InventoryPage },
      "../components/SettingsScreen": { ScreenHeader: "ScreenHeader" },
    });
    const renderStandalone = () => hooks.render(() => expand(standalone.default()));
    const render = () =>
      hooks.render(() =>
        expand(InventoryPage({ header: jsx("TabHeader", {}), bottomClearance: dock })),
      );
    const find = (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props;
    const add = () =>
      nodes(hooks.tree).find((n) => n.props.testID === "inventory-add-product")?.props;
    const list = (index: number) =>
      nodes(hooks.tree).filter((n) => n.type === "FlatList")[index].props;
    return { hooks, render, renderStandalone, find, add, list };
  };

  const free = page();
  const copy = inventoryCopy[locale];
  const example = copyModule.inventoryPreviewCopy[locale];
  const controls = () => nodes(free.list(0).ListHeaderComponent);
  const filter = (key: "active" | "low" | "out") => {
    const control = controls().find(
      (n) => n.type === "Pressable" && nodes(n).some((child) => child.props.children === copy[key]),
    );
    assert.ok(control, key);
    control.props.onPress();
    free.render();
    return free.list(0).data as Product[];
  };
  const search = (query: string) => {
    controls()
      .find((n) => n.type === "ProductSearch")!
      .props.set(query);
    free.render();
    return free.list(0).data as Product[];
  };
  const prompt = () =>
    nodes(free.hooks.tree).find((n) => n.type === "ConfirmDialog" && n.props.visible)?.props;
  const requestChange = (press: () => void) => {
    press();
    free.render();
    assert.equal(prompt()!.title, example.title);
    assert.equal(prompt()!.cancelLabel, example.cancel);
    assert.equal(prompt()!.confirmLabel, example.upgrade);
    assert.equal(routes.length, 0, "Only explicit confirmation may open Gold");
    assert.ok(!free.find("ProductEditor") && !free.find("FormField"));
    prompt()!.onCancel();
    free.render();
    assert.ok(!prompt());
  };

  free.render();
  assert.equal(free.find("LoadingSkeleton")?.variant, "books");
  assert.ok(!free.find("FlatList") && !free.add());
  assert.equal(reads, 0);
  gold.ready = true;
  free.render();
  assert.ok(free.find("TabHeader") && !free.find("Redirect"));
  assert.equal(free.list(0).onRefresh, undefined);
  assert.ok(controls().some((n) => n.props.children === example.preview));
  const samples: Product[] = free.list(0).data;
  assert.deepEqual(
    samples.map((item) => item.name).sort(),
    [example.rice, example.tea, example.soap, example.coffee, example.oil, example.flour].sort(),
  );
  assert.ok(samples.every((item) => !item.archived && item.id !== product.id));
  assert.equal(prompt(), undefined);
  requestChange(free.add()!.onPress);
  const headerControl = (id: string) => controls().find((node) => node.props.testID === id)!.props;
  for (const kind of ["value", "prices", "in", "out"] as const) {
    headerControl(kind === "value" ? "inventory-value" : "inventory-report-" + kind).onPress();
    free.render();
    const report = free.find("InventoryReport")!;
    assert.equal(report.kind, kind);
    assert.equal(report.products.length, 6);
    requestChange(() => report.onExport({ kind }, "pdf"));
    assert.equal(free.find("InventoryReport")?.kind, kind);
    free.find("InventoryReport")!.close();
    free.render();
  }
  const low = filter("low");
  assert.equal(low.length, 2);
  assert.ok(low[0].on_hand_milli > 0 && low[0].on_hand_milli <= low[0].low_milli);
  const out = filter("out");
  assert.equal(out.length, 1);
  assert.equal(out[0].on_hand_milli, 0);
  assert.deepEqual(filter("active"), samples);
  assert.equal(search("not-a-sample-123").length, 0);
  const sample = samples.find((item) => item.on_hand_milli > item.low_milli)!;
  assert.deepEqual(search(sample.name), [sample]);
  free.list(0).renderItem({ item: sample }).props.onPress();
  free.render();
  assert.equal(free.find("ScreenHeader")!.title, sample.name);
  assert.ok(!nodes(free.find("ScreenHeader")!.trailing).some((n) => n.props.testID === "product-pin"));
  const stockCard = (header: unknown) =>
    nodes(header).find((n) => n.props.testID === "product-stock-card")!;
  assert.equal(
    flattenStyle(stockCard(free.list(1).ListHeaderComponent).props.style).backgroundColor,
    standardPrimary.color,
  );
  assert.equal(free.find("ProtectedModal")!.sheet, "dismissible");
  free.find("ProtectedModal")!.onRequestClose();
  free.render();
  assert.ok(!free.find("ProtectedModal"), "Swiping down returns to the product catalog");
  assert.deepEqual(free.list(0).data, [sample], "Dismissing preserves the catalog search");
  free.list(0).renderItem({ item: sample }).props.onPress();
  free.render();
  const history: typeof inventory.movements = free.list(1).data;
  assert.ok(history.every((item) => item.product_id === sample.id));
  assert.deepEqual(history.map((item) => item.kind).sort(), ["opening", "purchase", "sale"]);
  assert.equal(
    history.reduce((sum, item) => sum + item.delta_milli, 0),
    sample.on_hand_milli,
  );
  for (const item of history) {
    const line = stockLineIn(free.list(1), item.kind, locale, item.id)!;
    assert.equal(line.opens, null, "No real bill links");
    assert.equal(line.line.props.details, null);
  }
  const words = editWords(locale);
  // The bar and the two buttons above it stand under the list, always in reach.
  type Page = Pick<typeof free, "hooks">;
  const footer = (page: Page) =>
    nodes(page.hooks.tree).find((n) => n.props.testID === "product-footer");
  const footerButton = (page: Page, label: string) =>
    nodes(footer(page)).find((n) => n.type === "Button" && n.props.label === label)?.props;
  const bar = (page: Page) => barIn(footer(page), "product-actions");
  const barWords = [words.editText("edit"), words.editText("removeFromList")];
  assert.deepEqual(bar(free).words, barWords);
  for (const label of [copy.buy, copy.sell]) {
    requestChange(
      nodes(free.list(1).ListHeaderComponent).find(
        (n) => n.type === "Button" && n.props.label === label,
      )!.props.onPress,
    );
    assert.equal(free.find("InventoryTrade"), undefined);
  }
  for (const press of [
    bar(free).start!.onPress,
    bar(free).end!.onPress,
    footerButton(free, copy.adjust)!.onPress,
    footerButton(free, billBookCopy[locale].create)!.onPress,
  ]) {
    requestChange(press);
    assert.deepEqual(free.list(1).data, history, "Cancelling leaves stock history open");
    assert.deepEqual(free.list(0).data, [sample], "Cancelling preserves the filtered catalog");
  }
  bar(free).start!.onPress();
  free.render();
  prompt()!.onConfirm();
  assert.deepEqual(routes.splice(0), [{ pathname: "/pro", params: { checkout: "inventory-intent" } }]);
  free.renderStandalone();
  assert.ok(free.find("ScreenHeader") && free.find("SafeAreaView") && !free.find("Redirect"));
  assert.ok(!prompt() && !free.find("ProtectedModal"));
  assert.ok(controls().some((n) => n.props.children === example.preview));
  assert.equal(free.add()!.accessibilityLabel, copy.create);
  assert.equal(reads, 0, "Browsing the preview must never read the user's inventory");
  assert.equal(exportChecks.length, 0);
  free.hooks.unmount();

  const { hooks, render, renderStandalone, find, add, list } = page();
  gold.account = "owner";
  render();
  assert.equal(list(0).data[0].id, product.id, "Free owners see retained inventory");
  assert.equal(add(), undefined);
  inventory.roleCanManage = true;
  inventory.roleCanUse = true;
  inventory.canCreate = false;
  gold.unavailable = true;
  render();
  assert.equal(list(0).data[0].id, product.id);
  assert.ok(!add(), "An unavailable membership check must preserve stock without an upsell");
  gold.unavailable = false;
  render();
  assert.equal(add()!.accessibilityLabel, copy.create + " · " + example.upgrade);
  add()!.onPress();
  render();
  const livePrompt = () =>
    nodes(hooks.tree).find((n) => n.type === "ConfirmDialog" && n.props.visible)?.props;
  assert.equal(livePrompt()!.title, copy.goldInventory);
  assert.equal(livePrompt()!.description, copy.goldInventoryHint);
  assert.ok(!find("ProductEditor"));
  livePrompt()!.onCancel();
  render();
  list(0)
    .renderItem({ item: list(0).data[0] })
    .props.onPress();
  render();
  assert.equal(find("ScreenHeader")!.title, product.name);
  assert.ok(list(1).data.length > 0, "Gold expiry preserves stock history");
  // Gold is over: every button keeps its words and its place, with a lock.
  const live = { hooks };
  assert.deepEqual(bar(live).words, barWords);
  for (const action of [
    () => bar(live).start!,
    () => footerButton(live, copy.adjust)!,
    () => footerButton(live, billBookCopy[locale].create)!,
    () => bar(live).end!,
  ]) {
    assert.equal(action().icon, "lock-closed-outline");
    assert.ok(action().accessibilityLabel!.endsWith(example.upgrade));
    action().onPress();
    render();
    assert.equal(livePrompt()!.description, copy.goldInventoryHint);
    assert.ok(!find("ProductEditor") && !find("BillEditor") && !find("FormField"));
    livePrompt()!.onCancel();
    render();
    assert.equal(find("ScreenHeader")!.title, product.name);
  }
  inventory.roleCanManage = false;
  render();
  assert.ok(!add(), "Record-stock seats cannot add products after upgrading");
  const lockedTrade = () =>
    nodes(list(1).ListHeaderComponent).find((n) => n.props.label === copy.buy)?.props;
  assert.equal(lockedTrade()!.icon, "lock-closed-outline");
  inventory.roleCanUse = false;
  render();
  assert.equal(lockedTrade(), undefined, "Viewing stock is independent of Gold eligibility");
  inventory.roleCanUse = true;
  render();
  lockedTrade()!.onPress();
  render();
  assert.ok(!find("InventoryTrade"));
  livePrompt()!.onConfirm();
  render();
  assert.deepEqual(routes.splice(0), [{ pathname: "/pro", params: { checkout: "inventory-intent" } }]);
  assert.equal(list(0).data[0].id, product.id);
  inventory.roleCanManage = true;
  inventory.canCreate = true;
  gold.active = true;
  inventory.unavailable = true;
  inventory.ready = false;
  render();
  assert.equal(find("EmptyState")!.title, inventoryCopy[locale].unavailable);
  assert.ok(!find("FlatList") && !add());
  inventory.unavailable = false;
  inventory.ready = true;
  render();
  const syncFailure = transactionCopy[locale].syncFailed;
  const headerText = (label: string) =>
    nodes(list(0).ListHeaderComponent).some((n) => n.props.children === label);
  assert.ok(!headerText(syncFailure), "A usable offline inventory has no sync-failure warning");
  inventory.syncWarning = true;
  render();
  assert.ok(headerText(syncFailure), "A genuine cloud sync failure is still shown");
  inventory.syncWarning = false;
  inventory.loadingError = true;
  render();
  assert.ok(headerText(inventoryCopy[locale].failed));
  assert.ok(!headerText(syncFailure), "A local read failure must not masquerade as a sync failure");
  inventory.loadingError = false;
  render();
  assert.ok(find("TabHeader") && !find("ScreenHeader") && !find("SafeAreaView"));
  assert.equal(find("SearchKeyboardFrame")!.avoidAndroidKeyboard, true);
  assert.equal(list(0).onRefresh, inventory.refresh);
  assert.equal(list(0).scrollIndicatorInsets.bottom, dock);
  assert.equal(flattenStyle(list(0).contentContainerStyle).paddingBottom, dock + 16);
  assert.equal(add(), undefined);
  inventory.canManage = true;
  render();
  const button = add()!;
  assert.equal(button.accessibilityLabel, inventoryCopy[locale].create);
  const style = flattenStyle(button.style({ pressed: false }));
  const caption = nodes(button.children).find((node) => node.type === "Text")!;
  assert.equal(style.flexDirection, locale === "en" ? "row" : "row-reverse");
  assert.deepEqual(
    flattenStyle(caption.props.style).transform,
    locale === "en" ? [{ translateY: 1.5 }] : undefined,
    "Only the English label gets a vertical adjustment",
  );
  assert.equal(style.right, 16);
  assert.equal(style.bottom, dock + 12);
  assert.equal(list(0).scrollIndicatorInsets.bottom, style.height + style.bottom);
  assert.equal(
    flattenStyle(list(0).contentContainerStyle).paddingBottom,
    style.height + style.bottom + 16,
  );
  button.onPress();
  render();
  assert.ok(find("ProductEditor"));
  inventory.canManage = false;
  render();
  assert.ok(!add() && !find("ProductEditor"));
  inventory.canManage = true;
  renderStandalone();
  assert.ok(find("ScreenHeader") && find("SafeAreaView") && !find("ProductEditor"));
  assert.equal(flattenStyle(add()!.style({ pressed: false })).bottom, 12);
  render();
  const shortcut = (id: string) =>
    nodes(list(0).ListHeaderComponent).find((n) => n.props.testID === id)?.props;
  shortcut("inventory-report-out")!.onPress();
  render();
  find("InventoryReport")!.onExport({ kind: "out" }, "pdf");
  assert.equal(exportChecks.length, 1);
  validGrant = false;
  assert.throws(exportChecks[0], /no longer available/);
  inventory.canAccessTransactions = false;
  render();
  validGrant = true;
  assert.ok(
    !find("InventoryReport") &&
      !shortcut("inventory-report-in") &&
      !shortcut("inventory-report-out"),
  );
  assert.throws(exportChecks[0], /no longer available/);
  assert.ok(shortcut("inventory-value"));
  shortcut("inventory-report-prices")!.onPress();
  render();
  find("InventoryReport")!.onExport({ kind: "prices" }, "print");
  assert.equal(exportChecks.length, 2);
  focused = false;
  render();
  assert.throws(exportChecks[1], /no longer available/);
  find("InventoryReport")!.close();
  focused = true;
  inventory.canAccessTransactions = true;
  render();
  list(0).renderItem({ item: product }).props.onPress();
  render();
  const liveCard = stockCard(list(1).ListHeaderComponent);
  assert.equal(flattenStyle(liveCard.props.style).backgroundColor, goldPrimary.color);
  const stockLabel = nodes(liveCard).find((n) => n.props.children === copy.onHand)!;
  assert.equal(flattenStyle(stockLabel.props.style).color, colors.textInverted);
  assert.equal(find("ProtectedModal")!.sheet, "dismissible");
  assert.equal(list(1).onRefresh, undefined, "The detail list cannot intercept a downward drag");
  assert.equal(list(1).refreshing, undefined);
  assert.equal(list(0).onRefresh, inventory.refresh, "Catalog pull-to-refresh remains available");
  const productControl = (id: string) =>
    nodes(find("ScreenHeader")!.trailing).find((n) => n.props.testID === id)?.props;
  const refreshProduct = () => productControl("product-refresh")!;
  assert.equal(refreshProduct().testID, "product-refresh");
  refreshProduct().onPress();
  assert.equal(refreshes, 1, "Product detail can still refresh explicitly");
  inventory.refreshing = true;
  render();
  assert.equal(refreshProduct().disabled, true);
  refreshProduct().onPress();
  assert.equal(refreshes, 1);
  inventory.refreshing = false;
  render();
  validGrant = false;
  refreshProduct().onPress();
  assert.equal(refreshes, 1, "Stale product detail cannot refresh a different scope");
  validGrant = true;
  await settleUI();
  render();
  const productPin = () => productControl("product-pin")!;
  const earlier = { ...product, id: "earlier", name: "A A", sku: "SKU-EARLIER" };
  const ordinaryProducts = inventory.products;
  const visibleIds = () => list(0).data.map((item: Product) => item.id);
  inventory.products = [product, earlier];
  inventory.canManage = false;
  render();
  assert.deepEqual(visibleIds(), [earlier.id, product.id]);
  assert.equal(productPin().accessibilityLabel, copy.pin);
  validGrant = false;
  await productPin().onPress();
  assert.equal(pinPreferences.size, 0, "Stale detail cannot write a pin");
  validGrant = true;
  await productPin().onPress();
  render();
  assert.equal(productPin().accessibilityLabel, copy.unpin);
  assert.deepEqual(visibleIds(), [product.id, earlier.id]);
  const storedPins = inventoryPins.inventoryPinsKey(gold.account, vault);
  assert.equal(pinPreferences.get(storedPins), JSON.stringify([product.id]));
  assert.equal(list(0).renderItem({ item: product }).props.accessibilityHint, copy.pinned);
  const reopened = page();
  reopened.render();
  assert.equal(reopened.list(0).data[0].id, product.id, "A pinned product is on top at once");
  await settleUI();
  reopened.render();
  assert.equal(reopened.list(0).data[0].id, product.id, "A remounted list reads the saved pin");
  reopened.hooks.unmount();
  const signedInAccount = gold.account;
  const otherAccount = page();
  gold.account = "another-account";
  otherAccount.render();
  await settleUI();
  otherAccount.render();
  assert.equal(otherAccount.list(0).data[0].id, earlier.id, "Pins belong to the current account");
  otherAccount.hooks.unmount();
  gold.account = signedInAccount;
  inventory.products = [{ ...product, archived: true }, earlier];
  render();
  assert.deepEqual(visibleIds(), [earlier.id], "A pin cannot show an archived product among active ones");
  assert.equal(productPin().accessibilityLabel, copy.unpin, "Archived stock can still be unpinned");
  inventory.products = [product, earlier];
  render();
  assert.deepEqual(visibleIds(), [product.id, earlier.id], "A restored product keeps its pin");
  await productPin().onPress();
  render();
  assert.deepEqual(visibleIds(), [earlier.id, product.id]);
  assert.equal(pinPreferences.get(storedPins), "[]");
  inventory.products = ordinaryProducts;
  inventory.canManage = true;
  render();
  const buy = () =>
    nodes(list(1).ListHeaderComponent).find(
      (n) => n.type === "Button" && n.props.label === copy.buy,
    );
  buy()!.props.onPress();
  render();
  assert.equal(find("InventoryTrade")!.kind, "purchase");
  inventory.canCreate = false;
  render();
  assert.ok(!find("InventoryTrade") && !buy());
  inventory.canCreate = true;
  render();
  assert.ok(!find("InventoryTrade"));
  const newBill = () => footerButton(live, billBookCopy[locale].create);
  newBill()!.onPress();
  render();
  assert.equal(find("BillEditor")!.initialProduct.id, product.id);
  find("BillEditor")!.close();
  render();
  assert.ok(!find("BillEditor") && list(1).data.length > 0);
  footerButton(live, copy.adjust)!.onPress();
  render();
  const fields = nodes(hooks.tree).filter((n) => n.type === "FormField");
  fields[0].props.onChangeText("1.5");
  fields[1].props.onChangeText("Stock count");
  nodes(hooks.tree)
    .find((n) => n.props.icon === "calendar-outline")!
    .props.onPress();
  render();
  const save = () =>
    nodes(hooks.tree)
      .find((n) => n.props.label === "entry.save")!
      .props.onPress();
  find("CalendarDayPicker")!.onTyping(true);
  await save();
  render();
  assert.deepEqual(adjustments, [], "Save waits for a date that is still being typed");
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === "person.date.typeFinish"));
  find("CalendarDayPicker")!.onTyping(false);
  find("CalendarDayPicker")!.onChange(new Date(2026, 1, 10, 16).getTime());
  render();
  await save();
  render();
  assert.deepEqual(adjustments, [
    { product_id: product.id, delta_milli: 1500, note: "Stock count", date: "2026-02-10" },
  ]);
  nodes(list(1).ListHeaderComponent)
    .find((n) => n.props.testID === "product-report-out")!
    .props.onPress();
  render();
  assert.equal(find("InventoryReport")!.singleProduct, true);
  assert.equal(find("InventoryReport")!.products[0].id, product.id);
  find("InventoryReport")!.close();
  render();
  const line = (kind: "opening" | "sale") => stockLineIn(list(1), kind, locale);
  assert.deepEqual([line("opening")!.opens, line("opening")!.open], ["here", false]);
  line("sale")!.tap();
  render();
  assert.equal(line("sale")!.open, true);
  assert.equal(routes.length, 0, "A tap opens the line in place, the bill waits for its button");
  const tap = line("sale")!.bar.start!.onPress;
  inventory.canAccessTransactions = false;
  render();
  assert.ok(!list(1).data.some((m: { kind: string }) => m.kind === "sale") && !buy() && !newBill());
  assert.equal(line("sale"), null);
  tap();
  assert.equal(routes.length, 0, "Revocation prevents a stale drilldown");
  inventory.canAccessTransactions = true;
  render();
  line("sale")!.bar.start!.onPress();
  assert.deepEqual(routes, [{ pathname: "/bill-book", params: { id: stockRow.id } }]);
  hooks.unmount();
}

async function receiptTest() {
  const platform = { OS: "android" };
  const prints: string[] = [],
    shares: string[] = [];
  type Page = { html: string; width: number; height: number };
  const pages: Page[] = [];
  let pageNumbers = false;
  let afterOutput = () => {};
  let current = () => true;
  const pdf = compileUI("../export/pdf", {
    "react-native": { ...native, Platform: platform },
    "expo-asset": { Asset: {} },
    "expo-file-system": {
      File: class {
        constructor(public uri: string) {}
        async move(target: { uri: string }) {
          this.uri = target.uri;
        }
      },
    },
    "expo-print": {
      printToFileAsync: async (options: Page) => {
        pages.push(options);
        pageNumbers = false;
        afterOutput();
        return { uri: "print.pdf" };
      },
    },
    "@expo-google-fonts/vazirmatn": {},
    "../colors": require("../colors"),
    "../expo-go": { IS_EXPO_GO: false },
    "../format": {},
    "../mobile-copy": { tExtraIn: () => "Kaata" },
    "../i18n": {},
    "./note": {},
    "../jalali": {},
    "../money": {},
    "./data": { exportFileTarget: (uri: string) => ({ uri }) },
    "./evidence": { EVIDENCE_KEYS: [] },
    "./shared-record": {},
    "./pdf-copy": {},
    "./pdf-pages": {
      numberPdfPages: async () => {
        pageNumbers = true;
        return null;
      },
    },
  });
  const { outputBill, billDocument } = compileUI("../bill-receipt", {
    "expo-print": {
      printAsync: async ({ uri }: { uri: string }) => {
        prints.push(uri);
      },
    },
    "./auth": { captureCurrentSession: async () => ({ accountId: account }) },
    "./bill-book": require("../bill-book"),
    "./bill-book-copy": { billBookCopy },
    "./db": db,
    "./db-tx": dbTx,
    "./export/pdf": pdf,
    "./export/data": {
      shareExportFile: async (uri: string, format: string, check: () => void) => {
        check();
        assert.ok(uri.includes(billNumber(row.id)));
        assert.equal(format, "pdf");
        shares.push(uri);
      },
    },
    "./format": { formatDate: (ms: number) => transactionDay(ms) },
    "./i18n": { getLocale: () => locale },
    "./inventory-model": require("../inventory-model"),
    "./transaction-access": { onTransactionAccessChanged: () => () => {} },
    "./transaction-model": require("../transaction-model"),
    "./transaction-view": require("../transaction-view"),
    "./transaction-store": {
      readTransactions: async () => ({ canAccessTransactions: true, rows: [row] }),
    },
  });
  for (const payment_method of ["cash", "bank", "other"]) {
    const doc = billDocument({ ...row, payment_method }, "Shop");
    assert.equal(doc.totals[3].label, billBookCopy[locale].paid);
    assert.equal(doc.totals[3].value, "0.10");
  }
  assert.equal(billDocument(numbered, "Shop").number, "#۹");
  const matchesMm = (points: number, mm: number) => Math.abs(points - (mm * 72) / 25.4) < 1;
  for (platform.OS of ["android", "ios"]) {
    for (const size of Object.keys(papers) as BillPaperSize[]) {
      const [width, height] = papers[size];
      for (const action of ["print", "share"] as const) {
        await outputBill(action, vault, row, current, size === "A4" ? undefined : size);
        const page = pages.at(-1)!;
        assert.ok(matchesMm(page.width, width), size);
        if (height) {
          assert.ok(matchesMm(page.height, height), size);
          assert.ok(page.html.includes(`size:${size}`));
        } else {
          assert.ok(
            page.height > 0 && page.height < 842,
            "Short receipts should not feed a full A4 length",
          );
          assert.ok(!page.html.includes("size:A4"));
          assert.ok(page.html.includes("0.5 × 0.29"));
          assert.equal(pageNumbers, false, "Page numbering would overlap receipt totals");
        }
        for (const value of [
          "Shop &lt;Sample&gt;",
          "Ali &amp; Sons",
          "&lt;Honey&gt;",
          "0.17 AFN",
          "2024-02-29",
          billNumber(row.id),
          billBookCopy[locale].due,
        ])
          assert.ok(page.html.includes(value), value);
        assert.ok(page.html.includes(locale === "en" ? 'dir="ltr" lang="en"' : 'dir="rtl"'));
        for (const privateValue of ["private staff note", row.id, person.id, row.bill.entry_id!])
          assert.ok(!page.html.includes(privateValue));
      }
      if (!height) {
        const shortHeight = pages.at(-1)!.height;
        const doc = billDocument(row, "Shop");
        await pdf.renderBillPdf({ ...doc, items: Array(10).fill(doc.items[0]) }, "long.pdf", size);
        assert.ok(pages.at(-1)!.height > shortHeight, "Receipt length grows with the order");
        await pdf.renderBillPdf({ ...doc, items: Array(50).fill(doc.items[0]) }, "full.pdf", size);
        assert.ok(pages.at(-1)!.height < 842, "Bound the WebView paper length on large sales");
        assert.equal(pages.at(-1)!.html.match(/&lt;Honey&gt;/g)?.length, 50);
      }
    }
  }
  const count = Object.keys(papers).length;
  assert.equal(prints.length, count * 2);
  assert.deepEqual(shares, prints);
  assert.equal(new Set(shares.slice(0, count)).size, count, "Different sizes need separate files");
  afterOutput = () => {
    account = "other";
  };
  await assert.rejects(outputBill("share", vault, row, current, "58mm"));
  assert.equal(
    shares.length,
    count * 2,
    "Switching accounts during PDF generation cancels sharing",
  );
  account = "owner";
  current = () => false;
  await assert.rejects(outputBill("print", vault, row, current, "80mm"));
  assert.equal(prints.length, count * 2);

  platform.OS = "android";
  let attempts = 0;
  afterOutput = () => {
    if (++attempts === 1) throw new Error("WebView failed to write");
  };
  await outputBill("print", vault, row, () => true, "58mm");
  assert.equal(attempts, 2);
  assert.equal(prints.length, count * 2 + 1, "A render retry submits just one print job");
}

async function main() {
  for (locale of ["en", "fa", "ps"] as const) {
    pickerTest();
    await editorTest();
    await editorTest(undefined, true);
    await editorTest(undefined, false, true);
    await editorTest(undefined, false, false, true);
    market = dollarAt("64", "66");
    await editorTest(undefined, false, false, true);
    await editorTest(row);
    await editorTest(legacy);
    await editorTest(stockRow);
    embeddedBillsTest();
    navigationTest();
    await paperSelectionTest();
    await barStatesTest();
    await deletingTest();
    await twoBillsTest();
    await recordAgainTest();
    await inventoryNavigationTest();
    await receiptTest();
  }
  console.log(
    "Bill Book passed: customer identity and credit, legacy receipts, stock and Gold, navigation, editing, deleting, Record again and two bills, exact totals, permissions, scoped PDF sharing and printing in English, Dari and Pashto.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
