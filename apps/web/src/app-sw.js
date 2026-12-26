// Opens the workspace without internet. The build writes this file to /app-sw.js
// and fills in the version and its files (src/app-files.ts). docs/offline.md says
// why it works the way it does.
//
// The page and its files are one version and are kept in one cache. The page
// (src/lib/app-worker.ts) holds a lock with the name of its cache while it is
// open, so that a newer version does not take its files away.

const VERSION = "__VERSION__";
const FILES = __FILES__;
const PAGE = "/app";
/** The phone app opens it with a code for a moment. It needs internet anyway. */
const FROM_PHONE = "/app/checkout-from-app";
const PREFIX = "kaata-app-";
const CACHE = PREFIX + VERSION;

// A server that is being updated can answer with a page instead of the file.
function isRight(path, response) {
  if (response.status !== 200 || response.redirected) return false;
  const type = response.headers.get("Content-Type") ?? "";
  if (path === PAGE) return type.startsWith("text/html");
  if (path.endsWith(".js")) return type.includes("javascript");
  if (path.endsWith(".css")) return type.startsWith("text/css");
  return !type.startsWith("text/html");
}

async function download(path) {
  // The browser has most files already. "reload" is for a wrong one that it kept.
  for (const cache of ["default", "reload"]) {
    const response = await fetch(path, { cache });
    if (isRight(path, response)) return response;
  }
  throw new Error(`${path} is not there`);
}

async function install() {
  const cache = await caches.open(CACHE);
  const left = [...FILES];
  async function next() {
    for (let path = left.pop(); path; path = left.pop()) {
      if (await cache.match(path, { ignoreVary: true })) continue;
      // The names under /assets/ change with the contents.
      const same = path.startsWith("/assets/")
        ? await caches.match(path, { ignoreVary: true })
        : undefined;
      await cache.put(path, same ?? (await download(path)));
    }
  }
  await Promise.all([next(), next(), next(), next()]);
  const page = await fetch(PAGE, { cache: "no-store" });
  // During a deploy the page can already belong to the version after this one.
  if (!isRight(PAGE, page) || !(await page.clone().text()).includes(VERSION))
    throw new Error("The page is another version");
  await cache.put(PAGE, page);
  const kept = await (await caches.open(CACHE)).keys();
  if (kept.length <= FILES.length)
    throw new DOMException("The browser did not keep every file", "QuotaExceededError");
}

/** Two versions do not fit. Without this word the page would open the old one forever. */
async function noRoom(error) {
  if (error?.name === "QuotaExceededError")
    for (const client of await self.clients.matchAll({ includeUncontrolled: true }))
      client.postMessage("full");
  throw error;
}

/** Drops the versions that no tab shows any more. */
async function tidy() {
  if (self.registration.installing || self.registration.waiting) return;
  const { held = [] } = await navigator.locks.query();
  const open = new Set(held.map((lock) => lock.name));
  for (const name of await caches.keys())
    if (name.startsWith(PREFIX) && name !== CACHE && !open.has(name)) await caches.delete(name);
}

async function saved(path, options, request) {
  const response = await caches.match(path, { ignoreVary: true, ...options }).catch(() => {});
  return response ?? fetch(request);
}

self.addEventListener("install", (event) => event.waitUntil(install().catch(noRoom)));

self.addEventListener("activate", (event) =>
  event.waitUntil(
    tidy()
      .catch(() => {})
      .then(() => self.clients.claim()),
  ),
);

// The page asks for it: when it opens, or when somebody presses "Reload".
self.addEventListener("message", (event) => {
  if (event.data === "open") event.waitUntil(self.skipWaiting());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname, search } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // The scope is only the beginning of an address: /apple would match it too.
    if (pathname !== PAGE && !pathname.startsWith(PAGE + "/")) return;
    if (pathname.startsWith(FROM_PHONE)) return;
    event.respondWith(saved(PAGE, { cacheName: CACHE }, request));
    event.waitUntil(tidy().catch(() => {}));
  } else if (pathname.startsWith("/assets/") || FILES.includes(pathname + search))
    event.respondWith(saved(request, {}, request));
});
