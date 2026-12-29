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
  sql.exec(`CREATE TABLE entries(id TEXT,vault_id TEXT,deleted_at INTEGER,current_event_id TEXT);
    CREATE TABLE event_log(target_id TEXT,vault_id TEXT,event_type TEXT,actor_account_id TEXT,rejected_at INTEGER,event_id TEXT,server_acked_at INTEGER,payload_json TEXT,origin TEXT DEFAULT 'local');
    CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE vaults(id TEXT PRIMARY KEY,legacy_currency TEXT);
    CREATE TABLE tab_failed_ops(id TEXT,vault_id TEXT,op TEXT);
    CREATE TABLE tab_entries(id TEXT,tab_id TEXT,voided_by_entry_id TEXT,local_action_pending INTEGER,kind TEXT,created_by TEXT,author_account_id TEXT,removal_state TEXT,replaces_entry_id TEXT,local_pending INTEGER DEFAULT 0);
    CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,role TEXT,closed_at INTEGER,recording_mode TEXT);`);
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
  sql.prepare("INSERT INTO vaults VALUES(?, 'AFN')").run(vault);
  const entry = randomUUID();
  const review = Array.from({ length: 1000 }, () => randomUUID());
  const target = { entry_id: entry, scope: "private" };
  const photo = {
    id: randomUUID(),
    uri: "file:///image.jpg",
    kind: "image",
    content_type: "image/jpeg",
  };
  const pdf = {
    id: randomUUID(),
    uri: "file:///receipt.pdf",
    kind: "pdf",
    content_type: "application/pdf",
  };
  const pdfBytes = new TextEncoder().encode(
    "%PDF-1.7\nxref\n0 1\n0000000000 65535 f\ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n",
  );
  const pdfItem = { ...pdf, ...target, byte_size: pdfBytes.length, can_delete: true };
  const bill = { ...target, scope: "bill" };
  const product = { ...target, scope: "product" };
  const productImage = (id: string) => ({
    ...product,
    id,
    kind: "image",
    content_type: "image/jpeg",
    byte_size: bytes.length,
    can_delete: true,
  });
  let voiceUploads = 0;
  let voiceId = "";
  let expired = false;
  let productServer = false;
  let productWritable = false;
  let productQueries = 0;
  let productImageId: string | undefined;
  const productUploads: string[] = [];
  const productCache = new Map<string, Uint8Array | undefined>();
  let billsAllowed = true;
  let billWritable = false;
  let billUploads = 0;
  let billQueries = 0;
  let pdfServer = false;
  let pdfUploads = 0;
  let preview: Uint8Array | undefined;
  let storedPhoto: Uint8Array | undefined;
  let writable = false,
    limited = false,
    confirmed = false,
    uploads = 0;
  const files = new Map<string, Uint8Array>();
  class CacheFile {
    name: string;
    constructor(_: unknown, name: string) {
      this.name = name;
    }
    get size() {
      return files.get(this.name)?.length ?? 0;
    }
    get exists() {
      return files.has(this.name);
    }
    get modificationTime() {
      return [...files.keys()].indexOf(this.name);
    }
    bytes = async () => files.get(this.name);
    writeSync(data: Uint8Array) {
      files.set(this.name, data.slice());
    }
    delete() {
      files.delete(this.name);
    }
  }
  let gold = true,
    locked = false,
    role = "owner";
  const tx = {
    getDb: async () => db,
    getInstallIdSync: () => "install",
    isLimitedVault: () => limited,
    getActiveVaultIdSyncMaybe: () => vault,
    getSessionAccountIdSync: () => current.accountId,
  };
  const offline = () =>
    compileUI("../tally-offline", {
      "expo-file-system": {
        File: CacheFile,
        Paths: { cache: "cache" },
        Directory: class {
          exists = true;
          create() {}
          delete() {
            files.clear();
          }
          list() {
            return [...files.keys()].map((id) => new CacheFile(null, id));
          }
        },
      },
      "./db-tx": tx,
      "./tally-note-policy": { readCurrentTallyNoteRole: async () => role },
      "./vault-custom-role-policy": {
        readCachedCustomRole: async () => null,
        customRoleAllowsAction: () => true,
      },
      "./vault-roles": {
        canPerformAction: (_role: string, action: string) =>
          role === "owner" || (role === "clerk" && action === "entry.create"),
      },
      "./limited-access": { restrictedVisibility: () => false },
      "./tally-media-format": require("../tally-media-format"),
    });
  let cache = offline();
  const api = compileUI(
    "../tally-media",
    {
      "expo-file-system": {
        Paths: { cache: "file:///cache/" },
        File: class {
          uri: string;
          constructor(...paths: string[]) {
            this.uri = paths.join("");
          }
          exists = true;
          get size() {
            return this.uri === pdf.uri ? pdfBytes.length : bytes.length;
          }
          bytes = async () => (this.uri === pdf.uri ? pdfBytes : bytes);
          async write(data: Uint8Array) {
            preview = data;
          }
          delete() {}
        },
      },
      "expo-crypto": { randomUUID },
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./auth": {
        captureCurrentSession: async () => current,
        applyForCurrentSession: guard,
        applyForUnchangedLocalSession: guard,
      },
      "./db-tx": tx,
      get "./tally-offline"() {
        return cache;
      },
      "./pro": { hasGold: () => gold },
      "./app-lock-privacy": { getAppLockPrivacy: () => locked },
      "./projection": { applyEventMutex: new (require("../util/mutex").Mutex)() },
      "./util/mutex": require("../util/mutex"),
      "./transaction-store": { transactionAccess: async () => billsAllowed },
      "./tally-media-format": require("../tally-media-format"),
      "./product-photo-cache": {
        keepProductPhoto: (_account: string, _vault: string, item: { id: string }) => {
          productCache.clear();
          productCache.set(item.id, preview);
        },
        cachedProductPhoto: () => ({ item: { id: productCache.keys().next().value } }),
        evictProductPhoto: () => productCache.clear(),
      },
    },
    {
      fetch: async (url: string, init: any) => {
        assert.equal(init.headers.Authorization, "Bearer token");
        assert.equal(init.headers["X-Kaata-Legacy-Currency"], "AFN");
        const root = "https://fixture.invalid/v1/vaults/" + vault + "/tally-attachments/";
        assert.ok(url.startsWith(root));
        if (init.method === "POST") {
          if (JSON.parse(init.body).shared_ids?.includes(entry)) {
            return Response.json({
              attachments: [],
              writable_private_ids: [],
              writable_shared_ids: [],
            });
          }
          if (JSON.parse(init.body).product_ids) {
            productQueries++;
            assert.equal(url, root + "query?include_pdf=true");
            assert.deepEqual(JSON.parse(init.body), {
              private_ids: [],
              shared_ids: [],
              product_ids: [entry],
            });
            return Response.json({
              attachments: [
                ...(productImageId ? [productImage(productImageId)] : []),
                // Never mistake a receipt or a different scope's image for a product photo.
                { ...pdfItem, ...product },
                { ...productImage(photo.id), ...target },
              ],
              writable_private_ids: [entry],
              writable_shared_ids: [],
              writable_bill_ids: [entry],
              ...(productServer && { writable_product_ids: productWritable ? [entry] : [] }),
            });
          }
          if (JSON.parse(init.body).bill_ids) {
            billQueries++;
            assert.equal(url, root + "query?include_pdf=true");
            assert.deepEqual(JSON.parse(init.body), {
              private_ids: [],
              shared_ids: [],
              bill_ids: [entry],
            });
            return Response.json({
              attachments: billUploads ? [{ ...pdfItem, ...bill }] : [],
              writable_private_ids: [entry], // A granted tally never grants access to this bill.
              writable_shared_ids: [],
              writable_bill_ids: billWritable ? [entry] : [],
              supports_pdf: true,
            });
          }
          if (JSON.parse(init.body).bill_review) {
            assert.equal(url, root + "query");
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
          if (url === root + "query") {
            // Public bill selection fails closed even if a server leaks a PDF in the catalog.
            return Response.json({
              attachments: [pdfItem],
              writable_private_ids: [],
              writable_shared_ids: [],
            });
          }
          assert.equal(url, root + "query?include_pdf=true");
          return Response.json({
            attachments: [
              ...(confirmed
                ? [{ ...photo, ...target, byte_size: bytes.length, can_delete: true }]
                : []),
              ...(pdfUploads ? [pdfItem] : []),
            ],
            ...(pdfServer && { supports_pdf: true }),
            writable_private_ids: writable ? [entry] : [],
            writable_shared_ids: [],
          });
        }
        const productPath = root + "product/" + entry + "/";
        if (url.startsWith(productPath)) {
          const id = url.slice(productPath.length);
          if (init.method === "PUT") {
            productUploads.push(id);
            assert.ok(productWritable);
            assert.equal(init.headers["Content-Type"], "image/jpeg");
            assert.deepEqual(new Uint8Array(init.body), bytes);
            productImageId = id;
            if (productUploads.length === 1) throw new Error("lost product upload reply");
            return Response.json(productImage(id));
          }
          assert.equal(id, productImageId);
          if (!init.method) return new Response(bytes);
          assert.equal(init.method, "DELETE");
          productImageId = undefined;
          return new Response(null, { status: 204 });
        }
        if (url === root + "bill/" + entry + "/" + pdf.id) {
          if (!init.method) return new Response(pdfBytes);
          assert.equal(init.method, "PUT");
          assert.equal(init.headers["Content-Type"], "application/pdf");
          assert.deepEqual(new Uint8Array(init.body), pdfBytes);
          billUploads++;
          return Response.json({ ...pdfItem, ...bill });
        }
        if (url === root + "private/" + entry + "/" + pdf.id) {
          if (!init.method) return new Response(pdfBytes);
          assert.equal(init.method, "PUT");
          assert.equal(init.headers["Content-Type"], "application/pdf");
          assert.deepEqual(new Uint8Array(init.body), pdfBytes);
          pdfUploads++;
          return Response.json(pdfItem);
        }
        if (url === root + "private/" + entry + "/" + voiceId) {
          assert.equal(init.method, "PUT");
          assert.equal(init.headers["Content-Type"], "audio/mp4");
          if (expired) return Response.json({ error_code: "pro_required" }, { status: 403 });
          voiceUploads++;
          return Response.json({
            ...target,
            id: voiceId,
            byte_size: bytes.length,
            content_type: "audio/mp4",
          });
        }
        assert.equal(url, root + "private/" + entry + "/" + photo.id);
        if (!init.method)
          return storedPhoto
            ? new Response(storedPhoto.slice())
            : new Response(null, { status: 503 });
        assert.equal(init.method, "PUT");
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
    sql.prepare("INSERT INTO entries VALUES(?,?,NULL,NULL)").run(entry, vault);
    sql
      .prepare(
        "INSERT INTO event_log(target_id,vault_id,event_type,actor_account_id) VALUES(?,?,'entry_created',?)",
      )
      .run(entry, vault, session.accountId);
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
    assert.equal(count(), 1, "a catalog row cannot confirm a missing object");
    storedPhoto = bytes.slice();
    storedPhoto[storedPhoto.length - 1] ^= 1;
    await api.retryTallyMedia(session, vault, target);
    assert.equal(count(), 1, "keep the only copy if the remote bytes differ");
    storedPhoto = bytes;
    await api.retryTallyMedia(session, vault, target);
    assert.equal(uploads, 1, "a lost reply cannot duplicate the upload");
    assert.equal(count(), 0);
    const saved = { ...target, ...photo, byte_size: bytes.length, can_delete: true };
    const localRead = () => api.offlineTallyMedia(session, vault, target);
    cache = offline();
    assert.deepEqual(
      (await localRead()).items.map((i: any) => i.id),
      [photo.id],
    );
    storedPhoto = undefined;
    preview = undefined;
    await api.previewTallyMedia(session, vault, saved);
    assert.deepEqual(preview, bytes, "acknowledged picture reopens offline");
    cache.clearTallyCache();
    storedPhoto = bytes;
    await api.previewTallyMedia(session, vault, saved);
    storedPhoto = undefined;
    await api.previewTallyMedia(session, vault, saved);
    assert.equal(files.size, 1, "an opened picture survives network loss");
    current = { ...session, accountId: randomUUID() };
    assert.deepEqual((await api.offlineTallyMedia(current, vault, target)).items, []);
    await assert.rejects(localRead());
    current = session;
    const voice = { ...photo, id: randomUUID(), kind: "voice", content_type: "audio/mp4" };
    const add = () => api.addTallyMedia(session, vault, target, voice);
    gold = false;
    await assert.rejects(add());
    gold = true;
    locked = true;
    await assert.rejects(add());
    locked = false;
    role = "viewer";
    await assert.rejects(add());
    role = "owner";
    limited = true;
    assert.equal(await localRead(), null);
    limited = false;
    sql.exec("UPDATE entries SET deleted_at=1");
    await assert.rejects(add());
    assert.equal(await localRead(), null);
    sql.exec("UPDATE entries SET deleted_at=NULL");
    writable = false;
    await add();
    await api.flushTallyMedia();
    await assert.rejects(
      api.addTallyMedia(session, vault, target, { ...voice, id: randomUUID() }),
      { status: 409 },
    );
    const [waiting] = await api.queuedTallyMedia(session, vault, [target]);
    assert.equal(waiting.kind, "voice");
    await api.previewTallyMedia(session, vault, waiting);
    assert.deepEqual(preview, bytes);
    voiceId = voice.id;
    sql.exec("UPDATE tally_media_outbox SET next_at=0");
    writable = true;
    await api.flushTallyMedia();
    await api.flushTallyMedia();
    assert.equal(voiceUploads, 1, "one automatic upload when connectivity returns");
    assert.equal(count(), 0);
    cache = offline();
    const savedVoice = (await localRead()).items.find((item: any) => item.id === voice.id);
    assert.equal(savedVoice.kind, "voice");
    await api.previewTallyMedia(session, vault, savedVoice);
    await api.reconcileTallyCache(session, vault, target, [saved]);
    assert.equal(files.size, 1, "remove a deleted voice note on refresh");
    for (let i = 0; i < 55; i++)
      cache.keepTallyFile(session.accountId, vault, { ...saved, id: randomUUID() }, bytes);
    assert.ok(files.size * bytes.length <= 64 * 1024 * 1024);
    assert.ok(![...files.keys()].some((key) => key.includes(saved.id)), "evict oldest first");
    cache.clearTallyCache();
    assert.equal(files.size, 0);
    expired = true;
    voiceId = randomUUID();
    await api.addTallyMedia(session, vault, target, { ...voice, id: voiceId });
    await api.flushTallyMedia();
    const [refused] = await api.queuedTallyMedia(session, vault, [target]);
    assert.equal(refused.local, "blocked");
    assert.equal(
      refused.failure,
      "gold",
      "a refused upload explains the actual problem after reload",
    );
    expired = false;
    await api.retryTallyMedia(session, vault, target);
    assert.equal(count(), 0);
    const shared = { ...target, scope: "shared" };
    const tab = randomUUID();
    sql.prepare("INSERT INTO tab_links VALUES(?,?,'a',NULL,'review')").run(tab, vault);
    sql
      .prepare("INSERT INTO tab_entries VALUES(?,?,NULL,0,'entry','b',?,NULL,NULL,0)")
      .run(entry, tab, session.accountId);
    assert.equal((await api.offlineTallyMedia(session, vault, shared)).writable, false);
    sql.exec("UPDATE tab_entries SET created_by='a'");
    assert.equal((await api.offlineTallyMedia(session, vault, shared)).writable, true);
    const original = randomUUID(),
      middle = randomUUID();
    sql
      .prepare("UPDATE tab_entries SET author_account_id=?,replaces_entry_id=?")
      .run(randomUUID(), middle);
    const predecessor = sql.prepare(
      "INSERT INTO tab_entries VALUES(?,?,?,0,'entry','a',?,NULL,?,0)",
    );
    predecessor.run(middle, tab, entry, randomUUID(), original);
    predecessor.run(original, tab, middle, session.accountId, null);
    role = "clerk";
    const sharedRead = () => api.offlineTallyMedia(session, vault, shared);
    assert.equal(
      (await sharedRead()).writable,
      true,
      "original author can attach after two corrections",
    );
    sql
      .prepare("UPDATE tab_entries SET author_account_id=? WHERE id=?")
      .run(session.accountId, entry);
    sql.prepare("UPDATE tab_entries SET tab_id=? WHERE id=?").run(randomUUID(), original);
    assert.equal(
      (await sharedRead()).writable,
      false,
      "a predecessor in another tab cannot grant ownership",
    );
    sql
      .prepare("UPDATE tab_entries SET tab_id=?,replaces_entry_id=? WHERE id=?")
      .run(tab, middle, original);
    assert.equal((await sharedRead()).writable, false, "cycles cannot grant ownership");
    sql.prepare("UPDATE tab_entries SET replaces_entry_id=NULL WHERE id=?").run(original);
    role = "owner";
    sql.exec("UPDATE tab_links SET closed_at=1");
    assert.equal((await api.offlineTallyMedia(session, vault, shared)).writable, false);
    sql.exec("UPDATE tab_links SET closed_at=NULL");
    const link = { tab_id: randomUUID() };
    const queue = await api.prepareTallyMedia([photo], session, vault, api.sharedAudience(link));
    await assert.rejects(queue(db, vault, entry, null));
    await queue(db, vault, entry, link);
    assert.equal((await api.queuedTallyMedia(session, vault, [shared])).length, 1);
    assert.equal((await api.queuedTallyMedia(session, vault, [target])).length, 0);
    sql.exec("UPDATE tab_links SET closed_at=1; UPDATE tab_entries SET local_pending=1");
    assert.equal((await sharedRead()).unsent, true);
    await api.flushTallyMedia();
    assert.equal((await api.queuedTallyMedia(session, vault, [shared]))[0].local, "waiting");
    sql.exec("UPDATE tab_entries SET local_pending=0; UPDATE tally_media_outbox SET next_at=0");
    await api.flushTallyMedia();
    assert.equal(
      (await api.queuedTallyMedia(session, vault, [shared]))[0].failure,
      403,
      "closed shared tally",
    );
    sql.exec("UPDATE tab_links SET closed_at=NULL");
    sql.prepare("INSERT INTO tab_failed_ops VALUES(?,?,'append')").run(entry, vault);
    await api.flushTallyMedia();
    assert.equal(count(), 0, "refused shared tallies cannot leak media");
    assert.equal((await localRead()).unsent, true);
    sql.exec("UPDATE event_log SET server_acked_at=1");
    assert.equal((await localRead()).unsent, false);
    const another = await api.prepareTallyMedia(
      [{ ...photo, id: randomUUID() }],
      session,
      vault,
      "private",
    );
    await another(db, vault, entry, null);
    role = "viewer";
    writable = false;
    await api.flushTallyMedia();
    const [lowered] = await api.queuedTallyMedia(session, vault, [target]);
    assert.equal(lowered.failure, 403, "role changed after the tally synced");
    await api.removeTallyMedia(session, vault, lowered);
    role = "owner";
    writable = true;
    await prepare(db, vault, entry, null);
    const [local] = await api.queuedTallyMedia(session, vault, [target]);
    await api.removeTallyMedia(session, vault, local);
    assert.equal(count(), 0, "cancel a never-sent file without a server call");
    await assert.rejects(api.queryTallyMedia(session, vault, Array(101).fill(target)));
    const batch = review.map((entry_id) => ({ scope: "private" as const, entry_id }));
    const catalog = await api.queryTallyMedia(session, vault, batch, "bill");
    assert.equal(catalog.attachments[0].entry_id, review[0]);
    await assert.rejects(api.queryTallyMedia(session, vault, [...batch, batch[0]], "bill"));
    await assert.rejects(api.prepareTallyMedia([pdf, pdf], session, vault, "private"));
    await assert.rejects(
      api.prepareTallyMedia([{ ...pdf, uri: photo.uri }], session, vault, "private"),
    );
    await assert.rejects(
      api.prepareTallyMedia([{ ...pdf, content_type: "image/jpeg" }], session, vault, "private"),
    );
    const preparePdf = await api.prepareTallyMedia([pdf], session, vault, "private");
    await preparePdf(db, vault, entry, null);
    const [queuedPdf] = await api.queuedTallyMedia(session, vault, [target]);
    assert.equal(queuedPdf.kind, "pdf");
    assert.equal(queuedPdf.byte_size, pdfBytes.length);
    const localCopy = await api.previewTallyMedia(session, vault, queuedPdf);
    assert.equal(localCopy.kind, "pdf");
    assert.match(localCopy.uri, /\.pdf$/);
    assert.deepEqual(preview, pdfBytes);
    await api.retryTallyMedia(session, vault, target);
    assert.equal(pdfUploads, 0, "no PDF upload before the server advertises support");
    assert.equal(count(), 1);
    assert.equal((await api.queuedTallyMedia(session, vault, [target]))[0].local, "waiting");
    pdfServer = true;
    await api.retryTallyMedia(session, vault, target);
    assert.equal(pdfUploads, 1);
    assert.equal(count(), 0);
    const display = await api.queryTallyMedia(session, vault, [target]);
    assert.equal(display.attachments[1].kind, "pdf");
    preview = undefined;
    const remoteCopy = await api.previewTallyMedia(session, vault, display.attachments[1]);
    assert.deepEqual(preview, pdfBytes);
    assert.match(remoteCopy.uri, /\.pdf$/);
    assert.deepEqual((await api.queryTallyMedia(session, vault, [target], "bill")).attachments, []);
    const mutation = randomUUID();
    const queueBill = await api.prepareBillMedia([pdf], session, vault);
    await assert.rejects(queueBill(db, vault, entry, "bad"));
    await queueBill(db, vault, entry, mutation);
    assert.equal((await api.queuedTallyMedia(session, vault, [bill])).length, 1);
    assert.deepEqual(await api.queuedTallyMedia(session, vault, [target]), []);
    billsAllowed = false;
    assert.deepEqual(await api.queuedTallyMedia(session, vault, [bill]), []);
    billsAllowed = true;
    await api.flushTallyMedia();
    assert.equal(billQueries, 0, "unconfirmed sale attachments stay offline");
    await assert.rejects(api.queryTallyMedia(session, vault, [bill], "bill"));
    sql
      .prepare("UPDATE tally_media_outbox SET bill_mutation=NULL WHERE bill_mutation=?")
      .run(mutation);
    await api.flushTallyMedia();
    assert.equal(billUploads, 0, "ordinary tally permissions do not authorize bill uploads");
    billWritable = true;
    await api.retryTallyMedia(session, vault, bill);
    assert.equal(billUploads, 1);
    assert.equal(count(), 0);
    const fetched = await api.queryTallyMedia(session, vault, [bill]);
    assert.equal(fetched.attachments[0].scope, "bill");
    const opened = await api.previewTallyMedia(session, vault, fetched.attachments[0]);
    assert.equal(opened.kind, "pdf");

    const draft = { ...photo, id: randomUUID() };
    const replacement = { ...photo, id: randomUUID() };
    await assert.rejects(api.prepareProductPhoto(pdf, session, vault), { status: 415 });
    await assert.rejects(api.prepareProductPhoto(draft, { ...session, accountId: null }, vault));
    const queuePhoto = await api.prepareProductPhoto(draft, session, vault);
    const replacePhoto = await api.prepareProductPhoto(replacement, session, vault);
    await assert.rejects(queuePhoto(db, vault, entry, "invalid"));
    await assert.rejects(queuePhoto(db, randomUUID(), entry, mutation));
    await queuePhoto(db, vault, entry, mutation);
    sql.exec("BEGIN");
    await replacePhoto(db, vault, entry, randomUUID());
    assert.equal(count(), 1, "the new product image supersedes the queued draft");
    sql.exec("ROLLBACK");
    billsAllowed = false;
    const [pendingImage] = await api.queuedTallyMedia(session, vault, [product]);
    assert.equal(pendingImage.id, draft.id, "a failed product edit retains its original photo");
    assert.equal(pendingImage.local, "waiting");
    assert.deepEqual(await api.queuedTallyMedia(session, vault, [target]), []);
    assert.match((await api.previewTallyMedia(session, vault, pendingImage)).uri, /\.jpg$/);
    assert.deepEqual(preview, bytes);
    await assert.rejects(api.queryTallyMedia(session, vault, [product], "bill"), { status: 400 });
    await assert.rejects(api.queryTallyMedia(session, vault, Array(101).fill(product)), {
      status: 400,
    });
    await api.flushTallyMedia();
    assert.equal(productQueries, 0, "do not send product ids before inventory sync");
    sql.prepare("UPDATE tally_media_outbox SET bill_mutation=NULL WHERE id=?").run(draft.id);
    const productCatalog = () => api.queryTallyMedia(session, vault, [product]);
    await assert.rejects(productCatalog(), { status: 502 });
    productServer = true;
    await api.retryTallyMedia(session, vault, product);
    assert.equal(
      productUploads.length,
      0,
      "tally and bill grants cannot authorize product uploads",
    );
    productWritable = true;
    await api.retryTallyMedia(session, vault, product);
    assert.equal(productImageId, draft.id);
    assert.equal(count(), 1, "an uncertain upload keeps its local copy");
    await api.retryTallyMedia(session, vault, product);
    assert.deepEqual(productUploads, [draft.id], "verify remote bytes before retrying a PUT");
    assert.equal(count(), 0);
    assert.deepEqual(
      productCache.get(draft.id),
      bytes,
      "Confirmed uploads are ready for offline reads",
    );
    await replacePhoto(db, vault, entry, randomUUID());
    assert.deepEqual((await productCatalog()).attachments, [productImage(draft.id)]);
    sql.prepare("UPDATE tally_media_outbox SET bill_mutation=NULL WHERE id=?").run(replacement.id);
    await api.flushTallyMedia();
    assert.deepEqual(productUploads, [draft.id, replacement.id]);
    assert.equal(count(), 0);
    assert.deepEqual([...productCache.keys()], [replacement.id]);
    const { attachments } = await productCatalog();
    assert.deepEqual(attachments, [productImage(replacement.id)]);
    preview = undefined;
    await api.previewTallyMedia(session, vault, attachments[0]);
    assert.deepEqual(preview, bytes);
    await assert.rejects(
      api.removeTallyMedia(session, vault, { ...attachments[0], can_delete: false }),
    );
    await api.removeTallyMedia(session, vault, attachments[0]);
    assert.deepEqual((await productCatalog()).attachments, []);
    console.log(
      "PASS attachment scope, PDF privacy and previews, upload bytes, deferred and duplicate saves, shared refusal, cancellation and product photo lifecycle",
    );
  } finally {
    sql.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
