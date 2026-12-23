import { WEB_ROUTES } from "./web-routes";

// Strip the legacy handoff's private fields before the router, analytics, and
// authentication run. A matching return is only a prompt to check status.
const handoffPath = "/app/hesabpay";
const returnPath = WEB_ROUTES.subscription;
const marker = "kaata.mobileHesabPay";
const maxAge = 20 * 60_000; // 15 minute hosted checkout plus time to return.
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const proofPattern = /^[a-f0-9]{64}$/;
type Language = "en" | "fa" | "ps";
type Browser = Pick<Window, "history" | "location" | "sessionStorage">;
export type MobilePayment = { page: "checkout" | "return" | "invalid"; lang: Language };

function language(value: unknown): value is Language {
  return value === "en" || value === "fa" || value === "ps";
}

function matchingReturn(browser: Browser, order: string): Language | null {
  try {
    const stored = browser.sessionStorage.getItem(marker);
    if (!stored) return null;
    const saved = JSON.parse(stored);
    const age = Date.now() - saved.time;
    if (!Number.isSafeInteger(saved.time) || age < 0 || age > maxAge || !language(saved.lang)) {
      browser.sessionStorage.removeItem(marker);
      return null;
    }
    if (order !== saved.order) return null;
    browser.sessionStorage.removeItem(marker);
    return saved.lang;
  } catch {
    return null;
  }
}

export function readMobilePayment(browser: Browser): MobilePayment | null {
  const { origin, pathname, search, hash } = browser.location;
  if (pathname === handoffPath) {
    browser.history.replaceState(null, "", returnPath);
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
    return { page: "checkout", lang };
  }
  if (origin !== "https://kaata.af" || pathname !== returnPath || !search) return null;
  const orders = new URLSearchParams(search).getAll("order");
  if (orders.length !== 1 || !uuid.test(orders[0])) return null;
  const lang = matchingReturn(browser, orders[0]);
  if (!lang) return null;
  // Neither the redirect nor any provider field is payment evidence.
  browser.history.replaceState(null, "", returnPath);
  return { page: "return", lang };
}

export const mobilePayment = typeof window === "undefined" ? null : readMobilePayment(window);
