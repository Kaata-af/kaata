import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI } from "./ui-fixture";

async function main() {
  const sql = new DatabaseSync(":memory:");
  const source = readFileSync(require.resolve("../db"), "utf8");
  const schema = source.match(
    /CREATE TABLE IF NOT EXISTS tally_media_outbox \([\s\S]*?tally_media_parent[^;]*;/,
  )?.[0];
  assert.ok(schema);
  sql.exec(schema);
  sql.exec(`CREATE TABLE entries(id TEXT,vault_id TEXT,deleted_at INTEGER);
    CREATE TABLE event_log(target_id TEXT,vault_id TEXT,event_type TEXT,rejected_at INTEGER);
    CREATE TABLE tab_failed_ops(id TEXT,vault_id TEXT,op TEXT);
    CREATE TABLE tab_entries(id TEXT,tab_id TEXT,voided_by_entry_id TEXT,local_action_pending INTEGER);
    CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT);`);
  const db = {
    runAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).run(...args),
    getFirstAsync: async (query: string, ...args: SQLInputValue[]) =>
      sql.prepare(query).get(...args),
    getAllAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).all(...args),
  };
  const count = () => sql.prepare("SELECT COUNT(*) AS n FROM tally_media_outbox").get()?.n;
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  let current = session;
  const guard = async (s: typeof session, run: () => Promise<unknown>) => {
    if (s !== current) throw new Error("session_changed");
    return run();
  };
  const bytes = new Uint8Array(1300000).fill(123);
  const vault = randomUUID();
  const entry = randomUUID();
  const review = Array.from({ length: 1000 }, () => randomUUID());
  const target = { entry_id: entry, scope: "private" };
  const photo = {
    id: randomUUID(),
    uri: "file:///image.jpg",
    kind: "image",
    content_type: "image/jpeg",
  };
  let writable = false,
    limited = false,
    confirmed = false,
    uploads = 0;
  const api = compileUI(
    "../tally-media",
    {
      "expo-file-system": {
        File: class {
          exists = true;
          size = bytes.length;
          bytes = async () => bytes;
        },
      },
      "expo-crypto": { randomUUID },
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./auth": {
        captureCurrentSession: async () => current,
        applyForCurrentSession: guard,
        applyForUnchangedLocalSession: guard,
      },
      "./db-tx": {
        getDb: async () => db,
        getInstallIdSync: () => "install",
        isLimitedVault: () => limited,
      },
      "./util/mutex": require("../util/mutex"),
    },
    {
      fetch: async (url: string, init: any) => {
        assert.equal(init.headers.Authorization, "Bearer token");
        const root = "https://fixture.invalid/v1/vaults/" + vault + "/tally-attachments/";
        assert.ok(url.startsWith(root));
        if (init.method === "POST") {
          if (JSON.parse(init.body).bill_review) {
            assert.deepEqual(JSON.parse(init.body), {
              private_ids: review,
              shared_ids: [],
              bill_review: true,
            });
            return Response.json({
              attachments: [{ ...photo, ...target, entry_id: review[0], byte_size: bytes.length }],
              writable_private_ids: [],
              writable_shared_ids: [],
            });
          }
          assert.deepEqual(JSON.parse(init.body), { private_ids: [entry], shared_ids: [] });
          return Response.json({
            attachments: confirmed
              ? [{ ...photo, ...target, byte_size: bytes.length, can_delete: true }]
              : [],
            writable_private_ids: writable ? [entry] : [],
            writable_shared_ids: [],
          });
        }
        assert.equal(init.method, "PUT");
        assert.equal(url, root + "private/" + entry + "/" + photo.id);
        assert.equal(init.headers["Content-Type"], "image/jpeg");
        assert.deepEqual(
          new Uint8Array(init.body),
          bytes,
          "Android-sized reads reconstruct the exact payload",
        );
        assert.ok(writable);
        uploads++;
        confirmed = true;
        throw new Error("server committed but reply was lost");
      },
    },
  );
  try {
    const prepare = await api.prepareTallyMedia([photo], session, vault, "private");
    await assert.rejects(prepare(db, vault, entry, { tab_id: randomUUID() }));
    await assert.rejects(prepare(db, randomUUID(), entry, null));
    assert.equal(count(), 0);
    sql.exec("BEGIN");
    await prepare(db, vault, entry, null);
    sql.exec("ROLLBACK");
    assert.equal(count(), 0, "a failed tally cannot leave upload bytes");
    await prepare(db, vault, entry, null);
    assert.equal((await api.queuedTallyMedia(session, vault, [target])).length, 1);
    current = { ...session, accountId: randomUUID() };
    await api.flushTallyMedia();
    assert.deepEqual(await api.queuedTallyMedia(current, vault, [target]), []);
    current = session;
    await api.flushTallyMedia();
    assert.equal(uploads, 0, "wait for parent admission");
    limited = true;
    assert.deepEqual(await api.queuedTallyMedia(session, vault, [target]), []);
    limited = false;
    writable = true;
    await api.retryTallyMedia(session, vault, target);
    assert.equal(count(), 1);
    assert.equal(uploads, 1);
    await api.retryTallyMedia(session, vault, target);
    assert.equal(uploads, 1, "a lost reply cannot duplicate the upload");
    assert.equal(count(), 0);
    const shared = { ...target, scope: "shared" };
    const link = { tab_id: randomUUID() };
    const queue = await api.prepareTallyMedia([photo], session, vault, api.sharedAudience(link));
    await assert.rejects(queue(db, vault, entry, null));
    await queue(db, vault, entry, link);
    assert.equal((await api.queuedTallyMedia(session, vault, [shared])).length, 1);
    assert.equal((await api.queuedTallyMedia(session, vault, [target])).length, 0);
    sql.prepare("INSERT INTO tab_failed_ops VALUES(?,?,'append')").run(entry, vault);
    await api.flushTallyMedia();
    assert.equal(count(), 0, "refused shared tallies cannot leak media");
    await prepare(db, vault, entry, null);
    const [local] = await api.queuedTallyMedia(session, vault, [target]);
    await api.removeTallyMedia(session, vault, local);
    assert.equal(count(), 0, "cancel a never-sent file without a server call");
    await assert.rejects(api.queryTallyMedia(session, vault, Array(101).fill(target)));
    const batch = review.map((entry_id) => ({ scope: "private" as const, entry_id }));
    const catalog = await api.queryTallyMedia(session, vault, batch, "bill");
    assert.equal(catalog.attachments[0].entry_id, review[0]);
    await assert.rejects(api.queryTallyMedia(session, vault, [...batch, batch[0]], "bill"));
    console.log(
      "PASS attachment scope, upload bytes, deferred and duplicate saves, shared refusal and cancellation",
    );
  } finally {
    sql.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
