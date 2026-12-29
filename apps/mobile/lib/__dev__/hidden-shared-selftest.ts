import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { compileUI, deferred } from "./ui-fixture";
import type { SessionSnapshot } from "../auth";
import type { SharedCustomerPreference } from "../vault-preferences-model";

async function main() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE tab_links(tab_id TEXT, vault_id TEXT, relationship_id TEXT, closed_at INTEGER, unjoined_invitation INTEGER);
    CREATE TABLE tab_entries(tab_id TEXT,kind TEXT);`);
  const book = randomUUID(),
    rel = randomUUID(),
    other = randomUUID();
  sql
    .prepare("INSERT INTO tab_links VALUES ('one',?,?,NULL,0),('two',?,?,1,0)")
    .run(book, rel, book, other);
  const first = { accountId: randomUUID(), bindingVersion: 1, jwt: "session" };
  let session: SessionSnapshot = first;
  const auth = {
    captureCurrentSession: async () => session,
    async applyForCurrentSession(expected: SessionSnapshot, run: () => Promise<unknown>) {
      if (session !== expected || !session.jwt) throw new Error("session_changed");
      return run();
    },
  };
  const read = (k: string) =>
    (sql.prepare("SELECT value FROM app_meta WHERE key=?").get(k) as any)?.value ?? null;
  const db = {
    getFirstAsync: async (q: string, ...args: string[]) => sql.prepare(q).get(...args),
    getAllAsync: async (q: string, ...args: string[]) => sql.prepare(q).all(...args),
  };
  const dbTx = {
    getSessionAccountIdSync: () => session.accountId,
    getDb: async () => db,
    isLimitedVault: () => false,
    onAccountIdentityChanged: () => {},
    getAppMetaSync: read,
    getAppMetaInTx: async (_: unknown, k: string) => read(k),
    setAppMetaInTx: async (_: unknown, k: string, v: string) =>
      sql.prepare("INSERT OR REPLACE INTO app_meta VALUES (?,?)").run(k, v),
  };
  const remote = new Map<string, SharedCustomerPreference>();
  let offline = true,
    denied: string | null = null;
  let pause: ReturnType<typeof deferred<void>> | undefined;
  const sent: string[] = [];
  const api = {
    async sharedCustomerRequest(
      expected: SessionSnapshot,
      method: string,
      path: string,
      body: SharedCustomerPreference,
    ) {
      assert.equal(expected, first);
      assert.ok(path.startsWith(`/v1/vaults/${book}/shared-customer-list-preferences`));
      if (denied !== null) throw { status: 403, code: denied };
      if (method === "PUT") sent.push(body.mutation_id);
      if (offline) throw new Error("offline");
      if (method === "GET") return { preferences: [...remote.values()] };
      const id = path.split("/").at(-1)!;
      await pause?.promise;
      const row = { ...body, relationship_id: id, has_new_activity: false, pending_for_you: false };
      remote.set(id, row);
      return row;
    },
  };
  const load = () =>
    compileUI("../hidden-shared-customers", {
      "./db-tx": dbTx,
      "./tabs/history": require("../tabs/history"),
      "./auth": auth,
      "./vault-api": api,
      "expo-crypto": { randomUUID },
      "./customer-reminders": { canReadReminderVault: async () => true },
      "./projection": { applyEventMutex: { runExclusive: (work: () => unknown) => work() } },
    }) as typeof import("../hidden-shared-customers");
  let client = load();
  let changes = 0;
  const unsubscribe = client.subscribeHiddenSharedCustomers(() => changes++);
  await assert.rejects(client.hideSharedCustomer(book, randomUUID()), /not_shared_customer/);
  sql.exec("UPDATE tab_links SET unjoined_invitation=1,closed_at=2 WHERE tab_id='one'");
  await assert.rejects(client.hideSharedCustomer(book, rel), /not_shared_customer/);
  sql.exec("INSERT INTO tab_entries VALUES ('one','entry')");
  await client.hideSharedCustomer(book, rel);
  await client.flushHiddenSharedCustomers(null);
  assert.equal(changes, 1);
  unsubscribe();
  assert.ok(sent.length >= 2 && new Set(sent).size === 1);
  client = load();
  assert.ok(client.readHiddenSharedCustomers(book).has(rel));
  assert.ok(client.hiddenSharedCustomerState(book).get(rel)?.queued);
  assert.equal(client.readHiddenSharedCustomers(randomUUID()).size, 0);
  session = { ...first, accountId: randomUUID() };
  assert.equal(client.readHiddenSharedCustomers(book).size, 0);
  session = first;
  offline = false;
  await client.flushHiddenSharedCustomers(null);
  assert.equal(remote.get(rel)?.mutation_id, sent[0]);
  assert.equal(client.hiddenSharedCustomerState(book).get(rel)?.queued, false);
  remote.set(rel, { ...remote.get(rel)!, has_new_activity: true, pending_for_you: true });
  await client.flushHiddenSharedCustomers(book);
  assert.ok(client.readHiddenSharedCustomers(book).has(rel));
  assert.ok(client.hiddenSharedCustomerState(book).get(rel)?.has_new_activity);
  assert.ok(client.hiddenSharedCustomerState(book).get(rel)?.pending_for_you);
  pause = deferred<void>();
  await client.hideSharedCustomer(book, other);
  await new Promise((resolve) => setImmediate(resolve));
  await client.showSharedCustomer(book, other);
  assert.ok(!client.readHiddenSharedCustomers(book).has(other));
  pause.resolve();
  await client.flushHiddenSharedCustomers(book);
  assert.equal(remote.get(other)?.hidden, false);
  denied = "";
  await client.hideSharedCustomer(book, other);
  await client.flushHiddenSharedCustomers(book);
  assert.ok(client.hiddenSharedCustomerState(book).get(other)?.queued);
  assert.ok(client.readHiddenSharedCustomers(book).has(rel));
  denied = "not_member";
  await client.flushHiddenSharedCustomers(book);
  assert.equal(client.hiddenSharedCustomerState(book).size, 0);
  denied = null;
  pause = deferred<void>();
  await client.hideSharedCustomer(book, rel);
  await new Promise((resolve) => setImmediate(resolve));
  session = { accountId: null, bindingVersion: 2, jwt: null };
  sql.exec("DELETE FROM app_meta WHERE key GLOB 'hidden_shared:*'");
  pause.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sql.prepare("SELECT * FROM app_meta").all().length, 0);
  assert.equal(client.readHiddenSharedCustomers(book).size, 0);
  sql.close();
  console.log(
    "hidden shared customers: offline, retry, reload, isolation, activity, stale acknowledgement and sign-out passed",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
