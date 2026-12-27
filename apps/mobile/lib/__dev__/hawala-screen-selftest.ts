// The hawala page and its form together, on a phone whose connection comes and
// goes: the real page, sheet, transaction hook, outbox and journal.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hawalaCopy } from "../hawala-copy";
import type { HawalaInput } from "../hawala-model";
import * as grants from "../transaction-access";
import { hawala, last, owner, people, phone, server, vault } from "./hawala-offline-fixture";
import { compileUI, nodes } from "./ui-fixture";
import { uiTree } from "./ui-tree";

const c = hawalaCopy.en;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => unknown, what: string) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await wait(5);
  }
  assert.fail("Never happened: " + what);
}

function open({
  linked = null as string | null,
  latency = 5,
  role = "owner",
  account = owner,
  home = false,
} = {}) {
  const net = server();
  const answer = net.fetch;
  const requests: string[] = [];
  net.fetch = async (url, init) => {
    requests.push(init.method + " " + url);
    await wait(latency);
    return answer(url, init);
  };
  const p = phone(net, { role, account, patience: 500 });
  const ui = uiTree();
  const { react, jsx } = ui;
  const ledgerEvents = {
    useLedgerRefresh: (_vault: string, reload: () => void) =>
      react.useEffect(() => {
        p.ledgerListeners.add(reload);
        return () => void p.ledgerListeners.delete(reload);
      }),
  };
  const appState = { currentState: "active", addEventListener: () => ({ remove() {} }) };
  Object.assign(
    p.transactionSync,
    compileUI(
      "../transaction-sync",
      {
        ...p.common,
        "./api": { getBackendUrl: async () => "https://test.invalid" },
        "./inventory-store": {},
        "./transaction-store": p.store,
        "./hawala-sync": p.sync,
        "./currency-sync": { currencyRequestHeaders: async () => ({}) },
      },
      { fetch: net.fetch },
    ),
  );
  let setOffline = (_: boolean) => {};
  const transactions = compileUI(
    "../transactions",
    {
      react,
      "react-native": { AppState: appState },
      "expo-router": {
        useFocusEffect: (work: () => void) => react.useEffect(work, [work]),
      },
      "./auth": p.common["./auth"],
      "./db-tx": {
        ...p.common["./db-tx"],
        getAccountIdSync: () => p.session.accountId,
        onAccountIdentityChanged: () => () => {},
        onLimitedAccessChanged: () => () => {},
      },
      "./ledger-events": ledgerEvents,
      "./inventory-access": require("../inventory-access"),
      "./pro": { usePro: () => ({ active: false, account: owner }) },
      "./transaction-access": grants,
      "./transaction-store": p.store,
      "./transaction-sync": p.transactionSync,
      "./use-book-sync-status": compileUI("../use-book-sync-status", {
        react,
        "react-native": { AppState: appState },
        "expo-network": {
          useNetworkState: () => {
            const [offline, set] = react.useState(false);
            setOffline = set;
            return { isConnected: !offline, isInternetReachable: !offline };
          },
        },
      }),
    },
    { setInterval: () => 0, clearInterval() {} },
  );
  const toasts: string[] = [];
  const shared = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-crypto": { randomUUID },
    "react-native": {
      AppState: appState,
      Keyboard: { dismiss() {} },
      Platform: { OS: "android" },
      Linking: {},
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      FlatList: "List",
      StyleSheet: { create: (styles: unknown) => styles },
    },
    "../lib/auth": p.common["./auth"],
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => false,
    },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawala-numbering": require("../hawala-numbering"),
    "../lib/hawala-notes": require("../hawala-notes"),
    "../lib/hawala-queue": p.queue,
    "../lib/hawala-sync": p.sync,
    "../lib/hawalas": p.client,
    "../lib/i18n": { getLocale: () => "en", t: String },
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-sync": p.transactionSync,
    "./Button": { Button: "Button" },
    "./EmptyState": { EmptyState: "Empty" },
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./Toast": {
      ToastHost: "Toast",
      useToast: () => ({ push: (text: string) => void toasts.push(text) }),
    },
  };
  const sheet = compileUI("../../components/HawalaSheet", {
    ...shared,
    "../lib/bill-book-copy": require("../bill-book-copy"),
    "../lib/currency": {
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async () => ["AFN", "USD"],
    },
    "../lib/customer-reference": { customerReference: () => "" },
    "../lib/digits": require("../digits"),
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": { formatTimestamp: String },
    "../lib/money": require("../money"),
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/search": require("../search"),
    "../lib/sync": { syncActiveVaultNow: async () => {} },
    "../lib/transaction-copy": require("../transaction-copy"),
    "../lib/transfer-copy": require("../transfer-copy"),
    "../lib/transfers": {
      readTransferAccounts: async () => ({
        canCreate: true,
        accounts: people.map((person, i) => ({ ...person, balances: { AFN: p.balances()[i] } })),
      }),
    },
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./HawalaSlipOptions": { HawalaSlipOptions: "SlipOptions", HawalaPngPreview: "Png" },
    "./HawalaNote": { HawalaNoteField: "NoteField" },
    "./PageSheet": {
      SheetFlatList: "List",
      SheetKeyboardAvoidingView: "Keyboard",
      SheetScrollView: "Scroll",
    },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
  });
  const page = compileUI("../../components/HawalaPage", {
    ...shared,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-clipboard": {},
    "expo-print": {},
    "expo-router": { useRouter: () => ({}), useIsFocused: () => true },
    "../lib/db-tx": { getAccountIdSync: () => p.session.accountId },
    "../lib/calendar": { useCalendar: () => "jalali" },
    "../lib/tally-date-filter": {},
    "./HawalaSheet": sheet,
    "./HawalaSettingsSheet": { HawalaSettingsSheet: "Settings" },
    "./OptionSheet": { OptionSheet: "Options" },
    "./TransactionDates": { TransactionDates: "Dates" },
  });
  const { LostHawalas } = compileUI("../../components/LostHawalas", {
    ...shared,
    "expo-router": { useFocusEffect: (work: () => void) => react.useEffect(work, [work]) },
    "../lib/calendar": { useCalendar: () => "jalali" },
    "../lib/ledger-events": ledgerEvents,
    "../lib/transaction-store": p.store,
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
  });
  function Tab() {
    const book = transactions.useTransactions();
    return jsx(page.HawalaPage, {
      book,
      bottomClearance: 0,
      ...(linked ? { linked: { id: linked, close() {} } } : { standalone: true }),
    });
  }
  const list = () => nodes(ui.tree).find((n) => n.props.ListHeaderComponent)?.props;
  const find = (type: string, label?: string) =>
    [...nodes(ui.tree), ...nodes(list()?.ListHeaderComponent)].find(
      (n) => n.type === type && (!label || n.props.label === label),
    )?.props;
  return {
    net,
    p,
    requests,
    toasts,
    find,
    start: () => ui.mount(home ? jsx(LostHawalas, { vault }) : jsx(Tab, {})),
    stop: ui.unmount,
    title: () => find("Header")?.title,
    text: (value: string) =>
      nodes(ui.tree).some((n) => n.type === "Text" && [n.props.children].flat().includes(value)),
    press: async (label: string) => {
      const button = find("Button", label);
      assert.ok(button && !button.disabled, "No button to press: " + label);
      button.onPress();
      await wait(0);
    },
    type: async (label: string, value: string) => {
      find("Field", label)!.onChangeText(value);
      await wait(0);
    },
    calendar: async () => {
      nodes(ui.tree)
        .find((n) => n.props.icon === "calendar-outline")!
        .props.onPress();
      await wait(0);
      return find("Calendar")!;
    },
    rows: () => list()?.data as { id: string }[] | undefined,
    show: async (id: string) => {
      await until(() => list()?.data.some((row: { id: string }) => row.id === id), "row in list");
      const item = list()!.data.find((row: { id: string }) => row.id === id);
      nodes(list()!.renderItem({ item }))
        .find((n) => n.type === "Pressable")!
        .props.onPress();
      await wait(0);
    },
    line(state: typeof net.line) {
      net.line = state;
      setOffline(state === "offline");
    },
  };
}
type App = ReturnType<typeof open>;

async function offlineHawala(app: App, change: Partial<HawalaInput> = {}) {
  app.net.line = "offline";
  // Ten minutes ago. Right after a failure the form doesn't wait for an answer.
  app.p.state.ahead = -600_000;
  const row = await app.p.record(hawala({ occurred_at_ms: Date.now() - 660_000, ...change }));
  app.p.state.ahead = 0;
  return row;
}

// The old hawala leaves the list while the new one is on its way.
async function recordAgain(linked: boolean, refuse: boolean) {
  const id = randomUUID();
  const app = open({ linked: linked ? id : null, latency: 15 });
  await offlineHawala(app, { id, amount_minor: 900_00 });
  app.net.line = "ok";
  app.net.refuse = "credit_limit_exceeded";
  await app.p.again();
  app.start();
  if (!linked) await app.show(id);
  await until(() => app.find("Button", c.recordAgain), "refused slip");
  await app.press(c.recordAgain);
  await until(() => app.find("Field", c.amount), "form");
  await app.type(c.amount, "50");
  await app.press(c.review);
  await until(() => app.find("Button", c.confirm), "review");
  if (!refuse) app.net.refuse = null;
  await app.press(c.confirm);
  while (!app.toasts.length) {
    assert.ok(app.title(), "The sheet stays open until the answer");
    await wait(1);
  }
  assert.deepEqual(app.toasts, [refuse ? c.refused : c.saved]);
  const [row] = await app.p.rows();
  assert.equal(row.amount_minor, 50_00);
  assert.equal(row.unsent?.status, refuse ? "refused" : undefined);
  if (!linked) await until(() => app.title() === c.title, "slip of the new hawala");
  if (refuse && !linked) assert.ok(app.text(c.credit));
  app.stop();
}

async function editOffline() {
  const app = open();
  const row = await offlineHawala(app);
  app.start();
  app.line("offline");
  await app.show(row.id);
  await app.press(c.edit);
  await until(() => app.find("Field", c.amount), "form");
  await app.type(c.amount, "75");
  // The internet is back while somebody types.
  app.line("ok");
  await until(() => app.requests.some((url) => url.includes("/hawalas?after=")), "sync");
  await wait(60);
  assert.equal(app.net.posts.length, 0, "The old amount doesn't leave now");
  assert.equal(app.find("Field", c.amount)!.value, "75");
  await app.press(c.review);
  await until(() => app.find("Button", c.confirm), "review");
  await app.press(c.confirm);
  await until(() => app.net.saved.size, "saved");
  await until(() => app.toasts.length, "message");
  assert.deepEqual(app.toasts, [c.saved]);
  assert.deepEqual(
    [...app.net.saved.values()].map(({ record }) => record.amount_minor),
    [75_00],
  );
  app.stop();
}

async function typedDate() {
  const app = open();
  const row = await offlineHawala(app);
  app.start();
  app.line("offline");
  await app.show(row.id);
  await app.press(c.edit);
  await until(() => app.find("Field", c.amount), "form");
  const day = await app.calendar();
  day.onTyping(true);
  await app.press(c.review);
  assert.ok(app.text("person.date.typeFinish"));
  await wait(10);
  assert.ok(!app.find("Button", c.confirm), "Half a typed date is not reviewed");
  day.onTyping(false);
  await app.press(c.review);
  await until(() => app.find("Button", c.confirm), "review");
  assert.ok(!app.text("person.date.typeFinish"));
  app.stop();
}

// Leaving the form lets the old version go.
async function leaveEdit() {
  const app = open();
  const row = await offlineHawala(app);
  app.start();
  app.line("offline");
  await app.show(row.id);
  await app.press(c.edit);
  await until(() => app.find("Field", c.amount), "form");
  app.line("ok");
  app.find("Header")!.onBack();
  await until(() => app.net.saved.has(row.id), "old version sent");
  app.stop();
}

async function correction() {
  const app = open();
  const row = app.net.put(hawala({ sender: { name: "A", phone: "" } }));
  app.start();
  await app.show(row.id);
  app.line("offline");
  await until(() => app.find("Button", c.edit)?.disabled, "edit is off");
  assert.ok(app.find("Button", c.history)!.disabled);
  assert.ok(app.find("Button", c.cancelHawala)!.disabled);
  assert.ok(app.text(c.needsInternet));
  // The phone thinks it is connected, but nothing arrives.
  app.line("ok");
  await until(() => !app.find("Button", c.edit)?.disabled, "edit is on");
  await app.press(c.edit);
  await until(() => app.find("Field", c.amount), "form");
  await app.type(c.amount, "75");
  await app.type(c.reason, "Wrong amount");
  await app.press(c.review);
  await until(() => app.find("Button", c.saveChanges), "review");
  app.net.line = "offline";
  await app.press(c.saveChanges);
  await until(() => app.text(c.needsInternet), "reason");
  app.find("Header")!.onBack();
  await until(() => app.find("Field", c.amount), "form again");
  assert.equal(app.find("Field", c.amount)!.value, "75", "Nothing typed is lost");
  assert.ok(!app.requests.some((url) => url.includes("hawala-change")));
  app.stop();
}

async function history() {
  const app = open();
  const input = hawala({ sender: { name: "A", phone: "" } });
  const audit = { actor: "Ahmad", recorded_at_ms: Date.now() };
  const versions = [{ ...app.net.put(input), ...audit, action: "create", reason: "" }];
  app.net.history = () => versions;
  app.start();
  await app.show(input.id);
  await wait(150);
  // Another device corrects it while the slip is open here.
  versions.push({
    ...app.net.put({ ...input, destination: "Ghazni" }),
    ...audit,
    action: "edit",
    reason: "Place",
  });
  await app.press(c.history);
  await until(() => app.text(c.changedBy), "versions");
  await wait(60);
  assert.equal(app.requests.filter((url) => url.endsWith("/history")).length, 1);
  assert.equal(last(await app.p.rows()).destination, "Ghazni");
  app.stop();
}

async function offlineMessage() {
  const app = open();
  await offlineHawala(app);
  app.start();
  await until(() => app.find("Button", c.offline), "message");
  app.net.line = "ok";
  await app.p.transactionSync.syncTransactions(vault);
  await until(() => !app.find("Button", c.offline), "message is gone");
  app.stop();
}

// The first answer after a start confirms the access that is already in use.
async function openForm() {
  const app = open();
  app.net.line = "offline";
  app.start();
  await until(() => app.rows(), "page");
  await app.press(c.new);
  await until(() => app.find("Field", c.destination), "form");
  await app.type(c.destination, "Herat");
  const answer = (allowed: boolean, bindingVersion: number) =>
    grants.setTransactionAccess(
      { ...app.p.session, bindingVersion },
      vault,
      grants.beginTransactionCheck(),
      allowed,
      true,
    );
  answer(true, 77);
  answer(true, 1);
  await wait(30);
  assert.equal(app.find("Field", c.destination)?.value, "Herat");
  answer(false, 1);
  await until(() => !app.title(), "form closes with the access");
  answer(true, 1);
  app.stop();
}

// Without the Daybook a member has no hawala page. Home says what was lost.
async function lostAccess() {
  const account = randomUUID();
  const app = open({ home: true, role: "editor", account });
  app.p.sql
    .prepare("INSERT INTO app_meta VALUES(?,?)")
    .run(grants.grantKey(vault, account), String(Date.now()));
  const rows = [await offlineHawala(app), await offlineHawala(app)];
  app.start();
  await wait(30);
  assert.ok(!app.text("home.lostHawalas.title"));
  assert.deepEqual(app.p.balances(), [200, 0]);
  await app.p.store.setBookDenied(app.p.session, vault, false);
  app.p.transactionSync.notifyTransactions(vault);
  await until(() => app.text("home.lostHawalas.title"), "card");
  for (const row of rows) assert.ok(app.text("#" + row.number));
  await app.press(c.remove);
  app.find("Confirm")!.onConfirm();
  await until(() => !app.text("#" + rows[0].number), "first one is gone");
  assert.ok(app.text("#" + rows[1].number));
  assert.deepEqual(app.toasts, [c.removed]);
  app.stop();
}

async function main() {
  for (const [name, test] of Object.entries({
    recordAgain: () => recordAgain(false, false),
    recordAgainRefused: () => recordAgain(false, true),
    recordAgainFromTally: () => recordAgain(true, false),
    recordAgainFromTallyRefused: () => recordAgain(true, true),
    editOffline,
    typedDate,
    leaveEdit,
    correction,
    history,
    offlineMessage,
    openForm,
    lostAccess,
  })) {
    try {
      await test();
    } catch (error) {
      console.error("✗ " + name);
      throw error;
    }
  }
  console.log("✓ the hawala page keeps an open form through lost connections and refusals");
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
