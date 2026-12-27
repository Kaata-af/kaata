import type { Lang } from "./language";
import { WEB_ROUTES, type WebAuthReturn } from "./web-routes";

const marker = "kaata.goldFromApp";
export const appCheckoutCode = /^[0-9a-f]{64}$/;

export type MobileGoldHandoff = {
  code: string | null;
  checkout: WebAuthReturn;
  lang?: Lang;
};

// Strip the short-lived code before mounting the router or tracking a visit.
export function readMobileGoldHandoff(
  browser: Pick<Window, "location" | "history" | "sessionStorage">,
): MobileGoldHandoff | null {
  const { pathname, search, hash } = browser.location;
  if (pathname !== WEB_ROUTES.appCheckout && pathname !== WEB_ROUTES.appCheckout + "/") return null;
  try {
    browser.sessionStorage.setItem(marker, "1");
  } catch {
    // A private browser may refuse. The Gold page works without the way back.
  }
  if (search || hash || pathname !== WEB_ROUTES.appCheckout)
    browser.history.replaceState(browser.history.state, "", WEB_ROUTES.appCheckout);
  const fallback = { code: null, checkout: WEB_ROUTES.subscription } as const;
  if (search || hash.length > 160) return fallback;
  const fields = new URLSearchParams(hash.slice(1));
  if (
    [...fields].some(([key]) => !["code", "plan", "lang"].includes(key)) ||
    ["code", "plan", "lang"].some((key) => fields.getAll(key).length > 1)
  )
    return fallback;
  const code = fields.get("code");
  const plan = fields.get("plan");
  const lang = fields.get("lang");
  return {
    code: code && appCheckoutCode.test(code) ? code : null,
    checkout:
      plan === "month"
        ? "/app/subscription?plan=month"
        : plan === "year"
          ? "/app/subscription?plan=year"
          : WEB_ROUTES.subscription,
    ...(lang === "en" || lang === "fa" || lang === "ps" ? { lang } : {}),
  };
}

/** Whether the phone app opened this tab, so a finished payment can lead back. */
export function cameFromApp(browser: Pick<Window, "sessionStorage"> = window) {
  try {
    return browser.sessionStorage.getItem(marker) === "1";
  } catch {
    return false;
  }
}

export const mobileGoldHandoff =
  typeof window === "undefined" ? null : readMobileGoldHandoff(window);
