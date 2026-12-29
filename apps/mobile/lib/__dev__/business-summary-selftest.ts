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
import {
  faDigits,
  formatCalendarDate,
  getQamariOffsetDays,
  setQamariOffsetDays,
} from "../jalali";
import { calendarDay, shiftLocalDay } from "../tally-date-filter";
import { transactionCopy } from "../transaction-copy";
import { transactionDay } from "../transaction-view";
import { Mutex } from "../util/mutex";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

function checkYearCalendars() {
  const zone = process.env.TZ;
  const offset = getQamariOffsetDays();
  try {
    process.env.TZ = "Asia/Kabul";
    setQamariOffsetDays(0);
    // Known leap years, midnight in Kabul. Test the complete final day and
    // the first millisecond of the following calendar year.
    for (const [calendar, year, first, next, days] of [
      ["gregorian", 2024, Date.UTC(2023, 11, 31, 19, 30), Date.UTC(2024, 11, 31, 19, 30), 366],
      ["jalali", 1403, Date.UTC(2024, 2, 19, 19, 30), Date.UTC(2025, 2, 20, 19, 30), 366],
      ["qamari", 1445, Date.UTC(2023, 6, 18, 19, 30), Date.UTC(2024, 6, 7, 19, 30), 355],
    ] as const) {
      const opening = summaryRange("year", first, calendar);
      const closing = summaryRange("year", next - 1, calendar);
      assert.equal(opening.start, first);
      assert.equal(opening.end, first + 86400000);
      assert.equal(closing.start, first);
      assert.equal(closing.end, first + days * 86400000);
      assert.equal(summaryRange("year", next, calendar).start, next);
      assert.deepEqual(opening.monthStarts, closing.monthStarts);
      for (const range of [opening, closing]) {
        const report = businessSummary([], "AFN", range);
        const payments = collectionTrend(report, range, "year");
        assert.equal(monthlyPoints(report.businessTrend, calendar), report.businessTrend);
        for (const points of [payments, report.businessTrend, report.cashTrend]) {
          assert.equal(points.length, 12);
          points.forEach((point, i) => {
            assert.deepEqual(calendarDay(point.start, calendar), { year, month: i + 1, day: 1, calendar });
            assert.equal(point.future, range === opening && i > 0);
            if (point.future) {
              if ("total" in point) assert.equal(point.total, 0n);
              else assert.equal(point.incoming + point.outgoing, 0n);
            }
          });
        }
      }
    }
    setQamariOffsetDays(1);
    const adjusted = new Date(2023, 6, 18).getTime();
    assert.equal(summaryRange("year", adjusted, "qamari").start, adjusted);
  } finally {
    setQamariOffsetDays(offset);
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
}

// Run the actual Summary and Transactions reads against a multi-book SQLite
// replica. Native dependencies are replaced, not the filters or calculations.
async function run() {
  checkYearCalendars();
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
  class SessionChangedError extends Error {}
  const store = compileUI("../transaction-store", {
    "./deletion-undo-state": require("../deletion-undo-state"),
    "./pro": { hasGold: () => gold },
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./transaction-access": require("../transaction-access"),
    "./inventory-access": require("../inventory-access"),
    "expo-crypto": { randomUUID },
    "./auth": { SessionChangedError, applyForUnchangedLocalSession: guard, applyForCurrentSession: guard },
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
    "./inventory-model": require("../inventory-model"),
    "./inventory-store": inventoryStore,
    "./transaction-date": require("../transaction-date"),
  });
  const cashStore = compileUI("../cash-book-store", {
    "./auth": { SessionChangedError },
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
    "./sale-cost": require("../sale-cost"),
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

  const readYear = async (
    code: string,
    calendar: Parameters<typeof summaryRange>[2] = "gregorian",
    at = now,
  ) => {
    const snapshot = await data.readBusinessSummary(session, a, code, at, calendar, scope, a, true);
    const year = summaryRange("year", at, calendar);
    const summary = businessSummary(snapshot.books, code, year, true);
    const { transactions, drawer, businessTrend, cashTrend } = summary;
    const payments = collectionTrend(summary, year, "year");
    assert.equal(payments.reduce((sum, p) => sum + p.total, 0n), summary.total);
    assert.equal(
      businessTrend.reduce((sum, p) => sum + p.incoming, 0n),
      transactions.sale + transactions.income + summary.commission,
    );
    assert.equal(
      businessTrend.reduce((sum, p) => sum + p.outgoing, 0n),
      transactions.purchase + transactions.expense,
    );
    assert.equal(
      cashTrend.reduce((sum, p) => sum + p.incoming, 0n),
      drawer.received + drawer.income + drawer.exchangeIn,
    );
    assert.equal(
      cashTrend.reduce((sum, p) => sum + p.outgoing, 0n),
      drawer.spent + drawer.lent + drawer.exchangeOut,
    );
    return { summary, payments, snapshot };
  };
  for (const calendar of ["gregorian", "jalali", "qamari"] as const) {
    // Give every month distinct sales in two currencies, including the
    // final day of each month. The next year starts just outside the range.
    const year = summaryRange("year", now, calendar);
    const next = summaryRange("year", shiftLocalDay(year.start, 370), calendar).start;
    const full = summaryRange("year", next - 1, calendar);
    const starts = full.monthStarts!;
    const sales = starts.flatMap((start, i) =>
      ["AFN", "USD"].flatMap((currency, j) =>
        [start, (starts[i + 1] ?? next) - 1].map((day) => ({
          id: randomUUID(), kind: "sale" as const, status: "saved" as const, deleted: false,
          date: transactionDay(day), currency, amount_minor: (i + 1) * (j + 1),
        })),
      ),
    );
    for (const [currency, factor] of [["AFN", 2n], ["USD", 4n]] as const) {
      const book = { ...single.books[0], transactions: sales, commissions: [] };
      const annual = businessSummary([book], currency, full);
      const months = annual.businessTrend.map((point) => point.incoming);
      assert.deepEqual(months, Array.from({ length: 12 }, (_, i) => BigInt(i + 1) * factor));
      assert.equal(annual.transactions.sale, months.reduce((sum, value) => sum + value, 0n));
    }

    sql.exec("SAVEPOINT year_example");
    const first = summaryRange("year", now, calendar).start;
    add("year-start", 1.01, "cash", first);
    add("last-year", 9, "cash", first - 1);
    add("year-usd", 2.03, "bank", first, a, "USD");
    const sale = sql.prepare("INSERT INTO book_transactions VALUES(?,?,'',NULL,?,NULL,NULL)");
    for (const date of [first - 1, first, range.end]) {
      const id = randomUUID();
      sale.run(a, id, JSON.stringify({
        id, mutation_id: randomUUID(), revision: 0, kind: "sale", date: transactionDay(date),
        currency: "AFN", amount_minor: 303, payment_method: "cash", deleted: false, category: "", note: "",
      }));
    }
    const { summary, payments } = await readYear("AFN", calendar);
    assert.equal(summary.total, 1571n + 10000n + 101n);
    assert.equal(summary.pending, 375n);
    assert.equal(summary.transactions.sale, 321n + 303n);
    assert.equal(summary.businessTrend[0].incoming, 303n);
    assert.equal(summary.cashTrend[0].incoming, 404n);
    assert.equal(payments[0].total, 101n);
    const dollars = await readYear("USD", calendar);
    assert.equal(dollars.summary.total, 1203n);
    assert.equal(dollars.payments[0].total, 203n);
    assert.equal(dollars.summary.transactions.sale, 0n);

    // A correction changes the original month, even in a snapshot that
    // reaches into the prior year to supply the six-month chart.
    sql.exec("UPDATE entries SET amount_afn=4.05 WHERE id='year-start'");
    const opening = await readYear("AFN", calendar, first);
    assert.equal(opening.summary.total, 405n);
    assert.equal(opening.payments[0].total, 405n);
    assert.equal(opening.summary.transactions.sale, 303n);
    assert.equal(opening.summary.cashTrend[0].incoming, 708n);
    assert.equal(
      businessSummary(opening.snapshot.books, "AFN", summaryRange("months", first, calendar)).total,
      1305n,
    );
    sql.exec("ROLLBACK TO year_example; RELEASE year_example");
  }

  // Exercise the actual summary controls and virtualized receipt drilldown.
  const usd = await data.readBusinessSummary(session, a, "USD", now, "gregorian", scope, "all");
  const hooks = uiHooks();
  let rtl = false;
  let upgrade = "";
  let language: "fa" | "ps" = "fa";
  let screenCalendar: Parameters<typeof summaryRange>[2] = "gregorian";
  let screenSize = { width: 320, height: 640, fontScale: 1.4 };
  // While this is on, the phone is still reading what somebody just chose.
  let reading = false;
  // The currency whose figures the phone still has.
  let held: string | undefined;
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
        useWindowDimensions: () => screenSize,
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
      "../lib/tokens": { typography: {}, space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxxl: 32 }, TOUCH_MIN: 44 },
      "../lib/format": {
        formatDate: () => "16 Dec",
        formatTime: () => "12:03",
        formatTimestamp: () => "16 Dec",
      },
      "../lib/i18n": { getLocale: () => (rtl ? language : "en"), t: (key: string) => key },
      "../lib/direction": {
        rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: () => ({}),
        useIsRTL: () => rtl,
        ltrIsolate: (v: string) => v,
      },
      "../lib/transaction-copy": require("../transaction-copy"),
      "../lib/transaction-view": require("../transaction-view"),
      "../lib/use-business-summary": {
        useBusinessSummary: (asked: string, book?: string) => {
          const currency = held ?? asked;
          return {
            data: reading ? null : {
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
            calendar: screenCalendar,
          };
        },
      },
    });
  // "This year": twelve months, those to come drawn as empty places.
  function checkYear() {
    const open = (page: ReturnType<typeof createScreen>, view = uiHooks()) => {
      const draw = () => {
        const tree = page.DashboardPage({ embedded: true });
        const content = nodes(tree).find((n) => n.type === "FlatList")!.props.ListHeaderComponent;
        const bars = nodes(content).find((n) => n.props.points);
        return jsx("Dashboard", { children: [tree, content, bars && bars.type(bars.props)] });
      };
      view.render(draw);
      const all = () => nodes(view.render());
      const get = (id: string) => all().find((n) => n.props.testID === id);
      const starting = (id: string) => all().filter((n) => n.props.testID?.startsWith(id));
      return {
        get,
        starting,
        all,
        press: (id: string) => {
          get(id)!.props.onPress();
          view.render();
        },
        says: (text: string) => all().some((n) => n.props.children === text),
        // The names under the bars, with how they are drawn.
        names: () =>
          all()
            .filter((n) => n.type === "Text" && n.props.maxFontSizeMultiplier === 1.3)
            .map((n) => ({
              name: n.props.children,
              pale: flattenStyle(n.props.style).opacity === 0.5,
            })),
        close: () => view.unmount(),
      };
    };
    const hooks = uiHooks();
    const module = createScreen(hooks.react);
    rtl = false;
    let page = open(module, hooks);
    const row = page
      .starting("summary-")
      .filter(
        (n) => n.props.accessibilityState && "numberOfLines" in (n.props.children?.props ?? {}),
      );
    assert.deepEqual(
      row.map((n) => n.props.testID),
      ["today", "yesterday", "last7", "month", "months", "year"].map((key) => "summary-" + key),
      "the year comes last",
    );
    assert.ok(
      row.every((n) => flattenStyle(n.props.style).flexBasis === "33%"),
      "two rows of three on a small screen with large text",
    );
    assert.equal(page.get("summary-year")!.props.accessibilityLabel, "This year, Year 2026");
    assert.equal(page.get("summary-total")!.props.children, "115.71");

    // The year is still being read: everything stays in its place, without old figures.
    reading = true;
    page.press("summary-year");
    assert.equal(page.get("summary-year")!.props.accessibilityState.selected, true);
    assert.equal(page.get("summary-current-kaata")!.props.accessibilityState.selected, true);
    assert.equal(page.get("summary-total")!.props.children, "…");
    assert.equal(page.get("summary-net")!.props.children, "…");
    assert.equal(
      page.get("summary-collections")!.props.accessibilityLabel,
      summaryCopy.en.received + ", common.loading",
    );
    assert.ok(page.says("Year 2026"));
    assert.ok(page.all().some((n) => n.type === "Comparison" && n.props.incomplete));
    assert.ok(page.all().some((n) => n.props.accessibilityRole === "progressbar"));
    assert.equal(page.starting("summary-empty-").length, 12);
    assert.equal(
      page.starting("summary-bar-").length,
      0,
      "nothing is drawn as zero while it is read",
    );
    const waitingNames = page.names();
    for (const gone of [
      "summary-top-customers",
      "summary-bills",
      "summary-cash",
      "summary-open-transactions",
    ])
      assert.equal(page.get(gone), undefined, gone + " would show old figures");
    assert.ok(!page.all().some((n) => n.props.children === "Farid"));
    assert.ok(!page.all().some((n) => n.type === "LoadingSkeleton"));

    reading = false;
    assert.equal(page.get("summary-total")!.props.children, "115.71");
    assert.equal(page.get("summary-net")!.props.children, "2.11");
    assert.equal(page.starting("summary-bar-").length, 12, "in December every month has come");
    assert.equal(page.starting("summary-empty-").length, 0);
    assert.deepEqual(page.names(), waitingNames, "the names stay where they were");
    assert.deepEqual(
      waitingNames.map((n) => n.name),
      ["Jan", "Mar", "May", "Jul", "Sep", "Nov"],
    );
    const december = page.get("summary-bar-11")!.props;
    assert.ok(december.accessibilityLabel.startsWith("Dec, "));
    assert.ok(december.accessibilityLabel.includes("AFN 3.21"));
    assert.equal(december.accessibilityState.selected, true, "the largest month is open at first");
    page.press("summary-bar-2");
    assert.ok(page.says("Mar"));
    assert.ok(page.says("↓ 0"), "a month without sales says so");

    // Another currency is read again too. Until then nothing of the old one is shown.
    const selector = () => page.all().find((n) => n.type === "Currency")!.props;
    held = "AFN";
    selector().onChange("USD");
    assert.equal(selector().value, "USD");
    assert.equal(page.get("summary-total")!.props.children, "…");
    assert.ok(!page.all().some((n) => /AFN|115\.71/.test(String(n.props.children))));
    assert.equal(page.starting("summary-empty-").length, 12);
    held = undefined;
    assert.equal(page.get("summary-total")!.props.children, "10");
    page.close();

    // Leaving and coming back, also through another Kaata, which opens a new page.
    const again = uiHooks();
    Object.assign(hooks.react, again.react);
    page = open(module, again);
    assert.equal(page.get("summary-year")!.props.accessibilityState.selected, true);

    // 16 December 2026 is 25 Qaws 1405, and 6 Rajab 1448.
    for (const [calendar, year, passed, names] of [
      ["jalali", "1405", 9, ["Hamal", "Saratan", "Mizan", "Jadi"]],
      ["qamari", "1448", 7, ["Muharram", "Rabi al-Thani", "Rajab", "Shawwal"]],
    ] as const) {
      screenCalendar = calendar;
      assert.ok(page.says("Year " + year));
      assert.equal(page.starting("summary-bar-").length, passed);
      assert.equal(page.starting("summary-empty-").length, 12 - passed);
      assert.ok(
        page
          .starting("summary-empty-")
          .every((n) => n.props.importantForAccessibility === "no-hide-descendants"),
      );
      assert.deepEqual(
        page.names(),
        names.map((name, i) => ({ name, pale: i * 3 >= passed })),
      );
    }

    // Every language, both usual calendars: all twelve names where they fit.
    screenSize = { width: 800, height: 1200, fontScale: 1 };
    for (const [locale, words] of Object.entries(summaryCopy)) {
      rtl = locale !== "en";
      if (locale !== "en") language = locale as "fa" | "ps";
      assert.ok(words.year);
      for (const calendar of ["jalali", "gregorian"] as const) {
        screenCalendar = calendar;
        const year = calendar === "jalali" ? "1405" : "2026";
        const shown = locale === "en" ? year : faDigits(year);
        assert.ok(words.yearName(shown).includes(shown));
        assert.ok(page.says(words.yearName(shown)));
        assert.equal(
          page.get("summary-year")!.props.accessibilityLabel,
          words.year + ", " + words.yearName(shown),
        );
        const names = page.names().map((n) => n.name);
        assert.equal(new Set(names).size, 12);
        assert.equal(
          names[0],
          formatCalendarDate(
            summaryRange("year", now, calendar).start,
            locale as "en",
            calendar,
          ).split(" ")[1],
        );
      }
    }
    // Dari fits all six periods in one row on an ordinary small phone.
    language = "fa";
    screenSize = { width: 360, height: 740, fontScale: 1 };
    assert.notEqual(flattenStyle(page.get("summary-year")!.props.style).flexBasis, "33%");
    screenSize = { width: 320, height: 640, fontScale: 1 };
    assert.equal(flattenStyle(page.get("summary-year")!.props.style).flexBasis, "33%");
    page.close();

    // A kaata without anything: the year has its name, and one sentence instead of zeros.
    rtl = false;
    screenCalendar = "jalali";
    const nothing = structuredClone(single);
    nothing.books[0].receipts = [];
    nothing.books[0].transactions = [];
    const emptyHooks = uiHooks();
    page = open(createScreen(emptyHooks.react, nothing), emptyHooks);
    page.press("summary-year");
    assert.ok(page.says("Year 1405"));
    assert.ok(page.says(summaryCopy.en.noBusiness));
    assert.equal(page.get("sales-chart"), undefined);
    // Billions on a small screen: a line of their own, the same for every month.
    page.close();
    const large = structuredClone(single);
    for (const row of large.books[0].transactions) row.amount_minor = 987_654_321_098_765;
    const largeHooks = uiHooks();
    page = open(createScreen(largeHooks.react, large), largeHooks);
    page.press("summary-year");
    const readout = () => {
      const texts = page
        .all()
        .filter((n) => n.type === "Text" && /^[↓↑] /.test(String(n.props.children)));
      return texts.map((n) => [n.props.numberOfLines, n.props.adjustsFontSizeToFit]);
    };
    assert.ok(page.says("↓ 9,876,543,210,987.65"));
    const before = readout();
    assert.deepEqual(before, [
      [1, true],
      [1, true],
    ]);
    page.press("summary-bar-0");
    assert.deepEqual(
      readout(),
      before,
      "the bars stay where they are when a small month is tapped",
    );

    // A wider phone keeps the month and both sums on one line. That is settled before
    // the sums are known, so the bars don't move when they arrive.
    screenSize = { width: 360, height: 740, fontScale: 1 };
    const lines = () =>
      page
        .all()
        .map((n) => flattenStyle(n.props.style))
        .filter((style) => style?.justifyContent === "space-between" && style.rowGap)
        .map(({ flexWrap, marginTop }) => ({ flexWrap, marginTop }));
    const currentMonth = calendarDay(now, screenCalendar).month - 1;
    page.press("summary-bar-" + currentMonth);
    assert.ok(page.says("↓ 9,876,543,210,987.65"));
    const settled = lines();
    assert.deepEqual(settled, [{ flexWrap: "nowrap", marginTop: 12 }]);
    assert.deepEqual(readout(), before);
    page.press("summary-bar-0");
    assert.deepEqual(lines(), settled);
    reading = true;
    assert.deepEqual(lines(), settled);
    reading = false;
    page.close();

    // Payments but no sales in the last days, sales earlier in the year: the open tab
    // stays, or the page would turn over when the year arrives.
    const earlier = structuredClone(single);
    for (const row of earlier.books[0].transactions) {
      row.date = "2026-05-10";
      row.status = "conflict";
    }
    const earlierHooks = uiHooks();
    page = open(createScreen(earlierHooks.react, earlier), earlierHooks);
    const chosen = () => page.get("summary-sales")!.props.accessibilityState.selected;
    assert.equal(chosen(), false);
    reading = true;
    page.press("summary-year");
    assert.ok(page.get("collections-chart"));
    reading = false;
    assert.equal(chosen(), false);
    assert.ok(page.get("collections-chart"));
    assert.equal(page.get("summary-net")!.props.children, "2.11", "the other tab has its sum");
    page.press("summary-sales");
    assert.ok(page.get("sales-chart"));
    // The year brings along a line that the last days didn't need: below the chart.
    const order = page.all();
    const hint = order.findIndex((n) => n.props.children === transactionCopy.en.reviewHint);
    assert.ok(hint > order.findIndex((n) => n.props.points));
    page.close();

    // The page of its own: the list of kaatas marks the one being read, not all of them.
    const listHooks = uiHooks();
    const list = createScreen(listHooks.react);
    listHooks.render(() => list.DashboardPage());
    const marked = () => nodes(listHooks.render()).find((n) => n.type === "Sheet")!.props;
    assert.equal(marked().selected, a);
    reading = true;
    assert.equal(marked().selected, a);
    marked().onSelect(b);
    assert.equal(marked().selected, b);
    reading = false;
    assert.equal(marked().selected, b);
    listHooks.unmount();
    screenCalendar = "gregorian";
    screenSize = { width: 320, height: 640, fontScale: 1.4 };
    rtl = true;
  }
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
  checkYear();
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
  const bought = { ...sample, kind: "purchase", id: randomUUID(), bill: undefined,
    stock: [{ product_id, qty_milli: 1000, unit_minor: 17000 }] };
  const access = { owner: session.accountId, isOwner: true, canReadInventory: true, canAccessTransactions: true };
  const costs = await profitData.readSaleCosts(db, a, access, [sample, bought], [sample]);
  assert.equal(costs.get(product_id).cost_minor, 17000, "older sales use the first purchase even outside a report");
  assert.equal(await profitData.readSaleCosts(db, a, { ...access, canAccessTransactions: false }, [sample, bought]), null);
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
  const costed = JSON.parse(JSON.stringify(mixed));
  costed.bill.items.at(-1).unit_cost_minor = 450;
  sql.prepare("UPDATE book_transactions SET pending=? WHERE id=?").run(JSON.stringify(costed), sample.id);
  const costedReport = businessSummary((await readSingle()).books, "AFN", range, true);
  assert.equal(costedReport.profit?.profit, 24150n);
  assert.equal(costedReport.stock.soldCost, 36000n, "typed goods never become stock");
  sql.prepare("UPDATE book_transactions SET pending=? WHERE id=?").run(JSON.stringify(mixed), sample.id);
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
  journal.run(a, "future", slip(9000, { occurred_at_ms: range.end }));
  const annual = (await readYear("AFN")).summary;
  assert.equal(annual.commission, 4750n);
  assert.equal(annual.profit?.profit, 29350n);
  assert.equal(annual.stock.soldCost, 36000n);
  assert.equal(annual.bills.total, 60600n);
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
  const corrected = (await readYear("USD")).summary;
  assert.equal(corrected.transactions.purchase, 800n);
  assert.equal(corrected.stock.sales, 25000n);
  assert.equal(corrected.profit?.profit, 14200n);
  assert.equal(corrected.drawer.spent, 800n);
  assert.equal(corrected.review, true);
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
