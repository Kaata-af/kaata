import assert from "node:assert/strict";
import { ltrIsolate } from "../bidi";
import { formatMoneyAmount } from "../money";
import { transferCopy } from "../transfer-copy";
import type { TransferAccount, TransferDraft } from "../transfer-model";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class TransferError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function fixture(
  locale: TransferDraft["locale"] = "en",
  currencies = ["AFN", "USD", "XAU"],
  conversion = false,
) {
  const hooks = uiHooks();
  const copy = transferCopy[locale];
  const state = {
    account: "owner",
    canCreate: true,
    canAddPerson: true,
    routes: [] as unknown[],
    pending: false,
    warning: false,
    accounts: [
      { id: "a", name: "Ahmad", balances: { USD: -12, AFN: 200 } },
      { id: "b", name: "Maryam", phone: "+93700123456", balances: { USD: 8.25, AFN: 100 } },
      { id: "c", name: "Sara", balances: { USD: 0 } },
    ] as TransferAccount[],
  };
  const commits: { draft: TransferDraft; reviewed: { from: number; to: number } }[] = [];
  const messages: string[] = [];
  const gate = deferred<void>();
  let back = 0;
  let refresh = () => {};
  const noSubscription = () => ({ remove() {} });
  const Screen = compileUI("../../app/transfer", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-router": {
      Redirect: "Redirect",
      Stack: { Screen: "StackScreen" },
      useRouter: () => ({ back: () => back++, push: (route: unknown) => state.routes.push(route) }),
      useLocalSearchParams: () =>
        conversion ? { convert: "a", currency: "USD" } : { from: "a", currency: "USD" },
      useFocusEffect: (fn: () => void | (() => void)) => hooks.react.useEffect(fn, [fn]),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "react-native": {
      AppState: { addEventListener: noSubscription },
      BackHandler: { addEventListener: noSubscription },
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      ActivityIndicator: "Spinner",
      KeyboardAvoidingView: "Keyboard",
      FlatList: "List",
      View: "View",
      Text: "Text",
      ScrollView: "ScrollView",
      Pressable: "Pressable",
      useWindowDimensions: () => ({ width: locale === "en" ? 390 : 320, fontScale: 1 }),
      StyleSheet: { create: (styles: unknown) => styles },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/BalanceCardGlass": { BalanceCardGlass: "Glass" },
    "../components/Button": { Button: "Button" },
    "../components/CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "../components/CurrencySelector": { CurrencySelector: "Currency" },
    "../components/EmptyState": { EmptyState: "Empty" },
    "../components/FormField": { FormField: "Input" },
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../components/Toast": { useToast: () => ({ push: (m: string) => messages.push(m) }) },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: state.account }) },
    "../lib/calendar": { useCalendar: () => "gregory" },
    "../lib/colors": require("../colors"),
    "../lib/currency": {
      hasCurrencyChoice: (value: string, options: string[]) =>
        options.some((code) => code !== value),
      getEnabledCurrencies: async () => currencies,
      getCurrentCurrencyCode: () => "AFN",
    },
    "../lib/customer-reference": compileUI("../customer-reference", {
      "./direction": { ltrIsolate },
    }),
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => "book",
      getAccountIdSync: () => state.account,
      isLimitedVault: () => false,
      onAccountIdentityChanged: () => () => {},
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/digits": require("../digits"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": {
      formatAmount: formatMoneyAmount,
      formatDate: (d: number) => new Date(d).toDateString(),
    },
    "../lib/i18n": { t: (s: string) => s, getLocale: () => locale },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: unknown, cb: () => void) => {
        refresh = cb;
      },
    },
    "../lib/money": require("../money"),
    "../lib/pro": { usePro: () => ({ account: state.account }) },
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/search": require("../search"),
    "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/transfer-copy": { transferCopy },
    "../lib/use-vault-role": { useActiveVaultWriteCaps: () => ({ ...state, resolved: true }) },
    "../lib/transfer-model": require("../transfer-model"),
    "../lib/transfers": {
      TransferError,
      readTransferAccounts: async () => ({
        accounts: structuredClone(state.accounts),
        canCreate: state.canCreate,
      }),
      transferCreditWarning: async () => state.warning,
      createTransfer: async (
        _: unknown,
        vault: string,
        draft: TransferDraft,
        reviewed: { from: number; to: number },
      ) => {
        assert.equal(vault, "book");
        commits.push({ draft, reviewed });
        await gate.promise;
        return { transferId: "paired", pending: state.pending };
      },
    },
  }).default;
  const render = () =>
    hooks.render(() => {
      const gate = Screen();
      return typeof gate.type === "function" ? gate.type(gate.props) : gate;
    });
  const flush = async () => {
    await settleUI();
    render();
  };
  const get = (type: string, index = 0) =>
    nodes(hooks.tree).filter((n) => n.type === type)[index].props;
  const id = (testID: string) => nodes(hooks.tree).find((n) => n.props.testID === testID)?.props;
  const text = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Text")
      .map((n) => n.props.children)
      .flat()
      .join(" ");
  const select = () => {
    id("transfer-to")!.onPress();
    render();
    assert.deepEqual(
      get("List").data.map((a: TransferAccount) => a.id),
      ["b", "c"],
    );
    get("Input").onChangeText("sar");
    render();
    assert.equal(get("List").data[0].id, "c");
    get("Input").onChangeText("۰۷۰۰۱۲۳۴۵۶");
    render();
    const list = get("List");
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].id, "b");
    list.renderItem({ item: list.data[0] }).props.onPress();
    render();
  };
  const enter = (s: string) => {
    id("transfer-from-amount")!.onChangeText(s);
    render();
  };
  const review = async () => {
    assert.equal(get("Button").label, copy.review);
    assert.equal(get("Button").disabled, false);
    await get("Button").onPress();
    await flush();
    assert.equal(get("Button").label, copy.confirm);
    assert.equal(commits.length, 0);
  };
  return {
    hooks,
    copy,
    state,
    commits,
    messages,
    gate,
    get,
    id,
    text,
    flush,
    select,
    enter,
    review,
    render,
    reload: async () => {
      refresh();
      await flush();
    },
    ready: async () => {
      render();
      await flush();
    },
    backs: () => back,
  };
}

async function peerDetails() {
  const hooks = uiHooks();
  let account = "owner",
    limited = false;
  let refresh = () => {};
  let access = () => {};
  let identity = () => {};
  let gate: ReturnType<typeof deferred<void>> | undefined;
  const Peer = compileUI("../../components/TransferPeerDetails", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": {
      useFocusEffect: (fn: () => void | (() => void)) => hooks.react.useEffect(fn, [fn]),
    },
    "react-native": { Text: "Text", View: "View", StyleSheet: { create: (s: unknown) => s } },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: account }) },
    "../lib/colors": require("../colors"),
    "../lib/db-tx": {
      getAccountIdSync: () => account,
      getActiveVaultIdSyncMaybe: () => "book",
      isLimitedVault: () => limited,
      onAccountIdentityChanged: (f: () => void) => {
        identity = f;
        return () => {};
      },
      onLimitedAccessChanged: (f: () => void) => {
        access = f;
        return () => {};
      },
    },
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      textDir: () => ({}),
      useIsRTL: () => true,
    },
    "../lib/format": { formatAmount: formatMoneyAmount },
    "../lib/i18n": { getLocale: () => "fa" },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: string, f: () => void) => {
        refresh = f;
      },
    },
    "../lib/tokens": { space: {}, typography: {} },
    "../lib/transfer-copy": { transferCopy },
    "../lib/transfers": {
      readTransferPeer: async (_: unknown, vault: string, id: string) => {
        assert.equal(vault, "book");
        assert.equal(id, "leg");
        await gate?.promise;
        return { name: "Maryam", side: "to", amount: 1234.5, currency: "AFN" };
      },
    },
  }).TransferPeerDetails;
  const render = () => hooks.render(() => Peer({ vault: "book", account: "owner", id: "leg" }));
  render();
  await settleUI();
  const loaded = JSON.stringify(render());
  assert.ok(loaded.includes("Maryam") && loaded.includes("1,234.50 AFN"));
  assert.ok(loaded.includes(transferCopy.fa.to) && loaded.includes(transferCopy.fa.reverseHint));
  gate = deferred<void>();
  refresh();
  await settleUI();
  limited = true;
  access();
  gate.resolve();
  await settleUI();
  assert.equal(render(), null, "A late result cannot outlive full access");
  limited = false;
  access();
  await settleUI();
  assert.ok(JSON.stringify(render()).includes("Maryam"));
  account = "replacement";
  identity();
  assert.equal(render(), null);
  hooks.unmount();
}

async function main() {
  for (const outstanding of [200, -200]) {
    const f = fixture("en", ["AFN", "USD"], true);
    f.state.accounts = [{ id: "a", name: "Ahmad", balances: { USD: outstanding } }];
    await f.ready();
    assert.equal(f.get("Header").title, f.copy.convert);
    f.enter("201");
    f.id("transfer-to-amount")!.onChangeText("6500");
    f.render();
    await f.get("Button").onPress();
    f.render();
    assert.ok(f.text().includes(f.copy.convertAmount));
    f.enter("200");
    await f.review();
    f.gate.resolve();
    await f.get("Button").onPress();
    assert.equal(f.commits.length, 1);
    const { fromId, toId, fromCurrency, toCurrency, exchangeSource } = f.commits[0].draft;
    assert.equal(fromId, toId);
    assert.deepEqual(
      [fromCurrency, toCurrency, exchangeSource],
      outstanding > 0 ? ["AFN", "USD", "to"] : ["USD", "AFN", "from"],
    );
    f.hooks.unmount();
  }
  const single = fixture("en", ["AFN"]);
  await single.ready();
  assert.ok(!nodes(single.hooks.tree).some((node) => node.type === "Currency"));
  assert.equal(single.id("transfer-from-amount")!.label, "Amount (AFN)");
  single.select();
  single.enter("5");
  await single.review();
  assert.ok(single.text().includes("AFN"));
  single.hooks.unmount();

  const metals = fixture();
  await metals.ready();
  assert.deepEqual(metals.get("Currency").allowedCurrencies, ["AFN", "USD", "XAU"]);
  metals.hooks.unmount();
  await peerDetails();
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture(locale);
    await f.ready();
    assert.equal(f.get("Currency").value, "USD");
    assert.equal(f.id("transfer-from")!.accessibilityValue.text, "Ahmad · " + ltrIsolate("#A"));
    f.select();
    f.enter("10.001");
    assert.equal(f.get("Button").disabled, true);
    f.enter("۱۰٫۲۵");
    assert.equal(f.id("transfer-to-amount"), undefined, "One amount in the same currency");
    f.id("transfer-swap")!.onPress();
    f.render();
    assert.equal(
      f.id("transfer-from")!.accessibilityValue.text,
      "Maryam · " + ltrIsolate("+93700123456"),
    );
    assert.equal(f.id("transfer-from-amount")!.value, "۱۰٫۲۵");
    f.id("transfer-swap")!.onPress();
    f.render();
    f.get("Input", 1).onChangeText("  remittance  ");
    f.render();
    await f.review();
    assert.ok(f.text().includes(ltrIsolate("#A")));
    assert.ok(f.text().includes(ltrIsolate("+93700123456")));
    assert.ok(f.text().includes("−1.75 USD"));
    assert.ok(f.text().includes("−2 USD"));
    assert.ok(f.text().includes(f.copy.reverseHint));
    f.get("Header").onBack();
    f.render();
    f.get("Currency", 1).onChange("AFN");
    f.render();
    assert.equal(f.get("Button").disabled, true, "No guessed conversion");
    f.id("transfer-to-amount")!.onChangeText("717.50");
    f.render();
    assert.ok(f.text().includes("1 USD ≈ 70 AFN"));
    f.state.warning = true;
    f.state.pending = locale !== "en";
    await f.review();
    assert.ok(f.text().includes(f.copy.creditWarning));
    assert.ok(f.text().includes("−617.50 AFN"));
    const confirm = f.get("Button").onPress;
    const once = confirm();
    await confirm();
    await settleUI();
    assert.equal(f.commits.length, 1);
    assert.deepEqual(f.commits[0].reviewed, { from: -12, to: 100 });
    const { occurredAtMs, ...draft } = f.commits[0].draft;
    assert.ok(occurredAtMs > 0);
    assert.deepEqual(draft, {
      fromId: "a",
      toId: "b",
      fromAmount: 10.25,
      toAmount: 717.5,
      fromCurrency: "USD",
      toCurrency: "AFN",
      locale,
      note: "remittance",
    });
    f.gate.resolve();
    await once;
    await confirm();
    assert.equal(f.commits.length, 1);
    assert.equal(f.backs(), 1);
    assert.deepEqual(f.messages, [f.state.pending ? f.copy.pending : f.copy.saved]);
    f.hooks.unmount();
  }
  const namesakes = fixture("fa");
  namesakes.state.accounts = [
    { id: "a", name: "Ali", balances: {} },
    { id: "customer-abc12345", name: "Ali", balances: {} },
    { id: "customer-abc12346", name: "Ali", balances: {} },
  ];
  await namesakes.ready();
  namesakes.id("transfer-to")!.onPress();
  namesakes.render();
  const list = namesakes.get("List");
  const options = list.data.map((item: TransferAccount) => list.renderItem({ item }).props);
  for (const [i, reference] of ["#ABC12345", "#ABC12346"].entries()) {
    assert.ok(options[i].accessibilityLabel.includes(ltrIsolate(reference)));
    assert.ok(nodes(options[i].children).some((n) => n.props.children === ltrIsolate(reference)));
  }
  options[1].onPress();
  namesakes.render();
  const selected = ltrIsolate("#ABC12346");
  assert.equal(namesakes.id("transfer-to")!.accessibilityValue.text, "Ali · " + selected);
  assert.ok(namesakes.text().includes(selected));
  namesakes.enter("10");
  await namesakes.review();
  assert.ok(namesakes.text().includes(selected));
  assert.ok(!namesakes.text().includes("#ABC12345"));
  namesakes.hooks.unmount();
  const fx = fixture();
  fx.state.accounts[1].currency = "AFN";
  await fx.ready();
  fx.select();
  assert.equal(fx.get("Currency", 1).value, "AFN");
  assert.ok(fx.id("transfer-to-amount"));
  fx.hooks.unmount();
  const f = fixture();
  await f.ready();
  f.select();
  f.enter("1");
  nodes(f.hooks.tree)
    .find((n) => n.props.accessibilityState?.expanded === false)!
    .props.onPress();
  f.render();
  const day = f.get("Calendar");
  day.onTyping(true);
  await f.get("Button").onPress();
  await f.flush();
  assert.equal(f.get("Button").label, f.copy.review, "Half a typed date is not reviewed");
  assert.ok(f.text().includes("person.date.typeFinish"));
  day.onTyping(false);
  await f.review();
  f.state.accounts[1].balances.USD = 3;
  await f.get("Button").onPress();
  await f.flush();
  assert.equal(f.commits.length, 0);
  assert.ok(f.text().includes(f.copy.changed));
  await f.review();
  f.state.accounts[0].name = "Replacement";
  await f.reload();
  assert.equal(f.get("Button").label, f.copy.back);
  f.state.canCreate = false;
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.access);
  assert.equal(f.text().includes("Replacement"), false);
  f.state.canCreate = true;
  f.state.canAddPerson = false;
  f.state.accounts.splice(1);
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.noAccounts);
  assert.equal(f.get("Empty").action, undefined);
  f.state.canAddPerson = true;
  f.render();
  const add = f.get("Empty").action.props.onPress;
  add();
  add();
  assert.deepEqual(f.state.routes, [
    { pathname: "/person/new", params: { mode: "add", returnTo: "transfer" } },
  ]);
  f.state.account = "another owner";
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.access);
  f.hooks.unmount();
  console.log(
    "PASS mobile transfer UI in EN/FA/PS, local phone search, swap, signed previews, explicit FX, confirmation, stale data, access and duplicate taps",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
