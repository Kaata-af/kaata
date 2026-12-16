import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { clearWebSession, getWebSession } from "./web-auth";
import {
  deleteTallyMedia,
  fetchTallyMedia,
  MAX_MEDIA_BYTES,
  mediaBatches,
  mediaIndex,
  readTallyMedia,
  uploadTallyMedia,
  voiceFormat,
  type MediaItem,
} from "./web-tally-media";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
const browser = Object.assign(new EventTarget(), {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
const vaultID = crypto.randomUUID();
const entryID = crypto.randomUUID();
const item: MediaItem = {
  id: crypto.randomUUID(),
  entry_id: entryID,
  scope: "shared",
  kind: "voice",
  content_type: "audio/mp4",
  byte_size: 4,
  can_delete: true,
};
const draft = {
  id: item.id,
  kind: item.kind,
  file: new Blob(["abcd"], { type: item.content_type }),
};
function login() {
  const claims = {
    account_id: crypto.randomUUID(),
    install_id: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  storage.set(
    "kaata_web_session_v2",
    JSON.stringify({
      ...claims,
      default_vault_id: vaultID,
      user: { has_password: false },
      session_jwt: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`,
    }),
  );
}
function context() {
  return {
    vaultID,
    scope: item.scope,
    session: getWebSession(),
    signal: new AbortController().signal,
  };
}
beforeEach(() => {
  clearWebSession();
  storage.clear();
  login();
});
after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("metadata batches only request the presented tallies and reject unrelated rows", async () => {
  const ids = Array.from({ length: 203 }, () => crypto.randomUUID());
  assert.deepEqual(
    mediaBatches([...ids, ids[0], "../"]).map((batch) => batch.length),
    [100, 100, 3],
  );
  const result = {
    attachments: [item, { ...item, scope: "private" as const }, { ...item, entry_id: ids[1] }],
    writable_private_ids: [entryID],
    writable_shared_ids: [],
  };
  const index = mediaIndex("shared", [entryID], result);
  assert.equal(index.size, 1);
  assert.deepEqual(index.get(entryID), { items: [item], writable: false });
  const ctx = context();
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith(`/v1/vaults/${vaultID}/tally-attachments/query`));
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), { shared_ids: [entryID], private_ids: [] });
    return Response.json(result);
  }) as typeof fetch;
  assert.deepEqual(await fetchTallyMedia(ctx, [entryID]), index);
});

test("complete bill review reads up to 1000 entries per batch and preserves the legacy small query", async () => {
  const ids = Array.from({ length: 5000 }, () => crypto.randomUUID());
  const batches: string[][] = [];
  globalThis.fetch = (async (url, init) => {
    assert.ok(String(url).endsWith(`/v1/vaults/${vaultID}/tally-attachments/query`));
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.shared_ids, []);
    assert.equal(body.bill_review, body.private_ids.length > 100 ? true : undefined);
    batches.push(body.private_ids);
    return Response.json({ attachments: [], writable_private_ids: [], writable_shared_ids: [] });
  }) as typeof fetch;
  const ctx = { ...context(), scope: "private" as const };
  const reviewed = await fetchTallyMedia(ctx, ids, true);
  assert.deepEqual([...reviewed.keys()], ids);
  assert.deepEqual(
    batches.splice(0).map((b) => b.length),
    [1000, 1000, 1000, 1000, 1000],
  );
  await fetchTallyMedia(ctx, ids.slice(0, 1100), true);
  assert.deepEqual(
    batches.splice(0).map((b) => b.length),
    [1000, 100],
  );
  await fetchTallyMedia(ctx, ids.slice(0, 101));
  assert.deepEqual(
    batches.map((b) => b.length),
    [100, 1],
  );
});

test("authenticated binary transfer, stable retry IDs and deletion rights", async () => {
  const ctx = context();
  const methods: string[] = [];
  globalThis.fetch = (async (url, init) => {
    assert.ok(
      String(url).endsWith(`/v1/vaults/${vaultID}/tally-attachments/shared/${entryID}/${item.id}`),
    );
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer " + ctx.session!.session_jwt);
    methods.push(init?.method ?? "GET");
    if (init?.method === "PUT") {
      assert.equal(init.body, draft.file);
      assert.equal(headers.get("Content-Type"), "audio/mp4");
      if (methods.length === 1) throw new Error("Lost upload response");
      return Response.json(item);
    }
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return new Response(draft.file);
  }) as typeof fetch;
  await assert.rejects(uploadTallyMedia(ctx, entryID, draft));
  assert.deepEqual(await uploadTallyMedia(ctx, entryID, draft), item);
  assert.equal(await (await readTallyMedia(ctx, item)).text(), "abcd");
  await assert.rejects(deleteTallyMedia(ctx, { ...item, can_delete: false }));
  await deleteTallyMedia(ctx, item);
  assert.deepEqual(methods, ["PUT", "PUT", "GET", "DELETE"]);
});

test("draft scope, type and size validation fail before transport and stale replies are dropped", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    login();
    return new Response(draft.file);
  }) as typeof fetch;
  const ctx = context();
  await assert.rejects(readTallyMedia({ ...ctx, scope: "private" }, item));
  await assert.rejects(uploadTallyMedia(ctx, entryID, { ...draft, kind: "image" }));
  await assert.rejects(
    uploadTallyMedia(ctx, entryID, {
      ...draft,
      file: new Blob([new Uint8Array(MAX_MEDIA_BYTES + 1)], { type: "audio/mp4" }),
    }),
  );
  assert.equal(calls, 0);
  await assert.rejects(readTallyMedia(ctx, item), { name: "AbortError" });
  await assert.rejects(deleteTallyMedia(ctx, item), { name: "AbortError" });
  assert.equal(calls, 1);
  assert.equal(
    voiceFormat((type) => type.includes("opus")),
    "audio/webm;codecs=opus",
  );
  assert.equal(
    voiceFormat(() => false),
    undefined,
  );
});
