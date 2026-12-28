import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Mutex } from "../util/mutex";
import { compileUI, deferred, jsx, uiHooks } from "./ui-fixture";

async function run() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE vaults(id TEXT PRIMARY KEY,name TEXT,account_id TEXT,registered_with_server_at INTEGER,archived_at INTEGER);
    CREATE TABLE vault_members_mirror(vault_id TEXT,account_id TEXT,role TEXT,accepted_at INTEGER,revoked_at INTEGER);
    CREATE TABLE relationships(vault_id TEXT,user_b_id TEXT,archived_at INTEGER,id TEXT AS (user_b_id));
    CREATE TABLE vault_settings(vault_id TEXT,key TEXT,value TEXT,customer_number_event_id TEXT);
    CREATE TABLE users(id TEXT,display_name TEXT,phone_e164 TEXT,archived_at INTEGER,is_local_self INTEGER);
  `);
  const account = randomUUID();
  const [
    home,
    second,
    local,
    revoked,
    pending,
    limited,
    restricted,
    unknown,
    denied,
    absent,
    archived,
    other,
  ] = Array.from({ length: 12 }, () => randomUUID());
  const all = [
    home,
    second,
    local,
    revoked,
    pending,
    limited,
    restricted,
    unknown,
    denied,
    absent,
    archived,
    other,
  ];
  const listing = all
    .filter((id) => id !== absent && id !== local && id !== other)
    .map((vault_id) => ({
      vault_id,
      role: vault_id === home ? "owner" : "viewer",
      archived_at_ms: null,
    }));
  sql.exec(`INSERT INTO users VALUES
   ('one','Ahmad Khan','+93700123456',NULL,0),('two','احمد کریمی',NULL,NULL,0),
   ('three','Ahmad',NULL,NULL,0),('gone','Ahmad old',NULL,1,0),
   ('removed','Ahmad deleted',NULL,NULL,0),('myself','Ahmad self',NULL,NULL,1)`);
  for (const [i, id] of all.entries()) {
    sql
      .prepare("INSERT INTO vaults VALUES(?,?,?,?,?)")
      .run(
        id,
        "Book " + i,
        id === other ? "another" : account,
        id === local || id === other ? null : 1,
        id === archived ? 1 : null,
      );
    if (id !== local && id !== other)
      sql
        .prepare("INSERT INTO vault_members_mirror VALUES(?,?,?,?,?)")
        .run(
          id,
          account,
          id === home ? "owner" : id === unknown ? "unknown" : "viewer",
          id === pending ? null : 1,
          id === revoked ? 1 : null,
        );
    sql
      .prepare("INSERT INTO relationships VALUES(?,?,NULL)")
      .run(id, id === local ? "three" : "one");
  }
  for (const id of ["two", "gone", "removed", "myself", "one"])
    sql
      .prepare("INSERT INTO relationships VALUES(?,?,?)")
      .run(home, id, id === "removed" ? 1 : null);
  const number = sql.prepare("INSERT INTO vault_settings VALUES(?,?,?,?)");
  number.run(home, "customer_number:one", "25", "added");
  number.run(second, "customer_number:one", "42", "changed");
  number.run(home, "customer_number:two", "25", null); // Unverified old key.
  let gold = false,
    active = home,
    binding = 1;
  let signedIn: string | null = account;
  let cached: string | null = account;
  let jwt: string | null = "test-session";
  let listCalls = 0,
    offline = false,
    forbidden = false;
  let pause: ReturnType<typeof deferred<void>> | null = null;
  const restrictedIds = new Set<string>([limited]);
  const scanned = new Set<string>();
  const db = {
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args),
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => {
      if (q.includes("JOIN users")) scanned.add(String(args[0]));
      return sql.prepare(q).all(...args);
    },
  };
  const meta = new Map([
    ["account_id", account],
    ["book_transactions_denied:" + denied + ":" + account, "1"],
    [
      "vault_custom_role:" + restricted + ":" + account,
      JSON.stringify({
        id: "restricted",
        name: "Staff",
        base_role: "viewer",
        permissions: [],
        visibility: { own_entries_only: false, hide_totals: true, hide_members: false },
      }),
    ],
  ]);
  const dbTx = {
    getDb: async () => db,
    getAppMetaInTx: async (_: unknown, key: string) => meta.get(key) ?? null,
    getActiveVaultIdSyncMaybe: () => active,
    getAccountIdSync: () => cached,
    getSessionAccountIdSync: () => signedIn,
    isLimitedVault: (id: string) => restrictedIds.has(id),
  };
  class SessionChangedError extends Error {}
  class ApiError extends Error {
    constructor(readonly status: number) {
      super();
    }
  }
  const captureCurrentSession = async () => ({
    accountId: cached,
    jwt,
    bindingVersion: binding,
  });
  async function guard(
    session: Awaited<ReturnType<typeof captureCurrentSession>>,
    work: () => Promise<unknown>,
  ) {
    if (session.bindingVersion !== binding || cached !== session.accountId || jwt !== session.jwt)
      throw new SessionChangedError();
    return work();
  }
  const auth = {
    SessionChangedError,
    captureCurrentSession,
    applyForUnchangedLocalSession: guard,
    applyForCurrentSession: guard,
  };
  const pro = { hasGold: () => gold };
  const roles = require("../vault-roles");
  const limitedAccess = compileUI("../limited-access", { "./db-tx": dbTx, "./auth": auth });
  const store = compileUI("../transaction-store", {
    "./deletion-undo-state": require("../deletion-undo-state"),
    "./auth": auth,
    "./pro": pro,
    "./db-tx": dbTx,
    "./vault-roles": roles,
    "./limited-access": limitedAccess,
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./transaction-access": require("../transaction-access"),
    "./inventory-access": require("../inventory-access"),
    "expo-crypto": { randomUUID },
    "./projection": { applyEventMutex: new Mutex() },
    "./transaction-model": require("../transaction-model"),
    "./vault-custom-role-policy": compileUI("../vault-custom-role-policy", {
      "./db-tx": dbTx,
      "./vault-roles": roles,
    }),
    "./tally-note-policy": compileUI("../tally-note-policy", {
      "./digits": require("../digits"),
      "./events": {},
      "./vault-roles": roles,
      "./effective-account": {
        resolveAccountIdCandidates: async (id: string | null) => (id ? [id] : ["local-device"]),
      },
    }),
  });
  const data = compileUI("../all-kaata-search", {
    "./auth": auth,
    "./db-tx": dbTx,
    "./transaction-store": store,
    "./db": {
      listActiveVaults: async () =>
        sql.prepare("SELECT id,name FROM vaults WHERE archived_at IS NULL").all(),
    },
    "./search": require("../search"),
    "./contacts-merge": require("../contacts-merge"),
    "./limited-access": limitedAccess,
    "./vault-roles": roles,
    "./vault-api": {
      ApiError,
      listVaults: async (...args: unknown[]) => {
        assert.deepEqual(
          args,
          [await captureCurrentSession()],
          "only membership, never a query or customer",
        );
        listCalls++;
        const snapshot = listing.slice();
        if (pause) await pause.promise;
        if (forbidden) throw new ApiError(403);
        if (offline) throw new TypeError("network offline");
        return snapshot;
      },
    },
  }) as typeof import("../all-kaata-search");
  let scope: import("../all-kaata-search").AllKaataScope = {
    activeVaultId: home,
    accountId: account,
  };
  const read = () => data.readAllKaataCustomers(scope);
  jwt = null;
  await assert.rejects(read, SessionChangedError);
  assert.equal(listCalls, 0);
  jwt = "test-session";
  const snapshot = await read();
  const { customers } = snapshot;
  assert.deepEqual(scanned, new Set([home, second, local]));
  assert.equal(customers.length, 4);
  gold = true;
  assert.deepEqual((await read()).customers, customers, "free and Gold search the same books");
  gold = false;
  const search = (q: string) => data.matchAllKaataCustomers(snapshot, data.allKaataQuery(q));
  assert.deepEqual(
    search("Ahmad").map((r) => r.vaultId),
    [local, home, second],
  );
  assert.deepEqual(search("۰۲۵").map((r) => r.vaultId), [home]);
  assert.deepEqual(search("42").map((r) => r.vaultId), [second]);
  assert.equal(new Set(search("ak").map((r) => r.key)).size, 2);
  assert.equal(search("احمد كريمي")[0].personId, "two");
  assert.equal(search("۰۷۰۰ ۱۲۳ ۴۵۶").length, 2);
  for (const q of ["", "  ", "۰۷", "++", "\u200c"]) assert.deepEqual(search(q), []);
  offline = true;
  assert.deepEqual((await read()).customers, customers);
  forbidden = true;
  await assert.rejects(read, ApiError);
  forbidden = false;
  await assert.rejects(read);
  offline = false;
  // An older request arrives after a later response has already removed a
  // seat. Neither a ledger refresh nor going offline should restore it.
  pause = deferred<void>();
  const stale = read();
  await new Promise((resolve) => setImmediate(resolve));
  const delayed = pause;
  pause = null;
  const [removed] = listing.splice(
    listing.findIndex((v) => v.vault_id === second),
    1,
  );
  const reduced = await read();
  assert(!reduced.customers.some((r) => r.vaultId === second));
  delayed.resolve();
  await assert.rejects(stale, SessionChangedError);
  offline = true;
  assert.deepEqual((await read()).customers, reduced.customers);
  offline = false;
  listing.push(removed);
  pause = deferred<void>();
  const refresh = read();
  await new Promise((resolve) => setImmediate(resolve));
  const ledger = data.readAllKaataCustomers(scope, false);
  await new Promise((resolve) => setImmediate(resolve));
  pause.resolve();
  pause = null;
  assert.deepEqual((await ledger).customers, (await refresh).customers);
  signedIn = null;
  await assert.rejects(read);
  signedIn = randomUUID();
  assert.deepEqual(search("Ahmad"), []);
  await assert.rejects(read);
  signedIn = account;
  const hooks = uiHooks();
  let focused = true,
    query = "Ahmad",
    enabled = true;
  let ledgerChanged = () => {};
  let accessChanged = () => {};
  const hook = compileUI("../use-all-kaata-search", {
    react: hooks.react,
    "./all-kaata-search": data,
    "./db-tx": {
      ...dbTx,
      onAccountIdentityChanged: () => () => {},
      onLimitedAccessChanged: (callback: () => void) => {
        accessChanged = callback;
        return () => {
          accessChanged = () => {};
        };
      },
    },
    "./ledger-events": {
      useLedgerRefresh: (_: null, callback: () => void) => {
        ledgerChanged = callback;
      },
    },
    "react-native": { AppState: { addEventListener: () => ({ remove() {} }) } },
    "expo-router": {
      useIsFocused: () => focused,
      useFocusEffect: (fn: () => void) =>
        hooks.react.useEffect(() => (focused ? fn() : undefined), [focused, fn]),
    },
  }) as typeof import("../use-all-kaata-search");
  const render = () =>
    hooks.render(() =>
      jsx("search", { state: hook.useAllKaataSearch({ ...scope, query, enabled }) }),
    ).props.state as ReturnType<typeof hook.useAllKaataSearch>;
  const settle = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    return render();
  };
  assert.equal(render().loading, true);
  let state = await settle();
  assert.equal(state.results.length, 3);
  const calls = listCalls;
  restrictedIds.add(second);
  accessChanged();
  state = await settle();
  assert.equal(state.results.length, 2);
  restrictedIds.delete(second);
  accessChanged();
  state = await settle();
  assert.equal(state.results.length, 3);
  sql.prepare("UPDATE users SET display_name='Omar' WHERE id='three'").run();
  ledgerChanged();
  state = await settle();
  assert.equal(state.results.length, 2);
  sql.prepare("UPDATE users SET display_name='Ahmad' WHERE id='three'").run();
  ledgerChanged();
  state = await settle();
  assert.equal(state.results.length, 3);
  assert.equal(listCalls, calls);
  query = "0700123456";
  state = render();
  assert.equal(state.results.length, 2);
  assert.equal(listCalls, calls);
  const result = state.results.find((r) => r.vaultId === second)!;
  assert.equal(await state.revalidate(result), true);
  pause = deferred<void>();
  const opening = state.revalidate(result);
  await new Promise((resolve) => setImmediate(resolve));
  query = "Ahmad";
  render();
  pause.resolve();
  pause = null;
  assert.equal(await opening, false);
  state = render();
  binding++;
  assert.equal(await state.revalidate(result), false);
  state = await settle();
  assert.equal(state.results.length, 3);
  const secondResult = state.results.find((r) => r.vaultId === second)!;
  sql.prepare("UPDATE vault_members_mirror SET revoked_at=1 WHERE vault_id=?").run(second);
  assert.equal(await state.revalidate(secondResult), false);
  state = await settle();
  assert.equal(state.results.length, 2);
  focused = false;
  assert.equal(render().results.length, 0);
  assert.equal(await state.revalidate(state.results[0]), false);
  focused = true;
  assert.equal(render().loading, true);
  await settle();
  active = local;
  assert.equal(render().results.length, 0);
  active = home;
  enabled = false;
  assert.equal(render().results.length, 0);
  enabled = true;
  render();
  state = await settle();
  pause = deferred<void>();
  const late = state.revalidate(state.results[0]);
  await new Promise((resolve) => setImmediate(resolve));
  binding++;
  pause.resolve();
  pause = null;
  assert.equal(await late, false);
  state = await settle();
  forbidden = true;
  state.refresh();
  state = await settle();
  assert.equal(state.failed, true);
  assert.equal(state.results.length, 0);
  forbidden = false;
  state.refresh();
  state = await settle();
  assert.equal(state.failed, false);
  assert.equal(state.results.length, 2);
  // Two genuine offline books, one legacy owner and one with a local-device
  // owner row. Skip a local viewer, archived/limited/denied books and any
  // account-bound or server-registered book, even one with a device seat.
  const [
    guestHome,
    guestOther,
    guestViewer,
    guestServer,
    guestDenied,
    guestArchived,
    guestLimited,
  ] = Array.from({ length: 7 }, () => randomUUID());
  for (const id of [
    guestHome,
    guestOther,
    guestViewer,
    guestServer,
    guestDenied,
    guestArchived,
    guestLimited,
  ]) {
    sql
      .prepare("INSERT INTO vaults VALUES(?,?,NULL,?,?)")
      .run(id, "Local " + id, id === guestServer ? 1 : null, id === guestArchived ? 1 : null);
    sql.prepare("INSERT INTO relationships VALUES(?,?,NULL)").run(id, "one");
  }
  for (const id of [guestOther, guestViewer, guestServer, other])
    sql
      .prepare("INSERT INTO vault_members_mirror VALUES(?,'local-device',?,1,NULL)")
      .run(id, id === guestViewer ? "viewer" : "owner");
  restrictedIds.add(guestLimited);
  meta.set("book_transactions_denied:" + guestDenied + ":", "1");
  const signedCalls = listCalls;
  offline = true;
  scanned.clear();
  active = guestHome;
  scope = { activeVaultId: active, accountId: null };
  signedIn = null;
  jwt = null;
  binding++;
  await assert.rejects(read, store.TransactionAccessError, "signed out with a cached account");
  cached = null;
  await assert.rejects(read, store.TransactionAccessError, "signed out with a persisted account");
  meta.delete("account_id");
  jwt = "leftover-session";
  await assert.rejects(read, SessionChangedError, "a guest has no token");
  jwt = null;
  assert.equal(scanned.size, 0);
  for (const id of [guestViewer, guestServer, guestDenied, guestArchived, guestLimited, other]) {
    active = id;
    await assert.rejects(data.readAllKaataCustomers({ ...scope, activeVaultId: id }));
  }
  active = guestHome;
  assert.equal(render().loading, true);
  state = await settle();
  assert.deepEqual(scanned, new Set([guestHome, guestOther]));
  assert.equal(state.results.length, 2);
  const guestResult = state.results.find((r) => r.vaultId === guestOther)!;
  assert.equal(await state.revalidate(guestResult), true);
  sql.prepare("UPDATE vault_members_mirror SET role='viewer' WHERE vault_id=?").run(guestOther);
  assert.equal(await state.revalidate(guestResult), false);
  state = await settle();
  assert.deepEqual(
    state.results.map((r) => r.vaultId),
    [guestHome],
  );
  assert.equal(listCalls, signedCalls, "guest search and revalidation stay entirely offline");
  signedIn = cached = account;
  jwt = "new-session";
  binding++;
  assert.equal(render().results.length, 0);
  assert.equal(await state.revalidate(state.results[0]), false);
  hooks.unmount();
  sql.close();
  console.log("All-Kaata search selftest OK");
}
void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
