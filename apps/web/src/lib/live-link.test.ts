import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { clearWebSession, getWebSession } from "./web-auth";
import { fakeBrowser } from "./web-outbox.fixture";
import { inWebStore, closeWebStore } from "./web-store";
import { outboxItems, startOutbox, type OutboxItem } from "./web-outbox";
import {
  createLiveLink,
  readLiveLink,
  setLiveLinkNotes,
  renewLiveLink,
  turnOffLiveLink,
  type LiveLinkResult,
} from "./live-link";

test("live link uses the current account, counts this customer's outbox, and allows off while behind", async (t) => {
  const vault = crypto.randomUUID(),
    rel = crypto.randomUUID(),
    requestId = crypto.randomUUID();
  const claims = {
    account_id: crypto.randomUUID(),
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  const token = `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.test`;
  const session = {
    ...claims,
    default_vault_id: null,
    user: { has_password: false },
    session_jwt: token,
  };
  const storage = new Map([["kaata_web_session_v2", JSON.stringify(session)]]);
  const fakeStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      localStorage: fakeStorage,
      sessionStorage: fakeStorage,
    }),
  });
  const queue = outboxItems() as OutboxItem[];
  const before = queue.length;
  t.after(() => {
    queue.splice(before);
    clearWebSession();
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const address = "https://kaata.af/v3/live/" + "a".repeat(32);
  let url: string | null = address;
  let status = 200;
  let notes = false;
  let generation = 2;
  let delay: (() => Promise<void>) | null = null;
  let swap = false;
  let conflict = false;
  const calls: { action: string; request_id: string; expected_generation?: number }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(new URL(String(input)).pathname, `/v1/vaults/${vault}/live-links/${rel}`);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + token);
    assert.equal(init?.cache, "no-store");
    calls.push(init?.body ? JSON.parse(String(init.body)) : { action: "read" });
    if (status === 0) throw new Error("offline");
    if (conflict && init?.body)
      return Response.json({ error_code: "link_changed" }, { status: 409 });
    if (swap) clearWebSession();
    const response = Response.json(
      { url, generation, active: url !== null, show_notes: notes },
      { status },
    );
    if (delay) await delay();
    return response;
  }) as typeof fetch;
  const fails = (result: LiveLinkResult, reason: string, waiting = 0) => {
    assert.ok(!result.ok);
    assert.equal(result.reason, reason);
    assert.equal(result.waiting, waiting);
  };
  const read = () => readLiveLink(vault, rel);
  assert.deepEqual(await read(), {
    ok: true,
    url,
    active: true,
    generation: 2,
    waiting: 0,
    showNotes: false,
    requestId: null,
    attempt: null,
  });
  const create = await createLiveLink(vault, rel, 2);
  assert.ok(create.ok);
  const renew = await renewLiveLink(vault, rel, 2);
  assert.ok(renew.ok);
  assert.deepEqual(calls.slice(1), [
    { action: "create", request_id: create.requestId, expected_generation: 2 },
    { action: "renew", request_id: renew.requestId, expected_generation: 2 },
  ]);
  const person = { relationship_id: rel, user_id: "customer" };
  const row = (state: OutboxItem["state"], result: string) =>
    ({
      vault,
      state,
      result,
      provides: [],
      op: { action: "entry-create", person },
    }) as unknown as OutboxItem;
  queue.push(
    row("waiting", "one"),
    row("uncertain", "two"),
    row("refused", "old"),
    row("sent", "done"),
    { ...row("waiting", "other"), vault: "elsewhere" },
    {
      ...row("waiting", "delete"),
      op: {
        action: "entries-delete",
        entries: ["one", "three"].map((id) => ({
          id,
          relationship_id: rel,
          current_event_id: "e",
        })),
      },
    },
  );
  notes = true;
  const waiting = await read();
  fails(waiting, "not_synced", 3);
  assert.ok(!waiting.ok && waiting.cached?.active);
  fails(await createLiveLink(vault, rel, 2), "not_synced", 3);
  assert.equal(calls.length, 4);
  const target = crypto.randomUUID();
  queue.push({
    ...row("waiting", "moved"),
    op: {
      action: "entry-move",
      moveId: "move",
      entry: { id: "four", relationship_id: rel },
      person: { relationship_id: target },
    },
  } as unknown as OutboxItem);
  fails(await createLiveLink(vault, rel, 2), "not_synced", 4);
  fails(await createLiveLink(vault, target, 0), "not_synced", 1);
  assert.equal(calls.length, 4);
  queue[queue.length - 1] = { ...queue[queue.length - 1], state: "uncertain" };
  fails(await createLiveLink(vault, rel, 2), "not_synced", 4);
  fails(await createLiveLink(vault, target, 0), "not_synced", 1);
  fails(await setLiveLinkNotes(vault, rel, true, 2), "not_synced", 4);
  assert.equal(calls.length, 4);
  notes = false;
  const hidden = await setLiveLinkNotes(vault, rel, false);
  assert.ok(
    hidden.ok && hidden.active && !hidden.showNotes && hidden.waiting === 4 && hidden.url === null,
  );
  assert.deepEqual(calls.at(-1), { action: "notes_off", request_id: hidden.requestId });
  url = null;
  generation = 3;
  assert.deepEqual(await turnOffLiveLink(vault, rel, requestId), {
    ok: true,
    active: false,
    url: null,
    generation,
    requestId,
    attempt: null,
    showNotes: false,
    waiting: 0,
  });
  assert.equal(calls.at(-1)?.action, "off");
  queue.splice(before);
  url = "https://untrusted.invalid/v3/live/" + "a".repeat(32);
  fails(await read(), "unavailable");
  url = address;
  status = 0;
  fails(await read(), "needs_internet");
  const lost = await createLiveLink(vault, rel, 3);
  assert.ok(!lost.ok && lost.attempt && lost.requestId === calls.at(-1)?.request_id);
  const sent = calls.at(-1);
  status = 200;
  generation = 4;
  assert.ok((await read()).ok);
  assert.ok((await createLiveLink(vault, rel, lost.attempt)).ok);
  assert.deepEqual(calls.at(-1), sent);
  assert.equal(sent?.expected_generation, 3);
  notes = true;
  generation = 5;
  const on = await setLiveLinkNotes(vault, rel, true, 4);
  assert.ok(on.ok && on.showNotes && on.requestId && on.url === url);
  assert.deepEqual(calls.at(-1), {
    action: "notes_on",
    request_id: on.requestId,
    expected_generation: 4,
  });

  status = 0;
  const consent = await setLiveLinkNotes(vault, rel, true, 4);
  assert.ok(!consent.ok && consent.reason === "needs_internet" && consent.attempt);
  status = 200;
  conflict = true;
  notes = false;
  generation = 6;
  const stale = await setLiveLinkNotes(vault, rel, true, consent.attempt);
  fails(stale, "link_changed");
  assert.ok(!stale.ok && !("url" in stale));
  assert.deepEqual(stale.cached, { generation, active: true, showNotes: false });
  assert.deepEqual(calls.slice(-2), [
    { action: "notes_on", request_id: consent.requestId, expected_generation: 4 },
    { action: "read" },
  ]);
  conflict = false;

  let begin!: () => void, resume!: () => void;
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const release = new Promise<void>((resolve) => {
    resume = resolve;
  });
  delay = () => {
    delay = null;
    begin();
    return release;
  };
  const late = read();
  await started;
  generation = 7;
  url = null;
  notes = false;
  assert.ok((await turnOffLiveLink(vault, rel)).ok);
  status = 404;
  fails(await createLiveLink(vault, rel, lost.attempt), "unavailable");
  assert.equal(calls.at(-1)?.action, "read");
  resume();
  fails(await late, "unavailable");
  status = 403;
  fails(await read(), "not_allowed");
  status = 409;
  fails(await read(), "not_synced");
  status = 404;
  fails(await read(), "unavailable");
  status = 200;
  swap = true;
  fails(await read(), "sign_in_needed");
  fails(await read(), "sign_in_needed");
});

test("publication waits for the startup read of the persisted outbox", async () => {
  const browser = fakeBrowser();
  browser.install();
  browser.network.online = false;
  let stop = () => {};
  try {
    const claims = {
      account_id: crypto.randomUUID(),
      install_id: crypto.randomUUID(),
      exp: Math.floor(Date.now() / 1000) + 600,
    };
    browser.memory.set(
      "kaata_web_session_v2",
      JSON.stringify({
        ...claims,
        default_vault_id: null,
        user: { has_password: false },
        session_jwt: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.test`,
      }),
    );
    const session = getWebSession()!;
    const vault = crypto.randomUUID(),
      rel = crypto.randomUUID();
    await inWebStore(session, "outbox", "readwrite", (store) => {
      store("outbox").add({
        id: "stored",
        vault,
        state: "waiting",
        result: "new",
        provides: [],
        op: { action: "entry-create", person: { relationship_id: rel } },
      });
    });
    stop = startOutbox(session);
    assert.equal(outboxItems().length, 0);
    const result = await createLiveLink(vault, rel, 0);
    assert.ok(!result.ok && result.reason === "not_synced" && result.waiting === 1);
  } finally {
    stop();
    closeWebStore();
    browser.restore();
  }
});

test("the live path has a private proxy failure response outside the SPA", () => {
  const config = readFileSync(new URL("../../Caddyfile", import.meta.url), "utf8");
  const [normal, errors] = config.split(/\n\s*handle_errors \{/);
  assert.match(
    normal,
    /handle \/v3\/live\/\*[\s\S]+X-Kaata-Visitor-IP \{header.CF-Connecting-IP\}[\s\S]+handle_response @failed \{\s*import live_unavailable/,
  );
  assert.match(errors, /handle \/v3\/live\/\* \{\s*import live_unavailable/);
  const failure = normal.split("(live_unavailable) {")[1].split("\n}")[0];
  for (const required of ["no-store", "no-referrer", "noindex", "text/html", "503"])
    assert.ok(failure.includes(required));
  // Caddy reads braces and backticks itself, and the page has no script.
  const body = failure.split("`")[1];
  assert.equal(failure.split("`").length, 3);
  assert.doesNotMatch(body, /[{}]|<script|https?:/);
});
