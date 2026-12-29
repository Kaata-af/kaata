import assert from "node:assert/strict";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { balanceCheckCopy, compareBalances, parseBalanceInput } from "../balance-check";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

for (const s of ["", "1.", "1,", "۰٫", "-1", "+1", "12.345", "0,000", "1 234", "1e4", "1,234.00"]) {
  assert.equal(parseBalanceInput(s), null, s);
}
assert.equal(parseBalanceInput("0"), 0n);
assert.equal(parseBalanceInput(".5"), 50n);
assert.equal(parseBalanceInput("۱۰٫۰۳"), 1003n);
assert.equal(parseBalanceInput("٠,٢٩"), 29n);
assert.equal(parseBalanceInput("123456789012345678.99"), 12345678901234567899n);
assert.equal(compareBalances(14n, 14n), 0n);
assert.equal(compareBalances(14n, -14n), 28n);
assert.equal(compareBalances(-100n, -97n), 3n);
assert.equal(compareBalances(-12345678901234567899n, 1n), 12345678901234567900n);

async function dataTest() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE relationships(id, user_b_id, vault_id, archived_at);
    CREATE TABLE vaults(id, registered_with_server_at, legacy_currency, currency);
    CREATE TABLE entries(id, vault_id, relationship_id, currency);
    CREATE TABLE event_log(vault_id, relationship_id, event_type, target_id, payload_json,
                           applied_at, server_acked_at, rejected_at, tombstone_reason);
    CREATE TABLE tab_links(vault_id, relationship_id, tab_id, currency, last_synced_at, last_error,
                           unjoined_invitation, closed_at);
    CREATE TABLE tab_entries(tab_id, local_pending, local_action_pending, removal_state, kind, status, voided_by_entry_id, proposal_json);
    CREATE TABLE tab_outbox(tab_id, vault_id);
    CREATE TABLE hawala_outbox(vault_id, input, status);
    INSERT INTO relationships VALUES ('r','p','v',NULL);
    INSERT INTO vaults VALUES ('v',1,'AFN','AFN');
    INSERT INTO tab_links VALUES ('v','r','tab','USD',1,NULL,0,NULL);
    INSERT INTO event_log VALUES ('v','other','entry_created','e','{}',1,NULL,NULL,NULL);
  `);
  const db = {
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args),
  };
  let limited = false;
  let access = true;
  const usd: any = { currency: "USD", balance: -0.29, last_entry_at: 1 };
  const person = {
    id: "p",
    name: "Sample",
    currency_balances: [
      { currency: "AFN", balance: 0, last_entry_at: 1 },
      usd,
      { currency: "AUM", balance: 140.01, last_entry_at: 2 },
      { currency: "AGM", balance: 0, tab_id: "unused" },
    ],
  };
  const api = compileUI("../balance-check-data", {
    "./auth": { captureCurrentSession: async () => ({ accountId: "a" }) },
    "./db": {
      getPerson: async (id: string, code: unknown, options: unknown) => {
        assert.equal(id, "p");
        assert.deepEqual(options, { allCurrencies: true });
        return person;
      },
    },
    "./db-tx": { getActiveVaultIdSyncMaybe: () => "v", isLimitedVault: () => limited },
    "./money": require("../money"),
    "./multi-currency-view": { personCurrencyRows: (p: typeof person) => p.currency_balances },
    "./settled-customers": require("../settled-customers"),
    "./transaction-store": {
      withBookStore: async (s: any, v: string, mode: string, work: any) => {
        assert.equal(s.accountId, "a");
        assert.equal(v, "v");
        assert.equal(mode, "read");
        if (!access) throw Error("denied");
        return work(db);
      },
    },
  }) as typeof import("../balance-check-data");
  const read = async () => (await api.readBalanceCheck("v", "p"))?.rows.map((r) => r.minor);
  assert.deepEqual(await read(), [0n, -29n, 14001n]);
  for (const field of [
    "tab_pending",
    "tab_pending_count",
    "tab_pending_balance",
    "tab_unsynced",
    "tab_close_pending",
  ]) {
    usd[field] = 1;
    assert.deepEqual(await read(), [0n, null, 14001n]);
    delete usd[field];
  }
  usd.balance = Number.NaN;
  assert.deepEqual(await read(), [0n, null, 14001n]);
  usd.balance = -0.29;
  sql.exec("INSERT INTO event_log VALUES ('v','r','entry_created','e','{}',1,NULL,NULL,NULL)");
  assert.deepEqual(await read(), [null, -29n, 14001n]);
  sql.exec("UPDATE event_log SET server_acked_at=1,applied_at=NULL");
  assert.deepEqual(await read(), [null, -29n, 14001n]);
  sql.exec("UPDATE event_log SET applied_at=1; INSERT INTO tab_outbox VALUES ('tab','v')");
  assert.deepEqual(await read(), [0n, null, 14001n]);
  sql.exec(
    "DELETE FROM tab_outbox; INSERT INTO tab_entries VALUES ('tab',0,0,'pending','entry','accepted',NULL,NULL)",
  );
  assert.deepEqual(await read(), [0n, null, 14001n]);
  sql.exec("UPDATE tab_entries SET removal_state=NULL,proposal_json='{}'");
  assert.deepEqual(await read(), [0n, null, 14001n]);
  sql.exec("UPDATE tab_entries SET proposal_json=NULL; UPDATE tab_links SET unjoined_invitation=1");
  assert.deepEqual(await read(), [0n, null, 14001n]);
  sql.exec("UPDATE tab_links SET closed_at=2");
  assert.deepEqual(await read(), [0n, -29n, 14001n]);
  // A hawala on its way already moved this phone's balance, not the server's.
  const party = (settlement?: string) => ({ relationship_id: "r", settlement });
  const unsent = (input: object) =>
    sql.prepare("INSERT INTO hawala_outbox VALUES ('v',?,'waiting')").run(JSON.stringify(input));
  unsent({ currency: "AFN", sender: party("cash"), recipient: {} });
  assert.deepEqual(await read(), [0n, -29n, 14001n]);
  unsent({ currency: "AFN", sender: {}, recipient: party() });
  assert.deepEqual(await read(), [null, -29n, 14001n]);
  sql.exec("UPDATE hawala_outbox SET status='refused'");
  assert.deepEqual(await read(), [0n, -29n, 14001n]);
  sql.exec("UPDATE tab_links SET last_synced_at=NULL");
  assert.deepEqual(await read(), [0n, null, 14001n]);
  limited = true;
  assert.equal(await read(), undefined);
  access = false;
  await assert.rejects(read(), /denied/);
  sql.close();
}

function traceTest() {
  let time = 9000, saved = "", stopped = false;
  let tick = () => {};
  const load = () => compileUI("../balance-check-trace", {
    "expo-file-system": {
      Paths: { cache: "cache" },
      File: class {
        textSync() { return saved; }
        writeSync(value: string) { saved = value; }
      },
    },
  }, {
    performance: { now: () => time },
    setInterval: (fn: () => void, ms: number) => {
      assert.equal(ms, 250);
      tick = fn;
      return 1;
    },
    clearInterval: () => { stopped = true; },
  });
  const api = load();
  assert.equal(api.balanceCheckReport(), null);
  const visit = api.startBalanceCheckTrace();
  time += 250;
  tick();
  time += 2750;
  visit.request();
  assert.equal(load().balanceCheckReport(),
    "Compare balances (ms from open): request 3000, onClose -, unmount -, longest JS delay 2500");
  time += 5;
  visit.close();
  time += 10;
  visit.finish();
  assert.ok(stopped);
  assert.equal(load().balanceCheckReport(),
    "Compare balances (ms from open): request 3000, onClose 3005, unmount 3015, longest JS delay 2500");
  saved = '[1,2,3,"untrusted"]';
  assert.equal(load().balanceCheckReport(), null);
}

async function screenTest(locale: string) {
  const modal = uiHooks(),
    card = uiHooks();
  let hooks = modal;
  let invalidate = () => {};
  let identity = () => {};
  let ledger = (_vault: string) => {};
  let locked = false;
  let read: typeof import("../balance-check-data").readBalanceCheck = async () =>
    ({ name: "Sample", rows: [{ currency: "AUM", minor: 1250n }] });
  const c = balanceCheckCopy(locale);
  const events: string[] = [];
  const { BalanceCheck } = compileUI("../../components/BalanceCheck", {
    "../lib/balance-check-trace": {
      startBalanceCheckTrace: () => ({
        request: () => events.push("request"),
        close: () => events.push("close"),
        finish: () => events.push("finish"),
      }),
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    react: { ...modal.react, useState: (v: unknown) => hooks.react.useState(v) },
    "react-native": {
      Platform: { OS: "android" },
      StyleSheet: { create: (v: unknown) => v },
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      KeyboardAvoidingView: "Keyboard",
      ActivityIndicator: "Busy",
    },
    "./PageSheet": { SheetScrollView: "ScrollView", SheetKeyboardAvoidingView: "Keyboard" },
    "./SheetSurface": { SheetSurface: "Safe" },
    "./Button": { Button: "Button" },
    "../lib/app-lock-privacy": { useAppLockPrivacy: () => locked },
    "../lib/balance-check": require("../balance-check"),
    "../lib/balance-check-data": {
      readBalanceCheck: () => read("v", "p"),
    },
    "../lib/colors": { colors: {} },
    "../lib/currency": { getCurrencyLabel: () => "mg gold" },
    "../lib/db-tx": {
      onAccountIdentityChanged: (fn: () => void) => {
        identity = fn;
        return () => {};
      },
      onLimitedAccessChanged: (fn: () => void) => {
        invalidate = fn;
        return () => {};
      },
    },
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      textDir: () => ({}),
      rowDir: () => ({}),
      ltrIsolate: (s: string) => s,
    },
    "../lib/i18n": { getLocale: () => locale },
    "../lib/ledger-events": {
      onLedgerApplied: (fn: typeof ledger) => {
        ledger = fn;
        return () => {};
      },
    },
    "../lib/tabs/events": { onTabApplied: () => () => {} },
    "../lib/tokens": { radius: {}, typography: {} },
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
  });
  let closed = 0;
  const onClose = () => closed++;
  const show = (personId: string) => modal.render(() => BalanceCheck({ vault: "v", personId, onClose }));
  const exits = () => {
    const all = nodes(modal.render());
    const get = (type: string) => all.find((n) => n.type === type)!.props;
    const before = closed;
    assert.equal(get("Modal").sheet, "dismissible");
    events.length = 0;
    get("Modal").onCloseAttempt();
    get("Modal").onRequestClose();
    get("Header").onBack();
    get("Safe").onAccessibilityEscape();
    assert.equal(get("Button").label, c.close);
    get("Button").onPress();
    assert.equal(closed, before + 4);
    assert.deepEqual(events, Array(4).fill(["request", "close"]).flat());
  };
  show("p");
  exits();
  await settleUI();
  const row = nodes(modal.render()).find((n) => typeof n.type === "function")!;
  hooks = card;
  const find = (id: string) =>
    nodes(card.render(() => row.type(row.props))).find(
      (n) => n.props.testID === "balance-check-" + id,
    );
  find("input-AUM")!.props.onChangeText("۱۲٫۵");
  assert.equal(find("result-AUM"), undefined);
  find("AUM-theyOwe")!.props.onPress();
  assert.equal(find("result-AUM")?.props.children, "✓ " + c.matches);
  find("AUM-weOwe")!.props.onPress();
  assert.equal(find("result-AUM")?.props.children, c.difference + " · 25 mg gold");
  find("input-AUM")!.props.onChangeText("12.");
  assert.equal(find("result-AUM"), undefined);
  find("input-AUM")!.props.onChangeText("0");
  assert.equal(find("result-AUM")?.props.children, c.difference + " · 12.50 mg gold");
  // Another customer's tally arrives while the shopkeeper is still comparing.
  find("input-AUM")!.props.onChangeText("12.5");
  hooks = modal;
  const cards = () => nodes(modal.render()).filter((n) => typeof n.type === "function");
  let reads = 0;
  read = async () => {
    reads++;
    return { name: "Sample", rows: [{ currency: "AUM", minor: -1300n }] };
  };
  ledger("another book");
  ledger("v");
  ledger("v");
  assert.equal(cards().length, 1, "what was typed stays while the balance is read again");
  await new Promise((done) => setTimeout(done, 200));
  await settleUI();
  assert.equal(reads, 1, "several events are one read");
  const updated = cards()[0]!;
  assert.equal(updated.key ?? updated.props.row?.currency, row.key ?? row.props.row?.currency);
  hooks = card;
  const now = nodes(card.render(() => updated.type(updated.props)));
  const part = (id: string) => now.find((n) => n.props.testID === "balance-check-" + id);
  assert.equal(part("input-AUM")!.props.value, "12.5");
  assert.equal(part("result-AUM")?.props.children, c.difference + " · 0.50 mg gold");
  hooks = modal;
  const previous = closed;
  invalidate();
  assert.equal(closed, previous + 1, "restricted access closes the comparison");
  exits();
  read = async () => ({ name: "Sample", rows: [{ currency: "AFN", minor: null }] });
  show("offline");
  await settleUI();
  exits();
  read = async () => null;
  show("refused");
  await settleUI();
  exits();
  read = async () => { throw new Error("unavailable"); };
  show("error");
  await settleUI();
  exits();
  const before = closed;
  identity();
  assert.equal(closed, before + 1, "leaving the account ends the comparison");
  locked = true;
  modal.render();
  assert.equal(closed, before + 2, "a comparison must not reappear after unlocking");
  modal.unmount();
  assert.equal(events.at(-1), "finish");
  card.unmount();
}

async function main() {
  traceTest();
  await dataTest();
  for (const locale of ["en", "fa", "ps"]) await screenTest(locale);
  console.log(
    "PASS balance check: exact signed amounts, stale and restricted records, per-currency coverage, private inputs and three languages",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
