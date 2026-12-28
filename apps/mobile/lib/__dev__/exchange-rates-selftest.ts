// Optional exchange rates on the phone: the real store, screens and price
// buttons against a small server that keeps the rules of
// internal/sync/exchange_rates.go.
import assert from "node:assert/strict";
import * as exchangeRates from "../exchange-rates";
import { ratesCopy } from "../rates-copy";
import { compileUI, nodes } from "./ui-fixture";
import { uiTree } from "./ui-tree";

const r = ratesCopy.en;
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => {
  for (let i = 0; i < 6; i++) await wait();
};
const realNow = Date.now;
let clock = new Date(2026, 11, 24, 12).getTime();
Date.now = () => clock;
const minutes = (count: number) => count * 60_000;

const market = {
  "USD/AFN": { buy: "67.5", sell: "67.7", at: clock - minutes(20), was: "67.6" },
  "EUR/AFN": { buy: "72.3", sell: "72.5", at: clock - minutes(20) },
  "PKR/AFN": { buy: "0.236", sell: "0.238", at: clock - minutes(20) },
};

function server() {
  const kept = new Map<string, any>();
  const state = {
    offline: false,
    status: 0,
    canManage: true,
    requests: [] as { method: string; vault: string; body?: any }[],
    settings: (vault: string) =>
      kept.get(vault) ?? { revision: 0, source: "off", currency: "", total: false, own: {} },
    set: (vault: string, settings: any) => kept.set(vault, settings),
    fetch: async (url: string, init: RequestInit) => {
      const vault = /\/v1\/vaults\/([^/]+)\/exchange-rates$/.exec(url)![1];
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      state.requests.push({ method: init.method!, vault, ...(body ? { body } : {}) });
      assert.match((init.headers as any).Authorization, /^Bearer jwt-/);
      assert.equal(new Headers(init.headers).get("X-Kaata-Book-Version"), vault === "shop" ? "4" : null);
      await wait();
      if (state.offline) throw new TypeError("Network request failed");
      if (state.status) return Response.json({ error_code: "no" }, { status: state.status });
      let settings = state.settings(vault);
      if (body) {
        if (body.revision !== settings.revision)
          return Response.json({ error_code: "exchange_rates_conflict" }, { status: 409 });
        settings = { ...body, revision: body.revision + 1 };
        kept.set(vault, settings);
      }
      const on = settings.source !== "off" && settings.source !== "own";
      return Response.json({
        settings,
        can_manage: state.canManage,
        market: on ? { checked_at: clock, failed: false, prices: market } : null,
        world: on
          ? {
              checked_at: clock,
              failed: false,
              at: clock,
              per_dollar: { AFN: "67", IRR: "2011399" },
            }
          : null,
      });
    },
  };
  return state;
}
type Net = ReturnType<typeof server>;

/** One start of the app. `disk` outlives it, as app_meta does. */
function phone(net: Net, disk = new Map<string, string>(), account: string | null = "matee") {
  const ui = uiTree();
  const { react, jsx } = ui;
  Object.assign(react, {
    useSyncExternalStore(subscribe: (work: () => void) => () => void, read: () => unknown) {
      const [, again] = react.useState(0);
      react.useEffect(() => subscribe(() => again((n: number) => n + 1)), [subscribe]);
      return read();
    },
  });
  const at = { vault: "shop", account, limited: false };
  const timers = new Set<() => void>();
  const identity = new Set<() => void>();
  const appState = { currentState: "active", addEventListener: () => ({ remove() {} }) };
  const session = () => ({ jwt: at.account && "jwt-" + at.account, accountId: at.account });
  class SessionChangedError extends Error {}
  const dbTx = {
    getDb: async () => ({
      getFirstAsync: async (_query: string, id: string) =>
        id === "shop" ? { legacy_currency: "IRR", version: "4" } : null,
    }),
    getActiveVaultIdSyncMaybe: () => at.vault,
    getSessionAccountIdSync: () => at.account,
    isLimitedVault: () => at.limited,
    onAccountIdentityChanged: (work: () => void) => {
      identity.add(work);
      return () => identity.delete(work);
    },
    onLimitedAccessChanged: (work: () => void) => {
      identity.add(work);
      return () => identity.delete(work);
    },
  };
  const store = compileUI(
    "../exchange-rates-store",
    {
      react,
      "react-native": { AppState: appState },
      "./api": { getBackendUrl: async () => "https://test.invalid" },
      "./auth": {
        SessionChangedError,
        captureCurrentSession: async () => session(),
        applyForCurrentSession: async (one: any, work: () => Promise<unknown>) => {
          if (one.accountId !== at.account) throw new SessionChangedError();
          return work();
        },
      },
      "./db": {
        getAppMeta: async (key: string) => disk.get(key) ?? null,
        setAppMeta: async (key: string, value: string) => void disk.set(key, value),
      },
      "./db-tx": dbTx,
      "./exchange-rates": exchangeRates,
    },
    {
      fetch: net.fetch,
      setInterval: (work: () => void) => {
        timers.add(work);
        return work;
      },
      clearInterval: (work: () => void) => timers.delete(work),
    },
  );
  const routes: string[] = [];
  const toasts: string[] = [];
  const shared = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "View",
      Linking: { openURL: async () => {} },
      Platform: { OS: "android" },
      Pressable: "Pressable",
      ScrollView: "View",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Switch: "Switch",
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "View" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": { useRouter: () => ({ push: (to: string) => routes.push(to), back() {} }) },
  };
  const lib = {
    colors: require("../colors"),
    currency: {
      CURRENCIES: ["AFN", "USD", "EUR", "PKR", "TRY", "XAU"].map((code) => ({ code })),
      getCurrencyName: (code: string) => code,
      getEnabledCurrencies: async () => ["AFN", "USD", "PKR", "XAU"],
    },
    "db-tx": dbTx,
    direction: {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => false,
    },
    "exchange-quote": require("../exchange-quote"),
    "exchange-rates": exchangeRates,
    "exchange-rates-store": store,
    format: { formatTime: () => "11:40" },
    i18n: { getLocale: () => "en", t: String },
    money: require("../money"),
    "price-message": require("../price-message"),
    "rate-time": { rateTime: () => "11:40" },
    "rates-copy": require("../rates-copy"),
    "rates-model": require("../rates-model"),
    "receipt-method": require("../receipt-method"),
    tokens: { gutter: {}, radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
    "transaction-date": require("../transaction-date"),
    "transaction-view": require("../transaction-view"),
  };
  const components: Record<string, any> = {
    BottomSheet: { BottomSheet: "BottomSheet" },
    Button: { Button: "Button" },
    CurrencyPickerSheet: { CurrencyPickerSheet: "CurrencyPicker" },
    CurrencySelector: { CurrencySelector: "Currency" },
    EmptyState: { EmptyState: "Empty" },
    EntrySaveBar: { EntrySaveBar: "SaveBar" },
    FormField: { FormField: "Field", LTR_INPUT: {} },
    LoadingSkeleton: { LoadingSkeleton: "Loading" },
    PageSheet: { SheetKeyboardAvoidingView: "View", SheetScrollView: "View" },
    ProtectedModal: { ProtectedModal: "Modal" },
    SignInHere: { SignInHere: "SignIn" },
    SettingsScreen: { NavRow: "NavRow", ScreenHeader: "Header", SectionGap: "Gap" },
    SheetBackdrop: { useSheetMotionPreference: () => false },
    SheetSurface: { SheetSurface: "View" },
    Toast: { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
    useDraftDismissal: {
      useDraftDismissal: (_dirty: boolean, _busy: boolean, close: () => void) => ({
        sheet: "dismissible",
        dismiss: close,
        dialog: null,
      }),
    },
  };
  const files = (depth: string, folder: string, parts: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(parts).map(([name, value]) => [depth + folder + name, value]),
    );
  const build = (file: string) => {
    const depth = file.startsWith("app/vault") ? "../../" : "../";
    const own = file.startsWith("components/");
    return compileUI("../../" + file, {
      ...shared,
      ...files(depth, "lib/", lib),
      ...(own ? files("./", "", components) : files(depth, "components/", components)),
    });
  };
  components.RateSuggestion = build("components/RateSuggestion");
  components.OwnPrices = build("components/OwnPrices");
  components.RatesSignIn = build("components/RatesSignIn");
  const find = (type: string, match: Record<string, unknown> = {}) =>
    nodes(ui.tree).find(
      (node) =>
        node.type === type &&
        Object.entries(match).every(([key, value]) => node.props[key] === value),
    )?.props;
  const texts = () =>
    nodes(ui.tree)
      .filter((node) => node.type === "Text")
      .map((node) =>
        [node.props.children]
          .flat(3)
          .filter((part) => typeof part === "string")
          .join(""),
      );
  return {
    at,
    disk,
    store: store as typeof import("../exchange-rates-store"),
    routes,
    toasts,
    find,
    texts,
    build,
    shows: (text: string) => texts().some((one) => one.includes(text)),
    tick: async () => {
      timers.forEach((work) => work());
      await settle();
    },
    signedInAs: async (next: string | null) => {
      at.account = next;
      identity.forEach((work) => work());
      await settle();
    },
    appState,
    timers,
    stop: () => ui.unmount(),
    open: async (component: any, props: Record<string, unknown> = {}) => {
      ui.mount(jsx(component, props));
      await settle();
    },
  };
}

const twoCurrencies = [
  { currency: "AFN", collect: 1000, pay: 0 },
  { currency: "USD", collect: 0, pay: 10 },
];

async function offUntilSomeoneSwitchesThemOn() {
  const net = server();
  const app = phone(net);
  const { CombinedTotal } = app.build("components/CombinedTotal");
  await app.open(CombinedTotal, { balances: twoCurrencies });
  assert.equal(net.requests.length, 1);
  assert.ok(!app.find("Pressable"), "No total until somebody asks for one");
  // Asked again after an hour, not every few minutes.
  clock += minutes(30);
  await app.tick();
  assert.equal(net.requests.length, 1);
  clock += minutes(31);
  await app.tick();
  assert.equal(net.requests.length, 2);
  // Switched on somewhere else, the phone finds out by itself.
  net.set("shop", { revision: 4, source: "sarai-shahzada", currency: "AFN", total: true, own: {} });
  clock += minutes(61);
  await app.tick();
  const line = app.find("Pressable", { testID: "combined-total" })!;
  assert.equal(line.accessibilityLabel, "All in AFN, home.total.net.collect: ≈ 324 AFN");
  // Then every five minutes, and never while the app is in the background.
  const asked = net.requests.length;
  clock += minutes(4);
  await app.tick();
  assert.equal(net.requests.length, asked);
  app.appState.currentState = "background";
  clock += minutes(20);
  await app.tick();
  assert.equal(net.requests.length, asked);
  app.appState.currentState = "active";
  await app.tick();
  assert.equal(net.requests.length, asked + 1);
  // Another kaata decides for itself.
  app.at.vault = "second";
  await app.open(CombinedTotal, { balances: twoCurrencies });
  assert.ok(!app.find("Pressable"));
  app.stop();
  assert.equal(app.timers.size, 0, "Nothing keeps asking after the last screen closed");
}

async function theTotalSaysWhatItIsMadeOf() {
  const net = server();
  net.set("shop", { revision: 1, source: "sarai-shahzada", currency: "AFN", total: true, own: {} });
  const app = phone(net);
  const { CombinedTotal } = app.build("components/CombinedTotal");
  await app.open(CombinedTotal, {
    balances: [...twoCurrencies, { currency: "XAU", collect: 2, pay: 0 }],
  });
  app.find("Pressable", { testID: "combined-total" })!.onPress();
  await settle();
  assert.equal(app.find("BottomSheet")!.visible, true);
  for (const text of ["≈ 1,000 AFN", "≈ 676 AFN", "1 USD = 67.60 AFN", "Without XAU (no rate)"])
    assert.ok(app.shows(text), text + "\n" + app.texts().join("\n"));
  assert.ok(app.shows("Sarai Shahzada, Kabul · 11:40"));
  app.find("BottomSheet")!.actions[0].onPress();
  assert.deepEqual(app.routes, ["/rates"]);
  // One currency needs no total, and half of a shared account would be wrong.
  await app.open(CombinedTotal, { balances: twoCurrencies.slice(0, 1) });
  assert.ok(!app.find("Pressable"));
  await app.open(CombinedTotal, {
    balances: [...twoCurrencies.slice(0, 1), { ...twoCurrencies[1], pending: true }],
  });
  assert.ok(!app.find("Pressable"));
  await app.open(CombinedTotal, { balances: undefined });
  assert.ok(!app.find("Pressable"));
}

async function settings() {
  const net = server();
  const app = phone(net);
  const { default: Settings } = app.build("app/vault/rates");
  await app.open(Settings);
  assert.equal(app.find("Switch", { testID: "rates-on" })!.value, false);
  assert.ok(!app.find("Button"), "Nothing to save yet");
  assert.ok(!app.find("Currency"), "The choices only follow the switch");
  app.find("Switch", { testID: "rates-on" })!.onValueChange(true);
  await settle();
  app.find("Pressable", { testID: "rates-source-khorasan-market" })!.onPress();
  app.find("Switch", { testID: "rates-total" })!.onValueChange(true);
  await settle();
  assert.deepEqual(app.find("Currency")!.allowedCurrencies, ["AFN", "USD", "PKR"]);
  assert.equal(net.requests.filter(({ method }) => method === "PUT").length, 0);
  app.find("Button")!.onPress();
  await settle();
  assert.deepEqual(net.requests.at(-1), {
    method: "PUT",
    vault: "shop",
    body: { revision: 0, source: "khorasan-market", currency: "AFN", total: true, own: {} },
  });
  assert.deepEqual(app.toasts, [r.saved]);
  assert.ok(!app.find("Button"));
  app.find("NavRow")!.onPress();
  assert.deepEqual(app.routes, ["/rates"]);

  // Somebody else changes them while this phone is about to.
  net.set("shop", { ...net.settings("shop"), revision: 7, source: "world" });
  app.find("Switch", { testID: "rates-on" })!.onValueChange(false);
  await settle();
  app.find("Button")!.onPress();
  await settle();
  assert.equal(net.settings("shop").source, "world", "Nobody's choice is undone");
  assert.ok(app.shows(r.stale));
  assert.equal(
    app.find("Pressable", { testID: "rates-source-world" })!.accessibilityState.checked,
    true,
  );
  assert.equal(app.find("Switch", { testID: "rates-on" })!.value, true);

  // Without a connection nothing is lost and nothing is claimed.
  app.find("Switch", { testID: "rates-total" })!.onValueChange(false);
  await settle();
  net.offline = true;
  app.find("Button")!.onPress();
  await settle();
  assert.ok(app.shows(r.failed));
  assert.equal(app.find("Switch", { testID: "rates-total" })!.value, false);
  net.offline = false;
  app.find("Button")!.onPress();
  await settle();
  assert.equal(net.settings("shop").total, false);
  assert.ok(!app.shows(r.failed));

  // A clerk sees the choice and cannot change it.
  net.canManage = false;
  await app.store.refreshRates();
  await settle();
  assert.equal(app.find("Switch", { testID: "rates-on" })!.disabled, true);
  assert.ok(app.shows(r.managers) && !app.find("Button"));
}

async function theBoardAndOwnPrices() {
  const net = server();
  net.set("shop", {
    revision: 1,
    source: "sarai-shahzada",
    currency: "AFN",
    total: false,
    own: {},
  });
  const app = phone(net);
  const { default: Rates } = app.build("app/rates");
  await app.open(Rates);
  const row = (code: string) =>
    app.find("View", { testID: "rate-row-" + code })?.accessibilityLabel;
  assert.equal(row("USD"), "USD, 1 USD, Buy 67.50, Sell 67.70, Up by 0.10");
  assert.equal(row("PKR"), "PKR, 1,000 PKR, Buy 236, Sell 238");
  assert.equal(row("EUR"), undefined, "Only the money of this kaata, until asked for more");
  app.find("Pressable", { testID: "rates-more" })!.onPress();
  await settle();
  assert.equal(row("EUR"), "EUR, 1 EUR, Buy 72.30, Sell 72.50");

  app.find("Field", { testID: "convert-amount" })!.onChangeText("۲۰۰");
  await settle();
  assert.ok(app.shows("13,500 AFN") && app.shows("13,540 AFN"), app.texts().join("\n"));
  app.find("Pressable", { testID: "convert-swap" })!.onPress();
  await settle();
  assert.ok(app.shows("2.96 USD"));

  app.find("Button", { label: r.setMine })!.onPress();
  await settle();
  const own = (side: string, pair = "USD/AFN") =>
    app.find("Field", { testID: `own-${pair}-${side}` })!;
  assert.deepEqual([own("buy").value, own("buy").placeholder], ["", "67.50"]);
  app
    .find("Field", { testID: "own-prices-message" })!
    .onChangeText("دالر خرید 68.10 فروش 68.30\nسلام");
  await settle();
  assert.deepEqual([own("buy").value, own("sell").value], ["68.10", "68.30"]);
  assert.ok(app.shows(r.readOne));
  own("sell").onChangeText("60");
  await settle();
  app.find("Button", { label: "entry.save" })!.onPress();
  await settle();
  assert.ok(app.shows(r.invalid));
  assert.equal(net.requests.filter(({ method }) => method === "PUT").length, 0);
  own("sell").onChangeText("68.30");
  await settle();
  app.find("Button", { label: "entry.save" })!.onPress();
  await settle();
  assert.deepEqual(net.settings("shop").own, {
    "USD/AFN": { buy: "68.1", sell: "68.3", at: clock },
  });
  assert.deepEqual(app.toasts, [r.savedMine]);
  assert.ok(!app.find("Modal"));
  assert.equal(row("USD"), "USD, 1 USD, Buy 68.10, Sell 68.30, My price, 11:40");
  assert.ok(app.shows("Market 67.50"));

  // Somebody switches them off while the page is open.
  net.set("shop", { ...net.settings("shop"), revision: 9, source: "off" });
  await app.store.refreshRates();
  await settle();
  assert.equal(app.find("Empty")!.title, r.settings);
}

/** The sign-in, or the right to see them, can go while a page is open. */
async function neverWaitsForNobody() {
  for (const page of ["app/rates", "app/vault/rates"]) {
    const net = server();
    net.set("shop", { revision: 1, source: "world", currency: "AFN", total: false, own: {} });
    const app = phone(net);
    const { default: Page } = app.build(page);
    await app.open(Page);
    const there = () =>
      page === "app/rates" ? app.shows(r.hint) : !!app.find("Switch", { testID: "rates-on" });
    assert.ok(there(), page);
    await app.signedInAs(null);
    assert.ok(!app.find("Loading"), "Nothing is on its way");
    assert.ok(!there());
    assert.equal(app.find("Empty")!.subtitle, r.signIn);
    assert.ok(!app.find("SignIn"), "Nobody is sent anywhere on their own");
    app.find("Empty")!.action.props.onPress();
    await settle();
    assert.ok(app.find("SignIn"));
    app.find("SignIn")!.onClose();
    await settle();
    assert.ok(!app.find("SignIn") && app.find("Empty"));
    await app.signedInAs("matee");
    assert.ok(there(), "The page goes on where it was");
    assert.ok(!app.find("Empty"));
    app.at.limited = true;
    await app.signedInAs("matee");
    assert.ok(!app.find("Loading") && !there());
    assert.ok(app.shows(r.loadError) || app.find("Empty")!.title === r.loadError);
    app.stop();
    // Opened without a sign-in it says the same.
    const out = phone(net, new Map(), null);
    await out.open(out.build(page).default);
    assert.ok(!out.find("Loading"));
    assert.equal(out.find("Empty")!.subtitle, r.signIn);
    await out.signedInAs("matee");
    assert.ok(!out.find("Empty") && !out.find("Loading"));
    out.stop();
  }
}

async function thePhoneKeepsTheLastPrices() {
  const net = server();
  net.set("shop", { revision: 1, source: "sarai-shahzada", currency: "AFN", total: true, own: {} });
  const first = phone(net);
  const total = (app: ReturnType<typeof phone>) =>
    app.build("components/CombinedTotal").CombinedTotal;
  await first.open(total(first), { balances: twoCurrencies });
  assert.ok(first.find("Pressable"));
  first.stop();

  net.offline = true;
  clock += minutes(600);
  const later = phone(net, first.disk);
  await later.open(total(later), { balances: twoCurrencies });
  assert.ok(later.find("Pressable"), "The last prices are there without a connection");
  // They belong to one account. Signing out hides them at once.
  await later.signedInAs(null);
  assert.ok(!later.find("Pressable"));
  await later.signedInAs("someone-else");
  assert.ok(!later.find("Pressable"));
  await later.signedInAs("matee");
  assert.ok(later.find("Pressable"));
  later.stop();

  // Someone who may no longer read the kaata loses the copy too.
  net.offline = false;
  net.status = 403;
  const removed = phone(net, first.disk);
  await removed.open(total(removed), { balances: twoCurrencies });
  assert.ok(!removed.find("Pressable"));
  removed.stop();
  net.offline = true;
  const again = phone(net, first.disk);
  await again.open(total(again), { balances: twoCurrencies });
  assert.ok(!again.find("Pressable"));
  again.stop();

  // A copy that cannot be read is no reason to fail.
  net.offline = false;
  net.status = 0;
  const broken = phone(net, new Map([["exchange_rates:matee:shop", "{"]]));
  await broken.open(total(broken), { balances: twoCurrencies });
  assert.ok(broken.find("Pressable"));
}

async function priceButtons() {
  const net = server();
  const app = phone(net);
  const { AmountRate } = app.build("components/RateSuggestion");
  const { RateField } = app.build("components/RateField");
  const changes: unknown[] = [];
  const amounts = {
    from: { currency: "USD", minor: 10_000 },
    to: { currency: "AFN", minor: 0 },
    onChange: (...change: unknown[]) => changes.push(change),
  };
  await app.open(AmountRate, amounts);
  assert.ok(!app.find("Pressable"), "No price while the rates are off");
  net.set("shop", {
    revision: 1,
    source: "sarai-shahzada",
    currency: "AFN",
    total: false,
    own: {},
  });
  await app.store.refreshRates();
  await settle();
  assert.equal(
    app.find("Pressable", { testID: "rate-buy" })!.accessibilityLabel,
    "Use a rate: 1 USD, Buy 67.50 AFN",
  );
  assert.equal(changes.length, 0, "A price is only an offer");
  app.find("Pressable", { testID: "rate-sell" })!.onPress();
  assert.deepEqual(changes.pop(), ["to", "6770"]);
  await app.open(AmountRate, {
    ...amounts,
    from: { currency: "USD", minor: 0 },
    to: { currency: "AFN", minor: 675_000 },
  });
  app.find("Pressable", { testID: "rate-buy" })!.onPress();
  assert.deepEqual(changes.pop(), ["from", "100"]);
  await app.open(AmountRate, { ...amounts, from: { currency: "USD", minor: 0 } });
  assert.ok(!app.find("Pressable"), "There is nothing to convert yet");

  // The question is the one people ask, whichever way the bill keeps it.
  let rate = "";
  const field = () =>
    app.open(RateField, {
      currency: "AFN",
      code: "USD",
      rate,
      onChange: (next: string) => {
        rate = next;
      },
    });
  await field();
  assert.equal(app.find("Field")!.label, "How much AFN buys 1 USD?");
  app.find("Field")!.onChangeText("68.50");
  assert.equal(rate, "1/68.5");
  await field();
  assert.equal(app.find("Field")!.value, "68.50", "A typed zero stays in the field");
  app.find("Pressable", { testID: "rate-sell" })!.onPress();
  assert.equal(rate, "1/67.7");
  await field();
  assert.equal(app.find("Field")!.value, "67.7");
  app.find("Field")!.onChangeText("x");
  await field();
  assert.equal(app.find("Field")!.error, r.badRate);
}

async function main() {
  await offUntilSomeoneSwitchesThemOn();
  await theTotalSaysWhatItIsMadeOf();
  await settings();
  await theBoardAndOwnPrices();
  await neverWaitsForNobody();
  await thePhoneKeepsTheLastPrices();
  await priceButtons();
  Date.now = realNow;
  console.log("exchange rates: ok");
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
