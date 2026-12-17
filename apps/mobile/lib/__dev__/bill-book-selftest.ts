import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  billNumber,
  calculateBill,
  canShareBill,
  listBills,
  prepareBill,
  startBill,
  type BillRow,
} from "../bill-book";
import { billBookCopy } from "../bill-book-copy";
import { cashCopy } from "../cash-copy";
import { receiptMethodCopy } from "../receipt-method";
import { transactionCopy } from "../transaction-copy";
import { transactionDay } from "../transaction-view";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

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
draft.paid = "0.1";
const prepared = prepareBill(draft);
assert.ok("input" in prepared && prepared.input.bill);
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
  assert.ok("error" in prepareBill({ ...draft, ...override }));
const row: BillRow = {
  ...prepared.input,
  bill: prepared.input.bill,
  id: randomUUID(),
  mutation_id: randomUUID(),
  note: "private staff note",
  revision: 1,
  status: "pending",
  deleted: false,
};
assert.ok("input" in prepareBill(startBill("USD", row), row));
const unpaid = { ...row, payment_method: undefined, bill: { ...row.bill, paid_minor: 0 } };
const correcting = startBill("USD", unpaid);
assert.ok("input" in prepareBill(correcting, unpaid));
assert.deepEqual(prepareBill({ ...correcting, paid: "0.1" }, unpaid), { error: "invalidMethod" });
const paidByBank = prepareBill({ ...correcting, paid: "0.1", method: "bank" }, unpaid);
assert.ok("input" in paidByBank && paidByBank.input.payment_method === "bank");
assert.equal(startBill("USD", row).currency, "AFN");
assert.equal(startBill("USD", row).paid, "0.1");
assert.equal(billNumber(row.id).length, 10);
for (const search of ["#" + billNumber(row.id), "ALI", "honey", "Bread AFN"]) {
  assert.deepEqual(
    listBills([row, { ...row, bill: undefined }, { ...row, deleted: true }], search),
    [row],
  );
}
assert.ok(canShareBill(row));
assert.ok(!canShareBill({ ...row, status: "conflict" }));
assert.ok(!canShareBill({ ...row, deleted: true }));

const vault = randomUUID();
let account = "owner";
let focused = true;
let locale: "en" | "fa" | "ps" = "en";
const db = {
  listAllPeopleForSearch: async () => [{ name: "Ali" }, { name: "Alia", archived_at: 1 }],
  listActiveVaults: async () => [{ id: vault, name: "Shop <Sample>" }],
};
const dbTx = {
  getAccountIdSync: () => account,
  getActiveVaultIdSyncMaybe: () => vault,
  onAccountIdentityChanged: () => () => {},
  onLimitedAccessChanged: () => () => {},
};
const native = {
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
  "../lib/bill-book": require("../bill-book"),
  "../lib/bill-book-copy": { billBookCopy },
  "../lib/colors": require("../colors"),
  "../lib/direction": {
    ltrIsolate: String,
    bidiIsolate: String,
    useIsRTL: () => locale !== "en",
    textDir: (rtl: boolean) => ({ textAlign: rtl ? "right" : "left" }),
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
  },
  "../lib/i18n": { getLocale: () => locale, t: String },
  "../lib/format": { formatDate: String },
  "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
  "../lib/transaction-copy": { transactionCopy },
  "../lib/transaction-model": require("../transaction-model"),
  "../lib/transaction-view": require("../transaction-view"),
  "../lib/receipt-method": require("../receipt-method"),
};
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

async function editorTest() {
  const hooks = uiHooks();
  const { BillEditor } = compileUI("../../components/BillEditor", {
    ...shared,
    react: hooks.react,
    ...components("./", {
      ...commonComponents,
      CalendarDayPicker: "CalendarDayPicker",
      CurrencySelector: "CurrencySelector",
      ProtectedModal: "ProtectedModal",
      ReceiptMethodPicker: "ReceiptMethodPicker",
      SheetSurface: "SheetSurface",
    }),
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
    "../lib/calendar": { useCalendar: () => "gregorian" },
    "../lib/cash-copy": { cashCopy },
    "../lib/currency": {
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async () => ["AFN", "USD", "XAU"],
    },
    "../lib/db": db,
    "../lib/money": require("../money"),
    "../lib/search": require("../search"),
  });
  const saved: any[] = [];
  const closes: string[] = [];
  const wait = deferred<string>();
  const book = {
    canAccessTransactions: true,
    canCreate: true,
    save: (...args: any[]) => {
      saved.push(args);
      return wait.promise;
    },
  };
  const render = (initialCurrency = "USD", initialDate = "2024-02-29") =>
    hooks.render(() =>
      BillEditor({
        initialCurrency,
        initialDate,
        book,
        vault,
        close: (id: string) => closes.push(id),
      }),
    );
  const get = (label: string) =>
    nodes(hooks.tree).find(
      (n) => n.type === label || n.props.label === label || n.props.accessibilityLabel === label,
    )!.props;
  render("XAU", "2025-02-29");
  await settleUI();
  render("XAU", "2025-02-29");
  assert.equal(get("CurrencySelector").value, "AFN");
  render();
  await settleUI();
  render();
  assert.equal(get("CurrencySelector").value, "USD");
  assert.deepEqual(get("CurrencySelector").allowedCurrencies, ["AFN", "USD"]);
  const c = billBookCopy[locale];
  const picker = get("ReceiptMethodPicker");
  assert.equal(picker.value, "cash");
  assert.equal(picker.transaction.label, cashCopy[locale].method);
  assert.ok(picker.transaction.hint.includes(cashCopy[locale].methodHint));
  assert.ok(picker.transaction.hint.includes(c.paidDate));
  picker.onChange("bank");
  picker.onChange(null);
  render();
  assert.equal(get("ReceiptMethodPicker").value, "bank", "A selection cannot be toggled off");
  get(c.customer).onChangeText("Al");
  render();
  const suggestions = nodes(hooks.tree).filter(
    (n) => n.type === "Text" && ["Ali", "Alia"].includes(n.props.children),
  );
  assert.deepEqual(
    suggestions.map((n) => n.props.children),
    ["Ali"],
  );
  get(c.item + " 1").onChangeText("Bread");
  get(c.price).onChangeText("۱۲");
  render();
  assert.equal(get(c.item + " 1").value, "Bread", "Adjacent input events preserve both edits");
  get(c.addItem).onPress();
  render();
  get(c.remove + " 2").onPress();
  render();
  get(c.paid).onChangeText("0");
  render();
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "ReceiptMethodPicker"));
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === c.noDebt));
  const save = get(c.save).onPress;
  const submitted = save();
  await save();
  assert.equal(saved.length, 1, "Repeated save never creates a second bill");
  assert.equal(saved[0][0].date, "2024-02-29");
  assert.equal(saved[0][0].currency, "USD");
  assert.equal(saved[0][0].bill.paid_minor, 0);
  assert.equal(saved[0][0].amount_minor, 1200);
  assert.equal(closes.length, 0);
  wait.resolve(row.id);
  await submitted;
  assert.deepEqual(closes, [row.id]);
  hooks.unmount();
}

function screenTest(params: Record<string, string> = {}) {
  const hooks = uiHooks(),
    routes: any[] = [];
  const book = {
    vaultId: vault,
    rows: [row],
    ready: true,
    canAccessTransactions: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
  };
  const screen = compileUI("../../app/bill-book", {
    ...shared,
    react: hooks.react,
    ...components("../components/", {
      ...commonComponents,
      BillEditor: "BillEditor",
      EmptyState: "EmptyState",
    }),
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      useLocalSearchParams: () => params,
      useIsFocused: () => focused,
      useRouter: () => ({
        canGoBack: () => true,
        replace: (path: any) => routes.push(path),
        push: (path: any) => routes.push(path),
      }),
    },
    "../lib/db-tx": dbTx,
    "../lib/transactions": { useTransactions: () => book },
    "../lib/inventory-model": require("../inventory-model"),
    "../lib/bill-receipt": { outputBill: async () => {} },
  });
  function expand(node: any): any {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return jsx(node.type, { ...node.props, children: expand(node.props.children) });
  }
  const render = () => hooks.render(() => expand(screen.default()));
  const get = (label: string) =>
    nodes(hooks.tree).find((n) => n.type === label || n.props.label === label)?.props;
  render();
  return { book, render, get, routes, hooks };
}

function navigationTest() {
  const c = billBookCopy[locale];
  const list = screenTest();
  const open = list.get("FlatList")!.renderItem({ item: row }).props.onPress;
  focused = false;
  list.render();
  open();
  assert.equal(list.routes.length, 0);
  focused = true;
  list.render();
  open();
  assert.deepEqual(list.routes, [{ pathname: "/bill-book", params: { id: row.id } }]);
  list.book.canCreate = false;
  list.render();
  assert.equal(list.get(c.create), undefined);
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
  assert.ok(
    detail.get(c.share) && detail.get(c.print) && detail.get(c.edit) && detail.get(c.removeBill),
  );
  detail.get(c.removeBill)!.onPress();
  detail.render();
  assert.ok(detail.get("ConfirmDialog")!.visible);
  detail.book.rows = [{ ...row, mutation_id: randomUUID() }];
  detail.render();
  assert.equal(detail.get("ConfirmDialog")!.visible, false, "A changed bill needs fresh consent");
  detail.book.canEdit = detail.book.canDelete = false;
  detail.render();
  assert.equal(detail.get(c.edit), undefined);
  assert.equal(detail.get(c.removeBill), undefined);
  detail.book.rows = [{ ...row, status: "conflict" }];
  detail.render();
  assert.equal(detail.get(c.share), undefined);
  assert.ok(detail.get(c.discard));
  detail.book.canAccessTransactions = false;
  detail.render();
  assert.equal(detail.get(c.print), undefined);
  assert.equal(detail.get("EmptyState")!.title, transactionCopy[locale].unavailable);
  list.hooks.unmount();
  fresh.hooks.unmount();
  detail.hooks.unmount();
}

async function receiptTest() {
  let html = "";
  let printCount = 0,
    shares = 0;
  let afterOutput = () => {};
  let current = () => true;
  const pdf = compileUI("../export/pdf", {
    "react-native": native,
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
      printToFileAsync: async (options: { html: string }) => {
        html = options.html;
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
    "./pdf-pages": { numberPdfPages: async () => null },
  });
  const { outputBill } = compileUI("../bill-receipt", {
    "expo-print": {
      printAsync: async () => {
        printCount++;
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
        shares++;
      },
    },
    "./format": { formatDate: (ms: number) => transactionDay(ms) },
    "./i18n": { getLocale: () => locale },
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": { receiptMethodCopy },
    "./transaction-access": { onTransactionAccessChanged: () => () => {} },
    "./transaction-model": require("../transaction-model"),
    "./transaction-view": require("../transaction-view"),
    "./transaction-store": {
      readTransactions: async () => ({ canAccessTransactions: true, rows: [row] }),
    },
  });
  await outputBill("share", vault, row, current);
  await outputBill("print", vault, row, current);
  assert.equal(shares, 1);
  assert.equal(printCount, 1);
  for (const value of [
    "Shop &lt;Sample&gt;",
    "Ali &amp; Sons",
    "&lt;Honey&gt;",
    "0.17 AFN",
    "2024-02-29",
    billNumber(row.id),
    billBookCopy[locale].due,
  ])
    assert.ok(html.includes(value), value);
  assert.ok(html.includes(locale === "en" ? 'dir="ltr" lang="en"' : 'dir="rtl"'));
  assert.ok(!html.includes("private staff note"));
  assert.ok(!html.includes(row.id));
  afterOutput = () => {
    account = "other";
  };
  await assert.rejects(outputBill("share", vault, row, current));
  assert.equal(shares, 1, "Switching accounts during PDF generation cancels sharing");
  account = "owner";
  current = () => false;
  await assert.rejects(outputBill("print", vault, row, current));
  assert.equal(printCount, 1);
}

async function main() {
  for (locale of ["en", "fa", "ps"] as const) {
    await editorTest();
    navigationTest();
    await receiptTest();
  }
  console.log(
    "Bill Book passed: exact line totals, payment and discount limits, permissions, one sale per save, date and currency defaults, scoped PDF sharing and printing in English, Dari and Pashto.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
