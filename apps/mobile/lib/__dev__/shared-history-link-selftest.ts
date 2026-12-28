// Product flows use the shipped link/outbox code and synthetic SQLite/session
// boundaries. No app, live account, backend, or phone is opened.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { migrateTabProposals } from "../tabs/proposal-migration";
import { migrateSharedTabBindings } from "../shared-tab-bindings-migration";
import ts from "typescript";
import type { TabLink, TabResponse, WireEntry, WireTab } from "../tabs/types";

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
const VAULT = "vault",
  REL = "relationship",
  PERSON = "person";
let fixture: Database.Database;
let accountId = "account",
  jwt: string | null = "fixture-jwt",
  bindingVersion = 1;
let activeVault = VAULT;
let role = "editor";
let online = true;
let displayBalance = 12.34;
let confirmedSharedBalance = 0;
let roleWait: (() => Promise<void>) | null = null;
let syncWait: (() => Promise<void>) | null = null;
let syncStep: ((id: string) => Promise<void>) | null = null;
let discoveryWait: (() => Promise<void>) | null = null;
let afterCreatePerson: (() => Promise<void>) | null = null;
let requestWait: (() => Promise<void>) | null = null;
let captureWait: (() => Promise<void>) | null = null;
let removalError: Error | null = null;
let removalResponse: TabResponse | null = null;
const removalPulls: Array<{ id: string; rev: number; auth: unknown }> = [];
let joinError: Error | null = null;
const requests: Array<{ kind: string; body: any; accountId: string; auth: any }> = [];
const synced: string[] = [],
  archived: string[] = [];
const marked: unknown[] = [];
const source = readFileSync(require.resolve("../db"), "utf8");
function compile<T>(path: string, required: (name: string) => unknown): T {
  const exports = {};
  new Function(
    "require",
    "exports",
    ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
  )(required, exports);
  return exports as T;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
class SessionChangedError extends Error {}
function snapshot() {
  return { jwt, accountId, bindingVersion };
}
async function current<T>(
  expected: ReturnType<typeof snapshot>,
  run: () => Promise<T>,
): Promise<T> {
  if (
    !expected.jwt ||
    expected.jwt !== jwt ||
    expected.accountId !== accountId ||
    expected.bindingVersion !== bindingVersion
  )
    throw new SessionChangedError("session changed");
  return run();
}
const sqlite = {
  execAsync: async (sql: string) => fixture.exec(sql),
  getFirstAsync: async (sql: string, ...args: unknown[]) =>
    fixture.prepare(sql).get(...args) ?? null,
  getAllAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).all(...args),
  runAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).run(...args),
  withTransactionAsync: async (run: () => Promise<void>) => {
    fixture.exec("BEGIN");
    try {
      await run();
      fixture.exec("COMMIT");
    } catch (error) {
      fixture.exec("ROLLBACK");
      throw error;
    }
  },
};
const dbTx = {
  getDb: async () => sqlite,
  getAppMetaInTx: async (db: typeof sqlite, key: string) =>
    (await db.getFirstAsync("SELECT value FROM app_meta WHERE key=?", key) as { value: string } | null)?.value ?? null,
  getAccountIdSync: () => accountId,
  getActiveVaultIdSyncMaybe: () => activeVault,
  setActiveVaultId: async (id: string) => {
    activeVault = id;
  },
};
const customRolePolicy = compile<typeof import("../vault-custom-role-policy")>("../vault-custom-role-policy", (name) => {
  if (name === "./db-tx") return dbTx;
  if (name === "./vault-roles") return require("../vault-roles");
  throw new Error(`Unexpected custom role dependency ${name}`);
});
const tabsDb = compile<typeof import("../tabs/db")>("../tabs/db", function tabDependency(name): unknown {
  if (name === "./waiting-tally") return compile("../tabs/waiting-tally", tabDependency);
  if (name === "../db-tx") return dbTx;
  if (name === "../projection")
    return { applyEventMutex: { runExclusive: (run: () => unknown) => run() } };
  if (name === "../ledger-events") return { emitLedgerApplied() {} };
  if (name === "../money") return require("../money");
  if (name === "../entry-date") return require("../entry-date");
  if (name === "../currency-scope") return require("../currency-scope");
  if (name === "./events") return { emitTabApplied() {} };
  if (name.startsWith("./")) return require("../tabs/" + name.slice(2));
  throw new Error(`Unexpected tab-db dependency ${name}`);
});
const errors = require("../tabs/errors") as typeof import("../tabs/errors");
function wire(id = "invited", you: "a" | "b" = "b"): WireTab {
  return {
    id,
    you,
    currency: "AFN",
    rev: 10,
    created_at_ms: 1,
    closed_at_ms: null,
    closed_by: null,
    parties: {
      a: { label: "A", joined_at_ms: 1, bound: true, history_order: "3" },
      b: { label: "B", joined_at_ms: 1, bound: true, history_order: "3" },
    },
    balance: { a: "0", b: "0" },
    pending_for_you: 0,
  };
}
const flows = compile<typeof import("../tabs/link")>("../tabs/link", (name) => {
  if (name === "expo-crypto") return { randomUUID };
  if (name === "expo-network")
    return { getNetworkStateAsync: async () => ({ isConnected: online }) };
  if (name === "react-native") return { Linking: {} };
  if (name === "../auth")
    return {
      captureCurrentSession: async () => {
        if (captureWait) await captureWait();
        return snapshot();
      },
      applyForCurrentSession: current,
      getSessionJWT: async () => jwt,
      updateAccountPhone: async () => {},
      SessionChangedError,
    };
  if (name === "../db-tx") return dbTx;
  if (name === "../use-vault-role")
    return {
      readVaultRole: async () => {
        const wait = roleWait;
        roleWait = null;
        if (wait) await wait();
        return role;
      },
    };
  if (name === "../vault-custom-role-policy") return customRolePolicy;
  if (name === "../credit-admission") return { hardLimitApplies: async () => false };
  if (name === "../receipt-method") return require("../receipt-method");
  if (name === "../entry-date") return require("../entry-date");
  // On a real database it is checked in customer-numbers-selftest.ts.
  if (name === "../undo-new-customer") return { freeNewCustomer: async () => {} };
  if (name === "../currency-scope") return require("../currency-scope");
  if (name === "../money" || name === "../types" || name === "../vault-roles")
    return require("../" + name.slice(3));
  if (name === "../currency") return { applyVaultCurrency: async () => {} };
  if (name === "../db")
    return {
      getActiveRelationshipIdForPerson: async () => REL,
      getLocalSelf: async () => ({ phone: null }),
      getPerson: async () => ({
        id: PERSON,
        balance: displayBalance,
        tab_confirmed_balance: confirmedSharedBalance,
      }),
      bumpUsageCounter: async () => {},
      createPerson: async () => {
        fixture
          .prepare("INSERT INTO relationships VALUES('new-relationship', ?, 'new-person', NULL, 1)")
          .run(VAULT);
        if (afterCreatePerson) await afterCreatePerson();
        return { ok: true, id: "new-person" };
      },
      archivePerson: async (id: string) => {
        archived.push(id);
        fixture.prepare("UPDATE relationships SET archived_at=1 WHERE user_b_id=?").run(id);
      },
    };
  if (name === "../event-log") return { RoleGateRejectionError: class extends Error {} };
  if (name === "../vault-router") return { VaultHasOpenTabError: class extends Error {} };
  if (name === "../sync/push") return { pushEvents: async () => ({ pushed: 0, duplicates: 0 }) };
  if (name === "./db") return tabsDb;
  if (name === "./api")
    return {
      resolveTabAuth: async (link: TabLink) => ({ jwt, role: link.role }),
      changeTabEntryRemoval: async (
        auth: unknown,
        id: string,
        entryId: string,
        action: string,
        requestId: string,
        rev: number,
      ) => {
        requests.push({
          kind: "removal",
          body: { id, entryId, action, requestId, rev },
          accountId,
          auth,
        });
        if (requestWait) await requestWait();
        if (removalError) throw removalError;
        // This deliberately incomplete ack must never advance the pull cursor.
        return { tab: { ...wire(id, "a"), rev: 99 }, entry: { id: entryId } };
      },
      fetchTab: async (auth: unknown, id: string, rev: number) => {
        removalPulls.push({ id, rev, auth });
        if (syncWait) await syncWait();
        if (!online) throw new errors.TabApiError(0, "network", "offline");
        return removalResponse ?? { tab: wire(id, "a"), entries: [], full: false };
      },
      createTab: async (body: unknown, auth: unknown) => {
        requests.push({ kind: "create", body, accountId, auth });
        if (requestWait) await requestWait();
        return {
          tab: wire("created", "a"),
          entries: [],
          my_token: "my-token",
          invite_url: "https://example.test/t/invite",
        };
      },
      joinTab: async (auth: unknown, id: string, body: unknown) => {
        requests.push({ kind: "join", body, accountId, auth });
        if (requestWait) await requestWait();
        if (joinError) throw joinError;
        return { tab: wire(id), entries: [], full: true };
      },
    };
  if (name === "./sync")
    return {
      syncTab: async (id: string) => {
        synced.push(id);
        const wait = syncWait;
        syncWait = null;
        if (wait) await wait();
        if (syncStep) await syncStep(id);
        return { ok: online, error: online ? null : "offline" };
      },
      reconcileTabsFromServer: async () => {
        const wait = discoveryWait;
        discoveryWait = null;
        if (wait) await wait();
      },
      takeAppendOutcome: () => null,
    };
  if (name === "./inbox-reads")
    return {
      markInboxHandled: async (spec: unknown) => {
        marked.push(spec);
      },
    };
  if (name.startsWith("./")) return require("../tabs/" + name.slice(2));
  throw new Error(`Unexpected link dependency ${name}`);
});
function ddl(marker: string) {
  const statement = new RegExp("execAsync\\(`([^`]*" + marker + "[^`]*)`\\)").exec(source)?.[1];
  assert.ok(statement, `shipped schema ${marker}`);
  return statement;
}
async function reset() {
  fixture?.close();
  fixture = new Database(":memory:");
  fixture.exec(`CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY,display_name TEXT,is_local_self INTEGER);
    INSERT INTO users VALUES('self','Synthetic writer',1);
    CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER,created_at INTEGER);
    INSERT INTO vaults VALUES('${VAULT}','AFN');
    INSERT INTO relationships VALUES('${REL}','${VAULT}','${PERSON}',NULL,1);`);
  for (const marker of [
    "CREATE TABLE IF NOT EXISTS tab_links",
    "CREATE TABLE IF NOT EXISTS tab_failed_ops",
    "CREATE TABLE IF NOT EXISTS tab_settlements",
    "ALTER TABLE tab_entries ADD COLUMN author_account_id",
    "ALTER TABLE tab_entries ADD COLUMN author_member_role",
    "ALTER TABLE tab_links ADD COLUMN history_order",
  ])
    fixture.exec(ddl(marker));
  await migrateSharedTabBindings(sqlite as never);
  await migrateTabProposals(sqlite as never);
  fixture.exec("ALTER TABLE tab_entries ADD COLUMN receipt_method TEXT");
  jwt = "fixture-jwt";
  accountId = "account";
  bindingVersion = 1;
  activeVault = VAULT;
  role = "editor";
  online = true;
  displayBalance = 12.34;
  confirmedSharedBalance = 0;
  roleWait = syncWait = discoveryWait = afterCreatePerson = requestWait = null;
  captureWait = null;
  removalError = null;
  removalResponse = null;
  removalPulls.length = 0;
  syncStep = null;
  joinError = null;
  requests.length = synced.length = archived.length = marked.length = 0;
}
async function seedLink(id = "prior", overrides: Partial<TabLink> = {}): Promise<TabLink> {
  const link: TabLink = {
    tab_id: id,
    vault_id: VAULT,
    relationship_id: REL,
    role: "a",
    currency: "AFN",
    party_token: null,
    my_label: "A",
    other_label: "B",
    other_joined_at: 1,
    history_order: "1",
    invite_url: null,
    rev: 5,
    closed_at: 100,
    linked_at: 1,
    last_synced_at: 1,
    last_error: null,
    ...overrides,
  };
  await tabsDb.upsertTabLink(link);
  return link;
}
function seedEntry(link: TabLink, id = "entry", by = "b", status = "pending") {
  fixture
    .prepare(
      `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,occurred_at,created_at,status)
    VALUES (?,?,1,1,?,'a_to_b',1000,'entry',1,1,?)`,
    )
    .run(id, link.tab_id, by, status);
}
function removalEntry(overrides: Partial<WireEntry> = {}): WireEntry {
  return {
    id: "entry",
    seq: 1,
    rev: 6,
    created_by: "a",
    direction: "a_to_b",
    amount: "10.00",
    kind: "entry",
    note: null,
    occurred_at_ms: 1,
    created_at_ms: 1,
    status: "accepted",
    status_at_ms: 2,
    dispute_reason: null,
    voids_entry_id: null,
    voided_by_entry_id: null,
    reviewer_name: "Original reviewer",
    reviewer_party: "b",
    ...overrides,
  };
}
function count(table: string) {
  return (fixture.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
}
const newTarget = { vaultId: VAULT, newPerson: { firstName: "New", lastName: null, phone: null } };
let passed = 0,
  failed = 0;
async function test(name: string, run: () => Promise<void>) {
  await reset();
  try {
    await run();
    console.log(`PASS ${++passed}: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`, error);
  }
}
async function main() {
  await test("a free account can write shared silver entries", async () => {
    await seedLink("metal", { currency: "AGM", closed_at: null });
    await flows.addTabEntry(PERSON, "debt", 4, null, {
      currency: "AGM", session: snapshot(), vaultId: VAULT,
    });
    assert.equal(count("tab_entries"), 1);
  });
  await test("removal API sends one authenticated conditional action without changing its identifiers", async () => {
    const api = compile<typeof import("../tabs/api")>("../tabs/api", (name) => {
      if (name === "../api") return { getBackendUrl: async () => "https://fixture.invalid" };
      if (name === "../auth") return { getSessionJWT: async () => "api-jwt" };
      if (name === "../currency-sync") return { ensureCurrencySyncSupported: async () => {} };
      if (name.startsWith("./")) return require("../tabs/" + name.slice(2));
      throw new Error(`Unexpected API dependency ${name}`);
    });
    const previousFetch = globalThis.fetch;
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return {
        ok: true,
        json: async () => ({ tab: wire("tab", "a"), entry: removalEntry() }),
      } as Response;
    };
    try {
      const requestId = randomUUID();
      await api.changeTabEntryRemoval(
        { jwt: "api-jwt", role: "a" },
        "tab/id",
        "entry/id",
        "approve",
        requestId,
        9,
      );
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0].url,
        "https://fixture.invalid/v1/tabs/tab%2Fid/entries/entry%2Fid/removal",
      );
      assert.equal(calls[0].init?.method, "POST");
      assert.equal(
        (calls[0].init?.headers as Record<string, string>).Authorization,
        "Bearer api-jwt",
      );
      assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
        action: "approve",
        request_id: requestId,
        expected_rev: 9,
      });
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
  await test("removal migration upgrades old backups without changing financial evidence or re-pulling modern backups", async () => {
    const migration = source.slice(
      source.indexOf("async function runMigration051("),
      source.indexOf("async function getLocalSelfUserId("),
    );
    assert.ok(migration.startsWith("async function runMigration051("));
    const js = ts.transpileModule(migration, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const migrate = new Function("columnExists", "MIGRATION_051", `${js}; return runMigration051;`)(
      async (db: any, table: string, column: string) =>
        (await db.getAllAsync(`PRAGMA table_info(${table})`)).some(
          (row: { name: string }) => row.name === column,
        ),
      "051_tally_removal_requests",
    ) as (db: unknown) => Promise<void>;
    for (const modern of [false, true]) {
      const backup = new Database(":memory:");
      try {
        backup.exec(`CREATE TABLE schema_migrations(name TEXT PRIMARY KEY,applied_at INTEGER);
          CREATE TABLE tab_links(id TEXT PRIMARY KEY,rev INTEGER); INSERT INTO tab_links VALUES('tab',9);
          CREATE TABLE tab_entries(id TEXT PRIMARY KEY,status TEXT,amount_minor INTEGER,reviewer_name TEXT${modern ? ",removal_request_id TEXT,removal_requested_by TEXT,removal_state TEXT" : ""});
          INSERT INTO tab_entries(id,status,amount_minor,reviewer_name) VALUES('entry','accepted',1234,'Original reviewer');`);
        await migrate({
          withTransactionAsync: async (work: () => Promise<void>) => {
            backup.exec("BEGIN");
            await work();
            backup.exec("COMMIT");
          },
          execAsync: async (sql: string) => backup.exec(sql),
          getAllAsync: async (sql: string) => backup.prepare(sql).all(),
          runAsync: async (sql: string, ...args: unknown[]) => backup.prepare(sql).run(...args),
        });
        assert.deepEqual(backup.prepare("SELECT * FROM tab_entries").get(), {
          id: "entry",
          status: "accepted",
          amount_minor: 1234,
          reviewer_name: "Original reviewer",
          removal_request_id: null,
          removal_requested_by: null,
          removal_state: null,
        });
        assert.deepEqual(backup.prepare("SELECT rev FROM tab_links").get(), {
          rev: modern ? 9 : 0,
        });
        assert.equal(
          (backup.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get() as { n: number }).n,
          1,
        );
      } finally {
        backup.close();
      }
    }
  });
  await test("removal requests preserve money until a scoped server pull and never enqueue financial intent", async () => {
    const link = await seedLink("removal", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    const requestId = randomUUID();
    const started = deferred(),
      release = deferred();
    requestWait = async () => {
      started.resolve();
      await release.promise;
    };
    removalResponse = {
      tab: { ...wire(link.tab_id, "a"), rev: 6 },
      full: false,
      entries: [
        removalEntry({
          removal_request_id: requestId,
          removal_requested_by: "a",
          removal_state: "pending",
        }),
      ],
    };
    const changing = flows.changeTallyRemoval(link, "entry", "request", requestId, 1);
    await started.promise;
    assert.equal(count("tab_outbox"), 0);
    assert.equal((await tabsDb.listTabEntriesAsEntries(link))[0].tab?.voided, false);
    assert.equal((await tabsDb.getTabLink(link.tab_id))?.rev, 5);
    release.resolve();
    await changing;
    assert.equal(removalPulls[0].rev, 5, "the incomplete POST ack cannot move the cursor");
    const row = (await tabsDb.listTabEntriesAsEntries(link))[0];
    assert.equal(row.amount_afn, 10);
    assert.equal(row.tab?.status, "accepted");
    assert.equal(row.tab?.reviewer_name, "Original reviewer");
    assert.equal(row.tab?.removal_request_by, "me");
    assert.equal(row.tab?.voided, false);
    assert.equal((await tabsDb.getTabLink(link.tab_id))?.rev, 6);
    assert.equal(count("tab_outbox"), 0);
  });
  await test("approved removal downloads both the original and its cancellation evidence", async () => {
    const link = await seedLink("approval", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    const requestId = randomUUID();
    removalResponse = {
      tab: { ...wire(link.tab_id, "a"), rev: 6 },
      full: false,
      entries: [
        removalEntry({
          removal_request_id: requestId,
          removal_requested_by: "b",
          removal_state: "approved",
          voided_by_entry_id: "void",
        }),
        removalEntry({
          id: "void",
          seq: 2,
          kind: "void",
          voids_entry_id: "entry",
          author_name: "Approver",
          created_at_ms: 10,
        }),
      ],
    };
    await flows.changeTallyRemoval(link, "entry", "approve", requestId, 5);
    const rows = await tabsDb.listTabEntriesAsEntries(link);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].tab?.voided, true);
    assert.equal(rows[0].tab?.cancelled_by_name, "Approver");
    assert.equal(rows[0].tab?.reviewer_name, "Original reviewer");
    assert.equal(rows[0].tab?.removal_state, "approved");
    assert.equal(rows[0].tab?.removal_request_by, undefined);
    assert.equal(count("tab_entries"), 2);
  });
  await test("removal metadata is optional on old wire rows and pending requests derive each side", async () => {
    const link = await seedLink("metadata", { closed_at: null, recording_mode: "review" });
    for (const state of [undefined, "pending", "declined"] as const) {
      await tabsDb.upsertTabFromWire(link, {
        tab: wire(link.tab_id, "a"),
        full: false,
        entries: [
          removalEntry(
            state
              ? {
                  removal_request_id: randomUUID(),
                  removal_requested_by: "b",
                  removal_state: state,
                }
              : {},
          ),
        ],
      });
      const row = (await tabsDb.listTabEntriesAsEntries(link))[0];
      assert.equal(row.tab?.removal_state, state ?? null);
      assert.equal(row.tab?.removal_request_by, state === "pending" ? "them" : undefined);
      assert.equal(row.tab?.voided, false);
      assert.equal(row.tab?.status, "accepted");
    }
  });
  await test("ambiguous and stale removal failures refresh but retries retain the same identity and revision", async () => {
    const link = await seedLink("retry", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    const requestId = randomUUID();
    for (const code of ["network", "stale_review"]) {
      removalError = new errors.TabApiError(code === "network" ? 0 : 409, code, code);
      await assert.rejects(
        flows.changeTallyRemoval(link, "entry", "request", requestId, 1),
        (e) => e === removalError,
      );
    }
    assert.equal(removalPulls.length, 2);
    assert.deepEqual(requests[0].body, requests[1].body);
    assert.equal(count("tab_outbox"), 0);
    assert.equal((await tabsDb.listTabEntriesAsEntries(link))[0].tab?.voided, false);
  });
  await test("a confirmed POST with a failed refresh never reports a local financial success", async () => {
    const link = await seedLink("refresh-failed", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    online = false;
    await assert.rejects(
      flows.changeTallyRemoval(link, "entry", "request", randomUUID(), 1),
      (e: unknown) => e instanceof errors.TabApiError && e.code === "network",
    );
    assert.equal(requests.length, 1);
    assert.equal(removalPulls.length, 1);
    assert.equal((await tabsDb.getTabLink(link.tab_id))?.rev, 5);
    assert.equal((await tabsDb.listTabEntriesAsEntries(link))[0].tab?.voided, false);
  });
  await test("a lost removal acknowledgment succeeds only when the same scoped request outcome is confirmed", async () => {
    const link = await seedLink("lost-ack", { closed_at: null, recording_mode: "review" });
    const requestId = randomUUID();
    for (const action of ["request", "approve", "decline"] as const) {
      removalError = new errors.TabApiError(0, "network", "lost ack");
      removalResponse = {
        tab: wire(link.tab_id, "a"),
        full: false,
        entries: [
          removalEntry({
            removal_request_id: requestId,
            removal_requested_by: "b",
            removal_state:
              action === "request" ? "pending" : action === "approve" ? "approved" : "declined",
          }),
        ],
      };
      await flows.changeTallyRemoval(link, "entry", action, requestId, 1);
    }
    removalError = new errors.TabApiError(409, "removal_conflict", "other final outcome");
    await assert.rejects(
      flows.changeTallyRemoval(link, "entry", "decline", requestId, 1),
      (e) => e === removalError,
    );
    removalError = new errors.TabApiError(0, "network", "lost ack");
    await assert.rejects(
      flows.changeTallyRemoval(link, "entry", "approve", requestId, 1),
      (e) => e === removalError,
    );
    await assert.rejects(
      flows.changeTallyRemoval(link, "entry", "decline", randomUUID(), 1),
      (e) => e === removalError,
    );
    assert.equal(requests.length, 6);
    assert.equal(count("tab_outbox"), 0);
  });
  await test("removal refuses signed-out, non-editor, closed and notification-only books", async () => {
    const link = await seedLink("guards", { closed_at: null, recording_mode: "review" });
    const run = (target = link) =>
      flows.changeTallyRemoval(target, "entry", "request", randomUUID(), 1);
    role = "viewer";
    await assert.rejects(run(), errors.TabPermissionError);
    role = "editor";
    await tabsDb.upsertTabLink({ ...link, closed_at: 10 });
    await assert.rejects(run(), errors.TabClosedError);
    const recordedLink = await seedLink("notify-removal", {
      closed_at: null,
      recording_mode: "notify",
    });
    await assert.rejects(
      run(recordedLink),
      (e: unknown) => e instanceof errors.TabApiError && e.code === "review_not_required",
    );
    jwt = null;
    await assert.rejects(run());
    assert.equal(requests.length, 0);
  });
  await test("account or vault changes during removal authorization cannot dispatch for a new scope", async () => {
    const link = await seedLink("scope", { closed_at: null, recording_mode: "review" });
    for (const change of ["capture", "account", "vault"]) {
      accountId = "account";
      activeVault = VAULT;
      bindingVersion = 1;
      const started = deferred(),
        release = deferred();
      const wait = async () => {
        started.resolve();
        await release.promise;
      };
      if (change === "capture") captureWait = wait;
      else roleWait = wait;
      const changing = flows.changeTallyRemoval(link, "entry", "request", randomUUID(), 1);
      await started.promise;
      if (change === "vault") activeVault = "other-vault";
      else {
        accountId = "other-account";
        bindingVersion++;
      }
      release.resolve();
      await assert.rejects(changing);
      captureWait = null;
    }
    assert.equal(requests.length, 0);
  });
  await test("late removal responses never refresh or apply to another signed-in account", async () => {
    const link = await seedLink("late", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    const started = deferred(),
      release = deferred();
    requestWait = async () => {
      started.resolve();
      await release.promise;
    };
    const changing = flows.changeTallyRemoval(link, "entry", "request", randomUUID(), 1);
    await started.promise;
    accountId = "other-account";
    bindingVersion++;
    release.resolve();
    await assert.rejects(changing, SessionChangedError);
    assert.equal(removalPulls.length, 0);
    assert.equal((await tabsDb.getTabLink(link.tab_id))?.rev, 5);
  });
  await test("an in-flight removal refresh cannot apply after vault scope changes", async () => {
    const link = await seedLink("late-pull", { closed_at: null, recording_mode: "review" });
    seedEntry(link, "entry", "a", "accepted");
    const started = deferred(),
      release = deferred();
    syncWait = async () => {
      started.resolve();
      await release.promise;
    };
    const changing = flows.changeTallyRemoval(link, "entry", "request", randomUUID(), 1);
    await started.promise;
    activeVault = "other-vault";
    release.resolve();
    await assert.rejects(changing, errors.TabAuthUnavailableError);
    assert.equal(
      await tabsDb.getTabLink(link.tab_id),
      null,
      "default lookup cannot cross the selected Kaata",
    );
    assert.equal((await tabsDb.getTabLink(link.tab_id, link.vault_id))?.rev, 5);
  });
  await test("one-way recipient cannot append, cancel, review or clear tallies, including stale-route calls", async () => {
    const link = await seedLink("one-way", {
      recording_mode: "notify_one_way",
      recording_mode_known: 1,
      role: "b",
      closed_at: null,
    });
    seedEntry(link, "creator-record", "a", "recorded");
    const before = () =>
      ["tab_links", "tab_entries", "tab_outbox", "tab_failed_ops", "tab_settlements"].map((table) =>
        fixture.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
      );
    const frozen = before();
    const readOnly = (error: unknown) =>
      error instanceof errors.TabApiError &&
      error.status === 403 &&
      error.code === "one_way_read_only";
    await assert.rejects(flows.addTabEntry(PERSON, "debt", 50, "stale add screen"), readOnly);
    await assert.rejects(flows.addTabEntry(PERSON, "payment", 25, null), readOnly);
    await assert.rejects(flows.voidEntry(link, "creator-record"), readOnly);
    await assert.rejects(flows.settleSharedTab(link, "clear"), readOnly);
    for (const review of [
      () => flows.acceptEntry(link, "creator-record"),
      () => flows.disputeEntry(link, "creator-record", ""),
    ])
      await assert.rejects(
        review,
        (error: unknown) =>
          error instanceof errors.TabApiError && error.code === "review_not_required",
      );
    assert.deepEqual(
      before(),
      frozen,
      "denied recipient actions never alter cached money or queue intent",
    );
    assert.deepEqual(synced, [], "read-only denial happens before sync or any server mutation");
    assert.deepEqual(marked, [], "a denied action never claims a review");
  });
  await test("one-way creator can queue both transfer directions while unsent amounts stay unrecorded", async () => {
    const link = await seedLink("one-way", {
      recording_mode: "notify_one_way",
      role: "a",
      closed_at: null,
    });
    online = false;
    for (const [type, direction] of [
      ["debt", "a_to_b"],
      ["payment", "b_to_a"],
    ] as const) {
      const added = await flows.addTabEntry(PERSON, type, 12.34, "Creator entry");
      const queued = fixture
        .prepare("SELECT payload FROM tab_outbox WHERE id=?")
        .get(added.entryId) as { payload: string };
      assert.equal(JSON.parse(queued.payload).direction, direction);
      const row = fixture
        .prepare("SELECT status,local_pending,amount_minor FROM tab_entries WHERE id=?")
        .get(added.entryId);
      assert.deepEqual(row, { status: "pending", local_pending: 1, amount_minor: 1234 });
    }
    assert.equal(count("tab_outbox"), 2);
    assert.equal(count("tab_entries"), 2);
    assert.equal((await tabsDb.getTabLink(link.tab_id))?.recording_mode, "notify_one_way");
  });
  await test("one-way creator cancellation waits for the server and keeps an audit trail", async () => {
    const link = await seedLink("one-way", {
      recording_mode: "notify_one_way",
      role: "a",
      closed_at: null,
    });
    seedEntry(link, "own-record", "a", "recorded");
    let cancelled = false;
    syncStep = async (id) => {
      const queued = fixture
        .prepare("SELECT id,op,payload FROM tab_outbox WHERE tab_id=?")
        .get(id) as { id: string; op: string; payload: string };
      assert.equal(queued.op, "void");
      assert.equal(JSON.parse(queued.payload).entry_id, "own-record");
      const original = fixture
        .prepare("SELECT status,voided_by_entry_id FROM tab_entries WHERE id='own-record'")
        .get();
      assert.deepEqual(
        original,
        { status: "recorded", voided_by_entry_id: null },
        "a local request cannot optimistically erase recorded money",
      );
      fixture
        .prepare(
          "UPDATE tab_entries SET voided_by_entry_id='confirmed-withdrawal',rev=6 WHERE id='own-record'",
        )
        .run();
      fixture.prepare("DELETE FROM tab_outbox WHERE id=?").run(queued.id);
      cancelled = true;
    };
    await flows.voidEntry(link, "own-record");
    assert.equal(cancelled, true);
    assert.equal(count("tab_outbox"), 0);
    assert.deepEqual(
      fixture
        .prepare("SELECT status,voided_by_entry_id FROM tab_entries WHERE id='own-record'")
        .get(),
      { status: "recorded", voided_by_entry_id: "confirmed-withdrawal" },
    );
    assert.equal(count("tab_entries"), 1, "the original record remains as cancellation evidence");
  });
  await test("unknown recording mode never becomes a writable legacy-review link", async () => {
    const link = await seedLink("future", { closed_at: null });
    // Simulate an older backup containing future metadata, bypassing the
    // strict current upsert boundary that already rejects this mode.
    fixture.prepare("UPDATE tab_links SET recording_mode='future_mode'").run();
    link.recording_mode = "future_mode" as TabLink["recording_mode"];
    const before = fixture.prepare("SELECT * FROM tab_links").all();
    await assert.rejects(flows.addTabEntry(PERSON, "debt", 1, null));
    await assert.rejects(flows.voidEntry(link, "anything"));
    await assert.rejects(flows.settleSharedTab(link, "clear"));
    assert.equal(count("tab_outbox"), 0);
    assert.equal(count("tab_entries"), 0);
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_links").all(), before);
  });
  await test("closed pending entries permit one final authorized review/cancellation for either closure reason", async () => {
    for (const reason of [null, "account_deleted"] as const)
      for (const action of ["accept", "dispute", "void"] as const) {
        await reset();
        const link = await seedLink("prior", { closed_reason: reason });
        seedEntry(link, "entry", action === "void" ? "a" : "b");
        if (action === "accept") await flows.acceptEntry(link, "entry");
        else if (action === "dispute") await flows.disputeEntry(link, "entry", " correction ");
        else await flows.voidEntry(link, "entry");
        const operations = await sqlite.getAllAsync("SELECT op FROM tab_outbox");
        assert.deepEqual(operations, [{ op: action }]);
        assert.equal((await tabsDb.getTabLink(link.tab_id))?.closed_at, 100);
        if (action !== "void")
          await assert.rejects(flows.acceptEntry(link, "entry"), errors.TabReviewFinalError);
      }
  });
  await test("closed entries retain role/session authorization and accepted entries cannot be cancelled", async () => {
    const link = await seedLink();
    seedEntry(link);
    for (role of ["viewer", "clerk"]) {
      await assert.rejects(flows.acceptEntry(link, "entry"), errors.TabPermissionError);
      await assert.rejects(flows.disputeEntry(link, "entry", ""), errors.TabPermissionError);
      await assert.rejects(flows.voidEntry(link, "entry"), errors.TabPermissionError);
    }
    role = "editor";
    jwt = null;
    await assert.rejects(flows.acceptEntry(link, "entry"));
    jwt = "fixture-jwt";
    fixture.prepare("UPDATE tab_entries SET created_by='a',status='accepted'").run();
    await assert.rejects(flows.voidEntry(link, "entry"), errors.TabReviewFinalError);
    assert.equal(count("tab_outbox"), 0);
  });
  await test("relink sends the freshly synchronized authoritative prior ID/revision", async () => {
    await seedLink("older", { history_order: "1", linked_at: 9999 });
    await seedLink("newer", { history_order: "2", linked_at: 1 });
    syncWait = async () => {
      fixture.prepare("UPDATE tab_links SET rev=19 WHERE tab_id='newer'").run();
      displayBalance = 45.67;
    };
    const result = await flows.linkContact(PERSON, { myLabel: " A " });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.expected_previous_tab_id, "newer");
    assert.equal(requests[0].body.expected_previous_rev, 19);
    assert.deepEqual(requests[0].body.expected_history_revisions, { older: 5, newer: 19 });
    assert.equal(requests[0].body.opening.amount, "45.67");
    assert.equal(
      requests[0].auth.jwt,
      "fixture-jwt",
      "create uses the initiating session explicitly",
    );
    assert.equal(result.link.history_order, "3");
    assert.equal((await tabsDb.getTabLink("older"))?.closed_at, 100);
  });
  await test("new sharing without history does not fabricate a prior receipt", async () => {
    displayBalance = 0;
    await flows.linkContact(PERSON, { myLabel: "A" });
    assert.equal(requests[0].body.opening, null);
    assert.equal(requests[0].body.expected_previous_tab_id, undefined);
    assert.equal(requests[0].body.expected_previous_rev, undefined);
  });
  await test("relink discovers a missing earlier period before copying its complete revision snapshot", async () => {
    await seedLink("newer", { history_order: "2" });
    discoveryWait = async () => {
      await seedLink("restored-older", { history_order: "1", rev: 8 });
    };
    await flows.linkContact(PERSON, { myLabel: "A" });
    assert.deepEqual(requests[0].body.expected_history_revisions, {
      newer: 5,
      "restored-older": 8,
    });
    assert.ok(
      synced.includes("restored-older"),
      "the discovered book is pulled before its balance is copied",
    );
  });
  await test("private offset cannot silently replace an earlier confirmed loan with no opening", async () => {
    await seedLink();
    confirmedSharedBalance = 300;
    displayBalance = 0;
    await assert.rejects(
      flows.linkContact(PERSON, { myLabel: "A" }),
      (err: unknown) =>
        err instanceof errors.TabApiError && err.code === "shared_history_opening_required",
    );
    assert.equal(requests.length, 0, "old confirmed debt needs an explicit reviewable opening");
    assert.equal((await tabsDb.getTabLink("prior"))?.closed_at, 100);
  });
  await test("pending, unsynced action and queued operations refuse relinking before a new request", async () => {
    for (const kind of ["pending", "local", "outbox"] as const) {
      await reset();
      const link = await seedLink();
      seedEntry(link, "entry", "b", kind === "pending" ? "pending" : "accepted");
      if (kind === "local") fixture.prepare("UPDATE tab_entries SET local_action_pending=1").run();
      if (kind === "outbox")
        await tabsDb.enqueueTabOp({
          id: "waiting",
          tab_id: link.tab_id,
          op: "close",
          payload: "{}",
          created_at: 1,
          attempts: 0,
          next_at: 999999,
          last_error: null,
        });
      await assert.rejects(
        flows.linkContact(PERSON, { myLabel: "A" }),
        (error: any) => error.code === "shared_history_pending",
      );
      assert.equal(requests.length, 0);
    }
  });
  await test("relink only waits for its own Kaata's queued metadata while retaining the other side's intent", async () => {
    const a = await seedLink();
    seedEntry(a, "confirmed", "b", "accepted");
    fixture.exec(
      "INSERT INTO vaults VALUES('other-vault','AFN'); INSERT INTO relationships VALUES('other-rel','other-vault','other-person',NULL,1)",
    );
    const b = await seedLink(a.tab_id, {
      vault_id: "other-vault",
      relationship_id: "other-rel",
      role: "b",
    });
    const queued = (id: string, vaultId: string) => ({
      id,
      tab_id: a.tab_id,
      vault_id: vaultId,
      op: "label" as const,
      payload: JSON.stringify({ label: "Renamed" }),
      created_at: 1,
      attempts: 0,
      next_at: 999999,
      last_error: null,
    });
    await tabsDb.enqueueTabOp(queued("other-label", b.vault_id));
    const receipt = await flows.prepareSharedHistory(REL, VAULT, "AFN", snapshot());
    assert.equal(receipt.expected_previous_tab_id, a.tab_id);
    assert.equal(receipt.expected_previous_rev, a.rev);
    assert.equal(
      count("tab_outbox"),
      1,
      "A's history preparation never consumes B's queued operation",
    );
    await tabsDb.enqueueTabOp(queued("own-label", a.vault_id));
    await assert.rejects(
      flows.prepareSharedHistory(REL, VAULT, "AFN", snapshot()),
      (error: any) => error.code === "shared_history_pending",
      "the same metadata on A still requires its own sync",
    );
    assert.equal(count("tab_outbox"), 2);
    assert.equal(
      count("tab_entries"),
      1,
      "history preparation does not alter the confirmed financial row",
    );
  });
  await test("unlink queues the server-verified invitation cleanup opt-in without local financial edits", async () => {
    const link = await seedLink("unused", {
      closed_at: null,
      other_joined_at: null,
      unjoined_invitation: 1,
    });
    seedEntry(link, "opening", "a");
    fixture.prepare("UPDATE tab_entries SET kind='opening' WHERE id='opening'").run();
    const before = fixture.prepare("SELECT * FROM tab_entries").all();
    await flows.unlinkContact(link);
    const operations = fixture.prepare("SELECT op,payload FROM tab_outbox").all() as Array<{
      op: string;
      payload: string;
    }>;
    assert.equal(operations.length, 1);
    assert.equal(operations[0].op, "close");
    assert.deepEqual(JSON.parse(operations[0].payload), { withdraw_unjoined_opening: true });
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_entries").all(), before);
    assert.notEqual(
      (await tabsDb.getTabLink(link.tab_id))?.closed_at,
      null,
      "the queued close immediately stops new local sharing",
    );
  });
  await test("relink cleans a refreshed legacy untouched opening before collecting its new revision receipt", async () => {
    const link = await seedLink("unused", { other_joined_at: null, unjoined_invitation: null });
    seedEntry(link, "opening", "a");
    fixture.prepare("UPDATE tab_entries SET kind='opening' WHERE id='opening'").run();
    let cleanups = 0;
    syncStep = async (id) => {
      const queued = fixture
        .prepare("SELECT id,op,payload FROM tab_outbox WHERE tab_id=?")
        .all(id) as Array<{
        id: string;
        op: string;
        payload: string;
      }>;
      if (!queued.length) {
        fixture.prepare("UPDATE tab_links SET unjoined_invitation=1 WHERE tab_id=?").run(id);
        return;
      }
      assert.equal(requests.length, 0, "a new invitation must wait for opening withdrawal");
      assert.equal(queued.length, 1);
      assert.equal(queued[0].op, "close");
      assert.deepEqual(JSON.parse(queued[0].payload), { withdraw_unjoined_opening: true });
      cleanups++;
      // Model the committed server response; the product flow must use this
      // fresh revision, not its pre-cleanup snapshot.
      fixture
        .prepare("UPDATE tab_entries SET voided_by_entry_id='server-void',rev=6 WHERE id='opening'")
        .run();
      fixture.prepare("UPDATE tab_links SET rev=6 WHERE tab_id=?").run(id);
      fixture.prepare("DELETE FROM tab_outbox WHERE id=?").run(queued[0].id);
    };
    await flows.linkContact(PERSON, { myLabel: "A" });
    assert.equal(cleanups, 1);
    assert.deepEqual(synced, ["unused", "unused"]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.expected_previous_tab_id, "unused");
    assert.equal(requests[0].body.expected_previous_rev, 6);
    assert.deepEqual(requests[0].body.expected_history_revisions, { unused: 6 });
    assert.equal(requests[0].body.opening.amount, "12.34");
  });
  await test("real pending claims and false or unknown invitation metadata never trigger cleanup", async () => {
    for (const [kind, invitation] of [
      ["entry", 1],
      ["opening", 0],
      ["opening", null],
    ] as const) {
      await reset();
      const link = await seedLink("prior", {
        other_joined_at: null,
        unjoined_invitation: invitation,
      });
      seedEntry(link, "pending", "a");
      fixture.prepare("UPDATE tab_entries SET kind=? WHERE id='pending'").run(kind);
      await assert.rejects(
        flows.linkContact(PERSON, { myLabel: "A" }),
        (error: unknown) =>
          error instanceof errors.TabApiError && error.code === "shared_history_pending",
      );
      assert.equal(requests.length, 0);
      assert.equal(
        count("tab_outbox"),
        0,
        "ordinary or unverified history cannot be auto-withdrawn",
      );
      assert.equal(
        (
          fixture
            .prepare("SELECT voided_by_entry_id FROM tab_entries WHERE id='pending'")
            .get() as { voided_by_entry_id: string | null }
        ).voided_by_entry_id,
        null,
      );
    }
  });
  await test("retiring the duplicate opening leaves genuine ordinary claims blocking relink", async () => {
    const link = await seedLink("unused", { other_joined_at: null, unjoined_invitation: 1 });
    seedEntry(link, "opening", "a");
    fixture.prepare("UPDATE tab_entries SET kind='opening',seq=2 WHERE id='opening'").run();
    seedEntry(link, "ordinary", "a");
    let cleanups = 0;
    syncStep = async (id) => {
      const operations = fixture
        .prepare("SELECT id FROM tab_outbox WHERE tab_id=?")
        .all(id) as Array<{ id: string }>;
      if (!operations.length) return;
      cleanups++;
      fixture
        .prepare("UPDATE tab_entries SET voided_by_entry_id='server-void',rev=6 WHERE id='opening'")
        .run();
      fixture.prepare("UPDATE tab_links SET rev=6 WHERE tab_id=?").run(id);
      fixture.prepare("DELETE FROM tab_outbox WHERE id=?").run(operations[0].id);
    };
    await assert.rejects(
      flows.linkContact(PERSON, { myLabel: "A" }),
      (error: unknown) =>
        error instanceof errors.TabApiError && error.code === "shared_history_pending",
    );
    assert.equal(cleanups, 1);
    assert.equal(requests.length, 0);
    assert.equal(count("tab_outbox"), 0);
    assert.deepEqual(
      fixture
        .prepare("SELECT status,voided_by_entry_id FROM tab_entries WHERE id='ordinary'")
        .get(),
      {
        status: "pending",
        voided_by_entry_id: null,
      },
    );
  });
  await test("fresh participation evidence prevents cleanup of a previously unused cached invitation", async () => {
    const link = await seedLink("unused", { other_joined_at: null, unjoined_invitation: 1 });
    seedEntry(link, "opening", "a");
    fixture.prepare("UPDATE tab_entries SET kind='opening' WHERE id='opening'").run();
    syncStep = async (id) => {
      fixture.prepare("UPDATE tab_links SET unjoined_invitation=0 WHERE tab_id=?").run(id);
    };
    await assert.rejects(
      flows.linkContact(PERSON, { myLabel: "A" }),
      (error: unknown) =>
        error instanceof errors.TabApiError && error.code === "shared_history_pending",
    );
    assert.equal(count("tab_outbox"), 0);
    assert.equal(requests.length, 0);
  });
  await test("session replacement during legacy invitation refresh cannot enqueue cleanup for the new account", async () => {
    const link = await seedLink("unused", { other_joined_at: null, unjoined_invitation: 1 });
    seedEntry(link, "opening", "a");
    fixture.prepare("UPDATE tab_entries SET kind='opening' WHERE id='opening'").run();
    syncWait = async () => {
      accountId = "replacement-account";
      jwt = "replacement-jwt";
      bindingVersion++;
    };
    await assert.rejects(flows.linkContact(PERSON, { myLabel: "A" }), SessionChangedError);
    assert.equal(requests.length, 0);
    assert.equal(
      count("tab_outbox"),
      0,
      "old-account cleanup must stay bound to the initiating session",
    );
  });
  await test("offline or unknown prior ordering fails closed instead of guessing a carry receipt", async () => {
    await seedLink();
    online = false;
    await assert.rejects(
      flows.linkContact(PERSON, { myLabel: "A" }),
      errors.TabAuthUnavailableError,
    );
    assert.equal(requests.length, 0);
    online = true;
    fixture.prepare("UPDATE tab_links SET history_order=NULL").run();
    await assert.rejects(flows.linkContact(PERSON, { myLabel: "A" }));
    assert.equal(requests.length, 0);
  });
  await test("a fresh invite can join closed finished history, but open contacts and closed invites are refused", async () => {
    await seedLink();
    await flows.joinTabAsContact("token", wire(), { vaultId: VAULT, personId: PERSON }, "B");
    assert.equal(requests[0].body.expected_previous_tab_id, "prior");
    assert.equal(requests[0].body.expected_previous_rev, 5);
    assert.deepEqual(requests[0].auth, {
      token: "token",
      jwt: "fixture-jwt",
      recordingMode: "review",
      requireRecordingSupport: true,
    });
    await reset();
    await seedLink("open", { closed_at: null });
    await assert.rejects(
      flows.joinTabAsContact("token", wire(), { vaultId: VAULT, personId: PERSON }, "B"),
      errors.TabAlreadyLinkedError,
    );
    assert.equal(requests.length, 0);
    await assert.rejects(
      flows.joinTabAsContact("token", { ...wire(), closed_at_ms: 10 }, newTarget, "B"),
      errors.TabClosedError,
    );
    assert.equal(
      count("relationships"),
      1,
      "closed invitations cannot even create an unwanted contact",
    );
  });
  await test("unidentified restored modes block new local financial intent until refreshed", async () => {
    const link = await seedLink("unknown", { closed_at: null, recording_mode_known: 0 });
    const before = count("tab_entries");
    await assert.rejects(
      flows.addTabEntry(PERSON, "debt", 10, null),
      (error: any) => error.code === "notification_only_unsupported",
    );
    await assert.rejects(
      flows.unlinkContact(link),
      (error: any) => error.code === "notification_only_unsupported",
    );
    assert.equal(count("tab_entries"), before);
    assert.equal(
      count("tab_outbox"),
      0,
      "a failed refresh cannot optimistically change source money or close the account",
    );
    assert.equal((await tabsDb.getTabLink(link.tab_id))!.closed_at, null);
    syncStep = async () => {
      fixture.prepare("UPDATE tab_links SET recording_mode_known=1,recording_mode='review'").run();
    };
    await flows.addTabEntry(PERSON, "debt", 10, null);
    assert.equal(count("tab_outbox"), 1, "explicit metadata restores the existing review workflow");
    assert.equal(count("tab_entries"), before + 1);
  });
  await test("definite failed join rolls back its newly created contact; ambiguous timeouts preserve it", async () => {
    joinError = new errors.TabApiError(409, "same_account", "refused");
    await assert.rejects(
      flows.joinTabAsContact("token", wire(), newTarget, "B"),
      errors.TabSameAccountError,
    );
    assert.deepEqual(archived, ["new-person"]);
    await reset();
    joinError = new errors.TabApiError(503, "unavailable", "uncertain");
    await assert.rejects(flows.joinTabAsContact("token", wire(), newTarget, "B"));
    assert.deepEqual(archived, [], "a possible server binding must remain recoverable");
    await reset();
    joinError = new errors.TabApiError(
      503,
      "notification_only_unsupported",
      "feature preflight refused",
    );
    await assert.rejects(flows.joinTabAsContact("token", wire(), newTarget, "B"));
    assert.deepEqual(
      archived,
      ["new-person"],
      "known unsupported capability cannot have claimed the new contact",
    );
  });
  await test("a stale carried opening refuses Join and cleans only a newly created contact", async () => {
    const prior = await seedLink();
    seedEntry(prior, "saved-source", "a", "recorded");
    const saved = fixture.prepare("SELECT * FROM tab_entries").all();
    const metadata = fixture.prepare("SELECT * FROM tab_links").all();
    joinError = new errors.TabApiError(409, "opening_source_changed", "source changed");
    await assert.rejects(
      flows.joinTabAsContact("token", { ...wire(), recording_mode: "notify" }, newTarget, "B"),
      (error: any) => error.code === "opening_source_changed",
    );
    assert.equal(archived.length, 1, "a definite refusal cannot leave a phantom new contact");
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_entries").all(), saved);
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_links").all(), metadata);
    assert.equal(count("tab_outbox"), 0);
    await reset();
    const existing = await seedLink();
    seedEntry(existing, "saved-source", "a", "recorded");
    const before = fixture.prepare("SELECT * FROM tab_entries").all();
    joinError = new errors.TabApiError(409, "opening_source_changed", "source changed");
    await assert.rejects(
      flows.joinTabAsContact(
        "token",
        { ...wire(), recording_mode: "notify" },
        { vaultId: VAULT, personId: PERSON },
        "B",
      ),
      (error: any) => error.code === "opening_source_changed",
    );
    assert.equal(archived.length, 0, "an existing contact is never rolled back");
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_entries").all(), before);
    assert.equal(count("relationships"), 1);
  });
  await test("the shipped Join handler stops a stale invitation with sender recovery guidance", async () => {
    const screen = ts.createSourceFile(
      "join.tsx",
      readFileSync(require.resolve("../../app/t/[token]"), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    let handler: ts.FunctionDeclaration | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name?.text === "runJoin") handler = node;
      ts.forEachChild(node, visit);
    };
    visit(screen);
    assert.ok(handler, "exercise the actual screen handler rather than a copied error map");
    const emitted = ts.transpileModule(handler.getText(screen), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    for (const code of ["opening_source_changed", "network"]) {
      const state = { stage: "preview", error: "", retryable: true, pickError: "", pickerReads: 0 };
      const joiningRef = { current: false };
      const bindings = {
        ...errors,
        token: "token",
        currentToken: { current: "token" },
        loadedToken: { current: "token" },
        invitationVersion: { current: 1 },
        groupInvitation: null,
        tab: { ...wire(), recording_mode: "notify" },
        joiningRef,
        getLocalSelf: async () => ({ name: "Me" }),
        joinTabAsContact: async () => {
          throw new errors.TabApiError(code === "network" ? 0 : 409, code, code);
        },
        t: (key: string) => key,
        setPickError: (value: string) => {
          state.pickError = value;
        },
        setPhoneError: () => {},
        setStage: (value: string) => {
          state.stage = value;
        },
        setErrorMsg: (value: string) => {
          state.error = value;
        },
        setRetryable: (value: boolean) => {
          state.retryable = value;
        },
        setVaultId: () => {},
        setContactsAttempt: () => {},
        loadFacts: async () => {
          state.pickerReads++;
          return [];
        },
        console: { warn() {} },
      };
      const run = new Function(...Object.keys(bindings), emitted + "\nreturn runJoin;")(
        ...Object.values(bindings),
      );
      await run({ vaultId: VAULT, personId: PERSON }, "Sender");
      assert.equal(joiningRef.current, false);
      if (code === "opening_source_changed") {
        assert.equal(state.stage, "error");
        assert.equal(state.error, "tab.join.openingChanged");
        assert.equal(
          state.retryable,
          false,
          "the same stale invitation has no misleading Retry button",
        );
        assert.equal(
          state.pickerReads,
          0,
          "choosing another local contact cannot repair sender history",
        );
        assert.equal(state.pickError, null);
      } else {
        assert.equal(
          state.stage,
          "pick",
          "ordinary transport failures keep their existing retry flow",
        );
        assert.equal(state.pickError, "entry.saveFailed");
        assert.equal(state.pickerReads, 1);
      }
    }
  });
  await test("a preflight failure after local contact creation also cleans up before any join request", async () => {
    afterCreatePerson = async () => {
      const prior = await seedLink("concurrent-history", { relationship_id: "new-relationship" });
      seedEntry(prior);
    };
    await assert.rejects(flows.joinTabAsContact("token", wire(), newTarget, "B"));
    assert.equal(requests.length, 0);
    assert.deepEqual(archived, ["new-person"]);
  });
  await test("unknown ordering discovered after new-contact creation is a definite pre-request cleanup", async () => {
    afterCreatePerson = async () => {
      await seedLink("concurrent-history", {
        relationship_id: "new-relationship",
        history_order: null,
      });
    };
    await assert.rejects(flows.joinTabAsContact("token", wire(), newTarget, "B"));
    assert.equal(requests.length, 0);
    assert.deepEqual(
      archived,
      ["new-person"],
      "no server request can have claimed this new contact",
    );
  });
  await test("review tap cannot cross an account switch during asynchronous authorization", async () => {
    for (const action of ["accept", "dispute", "void"] as const) {
      await reset();
      const link = await seedLink();
      seedEntry(link, "entry", action === "void" ? "a" : "b");
      const started = deferred(),
        release = deferred();
      roleWait = async () => {
        started.resolve();
        await release.promise;
      };
      const reviewing =
        action === "accept"
          ? flows.acceptEntry(link, "entry")
          : action === "dispute"
            ? flows.disputeEntry(link, "entry", "")
            : flows.voidEntry(link, "entry");
      await started.promise;
      accountId = "replacement";
      jwt = "replacement-jwt";
      bindingVersion++;
      release.resolve();
      await assert.rejects(reviewing, SessionChangedError);
      assert.equal(count("tab_outbox"), 0);
    }
  });
  await test("relink cannot cross an account switch while old history is syncing", async () => {
    await seedLink();
    const started = deferred(),
      release = deferred();
    syncWait = async () => {
      started.resolve();
      await release.promise;
    };
    const linking = flows.linkContact(PERSON, { myLabel: "A" });
    await started.promise;
    accountId = "replacement";
    jwt = "replacement-jwt";
    bindingVersion++;
    release.resolve();
    await assert.rejects(linking, SessionChangedError);
    assert.equal(requests.length, 0);
  });
  await test("late create/join acknowledgements cannot cache links into a replacement session", async () => {
    for (const action of ["create", "join"] as const) {
      await reset();
      const started = deferred(),
        release = deferred();
      requestWait = async () => {
        started.resolve();
        await release.promise;
      };
      const work =
        action === "create"
          ? flows.linkContact(PERSON, { myLabel: "A" })
          : flows.joinTabAsContact("token", wire(), { vaultId: VAULT, personId: PERSON }, "B");
      await started.promise;
      accountId = "replacement";
      jwt = "replacement-jwt";
      bindingVersion++;
      release.resolve();
      await assert.rejects(work, SessionChangedError);
      assert.equal(count("tab_links"), 0);
    }
  });
  await test("switching kaatas while authorizing a closed review never queues an old-scope action", async () => {
    const link = await seedLink();
    seedEntry(link);
    const started = deferred(),
      release = deferred();
    roleWait = async () => {
      started.resolve();
      await release.promise;
    };
    const reviewing = flows.acceptEntry(link, "entry");
    await started.promise;
    activeVault = "another-vault";
    release.resolve();
    await assert.rejects(reviewing, errors.TabAuthUnavailableError);
    assert.equal(count("tab_outbox"), 0);
  });
  console.log(`\n${passed} shared-history link regressions passed; ${failed} failed.`);
  if (failed) process.exitCode = 1;
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fixture?.close());
