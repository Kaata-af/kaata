import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BACKEND_URL } from "../env";
import { CheckoutFailed, MobileHesabPay, VerifiedCheckout } from "../pages/MobileHesabPay";
import { TABLES } from "./i18n";
import {
  readMobilePayment,
  rememberCheckout,
  resolveCheckout,
  type Handoff,
} from "./mobile-hesabpay";

const order = "10000000-0000-4000-8000-000000000001";
const session = "20000000-0000-4000-8000-000000000002";
const checkout = "https://developers.hesab.com/checkout/" + session + "?data=sample%2Btest%2F%3D";
const proof = "12ef".repeat(16);
const start = "/app/hesabpay#order=" + order + "&lang=en&proof=" + proof;
const handoff: Handoff = { page: "checkout", lang: "en", order, proof };
const monthly = {
  order_id: order,
  checkout_url: checkout,
  plan_id: "web_pro_monthly",
  currency: "AFN",
  amount_minor: 20_000,
};
const returned = "/app/subscription?order=" + order + "&data=private#other";
const webSubscription = "https://kaata.af/app/subscription";

function tab() {
  const state = { url: "", marker: "" };
  const browser = {
    get location() {
      return new URL(state.url, "https://kaata.af");
    },
    history: {
      replaceState(data: unknown, _: string, path: string) {
        assert.equal(data, null);
        state.url = path;
      },
    },
    sessionStorage: {
      getItem: () => state.marker,
      setItem: (_: string, value: string) => (state.marker = value),
      removeItem: () => (state.marker = ""),
    },
  } as unknown as Window;
  function visit(url: string) {
    state.url = url;
    return readMobilePayment(browser);
  }
  return { state, browser, visit };
}

test("the phone's proof leaves the address before anything else, and no payment link shows while it is checked", () => {
  const { visit, state } = tab();
  for (const lang of ["en", "fa", "ps"] as const) {
    const payment = visit(start.replace("lang=en", "lang=" + lang));
    assert.deepEqual(payment, { ...handoff, lang });
    assert.equal(state.url, "/app/hesabpay");
    assert.equal(state.marker, "");
    const html = renderToStaticMarkup(<MobileHesabPay payment={payment!} />);
    assert.ok(html.includes(TABLES[lang]["pricing.pro.name"]));
    assert.ok(!html.includes(order) && !html.includes(proof));
    assert.doesNotMatch(html, /<script|http-equiv|<a\s|developers\.hesab/i);
  }
});

test("only Kaata's own address and one exact fragment can supply an order proof", () => {
  const { visit, state } = tab();
  for (const url of [
    "https://admin.kaata.af" + start,
    "http://kaata.af" + start,
    "https://kaata.af.evil.test" + start,
    start + "&lang=ps",
    start + "&proof=" + proof,
    start.replace("#", "?"),
    start.replace("#", "?proof=" + proof + "#"),
    start.replace(order, "bad"),
    start.replace("lang=en", "lang=bad"),
    start.slice(0, -1),
    start + "0",
    start.replace(proof, proof.toUpperCase()),
    start.replace("proof=" + proof, "checkout=" + encodeURIComponent(checkout)),
    "/app/hesabpay",
  ]) {
    const result = visit(url);
    assert.equal(result?.page, "invalid", url);
    assert.equal(state.url, "/app/hesabpay");
    assert.equal(state.marker, "");
    const html = renderToStaticMarkup(<MobileHesabPay payment={result!} />);
    assert.match(html, /href="kaata:\/\/pro"/);
    assert.ok(html.includes(`href="${webSubscription}"`));
    assert.doesNotMatch(html, /evil|javascript|developers\.hesab|sample%2B/);
    assert.ok(!html.includes(proof));
  }
});

test("a payment page that does not open offers another try, the app and the web in each language", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const onRetry = () => assert.fail("showing the page must not try again by itself");
    const html = renderToStaticMarkup(<CheckoutFailed lang={lang} onRetry={onRetry} />);
    assert.match(html, /role="alert"/);
    assert.match(html, /<button[^>]*type="button"/);
    assert.ok(html.includes(`href="${webSubscription}" referrerPolicy="no-referrer"`));
    assert.match(html, /href="kaata:\/\/pro"/);
    assert.doesNotMatch(html, /developers\.hesab|\bproof=|\border=/);
  }
});

async function resolveResponse(body: unknown, status = 200) {
  const original = globalThis.fetch;
  const { signal } = new AbortController();
  globalThis.fetch = (async (url, init) => {
    assert.equal(url, BACKEND_URL + "/v1/web-pro/mobile-checkout");
    assert.deepEqual(init, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      body: JSON.stringify({ order_id: order, proof }),
      signal,
    });
    return Response.json(body, { status });
  }) as typeof fetch;
  try {
    return await resolveCheckout(handoff, signal);
  } finally {
    globalThis.fetch = original;
  }
}

test("a verified order shows its period and price, and HesabPay learns only the site's name", async () => {
  const yearly = {
    ...monthly,
    checkout_url: checkout.replace("/checkout/", "/another/path/"),
    plan_id: "web_pro_yearly",
    amount_minor: 200_000,
  };
  for (const offer of [monthly, yearly]) {
    const verified = await resolveResponse(offer);
    const html = renderToStaticMarkup(<VerifiedCheckout payment={handoff} checkout={verified} />);
    assert.ok(html.includes(offer === monthly ? "Pay 200 AFN with HesabPay" : "Pay 2,000 AFN"));
    assert.ok(html.includes(offer === monthly ? "1 month" : "1 year"));
    assert.ok(html.includes('href="' + offer.checkout_url + '"'));
    assert.ok(!html.includes(webSubscription));
    assert.match(html, /referrerPolicy="origin"/i);
    assert.doesNotMatch(html, /<script|http-equiv|noreferrer/i);
    assert.ok(!html.includes(proof) && !html.includes(order));
  }
  const dari = renderToStaticMarkup(
    <VerifiedCheckout
      payment={{ ...handoff, lang: "fa" }}
      checkout={await resolveResponse(yearly)}
    />,
  );
  assert.match(dari, /پرداخت ۲٬۰۰۰ افغانی با حساب‌پی/);
});

test("rejects unavailable, mismatched, incorrectly priced or untrusted provider responses", async () => {
  for (const status of [201, 302, 400, 404, 500]) {
    await assert.rejects(resolveResponse(monthly, status), /checkout_unavailable/);
  }
  for (const override of [
    { currency: "USD" },
    { order_id: session },
    { amount_minor: 19_999 },
    { amount_minor: "20000" },
    { plan_id: "web_pro_yearly" },
    { plan_id: "weekly" },
    ...[
      "javascript:alert(1)",
      checkout.replace("https:", "http:"),
      checkout.replace(".com", ".com.evil.test"),
      checkout.replace(".com", ".com@evil.test"),
      checkout.replace(".com", ".com:8443"),
      checkout + "#fragment",
      checkout + "a".repeat(8192),
    ].map((checkout_url) => ({ checkout_url })),
  ]) {
    await assert.rejects(
      resolveResponse({ ...monthly, ...override }),
      /invalid_checkout|invalid_plan/,
    );
  }
});

test("only a matching, recent return in the same tab skips signing in, once", () => {
  const { browser, visit, state } = tab();
  rememberCheckout(browser, order, "fa");
  const saved = JSON.parse(state.marker);
  assert.deepEqual(saved, { order, lang: "fa", time: saved.time });
  assert.equal(tab().visit(returned), null);
  for (const url of [
    "/app/sign-in",
    "/app/subscription",
    returned.replace(order, session),
    returned.replace("&data", "&order=" + session + "&data"),
  ]) {
    assert.equal(visit(url), null);
    assert.equal(state.url, url);
  }
  const result = visit(returned);
  assert.deepEqual(result, { page: "return", lang: "fa" });
  assert.equal(state.url, "/app/subscription");
  assert.equal(state.marker, "");
  const html = renderToStaticMarkup(<MobileHesabPay payment={result!} />);
  assert.match(html, /href="kaata:\/\/pro"/);
  assert.ok(!html.includes(webSubscription));
  assert.ok(!html.includes(order) && !html.includes("private"));
  assert.equal(visit(returned), null);
  assert.equal(state.url, returned);
  for (const time of [Date.now() - 21 * 60_000, Date.now() + 60_000]) {
    state.marker = JSON.stringify({ ...saved, time });
    assert.equal(visit(returned), null);
    assert.equal(state.marker, "");
  }
});

test("a cancelled payment says so, and never reads HesabPay's own fields", () => {
  const { browser, visit } = tab();
  rememberCheckout(browser, order, "en");
  const result = visit("/app/subscription?order=" + order + "&unpaid=1&success=true");
  assert.deepEqual(result, { page: "unpaid", lang: "en" });
  const html = renderToStaticMarkup(<MobileHesabPay payment={result!} />);
  assert.match(html, /The payment was not completed/);
  assert.match(html, /href="kaata:\/\/pro"/);
  rememberCheckout(browser, order, "en");
  assert.equal(visit("/app/subscription?order=" + order + "&success=false")?.page, "return");
});

test("Back from HesabPay leads to the app and keeps the return for later", () => {
  const { browser, visit, state } = tab();
  rememberCheckout(browser, order, "ps");
  assert.deepEqual(visit("/app/hesabpay"), { page: "return", lang: "ps" });
  assert.notEqual(state.marker, "");
  assert.deepEqual(visit(returned), { page: "return", lang: "ps" });
  // A new payment from the app still wins over the one this tab remembers.
  rememberCheckout(browser, session, "ps");
  assert.equal(visit(start)?.page, "checkout");
});

test("unavailable storage preserves regular web returns and still clears the mobile URL", () => {
  const { browser, visit, state } = tab();
  Object.defineProperty(browser, "sessionStorage", {
    get() {
      throw Error("blocked");
    },
  });
  assert.equal(visit(start)?.page, "checkout");
  assert.equal(state.url, "/app/hesabpay");
  rememberCheckout(browser, order, "en");
  assert.equal(visit(returned), null);
  assert.equal(state.url, returned);
});
