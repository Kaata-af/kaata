import { BACKEND_URL } from "../env";

// Kaata on the phone sends its customer here to pay. This module runs before the
// router, analytics and authentication. The proof arrives only in the fragment,
// and only Kaata's API can supply a payment link.
const handoffPath = "/app/hesabpay";
const returnPath = "/app/subscription";
const marker = "kaata.mobileHesabPay";
const maxAge = 20 * 60_000; // 15 minute hosted checkout plus time to return.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const proofPattern = /^[a-f0-9]{64}$/;
type Language = "en" | "fa" | "ps";
type Browser = Pick<Window, "history" | "location" | "sessionStorage">;
export type Handoff = { page: "checkout"; lang: Language; order: string; proof: string };
export type MobilePayment = Handoff | { page: "return" | "unpaid" | "invalid"; lang: Language };
export type Checkout = { url: string; amountMinor: number; period: "month" | "year" };

function language(value: unknown): value is Language {
  return value === "en" || value === "fa" || value === "ps";
}

export async function resolveCheckout(payment: Handoff, signal: AbortSignal): Promise<Checkout> {
  const response = await fetch(BACKEND_URL + "/v1/web-pro/mobile-checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    body: JSON.stringify({ order_id: payment.order, proof: payment.proof }),
    signal,
  });
  if (response.status !== 200 || response.redirected) throw Error("checkout_unavailable");
  const result = await response.json();
  const url = result?.checkout_url;
  // Preserve the exact signed URL. HesabPay may change the path or its parameters.
  if (
    result?.order_id !== payment.order ||
    result.currency !== "AFN" ||
    typeof url !== "string" ||
    url.length > 8192 ||
    !url.startsWith("https://developers.hesab.com/") ||
    /[\s\\#\x00-\x1f\x7f]/.test(url) ||
    new URL(url).origin !== "https://developers.hesab.com"
  )
    throw Error("invalid_checkout");
  if (result.plan_id === "web_pro_monthly" && result.amount_minor === 20_000)
    return { url, amountMinor: result.amount_minor, period: "month" };
  if (result.plan_id === "web_pro_yearly" && result.amount_minor === 200_000)
    return { url, amountMinor: result.amount_minor, period: "year" };
  throw Error("invalid_plan");
}

export function rememberCheckout(browser: Browser, order: string, lang: Language) {
  try {
    browser.sessionStorage.setItem(marker, JSON.stringify({ order, lang, time: Date.now() }));
  } catch {
    // Private browsers may disable storage. The usual web return still works.
  }
}

// The payment this tab left for. Only its order and language were kept.
function remembered(browser: Browser): { order: unknown; lang: Language } | null {
  try {
    const stored = browser.sessionStorage.getItem(marker);
    if (!stored) return null;
    const saved = JSON.parse(stored);
    const age = Date.now() - saved.time;
    if (Number.isSafeInteger(saved.time) && age >= 0 && age <= maxAge && language(saved.lang))
      return saved;
    browser.sessionStorage.removeItem(marker);
  } catch {
    // Nothing usable was kept.
  }
  return null;
}

export function readMobilePayment(browser: Browser): MobilePayment | null {
  const { origin, pathname, search, hash } = browser.location;
  if (pathname === handoffPath) {
    browser.history.replaceState(null, "", handoffPath);
    // The proof is gone from the address. Coming back from HesabPay, or loading
    // the page again, leads to the app, which can open the same payment.
    const left = search || hash ? null : remembered(browser);
    if (left) return { page: "return", lang: left.lang };
    if (origin !== "https://kaata.af" || search || hash.length > 256)
      return { page: "invalid", lang: "en" };
    const params = new URLSearchParams(hash.slice(1));
    const order = params.get("order");
    const lang = params.get("lang");
    const proof = params.get("proof");
    if (
      !language(lang) ||
      !order ||
      !uuid.test(order) ||
      !proof ||
      !proofPattern.test(proof) ||
      Array.from(params).length !== 3
    ) {
      return { page: "invalid", lang: language(lang) ? lang : "en" };
    }
    return { page: "checkout", order, lang, proof };
  }
  if (origin !== "https://kaata.af" || pathname !== returnPath || !search) return null;
  const params = new URLSearchParams(search);
  const orders = params.getAll("order");
  if (orders.length !== 1 || !uuid.test(orders[0])) return null;
  const left = remembered(browser);
  if (left?.order !== orders[0]) return null;
  browser.sessionStorage.removeItem(marker);
  // Neither the redirect nor any provider field is payment evidence. A cancelled
  // payment only changes the words.
  browser.history.replaceState(null, "", returnPath);
  return { page: params.get("unpaid") === "1" ? "unpaid" : "return", lang: left!.lang };
}

export const mobilePayment = typeof window === "undefined" ? null : readMobilePayment(window);
