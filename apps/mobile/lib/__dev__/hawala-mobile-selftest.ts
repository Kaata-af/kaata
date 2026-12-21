import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hawalaCopy } from "../hawala-copy";
import { hawalaMessage, hawalaReceipt, type HawalaInput, type HawalaRecord } from "../hawala-model";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const vault = randomUUID(),
  device = randomUUID();
const session = { jwt: "test", accountId: randomUUID(), bindingVersion: 1 };
const cash: HawalaInput = {
  id: randomUUID(),
  number: "2107",
  direction: "sent",
  origin: "کابل",
  destination: "خوست",
  district: "",
  sender: { name: "سیلاب", phone: "" },
  recipient: { name: "قمرالله", phone: "" },
  currency: "AFN",
  amount_minor: 2803000,
  occurred_at_ms: Date.now(),
};
const linked = (side: "sender" | "recipient") => ({ ...cash[side], relationship_id: randomUUID() });
const both = { ...cash, sender: linked("sender"), recipient: linked("recipient") };
const accounts = [both.sender, both.recipient].map((p) => ({
  id: randomUUID(),
  name: p.name,
  relationshipId: p.relationship_id,
  phone: p.phone,
  balances: { AFN: -45 },
}));
const currency = {
  getCurrentCurrencyCode: () => "AFN",
  getEnabledCurrencies: async () => ["AFN", "USD", "XAU"],
};
const auth = {
  captureCurrentSession: async () => session,
  applyForCurrentSession: async (s: unknown, fn: () => Promise<void>) => {
    assert.equal(session, s);
    await fn();
  },
};
const transfers = { readTransferAccounts: async () => ({ accounts, canCreate: true }) };
const requests: { url: string; body?: string }[] = [];
let respond: (body?: string) => unknown = () => null;
let limited = false,
  granted = true,
  warning = false,
  revoked = false,
  status = 200;
const client = compileUI(
  "../hawalas",
  {
    "expo-crypto": { randomUUID },
    "./api": { getBackendUrl: async () => "https://example.test" },
    "./auth": auth,
    "./credit-limits": { creditWarning: async () => warning },
    "./currency": currency,
    "./currency-scope": { entryCurrencyMatchesSql: () => "1" },
    "./currency-sync": { currencyRequestHeaders: async () => ({ "X-Kaata-Currencies": "1" }) },
    "./db-tx": {
      getInstallIdSync: () => device,
      getActiveVaultIdSyncMaybe: () => vault,
      getDb: async () => ({}),
      getAppMetaInTx: async () => null,
      setAppMetaInTx: async () => {},
      isLimitedVault: () => limited,
    },
    "./mesh/device-key": {
      getDeviceSigner: async () => ({ pubkey_b64: "pk", sign: async () => "signature" }),
    },
    "./event-sig": {
      signEvent: async (event: any, sign: () => Promise<string>) => {
        assert.equal(event.vault_id, vault);
        assert.equal(event.device_id, device);
        assert.equal(event.actor_account_id, session.accountId);
        assert.equal(event.payload.entry_id, event.target_id);
        return sign();
      },
    },
    "./hawala-model": require("../hawala-model"),
    "./hlc": require("../hlc"),
    "./money": require("../money"),
    "./transaction-access": {
      beginTransactionCheck: () => 1,
      setTransactionAccess: (_s: unknown, v: string, _check: number, allowed: boolean) => {
        assert.equal(v, vault);
        revoked = !allowed;
      },
    },
    "./transaction-model": require("../transaction-model"),
    "./transaction-store": {
      withBookStore: async (_s: unknown, _v: string, mode: string, work: Function) => {
        assert.equal(mode, "write");
        return work(
          { getFirstAsync: async () => null },
          { canAccessTransactions: granted, canCreate: true },
        );
      },
    },
    "./transfers": transfers,
  },
  {
    fetch: async (url: string, init: RequestInit) => {
      const body = init.body as string | undefined;
      requests.push({ url, body });
      return { ok: status === 200, status, json: async () => respond(body) };
    },
  },
) as typeof import("../hawalas");

async function protocol() {
  const r = { ...cash, revision: 1 };
  const next = { ...r, id: randomUUID(), number: "2108", revision: 2 };
  respond = () =>
    requests.length === 1 ? { records: [r], has_more: true } : { records: [next], has_more: false };
  assert.deepEqual(await client.listHawalas(session, vault), [r, next]);
  assert.ok(requests[1].url.endsWith("/hawalas?after=1"));
  respond = () => ({ records: [r], has_more: true });
  await assert.rejects(client.listHawalas(session, vault, 1), { code: "storage" });
  limited = true;
  await assert.rejects(client.listHawalas(session, vault), { code: "access" });
  limited = false;
  status = 403;
  await assert.rejects(client.listHawalas(session, vault), { code: "access" });
  assert.ok(revoked);
  status = 200;
  revoked = false;
  for (const input of [cash, { ...cash, sender: both.sender }, both]) {
    const review = await client.reviewHawala(session, vault, input);
    const pending = await client.prepareHawala(session, vault, review);
    const { events } = JSON.parse(pending.body);
    assert.equal(events.length, review.parties.length);
    for (const e of events) {
      assert.equal(e.event_sig_b64, "signature");
      assert.equal(e.hlc.device_id, device);
      assert.equal(e.payload.note, "حواله #2107");
      assert.equal(e.payload.hawala_id, input.id);
    }
    respond = () => ({ hawala: { ...input, revision: 2 }, duplicates: pending.ids });
    assert.deepEqual(await client.submitHawala(pending), { ...input, revision: 2 });
    if (events.length) {
      respond = () => ({ hawala: { ...input, revision: 2 }, accepted: [] });
      await assert.rejects(client.submitHawala(pending), { code: "storage" });
    }
    respond = () => ({ rejected: [{ reason: "credit_limit_exceeded" }] });
    await assert.rejects(client.submitHawala(pending), { code: "credit" });
    status = 403;
    await assert.rejects(client.submitHawala(pending), { code: "access" });
    assert.equal(revoked, false);
    status = 409;
    respond = () => ({ error_code: "hawala_number_taken" });
    await assert.rejects(client.submitHawala(pending), { code: "duplicate" });
    status = 200;
  }
  const review = await client.reviewHawala(session, vault, both);
  await assert.rejects(
    client.reviewHawala(session, vault, { ...both, sender: { ...both.sender, name: "Changed" } }),
    { code: "changed" },
  );
  accounts[0].balances.AFN++;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "changed" });
  accounts[0].balances.AFN--;
  warning = true;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "changed" });
  warning = false;
  granted = false;
  await assert.rejects(client.prepareHawala(session, vault, review), { code: "access" });
  granted = true;
}

async function editor(lang: keyof typeof hawalaCopy) {
  const hooks = uiHooks(),
    c = hawalaCopy[lang];
  const { HawalaSheet } = compileUI("../../components/HawalaSheet", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-crypto": { randomUUID },
    "react-native": {
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
    },
    "../lib/auth": auth,
    "../lib/bill-book-copy": require("../bill-book-copy"),
    "../lib/calendar": { useCalendar: () => "gregory" },
    "../lib/colors": require("../colors"),
    "../lib/currency": currency,
    "../lib/customer-reference": { customerReference: () => "" },
    "../lib/digits": require("../digits"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => lang !== "en",
    },
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": { formatDate: String },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawalas": client,
    "../lib/i18n": { getLocale: () => lang },
    "../lib/money": require("../money"),
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/search": require("../search"),
    "../lib/sync": { syncActiveVaultNow: async () => {} },
    "../lib/tokens": { space: {}, radius: {}, typography: {} },
    "../lib/transaction-copy": require("../transaction-copy"),
    "../lib/transaction-sync": { syncTransactions: async () => {} },
    "../lib/transaction-view": { formatTransactionAmount: String },
    "../lib/transfer-copy": require("../transfer-copy"),
    "../lib/transfers": transfers,
    "./Button": { Button: "Button" },
    "./CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
    "./CurrencySelector": { CurrencySelector: "Currency" },
    "./EmptyState": { EmptyState: "Empty" },
    "./FormField": { FormField: "Field" },
    "./PageSheet": {
      SheetFlatList: "List",
      SheetKeyboardAvoidingView: "Keyboard",
      SheetScrollView: "Scroll",
    },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./Toast": { ToastHost: "Toast", useToast: () => ({ push() {} }) },
  });
  const shared: string[] = [];
  const props = {
    initial: "new" as "new" | HawalaRecord,
    vault,
    entries: [{ ...cash, revision: 1 }],
    direction: "received",
    current: () => true,
    onSaved: (item: HawalaRecord) => {
      props.initial = item;
    },
    share: (item: HawalaRecord, app: string, target?: string) => {
      shared.push(target ?? app);
      assert.equal(item, props.initial);
    },
  };
  const render = () => hooks.render(() => HawalaSheet(props));
  const get = (type: string, label?: string) =>
    nodes(hooks.tree).find((n) => n.type === type && (!label || n.props.label === label))!.props;
  const button = (label: string) => get("Button", label);
  const father = (side: "sender" | "recipient") =>
    nodes(hooks.tree).find((n) => n.props.testID === "hawala-" + side + "-father")!.props;
  const pickSender = (index: number) => {
    button(c.account).onPress();
    render();
    get("List").renderItem({ item: accounts[index] }).props.onPress();
    render();
  };
  const change = (label: string, value: string) => {
    get("Field", label).onChangeText(value);
    render();
  };
  render();
  await settleUI();
  render();
  assert.equal(get("Field", c.number).value, "1");
  button(c.sent).onPress();
  render();
  assert.equal(get("Field", c.number).value, "2108");
  assert.deepEqual(get("Field", c.amount).trailing.props.allowedCurrencies, ["AFN", "USD"]);
  change(c.amount, "۲۸۰۳۰");
  change(c.destination, "خوست");
  assert.equal(father("sender").label, c.fatherName);
  assert.ok(!father("recipient").required);
  const recipientPhone = () =>
    nodes(hooks.tree).find((n) => n.props.accessibilityLabel === c.recipient + " · " + c.phone)!
      .props;
  assert.equal(recipientPhone().hint, c.whatsappPhone);
  recipientPhone().onChangeText("۰۷۹۱");
  render();
  assert.equal(recipientPhone().hint, c.whatsappPhone);
  recipientPhone().onChangeText("۰۷۹۱۲۳۴۵۶۷");
  render();
  assert.equal(recipientPhone().hint, undefined);
  recipientPhone().onChangeText("");
  render();
  father("sender").onChangeText("Old cash party");
  render();
  pickSender(1);
  assert.equal(father("sender").value, "");
  father("sender").onChangeText("Old account");
  render();
  pickSender(0);
  assert.equal(father("sender").value, "");
  father("sender").onChangeText("احمدخان");
  render();
  pickSender(0);
  assert.equal(father("sender").value, "احمدخان");
  change(c.name, "قمرالله");
  father("recipient").onChangeText("نورمحمد");
  render();
  requests.length = 0;
  await button(c.review).onPress();
  render();
  assert.equal(requests.length, 0);
  const preview = nodes(hooks.tree).find((n) => n.props.input)?.props.input;
  assert.equal(preview.sender.relationship_id, accounts[0].relationshipId);
  assert.equal(preview.sender.father_name, "احمدخان");
  assert.equal(preview.recipient.father_name, "نورمحمد");
  const panel = nodes(hooks.tree).find((n) => n.props.input)!;
  const detail = nodes(panel.type(panel.props));
  for (const fatherName of ["احمدخان", "نورمحمد"]) {
    assert.ok(detail.some((n) => n.type === "Text" && n.props.children?.includes(fatherName)));
    assert.ok(!hawalaReceipt(preview).includes(fatherName));
  }
  assert.equal(
    hawalaMessage(preview),
    "2108 حواله نمبر\nسیلاب برای قمرالله مبلغ 28030/افغانی خوست",
  );
  respond = () => null;
  await Promise.all([button(c.confirm).onPress(), button(c.confirm).onPress()]);
  render();
  assert.equal(requests.length, 1);
  const request = JSON.parse(requests[0].body!);
  assert.equal(request.hawala.recipient.father_name, "نورمحمد");
  assert.doesNotMatch(JSON.stringify(request.events), /father_name|احمدخان|نورمحمد/);
  respond = (body) => {
    const { hawala, events } = JSON.parse(body!);
    return { hawala: { ...hawala, revision: 2 }, duplicates: [events[0].event_id] };
  };
  await button(c.retry).onPress();
  render();
  assert.equal(requests[0].body, requests[1].body);
  const whatsapp = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Button" && n.props.icon === "logo-whatsapp")
      .map((n) => n.props);
  assert.deepEqual(shared, [], "Saving must never open a chat automatically");
  assert.equal(whatsapp().length, 1);
  for (const label of [c.chooseChat, "Telegram", c.copy, c.print]) button(label).onPress();
  assert.deepEqual(shared, ["choose", "telegram", "copy", "print"]);
  const saved = props.initial as HawalaRecord;
  const phones = (from: string, to: string) => {
    props.initial = {
      ...saved,
      sender: { ...saved.sender, phone: from },
      recipient: { ...saved.recipient, phone: to },
    };
    render();
    return whatsapp();
  };
  const direct = phones("+93700123456", "۰۷۹۱۲۳۴۵۶۷");
  assert.equal(direct.length, 3);
  assert.equal(direct[0].variant, "primary");
  assert.ok(
    direct[0].label.includes(saved.recipient.name) && direct[0].label.includes("+93791234567"),
  );
  assert.ok(direct[1].label.includes(c.sender) && direct[1].label.includes("+93700123456"));
  assert.equal(direct[2].label, c.chooseChat);
  for (const action of direct) action.onPress();
  assert.deepEqual(shared.slice(-3), ["recipient", "sender", "choose"]);
  const missing = phones("+93700123456", "123");
  assert.equal(missing[0].label, c.chooseChat);
  assert.equal(missing[0].variant, "primary");
  assert.ok(missing[1].label.includes(c.sender));
  missing[0].onPress();
  assert.equal(
    shared.at(-1),
    "choose",
    "A missing recipient must never silently target the sender",
  );
  assert.equal(phones("+93700123456", "0700123456").length, 2, "Hide duplicate destinations");
  hooks.unmount();
}

async function journal() {
  const hooks = uiHooks();
  const links: URL[] = [];
  let fallback = false;
  const c = hawalaCopy.fa;
  const keyAware = (type: unknown, props: Record<string, unknown>, key?: string) => ({
    ...jsx(type, props),
    key,
  });
  const { HawalaPage } = compileUI("../../components/HawalaPage", {
    react: hooks.react,
    "react/jsx-runtime": { jsx: keyAware, jsxs: keyAware, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-clipboard": {},
    "expo-print": {},
    "expo-router": { useRouter: () => ({}), useIsFocused: () => true },
    "react-native": {
      AppState: { addEventListener: () => ({ remove() {} }) },
      Keyboard: { dismiss() {} },
      Linking: {
        openURL: async (s: string) => {
          const url = new URL(s);
          links.push(url);
          if (url.protocol === "tg:" || (url.protocol === "whatsapp:" && fallback))
            throw new Error("No handler");
        },
      },
      FlatList: "List",
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/auth": auth,
    "../lib/db-tx": { getAccountIdSync: () => session.accountId },
    "../lib/calendar": { useCalendar: () => "gregory" },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => true,
    },
    "../lib/format": { formatDate: String },
    "../lib/hawala-copy": { hawalaCopy },
    "../lib/hawala-model": require("../hawala-model"),
    "../lib/hawalas": client,
    "../lib/i18n": { getLocale: () => "fa", t: String },
    "../lib/tally-date-filter": {},
    "../lib/tokens": { radius: {}, space: {}, typography: {} },
    "../lib/transaction-view": { formatTransactionAmount: String },
    "./Button": { Button: "Button" },
    "./EmptyState": { EmptyState: "Empty" },
    "./FormField": { FormField: "Field" },
    "./HawalaSheet": { HawalaSheet: "Sheet" },
    "./OptionSheet": { OptionSheet: "Options" },
    "./Toast": { useToast: () => ({ push() {} }) },
    "./TransactionDates": { TransactionDates: "Dates" },
  });
  let current = true;
  const props = {
    book: {
      vaultId: vault,
      ready: true,
      canAccessTransactions: true,
      onlineAccount: true,
      canCreate: false,
      isCurrent: () => current,
    },
    onEditorChange: () => {},
    bottomClearance: 0,
  };
  const render = () =>
    hooks.render(() => {
      const page = HawalaPage(props);
      assert.equal(page.key, JSON.stringify([session.accountId, vault]));
      return page.type(page.props);
    });
  respond = () => ({
    records: [
      {
        ...cash,
        sender: { ...cash.sender, father_name: "احمدخان", phone: "+93700123456" },
        recipient: { ...cash.recipient, phone: "0791234567" },
        revision: 1,
      },
    ],
    has_more: false,
  });
  render();
  await settleUI();
  await settleUI();
  render();
  const list = nodes(hooks.tree).find((n) => n.type === "List")!.props;
  assert.equal(list.data.length, 1);
  assert.ok(!nodes(list.ListHeaderComponent).some((n) => n.props.label === c.new));
  const row = list.renderItem({ item: list.data[0] });
  assert.ok(nodes(row).some((n) => n.type === "Text" && n.props.children?.includes("احمدخان")));
  const search = nodes(list.ListHeaderComponent).find((n) => n.type === "Field")!.props;
  search.onChangeText("احمدخان");
  render();
  assert.equal(nodes(hooks.tree).find((n) => n.type === "List")!.props.data.length, 1);
  const action = (label: string, source = row) =>
    nodes(source).find((n) => n.props.accessibilityLabel?.includes(label))!.props.onPress;
  await action(c.whatsappTo)();
  assert.equal(links[0].searchParams.get("phone"), "93791234567");
  fallback = true;
  await action(c.whatsappTo)();
  assert.equal(links[2].host, "wa.me");
  assert.equal(links[2].pathname, "/93791234567");
  await action("Telegram")();
  assert.deepEqual(
    links.map((url) => url.protocol),
    ["whatsapp:", "whatsapp:", "https:", "tg:", "https:"],
  );
  const noRecipientPhone = list.renderItem({
    item: { ...list.data[0], recipient: { ...cash.recipient, phone: "123" } },
  });
  await action(c.chooseChat, noRecipientPhone)();
  assert.equal(links[5].protocol, "whatsapp:");
  assert.ok(!links[5].searchParams.has("phone"));
  assert.equal(links[6].host, "wa.me");
  assert.equal(links[6].pathname, "/");
  for (const url of links) assert.equal(url.searchParams.get("text"), hawalaMessage(cash));
  current = false;
  await action(c.whatsappTo)();
  assert.equal(links.length, 7, "A stale handler must not share on a different account");
  hooks.unmount();
}

async function run() {
  await protocol();
  for (const lang of ["en", "fa", "ps"] as const) await editor(lang);
  await journal();
  console.log(
    "PASS mobile hawala paging, account and credit checks, signed retries, review and directed WhatsApp sharing in EN/FA/PS",
  );
}
void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
