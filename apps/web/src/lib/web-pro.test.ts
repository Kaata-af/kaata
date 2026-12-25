import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  clearWebSession,
  createWebAuthNonce,
  refreshWebSession,
  signInWithGoogle,
  WebApiError,
} from "./web-auth";
import {
  getWebProOrder,
  getWebProSalesPhone,
  getWebProStatus,
  parseWebProStatus,
  selectedWebProPlan,
  WEB_PRO_OFFERS,
  webProAccess,
  webProCanRequestInvoice,
  webProPaymentHelpLink,
  webProReturnOrder,
  webProSalesLink,
  type WebProStatus,
} from "./web-pro";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const tabStorage = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
  sessionStorage: {
    getItem: (key: string) => tabStorage.get(key) ?? null,
    setItem: (key: string, value: string) => tabStorage.set(key, value),
    removeItem: (key: string) => tabStorage.delete(key),
  },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
const ORDER = "10000000-0000-4000-8000-000000000001";
const REQUEST = "20000000-0000-4000-8000-000000000001";
const CHECKOUT = "https://developers.hesab.com/checkout/session?token=sample%2Bsignature%3D";
const hosts = ["developers.hesab.com"];
function status(overrides: Partial<WebProStatus> = {}): WebProStatus {
  return {
    status: "trial",
    access: "trial_open",
    subscription_expires_at: null,
    checkout_ready: true,
    checkout_hosts: hosts,
    pending_order_id: null,
    plans: [...WEB_PRO_OFFERS],
    ...overrides,
  };
}
async function login(account = "fixture-account") {
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const claims = {
      account_id: account,
      install_id: body.install_id,
      provider: "google",
      provider_sub: "fixture-provider",
      ep: 1,
      iat: Math.floor(Date.now() / 1000) - 3600,
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    return Response.json({
      account_id: account,
      default_vault_id: null,
      user: { has_password: false },
      session_jwt: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`,
    });
  }) as typeof fetch;
  return signInWithGoogle("fixture-provider-token", createWebAuthNonce());
}
beforeEach(() => {
  clearWebSession();
  storage.clear();
  tabStorage.clear();
});
after(() => {
  clearWebSession();
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("legacy trial status means a free ledger even when checkout is unavailable", () => {
  const free = parseWebProStatus(status({ checkout_ready: false, checkout_hosts: [] }));
  assert.equal(free.status, "trial");
  assert.equal(free.access, "trial_open");
  assert.equal(free.checkout_ready, false);
  assert.equal(webProAccess(free, false), "free");
  assert.deepEqual(
    free.plans.map((plan) => [plan.amount_minor, plan.duration_months]),
    [
      [20000, 1],
      [200000, 12],
    ],
  );
  assert.equal(
    parseWebProStatus(status({ status: "active", subscription_expires_at: "2027-01-01T00:00:00Z" }))
      .status,
    "active",
  );
});

test("a pending mobile purchase keeps the free plan without unlocking uploads", () => {
  const pending = parseWebProStatus(status({ store_pending: true, checkout_ready: false }));
  assert.equal(pending.store_pending, true);
  assert.equal(pending.checkout_ready, false);
  assert.equal(webProAccess(pending, false), "free");
});

test("mobile memberships cover web uploads until expiry, then revert to free", () => {
  const end = "2027-01-01T00:00:00Z";
  const now = Date.parse(end) - 1;
  assert.equal(webProAccess(null, false, now), "loading");
  assert.equal(webProAccess(null, true, now), "unavailable");
  assert.equal(webProAccess(status({ subscription_expires_at: end }), false, now), "free");
  for (const active_store of ["app_store", "play_store", undefined] as const) {
    const plan = parseWebProStatus(
      status({ status: "active", active_store, subscription_expires_at: end }),
    );
    assert.equal(plan.active_store, active_store);
    assert.equal(webProAccess(plan, false, now), "active");
    assert.equal(webProAccess(plan, false, now + 1), "free");
  }
});

test("malformed pricing or access responses cannot invent a paid entitlement", () => {
  for (const value of [
    status({ status: "active" }),
    { ...status(), status: ["active"] },
    status({ active_store: "app_store" }),
    { ...status(), store_pending: "false" },
    {
      ...status(),
      active_store: "other",
      status: "active",
      subscription_expires_at: "2027-01-01T00:00:00Z",
    },
    { ...status(), access: "locked" },
    { ...status(), plans: [{ ...WEB_PRO_OFFERS[0], amount_minor: -1 }] },
    { ...status(), plans: [{ ...WEB_PRO_OFFERS[0], amount_minor: 1.01 }] },
    { ...status(), plans: [{ ...WEB_PRO_OFFERS[0], duration_months: 12 }] },
    { ...status(), plans: [WEB_PRO_OFFERS[0], WEB_PRO_OFFERS[0]] },
    { ...status(), checkout_hosts: ["https://developers.hesab.com"] },
    status({ checkout_hosts: [] }),
    status({ plans: [] }),
  ])
    assert.throws(() => parseWebProStatus(value));
});

test("a Gold invoice requires an explicit selection that still matches the displayed price", () => {
  const [month, year] = WEB_PRO_OFFERS;
  const monthly = { plan: month, renewal: false };
  const yearly = { plan: { ...year }, renewal: false };
  assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, undefined, false, true), undefined);
  assert.equal(selectedWebProPlan([year], undefined, false, true), undefined);
  assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, monthly, false, true), month);
  assert.equal(selectedWebProPlan([year, month], yearly, false, true), year);
  assert.equal(selectedWebProPlan([month], yearly, false, true), undefined);
  const repriced = [{ ...month, amount_minor: 22550 }];
  assert.equal(selectedWebProPlan(repriced, monthly, false, true), undefined);
  assert.equal(selectedWebProPlan([], yearly, false, true), undefined);
});

test("a new purchase cannot turn into a renewal or survive an intervening checkout", () => {
  const plan = WEB_PRO_OFFERS[1];
  const pending = webProCanRequestInvoice(true, "pending");
  for (const renewal of [false, true]) {
    const choice = { plan, renewal };
    assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, choice, renewal, true), plan);
    assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, choice, !renewal, true), undefined);
    assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, choice, renewal, pending), undefined);
  }
});

test("the Gold sales link keeps the configured number without sharing account credentials or replacing the selected plan", async () => {
  await login();
  const message = "Please activate the yearly plan.";
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith("/v1/pro/sales-contact"));
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    return Response.json({ whatsapp_e164: "+12025550123", message });
  }) as typeof fetch;

  const recipient = await getWebProSalesPhone();
  const link = new URL(webProSalesLink(recipient, WEB_PRO_OFFERS[0], false, "en"));
  assert.equal(link.origin, "https://api.whatsapp.com");
  assert.equal(link.pathname, "/send/");
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    phone: "12025550123",
    text: "Hi, I’d like to buy Kaata Gold for 1 month at 200 AFN. Please check my account and send an invoice.",
  });
});

test("Gold invoice drafts use the current price, language and renewal intent with the same recipient", async () => {
  globalThis.fetch = (async () =>
    Response.json({ whatsapp_e164: "+12025550123", message: "  " })) as typeof fetch;
  const recipient = await getWebProSalesPhone();
  const [month, year] = WEB_PRO_OFFERS;
  for (const [lang, buy, renew, monthly, yearly, invoice] of [
    ["en", "buy", "renew", "1 month at 225.5 AFN", "12 months at 2,000 AFN", "invoice"],
    [
      "fa",
      "بخرم",
      "تمدید کنم",
      "۱ ماه به قیمت ۲۲۵٫۵ افغانی",
      "۱۲ ماه به قیمت ۲٬۰۰۰ افغانی",
      "فاکتور",
    ],
    [
      "ps",
      "واخلم",
      "نوی کړم",
      "۱ میاشتې لپاره په ۲۲۵٫۵ افغانیو",
      "۱۲ میاشتو لپاره په ۲٬۰۰۰ افغانیو",
      "بل",
    ],
  ] as const) {
    for (const active of [true, false]) {
      for (const plan of [{ ...month, amount_minor: 22550 }, year]) {
        const link = new URL(webProSalesLink(recipient, plan, active, lang));
        const draft = link.searchParams.get("text") ?? "";
        assert.ok(draft.includes(invoice), draft);
        assert.ok(draft.includes(plan.duration_months === 1 ? monthly : yearly), draft);
        assert.ok(draft.includes(active ? renew : buy), draft);
        assert.ok(!draft.includes(active ? buy : renew), draft);
      }
    }
  }
});

test("an invalid sales number cannot open a WhatsApp invoice request", async () => {
  globalThis.fetch = (async () =>
    Response.json({ whatsapp_e164: "+12025550123@outside.invalid", message: "" })) as typeof fetch;
  await assert.rejects(getWebProSalesPhone(), { code: "invalid_response" });
});

test("payment support opens a WhatsApp status draft without a checkout link or account data", () => {
  const orderID = "0b7bd806-6cb5-4f06-b491-5f8bf3488965";
  for (const lang of ["en", "fa", "ps"] as const) {
    const link = new URL(webProPaymentHelpLink("+93700000000", lang, orderID));
    assert.equal(link.origin, "https://api.whatsapp.com");
    assert.equal(link.searchParams.get("phone"), "93700000000");
    assert.match(link.searchParams.get("text") ?? "", new RegExp(orderID + "$"));
    assert.doesNotMatch(link.searchParams.get("text") ?? "", /HesabPay|https?:|@/i);
  }
  const generic = new URL(webProPaymentHelpLink("+93700000000", "en", "unverified-order"));
  assert.doesNotMatch(generic.searchParams.get("text") ?? "", /unverified-order/);
});

test("browser return only identifies an order and never trusts success flags", () => {
  assert.equal(webProReturnOrder(`?order=${ORDER}&success=true&status=paid`), ORDER);
  assert.equal(
    webProReturnOrder("?success=true&status=paid&data=%7B%22success%22%3Atrue%7D"),
    null,
  );
  assert.equal(webProReturnOrder("?order=../../other-account"), null);
});

test("unresolved returned payments cannot request a second invoice", () => {
  assert.equal(webProCanRequestInvoice(false, null), true);
  for (const value of [null, "creating", "pending", "expired"] as const)
    assert.equal(webProCanRequestInvoice(true, value), false);
  assert.equal(webProCanRequestInvoice(true, "paid"), true);
  assert.equal(webProCanRequestInvoice(true, "failed"), true);
  assert.equal(
    webProCanRequestInvoice(true, null, true),
    true,
    "authenticated order_not_found can release a forged or unrelated return link",
  );
});

test("old accounts cannot read or accept an in-flight billing response", async () => {
  const first = await login();
  const second = await login("second-account");
  let sent = false;
  globalThis.fetch = (async () => {
    sent = true;
    return Response.json({});
  }) as typeof fetch;
  await assert.rejects(getWebProStatus(first));
  assert.equal(sent, false);
  let release: ((response: Response) => void) | undefined;
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      release = resolve;
    })) as typeof fetch;
  const loading = getWebProStatus(second);
  await login("third-account");
  release!(
    Response.json(status({ status: "active", subscription_expires_at: "2027-01-01T00:00:00Z" })),
  );
  await assert.rejects(
    loading,
    (error: unknown) => error instanceof WebApiError && error.code === "session_expired",
  );
});

test("renewing the same browser credential preserves an in-flight payment status check", async () => {
  const session = await login();
  let finish!: (response: Response) => void;
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      finish = resolve;
    })) as typeof fetch;
  const loading = getWebProStatus(session);
  const claims = JSON.parse(Buffer.from(session.session_jwt.split(".")[1], "base64url").toString());
  const token = `header.${Buffer.from(JSON.stringify({ ...claims, iat: Math.floor(Date.now() / 1000), exp: claims.exp + 3600 })).toString("base64url")}.renewed-signature`;
  assert.equal(refreshWebSession(session, token), true);
  finish(Response.json(status()));
  assert.deepEqual(await loading, status());
});

test("order reconciliation reads the authenticated matching order and rejects substituted IDs", async () => {
  const session = await login();
  const order = {
    order_id: ORDER,
    plan_id: "web_pro_monthly",
    status: "paid",
    amount_minor: 20000,
    currency: "AFN",
    created_at: "2026-10-31T00:00:00Z",
    checkout_expires_at: "2026-10-31T00:15:00Z",
    can_start_new_checkout: false,
  };
  globalThis.fetch = (async (url) => {
    assert.ok(String(url).endsWith(`/v1/web-pro/orders/${ORDER}`));
    return Response.json({ ...order, checkout_url: CHECKOUT });
  }) as typeof fetch;
  const resolved = await getWebProOrder(session, ORDER);
  assert.equal(resolved.status, "paid");
  assert.equal("checkout_url" in resolved, false);
  globalThis.fetch = (async () => Response.json({ ...order, order_id: REQUEST })) as typeof fetch;
  await assert.rejects(getWebProOrder(session, ORDER));
});
