import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI } from "./ui-fixture";

async function main() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
   CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
   CREATE TABLE vaults(id TEXT PRIMARY KEY,registered_with_server_at INTEGER,archived_at INTEGER,legacy_currency TEXT);
   CREATE TABLE vault_members_mirror(vault_id TEXT,account_id TEXT,role TEXT,accepted_at INTEGER,revoked_at INTEGER);
   CREATE TABLE vault_settings(vault_id TEXT,key TEXT,value TEXT);
   CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,archived_at INTEGER);
   CREATE TABLE event_log(vault_id TEXT,relationship_id TEXT,actor_account_id TEXT,target_id TEXT,
      event_type TEXT,server_acked_at INTEGER,rejected_at INTEGER,tombstone_reason TEXT);
   CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,relationship_id TEXT);
   CREATE TABLE tab_outbox(tab_id TEXT,vault_id TEXT,id TEXT,op TEXT,payload TEXT);
   CREATE TABLE book_transactions(vault_id TEXT,account_id TEXT,id TEXT,pending TEXT,problem TEXT);
   CREATE TABLE hawala_outbox(vault_id TEXT,account_id TEXT,id TEXT,input TEXT,status TEXT);
  `);
  const vault = randomUUID(),
    rel = randomUUID(),
    account = randomUUID();
  sql.prepare("INSERT INTO vaults VALUES(?,1,NULL,'IRR')").run(vault);
  sql.prepare("INSERT INTO app_meta VALUES(?,?)").run("rial_version:" + vault, "7");
  sql.prepare("INSERT INTO relationships VALUES(?,?,NULL)").run(rel, vault);
  sql.prepare("INSERT INTO vault_members_mirror VALUES(?,?,'owner',1,NULL)").run(vault, account);
  const db = {
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args),
    runAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).run(...args),
  };
  class SessionChangedError extends Error {}
  let signedIn: string | null = account;
  let limited = false,
    status = 200,
    offline = false,
    swapped = false;
  let conflict = false;
  const calls: { action: string; request_id: string; expected_generation?: number }[] = [];
  const url = "https://kaata.af/v3/live/" + "a".repeat(32);
  let answer: { generation: number; url: string | null } = { url, generation: 1 };
  let notes = false;
  let delay: (() => Promise<void>) | null = null;
  const api = compileUI(
    "../live-link",
    {
      "expo-crypto": { randomUUID },
      "./live-link-model": require("../live-link-model"),
      "./transaction-model": require("../transaction-model"),
      "./api": { getBackendUrl: async () => "https://api.kaata.af" },
      "./auth": {
        captureCurrentSession: async () => ({ accountId: signedIn, jwt: "test" }),
        applyForCurrentSession: async (
          session: { accountId: string },
          work: () => Promise<unknown>,
        ) => {
          if (session.accountId !== signedIn) throw new SessionChangedError();
          return work();
        },
        sessionMatchesInstall: () => true,
        SessionChangedError,
      },
      "./db-tx": {
        getSessionAccountIdSync: () => signedIn,
        getInstallIdSync: () => "device",
        getDb: async () => db,
        isLimitedVault: () => limited,
        getAppMetaSync: (key: string) =>
          sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value,
        setAppMetaInTx: async (_: unknown, key: string, value: string) =>
          sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
      },
      "./tally-note-policy": { readCurrentTallyNoteRole: async () => "viewer" },
      "./vault-custom-role-policy": { readCachedCustomRole: async () => null },
      "./limited-access": { restrictedVisibility: () => false },
      "./projection": { applyEventMutex: { runExclusive: (fn: () => unknown) => fn() } },
    },
    {
      fetch: async (path: string, init: RequestInit) => {
        assert.equal(path, `https://api.kaata.af/v1/vaults/${vault}/live-links/${rel}`);
        const headers = new Headers(init.headers);
        assert.equal(headers.get("Authorization"), "Bearer test");
        assert.equal(headers.get("X-Kaata-Legacy-Currency"), "IRR");
        assert.equal(headers.get("X-Kaata-Book-Version"), "7");
        calls.push(init.body ? JSON.parse(String(init.body)) : { action: "read" });
        if (swapped) signedIn = randomUUID();
        if (offline) throw new Error("offline");
        if (conflict && init.body)
          return Response.json({ error_code: "link_changed" }, { status: 409 });
        const response = Response.json(
          { ...answer, show_notes: notes, active: answer.url !== null },
          { status },
        );
        if (delay) await delay();
        return response;
      },
    },
  ) as typeof import("../live-link");
  const read = () => api.readLiveLink(vault, rel);
  const fails = (result: Awaited<ReturnType<typeof read>>, reason: string, waiting = 0) => {
    assert.ok(!result.ok);
    assert.equal(result.reason, reason);
    assert.equal(result.waiting, waiting);
    return result.cached;
  };
  const key = randomUUID();
  assert.equal(api.cachedLiveLink(vault, rel), null);
  const first = { requestId: key, expectedGeneration: 0 };
  assert.deepEqual(await api.createLiveLink(vault, rel, first), {
    ok: true,
    attempt: first,
    showNotes: false,
    requestId: key,
    url,
    active: true,
    generation: 1,
    waiting: 0,
  });
  assert.deepEqual(calls[0], { action: "create", request_id: key, expected_generation: 0 });
  assert.ok(!JSON.stringify(sql.prepare("SELECT * FROM app_meta").all()).includes("/v3/live/"));
  offline = true;
  assert.deepEqual(fails(await read(), "needs_internet"), {
    active: true,
    showNotes: false,
    generation: 1,
  });
  signedIn = null;
  assert.equal(api.cachedLiveLink(vault, rel), null);
  fails(await read(), "sign_in_needed");
  signedIn = account;
  limited = true;
  fails(await read(), "not_allowed");
  assert.equal(api.cachedLiveLink(vault, rel), null);
  limited = false;
  offline = false;
  sql.exec("UPDATE vaults SET registered_with_server_at=NULL");
  fails(await read(), "not_synced");
  sql.exec("UPDATE vaults SET registered_with_server_at=1");
  sql
    .prepare("INSERT INTO event_log VALUES(?,?,?,'person','person_added',NULL,NULL,NULL)")
    .run(vault, rel, account);
  fails(await read(), "not_synced");
  sql.exec("UPDATE event_log SET server_acked_at=1");
  const add = sql.prepare("INSERT INTO event_log VALUES(?,?,?,?,?,NULL,NULL,NULL)");
  add.run(vault, rel, account, "1", "entry_created");
  add.run(vault, rel, account, "1", "entry_amended");
  add.run(vault, rel, account, "2", "entry_deleted");
  add.run(vault, randomUUID(), account, "other", "entry_created");
  add.run(vault, rel, randomUUID(), "other-account", "entry_created");
  add.run(vault, rel, account, "private", "person_note_set");
  sql.prepare("INSERT INTO tab_links VALUES('tab',?,?)").run(vault, rel);
  sql.prepare("INSERT INTO tab_outbox VALUES('tab',?,'3','append','{}')").run(vault);
  fails(await api.createLiveLink(vault, rel, 1), "not_synced", 3);
  notes = true;
  assert.ok(fails(await read(), "not_synced", 3)?.active);
  sql
    .prepare("INSERT INTO book_transactions VALUES(?,?,'bill',?,NULL)")
    .run(vault, account, JSON.stringify({ posting: { relationship: rel, entry: "4" } }));
  sql
    .prepare("INSERT INTO hawala_outbox VALUES(?,?,'5',?,'waiting')")
    .run(vault, account, JSON.stringify({ recipient: { relationship_id: rel } }));
  fails(await api.renewLiveLink(vault, rel, 1), "not_synced", 5);
  sql
    .prepare("INSERT INTO book_transactions VALUES(?,'','unbound',?,NULL)")
    .run(vault, JSON.stringify({ bill: { relationship_id: rel, entry_id: "6" } }));
  sql
    .prepare("INSERT INTO book_transactions VALUES(?,?,'another',?,NULL)")
    .run(vault, randomUUID(), JSON.stringify({ posting: { relationship: rel, entry: "7" } }));
  fails(await api.createLiveLink(vault, rel, 1), "not_synced", 6);
  sql.exec("UPDATE book_transactions SET pending=NULL WHERE id='unbound'");
  fails(await api.createLiveLink(vault, rel, 1), "not_synced", 5);
  fails(await api.setLiveLinkNotes(vault, rel, true, 1), "not_synced", 5);
  assert.equal(calls.length, 4);
  assert.equal(api.cachedLiveLink(vault, rel)?.showNotes, true);
  notes = false;
  const hidden = await api.setLiveLinkNotes(vault, rel, false);
  assert.ok(
    hidden.ok && hidden.active && !hidden.showNotes && hidden.waiting === 5 && hidden.url === null,
  );
  assert.deepEqual(calls.at(-1), { action: "notes_off", request_id: hidden.requestId });
  assert.equal(api.cachedLiveLink(vault, rel)?.showNotes, false);
  answer = { generation: 2, url: null };
  assert.ok((await api.turnOffLiveLink(vault, rel)).ok);
  assert.equal(api.cachedLiveLink(vault, rel)?.active, false);
  sql.exec(
    "UPDATE event_log SET rejected_at=1; DELETE FROM tab_outbox; DELETE FROM book_transactions; DELETE FROM hawala_outbox;",
  );
  answer = { generation: 1, url };
  fails(await read(), "unavailable");
  answer = { generation: 3, url };
  const created = await api.createLiveLink(vault, rel, 2);
  assert.ok(created.ok);
  assert.deepEqual(calls.at(-1), {
    action: "create",
    request_id: created.requestId,
    expected_generation: 2,
  });
  notes = true;
  answer = { generation: 4, url };
  const on = await api.setLiveLinkNotes(vault, rel, true, 3);
  assert.ok(on.ok && on.showNotes && on.url === url && on.requestId);
  assert.deepEqual(calls.at(-1), {
    action: "notes_on",
    request_id: on.requestId,
    expected_generation: 3,
  });
  assert.equal(api.cachedLiveLink(vault, rel)?.showNotes, true);
  offline = true;
  const lost = await api.renewLiveLink(vault, rel, 4);
  assert.ok(!lost.ok && lost.attempt && lost.reason === "needs_internet");
  const sent = calls.at(-1);
  assert.equal(calls.at(-1)?.request_id, lost.requestId);
  offline = false;
  notes = false;
  answer = { generation: 5, url };
  assert.ok((await read()).ok);
  assert.ok((await api.renewLiveLink(vault, rel, lost.attempt)).ok);
  assert.deepEqual(calls.at(-1), sent);
  assert.equal(sent?.expected_generation, 4);

  offline = true;
  const consent = await api.setLiveLinkNotes(vault, rel, true, 5);
  assert.ok(!consent.ok && consent.reason === "needs_internet" && consent.attempt);
  offline = false;
  answer = { generation: 6, url };
  assert.ok((await read()).ok);
  conflict = true;
  const stale = await api.setLiveLinkNotes(vault, rel, true, consent.attempt);
  assert.deepEqual(fails(stale, "link_changed"), { generation: 6, active: true, showNotes: false });
  assert.ok(!("url" in stale));
  assert.deepEqual(calls.slice(-2), [
    { action: "notes_on", request_id: consent.requestId, expected_generation: 5 },
    { action: "read" },
  ]);
  assert.equal(api.cachedLiveLink(vault, rel)?.generation, 6);
  conflict = false;

  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  delay = () => {
    delay = null;
    started.resolve();
    return release.promise;
  };
  const late = read();
  await started.promise;
  sql.exec("UPDATE vaults SET archived_at=1");
  const archived = await read();
  assert.ok(archived.ok && archived.active && archived.url === null);
  fails(await api.createLiveLink(vault, rel, 6), "not_allowed");
  fails(await api.setLiveLinkNotes(vault, rel, false), "not_allowed");
  answer = { generation: 7, url: null };
  assert.ok((await api.turnOffLiveLink(vault, rel)).ok);
  sql.exec("UPDATE vaults SET archived_at=NULL");
  status = 404;
  fails(await api.renewLiveLink(vault, rel, lost.attempt), "unavailable");
  assert.equal(calls.at(-1)?.action, "read");
  assert.equal(api.cachedLiveLink(vault, rel)?.generation, 7);
  release.resolve();
  fails(await late, "unavailable");
  assert.equal(api.cachedLiveLink(vault, rel)?.active, false);
  status = 403;
  fails(await read(), "not_allowed");
  assert.equal(api.cachedLiveLink(vault, rel), null);
  status = 409;
  fails(await read(), "not_synced");
  status = 401;
  fails(await read(), "sign_in_needed");
  status = 200;
  swapped = true;
  fails(await read(), "sign_in_needed");
  assert.equal(api.cachedLiveLink(vault, rel), null);
  sql.close();
  console.log("PASS live link state, queued tallies, revocation, permission and session changes");
}
void main();
