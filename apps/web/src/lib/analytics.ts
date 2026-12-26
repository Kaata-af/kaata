import {
  APP_STORE_CAMPAIGN_PROVIDER_TOKEN,
  APP_STORE_URL,
  BACKEND_URL,
  PLAY_STORE_URL,
} from "../env";

// Which link brought this visitor, and what they did next. docs/links.md
// follows one link from the tap to the new customer.

const SOURCE_KEY = "kaata_source";
const VISIT_FIRED_KEY = "kaata_visit_fired";

// A browser remembers the last link it opened for this long. Somebody who taps a
// post today and installs next week still came from that post.
const SOURCE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type SourcePin = {
  /** The tag of the link. */
  source: string;
  ts: number;
  /** What the app may report for it, when that is not simply "a post". */
  via?: string;
  /** The click on kaata.af/go/ that led here. */
  click?: string;
};

const SOURCE_SLUG = /^[a-z0-9._~-]{1,64}$/i;
const CLICK_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// The app in people's hands knows these three words and no others.
const APP_SOURCES = ["facebook_ads", "organic_posts", "bill_share"];
type Store = "play" | "appstore";

function canTrack(pathname: string): boolean {
  return !/^\/(?:(?:af|fa|ps|en)\/)?(?:app|admin|i|v|v2|v3|t|u|v1\/(?:shared|tabs))(?:\/|$)/i.test(
    pathname,
  );
}

/** What this very address says, or null when it carries no link. */
function addressPin(search: string): SourcePin | null {
  const params = new URLSearchParams(search);
  const source = params.get("s")?.trim().toLowerCase() ?? "";
  if (SOURCE_SLUG.test(source)) {
    const via = params.get("via") ?? "";
    const click = params.get("c") ?? "";
    return {
      source,
      ts: Date.now(),
      ...(APP_SOURCES.includes(via) && via !== source && { via }),
      ...(CLICK_ID.test(click) && { click }),
    };
  }

  const utmSource = params.get("utm_source")?.trim().toLowerCase() ?? "";
  const medium = params.get("utm_medium")?.trim().toLowerCase() ?? "";
  if (APP_SOURCES.includes(utmSource)) return { source: utmSource, ts: Date.now() };
  if (
    ["facebook", "fb", "meta"].includes(utmSource) &&
    /^(?:cpc|cpm|ppc|paid|paid[_-]?social|ads)$/.test(medium)
  )
    return { source: "facebook_ads", ts: Date.now() };
  if (
    ["facebook", "fb", "instagram", "tiktok", "youtube", "social"].includes(utmSource) &&
    /^(?:social|organic|organic[_-]social)$/.test(medium)
  )
    return { source: "organic_posts", ts: Date.now() };
  return null;
}

function savedPin(): SourcePin | null {
  try {
    const raw = window.localStorage.getItem(SOURCE_KEY);
    if (!raw) return null;
    // Before a pin had a date it was the bare tag.
    if (raw[0] !== "{") return SOURCE_SLUG.test(raw) ? { source: raw, ts: Date.now() } : null;
    const { source, ts, via, click } = JSON.parse(raw) as Partial<SourcePin>;
    if (typeof source !== "string" || !SOURCE_SLUG.test(source)) return null;
    if (typeof ts !== "number" || !(Date.now() - ts < SOURCE_TTL_MS)) return null;
    return {
      source,
      ts,
      ...(typeof via === "string" && APP_SOURCES.includes(via) && { via }),
      ...(typeof click === "string" && CLICK_ID.test(click) && { click }),
    };
  } catch {
    // No storage, or something else wrote there.
    return null;
  }
}

/** The link this visitor came through. The newest one wins, always: a link that
 * is opened and not counted looks exactly like a link that is broken. */
function currentPin(): SourcePin | null {
  if (typeof window === "undefined" || !canTrack(window.location.pathname)) return null;
  const opened = addressPin(window.location.search);
  const saved = savedPin();
  // The same address again after a reload no longer carries its click.
  if (opened && !opened.click && saved?.source === opened.source && saved.click)
    return { ...opened, click: saved.click, via: opened.via ?? saved.via };
  return opened ?? saved;
}

export function getSource(): string {
  return currentPin()?.source ?? "";
}

export function campaignDownloadPath(): string {
  const source = getSource();
  return source ? `/download?${new URLSearchParams({ s: source })}` : "/download";
}

/** Tells the store which link it was. The install itself can then prove it,
 * without guessing from the visitor's network. */
export function campaignStoreHref(store: Store): string {
  const pin = currentPin();
  if (!pin) return store === "play" ? PLAY_STORE_URL : APP_STORE_URL;
  if (store === "appstore") {
    if (!/^\d{1,20}$/.test(APP_STORE_CAMPAIGN_PROVIDER_TOKEN)) return APP_STORE_URL;
    const url = new URL(APP_STORE_URL);
    url.searchParams.set("pt", APP_STORE_CAMPAIGN_PROVIDER_TOKEN);
    // Apple cuts a campaign name at 40 characters.
    url.searchParams.set("ct", pin.source.slice(0, 40));
    url.searchParams.set("mt", "8");
    return url.href;
  }
  const known = APP_SOURCES.includes(pin.source) ? pin.source : (pin.via ?? "organic_posts");
  const url = new URL(PLAY_STORE_URL);
  // The app reads the first two. The others are for the Play Console's report.
  url.searchParams.set(
    "referrer",
    new URLSearchParams({
      kaata_source: known,
      kaata_link: pin.source,
      utm_source: known,
      utm_campaign: pin.source,
    }).toString(),
  );
  return url.href;
}

/** Reads the address once, remembers its link, and takes the click out of it, so
 * a visitor who shares this address does not share their own click. */
function visitContext() {
  const { pathname, search, hash } = window.location;
  if (!canTrack(pathname)) return null;
  const opened = addressPin(search);
  const pin = currentPin();
  if (opened && pin) {
    try {
      window.localStorage.setItem(SOURCE_KEY, JSON.stringify(pin));
    } catch {
      // Private mode: the link is remembered as long as the address stays.
    }
  }
  if (opened?.click) {
    const rest = new URLSearchParams(search);
    rest.delete("c");
    rest.delete("via");
    window.history.replaceState(window.history.state, "", `${pathname}?${rest}${hash}`);
  }
  let referrer = "";
  try {
    const url = new URL(document.referrer);
    if (url.protocol === "http:" || url.protocol === "https:") referrer = url.origin;
  } catch {
    // Direct navigation or a browser that hides the referrer.
  }
  return {
    source: pin?.source ?? "",
    click: pin?.click,
    tagged: opened?.source ?? "",
    path: opened ? `${pathname}?${new URLSearchParams({ s: opened.source })}` : pathname,
    referrer,
  };
}

/** Matee's own phones and computers, marked in the admin. Their taps are listed
 * there but not counted. */
function isOwnDevice(): boolean {
  return /(?:^|;\s*)kaata_own=1(?:;|$)/.test(document.cookie);
}

// Once per browser session and link, so moving between pages is one visit. A
// second click on the same link is told apart by its own number.
export function fireVisitOnce(): void {
  const context = visitContext();
  if (!context) return;
  const link = context.click ?? context.tagged;
  const visitKey = link ? `${VISIT_FIRED_KEY}:${link}` : VISIT_FIRED_KEY;
  try {
    if (window.sessionStorage.getItem(visitKey) === "1") return;
    window.sessionStorage.setItem(VISIT_FIRED_KEY, "1");
    window.sessionStorage.setItem(visitKey, "1");
  } catch {
    // No storage. Counting a visit twice is better than losing every one, and the
    // server knows a repeat within the hour.
  }
  postBeacon(context);
}

// Fired from the store buttons without holding up the tap. Every tap is sent and
// the server decides what counts.
export function fireStoreClick(store: Store): void {
  const context = visitContext();
  if (context) postBeacon(context, { kind: "store_click", detail: store });
}

// Fire-and-forget POST to /v1/visit. sendBeacon is more reliable than
// fetch — survives page-unload, doesn't race with React unmounts. Fetch
// (keepalive) is the fallback on the handful of browsers without it.
//
// The body is JSON but goes out as plain text. A JSON type makes the browser
// ask the API first, and sendBeacon always asks with credentials, which the
// API's open CORS answer may not allow. The browser then dropped every visit
// without a word, and sendBeacon still said it had been sent.
function postBeacon(
  { source, path, referrer, click }: NonNullable<ReturnType<typeof visitContext>>,
  step: { kind?: string; detail?: string } = {},
): void {
  const body = JSON.stringify({
    ...step,
    source,
    path,
    referrer,
    click,
    own: isOwnDevice() || undefined,
  });
  try {
    const blob = new Blob([body], { type: "text/plain;charset=UTF-8" });
    if (navigator.sendBeacon && navigator.sendBeacon(`${BACKEND_URL}/v1/visit`, blob)) {
      return;
    }
  } catch {
    // fall through to fetch
  }
  fetch(`${BACKEND_URL}/v1/visit`, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body,
    keepalive: true,
  }).catch(() => {
    // Best-effort; analytics must not break the page.
  });
}

/** The link that led to a new account in this browser. The pages of the app are
 * private and send no visits, so it reads what a public page remembered. */
export function rememberedSource(): string {
  return typeof window === "undefined" ? "" : (savedPin()?.source ?? "");
}
