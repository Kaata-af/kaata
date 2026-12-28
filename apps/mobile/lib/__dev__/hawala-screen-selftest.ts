// The hawala page and its form together, on a phone whose connection comes and
// goes: the real page, sheet, transaction hook, outbox and journal.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hawalaCopy } from "../hawala-copy";
import type { HawalaInput } from "../hawala-model";
import * as grants from "../transaction-access";
import { transferCopy } from "../transfer-copy";
import { editWords, plain } from "./edit-words-fixture";
import { hawala, last, owner, people, phone, server, vault } from "./hawala-offline-fixture";
import { compileUI, nodes } from "./ui-fixture";
import { uiTree } from "./ui-tree";

const c = hawalaCopy.en;
const words = editWords("en");
const say = words.editText;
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
  seen = null as string[] | null,
  offlineBooks = true,
  /** The accounts are read once this is over. */
  accountsAfter = Promise.resolve(),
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
      "./bill-replacement": { listBillReplacementNotes: async () => ({ ok: true, value: [] }) },
      "./deletion-undo": {},
      "./ledger-events": ledgerEvents,
      "./inventory-access": require("../inventory-access"),
      "./pro": { usePro: () => ({ active: false, account: owner }) },
      "./transaction-access": grants,
      "./transaction-model": require("../transaction-model"),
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
  const lastAnswer = compileUI("../last-answer", {
    react,
    "./db-tx": { getAccountIdSync: () => p.session.accountId },
  });
  const cancelling = compileUI("../hawala-cancel", {
    "./db": {
      getDb: async () => p.db,
      getPerson: async (id: string, currency: string) => {
        assert.equal(currency, "AFN");
        return { balance: p.balances()[people.findIndex((person) => person.id === id)] };
      },
    },
    "./hawala-model": require("../hawala-model"),
    "./hawala-queue": p.queue,
    "./money": require("../money"),
    "./record-view": require("../record-view"),
  });
  const shared = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-crypto": { randomUUID },
    "react-native": {
      AppState: appState,
      Keyboard: { dismiss() {} },
      Platform: { OS: "android" },
      Linking: {},
      AccessibilityInfo: { announceForAccessibility() {}, sendAccessibilityEvent() {} },
      useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 1 }),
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
    "../lib/deletions": { sayDeleted: ({ text }: { text: string }) => void toasts.push(text) },
    "../lib/edit-text": words,
    "../lib/hawala-cancel": cancelling,
    "../lib/from-to": require("../from-to"),
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawala-numbering": require("../hawala-numbering"),
    "../lib/hawala-notes": require("../hawala-notes"),
    "../lib/hawala-queue": p.queue,
    "../lib/hawala-sync": p.sync,
    "../lib/hawalas": p.client,
    "../lib/i18n": { getLocale: () => "en", t: String },
    "../lib/last-answer": lastAnswer,
    "../lib/ledger-events": ledgerEvents,
    "../lib/record-view": require("../record-view"),
    "../lib/tokens": { icon: {}, radius: {}, space: {}, typography: {} },
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-sync": p.transactionSync,
    "./Button": { Button: "Button" },
    "./EmptyState": { EmptyState: "Empty" },
    "./useFieldProblem": compileUI("../../components/useFieldProblem", { react }),
    "./FormField": { FormField: "Field", LTR_INPUT: {} },
    "./Toast": {
      ToastHost: "Toast",
      useToast: () => ({ push: (text: string) => void toasts.push(text) }),
    },
  };
  const question = compileUI("../../components/RecordQuestion", {
    ...shared,
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
  });
  const sheet = compileUI("../../components/HawalaSheet", {
    ...shared,
    "./RecordQuestion": question,
    "./RecordActions": compileUI("../../components/RecordActions", {
      ...shared,
      react: { ...react, useLayoutEffect: react.useEffect },
      "@expo/vector-icons": { Ionicons: "Icon" },
    }),
    "./HawalaCancel": compileUI("../../components/HawalaCancel", shared),
    "../lib/seen-before": {
      seenCurrencies: () => seen,
      readCurrencies: async () => {
        await wait(latency);
        if (net.line === "offline" && !offlineBooks) throw new Error("Not readable");
        return ["AFN", "USD"];
      },
    },
    "../lib/bill-book-copy": require("../bill-book-copy"),
    "../lib/currency": { getCurrentCurrencyCode: () => "AFN" },
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/customer-reference": { customerDetails: () => "", customerReference: () => "" },
    "../lib/digits": require("../digits"),
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": { formatTimestamp: String },
    "../lib/money": require("../money"),
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/sync": { syncActiveVaultNow: async () => {} },
    "../lib/transaction-copy": require("../transaction-copy"),
    "../lib/transfer-copy": require("../transfer-copy"),
    "../lib/transfers": {
      readTransferAccounts: async () => {
        await accountsAfter;
        return {
          canCreate: true,
          accounts: people.map((person, i) => ({ ...person, balances: { AFN: p.balances()[i] } })),
        };
      },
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
    "../lib/transaction-store": p.store,
    "./RecordQuestion": question,
  });
  function Tab() {
    const book = transactions.useTransactions();
    return jsx(page.HawalaPage, {
      book,
      bottomClearance: 0,
      ...(linked ? { linked: { id: linked, close() {} } } : { standalone: true }),
    });
  }
  // Leaving the tab and coming back draws the page anew.
  let visit = (_: boolean) => {};
  function Shell() {
    const [here, set] = react.useState(true);
    visit = set;
    return here ? (home ? jsx(LostHawalas, { vault }) : jsx(Tab, {})) : null;
  }
  const list = () => nodes(ui.tree).find((n) => n.props.ListHeaderComponent)?.props;
  const find = (type: string, label?: string) =>
    [...nodes(ui.tree), ...nodes(list()?.ListHeaderComponent)].find(
      (n) => n.type === type && (!label || n.props.label === label),
    )?.props;
  const lines = (node: unknown) =>
    nodes(node)
      .filter((n) => n.type === "Text")
      .map((n) => plain([n.props.children].flat(3).join("")));
  // The bar at the bottom, drawn for real.
  const bar = () =>
    nodes(ui.tree)
      .filter((n) => n.type === "Pressable" && n.props.testID?.startsWith("hawala-bar-"))
      .map((n) => ({
        side: n.props.testID.slice("hawala-bar-".length) as "start" | "end",
        label: lines(n).join(""),
        said: plain(n.props.accessibilityLabel),
        disabled: !!n.props.disabled,
        onPress: n.props.onPress as () => void,
      }));
  const button = (label: string) =>
    bar().find((item) => item.label === label) ?? find("Button", label);
  return {
    net,
    p,
    requests,
    toasts,
    find,
    button,
    /** "Edit | Cancel hawala", with a dash for an empty side. */
    bar: () =>
      bar().length
        ? (["start", "end"] as const)
            .map((side) => bar().find((item) => item.side === side)?.label ?? "-")
            .join(" | ")
        : "",
    said: () => bar().map((item) => item.said),
    lines: (testID?: string) =>
      lines(testID ? nodes(ui.tree).find((n) => n.props.testID === testID) : ui.tree),
    question: () =>
      nodes(ui.tree).find((n) => n.type === "Confirm" && n.props.visible)?.props,
    loading: () =>
      nodes(ui.tree).some((n) => n.type === "LoadingSkeleton" || n.type === "LoadingIndicator"),
    visit: async (here: boolean) => {
      visit(here);
      await Promise.resolve(); // One frame, before anything can answer.
    },
    start: () => ui.mount(jsx(Shell, {})),
    stop: ui.unmount,
    title: () => find("Header")?.title,
    text: (value: string) =>
      nodes(ui.tree).some((n) => n.type === "Text" && [n.props.children].flat().includes(value)),
    press: async (label: string) => {
      const item = button(label);
      assert.ok(item && !item.disabled, "No button to press: " + label);
      item.onPress();
      await wait(0);
    },
    type: async (label: string, value: string) => {
      const field = nodes(ui.tree).find(
        (n) => n.type === "Field" && (n.props.label === label || n.props.testID === label),
      )!;
      field.props.onChangeText(value);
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
  await until(() => app.button(c.recordAgain), "refused slip");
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
  await app.press(say("edit"));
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
  await app.press(say("edit"));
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
  await app.press(say("edit"));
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
  await until(() => app.button(say("edit"))?.disabled, "edit is off");
  assert.ok(app.button(say("hawalaHistory"))!.disabled);
  assert.ok(app.button(say("cancelHawala"))!.disabled);
  assert.ok(app.text(c.needsInternet));
  // The phone thinks it is connected, but nothing arrives.
  app.line("ok");
  await until(() => !app.button(say("edit"))?.disabled, "edit is on");
  await app.press(say("edit"));
  await until(() => app.find("Field", c.amount), "form");
  await app.type(c.amount, "75");
  await app.press(c.review);
  assert.equal(app.find("Field", c.reason)?.error, c.reasonRequired);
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
  await app.press(say("hawalaHistory"));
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
  await app.press(say("delete"));
  const asked = app.question()!;
  assert.equal(asked.title, say("askDeleteHawala"));
  assert.match(plain(asked.description), new RegExp("^#" + rows[0].number + ", "));
  assert.ok(asked.description.includes(say("hawalaNeverSent")));
  asked.onConfirm();
  await until(() => !app.text("#" + rows[0].number), "first one is gone");
  assert.ok(app.text("#" + rows[1].number));
  assert.deepEqual(app.toasts, [say("hawalaDeleted")]);
  app.stop();
}

const linked = (index: number) => ({
  relationship_id: people[index].relationshipId,
  settlement: "ledger" as const,
  name: people[index].name,
  phone: "",
});

// Every state shows its own buttons as soon as the slip is there, always Edit
// first and what takes something away last.
async function bars() {
  const app = open();
  const sent = app.net.put(hawala({ sender: linked(0) }));
  const gone = app.net.put(hawala({ sender: linked(0) }), { cancelled: true });
  app.start();
  await until(() => app.rows()?.length === 2, "journal");
  const look = async (id: string) => {
    await app.show(id);
    const seen = app.bar();
    await wait(40);
    assert.equal(app.bar(), seen, "The buttons are there from the start");
    return seen;
  };
  const close = async () => {
    app.find("Header")!.onBack();
    await wait(0);
    assert.ok(!app.title());
  };
  assert.equal(await look(sent.id), "Edit | Cancel hawala");
  assert.deepEqual(app.said(), [
    `Edit, #${sent.number}, 100 AFN`,
    `Cancel hawala, #${sent.number}, 100 AFN`,
  ]);
  for (const old of [c.close, c.edit, c.confirmCancel, c.history])
    assert.ok(!app.find("Button", old), "One place for the buttons: " + old);
  await close();
  // The journal has to stay complete, so a cancelled one has no Delete.
  assert.equal(await look(gone.id), "Record again | -");
  await close();
  const waiting = await offlineHawala(app, { sender: linked(0) });
  assert.equal(await look(waiting.id), "Edit | Delete");
  await close();
  // The answer was lost. Nobody knows whether the server has it.
  app.net.line = "ok";
  app.net.fail = { status: 503, data: {} };
  await app.p.again();
  await app.show(waiting.id);
  assert.equal(app.bar(), "");
  assert.ok(app.text(c.uncertainNote), "It says why there is no button");
  assert.deepEqual(app.lines("hawala-footer"), []);
  app.stop();
}

// Somebody who may only look reads who can change it, and nothing else is there.
async function viewer() {
  const app = open();
  const row = app.net.put(hawala());
  app.p.state.role = "viewer";
  app.start();
  await app.show(row.id);
  assert.equal(app.bar(), "");
  assert.deepEqual(app.lines("hawala-footer"), [plain(say("whyView", { owner: say("ownerWord") }))]);
  app.stop();
  // The access is kept for the whole app, so the next phone is an owner's again.
  grants.setTransactionAccess(
    app.p.session,
    vault,
    grants.beginTransactionCheck(),
    true,
    true,
  );
}

// One page: what happens to the money of each side, why, one red button.
async function cancelOnePage() {
  const app = open();
  const input = hawala({ sender: linked(0), recipient: linked(1) });
  const first = await app.p.record(input);
  await app.p.record(hawala({ sender: linked(0), number: "77", amount_minor: 250_00 }));
  await app.p.run();
  await app.p.pullLedger();
  assert.deepEqual(app.p.balances(), [350, -100]);
  const sent: any[] = [];
  app.net.post = (body: any) => {
    sent.push(body);
    return {
      status: 200,
      data: {
        hawala: app.net.put(body.hawala, { cancelled: true }),
        accepted: body.events,
      },
    };
  };
  app.start();
  await app.show(first.id);
  await wait(30);
  await app.press(say("cancelHawala"));
  assert.equal(app.title(), say("cancelHawala"));
  // Label both names independently even when both names run left to right.
  assert.equal(app.lines().filter((line) => line === "Sender · Karim").length, 2);
  assert.equal(app.lines().filter((line) => line === "Recipient · Nadia").length, 2);
  const effects = app.lines("hawala-cancel-effects");
  assert.deepEqual(effects, [
    "Sender · Karim",
    "Karim owes you 100 AFN less.",
    "Then Karim owes you 250 AFN.",
    "Recipient · Nadia",
    "You owe Nadia 100 AFN less.",
    "Then nothing is left to pay.",
  ]);
  assert.ok(app.lines().includes(say("hawalaCancelBody")));
  assert.equal(app.bar(), "", "The page has one button for it");
  await app.press(say("cancelHawala"));
  assert.ok(app.text(c.reasonRequired));
  assert.equal(app.find("Field", say("hawalaReason"))?.error, c.reasonRequired);
  assert.equal(sent.length, 0);
  // A credit limit is said once, and the next press is the answer.
  app.p.state.warns = true;
  await app.type(say("hawalaReason"), "Sent twice");
  assert.ok(!app.text(c.reasonRequired));
  await app.press(say("cancelHawala"));
  assert.ok(!app.question(), "The page was the question");
  await until(() => app.text(transferCopy.en.creditWarning), "credit limit");
  await until(() => !app.button(say("cancelHawala"))!.disabled, "ready");
  assert.equal(sent.length, 0);
  await app.press(say("cancelHawala"));
  await until(() => app.toasts.length, "answer");
  assert.deepEqual(app.toasts, [c.cancelled]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].change.action, "cancel");
  assert.equal(sent[0].change.reason, "Sent twice");
  assert.equal(sent[0].events.length, 2);
  await until(() => app.bar() === "Record again | -", "cancelled slip");
  // Record again starts a new one, and the cancelled one keeps its number.
  await app.press(say("recordAgain"));
  assert.equal(app.title(), c.recordAgain);
  assert.equal(app.find("Field", c.amount)!.value, "100");
  assert.notEqual(app.find("Field", c.number)!.value, first.number);
  app.find("Header")!.onBack();
  await wait(0);
  assert.equal(app.title(), c.title);
  app.stop();
}

// A balance that moved while the page was open is said again before it is sent.
async function cancelChanged() {
  const app = open();
  const row = await app.p.record(hawala({ sender: linked(0) }));
  await app.p.run();
  await app.p.pullLedger();
  app.start();
  await app.show(row.id);
  await wait(30);
  await app.press(say("cancelHawala"));
  assert.ok(app.lines().includes("Then nothing is left to pay."));
  assert.ok(app.lines().some((line) => line === "The 100 AFN you paid out come back into the cash book."));
  await app.type(say("hawalaReason"), "Wrong");
  await app.p.record(hawala({ sender: linked(0), number: "78", amount_minor: 40_00 }));
  await app.press(say("cancelHawala"));
  await until(() => app.text(say("changedSince")), "said again");
  assert.ok(app.lines().includes("Then Karim owes you 40 AFN."));
  assert.ok(!app.requests.some((url) => url.includes("hawala-change")));
  app.find("Header")!.onBack();
  await wait(0);
  assert.ok(app.question()?.emphasizeCancel);
  app.question()!.onCancel();
  await wait(0);
  assert.equal(app.find("Field", say("hawalaReason"))?.value, "Wrong");
  app.find("Header")!.onBack();
  await wait(0);
  app.question()!.onConfirm();
  await wait(0);
  assert.equal(app.bar(), "Edit | Cancel hawala");
  app.stop();
}

async function deleteUnsent() {
  const app = open();
  const row = await offlineHawala(app, { sender: linked(0) });
  app.start();
  app.line("offline");
  await app.show(row.id);
  await wait(30);
  await app.press(say("delete"));
  const asked = app.question()!;
  assert.equal(asked.title, say("askDeleteHawala"));
  assert.equal(asked.cancelLabel, say("keep"));
  const text = plain(asked.description);
  assert.ok(text.includes("Then nothing is left to pay."), text);
  assert.ok(text.includes("Then there are 100 AFN more in the cash book."), text);
  assert.ok(text.endsWith(say("cantUndo")), text);
  asked.onCancel();
  await wait(0);
  assert.ok(await app.p.row(row.id), "Kept");
  await app.press(say("delete"));
  app.question()!.onConfirm();
  await until(() => app.toasts.length, "message");
  assert.deepEqual(app.toasts, [say("hawalaDeleted")]);
  assert.equal(await app.p.row(row.id), undefined);
  assert.deepEqual(app.p.balances(), [0, 0]);
  assert.ok(!app.title());
  app.stop();
}

// The form and the journal are whole on their first frame.
async function firstFrames() {
  let read = () => {};
  const accountsAfter = new Promise<void>((resolve) => (read = resolve));
  const app = open({ latency: 20, seen: ["USD", "AFN"], accountsAfter });
  const row = app.net.put(hawala());
  app.start();
  await until(() => app.rows()?.length, "journal");
  await app.visit(false);
  await app.visit(true);
  assert.ok(!app.loading(), "No skeleton on the second visit");
  assert.deepEqual(
    app.rows()?.map(({ id }) => id),
    [row.id],
  );
  app.button(c.new)!.onPress();
  await Promise.resolve();
  assert.equal(app.title(), c.new);
  assert.ok(!app.loading());
  assert.ok(app.find("Field", c.amount));
  assert.equal(app.find("Field", c.amount)!.trailing.props.value, "AFN");
  // Pressed before the accounts are read, Review waits for them.
  await app.type(c.amount, "12");
  await app.type(c.destination, "Herat");
  await app.type("hawala-sender", "Karim");
  await app.type("hawala-recipient", "Nadia");
  await app.press(c.review);
  assert.ok(app.find("Button", c.review)!.loading);
  assert.ok(!app.button(c.confirm));
  read();
  await until(() => app.button(c.confirm), "review");
  app.stop();
  const slow = open({ offlineBooks: false });
  slow.net.line = "offline";
  slow.start();
  await until(() => slow.rows(), "page");
  await slow.press(c.new);
  await until(() => slow.button(c.retry), "try again");
  assert.ok(slow.find("Field", c.amount), "The form stays");
  await slow.type(c.destination, "Herat");
  slow.line("ok");
  await slow.press(c.retry);
  await until(() => slow.button(c.review), "review");
  assert.equal(slow.find("Field", c.destination)!.value, "Herat");
  slow.stop();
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
    bars,
    viewer,
    cancelOnePage,
    cancelChanged,
    deleteUnsent,
    firstFrames,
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
