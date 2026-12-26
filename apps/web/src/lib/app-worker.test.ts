import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { appFiles, type BuiltChunks } from "../app-files";

// ---- Which files belong to the workspace

const built: BuiltChunks = {
  "index.html": {
    file: "assets/index-1.js",
    css: ["assets/index-1.css"],
    assets: [
      "assets/home-1.webp",
      "assets/play-1.svg",
      "assets/inter-latin-400-normal-1.woff2",
      "assets/inter-latin-400-normal-1.woff",
      "assets/inter-latin-ext-400-normal-1.woff2",
      "assets/vazirmatn-arabic-700-normal-1.woff2",
    ],
    imports: ["_shared.js"],
    dynamicImports: ["_admin.js", "_app.js"],
  },
  "_shared.js": { file: "assets/shared-1.js", dynamicImports: ["_admin.js"] },
  "_admin.js": { file: "assets/Admin-1.js", name: "Admin" },
  "_app.js": {
    file: "assets/WorkspaceRoutes-1.js",
    name: "WorkspaceRoutes",
    imports: ["index.html", "_part.js"],
    dynamicImports: ["_auth.js"],
  },
  "_part.js": { file: "assets/part-1.js", assets: ["assets/help-1.jpg"] },
  "_auth.js": { file: "assets/Auth-1.js", css: ["assets/Auth-1.css"], imports: ["index.html"] },
};

test("the saved files are the workspace with sign-in, without the admin and public pages", () => {
  assert.deepEqual(appFiles(built), [
    "/assets/Auth-1.css",
    "/assets/Auth-1.js",
    "/assets/WorkspaceRoutes-1.js",
    "/assets/help-1.jpg",
    "/assets/index-1.css",
    "/assets/index-1.js",
    "/assets/inter-latin-400-normal-1.woff2",
    "/assets/part-1.js",
    "/assets/play-1.svg",
    "/assets/shared-1.js",
    "/assets/vazirmatn-arabic-700-normal-1.woff2",
    "/logo.png?v=original",
  ]);
  const { "_app.js": _, ...without } = built;
  assert.throws(() => appFiles(without), /WorkspaceRoutes/);
});

// ---- The worker

const SITE = "https://kaata.test";
type Answer = { body: string; type: string; status?: number };
type Kept = Map<string, Map<string, Response>>;

function start(version: string, website: Record<string, Answer>, kept: Kept = new Map()) {
  const handlers = new Map<string, (event: object) => void>();
  const asked: string[] = [];
  const held: { name: string }[] = [];
  /** What the open pages heard. */
  const told: string[] = [];
  const registration: { installing: unknown; waiting: unknown } = {
    installing: null,
    waiting: null,
  };
  const address = (request: string | Request) =>
    new URL(typeof request === "string" ? request : request.url, SITE).href;
  const open = (name: string) => {
    const cache = kept.get(name) ?? new Map<string, Response>();
    kept.set(name, cache);
    return {
      match: async (request: string | Request) => cache.get(address(request))?.clone(),
      put: async (request: string, response: Response) => {
        if (website.full) throw new DOMException("No room", "QuotaExceededError");
        cache.set(address(request), response);
      },
      keys: async () => [...cache.keys()],
    };
  };
  const source = readFileSync(new URL("../app-sw.js", import.meta.url), "utf8")
    .replace('"__VERSION__"', JSON.stringify(version))
    .replace("__FILES__", JSON.stringify(["/assets/index-1.js", "/logo.png?v=original"]));
  const self = {
    registration,
    location: new URL("/app-sw.js", SITE),
    clients: {
      claim: async () => {},
      matchAll: async () => [{ postMessage: (word: string) => told.push(word) }],
    },
    skipWaiting: async () => {},
    addEventListener: (name: string, handler: (event: object) => void) =>
      handlers.set(name, handler),
  };
  runInNewContext(source, {
    self,
    URL,
    DOMException,
    navigator: { locks: { query: async () => ({ held }) } },
    fetch: async (request: string | Request) => {
      const { pathname, search } = new URL(address(request));
      asked.push(pathname + search);
      const answer = website[pathname + search];
      if (!answer) throw new TypeError("Failed to fetch");
      const response = new Response(answer.body, {
        status: answer.status ?? 200,
        headers: { "Content-Type": answer.type },
      });
      return response;
    },
    caches: {
      open: async (name: string) => open(name),
      keys: async () => [...kept.keys()],
      delete: async (name: string) => kept.delete(name),
      match: async (request: string | Request, { cacheName }: { cacheName?: string } = {}) => {
        for (const [name, cache] of kept)
          if (!cacheName || cacheName === name) {
            const found = cache.get(address(request));
            if (found) return found.clone();
          }
      },
    },
  });
  /** Waits for whatever the worker started. */
  async function happen(name: string, event: object = {}) {
    const work: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    handlers.get(name)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => work.push(promise),
      respondWith: (promise: Promise<Response>) => (answer = promise),
    });
    await Promise.all(work);
    return answer && (await answer).text();
  }
  const visit = (path: string, mode = "no-cors", method = "GET") =>
    happen("fetch", { request: { url: new URL(path, SITE).href, mode, method } });
  return { asked, held, told, registration, kept, happen, visit, website };
}

const website = (version: string): Record<string, Answer> => ({
  "/app": { body: `page ${version}`, type: "text/html; charset=utf-8" },
  "/assets/index-1.js": { body: "script", type: "text/javascript" },
  "/logo.png?v=original": { body: "logo", type: "image/png" },
});

test("the page and its files open without the website, and everything else passes by", async () => {
  const worker = start("one", website("one"));
  await worker.happen("install");
  await worker.happen("activate");
  for (const path of Object.keys(worker.website)) delete worker.website[path];
  assert.equal(await worker.visit("/app", "navigate"), "page one");
  assert.equal(await worker.visit("/app/hawala?x=1", "navigate"), "page one");
  assert.equal(await worker.visit("/assets/index-1.js"), "script");
  assert.equal(await worker.visit("/logo.png?v=original"), "logo");
  for (const [path, mode, method] of [
    ["/", "navigate", "GET"],
    ["/apple-touch-icon.png", "navigate", "GET"],
    ["/v3/token", "navigate", "GET"],
    ["/app/checkout-from-app", "navigate", "GET"],
    ["/app", "navigate", "POST"],
    ["/v1/vaults", "cors", "GET"],
    ["https://accounts.google.com/assets/client", "no-cors", "GET"],
  ])
    assert.equal(await worker.visit(path, mode, method), undefined, path);
});

test("a version is kept only when the page and every file are right", async () => {
  const wrong: [string, Partial<Answer> | undefined][] = [
    // The website answered with its page instead of the script.
    ["/assets/index-1.js", { type: "text/html" }],
    ["/assets/index-1.js", undefined],
    ["/logo.png?v=original", { status: 404 }],
    // The deploy after this one is already there.
    ["/app", { body: "page two" }],
    ["/app", { type: "text/plain" }],
  ];
  for (const [path, change] of wrong) {
    const answers = website("one");
    if (change) answers[path] = { ...answers[path], ...change };
    else delete answers[path];
    const worker = start("one", answers);
    await assert.rejects(worker.happen("install"), path);
    assert.equal(worker.kept.get("kaata-app-one")!.has(`${SITE}/app`), false);
  }
});

test("a new version downloads only what changed, and an open tab keeps its files", async () => {
  const first = start("one", website("one"));
  await first.happen("install");
  const second = start("two", website("two"), first.kept);
  await second.happen("install");
  assert.deepEqual(second.asked.sort(), ["/app", "/logo.png?v=original"]);

  // The old worker still answers, and must not delete the one that waits.
  first.registration.waiting = {};
  assert.equal(await first.visit("/app", "navigate"), "page one");
  assert.deepEqual([...first.kept.keys()], ["kaata-app-one", "kaata-app-two"]);

  second.held.push({ name: "kaata-app-one" });
  await second.happen("activate");
  assert.deepEqual([...second.kept.keys()], ["kaata-app-one", "kaata-app-two"]);
  assert.equal(await second.visit("/app", "navigate"), "page two");
  second.held.length = 0;
  await second.visit("/app", "navigate");
  assert.deepEqual([...second.kept.keys()], ["kaata-app-two"]);
});

test("without the saved files the website answers", async () => {
  const worker = start("one", website("one"));
  assert.equal(await worker.visit("/app", "navigate"), "page one");
  assert.equal(await worker.visit("/assets/index-1.js"), "script");
});

test("the page hears when there is no room for a new version", async () => {
  const worker = start("one", { ...website("one"), full: { body: "", type: "" } });
  await assert.rejects(worker.happen("install"), { name: "QuotaExceededError" });
  assert.deepEqual(worker.told, ["full"]);
  const wrong = start("one", { ...website("one"), "/app": { body: "two", type: "text/html" } });
  await assert.rejects(wrong.happen("install"));
  assert.deepEqual(wrong.told, []);
});
