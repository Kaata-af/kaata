import assert from "node:assert/strict";
import { compileUI } from "./ui-fixture";
import { checkoutURL, parseStatus, proExpiry, storePeriod } from "../pro-model";

const allowed = ["developers.hesab.com"];
const checkout = "https://developers.hesab.com/checkout?sig=fake%2B1";
const trial = {
  status: "trial",
  subscription_expires_at: null,
  checkout_ready: true,
  store_ready: true,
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
assert.equal(storePeriod("kaata_pro_yearly:yearly"), 12);
assert.equal(storePeriod("kaata_pro_monthly"), 1);
assert.equal(storePeriod("other"), null);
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
      "react-native": { AppState: { addEventListener: () => ({ remove: () => {} }) } },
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
        assert.ok(url.endsWith("/v1/web-pro") || url.endsWith("/v1/pro/store/refresh"));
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
    assert.ok(!("showAds" in pro.usePro()), "membership does not control sponsor placement");
    hold = true;
    const read = pro.refreshPro();
    await tick();
    hold = false;
    account = "account-b";
    status = trial;
    identity();
    await tick();
    finish?.();
    await read;
    assert.equal(pro.usePro().active, false, "stale paid read cannot switch accounts");
    assert.equal(pro.usePro().ready, true);
    status = paid;
    await pro.refreshPro(true);
    assert.equal(pro.usePro().active, true);
    status = { ...paid, subscription_expires_at: "2022-01-01T12:00:00Z" };
    await pro.refreshPro();
    assert.equal(pro.usePro().active, false);
    account = null;
    identity();
    assert.equal(pro.usePro().active, false);
    account = "account-a";
    status = null;
    identity();
    await tick();
    assert.equal(pro.usePro().unavailable, true);
    assert.equal(pro.usePro().active, true, "offline membership belongs to the original account");
  } finally {
    stop?.();
  }
}
async function checkoutTest() {
  const session = { accountId: "a", bindingVersion: 0, jwt: "test" };
  const id = "f81d4fae-7dec-41d0-a765-00a0c91e6bf6";
  const opened: string[] = [];
  const verified: boolean[] = [];
  let current: unknown = trial;
  let user = "previous";
  let cancel = false, releases = 0;
  let purchases = 0,
    restores = 0,
    expired = false;
  const build = (direct: boolean) =>
    compileUI(
      "../pro-checkout",
      {
        "react-native": { Platform: { OS: "android" } },
        expo: { isRunningInExpoGo: () => false },
        "expo-crypto": { randomUUID: () => id },
        "expo-web-browser": { openBrowserAsync: async (url: string) => opened.push(url) },
        "./auth": { applyForCurrentSession: async (_: unknown, fn: () => unknown) => fn() },
        "./pro-model": require("../pro-model"),
        "./util/mutex": require("../util/mutex"),
        "./pro": {
          proRequest: async (_: unknown, path: string, body?: unknown) => {
            if (path === "/v1/web-pro") return current;
            if (path === "/v1/pro/store/customer") return { customer_id: id };
            if (path === "/v1/pro/store/reserve") return { checkout_id: id };
            if (path === "/v1/pro/store/cancel") {
              assert.deepEqual(body, { checkout_id: id });
              releases++;
              return { ok: true };
            }
            if (path === "/v1/web-pro/orders/" + id)
              return { order_id: id, status: "pending", can_start_new_checkout: expired };
            assert.equal(path, "/v1/web-pro/checkout");
            assert.deepEqual(body, { plan_id: "web_pro_monthly", request_id: id });
            return { order_id: id, checkout_url: checkout };
          },
          refreshPro: async (verify: boolean) => {
            verified.push(verify);
            return trial;
          },
        },
        "react-native-purchases": {
          __esModule: true,
          default: {
            isConfigured: async () => true,
            getAppUserID: async () => user,
            logIn: async (key: string) => {
              user = key;
            },
            getCustomerInfo: async () => ({ entitlements: { active: {} } }),
            getOfferings: async () => ({
              current: {
                availablePackages: [
                  {
                    product: {
                      identifier: "kaata_pro_monthly:monthly",
                      subscriptionPeriod: "P1M",
                      priceString: "200 AFN",
                    },
                  },
                  {
                    product: {
                      identifier: "other",
                      subscriptionPeriod: "P1M",
                      priceString: "200 AFN",
                    },
                  },
                  {
                    product: {
                      identifier: "kaata_pro_yearly",
                      subscriptionPeriod: "P1W",
                      priceString: "100 AFN",
                    },
                  },
                ],
              },
            }),
            purchasePackage: async () => {
              if (cancel) throw { code: "1" };
              purchases++;
            },
            restorePurchases: async () => {
              restores++;
            },
          },
        },
      },
      {
        process: {
          env: {
            EXPO_PUBLIC_RC_GOOGLE_KEY: "goog_test",
            EXPO_PUBLIC_ANDROID_CHANNEL: direct ? "direct" : "",
          },
        },
      },
    ) as typeof import("../pro-checkout");
  const direct = build(true);
  assert.ok(!direct.hasStore);
  assert.equal(
    (await direct.payDirect(session, parseStatus(trial).plans[0]))?.status,
    "trial",
    "browser return isn't proof",
  );
  assert.deepEqual(opened, [checkout]);
  const native = build(false);
  assert.ok(native.hasStore);
  await assert.rejects(native.payDirect(session, parseStatus(trial).plans[0]));
  const offers = await native.storeOffers(session);
  assert.equal(user, id);
  assert.equal(offers.length, 1);
  current = paid;
  await assert.rejects(native.storeAction(session, offers[0]));
  current = { ...trial, store_pending: true };
  await assert.rejects(native.storeAction(session, offers[0]));
  current = { ...trial, pending_order_id: id };
  await assert.rejects(native.storeAction(session, offers[0]));
  await assert.rejects(native.storeAction(session, offers[0], id));
  expired = true;
  await native.storeAction(session, offers[0], id);
  current = trial;
  cancel = true;
  await assert.rejects(native.storeAction(session, offers[0]));
  assert.equal(releases, 1);
  cancel = false;
  assert.equal((await native.storeAction(session, offers[0]))?.status, "trial");
  await native.storeAction(session);
  assert.deepEqual([purchases, restores], [2, 1]);
  assert.deepEqual(verified, [false, true, true, true]);
}
void test()
  .then(checkoutTest)
  .then(() =>
    console.log(
      "PASS attachment membership, native and direct checkout, restore, expiry and session isolation",
    ),
  )
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
