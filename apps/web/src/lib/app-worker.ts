import { isAppAddress } from "./appearance";
import { WEB_ROUTES } from "./web-routes";

// The page's side of src/app-sw.js, which keeps the workspace in this browser so
// that it opens without internet. docs/offline.md has the rules.
//
// Whoever opens Kaata gets the newest version that has been downloaded. A tab
// that stays open for long offers it, and never reloads by itself.

const SCRIPT = "/app-sw.js";
const SCOPE = "/app";
const PREFIX = "kaata-app-";
const LOOK_EVERY_MS = 60 * 60_000;
/** Most people open Kaata again before this, and then get the new version anyway. */
const OFFER_AFTER_MS = 60 * 60_000;

const container = () =>
  typeof navigator === "undefined" ? undefined : (navigator.serviceWorker ?? undefined);
const pageVersion = () =>
  document.querySelector<HTMLMetaElement>('meta[name="kaata-version"]')?.content;

let offered = false;
const listeners = new Set<() => void>();
export const newVersionOffered = () => offered;
export function watchNewVersion(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  return Promise.race([
    work.catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, ms)),
  ]);
}

/** Lets a downloaded version answer from now on. */
function takeOver(worker: ServiceWorkerContainer, next: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    worker.addEventListener("controllerchange", () => resolve(true), { once: true });
    setTimeout(() => resolve(false), 3_000);
    next.postMessage("open");
  });
}

/**
 * Runs before anything is on the screen. False when the page opens again with a
 * version that was downloaded during the last visit.
 */
export async function openNewestVersion(): Promise<boolean> {
  const worker = container();
  // An address with a hash carries something that is read only once.
  if (!worker?.controller || !isAppAddress(location.pathname) || location.hash) return true;
  // The page of the phone app came from the server, and has read its hash already.
  if (location.pathname.startsWith(WEB_ROUTES.appCheckout)) return true;
  const registration = await within(1_000, worker.getRegistration(SCOPE));
  if (!registration?.waiting || !(await takeOver(worker, registration.waiting))) return true;
  location.reload();
  return false;
}

/** For the "Reload" buttons. A plain reload would show the saved page again. */
export async function reloadNewest(): Promise<void> {
  const worker = container();
  const registration = worker && (await within(1_000, worker.getRegistration(SCOPE)));
  if (worker && registration) {
    let full = false;
    worker.addEventListener("message", ({ data }) => (full ||= data === "full"));
    if (!registration.waiting) await within(15_000, registration.update());
    const coming = registration.installing;
    if (coming)
      await within(
        45_000,
        new Promise<void>((resolve) =>
          coming.addEventListener("statechange", () => {
            // Why it failed comes as a message of its own.
            if (coming.state === "redundant") setTimeout(resolve, 200);
            else if (coming.state !== "installing") resolve();
          }),
        ),
      );
    if (registration.waiting) await takeOver(worker, registration.waiting);
    // Two versions do not fit here. The server has just answered, so the page
    // comes from there, and the space of the old version is free for the new one.
    else if (full) await removeAppWorker();
  }
  location.reload();
}

/** Keeps this page and its files in the browser, and looks for newer ones. */
export function startAppWorker(): () => void {
  const worker = container();
  const version = pageVersion();
  // The development server has no worker, and its page has no version.
  if (!worker || !version) return () => {};
  let stopped = false;
  let looked = Date.now();
  let offer: ReturnType<typeof setTimeout> | undefined;
  let controlled = !!worker.controller;
  let registration: ServiceWorkerRegistration | undefined;

  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  manifest.href = "/app.webmanifest";
  document.head.append(manifest);

  // As long as this tab is open, no newer version deletes its files.
  const closing = new AbortController();
  void navigator.locks
    ?.request(PREFIX + version, { mode: "shared", signal: closing.signal }, () =>
      stopped
        ? undefined
        : new Promise<void>((resolve) =>
            closing.signal.addEventListener("abort", () => resolve(), { once: true }),
          ),
    )
    .catch(() => {});

  function newer() {
    offer ??= setTimeout(() => {
      offered = true;
      for (const listener of listeners) listener();
    }, OFFER_AFTER_MS);
  }
  // Another tab opened the new version, and this one still shows the old.
  function changed() {
    if (controlled) newer();
    controlled = true;
  }
  const waits = () => {
    if (registration?.waiting && worker.controller) newer();
  };
  const found = () => registration?.installing?.addEventListener("statechange", waits);
  function look() {
    if (!registration || document.visibilityState === "hidden") return;
    if (Date.now() - looked < LOOK_EVERY_MS) return;
    looked = Date.now();
    void registration.update().catch(() => {});
  }
  worker.addEventListener("controllerchange", changed);
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  const timer = setInterval(look, LOOK_EVERY_MS);

  void worker.register(SCRIPT, { scope: SCOPE }).then(
    (value) => {
      if (stopped) return;
      registration = value;
      registration.addEventListener("updatefound", found);
      found();
      waits();
    },
    // Without it the page works as before, and only opening needs internet.
    () => {},
  );

  return () => {
    stopped = true;
    manifest.remove();
    closing.abort();
    clearTimeout(offer);
    clearInterval(timer);
    worker.removeEventListener("controllerchange", changed);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("online", look);
    registration?.removeEventListener("updatefound", found);
  };
}

/** The trial ended in this browser, so opening asks the server again. */
export async function removeAppWorker(): Promise<void> {
  try {
    const registration = await container()?.getRegistration(SCOPE);
    if (!registration) return;
    await registration.unregister();
    for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
  } catch {
    // The next visit tries again.
  }
}

let asked = false;
/** Work waits here, so the browser should not clear it when space runs low. */
export function askToKeepStorage() {
  if (asked || typeof navigator === "undefined") return;
  asked = true;
  void navigator.storage?.persist?.().catch(() => {});
}

/**
 * Safari, and every browser on an iPhone, deletes what a website kept after seven
 * days without a visit. An icon on the home screen is spared.
 */
export function forgetsAfterAWeek(): boolean {
  if (typeof navigator === "undefined") return false;
  const { userAgent } = navigator;
  const safari = /AppleWebKit/.test(userAgent) && !/Chrome|Chromium|Edg|Android/.test(userAgent);
  return safari && !window.matchMedia?.("(display-mode: standalone)").matches;
}
