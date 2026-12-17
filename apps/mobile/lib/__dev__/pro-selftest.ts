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
          stop ??= subscribe(() => {});
          return get();
        },
      },
      "react-native": {
        AppState: {
          addEventListener: (_: string, next: typeof foreground) => {
            foreground = next;
            return { remove: () => {} };
          },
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
      fetch: async (url: string) => {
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
  } finally {
    stop?.();
  }
}
async function checkoutTest() {
  const session = { accountId: "a", bindingVersion: 0, jwt: "test" };
  const opened: string[] = [];
  const posted: unknown[] = [];
  const display = parseStatus(trial);
  const plan = display.plans[0];
  const pending = parseStatus({ ...trial, pending_order_id: id });
  let current = display;
  let eligible = false,
    expired = false,
    wrongAccount = false;
  let link = checkout;
  function build(os: string, direct = false) {
    return compileUI(
      "../pro-checkout",
      {
        "react-native": {
          Platform: { OS: os },
          Linking: { openURL: async (url: string) => opened.push("system " + url) },
        },
        "kaata-storefront": { canOpenHesabPay: async () => eligible },
        "expo-crypto": {
          randomUUID: () => id,
          CryptoDigestAlgorithm: { SHA256: "sha256" },
          digestStringAsync: async (algorithm: string, value: string) =>
            createHash(algorithm).update(value).digest("hex"),
        },
        "expo-web-browser": { openBrowserAsync: async (url: string) => opened.push(url) },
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
  for (const blocked of [play, apple]) {
    assert.equal(await blocked.canCheckout(), false);
    await assert.rejects(blocked.payWithHesabPay(session, display, { plan }), /storefront_changed/);
  }
  assert.equal(posted.length, 0);
  await direct.payWithHesabPay(session, display, { plan });
  assert.deepEqual(posted, [{ plan_id: plan.id, request_id: id }]);
  assert.deepEqual(opened, [handoff]);
  eligible = true;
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
  for (const native of [
    null,
    {
      canOpenHesabPay: async () => {
        throw Error("offline");
      },
    },
    { canOpenHesabPay: async () => "true" },
    { canOpenHesabPay: async () => true },
  ]) {
    const bridge = compileUI("../../modules/kaata-storefront", {
      "expo-modules-core": { requireOptionalNativeModule: () => native },
    });
    assert.equal(
      await bridge.canOpenHesabPay(),
      (await native?.canOpenHesabPay().catch(() => false)) === true,
    );
  }
}
void test()
  .then(checkoutTest)
  .then(() =>
    console.log("PASS account-wide Gold, fresh storefront gates, AFN checkout, resume and expiry"),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
