import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { businessSummary, collections, collectionTrend, summaryRange } from "../business-summary";
import { summaryCopy } from "../business-summary-copy";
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
 CREATE TABLE tab_links(tab_id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,last_synced_at INTEGER,last_error TEXT,closed_at INTEGER,history_order TEXT);
 CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT,kind TEXT,status TEXT,local_pending INTEGER DEFAULT 0,local_action_pending INTEGER DEFAULT 0,direction TEXT,occurred_at INTEGER,amount_minor INTEGER,receipt_method TEXT,voided_by_entry_id TEXT);
 CREATE TABLE book_inventory(vault_id TEXT,kind TEXT,id TEXT,pending TEXT,confirmed TEXT,account_id TEXT);
 CREATE TABLE book_transactions(vault_id TEXT,id TEXT,account_id TEXT,confirmed TEXT,pending TEXT,sending TEXT,problem TEXT);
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
  const data = compileUI("../business-summary-data", {
    "./pro": { hasGold: () => gold },
    "./business-summary": require("../business-summary"),
    "./currency": { getEnabledCurrencies: async () => ["AFN"] },
    "./currency-scope": require("../currency-scope"),
    "./db": {
      listActiveVaults: async () => books.map((id) => ({ id, name: id })),
      listLedgerCurrencies: async () => ["AFN", "USD"],
      listAllPeopleForSearch: async (id: string, currency: string) => [
        { id: "p", currency, balance: id === a ? 5 : -3 },
      ],
    },
    "./multi-currency-view": require("../multi-currency-view"),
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
  const single = await readSingle();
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
  const hooks = uiHooks();
  let rtl = false;
  let upgrade = "";
  const createScreen = (react: typeof hooks.react) =>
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
      "../components/FlowComparison": { FlowComparison: "Comparison" },
      "../lib/jalali": require("../jalali"),
      "../lib/tally-date-filter": require("../tally-date-filter"),
      "../components/Button": { Button: "Button" },
      "../components/EmptyState": { EmptyState: "EmptyState" },
      "../components/SettingsScreen": { ScreenHeader: "Header" },
      "../components/CurrencySelector": { CurrencySelector: "Currency" },
      "../components/OptionSheet": { OptionSheet: "Sheet" },
      "../lib/business-summary": require("../business-summary"),
      "../lib/business-summary-copy": { summaryCopy },
      "../lib/currency": { getCurrentCurrencyCode: () => "AFN" },
      "../lib/currency-scope": require("../currency-scope"),
      "../lib/colors": require("../colors"),
      "../lib/tokens": { typography: {}, space: { xxxl: 32 }, TOUCH_MIN: 44 },
      "../lib/format": {
        formatDate: () => "16 Dec",
        formatTime: () => "12:03",
        formatTimestamp: () => "16 Dec",
      },
      "../lib/i18n": { getLocale: () => (rtl ? "fa" : "en"), t: (key: string) => key },
      "../lib/direction": {
        rowDir: () => ({}),
        textDir: () => ({}),
        useIsRTL: () => rtl,
        ltrIsolate: (v: string) => v,
      },
      "../lib/transaction-copy": require("../transaction-copy"),
      "../lib/transaction-view": require("../transaction-view"),
      "../lib/use-business-summary": {
        useBusinessSummary: (currency: string, book?: string) => ({
          data: {
            ...(book === "all" ? result : book === b ? other : single),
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
  const list = () => nodes(hooks.tree).find((n) => n.type === "FlatList")!.props;
  const control = (id: string) =>
    nodes([list().ListHeaderComponent, list().ListFooterComponent]).find(
      (n) => n.props.testID === id,
    )!.props;
  const total = () => control("summary-total").children;
  const sheet = () => nodes(hooks.tree).find((n) => n.type === "Sheet")!.props;
  const chart = () => nodes(list().ListHeaderComponent).find((n) => n.props.points)!;
  const dashboard = () => {
    const tree = screen.DashboardPage({ embedded: true, bottomClearance: 92 });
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
  routeHooks.unmount();
  hooks.render(dashboard);
  assert.equal(flattenStyle(list().contentContainerStyle).paddingBottom, 124);
  assert.equal(list().scrollIndicatorInsets.bottom, 92);
  assert.ok(!nodes(hooks.tree).some((n) => n.type === "Header"));
  assert.equal(
    nodes(list().ListHeaderComponent).find((n) => n.type === "Currency")!.props.value,
    "AFN",
  );
  assert.equal(chart().props.points.length, 7);
  assert.equal(total(), "115.71");
  assert.equal(control("summary-net").children, "2.11");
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
  control("summary-scope").onPress();
  hooks.render();
  assert.equal(sheet().visible, true);
  sheet().onSelect("all");
  hooks.render();
  assert.equal(upgrade, "/pro");
  assert.equal(total(), "15.71");
  sheet().onSelect(b);
  hooks.render();
  assert.equal(total(), "28.20");
  assert.ok(
    !nodes(list().ListHeaderComponent).some((n) =>
      ["summary-sales", "summary-net", "sales-chart"].includes(n.props.testID),
    ),
  );
  gold = true;
  hooks.render();
  sheet().onSelect("all");
  hooks.render();
  assert.equal(total(), "43.91");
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
  assert.ok(barControls()[6].props.accessibilityLabel.includes("Money out AFN 1.10"));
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
  hooks.unmount();
  assert.equal(collections(single.books[0].receipts, "USD", range).total, 1000n);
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
  }
  sql.exec("UPDATE tab_links SET last_synced_at=NULL WHERE tab_id='old'");
  assert.equal(businessSummary((await read()).books, "AFN", range).missing, true);
  assert.equal((await readSingle()).books[0].missing, true);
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
