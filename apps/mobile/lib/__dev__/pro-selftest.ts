import assert from "node:assert/strict";
import { compileUI } from "./ui-fixture";
import { parseStatus, proExpiry } from "../pro-model";

const allowed = ["developers.hesab.com"];
const id = "f81d4fae-7dec-41d0-a765-00a0c91e6bf6";
const trial = {
  status: "trial",
  subscription_expires_at: null,
  checkout_ready: true,
  store_ready: false,
  plans: [{ id: "web_pro_monthly", duration_months: 1, currency: "AFN", amount_minor: 20000 }],
  checkout_hosts: allowed,
  pending_order_id: null,
};
const paid = {
  ...trial,
  status: "active",
  subscription_expires_at: new Date(Date.now() + 600000).toISOString(),
};
assert.equal(proExpiry(parseStatus(trial)), 0);
assert.equal(proExpiry(parseStatus({ ...paid, status: "trial" })), 0);
assert.throws(() => parseStatus({ ...paid, subscription_expires_at: null }));
assert.throws(() => parseStatus({ ...paid, plans: [{ ...trial.plans[0], amount_minor: 0 }] }));
assert.throws(() => parseStatus({ ...paid, checkout_hosts: [".hesab.com"] }));

for (const locale of ["en", "fa", "ps"]) {
  const { proCopy } = compileUI("../pro-copy", { "./i18n": { getLocale: () => locale } });
  const copy = proCopy();
  assert.ok(copy.media && copy.viewing && copy.attach);
  assert.ok(!("ads" in copy || "badge" in copy || "privacyNote" in copy));
  assert.doesNotMatch(copy.hint, /ads|badge|تبلیغات|اعلانونو/i);
}

async function test() {
  let account: string | null = "account-a";
  let status: unknown = paid;
  let identity = () => {};
  let foreground = (_state: string) => {};
  let network = (_state: { isInternetReachable?: boolean; isConnected?: boolean }) => {};
  let removed = 0;
  const app = {
    currentState: "active",
    addEventListener: (_: string, next: typeof foreground) => {
      foreground = next;
      return { remove: () => removed++ };
    },
  };
  const timers = new Map<() => void, number>();
  const schedule = (fn: () => void, ms: number) => {
    timers.set(fn, ms);
    return fn;
  };
  const cancel = (fn: () => void) => timers.delete(fn);
  const timer = (ms: number) => {
    const task = [...timers.keys()].find((fn) => timers.get(fn) === ms);
    assert.ok(task, "expected a membership check in " + ms + "ms");
    return task;
  };
  let reads = 0;
  let renders = 0;
  let now = Date.now();
  let stop: undefined | (() => void);
  let finish: (() => void) | undefined;
  let hold = false;
  const cache = new Map<string, string>();
  const auth = {
    captureCurrentSession: async () => ({ accountId: account, jwt: account }),
    applyForCurrentSession: async (s: any, fn: () => unknown) => {
      if (account !== s.accountId) throw Error("wrong account");
      return fn();
    },
  };
  const pro = compileUI(
    "../pro",
    {
      react: {
        useSyncExternalStore: (subscribe: any, get: any) => {
          stop ??= subscribe(() => renders++);
          return get();
        },
      },
      "react-native": { AppState: app },
      "expo-network": {
        addNetworkStateListener: (next: typeof network) => {
          network = next;
          return { remove: () => removed++ };
        },
      },
      "expo-secure-store": {
        getItemAsync: async (k: string) => { if (k.endsWith("broken")) throw Error("locked"); return cache.get(k); },
        setItemAsync: async (k: string, v: string) => cache.set(k, v),
      },
      "./auth": auth,
      "./api": { getBackendUrl: async () => "https://example.invalid" },
      "./db-tx": {
        getSessionAccountIdSync: () => account,
        onAccountIdentityChanged: (fn: () => void) => {
          identity = fn;
          return () => {};
        },
      },
      "./pro-model": require("../pro-model"),
    },
    {
      Date: { now: () => now, parse: Date.parse },
      setTimeout: schedule,
      clearTimeout: cancel,
      setInterval: schedule,
      clearInterval: cancel,
      fetch: async (url: string) => {
        reads++;
        const value = status;
        assert.ok(url.endsWith("/v1/web-pro"));
        if (hold)
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        return { ok: true, json: async () => value };
      },
    },
  ) as typeof import("../pro");
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  try {
    assert.equal(await pro.savedGoldUntil("broken"), null);
    cache.set("pro.expiry.corrupt", "NaN");
    assert.equal(await pro.savedGoldUntil("corrupt"), null);
    assert.equal(pro.usePro().ready, false);
    await tick();
    assert.equal(pro.usePro().active, true);
    assert.equal(pro.hasGold(), true);
    assert.ok(!("showAds" in pro.usePro()), "membership does not control sponsor placement");
    const poll = timer(60_000);
    const readyRenders = renders;
    const one = pro.refreshPro();
    poll();
    assert.equal(pro.refreshPro(), one, "automatic checks share the current request");
    await one;
    assert.equal(reads, 2);
    assert.equal(renders, readyRenders, "an unchanged status does not rerender the ledger");

    // An operator revokes access then issues a replacement in the same session.
    status = trial;
    poll();
    await tick();
    assert.equal(pro.hasGold(), false);
    assert.equal(cache.get("pro.expiry.account-a"), "0");
    const grant = { ...paid, paid_expires_at: null };
    status = grant;
    timer(10_000)();
    await tick();
    assert.equal(pro.usePro().active, true);
    assert.equal(pro.hasGold(), true);
    assert.equal(
      cache.get("pro.expiry.account-a"),
      String(Date.parse(grant.subscription_expires_at)),
    );

    // A delayed response from before the re-grant cannot undo the latest check.
    status = trial;
    hold = true;
    const old = pro.refreshPro();
    await tick();
    hold = false;
    status = grant;
    const restored = await pro.refreshPro({ accountId: account, jwt: account, bindingVersion: 0 });
    assert.equal(restored?.status, "active");
    finish?.();
    assert.equal(await old, null);
    assert.equal(pro.hasGold(), true);

    status = trial;
    await pro.refreshPro();
    status = null;
    network({ isInternetReachable: false });
    await pro.refreshPro();
    assert.equal(pro.usePro().unavailable, true);
    status = grant;
    network({ isInternetReachable: true });
    await tick();
    assert.equal(pro.usePro().active, true, "connection recovery reads the latest grant");
    assert.ok(!pro.usePro().unavailable);
    const afterReconnect = reads;
    network({ isConnected: true });
    app.currentState = "background";
    poll();
    network({ isConnected: false });
    network({ isConnected: true });
    await tick();
    assert.equal(reads, afterReconnect, "no duplicate or background polling");
    app.currentState = "active";
    foreground("active");
    await tick();
    assert.equal(reads, afterReconnect + 1);
    hold = true;
    const read = pro.refreshPro();
    await tick();
    hold = false;
    account = "account-b";
    assert.equal(pro.hasGold(), false);
    status = trial;
    identity();
    await tick();
    finish?.();
    await read;
    assert.equal(pro.usePro().active, false, "stale paid read cannot switch accounts");
    assert.equal(pro.usePro().ready, true);
    status = paid;
    hold = true;
    const check = pro.refreshPro({ accountId: account, jwt: account, bindingVersion: 0 });
    await tick();
    hold = false;
    foreground("active");
    await tick();
    finish?.();
    assert.equal(
      (await check)?.status,
      "active",
      "a foreground sync cannot cancel an explicit check",
    );
    assert.equal(pro.usePro().active, true);
    status = { ...paid, subscription_expires_at: "2022-01-01T12:00:00Z" };
    await pro.refreshPro();
    assert.equal(pro.usePro().active, false);
    assert.equal(pro.hasGold(), false);
    account = null;
    identity();
    assert.equal(pro.usePro().active, false);
    account = "account-a";
    status = null;
    identity();
    await tick();
    assert.equal(pro.usePro().unavailable, true);
    assert.equal(pro.usePro().active, true, "offline membership belongs to the original account");
    assert.equal(pro.hasGold(), true);
    app.currentState = "background";
    const deadline = Date.parse(grant.subscription_expires_at);
    const expire = timer(deadline - now + 10);
    now = deadline + 10;
    const beforeExpiry = reads;
    expire();
    await tick();
    assert.equal(pro.hasGold(), false, "cached access expires without the server");
    assert.equal(pro.usePro().active, false);
    assert.equal(reads, beforeExpiry, "a background expiry waits for the next foreground check");
    status = { ...grant, subscription_expires_at: new Date(now + 60_000).toISOString() };
    app.currentState = "active";
    foreground("active");
    await tick();
    assert.equal(pro.hasGold(), true, "a renewal issued during suspension works on return");
  } finally {
    stop?.();
  }
  assert.equal(timers.size, 0, "the final subscriber removes membership timers");
  assert.equal(removed, 2, "both foreground and reconnect subscriptions are removed");
}
function storefront(native: unknown, globals: Record<string, unknown> = {}) {
  return compileUI(
    "../../modules/kaata-storefront",
    { "expo-modules-core": { requireOptionalNativeModule: () => native } },
    globals,
  ) as typeof import("kaata-storefront");
}

async function storefrontTest() {
  const offline = async () => {
    throw Error("offline");
  };
  for (const [native, expected] of [
    [null, "unverified"],
    [{}, "unverified"],
    [{ canOpenHesabPay: offline }, "unverified"],
    [{ canOpenHesabPay: async () => "true" }, "unverified"],
    [{ canOpenHesabPay: async () => false }, "unverified"],
    [{ canOpenHesabPay: async () => true }, "available"],
    [{ hesabPayAvailability: offline, canOpenHesabPay: async () => true }, "unverified"],
    [{ hesabPayAvailability: async () => true }, "unverified"],
    [{ hesabPayAvailability: async () => "unknown" }, "unverified"],
    [{ hesabPayAvailability: async () => "unverified" }, "unverified"],
    [{ hesabPayAvailability: async () => "unsupported" }, "unsupported"],
    [{ hesabPayAvailability: async () => "available" }, "available"],
  ] as const) {
    const bridge = storefront(native);
    assert.equal(await bridge.hesabPayAvailability(), expected);
    assert.equal(await bridge.canOpenHesabPay(), expected === "available");
  }
  let timeout: () => void = () => assert.fail("expected a deadline");
  const stalled = storefront(
    { hesabPayAvailability: () => new Promise(() => {}) },
    {
      setTimeout: (fn: () => void, ms: number) => {
        assert.equal(ms, 6000);
        timeout = fn;
      },
    },
  );
  const checking = stalled.hesabPayAvailability();
  timeout();
  assert.equal(await checking, "unverified");
}

async function salesEligibilityAndPendingPaymentTest() {
  const session = { accountId: "a", bindingVersion: 0, jwt: "test" };
  const pending = parseStatus({ ...trial, pending_order_id: id });
  let availability = "unsupported";
  let storeChecks = 0;
  let orderReads = 0;
  const details = {
    order_id: id,
    plan_id: trial.plans[0].id,
    currency: "AFN",
    amount_minor: 20000,
    status: "pending",
    can_start_new_checkout: false,
  };
  let order = { ...details, checkout_url: "https://legacy-payment.example.invalid" };
  function build(os: string, direct = false) {
    return compileUI(
      "../pro-checkout",
      {
        "react-native": { Platform: { OS: os } },
        "kaata-storefront": storefront({
          hesabPayAvailability: async () => {
            storeChecks++;
            return availability;
          },
        }),
        "./pro-model": require("../pro-model"),
        "./pro": {
          proRequest: async (auth: unknown, path: string, body?: unknown) => {
            orderReads++;
            assert.equal(auth, session);
            assert.equal(path, "/v1/web-pro/orders/" + id);
            assert.equal(body, undefined, "Legacy payment checks must be read-only");
            return order;
          },
        },
      },
      { process: { env: { EXPO_PUBLIC_ANDROID_CHANNEL: direct ? "direct" : undefined } } },
    ) as typeof import("../pro-checkout");
  }
  const direct = build("android", true);
  const play = build("android");
  const apple = build("ios", true);
  assert.equal(await direct.canCheckout(), true);
  assert.equal(storeChecks, 0, "Only the direct Android APK skips the storefront check");
  assert.equal(await build("web", true).checkoutAvailability(), "unverified");
  for (const store of [play, apple]) {
    for (const state of ["unsupported", "unverified", "available"]) {
      availability = state;
      assert.equal(await store.checkoutAvailability(), state);
      assert.equal(await store.canCheckout(), state === "available");
    }
    assert.deepEqual(
      Object.keys(store).sort(),
      ["canCheckout", "checkoutAvailability", "pendingOrder"],
      "The mobile order reader exposes read-only payment details",
    );
  }
  availability = "unsupported";
  assert.equal(await play.pendingOrder(session, parseStatus(trial)), null);
  assert.equal(orderReads, 0);
  assert.deepEqual(await play.pendingOrder(session, pending), details);
  order = { ...order, can_start_new_checkout: true, status: "expired" };
  assert.deepEqual(await play.pendingOrder(session, pending), {
    ...details,
    can_start_new_checkout: true,
    status: "expired",
  });
  for (const invalid of [
    { ...order, currency: "USD" },
    { ...order, order_id: "not-the-requested-payment" },
    { ...order, status: "unknown" },
    { ...order, plan_id: "unknown" },
    { ...order, amount_minor: 0 },
    { ...order, can_start_new_checkout: undefined },
  ]) {
    order = invalid as typeof order;
    await assert.rejects(play.pendingOrder(session, pending), /invalid_order/);
  }
  assert.throws(() =>
    parseStatus({ ...trial, plans: [{ ...trial.plans[0], currency: "USD" }] }),
  );
}
async function goldCheckoutTest() {
  const session = { accountId: "account-a", jwt: "app-bearer", bindingVersion: 1 };
  const code = "a".repeat(64);
  let availability = "available";
  let focused = true;
  let signedIn = true;
  let request = () => ({ code });
  let requests = 0;
  let contactReads = 0;
  let failTelegramApp = false;
  let contact: () => unknown = () => ({ whatsapp_e164: "+93781696644", message: "" });
  const destinations: string[] = [];
  const whatsapp: [string, string][] = [];
  const api = compileUI(
    "../gold-checkout",
    {
      "../constants/env": { SUPPORT_WHATSAPP_E164: "+93781696644" },
      "./api": { getBackendUrl: async () => "https://api.kaata.test/" },
      "./auth": {
        applyForCurrentSession: async (expected: unknown, work: () => Promise<unknown>) => {
          assert.equal(expected, session);
          if (!signedIn) throw Error("session_changed");
          return work();
        },
      },
      "./pro-checkout": { checkoutAvailability: async () => availability },
      "./pro": {
        proRequest: async (expected: unknown, path: string, body: unknown) => {
          requests++;
          assert.equal(expected, session);
          assert.equal(path, "/v1/auth/browser-handoff");
          assert.deepEqual(body, {});
          return request();
        },
      },
      "./support": {
        openWhatsAppChat: async (phone: string, draft: string, canOpen: () => boolean) => {
          assert.ok(canOpen());
          whatsapp.push([phone, draft]);
          return "app";
        },
      },
      "react-native": {
        Linking: {
          openURL: async (url: string) => {
            if (failTelegramApp && url.startsWith("tg:")) throw Error("not installed");
            destinations.push(url);
          },
        },
      },
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        contactReads++;
        assert.equal(url, "https://api.kaata.test/v1/pro/sales-contact");
        assert.equal(new Headers(init.headers).get("Authorization"), null);
        return { ok: true, json: contact };
      },
    },
  ) as typeof import("../gold-checkout");
  const open = (signInOnWeb = false, paymentHelp = false) =>
    api.openGoldCheckout(session, "fa", () => focused, {
      signInOnWeb,
      paymentHelp,
      fallbackDraft: "A localized draft",
    });
  const help = () => api.openGoldHelp(session, "A localized help draft", () => focused);

  assert.equal(await open(), "opened");
  assert.deepEqual(destinations, [
    "https://kaata.af/app/checkout-from-app#code=" + code + "&lang=fa",
  ]);
  assert.doesNotMatch(destinations[0], /app-bearer|account-a/);
  for (const state of ["unverified", "unsupported"]) {
    availability = state;
    assert.equal(await open(), state);
    assert.equal(await open(true), state);
  }
  assert.equal(requests, 1, "Ineligible builds may not request a code or open the browser");
  assert.equal(contactReads, 1, "Ineligible builds may not open the configured sale route");
  availability = "available";

  for (const status of [401, 403, 404]) {
    request = () => { throw Error("pro_request_" + status); };
    assert.equal(await open(), "sign_in_on_web");
  }
  assert.equal(destinations.length, 1, "A fallback browser session needs another informed press");
  assert.equal(await open(true), "opened");
  assert.equal(destinations[1], "https://kaata.af/app/checkout-from-app#lang=fa");
  assert.equal(requests, 4, "Normal website sign-in carries no app auth data");
  for (const value of [code.toUpperCase(), "https://another.example/" + code, code.slice(1)]) {
    request = () => ({ code: value });
    await assert.rejects(open(), /invalid_checkout_handoff/);
  }
  request = () => { throw Error("pro_request_500"); };
  await assert.rejects(open(), /pro_request_500/);
  request = () => {
    focused = false;
    return { code };
  };
  assert.equal(await open(), "cancelled");
  focused = true;
  signedIn = false;
  request = () => ({ code });
  await assert.rejects(open(), /session_changed/);
  assert.equal(destinations.length, 2);

  signedIn = true;
  const handoffsBeforeChat = requests;
  const sales = "سلام & Gold\nI'd like to join";
  const payment = "Please check my payment";
  contact = () => ({
    destination: "whatsapp",
    whatsapp_e164: "+12025550100",
    message: sales,
    help_message: payment,
  });
  assert.equal(await open(), "opened");
  assert.equal(await open(false, true), "opened");
  assert.equal(await help(), "opened");
  assert.deepEqual(whatsapp, [
    ["+12025550100", sales],
    ["+12025550100", payment],
    ["+12025550100", payment],
  ]);

  contact = () => ({ destination: "telegram", telegram_username: "KaataSupport", message: sales });
  assert.equal(await open(), "opened");
  assert.equal(
    destinations.at(-1),
    `tg://resolve?domain=KaataSupport&text=${encodeURIComponent(sales)}`,
  );
  failTelegramApp = true;
  assert.equal(await help(), "opened");
  assert.equal(
    destinations.at(-1),
    `https://t.me/KaataSupport?text=${encodeURIComponent("A localized help draft")}`,
  );
  assert.equal(requests, handoffsBeforeChat, "Chat actions must not mint a browser code");

  contact = () => ({ destination: "whatsapp", whatsapp_e164: "+12025550100", message: " " });
  assert.equal(await open(), "opened");
  assert.deepEqual(whatsapp.at(-1), ["+12025550100", "A localized draft"]);
  contact = () => ({ destination: "telegram", telegram_username: "evil.test/?foo" });
  assert.equal(await open(), "opened");
  assert.match(destinations.at(-1) ?? "", /^https:\/\/kaata\.af\/app\/checkout-from-app#code=/);

  contact = () => {
    throw Error("offline");
  };
  assert.equal(await open(), "opened");
  assert.equal(await help(), "opened");
  assert.deepEqual(whatsapp.at(-1), ["+93781696644", "A localized help draft"]);

  contact = () => {
    focused = false;
    return { destination: "whatsapp", whatsapp_e164: "+12025550100" };
  };
  const previousChats = whatsapp.length;
  assert.equal(await open(), "cancelled");
  assert.equal(whatsapp.length, previousChats);
}

function goldIntentTest() {
  let account: string | null = "account-a";
  let now = 1000;
  let marker = 0;
  const intent = compileUI(
    "../gold-checkout-intent",
    {
      "./db-tx": { getSessionAccountIdSync: () => account },
      "expo-crypto": { randomUUID: () => String(++marker) },
    },
    { Date: { now: () => now } },
  ) as typeof import("../gold-checkout-intent");
  assert.equal(intent.takeGoldCheckoutIntent("external-link", "account-a"), false);
  const first = intent.goldCheckoutRoute();
  assert.equal(first.pathname, "/pro");
  assert.equal(intent.takeGoldCheckoutIntent(first.params.checkout, "account-a"), true);
  assert.equal(intent.takeGoldCheckoutIntent(first.params.checkout, "account-a"), false);
  const wrongAccount = intent.goldCheckoutRoute();
  assert.equal(intent.takeGoldCheckoutIntent(wrongAccount.params.checkout, "account-b"), false);
  const expired = intent.goldCheckoutRoute();
  now += 60_000;
  assert.equal(intent.takeGoldCheckoutIntent(expired.params.checkout, "account-a"), false);
  account = null;
  const guest = intent.goldCheckoutRoute();
  assert.equal(intent.takeGoldCheckoutIntent(guest.params.checkout, "account-a"), false);
}

void test()
  .then(storefrontTest)
  .then(salesEligibilityAndPendingPaymentTest)
  .then(goldCheckoutTest)
  .then(goldIntentTest)
  .then(() =>
    console.log(
      "PASS Gold status, storefront gates, secure browser checkout and configurable sales and help",
    ),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
