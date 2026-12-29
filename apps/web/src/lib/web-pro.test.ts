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
  DEFAULT_WEB_PRO_SALES_CONTACT,
  getWebProOrder,
  getWebProSalesContact,
  getWebProStatus,
  parseWebProStatus,
  selectedWebProPlan,
  startWebProCheckout,
  validateWebProCheckoutURL,
  WEB_PRO_OFFERS,
  webProAccess,
  webProAccountCode,
  webProGiftUntil,
  webProLinkTerm,
  webProOrderState,
  webProPaidUntil,
  webProPaymentHelpDraft,
  webProPayStep,
  publicProPrice,
  webProPrice,
  webProReturnOrder,
  webProReturnUnpaid,
  webProSalesDraft,
  webProSupportDraft,
  webProYearOffer,
  type WebProOrder,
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
const ACCOUNT = "0b7bd806-6cb5-4f06-b491-5f8bf3488965";
const CODE = "48219073";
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
const order = {
  order_id: ORDER,
  plan_id: "web_pro_monthly",
  status: "pending",
  amount_minor: 20_000,
  currency: "AFN",
  created_at: "2026-10-31T00:00:00Z",
  checkout_expires_at: "2026-10-31T00:15:00Z",
  checkout_url: CHECKOUT,
  can_start_new_checkout: false,
} satisfies WebProOrder;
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

test("checkout destination is exact-host HTTPS and signed URL encoding stays unchanged", () => {
  assert.equal(validateWebProCheckoutURL(CHECKOUT, hosts), CHECKOUT);
  for (const value of [
    "http://developers.hesab.com/checkout",
    "javascript:alert(1)",
    "//developers.hesab.com/checkout",
    "https://developers.hesab.com.evil.test/checkout",
    "https://evil.test/?next=developers.hesab.com",
    "https://user:secret@developers.hesab.com/checkout",
    "https://developers.hesab.com:8443/checkout",
    "https://developers.hesab.com/checkout#token",
    " https://developers.hesab.com/checkout",
    undefined,
  ])
    assert.throws(() => validateWebProCheckoutURL(value, hosts));
});

test("a payment needs an explicit choice that still matches the displayed price", () => {
  const [month, year] = WEB_PRO_OFFERS;
  const monthly = { plan: month, renewal: false };
  const yearly = { plan: { ...year }, renewal: false };
  assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, undefined, false), undefined);
  assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, monthly, false), month);
  assert.equal(selectedWebProPlan([year, month], yearly, false), year);
  assert.equal(selectedWebProPlan([month], yearly, false), undefined);
  const repriced = [{ ...month, amount_minor: 22550 }];
  assert.equal(selectedWebProPlan(repriced, monthly, false), undefined);
  assert.equal(selectedWebProPlan([], yearly, false), undefined);
});

test("a new purchase cannot turn into a renewal, or a renewal into a purchase", () => {
  const plan = WEB_PRO_OFFERS[1];
  for (const renewal of [false, true]) {
    const choice = { plan, renewal };
    assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, choice, renewal), plan);
    assert.equal(selectedWebProPlan(WEB_PRO_OFFERS, choice, !renewal), undefined);
  }
});

test("the year is compared with twelve single months", () => {
  assert.deepEqual(webProYearOffer(WEB_PRO_OFFERS), {
    perMonth: 16_700,
    saved: 40_000,
    monthsPaid: 10,
  });
  assert.equal(webProPrice(16_700, "fa"), "۱۶۷ افغانی");
  assert.equal(webProPrice(200_000, "ps"), "۲٬۰۰۰ افغانۍ");
  assert.equal(webProPrice(22_550, "en"), "225.5 AFN");
  assert.equal(publicProPrice(200_000, "fa"), "2,000 افغانی");
  assert.equal(publicProPrice(200_000, "ps"), "2,000 افغانۍ");
  const [month, year] = WEB_PRO_OFFERS;
  // A year that is not a whole number of months says only what a month costs.
  assert.equal(webProYearOffer([month, { ...year, amount_minor: 210_000 }])?.monthsPaid, null);
  assert.equal(webProYearOffer([month, { ...year, amount_minor: 240_000 }]), null);
  assert.equal(webProYearOffer([year]), null);
});

test("the shown end date follows the server: paid time is added to paid time", () => {
  const [month, year] = WEB_PRO_OFFERS;
  const at = (value: string) => Date.parse(value);
  const until = (plan: (typeof WEB_PRO_OFFERS)[number], now: string, paid?: string) =>
    new Date(webProPaidUntil(status({ paid_expires_at: paid }), plan, at(now))).toISOString();
  assert.equal(until(month, "2026-12-26T09:30:00Z"), "2027-01-26T09:30:00.000Z");
  assert.equal(until(month, "2027-01-31T09:30:00Z"), "2027-02-28T09:30:00.000Z");
  assert.equal(until(month, "2028-01-31T09:30:00Z"), "2028-02-29T09:30:00.000Z");
  assert.equal(until(year, "2028-02-29T00:00:00Z"), "2029-02-28T00:00:00.000Z");
  assert.equal(
    until(month, "2026-12-26T00:00:00Z", "2027-03-10T00:00:00Z"),
    "2027-04-10T00:00:00.000Z",
  );
  assert.equal(
    until(month, "2026-12-26T00:00:00Z", "2026-12-01T00:00:00Z"),
    "2027-01-26T00:00:00.000Z",
  );
});

test("Gold that was given is named, because paid time does not start after it", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");
  const end = "2027-02-24T00:00:00Z";
  const gift = (paid_expires_at?: string | null, more: Partial<WebProStatus> = {}) =>
    webProGiftUntil(
      status({ status: "active", subscription_expires_at: end, paid_expires_at, ...more }),
      now,
    );
  assert.equal(gift(null), Date.parse(end));
  assert.equal(gift("2027-01-10T00:00:00Z"), Date.parse(end));
  assert.equal(gift(end), null);
  assert.equal(gift(null, { active_store: "play_store" }), null);
  // An older server does not say what was paid. Never guess that it was a gift.
  assert.equal(gift(undefined), null);
  assert.equal(webProGiftUntil(status({ paid_expires_at: null }), now), null);
  assert.equal(webProGiftUntil(null, now), null);
});

test("an earlier order can be continued, replaced or asked about, never paid twice in silence", () => {
  const [month, year] = WEB_PRO_OFFERS;
  const step = (more: Partial<WebProOrder>, plan = month, notCharged = false) =>
    webProPayStep({ ...order, ...more }, plan, hosts, notCharged);
  assert.deepEqual(webProPayStep(null, month, hosts, false), { kind: "new" });
  assert.deepEqual(step({}), { kind: "open", url: CHECKOUT });
  // Another period, or a price that changed since, gets a payment page of its own.
  assert.deepEqual(step({}, year), { kind: "new", replaces: ORDER });
  assert.deepEqual(step({ amount_minor: 15_000 }), { kind: "new", replaces: ORDER });
  // HesabPay never gave this order a page, so nobody can have paid it.
  const unopened = { status: "creating", checkout_url: undefined } as const;
  assert.deepEqual(step(unopened), { kind: "new", replaces: ORDER });
  // Its page has closed, but the money may be on its way.
  const ended = { can_start_new_checkout: true, checkout_url: undefined };
  assert.deepEqual(step(ended), { kind: "ask" });
  assert.deepEqual(step(ended, year), { kind: "ask" });
  assert.deepEqual(step(ended, month, true), { kind: "new", replaces: ORDER });
  assert.deepEqual(step({ status: "paid" }), { kind: "new" });
  assert.deepEqual(step({ status: "failed" }), { kind: "new" });
});

test("only the server's order decides what a payment page can still do", () => {
  const state = (more: Partial<WebProOrder>, allowed = hosts) =>
    webProOrderState({ ...order, ...more }, allowed);
  assert.equal(state({}), "open");
  assert.equal(state({ checkout_url: "https://evil.test/checkout" }), "unopened");
  assert.equal(state({ checkout_url: undefined }), "unopened");
  assert.equal(state({ can_start_new_checkout: true }), "ended");
  assert.equal(state({ status: "expired" }), "ended");
  // HesabPay is switched off. An open page may still be paid.
  assert.equal(state({ checkout_url: undefined }, []), "ended");
  assert.equal(state({ status: "paid", can_start_new_checkout: true }), "paid");
  assert.equal(state({ status: "failed" }), "failed");
});

test("the Gold sales link uses the saved message and preserves checkout details", async () => {
  await login();
  const message = "I’d like to arrange my Gold payment.";
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith("/v1/pro/sales-contact"));
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).has("Authorization"), false);
    return Response.json({ whatsapp_e164: "+12025550123", message });
  }) as typeof fetch;

  const recipient = await getWebProSalesContact();
  assert.equal(recipient.destination, "website");
  assert.deepEqual(webProSalesDraft(recipient, WEB_PRO_OFFERS[0], false, "en", CODE), {
    channel: "whatsapp",
    phone: "+12025550123",
    text: message + "\nKaata Gold purchase · 1 month · 200 AFN\nMy account ID: 48219073",
  });
});

test("monthly and yearly invoice requests use their own message and keep the selected price", async () => {
  globalThis.fetch = async () =>
    Response.json({
      ...DEFAULT_WEB_PRO_SALES_CONTACT,
      destination: "whatsapp",
      message: "Please send me a Gold invoice.",
      monthly_message: "  Please send me a monthly invoice.  ",
      yearly_message: "Please send me a yearly invoice.",
    });
  const contact = await getWebProSalesContact();
  const [month, year] = WEB_PRO_OFFERS;
  assert.deepEqual(webProSalesDraft(contact, month, false, "en", CODE), {
    channel: "whatsapp",
    phone: contact.whatsapp_e164,
    text: `Please send me a monthly invoice.\nKaata Gold purchase · 1 month · 200 AFN\nMy account ID: ${CODE}`,
  });
  assert.match(
    webProSalesDraft(contact, year, true, "en", CODE).text,
    /^Please send me a yearly invoice\.\nKaata Gold renewal · 1 year · 2,000 AFN\n/,
  );
  const general = { ...contact, monthly_message: "" };
  assert.match(
    webProSalesDraft(general, month, false, "en", CODE).text,
    /^Please send me a Gold invoice\./,
  );
  assert.match(
    webProSalesDraft(general, year, true, "en", CODE).text,
    /^Please send me a yearly invoice\./,
  );
  assert.match(
    webProSalesDraft({ ...general, message: "" }, month, false, "en", CODE).text,
    /^Hi, I’d like to get Kaata Gold for 1 month at 200 AFN/,
  );
});

test("configured Telegram sales and help drafts target the direct chat with encoded text", async () => {
  const response = {
    destination: "telegram",
    whatsapp_e164: "+12025550123",
    telegram_username: "kaata_sales",
    message: "سلام & Gold?",
    help_message: "Help with my payment.",
  };
  globalThis.fetch = async () => Response.json(response);
  const settings = await getWebProSalesContact();
  const drafts = [
    webProSalesDraft(settings, WEB_PRO_OFFERS[1], true, "en", CODE),
    webProPaymentHelpDraft(settings, "en", CODE, order),
    webProSupportDraft(settings, "en", CODE),
  ];
  for (const draft of drafts) {
    assert.equal(draft.channel, "telegram");
    const url = new URL(draft.href);
    assert.equal(url.origin, "https://t.me");
    assert.equal(url.pathname, "/kaata_sales");
    assert.deepEqual([...url.searchParams.entries()], [["text", draft.text]]);
  }
  assert.match(drafts[0].text, /^سلام & Gold\?\nKaata Gold renewal · 1 year · 2,000 AFN/);
  assert.equal(drafts[1].text, `Help with my payment.\nMy account ID: ${CODE}\n${ORDER}`);
  assert.equal(drafts[2].text, `Help with my payment.\nMy account ID: ${CODE}`);

  globalThis.fetch = async () => Response.json({ ...response, destination: "website" });
  const website = await getWebProSalesContact();
  assert.equal(webProSupportDraft(website, "en", CODE).channel, "whatsapp");
});

test("Gold drafts use the current price, language and renewal intent with the same recipient", () => {
  const [month, year] = WEB_PRO_OFFERS;
  const contact = { ...DEFAULT_WEB_PRO_SALES_CONTACT, whatsapp_e164: "+12025550123" };
  for (const [lang, buy, renew, monthly, yearly, code] of [
    ["en", "to get", "to renew", "1 month at 225.5 AFN", "1 year at 2,000 AFN", "account ID"],
    [
      "fa",
      "بگیرم",
      "تمدید کنم",
      "۱ ماه به قیمت ۲۲۵٫۵ افغانی",
      "۱ سال به قیمت ۲٬۰۰۰ افغانی",
      "کد حساب من",
    ],
    [
      "ps",
      "واخلم",
      "نوی کړم",
      "۱ میاشتې لپاره په ۲۲۵٫۵ افغانیو",
      "۱ کال لپاره په ۲٬۰۰۰ افغانیو",
      "زما د حساب کوډ",
    ],
  ] as const) {
    for (const active of [true, false]) {
      for (const plan of [{ ...month, amount_minor: 22550 }, year]) {
        const draft = webProSalesDraft(contact, plan, active, lang, CODE).text;
        assert.ok(draft.includes(plan.duration_months === 1 ? monthly : yearly), draft);
        assert.ok(draft.includes(active ? renew : buy), draft);
        assert.ok(!draft.includes(active ? buy : renew), draft);
        assert.ok(draft.endsWith(CODE) && draft.includes(code), draft);
      }
    }
  }
});

test("invalid contact data cannot create a chat destination or draft", async () => {
  for (const fields of [
    { whatsapp_e164: "+12025550123@outside.invalid" },
    { destination: "telegram", telegram_username: "" },
    { destination: "telegram", telegram_username: "kaata_sales?text=other" },
    { destination: "https://outside.invalid" },
    { message: "\u0000" },
    { monthly_message: null },
    { yearly_message: "A".repeat(501) },
    { help_message: "A".repeat(501) },
  ]) {
    globalThis.fetch = async () => Response.json({ ...DEFAULT_WEB_PRO_SALES_CONTACT, ...fields });
    await assert.rejects(getWebProSalesContact(), { code: "invalid_response" });
  }
});

test("a message names the account by its ID, or by a part of the internal one until that is known", () => {
  const user = { has_password: false };
  assert.equal(webProAccountCode({ account_id: ACCOUNT, user: { ...user, number: CODE } }), CODE);
  assert.equal(webProAccountCode({ account_id: ACCOUNT, user }), "0b7bd806");
});

test("payment help names the account and the order, without a checkout link or an email", () => {
  const contact = { ...DEFAULT_WEB_PRO_SALES_CONTACT, whatsapp_e164: "+93700000000" };
  for (const lang of ["en", "fa", "ps"] as const) {
    const draft = webProPaymentHelpDraft(contact, lang, CODE, order);
    assert.equal(draft.channel, "whatsapp");
    assert.equal(draft.phone, "+93700000000");
    const { text } = draft;
    assert.match(text, new RegExp(`${CODE}\n${ORDER}$`));
    assert.ok(text.includes(webProPrice(order.amount_minor, lang)));
    assert.doesNotMatch(text, /https?:|@|token=/i);
  }
  const { text } = webProPaymentHelpDraft(contact, "en", CODE, {
    ...order,
    order_id: "unverified-order",
  });
  assert.doesNotMatch(text, /unverified-order/);
  assert.match(webProPaymentHelpDraft(contact, "en", CODE).text, /ID: 48219073$/);
});

test("browser return only identifies an order and never trusts success flags", () => {
  assert.equal(webProReturnOrder(`?order=${ORDER}&success=true&status=paid`), ORDER);
  assert.equal(
    webProReturnOrder("?success=true&status=paid&data=%7B%22success%22%3Atrue%7D"),
    null,
  );
  assert.equal(webProReturnOrder("?order=../../other-account"), null);
});

test("a cancelled payment and a period in a link are read only in their exact form", () => {
  assert.equal(webProReturnUnpaid(`?order=${ORDER}&unpaid=1&success=true`), true);
  assert.equal(webProReturnUnpaid(`?order=${ORDER}&success=false`), false);
  assert.equal(webProLinkTerm("?plan=month"), "month");
  assert.equal(webProLinkTerm("?plan=year&utm_source=ad"), "year");
  for (const search of ["", "?plan=", "?plan=week", "?plan=month&plan=year"])
    assert.equal(webProLinkTerm(search), null);
});

test("checkout asks for one period, and a lost answer is asked for again under the same ID", async () => {
  const session = await login();
  const requests: unknown[] = [];
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith("/v1/web-pro/checkout"));
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${session.session_jwt}`);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    requests.push(JSON.parse(String(init?.body)));
    return requests.length === 1
      ? Response.json({ error_code: "checkout_pending" }, { status: 503 })
      : Response.json(order);
  }) as typeof fetch;
  await assert.rejects(
    startWebProCheckout(session, WEB_PRO_OFFERS[0], REQUEST, hosts),
    WebApiError,
  );
  assert.equal(
    (await startWebProCheckout(session, WEB_PRO_OFFERS[0], REQUEST, hosts)).checkout_url,
    CHECKOUT,
  );
  assert.deepEqual(requests, [
    { plan_id: "web_pro_monthly", request_id: REQUEST },
    { plan_id: "web_pro_monthly", request_id: REQUEST },
  ]);
});

test("a payment page for another price, period or site never opens", async () => {
  const session = await login();
  for (const change of [
    { amount_minor: 25_000 },
    { plan_id: "web_pro_yearly" },
    { status: "paid" },
    { status: "creating" },
    { checkout_url: undefined },
    { checkout_url: "https://developers.hesab.com.evil.test/checkout" },
    { order_id: "../../other" },
    { currency: "USD" },
  ]) {
    globalThis.fetch = (async () => Response.json({ ...order, ...change })) as typeof fetch;
    await assert.rejects(
      startWebProCheckout(session, WEB_PRO_OFFERS[0], REQUEST, hosts),
      (error: unknown) => error instanceof WebApiError && error.code === "invalid_response",
      JSON.stringify(change),
    );
  }
});

test("replacing an earlier order names exactly that order", async () => {
  const session = await login();
  globalThis.fetch = (async (_url, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), {
      plan_id: "web_pro_monthly",
      request_id: REQUEST,
      replace_order_id: ORDER,
    });
    return Response.json({ ...order, order_id: REQUEST });
  }) as typeof fetch;
  await startWebProCheckout(session, WEB_PRO_OFFERS[0], REQUEST, hosts, ORDER);
  for (const [request, replaces] of [
    [REQUEST, "not-an-order"],
    ["not-a-request", undefined],
  ] as const)
    await assert.rejects(startWebProCheckout(session, WEB_PRO_OFFERS[0], request, hosts, replaces));
});

test("old accounts cannot start a payment or accept an in-flight billing response", async () => {
  const first = await login();
  const second = await login("second-account");
  let sent = false;
  globalThis.fetch = (async () => {
    sent = true;
    return Response.json({});
  }) as typeof fetch;
  await assert.rejects(getWebProStatus(first));
  await assert.rejects(startWebProCheckout(first, WEB_PRO_OFFERS[0], REQUEST, hosts));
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

test("renewing the same browser credential preserves an in-flight checkout", async () => {
  const session = await login();
  let finish!: (response: Response) => void;
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      finish = resolve;
    })) as typeof fetch;
  const loading = startWebProCheckout(session, WEB_PRO_OFFERS[0], REQUEST, hosts);
  const claims = JSON.parse(Buffer.from(session.session_jwt.split(".")[1], "base64url").toString());
  const token = `header.${Buffer.from(JSON.stringify({ ...claims, iat: Math.floor(Date.now() / 1000), exp: claims.exp + 3600 })).toString("base64url")}.renewed-signature`;
  assert.equal(refreshWebSession(session, token), true);
  finish(Response.json(order));
  assert.deepEqual(await loading, order);
});

test("order reconciliation reads the authenticated matching order and rejects substituted IDs", async () => {
  const session = await login();
  const paid = { ...order, status: "paid" };
  globalThis.fetch = (async (url) => {
    assert.ok(String(url).endsWith(`/v1/web-pro/orders/${ORDER}`));
    return Response.json({ ...paid, provider_reference: "private" });
  }) as typeof fetch;
  const resolved = await getWebProOrder(session, ORDER);
  assert.equal(resolved.status, "paid");
  assert.equal("provider_reference" in resolved, false);
  globalThis.fetch = (async () => Response.json({ ...paid, order_id: REQUEST })) as typeof fetch;
  await assert.rejects(getWebProOrder(session, ORDER));
});
