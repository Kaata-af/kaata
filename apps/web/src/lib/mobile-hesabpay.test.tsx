import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MobileHesabPay } from "../pages/MobileHesabPay";
import { TABLES } from "./i18n";
import { readMobilePayment } from "./mobile-hesabpay";
import { WEB_ROUTES } from "./web-routes";

const order = "10000000-0000-4000-8000-000000000001";
const otherOrder = "20000000-0000-4000-8000-000000000002";
const proof = "12ef".repeat(16);
const start = "/app/hesabpay#order=" + order + "&lang=en&proof=" + proof;
const returned = "/app/subscription?order=" + order + "&data=private#other";
const webSubscription = "https://kaata.af" + WEB_ROUTES.subscription;
const legacyMarker = "kaata.mobileHesabPay";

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
      getItem: (key: string) => {
        assert.equal(key, legacyMarker);
        return state.marker;
      },
      removeItem: (key: string) => {
        assert.equal(key, legacyMarker);
        state.marker = "";
      },
    },
  } as unknown as Window;
  function visit(url: string) {
    state.url = url;
    return readMobilePayment(browser);
  }
  return { state, browser, visit };
}

function checkLinks(html: string) {
  assert.deepEqual(
    Array.from(html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g), ([, href]) => href).sort(),
    [webSubscription, "kaata://pro"].sort(),
  );
  assert.equal(Array.from(html.matchAll(/referrerPolicy="no-referrer"/gi)).length, 2);
  assert.doesNotMatch(html, /hesabpay|developers\.hesab|<script|http-equiv|\border=|\bproof=/i);
  assert.ok(!html.includes(order) && !html.includes(proof));
}

test("legacy start discards the order proof and offers the authenticated plan chooser and app status", () => {
  const { visit, state } = tab();
  for (const lang of ["en", "fa", "ps"] as const) {
    const payment = visit(start.replace("lang=en", "lang=" + lang));
    assert.deepEqual(payment, { page: "checkout", lang });
    assert.equal(state.url, WEB_ROUTES.subscription);
    assert.equal(state.marker, "");
    const html = renderToStaticMarkup(<MobileHesabPay payment={payment!} />);
    assert.ok(html.includes(TABLES[lang]["pricing.pro.name"]));
    checkLinks(html);
    if (lang === "en") assert.match(html, /Sign in to choose a Gold plan and request an invoice on WhatsApp/);
  }
});

test("untrusted legacy starts also expose only the fixed Kaata destinations", () => {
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
    start.replace("proof=" + proof, "checkout=https://evil.test"),
  ]) {
    const payment = visit(url);
    assert.equal(payment?.page, "invalid");
    assert.equal(state.url, WEB_ROUTES.subscription);
    assert.equal(state.marker, "");
    const html = renderToStaticMarkup(<MobileHesabPay payment={payment!} />);
    checkLinks(html);
    assert.doesNotMatch(html, /evil|javascript/);
  }
});

test("only a matching fresh legacy return shows a neutral status prompt once", () => {
  const { visit, state } = tab();
  const saved = { order, lang: "fa", time: Date.now() };
  state.marker = JSON.stringify(saved);
  assert.equal(tab().visit(returned), null);
  for (const url of [
    "/app/sign-in",
    WEB_ROUTES.subscription,
    returned.replace(order, otherOrder),
    returned.replace("&data", "&order=" + otherOrder + "&data"),
  ]) {
    assert.equal(visit(url), null);
    assert.equal(state.url, url);
  }
  const result = visit(returned);
  assert.deepEqual(result, { page: "return", lang: "fa" });
  assert.equal(state.url, WEB_ROUTES.subscription);
  assert.equal(state.marker, "");
  const html = renderToStaticMarkup(<MobileHesabPay payment={result!} />);
  checkLinks(html);
  assert.match(html, /بررسی وضعیت پرداخت/);
  assert.ok(!html.includes("private"));
  assert.equal(visit(returned), null);
  assert.equal(state.url, returned);
  for (const time of [Date.now() - 21 * 60_000, Date.now() + 60_000]) {
    state.marker = JSON.stringify({ ...saved, time });
    assert.equal(visit(returned), null);
    assert.equal(state.marker, "");
  }
});

test("blocked browser storage preserves regular authenticated web returns", () => {
  const { browser, visit, state } = tab();
  Object.defineProperty(browser, "sessionStorage", {
    get() {
      throw Error("blocked");
    },
  });
  assert.equal(visit(start)?.page, "checkout");
  assert.equal(state.url, WEB_ROUTES.subscription);
  assert.equal(visit(returned), null);
  assert.equal(state.url, returned);
});
