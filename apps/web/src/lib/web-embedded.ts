export type EmbeddedBrowser = "android" | "ios";
type Browser = { userAgent?: string; standalone?: boolean };

// Facebook, Instagram and other apps open links in a browser of their own.
// Google refuses to sign anyone in there, so the sign-in page offers the way
// out instead of a button that ends in an error. Never an access decision.
export function detectEmbeddedBrowser(browser: Browser): EmbeddedBrowser | null {
  const ua = browser.userAgent ?? "";
  const named =
    /FBAN|FBAV|FB_IAB|Instagram|BytedanceWebview|musical_ly|TikTok|Snapchat|Messenger/i.test(ua);
  if (/Android/i.test(ua)) return named || /; wv\)/.test(ua) ? "android" : null;
  if (!/iPhone|iPad|iPod/i.test(ua)) return null;
  // Every real browser on an iPhone names Safari. Kaata on the home screen
  // doesn't either, but there Google works.
  return named || (!/Safari\//.test(ua) && !browser.standalone) ? "ios" : null;
}

export function currentEmbeddedBrowser(): EmbeddedBrowser | null {
  if (typeof navigator === "undefined") return null;
  const { userAgent, standalone } = navigator as Navigator & { standalone?: boolean };
  return detectEmbeddedBrowser({ userAgent, standalone });
}

/** Opens this page in Chrome from inside another Android app. Without Chrome
 * the same page simply loads again. */
export function chromeIntent(href: string): string {
  const { host, pathname, search } = new URL(href);
  const back = encodeURIComponent(`https://${host}${pathname}${search}`);
  return `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${back};end`;
}
