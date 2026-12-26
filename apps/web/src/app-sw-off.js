// Takes the place of app-sw.js when the saved page has to go: it deletes what
// was kept and removes itself. Set KEEP_APP to false in src/prerender.tsx.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("kaata-app-")) await caches.delete(name);
      await self.registration.unregister();
    })(),
  ),
);
