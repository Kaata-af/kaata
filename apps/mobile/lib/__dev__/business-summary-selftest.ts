import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  businessSummary,
  collections,
  collectionTrend,
  monthlyPoints,
  summaryRange,
} from "../business-summary";
import { summaryCopy } from "../business-summary-copy";
import { profitCopy } from "../profit-copy";
import { calendarDay, shiftLocalDay } from "../tally-date-filter";
import { transactionDay } from "../transaction-view";
import { Mutex } from "../util/mutex";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

// Run the actual Summary and Transactions reads against a multi-book SQLite
// replica. Native dependencies are replaced, not the filters or calculations.
async function run() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT,legacy_currency TEXT,archived_at INTEGER,registered_with_server_at INTEGER);
 CREATE TABLE users(id TEXT PRIMARY KEY,display_name TEXT);
 CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
 CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn NUMERIC,currency TEXT,created_at INTEGER,deleted_at INTEGER,is_deleted INTEGER DEFAULT 0,settled_at INTEGER,disputed_at INTEGER,transfer_id TEXT,transfer_side TEXT,receipt_method TEXT);
 ALTER TABLE entries ADD COLUMN hawala_id TEXT;
 CREATE TABLE tab_links(tab_id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,last_synced_at INTEGER,last_error TEXT,closed_at INTEGER,history_order TEXT);
 CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT,kind TEXT,status TEXT,local_pending INTEGER DEFAULT 0,local_action_pending INTEGER DEFAULT 0,direction TEXT,occurred_at INTEGER,amount_minor INTEGER,receipt_method TEXT,voided_by_entry_id TEXT);
 CREATE TABLE book_inventory(vault_id TEXT,kind TEXT,id TEXT,pending TEXT,confirmed TEXT,account_id TEXT);
 CREATE TABLE book_transactions(vault_id TEXT,id TEXT,account_id TEXT,confirmed TEXT,pending TEXT,sending TEXT,problem TEXT);
 CREATE TABLE book_cashbook(vault_id TEXT,kind TEXT,id TEXT,account_id TEXT,confirmed TEXT,pending TEXT,sending TEXT,problem TEXT);
 CREATE TABLE book_hawala_cash(vault_id TEXT,id TEXT,number TEXT,currency TEXT,amount_minor INTEGER,occurred_at_ms INTEGER,cash_in INTEGER,cash_out INTEGER,cash_in_minor INTEGER,cash_out_minor INTEGER);
 CREATE TABLE hawala_journal(vault_id TEXT,id TEXT,revision INTEGER,record TEXT);
 CREATE TABLE hawala_outbox(vault_id TEXT,id TEXT,input TEXT,status TEXT,deferred INTEGER DEFAULT 0);
 ALTER TABLE entries ADD COLUMN field_hlcs TEXT;
 ALTER TABLE tab_entries ADD COLUMN removal_state TEXT;
 INSERT INTO users VALUES('p','Farid');`);
  const a = randomUUID(),
    b = randomUUID(),
    limited = randomUUID(),
    revoked = randomUUID(),
    denied = randomUUID(),
    restricted = randomUUID(),
    missing = randomUUID();
  let active = a;
  let gold = true;
  let member = false;
  let costsDenied = false;
  const session = { jwt: "jwt", bindingVersion: 1, accountId: randomUUID() };
  const books = [a, b, limited, revoked, denied, restricted];
  const now = new Date(2026, 11, 16, 12, 3).getTime();
  const range = summaryRange("today", now, "gregorian");
  for (const id of books) {
    sql.prepare("INSERT INTO vaults VALUES(?,'USD','AFN',NULL,1)").run(id);
    sql.prepare("INSERT INTO relationships VALUES(?,?,'p',NULL)").run(id, id);
  }
  const add = (
    id: string,
    amount: number,
    method: string | null,
    day = now,
    vault = a,
    currency: string | null = null,
  ) => {
    sql
      .prepare(
        "INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,receipt_method,created_at,currency) VALUES(?,?,?,'payment',?,?,?,?)",
      )
      .run(id, vault, vault, amount, method, day, currency);
  };
  add("pre-link", 12.19, "cash", range.start);
  add("settled", 1.02, "bank");
  add("legacy", 500, null);
  add("other", 420, "other");
  add("transfer", 1000, "bank");
  add("hawala", 2500, null);
  add("deleted", 50, "cash");
  add("stock", 600, "cash");
  add("gave", 79, "cash");
  add("disputed", 22, "cash");
  add("previous", 100, "cash", range.start - 1);
  add("tomorrow", 300, "cash", range.end);
  add("other-book", 28.2, "bank", now, b);
  add("usd", 10, "cash", now, a, "USD");
  add("metal", 50, "cash", now, a, "XAU");
  add("gold-mg", 107.25, "cash", now, a, "AUM");
  add("silver-mg", 108, "bank", now, a, "AGM");
  for (const vault of books.slice(2)) add(vault, 10000, "bank", now, vault);
  sql.exec(`UPDATE entries SET transfer_id='move' WHERE id='transfer';
 UPDATE entries SET hawala_id='hawala' WHERE id='hawala';
 UPDATE entries SET type='debt' WHERE id='gave';
 UPDATE entries SET settled_at=123 WHERE id='settled';
 UPDATE entries SET deleted_at=1 WHERE id='deleted';
 UPDATE entries SET disputed_at=1 WHERE id='disputed'`);
  sql
    .prepare("INSERT INTO book_inventory VALUES(?,'private','stock',NULL,?,'')")
    .run(a, JSON.stringify({ stock: [{ qty_milli: 1 }] }));
  sql.prepare("INSERT INTO tab_links VALUES('old',?,?,'a','AFN',123,NULL,1000,'1')").run(a, a);
  sql.prepare("INSERT INTO tab_links VALUES('current',?,?,'b','AFN',124,NULL,NULL,'2')").run(a, a);
  const shared = (id: string, tab: string, status: string, direction: string, kind = "entry") => {
    sql
      .prepare(
        "INSERT INTO tab_entries(id,tab_id,kind,status,direction,occurred_at,amount_minor,receipt_method) VALUES(?,?,?,?,?,?,125,'cash')",
      )
      .run(id, tab, kind, status, direction, now);
  };
  shared("historical", "old", "accepted", "b_to_a");
  shared("current", "current", "recorded", "a_to_b");
  shared("wrong-direction", "current", "accepted", "b_to_a");
  shared("carry", "current", "accepted", "a_to_b", "opening");
  shared("void", "current", "accepted", "a_to_b", "void");
  shared("voided", "current", "accepted", "a_to_b");
  shared("rejected", "current", "disputed", "a_to_b");
  shared("pending", "current", "pending", "a_to_b");
  shared("awaiting", "current", "accepted", "a_to_b");
  shared("queued", "current", "recorded", "a_to_b");
  sql.exec(`UPDATE tab_entries SET local_action_pending=1 WHERE id='awaiting';
 UPDATE tab_entries SET local_pending=1 WHERE id='queued';
 UPDATE tab_entries SET voided_by_entry_id='void' WHERE id='voided'`);
  for (const [vault, kind, value, owner] of [
    [a, "sale", 321, ""],
    [a, "expense", 110, ""],
    [b, "sale", 100, ""],
    [b, "sale", 999, "unrelated"],
  ] as const) {
    const id = randomUUID();
    const record = JSON.stringify({
      id,
      mutation_id: randomUUID(),
      revision: 0,
      kind,
      date: transactionDay(now),
      currency: "AFN",
      amount_minor: value,
      deleted: false,
      category: "",
      note: "",
    });
    sql
      .prepare("INSERT INTO book_transactions VALUES(?,?,?,NULL,?,NULL,NULL)")
      .run(vault, id, owner, record);
  }
  const db = {
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args),
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args),
  };
  const guard = async (s: typeof session, work: () => Promise<unknown>) => {
    assert.equal(s, session);
    return work();
  };
  const store = compileUI("../transaction-store", {
    "./pro": { hasGold: () => gold },
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./transaction-access": require("../transaction-access"),
    "./inventory-access": require("../inventory-access"),
    "expo-crypto": { randomUUID },
    "./auth": { applyForUnchangedLocalSession: guard, applyForCurrentSession: guard },
    "./db-tx": {
      getDb: async () => db,
      isLimitedVault: (v: string) => v === limited,
      getActiveVaultIdSyncMaybe: () => active,
      getAppMetaInTx: async (_: unknown, key: string) =>
        key === "account_id"
          ? session.accountId
          : key === "book_transactions_denied:" + denied + ":" + session.accountId
            ? "1"
            : costsDenied && key === "book_transaction_costs:" + a + ":" + session.accountId
              ? "0"
              : null,
    },
    "./projection": { applyEventMutex: new Mutex() },
    "./transaction-model": require("../transaction-model"),
    "./limited-access": { restrictedVisibility: (v: unknown) => !!v },
    "./tally-note-policy": {
      readCurrentTallyNoteRole: async (_: unknown, v: string) =>
        v === revoked ? null : v === restricted ? "clerk" : member && v === b ? "viewer" : "owner",
    },
    "./vault-custom-role-policy": {
      readCachedCustomRole: async (_: unknown, v: string) =>
        v === restricted ? { visibility: { hide_totals: true } } : null,
      customRoleAllowsAction: () => true,
    },
    "./vault-roles": require("../vault-roles"),
  });
  const inventory = new Map<string, unknown[]>();
  let inventoryReads = 0;
  const inventoryStore = {
    readInventoryRows: async (_: unknown, id: string) => {
      inventoryReads++;
      return inventory.get(id) ?? [];
    },
  };
  const profitData = compileUI("../profit-data", {
    "./inventory-store": inventoryStore,
    "./transaction-date": require("../transaction-date"),
  });
  const cashStore = compileUI("../cash-book-store", {
    "./profit-data": profitData,
    "./hawala-queue": { queuedHawalaCash: async () => [] },
    "./hawala-model": require("../hawala-model"),
    "expo-crypto": { randomUUID },
    "./money": require("../money"),
    "./cash-book-model": require("../cash-book-model"),
    "./cash-count": require("../cash-count"),
    "./currency": {},
    "./currency-scope": require("../currency-scope"),
    "./db": {},
    "./db-tx": { getAppMetaInTx: async () => null },
    "./tabs/history": require("../tabs/history"),
    "./transaction-store": store,
    "./tally-date-filter": require("../tally-date-filter"),
    "./transaction-view": require("../transaction-view"),
  });
  const data = compileUI("../business-summary-data", {
    "./pro": { hasGold: () => gold },
    "./business-summary": require("../business-summary"),
    "./cash-book-model": require("../cash-book-model"),
    "./cash-book-store": cashStore,
    "./inventory-model": require("../inventory-model"),
    "./inventory-store": inventoryStore,
    "./profit-data": profitData,
    "./currency": { getEnabledCurrencies: async () => ["AFN"] },
    "./currency-scope": require("../currency-scope"),
    "./db": {
      listActiveVaults: async () => books.map((id) => ({ id, name: id })),
      listLedgerCurrencies: async (id: string) => (id === b ? ["AFN"] : ["AFN", "USD"]),
      listCustomerBalances: async (id: string) => [
        { id: "p", name: "Farid", balance: id === a ? 5 : -3 },
      ],
    },
    "./money": require("../money"),
    "./tabs/history": require("../tabs/history"),
    "./tally-date-filter": require("../tally-date-filter"),
    "./transaction-store": store,
    "./transaction-view": require("../transaction-view"),
  }) as typeof import("../business-summary-data");
  const scope = { allowed: new Set([a, b, missing]), stale: false };
  const read = () => data.readBusinessSummary(session, a, "AFN", now, "gregorian", scope, "all");
  const readSingle = () => data.readBusinessSummary(session, a, "AFN", now, "gregorian", scope);
  gold = false;
  await assert.rejects(read, store.TransactionAccessError);
  const plan = await data.readBusinessSummaryAccess(session, a, scope.allowed, a);
  assert.deepEqual(
    plan.choices.map((book) => book.id),
    [a, b],
  );
  assert.deepEqual(
    plan.books.map((book) => book.id),
    [a],
  );
  assert.equal(inventoryReads, 0, "Refresh planning does not build inventory projections");
  const single = await readSingle();
  assert.equal(inventoryReads, 1, "the free owner's individual dashboard sees retained stock");
  assert.deepEqual(
    single.books.map((book) => book.id),
    [a],
  );
  assert.deepEqual(
    single.choices.map((book) => book.id),
    [a, b],
  );
  member = true;
  const other = await data.readBusinessSummary(session, a, "AFN", now, "gregorian", scope, b);
  assert.deepEqual(other.books[0].transactions, []);
  assert.deepEqual(other.books[0].cashDays, []);
  assert.equal(businessSummary(other.books, "AFN", range).hasTransactionsAccess, false);
  assert.equal(businessSummary(other.books, "AFN", range).total, 2820n);
  gold = true;
  const privateReport = businessSummary((await read()).books, "AFN", range);
  assert.equal(privateReport.transactions.sale, 321n);
  assert.equal(privateReport.partialTransactions, true);
  member = false;
  const result = await read();
  assert.equal(result.incomplete, true);
  assert.deepEqual(
    result.books.map((b) => b.id),
    [a, b],
  );
  const offline = await data.readBusinessSummary(
    session,
    a,
    "AFN",
    now,
    "gregorian",
    {
      allowed: null,
      stale: true,
    },
    "all",
  );
  assert.deepEqual(
    offline.books.map((b) => b.id),
    [a, b],
  );
  const report = businessSummary(result.books, "AFN", range);
  assert.equal(report.total, 4391n);
  assert.deepEqual(
    collectionTrend(report, range, "today").map((p) => p.total),
    [1219n, 0n, 0n, 3172n, 0n, 0n],
  );
  const week = summaryRange("last7", now, "gregorian");
  const points = collectionTrend(businessSummary(result.books, "AFN", week), week, "last7");
  assert.equal(points.length, 7);
  assert.deepEqual(
    points.slice(-2).map((p) => p.total),
    [10000n, 4391n],
  );
  const weekReport = businessSummary(result.books, "AFN", week);
  assert.equal(weekReport.businessTrend.length, 7);
  assert.deepEqual(weekReport.businessTrend.slice(-2), [
    { start: shiftLocalDay(now, -1), incoming: 0n, outgoing: 0n },
    { start: range.start, incoming: 421n, outgoing: 110n },
  ]);
  const deniedBook = { ...result.books[1], canAccessTransactions: false };
  const restrictedReport = businessSummary([result.books[0], deniedBook], "AFN", week);
  assert.equal(restrictedReport.partialTransactions, true);
  assert.equal(restrictedReport.businessTrend.at(-1)?.incoming, 321n);
  assert.deepEqual(businessSummary([deniedBook], "AFN", week).businessTrend, []);
  assert.equal(report.count, 5);
  assert.equal(report.cash, 1469n);
  assert.equal(report.bank, 2922n);
  assert.equal(report.pending, 375n);
  assert.equal(report.unclassified, 50000n);
  assert.equal(report.collect, 500n);
  assert.equal(report.pay, 300n);
  assert.equal(report.drawer.received, 1469n);
  assert.equal(report.drawer.lent, 8025n, "cash recorded by a shared counterparty is an outflow");
  assert.equal(report.drawer.books, 2);
  assert.equal(report.drawer.counts, 0);
  assert.equal(report.customers.collect[0].book, a);
  assert.equal(report.customers.pay[0].book, b);
  assert.equal(report.customers.pay[0].value, 300n);
  assert.deepEqual(
    report.breakdown.map(({ collect, pay }) => [collect, pay]),
    [
      [500n, 0n],
      [0n, 300n],
    ],
  );
  assert.deepEqual(report.transactions, { sale: 421n, income: 0n, purchase: 0n, expense: 110n });
  assert.equal(
    report.breakdown[0].total,
    collections(single.books[0].receipts, "AFN", range).total,
  );

  // Exercise the actual summary controls and virtualized receipt drilldown.
  const usd = await data.readBusinessSummary(session, a, "USD", now, "gregorian", scope, "all");
  const hooks = uiHooks();
  let rtl = false;
  let upgrade = "";
  const createScreen = (react: typeof hooks.react, sample = single) =>
    compileUI("../../app/summary", {
      react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": {
        View: "View",
        Text: "Text",
        Pressable: "Pressable",
        FlatList: "FlatList",
        StyleSheet: { create: (s: unknown) => s },
        useWindowDimensions: () => ({ width: 320, fontScale: 1.4 }),
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-router": {
        useRouter: () => ({ push: (path: string) => (upgrade = path) }),
        useLocalSearchParams: () => ({ currency: "USD" }),
      },
      "../lib/pro": { usePro: () => ({ active: gold, ready: true }) },
      "../lib/gold-checkout-intent": {
        goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "summary-intent" } }),
      },
      "../components/FlowComparison": { FlowComparison: "Comparison" },
      "../lib/jalali": require("../jalali"),
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "../components/Button": { Button: "Button" },
      "../components/EmptyState": { EmptyState: "EmptyState" },
      "../components/SettingsScreen": { ScreenHeader: "Header" },
      "../components/CurrencySelector": { CurrencySelector: "Currency" },
      "../components/OptionSheet": { OptionSheet: "Sheet" },
      "../components/ProfitDetails": { ProfitDetails: "Profit" },
      "../lib/profit-copy": require("../profit-copy"),
      "../lib/business-summary": require("../business-summary"),
      "../lib/business-summary-copy": { summaryCopy },
      "../lib/cash-copy": require("../cash-copy"),
      "../lib/bill-book-copy": require("../bill-book-copy"),
      "../lib/inventory-copy": require("../inventory-copy"),
      "../lib/currency": {
        getCurrentCurrencyCode: () => "AFN",
        amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
      },
      "../lib/currency-scope": require("../currency-scope"),
      "../lib/colors": require("../colors"),
      "../lib/tokens": { typography: {}, space: { sm: 8, lg: 16, xxxl: 32 }, TOUCH_MIN: 44 },
      "../lib/format": {
        formatDate: () => "16 Dec",
        formatTime: () => "12:03",
        formatTimestamp: () => "16 Dec",
      },
      "../lib/i18n": { getLocale: () => (rtl ? "fa" : "en"), t: (key: string) => key },
      "../lib/direction": {
        rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: () => ({}),
        useIsRTL: () => rtl,
        ltrIsolate: (v: string) => v,
      },
      "../lib/transaction-copy": require("../transaction-copy"),
      "../lib/transaction-view": require("../transaction-view"),
      "../lib/use-business-summary": {
        useBusinessSummary: (currency: string, book?: string) => ({
          data: {
            ...(currency === "USD"
              ? {
                  ...usd,
                  books: book === "all" ? usd.books : usd.books.filter((v) => v.id === (book ?? a)),
                }
              : book === "all"
                ? result
                : book === b
                  ? other
                  : sample),
            currency,
            incomplete: false,
          },
          active: a,
          now,
          calendar: "gregorian",
        }),
      },
    });
  const screen = createScreen(hooks.react);
  const hidden = uiHooks();
  const hiddenScreen = createScreen(hidden.react);
  assert.equal(
    hidden.render(() => hiddenScreen.DashboardPage({ embedded: true, enabled: false })),
    null,
  );
  hidden.unmount();
  const list = () => nodes(hooks.tree).find((n) => n.type === "FlatList")!.props;
  const control = (id: string) =>
    nodes([list().ListHeaderComponent, list().ListFooterComponent]).find(
      (n) => n.props.testID === id,
    )!.props;
  const total = () => control("summary-total").children;
  const header = jsx("HomePageHeading", {});
  const switched: string[] = [];
  const chart = () => nodes(list().ListHeaderComponent).find((n) => n.props.points)!;
  const dashboard = () => {
    const tree = screen.DashboardPage({
      embedded: true,
      bottomClearance: 92,
      header,
      onSelectKaata: (id: string) => switched.push(id),
    });
    assert.equal(tree.props.children[0], header);
    const content = nodes(tree).find((n) => n.type === "FlatList")!.props.ListHeaderComponent;
    const bars = nodes(content).find((n) => n.props.points)!;
    return jsx("Dashboard", { children: [tree, bars && bars.type(bars.props)] });
  };
  gold = false;
  // An existing link can request a currency, but the tab opens on the active book's currency.
  const routeHooks = uiHooks();
  const routeScreen = createScreen(routeHooks.react);
  const route = routeHooks.render(() => {
    const page = routeScreen.default();
    return page.type(page.props);
  });
  assert.ok(nodes(route).some((n) => n.type === "Header"));
  const routeList = nodes(route).find((n) => n.type === "FlatList")!.props;
  assert.equal(flattenStyle(routeList.contentContainerStyle).paddingBottom, 32);
  assert.equal(routeList.scrollIndicatorInsets, undefined);
  const routeHeader = routeList.ListHeaderComponent;
  assert.equal(nodes(routeHeader).find((n) => n.type === "Currency")!.props.value, "USD");
  assert.ok(!nodes(routeHeader).some((n) => n.props.testID === "summary-all-kaatas"));
  nodes(routeHeader)
    .find((n) => n.type === "Currency")!
    .props.onChange("AFN");
  nodes(routeHeader)
    .find((n) => n.props.testID === "summary-scope")!
    .props.onPress();
  routeHooks.render();
  const sheet = nodes(routeHooks.tree).find((n) => n.type === "Sheet")!.props;
  assert.equal(sheet.visible, true);
  sheet.onSelect(b);
  routeHooks.render();
  const deniedHeader = nodes(routeHooks.tree).find((n) => n.type === "FlatList")!.props
    .ListHeaderComponent;
  assert.equal(
    nodes(deniedHeader).some((n) => n.type === "Currency"),
    false,
    "A dashboard with one currency has no picker",
  );
  assert.ok(
    nodes(deniedHeader).some((n) => n.props.children === `${other.books[0].name} (AFN)`),
    "The dashboard title identifies its sole currency",
  );
  assert.equal(
    nodes(deniedHeader).find((n) => n.props.testID === "summary-total")!.props.children,
    "28.20",
  );
  assert.ok(
    !nodes(deniedHeader).some((n) =>
      [
        "summary-sales",
        "summary-net",
        "sales-chart",
        "summary-bills",
        "summary-cash",
        "summary-inventory",
      ].includes(n.props.testID),
    ),
  );
  routeHooks.unmount();
  hooks.render(dashboard);
  assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, 124);
  assert.equal(list().scrollIndicatorInsets.bottom, 92);
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Header"));
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Sheet"));
  assert.ok(!nodes(list().ListHeaderComponent).some((n) => n.props.testID === "summary-scope"));
  assert.equal(nodes(hooks.tree).filter((n) => n === header).length, 1);
  assert.equal(control("summary-current-kaata").accessibilityState.selected, true);
  assert.equal(control("summary-all-kaatas").accessibilityLabel, "All Kaatas, Kaata Gold");
  assert.equal(
    nodes(list().ListHeaderComponent).find((n) => n.type === "Currency")!.props.value,
    "AFN",
  );
  assert.equal(chart().props.points.length, 7);
  assert.equal(total(), "115.71");
  assert.equal(control("summary-net").children, "2.11");
  assert.equal(control("summary-counted").children, "Not counted");
  assert.equal(control("summary-cash-net").children, "34.44");
  assert.equal(control("summary-customer-" + a + "-p").accessibilityRole, "button");
  assert.equal(control("summary-top-collect").accessibilityState.selected, true);
  control("summary-months").onPress();
  hooks.render();
  assert.equal(chart().props.points.length, 6);
  control("summary-last7").onPress();
  hooks.render();
  assert.equal(chart().props.paired, true);
  control("summary-collections").onPress();
  hooks.render();
  assert.ok(
    !nodes(list().ListHeaderComponent).some(
      (n) => n.props.children === "Cash" || n.props.children === "Bank",
    ),
    "The collections dashboard no longer groups receipts by payment method",
  );
  assert.ok(
    nodes(routeHeader).some(
      (n) => n.props.testID === "summary-today" && n.props.accessibilityState.selected,
    ),
  );
  control("summary-today").onPress();
  hooks.render();
  assert.equal(chart().props.points.length, 6);
  const barControls = () =>
    nodes(hooks.tree).filter((n) => n.props.testID?.startsWith("summary-bar-"));
  assert.equal(barControls().length, 6);
  barControls()[3].props.onPress();
  hooks.render();
  assert.ok(nodes(hooks.tree).some((n) => n.props.children === "AFN 3.52"));
  assert.equal(total(), "15.71");
  control("summary-all-kaatas").onPress();
  hooks.render();
  assert.deepEqual(upgrade, { pathname: "/pro", params: { checkout: "summary-intent" } });
  assert.equal(total(), "15.71");
  gold = true;
  hooks.render();
  control("summary-all-kaatas").onPress();
  hooks.render();
  assert.equal(total(), "43.91");
  assert.equal(control("summary-all-kaatas").accessibilityState.selected, true);
  control("summary-current-kaata").onPress();
  hooks.render();
  assert.equal(total(), "15.71");
  control("summary-all-kaatas").onPress();
  hooks.render();
  gold = false;
  hooks.render();
  assert.equal(total(), "15.71", "expiry drops the combined view");
  gold = true;
  hooks.render();
  assert.equal(list().data.length, 2);
  list().renderItem({ item: list().data[0] }).props.onPress();
  hooks.render();
  assert.equal(list().data.length, 6);
  assert.ok(
    nodes(list().renderItem({ item: list().data[1] })).some((n) => n.props.children === "Farid"),
  );
  control("summary-yesterday").onPress();
  hooks.render();
  assert.equal(total(), "100");
  control("summary-last7").onPress();
  control("summary-sales").onPress();
  hooks.render();
  assert.equal(total(), "143.91");
  assert.ok(nodes(list().ListHeaderComponent).some((n) => n.props.children === "4.21"));
  assert.equal(control("summary-net").children, "3.11");
  assert.equal(chart().props.paired, true);
  assert.equal(list().data.length, 0, "repayments are separate from sales");
  assert.equal(barControls().length, 7);
  assert.ok(barControls()[6].props.accessibilityLabel.includes("Expenses AFN 1.10"));
  control("summary-today").onPress();
  hooks.render();
  assert.equal(chart(), undefined, "transactions don't have a time of day");
  assert.equal(control("summary-net").children, "3.11");
  control("summary-last7").onPress();
  control("summary-collections").onPress();
  hooks.render();
  assert.equal(chart().props.paired, false);
  assert.equal(list().data.length, 2);
  control("summary-by-book").onPress();
  hooks.render();
  control("summary-top-pay").onPress();
  hooks.render();
  const foreignCustomer = control("summary-customer-" + b + "-p");
  assert.equal(foreignCustomer.accessibilityRole, "button");
  assert.equal(foreignCustomer.disabled, false);
  foreignCustomer.onPress();
  assert.deepEqual(switched, [b]);
  hooks.render();
  assert.equal(control("summary-all-kaatas").accessibilityState.selected, true);
  assert.ok(
    nodes(list().ListHeaderComponent).some((n) => n.props.children === result.books[1].name),
  );
  rtl = true;
  nodes(list().ListHeaderComponent)
    .find((n) => n.type === "Currency")!
    .props.onChange("USD");
  hooks.render();
  assert.equal(total(), "10");
  assert.equal(control("summary-today").children.props.children, summaryCopy.fa.today);
  assert.equal(control("summary-current-kaata").accessibilityLabel, summaryCopy.fa.currentKaata);
  assert.equal(control("summary-all-kaatas").accessibilityLabel, summaryCopy.fa.allKaatas);
  hooks.unmount();
  assert.equal(collections(usd.books[0].receipts, "USD", range).total, 1000n);
  assert.equal(collections(single.books[0].receipts, "XAU", range).total, 0n);
  assert.equal(collections(single.books[0].receipts, "AUM", range).total, 0n);
  assert.equal(collections(single.books[0].receipts, "AGM", range).total, 0n);
  assert.equal(
    businessSummary(result.books, "AFN", summaryRange("yesterday", now, "gregorian")).total,
    10000n,
  );
  for (const calendar of ["jalali", "qamari", "gregorian"] as const) {
    const month = summaryRange("month", now, calendar);
    assert.equal(calendarDay(month.start, calendar).day, 1);
    assert.equal(month.end, range.end);
    assert.equal(summaryRange("last7", now, calendar).start, shiftLocalDay(now, -6));
    const six = summaryRange("months", now, calendar);
    const grouped = monthlyPoints(
      businessSummary(result.books, "AFN", six).businessTrend,
      calendar,
    );
    assert.equal(grouped.length, 6);
    assert.ok(grouped.every((point) => calendarDay(point.start, calendar).day === 1));
    assert.deepEqual(
      grouped.map((point) => point.incoming),
      [0n, 0n, 0n, 0n, 0n, 421n],
    );
  }
  // A partially paid stock bill is one sale and contributes only the paid
  // portion to cash. A blocked posting, even a linked one, contributes nothing.
  const product_id = randomUUID();
  const product = {
    kind: "product",
    id: product_id,
    name: "Rice",
    currency: "AFN",
    opening_milli: 2000,
    low_milli: 1000,
    archived: false,
  };
  inventory.set(a, [product]);
  const line = { product_id, qty_milli: 1000, unit_minor: 600 };
  const billRecord = {
    id: randomUUID(),
    mutation_id: randomUUID(),
    revision: 0,
    kind: "sale",
    date: transactionDay(now),
    currency: "AFN",
    amount_minor: 500,
    payment_method: "cash",
    category: "",
    note: "",
    deleted: false,
    stock: [line],
    bill: {
      customer: "Mina",
      customer_id: randomUUID(),
      relationship_id: randomUUID(),
      entry_id: randomUUID(),
      items: [{ ...line, name: "Rice" }],
      paid_minor: 125,
      discount_minor: 100,
    },
  };
  const insertDraft = sql.prepare("INSERT INTO book_transactions VALUES(?,?,'',NULL,?,NULL,?)");
  insertDraft.run(a, billRecord.id, JSON.stringify(billRecord), null);
  const blockedId = randomUUID();
  insertDraft.run(a, blockedId, JSON.stringify({ ...billRecord, id: blockedId }), "blocked");
  const deferred = {
    ...billRecord,
    id: randomUUID(),
    posting: {
      type: "entry_created",
      entry: billRecord.bill.entry_id,
      relationship: billRecord.bill.relationship_id,
      hlc: { pms: now, l: 1, did: randomUUID() },
      recorded: now,
      deferred: true,
    },
  };
  insertDraft.run(a, deferred.id, JSON.stringify(deferred), null);
  const countId = "AFN-" + transactionDay(now);
  sql.prepare("INSERT INTO book_cashbook VALUES(?,'day',?,'',NULL,?,NULL,NULL)").run(
    a,
    countId,
    JSON.stringify({
      kind: "day",
      id: countId,
      mutation_id: randomUUID(),
      revision: 0,
      opening_minor: 100,
      counted_minor: 0,
    }),
  );
  const exchangeId = randomUUID();
  sql.prepare("INSERT INTO book_cashbook VALUES(?,'exchange',?,'',?,NULL,NULL,NULL)").run(
    a,
    exchangeId,
    JSON.stringify({
      kind: "exchange",
      id: exchangeId,
      mutation_id: randomUUID(),
      revision: 1,
      from_currency: "USD",
      to_currency: "AFN",
      from_minor: 20000,
      to_minor: 650000,
      date: transactionDay(now),
      note: "Market",
      voided: false,
    }),
  );
  const loaded = await readSingle();
  const withBill = businessSummary(loaded.books, "AFN", range, true);
  assert.equal(withBill.review, true);
  assert.equal(withBill.bills.rows.length, 1);
  assert.equal(withBill.bills.total, 500n);
  assert.equal(withBill.bills.paid, 125n);
  assert.equal(withBill.bills.due, 375n);
  assert.equal(withBill.drawer.income, 125n);
  assert.equal(withBill.drawer.exchangeIn, 650000n);
  assert.equal(withBill.drawer.exchangeOut, 0n);
  assert.equal(withBill.cashTrend[0].incoming, withBill.drawer.received + withBill.drawer.income + 650000n);
  assert.equal(withBill.drawer.counted, 0n);
  assert.equal(withBill.drawer.counts, 1);
  assert.equal(withBill.transactions.sale, 821n);
  assert.equal(withBill.stock.low, 1);
  assert.equal(withBill.stock.out, 0);
  assert.equal(withBill.stock.products[0].name, "Rice");
  assert.equal(withBill.stock.products[0].value, 1n);
  assert.equal(
    withBill.stock.sales,
    500n,
    "a stock-only bill uses the actual discounted selling price",
  );
  assert.equal(withBill.stock.onHand, null, "missing costs cannot value remaining stock");
  assert.equal(withBill.stock.soldCost, null);
  assert.equal(withBill.profit?.unknownSales, 1);
  assert.equal(withBill.profit?.profit, 211n, "an unknown cost must not look like free stock");
  const free = businessSummary(loaded.books, "AFN", range, false);
  assert.equal(free.stock.products.length, 0);
  assert.equal(free.profit?.profit, 211n, "the profit of the owner's books does not need Gold");
  assert.equal(free.bills.total, 500n);
  const deniedReport = businessSummary(
    loaded.books.map((book) => ({ ...book, canAccessTransactions: false })),
    "AFN",
    range,
    true,
  );
  assert.equal(deniedReport.bills.rows.length, 0);
  assert.equal(deniedReport.drawer.books, 0);
  assert.equal(deniedReport.stock.products.length, 0);
  assert.equal(deniedReport.total, 1571n);
  const dollars = await data.readBusinessSummary(session, a, "USD", now, "gregorian", scope);
  const usdReport = businessSummary(dollars.books, "USD", range, true);
  assert.equal(usdReport.drawer.exchangeOut, 20000n);
  assert.equal(usdReport.transactions.expense + usdReport.transactions.purchase, 0n);
  // When admission is deferred on an edit, all sections must agree on the
  // confirmed version rather than showing a new quantity or cash payment.
  const previous = {
    ...billRecord,
    id: deferred.id,
    revision: 1,
    bill: { ...billRecord.bill, paid_minor: 50 },
  };
  sql
    .prepare("UPDATE book_transactions SET confirmed=?,pending=? WHERE id=?")
    .run(JSON.stringify(previous), JSON.stringify({ ...deferred, revision: 1 }), deferred.id);
  const accepted = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(accepted.bills.paid, 175n);
  assert.equal(accepted.drawer.income, 175n);
  assert.equal(accepted.stock.out, 1);
  assert.equal(accepted.stock.products[0].value, 2n);

  sql.exec("SAVEPOINT stock_example; DELETE FROM book_transactions");
  const priced = { ...product, opening_milli: 10000, cost_minor: 18000 };
  inventory.set(a, [
    priced,
    { ...priced, id: randomUUID(), currency: "USD" },
    { ...priced, id: randomUUID(), archived: true },
  ]);
  const quantity = { product_id, qty_milli: 2000, unit_minor: 30000 };
  const sample = {
    ...billRecord,
    amount_minor: 60000,
    stock: [quantity],
    bill: {
      customer: "Rashid",
      items: [{ name: "Rice", ...quantity }],
      discount_minor: 0,
      paid_minor: 60000,
    },
  };
  insertDraft.run(a, sample.id, JSON.stringify(sample), null);
  const valued = await readSingle();
  const sales = businessSummary(valued.books, "AFN", range, true);
  assert.equal(sales.stock.available, 1);
  assert.equal(sales.stock.onHand, 144000n, "eight units left at current cost 180");
  assert.equal(sales.stock.soldCost, 36000n, "two units sold at current cost 180");
  assert.equal(sales.stock.soldCostEstimated, true);
  assert.equal(sales.profit?.profit, 24000n);
  assert.equal(sales.profit?.estimated, true);
  assert.equal(sales.stock.sales, 60000n);
  assert.equal(sales.bills.total, 60000n);
  assert.equal(sales.transactions.sale, 60000n, "stock bill is only one sale");
  assert.equal(sales.drawer.income, 60000n);
  sql.exec("SAVEPOINT foreign_stock_sale");
  const foreign = { ...sample, id: randomUUID(), currency: "USD" };
  insertDraft.run(a, foreign.id, JSON.stringify(foreign), null);
  const afterForeignSale = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(afterForeignSale.stock.onHand, 108000n, "six units remain after both sales");
  assert.equal(afterForeignSale.transactions.sale, 60000n, "USD revenue stays out of AFN totals");
  const legacyForeign = await data.readBusinessSummary(session, a, "USD", now, "gregorian", scope);
  const legacy = businessSummary(legacyForeign.books, "USD", range, true);
  assert.equal(legacy.stock.sales, 60000n, "all-stock sales still use the full sale currency");
  assert.equal(legacy.stock.soldCost, null, "catalog AFN cannot stand in for a legacy USD cost");
  assert.equal(legacy.profit?.profit, 0n);
  assert.equal(legacy.profit?.needsRate, true, "a cost in another currency needs a rate");
  sql.exec("ROLLBACK TO foreign_stock_sale; RELEASE foreign_stock_sale");
  assert.equal(
    sales.transactions.purchase + sales.transactions.expense,
    0n,
    "estimated costs never create spending",
  );
  const yesterday = businessSummary(
    valued.books,
    "AFN",
    summaryRange("yesterday", now, "gregorian"),
    true,
  );
  assert.equal(
    yesterday.stock.onHand,
    144000n,
    "current value is independent of the activity filter",
  );
  assert.equal(yesterday.stock.soldCost, 0n);
  assert.equal(businessSummary(valued.books, "USD", range, true).stock.onHand, 0n);
  assert.equal(businessSummary(valued.books, "AFN", range, false).stock.onHand, 0n);
  const view = uiHooks();
  const page = createScreen(view.react, valued);
  const controls = () => {
    const root = view.render(() => page.DashboardPage({ embedded: true }));
    return nodes(nodes(root).find((n) => n.type === "FlatList")!.props.ListHeaderComponent);
  };
  const amounts = () =>
    controls()
      .filter((n) => n.props.testID?.startsWith("summary-stock-"))
      .map((n) => n.props.children);
  assert.deepEqual(amounts(), ["600", "1,440", "360"], "Dari stock section shows all three values");
  assert.equal(controls().find((n) => n.props.testID === "summary-net")?.props.children, "240");
  assert.ok(controls().some((n) => n.props.children === profitCopy.fa.profit));
  assert.equal(controls().find((n) => n.type === "Profit")?.props.profit.cost, 36000n);
  controls().find((n) => n.props.testID === "summary-cash-details")?.props.onPress();
  assert.equal(controls().find((n) => n.props.testID === "summary-cash-exchangeIn")?.props.children, "6,500");
  gold = false;
  assert.deepEqual(amounts(), [], "expiry immediately removes the cost panel");
  gold = true;
  view.unmount();
  inventory.set(a, [{ ...priced, opening_milli: 1000 }]);
  assert.equal(
    businessSummary((await readSingle()).books, "AFN", range, true).stock.onHand,
    null,
    "no negative asset",
  );
  inventory.set(a, [{ ...priced, cost_minor: 0 }]);
  const unknownCost = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(unknownCost.stock.soldCost, null);
  assert.equal(unknownCost.stock.onHand, null);
  const mixed = {
    ...sample,
    amount_minor: 60600,
    bill: {
      ...sample.bill,
      items: [...sample.bill.items, { name: "Bag", qty_milli: 1000, unit_minor: 600 }],
    },
  };
  sql
    .prepare("UPDATE book_transactions SET pending=? WHERE id=?")
    .run(JSON.stringify(mixed), sample.id);
  inventory.set(a, [priced]);
  const mixedReport = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(mixedReport.stock.sales, 0n, "mixed sales cannot be allocated without guessing");
  assert.equal(mixedReport.stock.soldCost, 36000n);
  assert.equal(mixedReport.transactions.sale, 60600n);
  assert.equal(mixedReport.profit?.profit, 24600n, "a typed line counts in full, like a sale without products");
  // The commission of a hawala is income too, also while it waits to be sent.
  const slip = (commission_minor: number, more = {}) =>
    JSON.stringify({ currency: "AFN", occurred_at_ms: now, commission_minor, ...more });
  sql.exec("SAVEPOINT hawala");
  const journal = sql.prepare("INSERT INTO hawala_journal VALUES(?,?,1,?)");
  journal.run(a, "sent", slip(700));
  journal.run(a, "cancelled", slip(5000, { cancelled: true }));
  journal.run(a, "dollars", slip(3000, { currency: "USD" }));
  journal.run(a, "earlier", slip(4000, { occurred_at_ms: range.start - 1 }));
  journal.run(b, "elsewhere", slip(9000));
  const waits = sql.prepare("INSERT INTO hawala_outbox VALUES(?,?,?,?,?)");
  waits.run(a, "waiting", slip(50), "waiting", 0);
  waits.run(a, "refused", slip(6000), "refused", 0);
  waits.run(a, "held", slip(8000), "waiting", 1);
  const hawala = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(hawala.commission, 750n);
  assert.equal(hawala.profit?.profit, 25350n);
  assert.equal(hawala.businessTrend[0].incoming, mixedReport.businessTrend[0].incoming + 750n);
  sql.exec("ROLLBACK TO hawala; RELEASE hawala");

  const dollarsProduct = { ...priced, id: randomUUID(), name: "Tea", currency: "USD" };
  inventory.set(a, [{ ...priced, archived: true, cost_minor: 90000 }, dollarsProduct]);
  const usdLines = [
    { product_id, qty_milli: 1000, unit_minor: 20000, unit_cost_minor: 10000 },
    { product_id: dollarsProduct.id, qty_milli: 2000, unit_minor: 2500, unit_cost_minor: 0 },
  ];
  const pos = {
    ...billRecord,
    id: randomUUID(),
    currency: "USD",
    amount_minor: 25000,
    stock: usdLines,
    bill: {
      ...billRecord.bill,
      discount_minor: 0,
      paid_minor: 20000,
      items: usdLines.map(({ product_id, qty_milli, unit_minor }, i) => ({
        product_id,
        qty_milli,
        unit_minor,
        name: i ? dollarsProduct.name : product.name,
      })),
    },
  };
  insertDraft.run(a, pos.id, JSON.stringify(pos), null);
  const purchase = {
    id: randomUUID(), mutation_id: randomUUID(), revision: 1, date: pos.date,
    currency: "USD", kind: "purchase", payment_method: "cash", amount_minor: 800,
    deleted: false, category: "", note: "",
  };
  sql.prepare("INSERT INTO book_transactions VALUES(?,?,'',?,?,NULL,'conflict')").run(
    a, purchase.id, JSON.stringify(purchase),
    JSON.stringify({ ...purchase, mutation_id: randomUUID(), amount_minor: 1000 }),
  );
  const readUSD = () => data.readBusinessSummary(session, a, "USD", now, "gregorian", scope);
  const usdSummary = await readUSD();
  const mixedCurrencies = businessSummary(usdSummary.books, "USD", range, true);
  assert.equal(mixedCurrencies.transactions.sale, 25000n);
  assert.equal(mixedCurrencies.transactions.purchase, 800n, "only the accepted purchase contributes");
  assert.equal(mixedCurrencies.review, true);
  assert.equal(mixedCurrencies.drawer.income, 20000n);
  assert.equal(mixedCurrencies.drawer.spent, 800n);
  assert.equal(mixedCurrencies.drawer.exchangeOut, 20000n);
  assert.equal(mixedCurrencies.bills.due, 5000n);
  assert.equal(mixedCurrencies.stock.sales, 25000n);
  assert.equal(mixedCurrencies.stock.soldCost, 10000n, "settlement snapshots survive catalog changes");
  assert.equal(mixedCurrencies.profit?.profit, 14200n, "sales, less their cost and the purchase");
  assert.equal(mixedCurrencies.profit?.estimated, false);
  assert.deepEqual(mixedCurrencies.stock.products.map(({ name }) => name), ["Rice", "Tea"]);
  assert.equal(
    businessSummary(usdSummary.books.map((book) => ({ ...book, costs: null })), "USD", range, true).profit,
    null, "inventory write snapshots do not bypass read permissions",
  );
  const beforeDenied = inventoryReads;
  costsDenied = true;
  const deniedCosts = await readUSD();
  assert.equal(inventoryReads, beforeDenied, "a fresh cost denial prevents the catalog read");
  assert.equal(deniedCosts.books[0].stock, undefined);
  const deniedCash = businessSummary(deniedCosts.books, "USD", range, true);
  assert.equal(deniedCash.transactions.sale, 25000n);
  assert.equal(deniedCash.drawer.income, 20000n);
  assert.equal(deniedCash.profit, null);
  costsDenied = false;
  sql.exec("ROLLBACK TO stock_example; RELEASE stock_example");
  inventory.set(a, [product]);
  sql.exec("UPDATE tab_links SET last_synced_at=NULL WHERE tab_id='old'");
  assert.equal(businessSummary((await read()).books, "AFN", range).missing, true);
  assert.equal((await readSingle()).books[0].missing, true);
  const partial = await readSingle();
  partial.books[0].transactions = [];
  partial.books[0].receipts = [];
  const local = uiHooks();
  const localPage = createScreen(local.react, partial);
  const partialHeader = nodes(local.render(() => localPage.DashboardPage({ embedded: true }))).find(
    (n) => n.type === "FlatList",
  )!.props.ListHeaderComponent;
  const elements = nodes(partialHeader);
  assert.equal(
    elements.find((n) => n.props.testID === "summary-net")?.props.children,
    "0",
    "a missing shared tally does not hide local sales",
  );
  assert.ok(elements.some((n) => n.props.children === summaryCopy.fa.knownBalances));
  assert.ok(elements.some((n) => n.props.testID === "summary-top-customers"));
  assert.ok(!elements.some((n) => n.props.children === summaryCopy.fa.syncing));
  local.unmount();
  scope.allowed.delete(b);
  assert.deepEqual(
    (await read()).books.map((b) => b.id),
    [a],
  );
  scope.allowed.delete(a);
  await assert.rejects(read, store.TransactionAccessError);
  await assert.rejects(readSingle, store.TransactionAccessError);
  scope.allowed.add(a);
  active = b;
  await assert.rejects(readSingle, store.TransactionAccessError);
  for (const copy of Object.values(summaryCopy)) {
    assert.ok(copy.count(1));
    assert.ok(copy.count(2));
    assert.ok(copy.title && copy.pending && copy.unclassified && copy.missing);
  }
  sql.close();
  console.log("business summary: receipts, periods, scopes, privacy and sync checks passed");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
