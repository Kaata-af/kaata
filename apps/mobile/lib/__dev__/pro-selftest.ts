import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { compileUI } from "./ui-fixture";
import { checkoutURL, parseStatus, proExpiry } from "../pro-model";

const allowed = ["developers.hesab.com"];
const id = "f81d4fae-7dec-41d0-a765-00a0c91e6bf6";
const checkout = "https://developers.hesab.com/checkout/" + id + "?data=fake%2B1%3D";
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
assert.equal(checkoutURL(checkout, allowed), checkout);
for (const url of [
  "https://developers.hesab.com.example.com",
  "http://developers.hesab.com",
  "https://developers.hesab.com:8080",
  "https://a@developers.hesab.com",
  "file:///tmp/evil",
])
  assert.throws(() => checkoutURL(url, allowed));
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
        getItemAsync: async (k: string) => cache.get(k),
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

async function checkoutTest() {
  const session = { accountId: "a", bindingVersion: 0, jwt: "test" };
  const opened: string[] = [];
  const posted: unknown[] = [];
  const display = parseStatus(trial);
  const plan = display.plans[0];
  const pending = parseStatus({ ...trial, pending_order_id: id });
  let current = display;
  let availability = "unsupported";
  let expired = false,
    wrongAccount = false;
  let failTab = false,
    closeTab = false,
    changeAccountOnTabFailure = false;
  let link = checkout;
  function build(os: string, direct = false) {
    return compileUI(
      "../pro-checkout",
      {
        "react-native": {
          Platform: { OS: os },
          Linking: { openURL: async (url: string) => opened.push("system " + url) },
        },
        "kaata-storefront": storefront({ hesabPayAvailability: async () => availability }),
        "expo-crypto": {
          randomUUID: () => id,
          CryptoDigestAlgorithm: { SHA256: "sha256" },
          digestStringAsync: async (algorithm: string, value: string) =>
            createHash(algorithm).update(value).digest("hex"),
        },
        "expo-web-browser": {
          openBrowserAsync: async (url: string) => {
            opened.push(url);
            if (failTab) {
              if (changeAccountOnTabFailure) wrongAccount = true;
              throw Error("tab_unavailable");
            }
            return { type: closeTab ? "cancel" : "opened" };
          },
        },
        "./auth": {
          applyForCurrentSession: async () => {
            if (wrongAccount) throw Error("wrong_account");
          },
        },
        "./i18n": { getLocale: () => "fa" },
        "./pro-model": require("../pro-model"),
        "./pro": {
          proRequest: async (auth: unknown, path: string, body?: unknown) => {
            assert.equal(auth, session);
            if (path === "/v1/web-pro") return current;
            if (path === "/v1/web-pro/orders/" + id)
              return {
                order_id: id,
                plan_id: plan.id,
                currency: "AFN",
                amount_minor: 20000,
                status: "pending",
                checkout_url: link,
                can_start_new_checkout: expired,
              };
            assert.equal(path, "/v1/web-pro/checkout");
            posted.push(body);
            return { order_id: id, checkout_url: link };
          },
        },
      },
      { process: { env: { EXPO_PUBLIC_ANDROID_CHANNEL: direct ? "direct" : undefined } } },
    ) as typeof import("../pro-checkout");
  }
  const direct = build("android", true);
  const play = build("android");
  const apple = build("ios", true);
  // The backend tests pin this same vector, including the percent-encoded signature.
  const proof = "b65470eebfc178fc2fb43f2a6a9cc80f92d373d4a1ceddaf3c2e060aa2cbc41f";
  const handoff = "https://kaata.af/app/hesabpay#order=" + id + "&lang=fa&proof=" + proof;
  assert.equal(await direct.canCheckout(), true);
  assert.equal(await direct.checkoutAvailability(), "available");
  for (const blocked of [play, apple]) {
    for (const reason of ["unsupported", "unverified"]) {
      availability = "available";
      assert.equal(await blocked.checkoutAvailability(), "available");
      availability = reason;
      await assert.rejects(
        blocked.payWithHesabPay(session, display, { plan }),
        /storefront_changed/,
      );
      await assert.rejects(
        blocked.payWithHesabPay(session, pending, { resume: id }),
        /storefront_changed/,
      );
      assert.equal(await blocked.checkoutAvailability(), reason);
      assert.equal(await blocked.canCheckout(), false);
      await assert.rejects(blocked.openGoldPlansOnWeb(session), /storefront_changed/);
    }
  }
  assert.equal(posted.length, 0);
  await direct.payWithHesabPay(session, display, { plan });
  assert.deepEqual(posted, [{ plan_id: plan.id, request_id: id }]);
  assert.deepEqual(opened, [handoff]);
  availability = "available";
  assert.equal(await build("web", true).checkoutAvailability(), "unverified");
  await apple.payWithHesabPay(session, display, { plan });
  assert.equal(opened[1], "system " + handoff);
  const pay = () => play.payWithHesabPay(session, display, { plan });
  for (const conflict of [
    paid,
    { ...trial, store_pending: true },
    { ...trial, active_store: "play_store" },
    { ...trial, plans: [{ ...plan, amount_minor: 30000 }] },
    pending,
  ]) {
    current = parseStatus(conflict);
    await assert.rejects(pay(), /recheck_status/);
  }
  assert.throws(() => parseStatus({ ...trial, plans: [{ ...plan, currency: "USD" }] }));
  assert.equal(posted.length, 2);
  await play.payWithHesabPay(session, pending, { resume: id });
  assert.equal(opened[2], handoff);
  assert.equal(posted.length, 2, "resuming must not create another order");
  await assert.rejects(play.payWithHesabPay(session, pending, { plan, reviewedOrder: id }));
  expired = true;
  await assert.rejects(play.payWithHesabPay(session, pending, { resume: id }));
  await play.payWithHesabPay(session, pending, { plan, reviewedOrder: id });
  assert.deepEqual(posted[2], { plan_id: plan.id, request_id: id, replace_order_id: id });
  current = display;
  link = "https://developers.hesab.com.example.invalid/checkout/";
  await assert.rejects(pay(), /invalid_checkout/);
  link = checkout;
  wrongAccount = true;
  await assert.rejects(pay(), /wrong_account/);
  assert.equal(opened.length, 4);

  wrongAccount = false;
  current = pending;
  expired = false;
  const postedOrders = posted.length;
  opened.length = 0;
  failTab = true;
  await play.payWithHesabPay(session, pending, { resume: id });
  assert.deepEqual(opened.splice(0), [handoff, "system " + handoff]);
  assert.equal(posted.length, postedOrders, "Browser fallback reuses the same payment order");

  changeAccountOnTabFailure = true;
  await assert.rejects(play.payWithHesabPay(session, pending, { resume: id }), /wrong_account/);
  assert.deepEqual(opened.splice(0), [handoff], "Changed sessions cannot use the fallback");
  wrongAccount = false;
  changeAccountOnTabFailure = false;
  failTab = false;
  closeTab = true;
  await play.payWithHesabPay(session, pending, { resume: id });
  assert.deepEqual(opened.splice(0), [handoff], "Closing a tab never reopens it in a browser");
  await play.payWithHesabPay(session, pending, { resume: id }, "external");
  assert.deepEqual(opened.splice(0), ["system " + handoff]);
  await play.openGoldPlansOnWeb(session);
  assert.deepEqual(opened.splice(0), ["system https://kaata.af/app/subscription"]);
  assert.equal(posted.length, postedOrders, "The plans page itself never creates a checkout");
}
async function goldSalesTest() {
  const session = { accountId: "account-a", jwt: "token", bindingVersion: 1 };
  const localized =
    "سلام، لطفاً برای خرید بستهٔ یک‌ماهه کاتا گولد به ۲۰۰ افغانی برایم فاکتور بفرستید.";
  const recipient = "+93700123456";
  const custom = "سلام! گولد می‌خواهم.\nممنون";
  let eligible = true;
  let focused = true;
  let signedIn = true;
  let responseOkay = true;
  let read = () => ({ whatsapp_e164: recipient, message: custom });
  let requests = 0;
  const chats: string[][] = [];
  const api = compileUI(
    "../gold-sales",
    {
      "./api": { getBackendUrl: async () => "https://api.example.invalid" },
      "./auth": {
        applyForCurrentSession: async (expected: unknown) => {
          assert.equal(expected, session);
          if (!signedIn) throw Error("session_changed");
        },
      },
      "./pro-checkout": { canCheckout: async () => eligible },
      "./support": {
        openWhatsAppChat: async (number: string, text: string, canOpen: () => boolean) => {
          assert.ok(canOpen());
          chats.push([number, text]);
          return "app";
        },
      },
    },
    {
      fetch: async (url: string, options: RequestInit) => {
        requests++;
        assert.equal(url, "https://api.example.invalid/v1/pro/sales-contact");
        assert.deepEqual(options.headers, { "Cache-Control": "no-cache" });
        return { ok: responseOkay, json: async () => read() };
      },
    },
  ) as typeof import("../gold-sales");
  const open = () => api.openGoldSalesWhatsApp(session, localized, () => focused);

  assert.equal(await open(), "app");
  read = () => ({ whatsapp_e164: recipient, message: "" });
  assert.equal(await open(), "app");
  assert.deepEqual(
    chats,
    [
      [recipient, localized],
      [recipient, localized],
    ],
    "A shared message for older clients must not replace the selected plan or language",
  );
  eligible = false;
  assert.equal(await open(), "ineligible");
  assert.equal(requests, 2);
  eligible = true;
  responseOkay = false;
  await assert.rejects(open(), /sales_contact_unavailable/);
  responseOkay = true;
  read = () => ({ whatsapp_e164: "https://example.invalid", message: custom });
  await assert.rejects(open(), /invalid_sales_contact/);
  read = () => {
    focused = false;
    return { whatsapp_e164: recipient, message: custom };
  };
  assert.equal(await open(), "cancelled");
  focused = true;
  signedIn = false;
  read = () => ({ whatsapp_e164: recipient, message: custom });
  await assert.rejects(open(), /session_changed/);
  assert.equal(chats.length, 2);
}

void test()
  .then(storefrontTest)
  .then(checkoutTest)
  .then(goldSalesTest)
  .then(() =>
    console.log("PASS account-wide Gold, storefront gates, AFN checkout and WhatsApp sales"),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
