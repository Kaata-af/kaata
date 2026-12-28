// The whole Inventory page as somebody uses it: the real lists, the real page of a
// product, its history and the running bill. Only the phone, the stores behind it and
// the forms that have tests of their own are played.
import assert from "node:assert/strict";
import type { InventoryRow, Movement, Product } from "../inventory-model";
import { inventoryView } from "../inventory-model";
import type { LocaleCode } from "../i18n";
import type { LineTally } from "../line-tally";
import type { BookTransaction } from "../transaction-model";
import type { UndoOutcome } from "../../components/StockLine";
import { goldPrimary, standardPrimary } from "../primary-theme";
import { barIn, linesIn, recordBar } from "./bill-fixture";
import { askedIn, bookQuestions } from "./book-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, nodes, settleUI } from "./ui-fixture";
import { appModules, element, uiTree } from "./app-tree";

const { adjustmentUndoSupportKey } = compileUI(
  "../inventory-store",
  new Proxy({}, { has: () => true, get: () => ({}) }),
) as typeof import("../inventory-store");

type Said = { text: string; undo?: { run: () => Promise<boolean> }; restored?: string };
type Toast = [text: string, kind?: string, action?: { label: string; run: () => void }];

/** This phone: what it stores, who is signed in, and what the servers answer. */
export function stockWorld(vault: string) {
  return {
    /** The server can undo a stock change. An older one never says so. */
    meta: new Map([[adjustmentUndoSupportKey(vault), "1"]]),
    supportKey: adjustmentUndoSupportKey(vault),
    calls: [] as unknown[][],
    /** Messages after something left the list, and the short ones. */
    said: [] as Said[],
    toasts: [] as Toast[],
    routes: [] as unknown[],
    /** Who is signed in and which kaata is open, when an answer comes late. */
    open: { account: "owner", vault },
    focused: true,
    /** How large the phone writes. */
    fontScale: 1,
    /** The app lock covers everything: a window has no contents until it is opened. */
    locked: false,
    /** Nobody is signed in any more. */
    ended: false,
    signedOut: new Set<() => void>(),
    /** The customers of this kaata. */
    people: [] as unknown[],
    gold: { ready: true, account: "owner" as string | null, active: true, unavailable: false },
    /** How often the shop's own stock was read. */
    reads: 0,
    exports: [] as (() => void)[],
    currencies: ["AFN", "USD"],
    tally: null as LineTally | null,
    undo: async (): Promise<{ ok: true } | { ok: false; reason: UndoOutcome }> => ({ ok: true }),
    /** What the call does to the line's tally. It answers nothing. */
    bringCustomerBack: async () => {},
    productBack: async () => true,
  };
}
export type StockWorld = ReturnType<typeof stockWorld>;

/** The stock of a kaata, as lib/inventory.ts hands it to the page. */
export function stockOf(world: StockWorld, rows: InventoryRow[], trades: BookTransaction[] = []) {
  const removed: string[] = [];
  return {
    ...inventoryView(rows, trades),
    removed,
    vaultId: world.open.vault as string | null,
    ready: true,
    checking: false,
    offline: false,
    unavailable: false,
    failed: false,
    loadingError: false,
    syncWarning: false,
    refreshing: false,
    refresh() {},
    records: rows,
    onlineAccount: true,
    canAccessTransactions: true,
    canCreate: true,
    canManage: true,
    roleCanUse: true,
    roleCanManage: true,
    book: {
      rows: trades,
      canAccessTransactions: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
      save: async (input: unknown): Promise<string> => {
        world.calls.push(["save", input]);
        return "saved";
      },
      remove: async (row: BookTransaction) => {
        removed.push(row.id);
        return row.id;
      },
    },
    isCurrent: () => world.open.account === "owner" && world.open.vault === "shop",
    saveProduct: async (data: Product, original: Product | null): Promise<void> => {
      world.calls.push(["product", data, original]);
    },
    discard: async (row: InventoryRow): Promise<void> => {
      world.calls.push(["discard", row.id]);
    },
    retry: async (row: InventoryRow): Promise<void> => {
      world.calls.push(["retry", row.id]);
    },
  };
}
export type Stock = ReturnType<typeof stockOf>;

const named = (folder: string, ...names: string[]) =>
  Object.fromEntries(names.map((name) => [folder + name, { [name]: name }]));

/** The app around the stock. `more` has the parts that a test only wants by name. */
export function stockApp(
  locale: LocaleCode,
  world: StockWorld,
  inventory: Stock,
  more: Record<string, unknown> = {},
) {
  const ui = uiTree();
  const words = editWords(locale);
  const timers = new Map<object, () => void>();
  const queuePendingToast = (text: string, ...rest: unknown[]) =>
    void world.toasts.push([plain(text), ...rest] as Toast);
  const setAppMeta = async (key: string, value: string) => void world.meta.set(key, value);
  const load = appModules(
    {
      react: ui.react,
      "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "Fragment" },
      "react-native": {
        AppState: { addEventListener: () => ({ remove() {} }) },
        FlatList: "FlatList",
        Image: "Image",
        Keyboard: { dismiss() {} },
        Platform: { OS: "android", select: (from: { android?: unknown }) => from.android },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Text: "Text",
        TextInput: "TextInput",
        View: "View",
        useWindowDimensions: () => ({ fontScale: world.fontScale, width: 360 }),
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "@expo-google-fonts/inter": {},
      "@expo-google-fonts/jetbrains-mono": {},
      "@expo-google-fonts/vazirmatn": {},
      "expo-router": {
        useIsFocused: () => world.focused,
        useRouter: () => ({
          push: (route: unknown) => world.routes.push(route),
          back: () => world.routes.push("back"),
        }),
      },
      "lib/auth": {
        captureCurrentSession: async () => ({ accountId: world.open.account, jwt: "token" }),
      },
      "lib/book-questions": bookQuestions(locale),
      "lib/calendar": { useCalendar: () => "gregorian" },
      "lib/currency": {
        getCurrencyLabel: (code: string) => code,
        getCurrentCurrencyCode: () => "AFN",
        getEnabledCurrencies: async () => ["AFN"],
        hasCurrencyChoice: (value: string, all: string[]) => all.some((code) => code !== value),
        amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
      },
      "lib/db": {
        getAppMeta: async (key: string) => world.meta.get(key) ?? null,
        setAppMeta,
        listAllPeopleForSearch: async () => world.people,
        unarchivePerson: async (...args: unknown[]) => {
          world.calls.push(["customer back", ...args]);
          await world.bringCustomerBack();
        },
      },
      "lib/db-tx": {
        getAccountIdSync: () => world.open.account || null,
        getActiveVaultIdSyncMaybe: () => world.open.vault,
        getAppMetaSync: (key: string) => world.meta.get(key) ?? null,
        getDb: async () => ({
          runAsync: async (_delete: string, key: string) => void world.meta.delete(key),
          getAllAsync: async (sql: string) =>
            sql.includes("app_meta")
              ? [...world.meta.keys()]
                  .filter((key) => key.startsWith("running_bill_v1:"))
                  .map((key) => ({ key }))
              : [{ id: world.open.vault }],
        }),
        setAppMetaInTx: async (_db: unknown, key: string, value: string) =>
          void world.meta.set(key, value),
        isSessionEnded: () => world.ended,
        onAccountIdentityChanged: (listener: () => void) => {
          world.signedOut.add(listener);
          return () => { world.signedOut.delete(listener); };
        },
        onBookContextChanged: () => () => {},
        getLimitedState: () => ({ books: [] }),
      },
      "lib/deletions": { sayDeleted: (message: Said) => world.said.push(message) },
      "lib/edit-text": words,
      "lib/search": require("../search"),
      "lib/exchange-rates-store": { useRates: () => ({ on: false, rates: null }) },
      "lib/format": { formatDate: String },
      "lib/gold-checkout-intent": { goldCheckoutRoute: () => "/pro" },
      "lib/i18n": {
        getLocale: () => locale,
        subscribeLocale: () => () => {},
        t: (key: string, values?: Record<string, string>) =>
          values ? key + ":" + Object.values(values).join() : key,
      },
      "lib/inventory": {
        useInventory: () => {
          world.reads++;
          // Like useTransactions, the mounted ledger keeps the original scope.
          const [account] = ui.react.useState(world.open.account);
          return account === world.open.account
            ? inventory
            : { ...inventory, ready: false, unavailable: true };
        },
      },
      "lib/inventory-output": {
        outputInventoryReport: (_report: unknown, _action: string, check: () => void) => {
          check();
          world.exports.push(check);
        },
      },
      "lib/inventory-store": {
        adjustmentUndoSupportKey,
        relistProduct: async (_session: unknown, ...args: unknown[]) => {
          world.calls.push(["product back", ...args]);
          return world.productBack();
        },
      },
      "lib/inventory-undo": {
        undoInventoryAdjustment: (_session: unknown, ...args: unknown[]) => {
          world.calls.push(["undo", ...args]);
          return world.undo();
        },
      },
      "lib/ledger-events": { useLedgerRefresh() {} },
      "lib/line-tally": {
        readLineTally: (...args: unknown[]) => {
          world.calls.push(["tally", ...args]);
          return world.tally;
        },
      },
      "lib/primary-theme": {
        usePrimary: () => (world.gold.active ? goldPrimary : standardPrimary),
      },
      "lib/pro": { usePro: () => world.gold },
      "lib/reduced-motion": { getReducedMotion: () => false },
      "lib/seen-before": {
        seenCurrencies: () => world.currencies,
        readCurrencies: async () => world.currencies,
      },
      "lib/transaction-sync": { notifyTransactions() {}, syncTransactions: async () => {} },
      ...named(
        "components/",
        "Button",
        "CalculatorTextInput",
        "ConfirmDialog",
        "EmptyState",
        "EntrySaveBar",
        "LoadingIndicator",
        "LoadingSkeleton",
        "ProductBarcodeScanner",
        "RecordQuestion",
        "SheetSurface",
        "TransactionDates",
        "TransactionEditor",
      ),
      "components/BookLine": {
        BookLine: ({ details, children, ...line }: Record<string, unknown>) =>
          element("BookLine", { ...line, details, children: [children, details] }),
      },
      // What opens over it stands beside its contents, not among them.
      "components/ProtectedModal": {
        ProtectedModal: ({ over, children, ...modal }: Record<string, unknown>) =>
          element("ProtectedModal", {
            ...modal,
            visible: modal.visible !== false && !world.locked,
            children: [world.locked ? null : children, over],
          }),
      },
      "components/BottomSheet": {
        BottomSheet: ({ visible, ...sheet }: Record<string, unknown>) =>
          visible ? element("BottomSheet", sheet) : null,
      },
      "components/FormField": { FormField: "FormField", LTR_INPUT: {} },
      "components/PageSheet": {
        SheetFlatList: "FlatList",
        SheetKeyboardAvoidingView: "KeyboardAvoidingView",
        SheetScrollView: "ScrollView",
      },
      "components/RecordActions": recordBar(locale),
      "components/SearchKeyboardMotion": { SearchKeyboardFrame: "SearchKeyboardFrame" },
      "components/SettingsScreen": {
        ScreenHeader: ({ trailing, ...header }: Record<string, unknown>) =>
          element("ScreenHeader", { ...header, children: trailing }),
      },
      "components/SheetBackdrop": { useSheetMotionPreference: () => true },
      "components/TallyOpened": { TallyReasons: "Reasons" },
      "components/Toast": { queuePendingToast, ToastHost: "ToastHost" },
      "components/inventory/LivePicture": { livePictures: () => () => null },
      ...more,
    },
    /^(app|components)\/|^lib\/(customer-reference|direction|fonts|inventory-pins|product-list|running-bill|tokens|use-[a-z-]+)$/,
    {
      setTimeout: (run: () => void) => {
        const timer = {};
        timers.set(timer, run);
        return timer;
      },
      clearTimeout: (timer: object) => timers.delete(timer),
    },
  );
  return { ui, words, load, timers };
}

/** `inventory` may be changed between two frames, like the shop behind a real page. */
export function stockPage(locale: LocaleCode, world: StockWorld, inventory: Stock, dock = 94) {
  const { ui, words, load, timers } = stockApp(
    locale,
    world,
    inventory,
    named(
      "components/inventory/",
      "BillSheet",
      "CorrectSheet",
      "ProductForm",
      "ReportSheet",
      "SizesSheet",
      "TradeSheet",
    ),
  );
  const home = load("components/inventory/InventoryHome").InventoryHome;
  const screen = load("app/inventory").default;
  const tab = () =>
    ui.render(() => element(home, { header: element("TabHeader", {}), bottomClearance: dock }));
  const all = (type?: string) => nodes(ui.tree).filter((node) => !type || node.type === type);
  const find = (type: string): Record<string, any> | undefined => all(type).at(-1)?.props;
  const byId = (testID: string) =>
    nodes(ui.tree).find((node) => node.props.testID === testID)?.props;

  const page = {
    ui,
    world,
    inventory,
    words,
    render: () => void ui.render(),
    /** The page inside Home's bar, and the same page as a screen of its own. */
    tab,
    standalone: () => ui.render(() => element(screen, {})),
    all,
    /** The topmost one: what opened last stands last. */
    find,
    byId,
    press(testID: string) {
      const control = byId(testID);
      assert.ok(control, testID + " is there");
      assert.ok(!control.disabled, testID + " can be pressed");
      control.onPress();
      page.render();
    },
    /** Two native windows never change places in one frame. This is the moment after. */
    later() {
      const due = [...timers.values()];
      timers.clear();
      due.forEach((run) => run());
      page.render();
    },
    async settle() {
      await settleUI();
      page.render();
    },
    /** Another state of the books, as a sync or another screen makes it. */
    become(rows: InventoryRow[], trades = inventory.book.rows) {
      Object.assign(inventory, inventoryView(rows, trades), { records: rows });
      page.render();
    },
    says: (text: string) => linesIn(ui.tree).includes(plain(text)),
    list: () => find("FlatList")!,
    sheets: () => all("ProtectedModal").map((node) => node.props),
    openProduct(id: string) {
      if (!byId("product-row-" + id)) page.press("inventory-removed");
      page.press("product-row-" + id);
      assert.ok(page.there());
    },
    /** The page of a product is open. */
    there: () => !!byId("product-actions"),
    openHistory(id: string) {
      page.openProduct(id);
      page.press("product-history");
    },
    bar: () => barIn(ui.tree, "product-actions"),
    asked: () => askedIn(ui.tree, locale),
    prompt: () => all("ConfirmDialog").find((node) => node.props.visible)?.props,
    /** One line of the history as it stands now. */
    line(kind: Movement["kind"], id?: string) {
      page.render();
      const node = all("BookLine").find(({ props }) =>
        id
          ? props.testID === `stock-line-${kind}:${id}`
          : props.testID.startsWith(`stock-line-${kind}:`),
      );
      assert.ok(node, kind + " is in the history");
      const reasons = nodes(node).find(({ type }) => type === "Reasons")?.props.reasons ?? [];
      return {
        opens: node.props.opens as "here" | null,
        open: node.props.open as boolean,
        texts: linesIn(node),
        details: node.props.details,
        press: node.props.onPress as () => void,
        reasons: reasons.map((reason: any) => plain(words.recordText(reason))) as string[],
        bar: barIn(node),
      };
    },
    tap(kind: Movement["kind"], id?: string) {
      page.line(kind, id).press();
      page.render();
      return page.line(kind, id);
    },
  };
  return page;
}
export type StockPage = ReturnType<typeof stockPage>;
