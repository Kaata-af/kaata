// Run with: npm run selftest:tabs
// Synthetic fixtures only: never opens kaata.db, a device, or a user backup.
//
// Pins the mutual-tab data layer (docs/mutual-tab-design.md §4):
//   - direction mapping for both roles and the balance rule, against
//     apps/_shared/tab-vectors.json — the SAME vectors the Go service test
//     loads. tabBalanceSql is pinned twice: by exact text, and by EXECUTING
//     it on the migration-028 tables and comparing with the JS oracle.
//   - wire ⇄ hundredths conversion without floats ("0.10" + "0.20" = "0.30",
//     the MAX_ENTRY_AMOUNT edge, sign, trailing-zero trimming).
//   - migration 028's DDL, extracted from lib/db.ts source so the fixture is
//     the shipped schema (like money-selftest pins FIELD_HLC_INIT).
//   - upsertTabFromWire merge semantics: full vs incremental, optimistic-row
//     survival and clearing, the notifier counts, cursor monotonicity.
//   - the outbox: order, backoff ladder, verdict-vs-transient handling — by
//     running the REAL lib/tabs/sync.ts against an in-memory fake of the
//     /v1/tabs server (global fetch), including the authenticated legacy-party claim,
//     per-tab coalescing, the 300 ms debounce and /mine reconcile.
//   - the read-site integration in the REAL lib/db.ts (people balance CASE,
//     listEntries routing, the immutability guards, the export UNION).
// Native Expo adapters are replaced at the Node module boundary, exactly as
// person-save-selftest does. Proposal tests call the real link.ts exports.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import Database from "better-sqlite3";
import type { SQLiteTx } from "../db-tx";
import type { Entry } from "../types";
import { entryRecordedAt } from "../entry-date";
import { migrateTabProposals } from "../tabs/proposal-migration";
import { migrateSharedTabBindings } from "../shared-tab-bindings-migration";
import type {
  TabLink,
  TabResponse,
  TabRole,
  TabSettlement,
  WireEntry,
  WireTab,
} from "../tabs/types";

// App code guards dev logging with the bundler-provided __DEV__; Node has none.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

// ---------------------------------------------------------------------------
// Fixture database + Expo SQLite adapter (person-save-selftest shape)

let fixture: Database.Database;
let afterMissingRelationshipRead: (() => void) | null = null;
type ObservedRead = { sql: string; args: unknown[]; rows: number };
let observedReads: ObservedRead[] | null = null;

const sqlite = {
  execAsync: async (sql: string) => {
    fixture.exec(sql);
  },
  runAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).run(...args),
  getFirstAsync: async (sql: string, ...args: unknown[]) => {
    const row = fixture.prepare(sql).get(...args) ?? null;
    if (
      row == null &&
      sql.includes("SELECT 1 AS one FROM relationships") &&
      afterMissingRelationshipRead
    ) {
      const hook = afterMissingRelationshipRead;
      afterMissingRelationshipRead = null;
      hook();
    }
    return row;
  },
  getAllAsync: async (sql: string, ...args: unknown[]) => {
    const rows = fixture.prepare(sql).all(...args);
    observedReads?.push({ sql, args, rows: rows.length });
    return rows;
  },
  withTransactionAsync: async (callback: () => Promise<void>) => {
    fixture.exec("BEGIN");
    try {
      await callback();
      fixture.exec("COMMIT");
    } catch (error) {
      fixture.exec("ROLLBACK");
      throw error;
    }
  },
  closeAsync: async () => {},
} as unknown as SQLiteTx;

const savedModules = new Map<string, NodeJS.Module | undefined>();
function stub(name: string, exports: unknown): void {
  const filename = require.resolve(name);
  savedModules.set(filename, require.cache[filename]);
  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports: { __esModule: true, ...(exports as object) },
  } as NodeJS.Module;
}

const session = { jwt: null as string | null };
const net = { connected: true };
const ledgerEmits: Array<{ vaultId: string; origin: string }> = [];
const appState = {
  currentState: "active",
  addEventListener: (_: string, listener: (state: string) => void) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  },
};
const appStateListeners = new Set<(state: string) => void>();
const networkListeners = new Set<(state: { isConnected: boolean }) => void>();
const ledgerListeners = new Set<(vaultId: string, origin: string) => void>();

stub("expo-crypto", { randomUUID, getRandomBytes: (n: number) => randomBytes(n) });
stub("expo-localization", { getLocales: () => [{ languageCode: "en" }] });
stub("expo-sqlite", { openDatabaseAsync: async () => sqlite });
stub("react-native", {
  AppState: appState,
  Linking: { openURL: async () => {} },
  Platform: { OS: "android" },
});
stub("expo-network", {
  getNetworkStateAsync: async () => ({ isConnected: net.connected }),
  addNetworkStateListener: (listener: (state: { isConnected: boolean }) => void) => {
    networkListeners.add(listener);
    return { remove: () => networkListeners.delete(listener) };
  },
});
class SessionChangedError extends Error {
  constructor() {
    super("session_changed");
    this.name = "SessionChangedError";
  }
}
stub("../auth", {
  SessionChangedError,
  getSessionJWT: async () => session.jwt,
  captureCurrentSession: async () => {
    return { jwt: session.jwt, accountId: dbTx.getAccountIdSync() };
  },
  applyForCurrentSession: async <T>(snapshot: { jwt: string | null }, work: () => Promise<T>) => {
    if (!session.jwt || snapshot.jwt !== session.jwt) throw new SessionChangedError();
    return work();
  },
  applyForUnchangedLocalSession: async <T>(
    snapshot: { jwt: string | null },
    work: () => Promise<T>,
  ) => {
    if (snapshot.jwt !== session.jwt) throw new SessionChangedError();
    return work();
  },
});
stub("../api", { getBackendUrl: async () => "http://tabs.fixture" });
stub("../currency-sync", { ensureCurrencySyncSupported: async () => {} });
// This fixture has no persisted device identities. Keep the real membership
// lookup, but supply its account IDs without loading native key providers.
stub("../effective-account", {
  resolveAccountIdCandidates: async (accountId: string | null) => (accountId ? [accountId] : []),
});
stub("../ledger-events", {
  emitLedgerApplied: (vaultId: string, origin: string) => {
    ledgerEmits.push({ vaultId, origin });
    for (const listener of ledgerListeners) listener(vaultId, origin);
  },
  onLedgerApplied: (listener: (vaultId: string, origin: string) => void) => {
    ledgerListeners.add(listener);
    return () => ledgerListeners.delete(listener);
  },
});
// The rest is what loading the real lib/db.ts + lib/event-log.ts needs.
const publicKey = "c3ludGhldGljLXB1YmtleQ==";
stub("../mesh/device-key", {
  DeviceKeyUnavailableError: class extends Error {},
  getDevicePubkey: () => publicKey,
  ensureDeviceKey: async () => ({ pubkey_b64: publicKey }),
  readOwnDevicePubkeys: async () => ({ current: publicKey, retired: [] }),
  isOwnDevicePubkey: async (pub: string | null) => pub === publicKey,
  getDeviceSigner: async () => ({ pubkey_b64: publicKey, sign: async () => new Uint8Array(64) }),
  signWithDeviceKey: async () => new Uint8Array(64),
});
stub("../projection/role-gate", { checkRoleForEvent: async () => ({ ok: true }) });
stub("../contacts-sync", {
  joinName: (first: string, last: string | null) =>
    [first.trim(), last?.trim()].filter(Boolean).join(" "),
  upsertPersonInPhoneBook: async () => {},
});
stub("../db-health", { assertLedgerReadable: () => {} });
stub("../db-backup", { deleteLocalBackups: async () => {}, finishInterruptedRestore: () => false });
stub("../checkin-trigger", { requestImmediateCheckIn: () => {} });
stub("../projection-conflicts", { notifyProjectionConflictsChanged: () => {} });
stub("../use-vault-role", {
  invalidateVaultRoleCache: () => {},
  readVaultRole: async () => "owner",
});
stub("../projection/sweep", { scheduleSweep: () => {} });

const direction = require("../tabs/direction") as typeof import("../tabs/direction");
const wire = require("../tabs/wire") as typeof import("../tabs/wire");
const errors = require("../tabs/errors") as typeof import("../tabs/errors");
const events = require("../tabs/events") as typeof import("../tabs/events");
const tabsDb = require("../tabs/db") as typeof import("../tabs/db");
const chapters = require("../tabs/chapters") as typeof import("../tabs/chapters");
const { personSharedAccountStatus, sharedAccountLinkStatus } =
  require("../tabs/link-status") as typeof import("../tabs/link-status");
const sync = require("../tabs/sync") as typeof import("../tabs/sync");
const db = require("../db") as typeof import("../db");
const eventLog = require("../event-log") as typeof import("../event-log");
const dbTx = require("../db-tx") as typeof import("../db-tx");

// The shipped DDL, lifted from the migration itself so this fixture cannot
// drift from what initDb() creates.
const dbSource = readFileSync(require.resolve("../db"), "utf8");
const VAULT_SETTINGS_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS vault_settings[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(VAULT_SETTINGS_DDL, "all-currency reads use the shipped vault settings schema");
const MIGRATION_028_DDL = /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS tab_links[^`]*)`\)/.exec(
  dbSource,
)?.[1];
assert.ok(MIGRATION_028_DDL, "migration 028 DDL is one execAsync block in lib/db.ts");
const MIGRATION_041_DDL =
  /execAsync\(`(ALTER TABLE tab_links ADD COLUMN history_order TEXT;[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(MIGRATION_041_DDL, "migration041 preserves authoritative server history ordering");
const MIGRATION_029_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS tab_failed_ops[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(MIGRATION_029_DDL, "migration 029 preserves refused offline intent");

const MIGRATION_030_DDL =
  /execAsync\(`([^`]*ALTER TABLE tab_entries ADD COLUMN author_account_id[^`]*)`\)/.exec(
    dbSource,
  )?.[1];
assert.ok(MIGRATION_030_DDL, "migration 030 is additive identity metadata");
const MIGRATION_031_DDL =
  /execAsync\(`([^`]*ALTER TABLE tab_entries ADD COLUMN author_member_role[^`]*)`\)/.exec(
    dbSource,
  )?.[1];
assert.ok(MIGRATION_031_DDL, "migration 031 preserves recorded review evidence");
const MIGRATION_032_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS tab_settlements[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(MIGRATION_032_DDL, "migration 032 preserves server-sequence chapter boundaries");
const MIGRATION_034_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS customer_credit_limits[^`]*)`\)/.exec(
    dbSource,
  )?.[1];
assert.ok(MIGRATION_034_DDL, "migration034 preserves credit policy and deferred intent");
const MIGRATION_038_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS kaata_credit_defaults[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(MIGRATION_038_DDL, "migration038 adds the kaata default credit limit");
const EDITOR_LIMIT_DDL = /ALTER TABLE \$\{table\} ADD COLUMN restrict_editors[^`]+/.exec(
  dbSource,
)?.[0];
assert.ok(EDITOR_LIMIT_DDL, "migration040 editor credit restrictions");
const CREDIT_BASELINES_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS credit_mutation_baselines[^`]*)`\)/.exec(
    dbSource,
  )?.[1];
assert.ok(CREDIT_BASELINES_DDL, "migration040 keeps snapshot mutation baselines");
const MEMBER_CREDIT_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS vault_member_credit_permissions[^`]*)`\)/.exec(
    dbSource,
  )?.[1];
assert.ok(MEMBER_CREDIT_DDL, "migration040 member credit exceptions");
const MIGRATION_069_DDL =
  /execAsync\(`([^`]*CREATE TABLE IF NOT EXISTS hawala_outbox[^`]*)`\)/.exec(dbSource)?.[1];
assert.ok(MIGRATION_069_DDL, "migration069 keeps hawalas that wait to be sent");

const VAULT = "fixture-vault";
const SELF = "fixture-self";
const CONTACT = "fixture-contact";
const REL = "fixture-rel";
const TAB = "fixture-tab";

async function openFixture(): Promise<void> {
  fixture = new Database(":memory:");
  fixture.pragma("foreign_keys = ON");
  fixture.exec(`
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE vaults (id TEXT PRIMARY KEY, currency TEXT NOT NULL DEFAULT 'AFN');
    CREATE TABLE vault_members_mirror(vault_id TEXT,account_id TEXT,accepted_at INTEGER,revoked_at INTEGER,PRIMARY KEY(vault_id,account_id));
    CREATE TABLE users (
      id TEXT PRIMARY KEY, phone_e164 TEXT, display_name TEXT NOT NULL,
      is_local_self INTEGER NOT NULL, google_sub TEXT, account_id TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      archived_at INTEGER, field_hlcs TEXT
    );
    CREATE TABLE relationships (
      id TEXT PRIMARY KEY, user_a_id TEXT NOT NULL REFERENCES users(id),
      user_b_id TEXT NOT NULL REFERENCES users(id), context TEXT NOT NULL,
      vault_id TEXT NOT NULL REFERENCES vaults(id), created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, archived_at INTEGER, field_hlcs TEXT
    );
    CREATE TABLE entries (
      id TEXT PRIMARY KEY, vault_id TEXT NOT NULL REFERENCES vaults(id),
      relationship_id TEXT NOT NULL REFERENCES relationships(id),
      type TEXT NOT NULL, amount_afn INTEGER NOT NULL, note TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      proposed_by_user_id TEXT REFERENCES users(id), current_event_id TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0, is_settled INTEGER NOT NULL DEFAULT 0,
      accepted_at INTEGER, disputed_at INTEGER, disputed_reason TEXT,
      settled_at INTEGER, deleted_at INTEGER, field_hlcs TEXT
    );
    CREATE TABLE settlements (
      id TEXT PRIMARY KEY, vault_id TEXT, relationship_id TEXT NOT NULL,
      settled_at_ms INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
    -- The real thing (person-save-selftest's copy): the guards are asserted by
    -- counting it while empty, but the post-unlink case actually appends
    -- through applyEvent, which needs every column including author_seq.
    CREATE TABLE event_log (
      event_id TEXT PRIMARY KEY, event_type TEXT NOT NULL, vault_id TEXT,
      target_id TEXT NOT NULL, relationship_id TEXT,
      hlc_physical_ms INTEGER NOT NULL, hlc_logical INTEGER NOT NULL,
      hlc_device_id TEXT NOT NULL, device_id TEXT NOT NULL,
      author_user_id_local_only TEXT NOT NULL, actor_account_id TEXT,
      payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), payload_schema INTEGER NOT NULL,
      appended_at INTEGER NOT NULL, server_acked_at INTEGER, rejected_at INTEGER,
      origin TEXT NOT NULL, event_sig_b64 TEXT, signer_device_pubkey TEXT,
      ingested_at INTEGER NOT NULL, applied_at INTEGER, author_seq INTEGER,
      quarantine_reason TEXT, tombstone_reason TEXT, UNIQUE(vault_id, device_id, author_seq)
    );
    ${VAULT_SETTINGS_DDL}
    ALTER TABLE vault_settings ADD COLUMN customer_number_event_id TEXT;
    ${MIGRATION_028_DDL}
    ${MIGRATION_029_DDL}
    ${MIGRATION_030_DDL}
    ${MIGRATION_031_DDL}
    ${MIGRATION_032_DDL}
    ${MIGRATION_041_DDL}
    ${MIGRATION_034_DDL}
    ${MIGRATION_038_DDL}
    ${EDITOR_LIMIT_DDL!.replace("${table}", "customer_credit_limits")};
    ${EDITOR_LIMIT_DDL!.replace("${table}", "kaata_credit_defaults")};
    ${CREDIT_BASELINES_DDL}
    ${MEMBER_CREDIT_DDL}
    ${MIGRATION_069_DDL}
    INSERT INTO vaults(id,currency) VALUES ('${VAULT}', 'AFN');
    INSERT INTO users VALUES ('${SELF}', '+93700111222', 'Synthetic Owner', 1, NULL, NULL, 1, 1, NULL, NULL);
    INSERT INTO users VALUES ('${CONTACT}', '+93700333444', 'Synthetic Contact', 0, NULL, NULL, 1, 1, NULL, NULL);
    INSERT INTO relationships VALUES ('${REL}', '${SELF}', '${CONTACT}', 'peer', '${VAULT}', 1, 1, NULL, NULL);
  `);
  fixture.exec(`ALTER TABLE vaults ADD COLUMN legacy_currency TEXT DEFAULT 'AFN';
    ALTER TABLE vaults ADD COLUMN default_entry_currency TEXT DEFAULT 'AFN';
    ALTER TABLE entries ADD COLUMN currency TEXT DEFAULT 'AFN';
    ALTER TABLE entries ADD COLUMN transfer_id TEXT;
    ALTER TABLE entries ADD COLUMN hawala_id TEXT;
    ALTER TABLE entries ADD COLUMN transfer_side TEXT;
    ALTER TABLE entries ADD COLUMN receipt_method TEXT;
    ALTER TABLE tab_entries ADD COLUMN receipt_method TEXT;
    ALTER TABLE settlements ADD COLUMN currency TEXT DEFAULT 'AFN';
    ALTER TABLE customer_credit_limits ADD COLUMN currency TEXT NOT NULL DEFAULT 'AFN';
    ALTER TABLE kaata_credit_defaults ADD COLUMN currency TEXT NOT NULL DEFAULT 'AFN';
    DROP INDEX idx_tab_links_open_rel;
    CREATE UNIQUE INDEX idx_tab_links_open_rel ON tab_links(relationship_id,currency) WHERE closed_at IS NULL;`);
  await migrateSharedTabBindings(sqlite as never);
  await migrateTabProposals(sqlite as never);
  fixture.exec(`CREATE TABLE IF NOT EXISTS book_cashbook
    (vault_id TEXT,kind TEXT,id TEXT,pending TEXT,sending TEXT,confirmed TEXT)`);
  fixture.exec(`CREATE TABLE IF NOT EXISTS book_inventory
    (vault_id TEXT,kind TEXT,id TEXT,pending TEXT,sending TEXT,confirmed TEXT)`);
  fixture.exec(`CREATE TABLE IF NOT EXISTS tally_media_outbox
    (id TEXT, vault_id TEXT, scope TEXT, entry_id TEXT, data BLOB)`);
  dbTx._resetDbHandleForReset();
  dbTx.setInstallIdCache("fixture-device");
  dbTx.setLocalSelfUserIdCache(SELF);
  dbTx.setActiveVaultIdCache(VAULT);
  dbTx.setAccountIdCache(null);
  session.jwt = "jwt-1";
  net.connected = true;
  appState.currentState = "active";
  ledgerEmits.length = 0;
  server.reset();
  afterMissingRelationshipRead = null;
  observedReads = null;
  // Finish the lazy database open, including its restore-module import, before
  // a test starts driving the loop or its timers.
  await dbTx.getDb();
}

function count(table: string, where = ""): number {
  return (fixture.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n;
}

// ---------------------------------------------------------------------------
// In-memory /v1/tabs server behind global fetch.

type ServerEntry = WireEntry;
type FailNext = { status: number; code: string } | { network: true } | null;

const server = {
  rev: 0,
  closedAt: null as number | null,
  closedReason: null as WireTab["closed_reason"],
  entries: [] as ServerEntry[],
  parties: {
    a: { label: "Synthetic Shop", joined_at_ms: 1_000, bound: false },
    b: { label: "", joined_at_ms: null, bound: false } as import("../tabs/types").WireParty,
  },
  tokens: { a: "tok-a", b: "tok-b" },
  /** Which party a Bearer JWT resolves to; null = the account is not bound. */
  jwtRole: null as TabRole | null,
  bothRoles: false,
  revokedMineVaults: new Set<string>(),
  calls: [] as string[],
  failNext: null as FailNext,
  mine: [] as Array<{
    tab: WireTab;
    role: TabRole;
    vault_id: string | null;
    relationship_id: string | null;
    linked_at_ms?: number;
  }>,
  invitationDeclinedAt: undefined as number | undefined,
  reset() {
    this.rev = 0;
    this.closedAt = null;
    this.closedReason = null;
    this.entries = [];
    this.parties = {
      a: { label: "Synthetic Shop", joined_at_ms: 1_000, bound: false },
      b: { label: "", joined_at_ms: null, bound: false },
    };
    this.jwtRole = "a";
    this.bothRoles = false;
    this.revokedMineVaults.clear();
    this.calls = [];
    this.failNext = null;
    this.mine = [];
    this.invitationDeclinedAt = undefined;
  },
  seed(
    entry: Partial<ServerEntry> & Pick<ServerEntry, "created_by" | "direction" | "amount">,
  ): ServerEntry {
    const e: ServerEntry = {
      id: entry.id ?? randomUUID(),
      seq: this.entries.length + 1,
      rev: ++this.rev,
      kind: "entry",
      note: null,
      occurred_at_ms: 10_000 + this.entries.length,
      created_at_ms: 10_000 + this.entries.length,
      status: "pending",
      status_at_ms: null,
      dispute_reason: null,
      voids_entry_id: null,
      voided_by_entry_id: null,
      ...entry,
    };
    this.entries.push(e);
    return e;
  },
  view(you: TabRole): WireTab {
    const bal = (role: TabRole) =>
      wire.minorToWire(
        direction.tabBalanceMinor(
          role,
          this.entries.map((e) => ({ ...e, amount_minor: wire.wireToMinor(e.amount) })),
        ),
      );
    const other = direction.otherRole(you);
    return {
      id: TAB,
      recording_mode: "review",
      currency: "AFN",
      invitation_declined_at_ms: you === "a" ? this.invitationDeclinedAt : undefined,
      rev: this.rev,
      created_at_ms: 1_000,
      closed_at_ms: this.closedAt,
      closed_reason: this.closedReason,
      closed_by: this.closedAt ? "a" : null,
      you,
      parties: { a: { ...this.parties.a }, b: { ...this.parties.b } },
      balance: { a: bal("a"), b: bal("b") },
      pending_for_you: this.entries.filter(
        (e) =>
          e.created_by === other &&
          e.status === "pending" &&
          !e.voided_by_entry_id &&
          e.kind !== "void",
      ).length,
    };
  },
};

type FakeResponse = {
  ok: boolean;
  status: number;
  headers: { get: (k: string) => string | null };
  text: () => Promise<string>;
  json: () => Promise<unknown>;
};

function reply(status: number, body: unknown): FakeResponse {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

function errorReply(status: number, code: string): FakeResponse {
  return reply(status, { error: code, error_code: code });
}

const fakeFetch = async (
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<FakeResponse> => {
  const method = init.method ?? "GET";
  const u = new URL(url);
  server.calls.push(`${method} ${u.pathname}${u.search}`);
  if (server.failNext) {
    const f = server.failNext;
    server.failNext = null;
    if ("network" in f) throw new TypeError("Network request failed");
    return errorReply(f.status, f.code);
  }
  const authz = init.headers?.Authorization ?? "";
  let role: TabRole | null = null;
  if (authz === `Tab ${server.tokens.a}`) role = "a";
  else if (authz === `Tab ${server.tokens.b}`) role = "b";
  else if (authz === "Bearer jwt-1") role = server.jwtRole;
  if (
    authz === "Bearer jwt-1" &&
    server.bothRoles &&
    ["a", "b"].includes(init.headers?.["X-Kaata-Party"] ?? "")
  )
    role = init.headers!["X-Kaata-Party"] as TabRole;
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};

  if (u.pathname === "/v1/sync/capabilities")
    return reply(200, { notification_only_tallies: true, one_way_tallies: true });
  if (u.pathname === "/v1/tabs/mine") {
    if (!authz.startsWith("Bearer ")) return errorReply(401, "unauthorized");
    if (server.revokedMineVaults.has(u.searchParams.get("vault_id") ?? ""))
      return errorReply(403, "membership_revoked");
    return reply(200, {
      tabs:
        server.bothRoles && u.searchParams.has("vault_id")
          ? server.mine.filter((item) => item.vault_id === u.searchParams.get("vault_id"))
          : server.mine,
    });
  }
  if (u.pathname.endsWith("/bind") && authz === "Bearer jwt-1" && body.token === server.tokens.a) {
    server.jwtRole = "a";
    return reply(200, { tab: server.view("a"), entries: server.entries, full: true });
  }
  if (!role) return errorReply(404, "tab_not_found");
  const m = /^\/v1\/tabs\/([^/]+)(?:\/(.*))?$/.exec(u.pathname);
  if (!m || m[1] !== TAB) return errorReply(404, "tab_not_found");
  const action = m[2] ?? "";

  if (method === "GET" && !action) {
    const after = Number(u.searchParams.get("after_rev") ?? "0");
    const resp: TabResponse = {
      tab: server.view(role),
      entries: server.entries.filter((e) => e.rev > after).sort((x, y) => x.rev - y.rev),
      full: after === 0,
    };
    return reply(200, resp);
  }
  if (server.closedAt != null && action !== "") return errorReply(409, "tab_closed");
  if (action === "entries") {
    const existing = server.entries.find((e) => e.id === body.id);
    if (existing)
      return reply(200, { entry: existing, tab: server.view(role), duplicate_hint: null });
    const entry = server.seed({
      id: String(body.id),
      created_by: role,
      status: server.view(role).recording_mode === "review" ? "pending" : "recorded",
      direction: body.direction as ServerEntry["direction"],
      amount: String(body.amount),
      receipt_method: body.receipt_method as ServerEntry["receipt_method"],
      note: (body.note as string | null) ?? null,
      occurred_at_ms: Number(body.occurred_at_ms),
      created_at_ms: Number(body.occurred_at_ms),
    });
    const twin = server.entries.find(
      (e) =>
        e.id !== entry.id &&
        e.created_by !== role &&
        e.kind !== "void" &&
        !e.voided_by_entry_id &&
        e.amount === entry.amount &&
        // SAME absolute direction: B pays A 500 → both sides write b_to_a
        // (mirrors duplicateHint in internal/tabs/service.go).
        e.direction === entry.direction &&
        Math.abs(e.occurred_at_ms - entry.occurred_at_ms) <= 24 * 3_600_000,
    );
    return reply(201, {
      entry,
      tab: server.view(role),
      duplicate_hint: twin
        ? { entry_id: twin.id, by: twin.created_by, at_ms: twin.occurred_at_ms }
        : null,
    });
  }
  const em = /^entries\/([^/]+)\/(accept|dispute|void)$/.exec(action);
  if (em) {
    const target = server.entries.find((e) => e.id === em[1]);
    if (!target) return errorReply(404, "tab_not_found");
    if (target.voided_by_entry_id) return errorReply(409, "already_voided");
    if (em[2] === "void") {
      if (target.created_by !== role) return errorReply(403, "not_author");
      if (target.status !== "pending") return errorReply(409, "review_final");
      const voidRow = server.seed({
        created_by: role,
        direction: target.direction === "a_to_b" ? "b_to_a" : "a_to_b",
        amount: target.amount,
        kind: "void",
        status: "accepted",
        voids_entry_id: target.id,
      });
      target.voided_by_entry_id = voidRow.id;
      target.rev = ++server.rev;
      return reply(201, { voided: target, void: voidRow });
    }
    if (target.created_by === role) return errorReply(403, "own_entry");
    const status = em[2] === "accept" ? "accepted" : "disputed";
    const reason = em[2] === "dispute" ? String(body.reason ?? "").trim() : null;
    if (target.status === status && (reason == null || target.dispute_reason === reason))
      return reply(200, { entry: target, tab: server.view(role) });
    if (target.status !== "pending") return errorReply(409, "review_final");
    if (body.expected_rev && body.expected_rev !== target.rev)
      return errorReply(409, "stale_review");
    target.status = status;
    target.status_at_ms = 20_000;
    target.dispute_reason = reason;
    target.rev = ++server.rev;
    return reply(200, { entry: target, tab: server.view(role), duplicate_hint: null });
  }
  if (action === "label") {
    server.parties[role].label = String(body.label);
    server.rev++;
    return reply(200, { tab: server.view(role), entries: [], full: false });
  }
  if (action === "close") {
    server.closedAt = 30_000;
    server.rev++;
    return reply(200, { tab: server.view(role), entries: [], full: false });
  }
  return errorReply(404, "tab_not_found");
};
(globalThis as { fetch: unknown }).fetch = fakeFetch;

// ---------------------------------------------------------------------------
// Helpers

function link(over: Partial<TabLink> = {}): TabLink {
  return {
    tab_id: TAB,
    history_order: "1",
    vault_id: VAULT,
    relationship_id: REL,
    role: "a",
    currency: "AFN",
    party_token: "tok-a",
    my_label: "Synthetic Shop",
    other_label: "",
    other_joined_at: null,
    invite_url: "https://kaata.af/t/tok-b",
    rev: 0,
    closed_at: null,
    linked_at: 5_000,
    last_synced_at: null,
    last_error: null,
    ...over,
  };
}

function storedLink(): TabLink {
  return fixture.prepare("SELECT * FROM tab_links WHERE tab_id = ?").get(TAB) as TabLink;
}

function drainFixtureWork(): Promise<void> {
  // SQLite and fetch are in-memory adapters. Their async replies settle
  // before the next turn unless a test is deliberately holding a reply.
  return new Promise((resolve) => setImmediate(resolve));
}

async function deliverTabPokes(count: number): Promise<void> {
  const before = server.calls.length;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    for (let i = 0; i < count; i++) sync.requestTabSync(TAB);
    mock.timers.tick(299);
    await drainFixtureWork();
    assert.equal(server.calls.length, before, "a live poke waits for the debounce");
    mock.timers.tick(1);
    await drainFixtureWork();
  } finally {
    mock.timers.reset();
  }
}

/** The server has already produced its response; only delivery to the phone
 * is delayed. Session changes here exercise the real sync response guards. */
function holdResponse(method: string, pathname: string) {
  const previous = globalThis.fetch;
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  globalThis.fetch = async (...args: Parameters<typeof fetch>) => {
    const response = await previous(...args);
    if ((args[1]?.method ?? "GET") === method && new URL(String(args[0])).pathname === pathname) {
      arrived();
      await gate;
    }
    return response;
  };
  return {
    release,
    restore: () => {
      globalThis.fetch = previous;
    },
    wait: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          ready,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`No delayed response: ${method} ${pathname}`)),
              2000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function tabCacheSnapshot() {
  return ["tab_links", "tab_entries", "tab_outbox", "tab_failed_ops", "tab_settlements"].map(
    (table) => [table, fixture.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()],
  );
}

let passed = 0;
let failed = 0;
async function test(name: string, run: () => Promise<void> | void): Promise<void> {
  await openFixture();
  try {
    await run();
    console.log(`PASS ${++passed}: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`, error);
  } finally {
    fixture.close();
  }
}

type Vector = {
  name: string;
  role: TabRole;
  entries: Array<{
    direction: "a_to_b" | "b_to_a";
    amount: string;
    kind: "entry" | "opening" | "void";
    voided: boolean;
    status: "pending" | "accepted" | "disputed";
  }>;
  expected: string;
};
const vectors = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "..", "_shared", "tab-vectors.json"), "utf8"),
) as { cases: Vector[] };

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await test("same-millisecond private settlement markers count one chapter without rewriting either marker", async () => {
    const realNow = Date.now;
    Date.now = () => 1_000;
    try {
      await db.createEntryDetailed(CONTACT, "debt", 10, null);
      await db.createEntryDetailed(CONTACT, "payment", 10, null);
      const first = await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      const firstMarker = fixture
        .prepare("SELECT * FROM settlements WHERE id=?")
        .get(first.event_id);
      const second = await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      assert.notEqual(first.event_id, second.event_id);
      assert.equal(count("settlements"), 2, "distinct signed markers remain intact");
      assert.deepEqual(await db.getSettlementSummary(CONTACT, "AFN"), {
        count: 1,
        lastSettledAtMs: 1_000,
      });
      assert.deepEqual(
        fixture.prepare("SELECT * FROM settlements WHERE id=?").get(first.event_id),
        firstMarker,
      );
      assert.equal(
        (
          fixture
            .prepare("SELECT settled_at_ms FROM settlements WHERE id=?")
            .get(second.event_id) as any
        ).settled_at_ms,
        1_000,
      );
      assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 0);
    } finally {
      Date.now = realNow;
    }
  });
  await test("backdated private tallies stay in the open settlement chapter and zero can settle", async () => {
    const realNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    try {
      const save = (type: "debt" | "payment", amount: number, occurredAtMs: number) =>
        db.createEntryDetailed(CONTACT, type, amount, null, { occurredAtMs, currency: "AFN" });
      const oldGive = await save("debt", 3100, 100);
      now = 2_000;
      await save("payment", 3100, 200);
      now = 3_000;
      await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        1,
      );
      now = 4_000;
      const backdated = await save("debt", 2660, 50);
      now = 5_000;
      const received = await save("payment", 2660, 5_000);
      const rows = await db.listEntries(CONTACT);
      const summary = await db.getSettlementSummary(CONTACT);
      const open = rows.filter((row) => entryRecordedAt(row) > summary.lastSettledAtMs!);
      assert.deepEqual(
        new Set(open.map((row) => row.id)),
        new Set([backdated.entry_id, received.entry_id]),
      );
      assert.equal(
        open.reduce((balance, row) => balance + (row.type === "debt" ? 1 : -1) * row.amount_afn, 0),
        0,
      );
      assert.equal((await db.getPerson(CONTACT))?.balance, 0);
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        0,
        "a later zero chapter needs deliberate settlement",
      );
      assert.equal(summary.count, 1, "the backdated row cannot fabricate another closed chapter");
      assert.equal((await db.getEntry(backdated.entry_id))?.recorded_at_ms, 4_000);
      assert.equal(
        (await db.listEntriesForExport(VAULT)).find((row) => row.id === backdated.entry_id)
          ?.recorded_at_ms,
        4_000,
      );
      // Editing the business date of an OPEN row must not freeze it into a
      // closed chapter or change the money/order that the settlement covers.
      await db.updateEntry(backdated.entry_id, 2660, "backdated correction", 25);
      assert.equal((await db.getEntry(backdated.entry_id))?.recorded_at_ms, 4_000);
      await assert.rejects(
        db.updateEntry(oldGive.entry_id, 3100, "closed history"),
        db.SettledChapterError,
      );
      const before = fixture
        .prepare("SELECT id,type,amount_afn,created_at,field_hlcs FROM entries ORDER BY id")
        .all();
      now = 6_000;
      await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        1,
      );
      assert.equal((await db.getSettlementSummary(CONTACT)).count, 2);
      assert.deepEqual(
        fixture
          .prepare("SELECT id,type,amount_afn,created_at,field_hlcs FROM entries ORDER BY id")
          .all(),
        before,
        "settling never edits dates, amounts or signed field history",
      );
      await assert.rejects(
        db.updateEntry(backdated.entry_id, 2660, "after settlement"),
        db.SettledChapterError,
      );
      await assert.rejects(db.softDeleteEntry(backdated.entry_id), db.SettledChapterError);
      assert.equal((await db.getPerson(CONTACT))?.balance, 0);
    } finally {
      Date.now = realNow;
    }
  });
  await test("private settlement uses recording time across future business dates and lagging/same-ms clocks", async () => {
    const realNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    try {
      const save = (type: "debt" | "payment", occurredAtMs: number, currency = "AFN") =>
        db.createEntryDetailed(CONTACT, type, 10, null, { occurredAtMs, currency });
      await save("debt", 8_000_000);
      await save("payment", 1);
      await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      assert.equal(
        (await db.getSettlementSummary(CONTACT)).lastSettledAtMs,
        1_000,
        "a future business day does not push the ruling-off time into the future",
      );
      now = 500;
      const give = await save("debt", 10);
      const receive = await save("payment", 20);
      for (const id of [give.entry_id, receive.entry_id])
        assert.equal((await db.getEntry(id))?.recorded_at_ms, 1_001);
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        0,
      );
      await eventLog.appendEntrySettled({ relationshipId: REL, currency: "AFN" });
      assert.equal(
        (await db.getSettlementSummary(CONTACT)).lastSettledAtMs,
        1_001,
        "a lagging device still covers the rows visible inside the write transaction",
      );
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        1,
      );
      assert.equal((await db.getSettlementSummary(CONTACT)).count, 2);
      const usd = await save("debt", 5, "USD");
      assert.equal(
        (await db.getEntry(usd.entry_id))?.recorded_at_ms,
        500,
        "AFN settlement cannot shift a USD save into another period",
      );
      assert.equal((await db.getPerson(CONTACT, "USD"))?.balance, 10);
      assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 0);
    } finally {
      Date.now = realNow;
    }
  });
  await test("private currency edits check destination settlement by immutable recording time, never business date", async () => {
    session.jwt = null;
    fixture.exec(
      "ALTER TABLE vaults ADD COLUMN archived_at INTEGER; ALTER TABLE entries ADD COLUMN original_currency TEXT",
    );
    const realNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    try {
      const save = (type: "debt" | "payment", currency: string, occurredAtMs = now) =>
        db.createEntryDetailed(CONTACT, type, 10, null, { occurredAtMs, currency });
      await save("debt", "USD");
      await save("payment", "USD");
      now = 2_000;
      const older = await save("debt", "AFN", 100_000);
      now = 3_000;
      await eventLog.appendEntrySettled({ relationshipId: REL, currency: "USD" });
      await assert.rejects(
        db.updateEntry(older.entry_id, 10, null, 100_000, "USD"),
        db.SettledChapterError,
        "future business date cannot move an older recorded tally into a closed destination chapter",
      );
      now = 4_000;
      const newer = await save("debt", "AFN", 1);
      await db.updateEntry(newer.entry_id, 10, "moved", 1, "USD");
      assert.equal(
        (await db.getEntry(newer.entry_id))?.currency,
        "USD",
        "newly recorded backdated tally remains open in the destination",
      );
      assert.equal((await db.getEntry(newer.entry_id))?.recorded_at_ms, 4_000);
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT, "USD")).find((person) => person.id === CONTACT)
          ?.is_settled,
        0,
      );
      assert.equal((await db.getPerson(CONTACT, "USD"))?.balance, 10);
    } finally {
      Date.now = realNow;
    }
  });
  await test("an existing incoherent private chapter can be deliberately settled at full zero without rewriting history", async () => {
    const realNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    try {
      await db.createEntryDetailed(CONTACT, "debt", 3100, null, { occurredAtMs: 100 });
      await db.createEntryDetailed(CONTACT, "payment", 3100, null, { occurredAtMs: 200 });
      // Older apps could choose a future cutoff from a BUSINESS date and
      // later record a backdated tally under it. Preserve that exact evidence.
      now = 2_000;
      await eventLog.appendEntrySettled({ relationshipId: REL, settledAtMs: 10_000 });
      fixture
        .prepare(
          `INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,currency,created_at,updated_at,field_hlcs)
        VALUES('legacy-backdated',?,?,'debt',2660,'AFN',50,4000,?)`,
        )
        .run(VAULT, REL, JSON.stringify({ recorded_at_ms: { pms: 4000, l: 0, did: "" } }));
      now = 20_000;
      await db.createEntryDetailed(CONTACT, "payment", 2660, null, { occurredAtMs: 20_000 });
      const rows = await db.listEntries(CONTACT);
      const boundary = (await db.getSettlementSummary(CONTACT)).lastSettledAtMs!;
      assert.equal(
        rows
          .filter((row) => entryRecordedAt(row) > boundary)
          .reduce((sum, row) => sum + (row.type === "debt" ? 1 : -1) * row.amount_afn, 0),
        -2660,
        "the preserved legacy chapter is incoherent",
      );
      assert.equal((await db.getPerson(CONTACT))?.balance, 0);
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        0,
        "zero alone does not silently clear the account",
      );
      const before = fixture.prepare("SELECT * FROM entries ORDER BY id").all();
      await eventLog.appendEntrySettled({ relationshipId: REL });
      assert.equal(
        (await db.listAllPeopleForSearch(VAULT)).find((person) => person.id === CONTACT)
          ?.is_settled,
        1,
      );
      assert.equal((await db.getSettlementSummary(CONTACT)).lastSettledAtMs, 20_000);
      assert.deepEqual(fixture.prepare("SELECT * FROM entries ORDER BY id").all(), before);
      assert.equal(
        (
          fixture
            .prepare("SELECT settled_at_ms FROM settlements ORDER BY settled_at_ms LIMIT 1")
            .get() as any
        ).settled_at_ms,
        10_000,
        "repair appends a real marker and preserves the old cutoff",
      );
    } finally {
      Date.now = realNow;
    }
  });
  await test("private settlement waits for pending credit money in either affected currency, not unrelated or resolved intents", async () => {
    const given = (await db.createEntryDetailed(CONTACT, "debt", 10, null, { currency: "AFN" }))
      .entry_id;
    await db.createEntryDetailed(CONTACT, "payment", 10, null, { currency: "AFN" });
    const intent = (id: string, eventType: string, payload: unknown, target = id) => {
      fixture
        .prepare(
          `INSERT INTO event_log(event_id,event_type,vault_id,target_id,relationship_id,
        hlc_physical_ms,hlc_logical,hlc_device_id,device_id,author_user_id_local_only,payload_json,payload_schema,appended_at,origin,ingested_at)
        VALUES(?,?,?,?,?,1,0,'fixture-device','fixture-device',?,?,1,1,'local',1)`,
        )
        .run(id, eventType, VAULT, target, REL, SELF, JSON.stringify(payload));
      fixture
        .prepare(
          "INSERT INTO credit_admission_intents(event_id,vault_id,relationship_id,status) VALUES(?,?,?,'pending')",
        )
        .run(id, VAULT, REL);
    };
    const settle = (currency: string) =>
      eventLog.appendEntrySettled({ relationshipId: REL, currency });
    const pendingError = (error: unknown) =>
      error instanceof errors.TabApiError && error.code === "credit_confirmation_pending";
    intent("pending-usd", "entry_created", {
      entry_id: "pending-usd",
      relationship_id: REL,
      type: "debt",
      amount_afn: 1,
      currency: "USD",
      occurred_at_ms: 1,
      recorded_at_ms: 1,
    });
    await settle("AFN");
    await assert.rejects(settle("USD"), pendingError);
    fixture
      .prepare("UPDATE credit_admission_intents SET status='refused' WHERE event_id='pending-usd'")
      .run();
    await settle("USD");
    intent(
      "pending-move",
      "entry_amended",
      { changes: { amount_afn: 10, currency: "USD" } },
      given,
    );
    const before = count("settlements");
    await assert.rejects(
      settle("AFN"),
      pendingError,
      "a pending currency move still affects its source",
    );
    await assert.rejects(
      settle("USD"),
      pendingError,
      "a pending currency move also affects its destination",
    );
    assert.equal(count("settlements"), before);
    fixture.prepare("UPDATE event_log SET server_acked_at=10 WHERE event_id='pending-move'").run();
    await assert.rejects(
      settle("USD"),
      pendingError,
      "acknowledged but not projected money is still pending",
    );
    fixture.prepare("UPDATE event_log SET applied_at=10 WHERE event_id='pending-move'").run();
    await settle("USD");
    intent("pending-delete", "entry_deleted", {}, given);
    await assert.rejects(settle("AFN"), pendingError);
    await settle("USD");
    fixture
      .prepare(
        "UPDATE credit_admission_intents SET status='refused' WHERE event_id='pending-delete'",
      )
      .run();
    intent("pending-note", "entry_amended", { changes: { note: "does not move money" } }, given);
    await settle("AFN");
    assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 0);
    assert.equal(
      count("entries"),
      2,
      "pending settlement checks never apply or discard financial intents",
    );
  });
  for (const scope of ["private", "shared-a", "shared-b"] as const) {
    for (const type of ["debt", "payment"] as const) {
      await test(`credit warnings survive ${scope} ${type} saves in both balance directions`, async () => {
        fixture
          .prepare(
            `INSERT INTO customer_credit_limits
             (vault_id,relationship_id,currency,max_collect_minor,max_pay_minor,mode,updated_at_ms)
             VALUES (?,?,?,10000,7500,'warn',1)`,
          )
          .run(VAULT, REL, "AFN");
        if (scope !== "private") {
          const role = scope === "shared-a" ? "a" : "b";
          server.jwtRole = role;
          server.parties.b.joined_at_ms = 2_000;
          await tabsDb.upsertTabLink(
            link({
              role,
              party_token: `tok-${role}`,
              other_joined_at: 2_000,
              last_synced_at: 5_000,
            }),
          );
        }
        const cap = type === "debt" ? 100 : 75;
        const save = (kind: "debt" | "payment", amount: number) =>
          db.createEntryDetailed(CONTACT, kind, amount, null, { currency: "AFN" });
        assert.equal((await save(type, cap)).credit_warning, false, "the exact cap is allowed");
        assert.equal(
          (await save(type, 0.01)).credit_warning,
          true,
          "save checks the resulting balance, independently of the typing preview",
        );
        assert.equal(
          (await save(type, 0.01)).credit_warning,
          true,
          "further exposure above either cap still warns",
        );
        assert.equal(
          (await save(type === "debt" ? "payment" : "debt", 1)).credit_warning,
          false,
          "a repayment towards zero does not warn",
        );
      });
    }
  }
  await test("recording mode helpers preserve legacy access and restrict only one-way recipients", () => {
    const recording = require("../tabs/recording-mode") as typeof import("../tabs/recording-mode");
    assert.equal(recording.canWriteSharedTallies(null), true);
    assert.equal(recording.canWriteSharedTallies(undefined), true);
    for (const mode of [undefined, "review", "notify", "notify_one_way"] as const) {
      for (const role of ["a", "b"] as const) {
        const current = { role, recording_mode: mode, recording_mode_known: 1 as const };
        assert.equal(
          recording.canWriteSharedTallies(current),
          mode !== "notify_one_way" || role === "a",
        );
        assert.equal(
          recording.canWriteSharedTallies({ ...current, recording_mode_known: 0 }),
          false,
        );
      }
      assert.equal(
        recording.isNotificationOnlyMode(mode),
        mode === "notify" || mode === "notify_one_way",
      );
    }
    for (const mode of [null, "", "future_mode", 1, {}])
      assert.equal(recording.isTabRecordingMode(mode), false);
    assert.equal(
      recording.canWriteSharedTallies({
        role: "a",
        recording_mode: "future_mode" as TabLink["recording_mode"],
      }),
      false,
    );
  });
  await test("direction: the same wire row reads as I-gave on one phone and I-received on the other", () => {
    assert.equal(direction.entryTypeFor("a", "a_to_b"), "debt");
    assert.equal(direction.entryTypeFor("b", "a_to_b"), "payment");
    assert.equal(direction.entryTypeFor("a", "b_to_a"), "payment");
    assert.equal(direction.entryTypeFor("b", "b_to_a"), "debt");
    assert.equal(direction.directionFor("a", "debt"), "a_to_b");
    assert.equal(direction.directionFor("a", "payment"), "b_to_a");
    assert.equal(direction.directionFor("b", "debt"), "b_to_a");
    assert.equal(direction.directionFor("b", "payment"), "a_to_b");
    for (const role of ["a", "b"] as const)
      for (const type of ["debt", "payment"] as const)
        assert.equal(direction.entryTypeFor(role, direction.directionFor(role, type)), type);
    const live = {
      direction: "a_to_b" as const,
      amount_minor: 500,
      kind: "entry" as const,
      voided_by_entry_id: null,
    };
    assert.equal(direction.signedMinorFor("a", live), 500);
    assert.equal(direction.signedMinorFor("b", live), -500);
    assert.equal(direction.signedMinorFor("a", { ...live, kind: "void" }), 0);
    assert.equal(direction.signedMinorFor("a", { ...live, voided_by_entry_id: "x" }), 0);
    assert.equal(direction.signedMinorFor("b", { ...live, kind: "opening" }), -500);
  });

  await test("shared vectors: JS oracle and the SQL fragment agree with Go on every case", async () => {
    assert.ok(vectors.cases.length >= 9, "vectors loaded");
    // Exact text: the fragment is pasted into lib/db.ts joins, so a change
    // here must be a deliberate one on both sides.
    assert.equal(
      direction.tabBalanceSql("tl.role", "te"),
      `COALESCE(SUM(CASE
    WHEN te.kind IN ('entry','opening') AND te.voided_by_entry_id IS NULL AND te.status <> 'disputed' AND te.direction = CASE WHEN tl.role = 'a' THEN 'a_to_b' ELSE 'b_to_a' END THEN te.amount_minor
    WHEN te.kind IN ('entry','opening') AND te.voided_by_entry_id IS NULL AND te.status <> 'disputed' THEN -te.amount_minor
    ELSE 0 END), 0)`,
    );
    assert.throws(() => direction.tabBalanceSql("tl.role", "te; DROP TABLE te"));
    assert.throws(() => direction.tabBalanceSql("'a' OR 1=1", "te"));
    for (const c of vectors.cases) {
      const rows = c.entries.map((e) => ({
        direction: e.direction,
        amount_minor: wire.wireToMinor(e.amount),
        kind: e.kind,
        status: e.status,
        voided_by_entry_id: e.voided ? "void-row" : null,
      }));
      const minor = direction.tabBalanceMinor(c.role, rows);
      assert.equal(wire.minorToWire(minor), c.expected, `oracle: ${c.name}`);
      // Execute the fragment on the shipped tables, both call shapes db.ts uses.
      const tabId = `vec-${randomUUID()}`;
      fixture
        .prepare(
          `INSERT INTO tab_links (tab_id, vault_id, relationship_id, role, currency, linked_at)
           VALUES (?, ?, ?, ?, 'AFN', 1)`,
        )
        .run(tabId, VAULT, `rel-${tabId}`, c.role);
      const insert = fixture.prepare(
        `INSERT INTO tab_entries (id, tab_id, seq, rev, created_by, direction, amount_minor, kind,
           occurred_at, created_at, status, voided_by_entry_id, local_pending)
         VALUES (?, ?, ?, ?, 'a', ?, ?, ?, 1, 1, ?, ?, 0)`,
      );
      rows.forEach((r, i) =>
        insert.run(
          randomUUID(),
          tabId,
          i + 1,
          i + 1,
          r.direction,
          r.amount_minor,
          r.kind,
          c.entries[i].status,
          r.voided_by_entry_id,
        ),
      );
      const literal = fixture
        .prepare(
          `SELECT ${direction.tabBalanceSql(`'${c.role}'`, "te")} AS bal FROM tab_entries te WHERE te.tab_id = ?`,
        )
        .get(tabId) as { bal: number };
      assert.equal(literal.bal, minor, `sql literal role: ${c.name}`);
      const joined = fixture
        .prepare(
          `SELECT (SELECT ${direction.tabBalanceSql("tl.role", "te")} FROM tab_entries te WHERE te.tab_id = tl.tab_id) AS bal
             FROM tab_links tl WHERE tl.tab_id = ?`,
        )
        .get(tabId) as { bal: number };
      assert.equal(joined.bal, minor, `sql joined role: ${c.name}`);
    }
  });

  await test("confirmed balances exclude pending repayments and offline acceptance until server acknowledgement", async () => {
    const rows = [
      {
        direction: "a_to_b" as const,
        amount_minor: 1_000_000,
        kind: "entry" as const,
        status: "accepted" as const,
        voided_by_entry_id: null,
      },
      {
        direction: "b_to_a" as const,
        amount_minor: 1_000_000,
        kind: "entry" as const,
        status: "pending" as const,
        voided_by_entry_id: null,
      },
      {
        direction: "a_to_b" as const,
        amount_minor: 100,
        kind: "entry" as const,
        status: "accepted" as const,
        local_action_pending: 1,
        voided_by_entry_id: null,
      },
    ];
    assert.equal(
      direction.tabBalanceMinor("a", rows),
      100,
      "recorded amount stays available for admission",
    );
    assert.equal(direction.tabConfirmedBalanceMinor("a", rows), 1_000_000);
    assert.equal(direction.tabConfirmedBalanceMinor("b", rows), -1_000_000);
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    server.seed({
      id: "loan",
      created_by: "a",
      status: "accepted",
      amount: "10000",
      direction: "a_to_b",
    });
    server.seed({ id: "repayment", created_by: "b", amount: "10000", direction: "b_to_a" });
    await sync.syncTab(TAB);
    const before = (await db.getPerson(CONTACT))!;
    assert.equal(before.balance, 10000);
    assert.equal(before.tab_pending_balance, -10000);
    assert.equal(before.tab_recorded_balance, 0);
    assert.equal(before.tab_pending_count, 1);
    await tabsDb.applyOptimisticStatus(tl, "repayment", "accepted", null);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      10000,
      "offline intention is not acceptance evidence",
    );
    const repayment = server.entries.find((row) => row.id === "repayment")!;
    repayment.status = "accepted";
    repayment.rev = ++server.rev;
    await sync.syncTab(TAB);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      0,
      "acknowledged repayment changes the amount owed",
    );
    assert.equal((await db.getPerson(CONTACT))?.tab_pending_count, 0);
    server.seed({ id: "pending-gave", created_by: "a", amount: "10", direction: "a_to_b" });
    server.seed({ id: "pending-received", created_by: "b", amount: "10", direction: "b_to_a" });
    await sync.syncTab(TAB);
    assert.equal((await db.getPerson(CONTACT))?.tab_pending_balance, 0);
    assert.equal(
      (await db.getPerson(CONTACT))?.tab_pending_count,
      2,
      "offsetting pending claims remain unresolved even when their net is zero",
    );
    assert.equal((await db.listAllPeople())[0].is_settled, 0);
  });

  await test("wire money: string surgery only, both directions, both edges", () => {
    assert.equal(wire.wireToMinor("0.10"), 10);
    assert.equal(wire.wireToMinor("0.20"), 20);
    // No trailing zero: Go's formatMinor writes "0.3" and the vectors carry
    // "-10" / "0.25"; both sides must agree byte for byte.
    assert.equal(wire.minorToWire(wire.wireToMinor("0.10") + wire.wireToMinor("0.20")), "0.3");
    assert.equal(wire.wireToMinor("9999999999.99"), 999_999_999_999);
    assert.equal(wire.minorToWire(999_999_999_999), "9999999999.99");
    assert.equal(wire.wireToMinor("100"), 10_000);
    assert.equal(wire.wireToMinor("12.5"), 1_250);
    assert.equal(wire.wireToMinor("12.50"), 1_250);
    assert.equal(wire.wireToMinor("-1250"), -125_000);
    assert.equal(wire.wireToMinor(".5".padStart(3, "0")), 50);
    assert.equal(wire.minorToWire(1_250), "12.5");
    assert.equal(wire.minorToWire(-1_000), "-10");
    assert.equal(wire.minorToWire(25), "0.25");
    assert.equal(wire.minorToWire(0), "0");
    assert.equal(wire.minorToWire(-5), "-0.05");
    for (const bad of ["", "-", "1e2", "12.345", "1,250", "10000000000", "abc", " 1 2", "0x10"]) {
      assert.throws(() => wire.wireToMinor(bad), RangeError, bad);
    }
    assert.throws(() => wire.minorToWire(1_000_000_000_000), RangeError);
    assert.throws(() => wire.minorToWire(0.5), RangeError);
    // Floats would say 0.30000000000000004; the whole test is that they never appear.
    assert.doesNotMatch(wire.minorToWire(30), /0000/);
  });

  await test("migration 028 DDL: shipped columns, cascade, and one open tab per contact", () => {
    const cols = (t: string) =>
      (fixture.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
    assert.deepEqual(cols("tab_links"), [
      "tab_id",
      "vault_id",
      "relationship_id",
      "role",
      "currency",
      "party_token",
      "my_label",
      "other_label",
      "other_joined_at",
      "invitation_declined_at",
      "unjoined_invitation",
      "recording_mode",
      "recording_mode_known",
      "invite_url",
      "rev",
      "closed_at",
      "linked_at",
      "last_synced_at",
      "last_error",
      "other_account_name",
      "closed_reason",
      "history_order",
      "invitation_expires_at",
    ]);
    assert.deepEqual(cols("tab_entries"), [
      "id",
      "tab_id",
      "seq",
      "rev",
      "created_by",
      "direction",
      "amount_minor",
      "kind",
      "note",
      "occurred_at",
      "created_at",
      "status",
      "status_at",
      "dispute_reason",
      "voids_entry_id",
      "voided_by_entry_id",
      "local_pending",
      "removal_request_id",
      "removal_requested_by",
      "removal_state",
      "author_account_id",
      "author_name",
      "author_member_role",
      "reviewer_account_id",
      "reviewer_name",
      "reviewer_party",
      "reviewer_member_role",
      "review_semantics_version",
      "local_action_pending",
      "receipt_method",
      "proposal_json",
      "replaces_entry_id",
      "replaced_by_entry_id",
    ]);
    assert.deepEqual(cols("tab_outbox"), [
      "id",
      "tab_id",
      "op",
      "payload",
      "created_at",
      "attempts",
      "next_at",
      "last_error",
      "vault_id",
    ]);
    const ins = fixture.prepare(
      `INSERT INTO tab_links (tab_id, vault_id, relationship_id, role, currency, linked_at, closed_at) VALUES (?, ?, ?, 'a', 'AFN', 1, ?)`,
    );
    ins.run("t-open", VAULT, REL, null);
    assert.equal(
      fixture
        .prepare("SELECT unjoined_invitation FROM tab_links WHERE tab_id='t-open'")
        .pluck()
        .get(),
      null,
      "legacy cache rows keep an unknown invitation state until the server refreshes them",
    );
    assert.throws(
      () => ins.run("t-open-2", VAULT, REL, null),
      /UNIQUE/,
      "second OPEN link on the contact",
    );
    ins.run("t-closed", VAULT, REL, 99); // a closed one may coexist as history
    assert.throws(
      () =>
        fixture
          .prepare(
            "INSERT INTO tab_outbox(id,tab_id,op,payload,created_at,attempts,next_at,last_error) VALUES ('o', 't-open', 'append', 'not json', 1, 0, NULL, NULL)",
          )
          .run(),
      /CHECK/,
    );
    assert.throws(
      () =>
        fixture
          .prepare(
            "INSERT INTO tab_outbox(id,tab_id,op,payload,created_at,attempts,next_at,last_error) VALUES ('o', 't-open', 'edit', '{}', 1, 0, NULL, NULL)",
          )
          .run(),
      /CHECK/,
    );
    fixture
      .prepare(
        `INSERT INTO tab_entries (id, tab_id, seq, rev, created_by, direction, amount_minor, kind, occurred_at, created_at, status) VALUES ('e', 't-open', 1, 1, 'a', 'a_to_b', 100, 'entry', 1, 1, 'pending')`,
      )
      .run();
    fixture.prepare("DELETE FROM tab_links WHERE tab_id = 't-open'").run();
    assert.equal(count("tab_entries"), 0, "ON DELETE CASCADE");
    // resetAllLocalData must take the new tables AND the long-missing settlements.
    const [reset, drop] = ["export function resetAllLocalData", "async function dropLocalTables"].map(
      (start) => dbSource.split(start)[1]?.split(/\r?\n}\r?\n/)[0] ?? "",
    );
    assert.match(reset, /await dropLocalTables\(db, /, "the reset drops them");
    for (const t of ["tab_entries", "tab_settlements", "tab_outbox", "tab_links", "settlements"]) {
      assert.match(drop, new RegExp(`DROP TABLE IF EXISTS ${t};`), `reset drops ${t}`);
    }
  });

  await test("identity migration preserves old tallies and unsent operations", async () => {
    const old = new Database(":memory:");
    try {
      old.exec(MIGRATION_028_DDL!);
      old.exec(`INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,linked_at,rev) VALUES('t','v','r','a','USD',1,9);
        INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,occurred_at,created_at,status,local_pending)
        VALUES('e','t',1,9,'a','a_to_b',50025,'entry',1,1,'disputed',1);
        INSERT INTO tab_outbox VALUES('op','t','append','{}',1,2,99,'offline');`);
      const entry = old.prepare("SELECT * FROM tab_entries").get();
      const outbox = old.prepare("SELECT * FROM tab_outbox").get();
      old.exec(MIGRATION_030_DDL!);
      const { author_account_id, author_name, ...preserved } = old
        .prepare("SELECT * FROM tab_entries")
        .get() as any;
      assert.deepEqual(preserved, entry);
      assert.equal(author_account_id, null);
      assert.equal(author_name, "");
      assert.deepEqual(old.prepare("SELECT * FROM tab_outbox").get(), outbox);
      assert.equal(old.prepare("SELECT rev FROM tab_links").pluck().get(), 9);
      old.exec(
        `INSERT INTO tab_outbox VALUES('review-op','t','accept','{"entry_id":"e"}',2,0,NULL,NULL)`,
      );
      old.exec(MIGRATION_031_DDL!);
      const migrated = old.prepare("SELECT * FROM tab_entries").get() as any;
      assert.equal(migrated.status, "disputed");
      assert.equal(migrated.reviewer_account_id, null, "never infer an old reviewer");
      assert.equal(migrated.reviewer_name, "");
      assert.equal(migrated.review_semantics_version, null);
      assert.equal(
        migrated.local_action_pending,
        1,
        "an existing offline review stays unconfirmed after upgrading",
      );
      assert.equal(
        old.prepare("SELECT rev FROM tab_links").pluck().get(),
        0,
        "force an evidence refresh",
      );
      assert.deepEqual(old.prepare("SELECT * FROM tab_outbox").get(), outbox);
    } finally {
      old.close();
    }
  });

  await test("proposal migration preserves outbox order, vault and backoff", async () => {
    const old = new Database(":memory:");
    try {
      old.exec(MIGRATION_028_DDL!);
      old.exec(`ALTER TABLE tab_outbox ADD COLUMN vault_id TEXT NOT NULL DEFAULT '';
        CREATE INDEX idx_tab_outbox_scope ON tab_outbox(tab_id,vault_id);
        INSERT INTO tab_outbox VALUES('op','t','append','{}',1,2,99,'offline','v');
        INSERT INTO tab_outbox VALUES('later','t','close','{}',1,0,NULL,NULL,'v');`);
      const before = old.prepare("SELECT rowid,* FROM tab_outbox").all();
      await migrateTabProposals({ execAsync: async (sql: string) => { old.exec(sql); } } as never);
      assert.deepEqual(old.prepare("SELECT rowid,* FROM tab_outbox").all(), before);
    } finally {
      old.close();
    }
  });

  for (const mode of ["review", "notify", "notify_one_way"] as const) {
    for (const kind of ["opening", "entry"] as const) {
      await test(`${mode} ${kind} direct edits and deletions wait offline and keep the original pull cursor`, async () => {
        stub("../sync/push", { pushEvents: async () => {} });
        stub("../currency", { applyVaultCurrency: async () => {} });
        const actions = require("../tabs/link") as typeof import("../tabs/link");
        dbTx.setAccountIdCache(randomUUID());
        fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
        const review = mode === "review";
        const status = review ? "pending" : "recorded";
        const e = server.seed({ kind, amount: "100", created_by: "a", direction: "a_to_b", status });
        server.parties.b.joined_at_ms = 6000;
        const originalView = server.view;
        const originalFetch = globalThis.fetch;
        const replacement = { direction: "b_to_a" as const, amount: "12.34", occurred_at_ms: 6500, note: "changed" };
        server.view = (role) => ({ ...originalView.call(server, role), recording_mode: mode, unjoined_invitation: false });
        try {
          fixture.prepare("INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,created_at,updated_at) VALUES ('pre-link',?,?,'debt',777,100,100)").run(VAULT, REL);
          await tabsDb.upsertTabLink(link({ recording_mode: mode }));
          await sync.syncTab(TAB);
          const tl = storedLink();
          const row = async (id: string) => (await db.listEntries(CONTACT)).find((item) => item.id === id)!;
          const check = async (amount: number) => {
            const person = (await db.getPerson(CONTACT))!;
            assert.equal(person.tab_recorded_balance, amount);
            assert.equal(person.tab_pending_balance, review ? amount : 0);
            assert.equal(person.balance, review ? 0 : amount);
          };
          await check(100);
          const entry = await row(e.id);
          const caps = actions.getTallyChangeCapabilities;
          const owner = { role: "owner" as const };
          assert.deepEqual(caps(tl, entry, owner), { edit: "direct", remove: "direct" });
          assert.equal(caps(tl, entry, { role: "clerk" }).reason, "role_insufficient");
          assert.equal(caps(tl, entry, { role: "viewer" }).reason, "role_insufficient");
          assert.equal(caps(tl, entry, { role: "editor", canDelete: false }).remove, null);
          assert.equal(caps(tl, entry, { role: "manager", canAmend: false }).edit, null);
          assert.equal(caps(tl, entry, { ...owner, settledThroughSeq: e.seq }).reason, "settled_record");
          assert.equal(caps(tl, entry, { ...owner, historyFinal: true }).reason, "recorded_history_final");
          assert.equal(caps(tl, entry, { ...owner, hasStock: true }).editReason, "correction_stock");
          assert.equal(caps(tl, entry, { ...owner, cash: true }).editReason, "correction_cash");
          assert.equal(caps({ ...tl, closed_at: 1 }, entry, owner).reason, "tab_closed");
          const peer = caps({ ...tl, role: "b" }, entry, owner);
          if (mode === "notify") {
            assert.equal(peer.reason, "written_by_other_side");
            const theirRow = { ...entry, tab: { ...entry.tab!, created_by: "b" as const } };
            assert.equal(caps(tl, theirRow, owner).reason, "written_by_other_side");
            assert.deepEqual(caps({ ...tl, role: "b" }, theirRow, owner), { edit: "direct", remove: "direct" });
          } else assert.equal(peer.reason, mode === "notify_one_way" ? "one_way_read_only" : "not_author");
          if (review) {
            const closed = caps({ ...tl, closed_at: 1 }, entry, owner);
            assert.equal(closed.edit, null);
            assert.equal(closed.remove, "direct");
          }

          if (kind === "opening") {
            const prior = randomUUID();
            await tabsDb.upsertTabLink(link({ tab_id: prior, recording_mode: mode, history_order: "2",
              closed_at: 6000, unjoined_invitation: 1 }));
            const opening = async () => (await tabsDb.listTabEntriesAsEntries(tl)).find((r) => r.id === e.id)!;
            assert.deepEqual(caps(tl, await opening(), owner), { edit: "direct", remove: "direct" });
            fixture.prepare("UPDATE tab_links SET unjoined_invitation=0 WHERE tab_id=?").run(prior);
            const inherited = await opening();
            assert.equal(caps(tl, inherited, owner).editReason, "recorded_history_final");
            assert.equal(caps(tl, inherited, owner).remove, review ? "direct" : null);
            if (review) {
              net.connected = false;
              const { requestId } = await actions.removeTallyDirect(tl, e.id, e.rev);
              assert.deepEqual(await actions.withdrawDirectChange(tl, e.id, requestId), { ok: true });
              assert.equal(caps({ ...tl, closed_at: 1 }, inherited, owner).remove, "direct");
            }
            fixture.prepare("DELETE FROM tab_links WHERE tab_id=?").run(prior);
          }

          for (const action of ["replace", "remove"] as const) {
            const before = action === "replace" ? e : server.entries.at(-1)!;
            const cursor = storedLink().rev;
            net.connected = false;
            const { requestId: cancelId } = action === "replace"
              ? await actions.replaceTallyDirect(tl, before.id, before.rev, replacement)
              : await actions.removeTallyDirect(tl, before.id, before.rev);
            assert.deepEqual(await actions.withdrawDirectChange(tl, before.id, randomUUID()), { ok: false, reason: "too_late" });
            assert.deepEqual(await actions.withdrawDirectChange(tl, before.id, cancelId), { ok: true });
            assert.equal(count("tab_outbox"), 0);
            assert.equal((await row(before.id)).tab?.direct_change, undefined);
            const { requestId, status: savedStatus } = action === "replace"
              ? await actions.replaceTallyDirect(tl, before.id, before.rev, replacement)
              : await actions.removeTallyDirect(tl, before.id, before.rev);
            assert.equal(savedStatus, "waiting");
            assert.equal(count("tab_outbox"), 1);
            const waiting = await row(before.id);
            assert.equal(waiting.tab?.direct_change?.request_id, requestId);
            assert.equal(waiting.tab?.direct_change?.action, action);
            assert.equal(waiting.tab?.local_pending, false);
            assert.equal(caps(tl, waiting, owner).reason, "local_pending");
            await check(action === "replace" ? 100 : -12.34);
            let sends = 0;
            globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
              if (!url.endsWith("/correction")) return fakeFetch(url, init);
              assert.deepEqual(JSON.parse(init.body!), { action, request_id: requestId, expected_rev: before.rev,
                ...(action === "replace" && { replacement }) });
              if (++sends === 1) return errorReply(503, "unavailable");
              const v = server.seed({ kind: "void", amount: before.amount, created_by: "a",
                direction: before.direction === "a_to_b" ? "b_to_a" : "a_to_b", status: "accepted", voids_entry_id: before.id });
              before.voided_by_entry_id = v.id;
              const entries = [before, v];
              if (action === "replace") {
                const next = server.seed({ ...replacement, kind, status, created_by: "a", replaces_entry_id: before.id });
                before.replaced_by_entry_id = next.id;
                entries.push(next);
              }
              before.rev = v.rev = server.rev;
              return reply(200, { tab: server.view("a"), entry: before, entries });
            }) as typeof fetch;
            net.connected = true;
            await sync.syncTab(TAB);
            assert.equal(count("tab_outbox"), 1);
            assert.deepEqual(await actions.withdrawDirectChange(tl, before.id, requestId), { ok: false, reason: "too_late" });
            await tabsDb.makeWaitingTabOpsDueNow();
            await sync.syncTab(TAB);
            assert.equal(sends, 2);
            assert.ok(server.calls.at(-1)?.includes("after_rev=" + cursor));
            assert.equal(count("tab_outbox"), 0);
            assert.equal((await row(before.id)).tab?.voided, true);
            assert.equal((await row(before.id)).tab?.direct_change, undefined);
            await check(action === "replace" ? -12.34 : 0);
          }
        } finally {
          globalThis.fetch = originalFetch;
          server.view = originalView;
        }
      });
    }
  }

  for (const kind of ["entry", "opening"] as const) {
    for (const status of ["accepted", "disputed"] as const) {
      await test(`offline ${kind} edit after ${status} sends nothing and saves the refused terms`, async () => {
        const actions = require("../tabs/link") as typeof import("../tabs/link");
        dbTx.setAccountIdCache(randomUUID());
        const e = server.seed({ kind, amount: "8", status: "pending", created_by: "a", direction: "a_to_b" });
        await tabsDb.upsertTabLink(link());
        await sync.syncTab(TAB);
        const tl = storedLink();
        net.connected = false;
        const terms = { amount: "3.45", direction: "b_to_a" as const, occurred_at_ms: 5000, note: null };
        const { requestId } = await actions.replaceTallyDirect(tl, e.id, e.rev, terms);
        e.status = status;
        e.rev = ++server.rev;
        net.connected = true;
        await sync.syncTab(TAB);
        assert.equal(server.calls.some((url) => url.includes("/correction")), false);
        assert.equal(count("tab_outbox"), 0);
        const failed = (await tabsDb.listFailedCorrections(tl))[0];
        assert.equal(failed.code, "stale_review");
        assert.equal(failed.requestId, requestId);
        assert.equal(failed.replacement?.amount, "3.45");
        assert.equal((await db.listEntries(CONTACT)).find((row) => row.id === e.id)?.tab?.status, status);
      });
    }
  }

  await test("an unsent append can be edited, undone or erased before its first dispatch", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    await tabsDb.upsertTabLink(link());
    const tl = storedLink();
    net.connected = false;
    fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    const terms = { amount: "3.45", direction: "b_to_a" as const, occurred_at_ms: 5000, note: "final" };
    const { entryId } = await actions.addTabEntry(CONTACT, "debt", 7, "old");
    const row = async () => (await db.listEntries(CONTACT)).find((entry) => entry.id === entryId)!;
    assert.equal((await row()).tab?.seq, undefined);
    const caps = actions.getTallyChangeCapabilities(tl, await row(), { role: "owner" });
    assert.equal(caps.edit, "direct");
    assert.equal(caps.remove, "direct");
    const snapshot = (await tabsDb.listDueTabOps(TAB, VAULT))[0];
    const { requestId: undo, status } = await actions.replaceTallyDirect(tl, entryId, 0, terms);
    assert.equal(status, "waiting");
    assert.equal((await row()).tab?.direct_change?.request_id, undo);
    assert.equal(await tabsDb.claimAppend(snapshot), false);
    assert.equal((await row()).note, "final");
    assert.deepEqual(await actions.withdrawDirectChange(tl, entryId, undo), { ok: true });
    assert.equal((await row()).note, "old");
    const { requestId: id } = await actions.replaceTallyDirect(tl, entryId, 0, terms);
    const other = await actions.addTabEntry(CONTACT, "debt", 9, "delete");
    fixture.prepare("INSERT INTO book_cashbook VALUES (?,'shared',?,'{}',NULL,NULL)").run(VAULT, other.entryId);
    await assert.rejects(actions.replaceTallyDirect(tl, other.entryId, 0, terms), { code: "correction_cash" });
    assert.equal((await actions.removeTallyDirect(tl, other.entryId, 0)).status, "done");
    assert.equal(count("book_cashbook"), 0);
    assert.equal(count("tab_outbox"), 1);
    const original = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
      if (url.endsWith("/entries")) {
        assert.deepEqual(JSON.parse(init.body!), { id: entryId, ...terms });
        sent++;
      }
      return fakeFetch(url, init);
    }) as typeof fetch;
    try {
      net.connected = true;
      await sync.syncTab(TAB);
      assert.equal(sent, 1);
      assert.equal(server.entries.length, 1);
      assert.equal(server.entries[0].id, entryId);
      assert.deepEqual(await actions.withdrawDirectChange(tl, entryId, id), { ok: false, reason: "too_late" });
    } finally {
      globalThis.fetch = original;
    }
  });

  await test("one-way creator can add offline and the recipient cannot add or change", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const originalView = server.view;
    server.view = (role) => ({ ...originalView.call(server, role), recording_mode: "notify_one_way" });
    try {
      await tabsDb.upsertTabLink(link({ recording_mode: "notify_one_way" }));
      net.connected = false;
      const { entryId } = await actions.addTabEntry(CONTACT, "debt", 1.25, null);
      await sync.syncTab(TAB);
      assert.equal(count("tab_outbox"), 1);
      net.connected = true;
      await sync.syncTab(TAB);
      assert.equal(count("tab_outbox"), 0);
      const saved = server.entries.find((e) => e.id === entryId)!;
      assert.equal(saved.status, "recorded");
      assert.equal((await db.getPerson(CONTACT))?.balance, 1.25);
      net.connected = false;
      fixture.prepare("UPDATE tab_links SET role='b'").run();
      const recipient = storedLink();
      const denied = (err: unknown) => err instanceof errors.TabApiError && err.code === "one_way_read_only";
      await assert.rejects(actions.addTabEntry(CONTACT, "debt", 1, null), denied);
      await assert.rejects(actions.replaceTallyDirect(recipient, saved.id, saved.rev,
        { amount: "1", direction: "a_to_b", note: null, occurred_at_ms: 2000 }), denied);
      await assert.rejects(actions.removeTallyDirect(recipient, saved.id, saved.rev), denied);
      assert.equal(count("tab_outbox"), 0);
    } finally {
      server.view = originalView;
    }
  });

  await test("a slow direct change stops waiting at three seconds and keeps one durable request", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const e = server.seed({ created_by: "a", direction: "a_to_b", amount: "10" });
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const tl = storedLink();
    const delayed = holdResponse("GET", `/v1/tabs/${TAB}`);
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const task = actions.replaceTallyDirect(tl, e.id, e.rev,
        { amount: "1", direction: "a_to_b", note: null, occurred_at_ms: 2000 });
      await delayed.wait();
      mock.timers.tick(3000);
      await drainFixtureWork();
      const result = await Promise.race([task, Promise.resolve(null)]);
      assert.equal(result?.status, "waiting");
      assert.equal(count("tab_outbox"), 1);
      assert.equal((await db.getPerson(CONTACT))?.tab_recorded_balance, 10);
    } finally {
      delayed.restore();
      delayed.release();
      mock.timers.reset();
      await drainFixtureWork();
    }
  });

  await test("withdrawal during the review check cannot report a completed edit", async () => {
    fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const e = server.seed({ created_by: "a", direction: "a_to_b", amount: "10" });
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const tl = storedLink();
    const delayed = holdResponse("GET", `/v1/tabs/${TAB}`);
    const id = randomUUID();
    const task = actions.replaceTallyDirect(tl, e.id, e.rev,
      { amount: "1", direction: "a_to_b", note: null, occurred_at_ms: 2000 }, id);
    try {
      await delayed.wait();
      assert.deepEqual(await actions.withdrawDirectChange(tl, e.id, id), { ok: true });
    } finally {
      delayed.restore();
      delayed.release();
      await assert.rejects(task, { code: "too_late" });
    }
    assert.equal(count("tab_outbox"), 0);
    assert.equal((await db.getPerson(CONTACT))?.tab_recorded_balance, 10);
  });

  await test("an unused review invitation keeps the opening until join", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const e = server.seed({ created_by: "a", kind: "opening", direction: "a_to_b", amount: "500", status: "pending" });
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    fixture.exec("UPDATE tab_links SET unjoined_invitation=1,other_joined_at=NULL");
    const tl = storedLink();
    net.connected = false;
    const entry = (await tabsDb.listTabEntriesAsEntries(tl)).find((row) => row.id === e.id)!;
    const caps = actions.getTallyChangeCapabilities(tl, entry, { role: "owner" });
    assert.equal(caps.edit, "direct");
    assert.equal(caps.remove, null);
    assert.equal(caps.removeReason, "join_required");
    await assert.rejects(actions.removeTallyDirect(tl, e.id, e.rev), { code: "join_required" });
    await assert.rejects(actions.voidEntry(tl, e.id), { code: "join_required" });
    assert.equal(count("tab_outbox"), 0);
  });

  await test("accepted opening uses review proposals, remains counted, and blocks another proposal", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const opening = server.seed({ created_by: "a", kind: "opening", direction: "a_to_b", amount: "100", status: "accepted" });
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const tl = storedLink();
    const caps = async () => actions.getTallyChangeCapabilities(tl, (await db.listEntries(CONTACT))[0], { role: "editor" });
    assert.deepEqual(await caps(), { edit: "ask", remove: "ask" });
    net.connected = false;
    await assert.rejects(actions.removeTallyDirect(tl, opening.id, opening.rev));
    await actions.requestCorrection(tl, opening.id, opening.rev, { amount: "75", direction: "a_to_b", note: null, occurred_at_ms: 6000 });
    assert.equal((await caps()).reason, "correction_conflict");
    assert.equal((await db.getPerson(CONTACT))?.balance, 100);
  });

  await test("offline correction keeps both balances, survives pulls, withdraws and flushes from the old cursor", async () => {
    stub("../sync/push", { pushEvents: async () => {} });
    stub("../currency", { applyVaultCurrency: async () => {} });
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    const account = randomUUID();
    dbTx.setAccountIdCache(account);
    const e = server.seed({ created_by: "b", direction: "a_to_b", amount: "100", status: "accepted" });
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const tl = storedLink();
    const replacement = { direction: "b_to_a" as const, amount: "120.35", occurred_at_ms: 6000, note: "new" };
    const row = async () => (await db.listEntries(CONTACT)).find((item) => item.id === e.id)!;
    const unchanged = async () => {
      const person = (await db.getPerson(CONTACT))!;
      assert.equal(person.balance, 100);
      assert.equal(person.tab_recorded_balance, 100);
      assert.equal(person.tab_pending_balance, 0);
      assert.equal((await row()).tab?.local_pending, false);
      assert.equal((await row()).amount_afn, 100);
    };
    net.connected = false;
    const first = await actions.requestCorrection(tl, e.id, e.rev, replacement);
    assert.equal((await row()).tab?.proposal?.local_pending, true);
    await unchanged();
    await actions.withdrawProposal(tl, e.id, e.rev, first, "correction");
    assert.equal(count("tab_outbox"), 0);
    assert.equal((await row()).tab?.proposal, null);
    let requestId = await actions.requestCorrection(tl, e.id, e.rev, replacement);
    await assert.rejects(actions.requestCorrection(tl, e.id, e.rev, replacement),
      (err: unknown) => err instanceof errors.TabApiError && err.code === "correction_conflict");
    await tabsDb.upsertTabFromWire(tl, { tab: server.view("a"), entries: [e], full: true });
    assert.deepEqual((await row()).tab?.proposal?.replacement, replacement);
    await unchanged();
    fixture.prepare("UPDATE tab_outbox SET next_at=?").run(Date.now() + 3600000);
    dbTx.setAccountIdCache(randomUUID());
    const sent = server.calls.length;
    await sync.syncTab(TAB);
    assert.equal(server.calls.length, sent, "different-account intent never reached the server");
    assert.equal(count("tab_outbox"), 0, "a different account cannot leave a blocking intent");
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), [], "a different account cannot see the refusal");
    await tabsDb.dismissFailedCorrection(tl, requestId);
    dbTx.setAccountIdCache(account);
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), [{
      entryId: e.id, requestId, replacement, code: "account_changed", kind: "request",
      oldAmount: "100", newAmount: "120.35",
    }]);
    await tabsDb.dismissFailedCorrection(tl, requestId);
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), []);
    dbTx.setAccountIdCache(account);
    net.connected = true;
    await sync.syncTab(TAB);
    net.connected = false;
    requestId = await actions.requestCorrection(tl, e.id, e.rev, replacement);
    net.connected = true;
    const originalFetch = globalThis.fetch;
    let sends = 0;
    const cursor = storedLink().rev;
    const other = server.seed({ created_by: "b", amount: "9", status: "disputed", direction: "b_to_a" });
    globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
      if (!url.endsWith("/correction")) return fakeFetch(url, init);
      assert.equal(init.headers?.["X-Kaata-Party"], "a");
      assert.deepEqual(JSON.parse(init.body!), {
        action: "request", request_id: requestId, expected_rev: cursor, replacement,
      });
      if (++sends === 1) return errorReply(503, "unavailable");
      e.proposal = { request_id: requestId, requested_by: "a", requester_account_id: account,
        kind: "correction", replacement, waiting_for: "b" };
      e.rev = ++server.rev;
      return reply(200, { tab: server.view("a"), entry: e, entries: [e] });
    }) as typeof fetch;
    try {
      await sync.syncTab(TAB);
      assert.equal(count("tab_outbox"), 1);
      assert.equal((await row()).tab?.proposal?.local_pending, true);
      await unchanged();
      const after = storedLink().rev;
      const between = server.seed({ created_by: "b", amount: "1", status: "disputed", direction: "a_to_b" });
      await tabsDb.makeWaitingTabOpsDueNow();
      await sync.syncTab(TAB);
      assert.equal(sends, 2);
      assert.equal(count("tab_outbox"), 0);
      assert.ok(server.calls.at(-1)?.includes("after_rev=" + after));
      for (const id of [between.id, other.id])
        assert.ok((await db.listEntries(CONTACT)).some((r) => r.id === id));
      assert.equal((await row()).tab?.proposal?.request_id, requestId);
      assert.equal((await row()).tab?.proposal?.local_pending, undefined);
      await unchanged();
    } finally {
      globalThis.fetch = originalFetch;
    }
    const staleEntry = { ...e };
    const staleTab = server.view("a");
    const reversal = server.seed({ kind: "void", created_by: "a", amount: "100", status: "accepted",
      direction: "b_to_a", voids_entry_id: e.id });
    const next = server.seed({ ...replacement, created_by: "a", status: "accepted", replaces_entry_id: e.id });
    e.rev = reversal.rev = next.rev;
    e.voided_by_entry_id = reversal.id;
    e.replaced_by_entry_id = next.id;
    e.proposal = null;
    fixture.prepare("INSERT INTO tally_media_outbox VALUES ('photo',?,'shared',?,x'CAFE')").run(VAULT, e.id);
    const beforeApproval = storedLink().rev;
    const ack = { tab: server.view("a"), entry: e, entries: [e, reversal, next], duplicate_hint: null };
    assert.throws(() => sync.proposalAck(tl, e.id, { ...ack, entries: [e] }));
    await tabsDb.upsertTabFromWire(tl, sync.proposalAck(tl, e.id, ack), { advanceCursor: false });
    assert.equal(storedLink().rev, beforeApproval);
    const moved = fixture.prepare("SELECT entry_id FROM tally_media_outbox WHERE id='photo' AND hex(data)='CAFE'")
      .get() as { entry_id: string } | undefined;
    assert.equal(moved?.entry_id, next.id);
    for (const full of [false, true]) {
      await tabsDb.upsertTabFromWire(tl, { tab: staleTab, entries: [staleEntry], full });
      assert.equal((await db.getPerson(CONTACT))?.balance, -120.35, "late pull did not revive original");
    }
    assert.equal((await db.getPerson(CONTACT))?.balance, -120.35);
    await sync.syncTab(TAB);
    assert.equal((await row()).tab?.replaced_by_entry_id, next.id);
    const history = chapters.sharedHistory(await db.listEntries(CONTACT), []);
    for (const id of [e.id, next.id])
      assert.ok(history.some((item) => item.kind === "entry" && item.entry.id === id));
    assert.equal((await row()).tab?.voided, true);
    assert.equal((await db.listEntries(CONTACT)).find((r) => r.id === next.id)?.tab?.replaces_entry_id, e.id);
    assert.equal((await db.getPerson(CONTACT))?.balance, -120.35);
    server.failNext = { status: 409, code: "correction_stock" };
    await assert.rejects(actions.requestCorrection(storedLink(), next.id, next.rev,
      { ...replacement, amount: "1" }),
      (err: unknown) => err instanceof errors.TabApiError && err.code === "correction_stock");
    const failed = (await tabsDb.listFailedCorrections(tl))[0];
    assert.equal(failed?.code, "correction_stock");
    net.connected = false;
    const retry = await actions.requestCorrection(storedLink(), next.id, next.rev, { ...replacement, amount: "2" });
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), []);
    await actions.withdrawProposal(storedLink(), next.id, next.rev, retry, "correction");
    assert.equal(count("tab_failed_ops", "WHERE json_extract(payload,'$._kaata_dismissed')=1"), 2);
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), []);
    assert.equal((await db.getPerson(CONTACT))?.balance, -120.35);
  });

  for (const scenario of ["backoff", "in-flight"] as const)
    await test("withdraw a correction while its first send is " + scenario, async () => {
      const actions = require("../tabs/link") as typeof import("../tabs/link");
      const account = randomUUID(), id = randomUUID();
      dbTx.setAccountIdCache(account);
      const e = server.seed({ created_by: "b", direction: "a_to_b", amount: "5", status: "accepted" });
      await tabsDb.upsertTabLink(link());
      await sync.syncTab(TAB);
      const tl = storedLink(), before = e.rev;
      const replacement = { direction: "b_to_a" as const, amount: "3", occurred_at_ms: 7000, note: null };
      const previous = globalThis.fetch;
      const posts: string[] = [];
      let release!: () => void, saved!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const ready = new Promise<void>((resolve) => { saved = resolve; });
      globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
        if (!url.endsWith("/correction")) return fakeFetch(url, init);
        const body = JSON.parse(init.body!);
        posts.push(body.action);
        assert.equal(body.request_id, id);
        if (body.action === "request") {
          if (scenario === "backoff" && posts.length === 1) return errorReply(503, "unavailable");
          e.proposal = { kind: "correction", request_id: id, requested_by: "a", requester_account_id: account,
            waiting_for: "b", replacement };
          e.rev = ++server.rev;
          saved();
          if (scenario === "in-flight") await gate;
        } else {
          assert.equal(body.action, "withdraw");
          assert.equal(body.expected_rev, e.rev, "use the server proposal revision");
          assert.equal(e.proposal?.request_id, id);
          e.proposal = null;
          e.rev = ++server.rev;
        }
        return reply(200, { tab: server.view("a"), entry: e, entries: [e] });
      }) as typeof fetch;
      try {
        const send = actions.requestCorrection(tl, e.id, before, replacement, id);
        if (scenario === "backoff") {
          await send;
          assert.equal(count("tab_outbox", "WHERE next_at IS NOT NULL"), 1);
          net.connected = false;
          await assert.rejects(actions.withdrawProposal(tl, e.id, before, id, "correction"),
            (err: unknown) => err instanceof errors.TabApiError && err.code === "network");
          net.connected = true;
        } else await Promise.race([ready, send.then(() => assert.fail("send did not pause"))]);
        const withdraw = actions.withdrawProposal(tl, e.id, before, id, "correction");
        await new Promise((resolve) => setTimeout(resolve, 10));
        release();
        await Promise.all([send, withdraw]);
        await sync.syncTab(TAB);
        assert.deepEqual(posts, scenario === "backoff" ? ["request", "request", "withdraw"] : ["request", "withdraw"]);
        assert.equal(count("tab_outbox"), 0);
        assert.equal((await db.listEntries(CONTACT))[0]?.tab?.proposal, null);
        assert.equal((await db.getPerson(CONTACT))?.balance, 5);
      } finally {
        release();
        globalThis.fetch = previous;
      }
    });

  for (const ended of [false, true]) await test("a remote request end stays on its row once " + ended, async () => {
    const account = randomUUID();
    dbTx.setAccountIdCache(account);
    const e = server.seed({ created_by: "a", direction: "a_to_b", amount: "60", status: "accepted" });
    const id = randomUUID();
    e.proposal = { kind: "correction", request_id: id, requested_by: "a", requester_account_id: account,
      waiting_for: "b", replacement: { direction: "a_to_b", amount: "70", occurred_at_ms: 6000, note: null } };
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const tl = storedLink();
    e.rev = ++server.rev;
    e.proposal = null;
    const response = { tab: { ...server.view("a"), closed_at_ms: ended ? Date.now() : null }, entries: [e], full: false };
    await tabsDb.upsertTabFromWire(tl, response);
    const [refusal] = await tabsDb.listFailedCorrections(tl);
    assert.equal(refusal.entryId, e.id);
    assert.equal(refusal.newAmount, "70");
    assert.equal(refusal.oldAmount, "60");
    assert.equal(refusal.code, ended ? "request_ended" : "request_unaccepted");
    dbTx.setAccountIdCache(randomUUID());
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), []);
    dbTx.setAccountIdCache(account);
    await tabsDb.dismissFailedCorrection(tl, id);
    await tabsDb.upsertTabFromWire(tl, { ...response, full: true });
    assert.deepEqual(await tabsDb.listFailedCorrections(tl), []);
  });

  await test("approval and remote correction do not announce cancellation", async () => {
    const actions = require("../tabs/link") as typeof import("../tabs/link");
    dbTx.setAccountIdCache(randomUUID());
    const e = server.seed({ created_by: "b", direction: "a_to_b", amount: "5", status: "accepted" });
    const id = randomUUID();
    const replacement = { direction: "b_to_a" as const, amount: "3", occurred_at_ms: 6000, note: null };
    e.proposal = { kind: "correction", request_id: id, requested_by: "b", requester_account_id: randomUUID(),
      waiting_for: "a", replacement };
    await tabsDb.upsertTabLink(link());
    await sync.syncTab(TAB);
    const original = { ...e };
    const tl = storedLink();
    const applied: import("../tabs/types").TabAppliedEvent[] = [];
    const off = events.onTabApplied((event) => applied.push(event));
    const previous = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
      if (!url.endsWith("/correction")) return fakeFetch(url, init);
      const reversal = server.seed({ kind: "void", created_by: "b", amount: "5", direction: "b_to_a",
        status: "accepted", voids_entry_id: e.id });
      const next = server.seed({ ...replacement, created_by: "b", status: "accepted", replaces_entry_id: e.id });
      e.rev = reversal.rev = next.rev;
      e.replaced_by_entry_id = next.id;
      e.voided_by_entry_id = reversal.id;
      e.proposal = null;
      return reply(200, { tab: server.view("a"), entry: e, entries: [e, reversal, next] });
    }) as typeof fetch;
    try {
      await actions.decideCorrection(tl, e.id, original.rev, id, "approve");
      assert.equal(applied[0]?.origin, "local");
      await sync.syncTab(TAB);
      for (const by of ["a", "b"]) {
        fixture.prepare("UPDATE tab_entries SET created_by=?,voided_by_entry_id=NULL,replaced_by_entry_id=NULL,rev=? WHERE id=?")
          .run(by, original.rev, e.id);
        await tabsDb.upsertTabFromWire(tl, { tab: server.view("a"), entries: [{ ...e, created_by: by as "a" | "b" }], full: false });
      }
      assert.ok(applied.some((event) => event.origin === "pull"));
      assert.ok(!applied.some((event) => event.changes?.some((change) => change.kind === "entry_voided")));
    } finally {
      off();
      globalThis.fetch = previous;
    }
  });

  await test("recorded reviewer and cancellation evidence survives cache replacement", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    const accepted = server.seed({
      id: "evidence-accepted",
      created_by: "b",
      direction: "b_to_a",
      amount: "20",
      status: "accepted",
      status_at_ms: 5000,
      author_account_id: "deleted-author",
      author_name: "Original writer",
      author_member_role: "clerk",
      reviewer_account_id: "deleted-reviewer",
      reviewer_name: "Actual reviewer",
      reviewer_party: "a",
      reviewer_member_role: "manager",
      review_semantics_version: "tally-review-v1",
    });
    const cancelled = server.seed({
      id: "evidence-cancelled",
      created_by: "a",
      direction: "a_to_b",
      amount: "10",
      voided_by_entry_id: "cancel-action",
    });
    const cancellation = server.seed({
      id: "cancel-action",
      kind: "void",
      created_by: "a",
      direction: "b_to_a",
      amount: "10",
      voids_entry_id: cancelled.id,
      author_name: "Cancelling writer",
      author_account_id: "cancel-writer",
      created_at_ms: 6000,
    });
    const old = server.seed({
      id: "old-accepted",
      created_by: "b",
      direction: "b_to_a",
      amount: "5",
      status: "accepted",
      status_at_ms: 4000,
    });
    const tab = {
      ...server.view("a"),
      closed_at_ms: 9000,
      closed_reason: "account_deleted" as const,
    };
    await tabsDb.upsertTabFromWire(tl, {
      tab,
      entries: [accepted, cancelled, cancellation, old],
      full: true,
    });
    const stored = (await tabsDb.getTabLink(TAB))!;
    assert.equal(stored.closed_reason, "account_deleted");
    const rows = await tabsDb.listTabEntriesAsEntries(stored);
    const evidence = rows.find((e) => e.id === accepted.id)!.tab!;
    assert.equal(evidence.author_account_id, "deleted-author");
    assert.equal(evidence.reviewer_account_id, "deleted-reviewer");
    assert.equal(evidence.reviewer_name, "Actual reviewer");
    assert.equal(evidence.reviewer_member_role, "manager");
    assert.equal(evidence.status_at, 5000);
    assert.equal(evidence.review_semantics_version, "tally-review-v1");
    const voided = rows.find((e) => e.id === cancelled.id)!.tab!;
    assert.equal(voided.cancelled_by_name, "Cancelling writer");
    assert.equal(voided.cancelled_at, 6000);
    assert.equal(voided.cancellation_entry_id, cancellation.id);
    assert.equal(rows.find((e) => e.id === old.id)!.tab!.reviewer_name, "");
    assert.equal(
      rows.some((e) => e.id === cancellation.id),
      false,
      "cancellation is evidence, not a second transfer",
    );
    const exported = await db.listEntriesForExport(VAULT);
    assert.equal(
      exported.find((e) => e.id === accepted.id)!.tab!.reviewer_account_id,
      "deleted-reviewer",
    );
    assert.equal(exported.find((e) => e.id === cancelled.id)!.tab!.voided, true);
  });

  await test("shared settlement cache: full, incremental, omitted-field compatibility and stale responses", async () => {
    await tabsDb.upsertTabLink(link());
    const marker: TabSettlement = {
      id: "settlement-one",
      rev: 3,
      through_seq: 2,
      settled_at_ms: 20_000,
      created_by: "b",
      actor_account_id: "actor-b",
      actor_name: "Reviewer B",
      actor_member_role: "manager",
      semantics_version: "tally-settlement-v1",
    };
    server.rev = 3;
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: true,
      settlements: [marker],
    });
    assert.deepEqual(await tabsDb.listTabSettlements(TAB), [marker]);
    server.rev = 4;
    await tabsDb.upsertTabFromWire(link(), { tab: server.view("a"), entries: [], full: true });
    assert.deepEqual(
      await tabsDb.listTabSettlements(TAB),
      [marker],
      "old servers omit the field without erasing markers",
    );
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: false,
      settlements: [],
    });
    assert.deepEqual(
      await tabsDb.listTabSettlements(TAB),
      [marker],
      "an empty incremental response preserves earlier chapters",
    );
    const second = {
      ...marker,
      id: "settlement-two",
      rev: 6,
      through_seq: 4,
      settled_at_ms: 30_000,
    };
    server.rev = 6;
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: false,
      settlements: [second],
    });
    assert.deepEqual(await tabsDb.listTabSettlements(TAB), [marker, second]);
    await tabsDb.upsertTabFromWire(link(), {
      tab: { ...server.view("a"), rev: 3 },
      entries: [],
      full: true,
      settlements: [],
    });
    assert.deepEqual(
      await tabsDb.listTabSettlements(TAB),
      [marker, second],
      "late full pull cannot erase newer evidence",
    );
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: true,
      settlements: [second],
    });
    assert.deepEqual(
      await tabsDb.listTabSettlements(TAB),
      [second],
      "supporting full response is authoritative",
    );
    fixture.prepare("DELETE FROM tab_links WHERE tab_id = ?").run(TAB);
    assert.equal(count("tab_settlements"), 0, "local reset/link removal cascades marker cache");
  });

  await test("shared home tick and chapters use sequence, not backdated dates or merely zero balance", async () => {
    await tabsDb.upsertTabLink(link());
    server.seed({
      id: "settled-gave",
      created_by: "a",
      direction: "a_to_b",
      amount: "12.34",
      status: "accepted",
      occurred_at_ms: 50_000,
    });
    server.seed({
      id: "settled-received",
      created_by: "b",
      direction: "b_to_a",
      amount: "12.34",
      status: "accepted",
      occurred_at_ms: 60_000,
    });
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: server.entries,
      full: true,
    });
    assert.equal(
      (await db.listAllPeople())[0].is_settled,
      0,
      "zero alone is not a deliberate clear",
    );
    const marker: TabSettlement = {
      id: "cleared",
      rev: ++server.rev,
      through_seq: 2,
      settled_at_ms: 70_000,
      created_by: "a",
      actor_account_id: "actor-a",
      actor_name: "Author A",
      actor_member_role: "owner",
      semantics_version: "tally-settlement-v1",
    };
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: false,
      settlements: [marker],
    });
    assert.equal((await db.listAllPeople())[0].is_settled, 1);
    fixture
      .prepare("UPDATE tab_entries SET local_action_pending = 1 WHERE id = 'settled-gave'")
      .run();
    assert.equal(
      (await db.listAllPeople())[0].is_settled,
      0,
      "an unsynced review/cancellation reopens the page",
    );
    fixture.prepare("UPDATE tab_entries SET local_action_pending = 0").run();
    await tabsDb.enqueueTabOp({
      id: "queued",
      tab_id: TAB,
      op: "void",
      payload: "{}",
      created_at: 80_000,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    assert.equal(
      (await db.listAllPeople())[0].is_settled,
      0,
      "queued changes are not a completed chapter",
    );
    fixture.prepare("DELETE FROM tab_outbox").run();
    assert.equal((await db.listAllPeople())[0].is_settled, 1);
    const backdated = server.seed({
      id: "backdated-gave",
      created_by: "a",
      direction: "a_to_b",
      amount: "1",
      status: "accepted",
      occurred_at_ms: 1,
    });
    server.seed({
      id: "backdated-received",
      created_by: "b",
      direction: "b_to_a",
      amount: "1",
      status: "accepted",
      occurred_at_ms: 2,
    });
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: server.entries,
      full: true,
    });
    const home = (await db.listAllPeople())[0];
    assert.equal(home.balance, 0);
    assert.equal(
      home.is_settled,
      0,
      "new server sequences reopen even when backdated and net zero",
    );
    const entries = await db.listEntries(CONTACT);
    const fresh = entries.find((e) => e.id === backdated.id)!;
    assert.equal(chapters.afterSharedSettlement(fresh, marker.through_seq), true);
    const old = entries.find((e) => e.id === "settled-gave")!;
    assert.equal(chapters.afterSharedSettlement(old, marker.through_seq), false);
    assert.equal(
      chapters.afterSharedSettlement({ ...old, tab: { ...old.tab!, local_pending: true } }, 2),
      true,
    );
    assert.equal(
      chapters.afterSharedSettlement(
        { ...old, tab: { ...old.tab!, seq: 0, local_pending: true } },
        2,
      ),
      true,
    );
    const history = chapters.sharedHistory(
      [
        ...entries,
        { ...old, id: "cancelled", tab: { ...old.tab!, voided: true } },
        { ...old, id: "cancellation-action", tab: { ...old.tab!, kind: "void" } },
      ],
      [marker],
    );
    assert.deepEqual(
      history.map((r) => (r.kind === "entry" ? r.entry.id : r.settlement.id)),
      ["backdated-received", "backdated-gave", "cleared", "settled-received", "settled-gave"],
    );
    const carried = {
      ...old,
      id: "older-accepted-loan",
      tab: { ...old.tab!, tab_id: "older-period", seq: 2 },
    };
    const currentMarker = { ...marker, through_seq: 10 };
    assert.equal(
      chapters.afterSharedSettlement(carried, 10, TAB),
      true,
      "an older period's seq2 survives the current period's seq10 clearance",
    );
    assert.equal(
      chapters.afterSharedSettlement(old, 10, TAB),
      false,
      "the current period still folds its acknowledged rows normally",
    );
    const carriedHistory = chapters.sharedHistory([...entries, carried], [currentMarker], TAB);
    const carriedIds = carriedHistory.flatMap((item) =>
      item.kind === "entry" ? [item.entry.id] : [],
    );
    assert.equal(
      new Set(carriedIds).size,
      carriedIds.length,
      "a carried record is never rendered twice",
    );
    assert.equal(carriedIds.filter((id) => id === carried.id).length, 1);
    assert.equal(carriedHistory.at(-1)?.kind, "entry");
    assert.equal(
      carriedHistory[0].kind,
      "marker",
      "the current marker still precedes the rows it cleared",
    );
    const sourceMarker = { ...marker, id: "original-source-clearance" };
    for (const currentThrough of [0, 1, 100]) {
      for (const sourceThrough of [0, 1, 2, 3]) {
        const scoped = new Map<string, readonly TabSettlement[]>([
          ["older-period", [{ ...sourceMarker, through_seq: sourceThrough }]],
        ]);
        for (const sequence of [1, 2, 3, 4]) {
          const sourceEntry = {
            ...carried,
            created_at: 1,
            tab: { ...carried.tab!, seq: sequence },
          };
          assert.equal(
            chapters.afterSharedSettlement(sourceEntry, currentThrough, TAB, scoped),
            sequence > sourceThrough,
            "only the original period's own sequence boundary can clear a carried tally",
          );
          assert.equal(
            chapters.afterSharedSettlement(
              { ...sourceEntry, tab: { ...sourceEntry.tab, local_pending: true } },
              currentThrough,
              TAB,
              scoped,
            ),
            true,
            "an old source's queued change remains current even below its own marker",
          );
        }
      }
    }
    assert.equal(
      chapters.afterSharedSettlement(
        carried,
        100,
        TAB,
        new Map([["different-source", [sourceMarker]]]),
      ),
      true,
      "a marker supplied for another source cannot clear an unmarked old period",
    );
    const oldReopened = {
      ...carried,
      id: "source-backdated-after-clearance",
      created_at: 1,
      tab: { ...carried.tab!, seq: 3 },
    };
    const newPeriodEntry = { ...old, id: "current-period-new", tab: { ...old.tab!, seq: 1 } };
    const markerOnly = { ...marker, id: "cancelled-source-receipt" };
    const originalMap = new Map<string, readonly TabSettlement[]>([
      ["older-period", [sourceMarker]],
      ["fully-cancelled-period", [markerOnly]],
    ]);
    const sourceSnapshot = structuredClone(originalMap);
    const mixedHistory = chapters.sharedHistory(
      [carried, newPeriodEntry, oldReopened],
      [],
      TAB,
      originalMap,
    );
    const historyIds = mixedHistory.map((item) =>
      item.kind === "entry" ? item.entry.id : item.settlement.id,
    );
    assert.equal(new Set(historyIds).size, historyIds.length, "each row and receipt appears once");
    assert.ok(historyIds.indexOf(newPeriodEntry.id) < historyIds.indexOf(sourceMarker.id));
    assert.ok(historyIds.indexOf(oldReopened.id) < historyIds.indexOf(sourceMarker.id));
    assert.ok(historyIds.indexOf(sourceMarker.id) < historyIds.indexOf(carried.id));
    assert.ok(historyIds.includes(markerOnly.id), "an empty source retains its original receipt");
    assert.deepEqual(originalMap, sourceSnapshot, "rendering never rewrites source markers");
    const queuedReview = { ...old, tab: { ...old.tab!, local_pending: true } };
    assert.deepEqual(
      chapters
        .sharedHistory([queuedReview, entries.find((e) => e.id === "settled-received")!], [marker])
        .map((r) => (r.kind === "entry" ? r.entry.id : r.settlement.id)),
      ["settled-gave", "cleared", "settled-received"],
      "queued review remains on the current side of the marker",
    );
    assert.deepEqual(
      chapters
        .sharedHistory([{ ...old, tab: { ...old.tab!, voided: true } }], [marker])
        .map((r) => (r.kind === "entry" ? r.entry.id : r.settlement.id)),
      ["cleared"],
      "a cleared chapter's marker survives when every original is cancelled",
    );
    const newest = { ...marker, id: "clear-again", rev: ++server.rev, through_seq: 4 };
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: [],
      full: false,
      settlements: [newest],
    });
    assert.equal((await db.listAllPeople())[0].is_settled, 1);
    await tabsDb.insertOptimisticEntry(storedLink(), {
      id: "unsent",
      type: "debt",
      amount: 3,
      note: null,
      occurred_at: 1,
    });
    assert.equal((await db.listAllPeople())[0].is_settled, 0);
    fixture.prepare("DELETE FROM tab_entries WHERE id = 'unsent'").run();
    fixture
      .prepare(
        `INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,created_at,updated_at)
      VALUES ('local-after',?,?, 'debt',1,80000,80000), ('local-repaid',?,?, 'payment',1,80001,80001)`,
      )
      .run(VAULT, REL, VAULT, REL);
    assert.equal((await db.listAllPeople())[0].balance, 0);
    assert.equal(
      (await db.listAllPeople())[0].is_settled,
      0,
      "server chapter does not clear later private records",
    );
  });

  await test("upsertTabFromWire: full replace, optimistic survival, counts, cursor monotonic, notifiers", async () => {
    const applied: Array<{ newFromThem: number; statusChangedOnMine: number; origin: string }> = [];
    const off = events.onTabApplied((ev) =>
      applied.push({
        newFromThem: ev.newFromThem,
        statusChangedOnMine: ev.statusChangedOnMine,
        origin: ev.origin,
      }),
    );
    try {
      await tabsDb.upsertTabLink(link());
      server.parties.b = {
        label: "Synthetic Customer",
        account_name: "Ahmad",
        joined_at_ms: 2_000,
        bound: true,
      };
      const opening = server.seed({
        id: "op",
        created_by: "a",
        direction: "a_to_b",
        amount: "70",
        kind: "opening",
      });
      const theirs1 = server.seed({
        id: "b1",
        author_account_id: "writer",
        author_name: "Ahmad",
        created_by: "b",
        direction: "b_to_a",
        amount: "20.50",
      });
      const mine1 = server.seed({ id: "a1", created_by: "a", direction: "a_to_b", amount: "5" });
      const full: TabResponse = {
        tab: server.view("a"),
        entries: [opening, theirs1, mine1],
        full: true,
      };
      const c1 = await tabsDb.upsertTabFromWire(link(), full);
      assert.deepEqual(c1, { newFromThem: 1, statusChangedOnMine: 0 });
      let stored = storedLink();
      assert.equal(stored.rev, 3);
      assert.equal(stored.other_label, "Synthetic Customer");
      assert.equal(stored.other_account_name, "Ahmad");
      assert.equal((await db.getPerson(CONTACT))?.tab_account_name, "Ahmad");
      const authors = await tabsDb.listTabEntriesAsEntries(stored);
      assert.equal(authors.find((e) => e.id === "b1")?.tab?.author_name, "Ahmad");
      assert.equal(
        authors.find((e) => e.id === "op")?.tab?.author_name,
        "",
        "legacy authors are unknown, not the party owner",
      );
      assert.equal(stored.other_joined_at, 2_000);
      assert.equal(stored.last_error, null);
      assert.ok(stored.last_synced_at, "last_synced_at stamped");
      assert.equal(
        fixture.prepare("SELECT amount_minor FROM tab_entries WHERE id = 'b1'").pluck().get(),
        2_050,
      );
      assert.deepEqual(applied.at(-1), { newFromThem: 1, statusChangedOnMine: 0, origin: "pull" });
      assert.deepEqual(ledgerEmits.at(-1), { vaultId: VAULT, origin: "remote" });

      // An optimistic row the server has not seen survives a FULL pull…
      await tabsDb.insertOptimisticEntry(link(), {
        id: "opt",
        type: "payment",
        amount: 1.25,
        note: null,
        occurred_at: 12_000,
      });
      assert.equal(
        fixture.prepare("SELECT direction FROM tab_entries WHERE id = 'opt'").pluck().get(),
        "b_to_a",
      );
      assert.deepEqual(applied.at(-1)?.origin, "local");
      await tabsDb.upsertTabFromWire(link(), { ...full, tab: server.view("a") });
      assert.equal(count("tab_entries", "WHERE id = 'opt' AND local_pending = 1"), 1);
      // …and is replaced (local_pending cleared) once the server carries its id.
      // The server keeps the business date the client sent, so the acked copy
      // sorts where the optimistic row sat.
      const acked = server.seed({
        id: "opt",
        created_by: "a",
        direction: "b_to_a",
        amount: "1.25",
        occurred_at_ms: 12_000,
      });
      const c2 = await tabsDb.upsertTabFromWire(link(), {
        tab: server.view("a"),
        entries: [acked],
        full: false,
      });
      assert.deepEqual(c2, { newFromThem: 0, statusChangedOnMine: 0 });
      assert.equal(count("tab_entries", "WHERE id = 'opt' AND local_pending = 0 AND seq = 4"), 1);

      // Incremental: they accepted my row, disputed nothing, added one; I voided one.
      const emitsBefore = ledgerEmits.length;
      mine1.status = "accepted";
      mine1.status_at_ms = 20_000;
      mine1.rev = ++server.rev;
      const theirs2 = server.seed({ id: "b2", created_by: "b", direction: "b_to_a", amount: "3" });
      const voidRow = server.seed({
        id: "v1",
        created_by: "a",
        direction: "b_to_a",
        amount: "70",
        kind: "void",
        status: "accepted",
        voids_entry_id: "op",
      });
      opening.voided_by_entry_id = "v1";
      opening.rev = ++server.rev;
      const c3 = await tabsDb.upsertTabFromWire(link(), {
        tab: server.view("a"),
        entries: [mine1, theirs2, voidRow, opening].sort((x, y) => x.rev - y.rev),
        full: false,
      });
      assert.deepEqual(
        c3,
        { newFromThem: 1, statusChangedOnMine: 2 },
        "accepted + voided on mine; b2 from them; void row never counted",
      );
      assert.equal(ledgerEmits.length, emitsBefore + 1);
      stored = storedLink();
      assert.equal(stored.rev, server.rev);

      // A stale (older-rev) full response can neither rewind the cursor…
      const staleRev = stored.rev - 3;
      await tabsDb.upsertTabFromWire(link(), {
        tab: { ...server.view("a"), rev: staleRev },
        entries: [],
        full: false,
      });
      assert.equal(storedLink().rev, stored.rev);
      // …and a no-op poll (same rev, no rows, same meta) notifies nobody.
      const quiet = { applied: applied.length, ledger: ledgerEmits.length };
      await tabsDb.upsertTabFromWire(link(), { tab: server.view("a"), entries: [], full: false });
      assert.equal(applied.length, quiet.applied);
      assert.equal(ledgerEmits.length, quiet.ledger);

      // The Entry mapping every screen reads.
      const list = await tabsDb.listTabEntriesAsEntries(storedLink());
      assert.deepEqual(
        list.map((e) => e.id),
        ["opt", "b2", "a1", "b1", "op"],
        "newest first, void row omitted",
      );
      const byId = new Map(list.map((e) => [e.id, e]));
      assert.equal(byId.get("op")?.tab?.voided, true);
      assert.equal(byId.get("op")?.tab?.kind, "opening");
      assert.equal(byId.get("b1")?.type, "payment");
      assert.equal(byId.get("b1")?.amount_afn, 20.5);
      assert.equal(byId.get("b1")?.tab?.by, "them");
      assert.equal(byId.get("b1")?.tab?.other_label, "Synthetic Customer");
      assert.equal(byId.get("a1")?.type, "debt");
      assert.equal(byId.get("a1")?.accepted_at, 20_000);
      assert.equal(byId.get("a1")?.tab?.by, "me");
      assert.equal(byId.get("opt")?.tab?.local_pending, false);
      assert.equal(await tabsDb.countPendingForMe(storedLink()), 2, "b1 and b2 await me");

      // Party b sees the same rows mirrored.
      const asB = link({ tab_id: "tab-b", role: "b", party_token: "tok-b" });
      await tabsDb.upsertTabLink({ ...asB, relationship_id: "rel-b" });
      await tabsDb.upsertTabFromWire(
        { ...asB, relationship_id: "rel-b" },
        { tab: { ...server.view("b"), id: "tab-b" }, entries: [theirs1], full: true },
      );
      const bList = await tabsDb.listTabEntriesAsEntries({ ...asB, relationship_id: "rel-b" });
      assert.equal(bList[0].type, "debt");
      assert.equal(bList[0].tab?.by, "me");
    } finally {
      off();
    }
  });

  await test("pull cache: idle polls skip history; deltas and full replacements compare only received rows", async () => {
    await tabsDb.upsertTabLink(link());
    const history = Array.from({ length: 2400 }, (_, index) =>
      server.seed({
        id: `old-${index}`,
        created_by: "a",
        direction: "a_to_b",
        amount: "1",
      }),
    );
    const oldTheirs = server.seed({
      id: "old-theirs",
      created_by: "b",
      direction: "b_to_a",
      amount: "2",
    });
    await tabsDb.upsertTabFromWire(link(), {
      tab: server.view("a"),
      entries: server.entries,
      full: true,
    });
    await tabsDb.insertOptimisticEntry(link(), {
      id: "unsent",
      type: "debt",
      amount: 3,
      note: null,
      occurred_at: 20_000,
    });
    const before = fixture.prepare("SELECT * FROM tab_entries ORDER BY id").all();
    const applied: import("../tabs/types").TabAppliedEvent[] = [];
    const off = events.onTabApplied((event) => applied.push(event));
    const readResponse = async (response: TabResponse) => {
      const reads: ObservedRead[] = [];
      observedReads = reads;
      try {
        const result = await tabsDb.upsertTabFromWire(link(), response);
        return {
          result,
          reads: reads.filter((read) => /\bFROM\s+tab_entries\b/i.test(read.sql)),
        };
      } finally {
        observedReads = null;
      }
    };
    try {
      const quietLedger = ledgerEmits.length;
      const idle = await readResponse({ tab: server.view("a"), entries: [], full: false });
      assert.deepEqual(idle.result, { newFromThem: 0, statusChangedOnMine: 0 });
      assert.equal(idle.reads.length, 0, "An unchanged poll never materializes cached history");
      assert.deepEqual(fixture.prepare("SELECT * FROM tab_entries ORDER BY id").all(), before);
      assert.equal(applied.length, 0, "An idle response does not refresh screens or send notices");
      assert.equal(ledgerEmits.length, quietLedger);

      // Empty entry pages may still change link metadata. Skipping history is
      // not an early return that loses a newly joined party or its label.
      server.parties.b.label = "Renamed party";
      const metadata = await readResponse({ tab: server.view("a"), entries: [], full: false });
      assert.equal(metadata.reads.length, 0);
      assert.equal(storedLink().other_label, "Renamed party");
      assert.equal(applied.length, 1);
      assert.equal(ledgerEmits.length, quietLedger + 1);

      const reviewed = history.slice(0, 601);
      for (const entry of reviewed) {
        entry.status = "accepted";
        entry.status_at_ms = 30_000;
        entry.rev = ++server.rev;
      }
      const voidMine = server.seed({
        id: "void-mine",
        created_by: "a",
        direction: "b_to_a",
        amount: "1",
        kind: "void",
        status: "accepted",
        voids_entry_id: reviewed[0].id,
      });
      reviewed[0].voided_by_entry_id = voidMine.id;
      reviewed[0].rev = ++server.rev;
      const voidTheirs = server.seed({
        id: "void-theirs",
        created_by: "b",
        direction: "a_to_b",
        amount: "2",
        kind: "void",
        status: "accepted",
        voids_entry_id: oldTheirs.id,
      });
      oldTheirs.voided_by_entry_id = voidTheirs.id;
      oldTheirs.rev = ++server.rev;
      const newTheirs = server.seed({
        id: "new-theirs",
        created_by: "b",
        direction: "b_to_a",
        amount: "4",
      });
      const delta = await readResponse({
        tab: server.view("a"),
        entries: [...reviewed, oldTheirs, voidMine, voidTheirs, newTheirs],
        full: false,
      });
      assert.deepEqual(delta.result, { newFromThem: 1, statusChangedOnMine: 601 });
      assert.equal(
        delta.reads.reduce((sum, read) => sum + read.rows, 0),
        602,
        "Only received existing rows cross the SQLite boundary, not the other 1,800 rows",
      );
      assert.ok(
        delta.reads.length > 1 && delta.reads.every((read) => read.args.length <= 501),
        "Large responses stay within a conservative SQLite bind limit",
      );
      const notices = applied.at(-1)!.changes!;
      for (const [entryId, kind] of [
        [reviewed[0].id, "entry_voided"],
        [reviewed[1].id, "entry_accepted"],
        [oldTheirs.id, "entry_voided"],
        [newTheirs.id, "entry_created"],
      ])
        assert.ok(notices.some((notice) => notice.entryId === entryId && notice.kind === kind));
      assert.equal(applied.length, 2, "The delta publishes one committed change event");

      // Compare prior states before deleting an authoritative full snapshot.
      // Existing received rows must not be announced as new after replacement.
      server.entries = [reviewed[1], newTheirs];
      server.rev++;
      const replaced = await readResponse({
        tab: server.view("a"),
        entries: server.entries,
        full: true,
      });
      assert.deepEqual(replaced.result, { newFromThem: 0, statusChangedOnMine: 0 });
      assert.equal(
        replaced.reads.reduce((sum, read) => sum + read.rows, 0),
        2,
      );
      assert.equal(count("tab_entries"), 3, "Omitted acknowledged history is removed");
      assert.equal(count("tab_entries", "WHERE id='unsent' AND local_pending=1"), 1);
      assert.equal(applied.length, 3);

      server.entries = [];
      server.rev++;
      const cleared = await readResponse({ tab: server.view("a"), entries: [], full: true });
      assert.deepEqual(cleared.result, { newFromThem: 0, statusChangedOnMine: 0 });
      assert.equal(cleared.reads.length, 0);
      assert.equal(
        count("tab_entries"),
        1,
        "An empty full snapshot still clears acknowledged rows",
      );
      assert.equal(count("tab_entries", "WHERE id='unsent' AND local_pending=1"), 1);
      assert.equal(applied.length, 4);
    } finally {
      off();
      observedReads = null;
    }
  });

  await test("outbox: order, backoff ladder, verdict table", async () => {
    await tabsDb.upsertTabLink(link());
    const base = { tab_id: TAB, payload: "{}", attempts: 0, next_at: null, last_error: null };
    await tabsDb.enqueueTabOp({ ...base, id: "op1", op: "append", created_at: 100 });
    await tabsDb.enqueueTabOp({ ...base, id: "op2", op: "accept", created_at: 100 });
    await tabsDb.enqueueTabOp({ ...base, id: "op3", op: "close", created_at: 200 });
    assert.deepEqual(
      (await tabsDb.listDueTabOps(TAB)).map((o) => o.id),
      ["op1", "op2", "op3"],
      "same-ms ties keep insertion order",
    );
    await tabsDb.failTabOp("op1", "500 http_500", sync.tabOpBackoffMs(1));
    const deferred = fixture
      .prepare("SELECT attempts, next_at, last_error FROM tab_outbox WHERE id = 'op1'")
      .get() as { attempts: number; next_at: number; last_error: string };
    assert.equal(deferred.attempts, 1);
    assert.ok(deferred.next_at > Date.now() + 25_000, "due in ~30 s");
    assert.equal(deferred.last_error, "500 http_500");
    assert.deepEqual(
      (await tabsDb.listDueTabOps(TAB)).map((o) => o.id),
      [],
    );
    await tabsDb.completeTabOp("op2");
    assert.deepEqual(
      (await tabsDb.listDueTabOps()).map((o) => o.id),
      [],
    );
    assert.deepEqual(await tabsDb.listTabIdsWithQueuedOps(), [{ tab_id: TAB, vault_id: VAULT }]);
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 40].map(sync.tabOpBackoffMs),
      [
        30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000, 3_600_000, 3_600_000,
        3_600_000,
      ],
      "30 s doubling, capped at 1 h",
    );
    const e = (status: number, code = "x") => new errors.TabApiError(status, code, code);
    assert.equal(errors.isRetryableTabError(e(0, "network")), true);
    assert.equal(errors.isRetryableTabError(e(0, "timeout")), true);
    assert.equal(errors.isRetryableTabError(e(408)), true);
    assert.equal(errors.isRetryableTabError(e(401)), true);
    assert.equal(errors.isRetryableTabError(e(403, "pro_required")), true);
    assert.equal(errors.isRetryableTabError(e(403, "role_insufficient")), false);
    assert.equal(errors.isRetryableTabError(e(429, "rate_limited")), true);
    assert.equal(errors.isRetryableTabError(e(500)), true);
    assert.equal(errors.isRetryableTabError(e(503)), true);
    assert.equal(
      errors.isRetryableTabError(e(426, "recording_upgrade_required")),
      true,
      "an upgrade requirement cannot discard financial intent",
    );
    for (const [status, code] of [
      [404, "tab_not_found"],
      [409, "tab_closed"],
      [403, "not_author"],
      [403, "own_entry"],
      [409, "already_voided"],
      [409, "id_taken"],
      [400, "invalid_amount"],
    ] as const) {
      assert.equal(errors.isRetryableTabError(e(status, code)), false, code);
    }
    assert.equal(errors.isRetryableTabError(new Error("plain")), false);
  });

  await test("syncTab: append flushes in order, acks clear local_pending, cursor advances, hint surfaces", async () => {
    await tabsDb.upsertTabLink(link());
    server.parties.b.joined_at_ms = 2_000;
    server.seed({
      id: "b-cash",
      created_by: "b",
      direction: "b_to_a",
      amount: "500",
      occurred_at_ms: 40_000,
    });
    await tabsDb.insertOptimisticEntry(link(), {
      id: "my-1",
      type: "payment",
      amount: 500,
      note: "cash",
      occurred_at: 41_000,
    });
    await tabsDb.enqueueTabOp({
      id: "my-1",
      tab_id: TAB,
      op: "append",
      created_at: 1,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({
        id: "my-1",
        direction: "b_to_a",
        amount: "500",
        note: "cash",
        occurred_at_ms: 41_000,
      }),
    });
    const r = await sync.syncTab(TAB);
    assert.deepEqual(
      { ok: r.ok, flushed: r.flushed, failed: r.failed, error: r.error },
      { ok: true, flushed: 1, failed: 0, error: null },
    );
    assert.equal(r.newFromThem, 1, "the pull brought b-cash");
    assert.equal(count("tab_outbox"), 0);
    assert.equal(count("tab_entries", "WHERE id = 'my-1' AND local_pending = 0 AND seq = 2"), 1);
    assert.deepEqual(
      sync.takeAppendOutcome("my-1"),
      { hint: { entry_id: "b-cash", by: "b", at_ms: 40_000 }, rejected: null },
      "D17: same transfer from the other side",
    );
    assert.equal(sync.takeAppendOutcome("my-1"), null, "collected once");
    // The ack (rev 2) must NOT move the cursor: b-cash sits at rev 1, between
    // the old cursor and the ack, and only a pull from the old cursor sees it.
    assert.deepEqual(
      server.calls,
      [`POST /v1/tabs/${TAB}/entries`, `GET /v1/tabs/${TAB}?after_rev=0`],
      "the pull reads from the untouched cursor, not the ack's rev",
    );
    assert.equal(storedLink().rev, 2);
    server.calls.length = 0;
    const again = await sync.syncTab(TAB);
    assert.equal(again.pulled, 0);
    assert.deepEqual(server.calls, [`GET /v1/tabs/${TAB}?after_rev=2`]);
    // Replaying an already-acked append (a lost ack) is a 200 and still an ack.
    await tabsDb.enqueueTabOp({
      id: "my-1",
      tab_id: TAB,
      op: "append",
      created_at: 2,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({
        id: "my-1",
        direction: "b_to_a",
        amount: "500",
        note: "cash",
        occurred_at_ms: 41_000,
      }),
    });
    assert.equal((await sync.syncTab(TAB)).flushed, 1);
    assert.equal(server.entries.length, 2, "idempotent: no duplicate row server-side");
  });

  await test("syncTab: a transient failure backs the op off, blocks later ops, and keeps the optimistic row", async () => {
    await tabsDb.upsertTabLink(link());
    server.seed({ id: "b1", created_by: "b", direction: "b_to_a", amount: "9" });
    await tabsDb.insertOptimisticEntry(link(), {
      id: "my-1",
      type: "debt",
      amount: 12.34,
      note: null,
      occurred_at: 41_000,
    });
    await tabsDb.enqueueTabOp({
      id: "my-1",
      tab_id: TAB,
      op: "append",
      created_at: 1,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({
        id: "my-1",
        direction: "a_to_b",
        amount: "12.34",
        note: null,
        occurred_at_ms: 41_000,
      }),
    });
    await tabsDb.enqueueTabOp({
      id: "acc",
      tab_id: TAB,
      op: "accept",
      created_at: 2,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({ entry_id: "b1" }),
    });
    server.failNext = { status: 503, code: "http_503" };
    const r = await sync.syncTab(TAB);
    assert.equal(r.ok, true, "the pull still ran");
    assert.equal(r.failed, 1);
    assert.equal(r.flushed, 0);
    assert.match(r.error ?? "", /append: 503/);
    assert.equal(count("tab_outbox"), 2, "nothing dropped");
    const op = fixture
      .prepare("SELECT attempts, next_at FROM tab_outbox WHERE id = 'my-1'")
      .get() as { attempts: number; next_at: number };
    assert.equal(op.attempts, 1);
    assert.ok(op.next_at > Date.now() + 25_000);
    assert.equal(count("tab_entries", "WHERE id = 'my-1' AND local_pending = 1"), 1);
    assert.equal(
      server.calls.filter((c) => c.includes("/accept")).length,
      0,
      "the accept waited its turn",
    );
    assert.match(storedLink().last_error ?? "", /append: 503/);
    assert.equal(server.entries[0].status, "pending");
    // A network throw is the same class of failure.
    fixture.prepare("UPDATE tab_outbox SET next_at = NULL").run();
    server.failNext = { network: true };
    const r2 = await sync.syncTab(TAB);
    assert.match(r2.error ?? "", /append: network/);
    assert.equal(
      (
        fixture.prepare("SELECT attempts FROM tab_outbox WHERE id = 'my-1'").get() as {
          attempts: number;
        }
      ).attempts,
      2,
    );
    // Back on line: both flush, in order, and last_error clears.
    fixture.prepare("UPDATE tab_outbox SET next_at = NULL").run();
    server.calls.length = 0;
    const r3 = await sync.syncTab(TAB);
    assert.deepEqual(
      { flushed: r3.flushed, failed: r3.failed, error: r3.error },
      { flushed: 2, failed: 0, error: null },
    );
    assert.deepEqual(server.calls.slice(0, 2), [
      `POST /v1/tabs/${TAB}/entries`,
      `POST /v1/tabs/${TAB}/entries/b1/accept`,
    ]);
    assert.equal(storedLink().last_error, null);
    assert.equal(server.entries[0].status, "accepted");
  });

  await test("syncTab: a verdict drops the op, removes the optimistic row, and forces a full pull", async () => {
    dbTx.setAccountIdCache("original-writer");
    await tabsDb.upsertTabLink(link());
    server.seed({ id: "b1", created_by: "b", direction: "b_to_a", amount: "9" });
    await sync.syncTab(TAB); // cache warm, cursor at 1
    assert.equal(storedLink().rev, 1);
    // I accept their row optimistically; the server says it was already voided.
    await tabsDb.applyOptimisticStatus(link(), "b1", "accepted", null);
    await tabsDb.enqueueTabOp({
      id: "acc",
      tab_id: TAB,
      op: "accept",
      created_at: 1,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({ entry_id: "b1" }),
    });
    server.entries[0].voided_by_entry_id = "gone";
    await tabsDb.insertOptimisticEntry(link(), {
      id: "my-1",
      type: "debt",
      amount: 1,
      note: null,
      occurred_at: 41_000,
    });
    await tabsDb.enqueueTabOp({
      id: "my-1",
      tab_id: TAB,
      op: "append",
      created_at: 2,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({
        id: "my-1",
        _local: { account_id: "original-writer", role: "a" },
        direction: "a_to_b",
        amount: "1",
        note: null,
        occurred_at_ms: 41_000,
      }),
    });
    server.closedAt = 30_000; // …and meanwhile the other side closed the tab.
    server.calls.length = 0;
    const r = await sync.syncTab(TAB);
    assert.equal(r.failed, 2);
    assert.equal(count("tab_outbox"), 0, "verdicts are not retried");
    assert.equal(count("tab_failed_ops"), 2, "refused intents retained, not erased");
    const kept = await tabsDb.listFailedTabEntries(REL);
    assert.equal(kept.length, 1, "refused tally stays visible in its separate fold");
    assert.equal(kept[0].amount_afn, 1);
    dbTx.setAccountIdCache("another-writer");
    assert.deepEqual(await tabsDb.listFailedTabEntries(REL), []);
    assert.equal(count("tab_entries", "WHERE id = 'my-1'"), 0, "refused append is gone");
    assert.deepEqual(sync.takeAppendOutcome("my-1"), { hint: null, rejected: "tab_closed" });
    assert.equal(
      server.calls.at(-1),
      `GET /v1/tabs/${TAB}?after_rev=0`,
      "full pull after a verdict",
    );
    assert.equal(
      fixture.prepare("SELECT status FROM tab_entries WHERE id = 'b1'").pluck().get(),
      "pending",
      "optimistic accept overwritten by the truth",
    );
    const stored = storedLink();
    assert.equal(stored.closed_at, 30_000);
    assert.match(stored.last_error ?? "", /append: 409 tab_closed/);
    server.calls.length = 0;
    await sync.syncTab(TAB);
    assert.equal(
      server.calls.at(-1),
      `GET /v1/tabs/${TAB}?after_rev=${stored.rev}`,
      "one full pull, then incremental again",
    );
  });

  await test("syncTab: JWT only, claim an unbound legacy party when necessary; offline and no credential recorded", async () => {
    await tabsDb.upsertTabLink(link());
    server.seed({ id: "b1", created_by: "b", direction: "b_to_a", amount: "9" });
    session.jwt = "jwt-1";
    server.jwtRole = null; // bind never happened
    const r = await sync.syncTab(TAB);
    assert.equal(r.ok, true);
    assert.equal(r.pulled, 1);
    assert.equal(
      server.calls.length,
      3,
      "404 on Bearer, claim unbound legacy party, retry session",
    );
    // Once bound, the JWT alone works and no stored token is needed.
    server.jwtRole = "a";
    server.calls.length = 0;
    await tabsDb.upsertTabLink(link({ party_token: null }));
    assert.equal((await sync.syncTab(TAB)).ok, true);
    assert.equal(server.calls.length, 1);
    // Signed out with no token: returned to the caller, nothing dialled.
    session.jwt = null;
    server.calls.length = 0;
    const r2 = await sync.syncTab(TAB);
    assert.deepEqual({ ok: r2.ok, error: r2.error }, { ok: false, error: "auth_unavailable" });
    assert.equal(
      storedLink().last_error,
      null,
      "signed-out guards refuse even error metadata writes",
    );
    assert.equal(server.calls.length, 0);
    // Offline is normal, not an error to record.
    await tabsDb.upsertTabLink(link());
    net.connected = false;
    const r3 = await sync.syncTab(TAB);
    assert.deepEqual({ ok: r3.ok, error: r3.error }, { ok: false, error: "offline" });
    assert.equal(storedLink().last_error, null);
    assert.equal(server.calls.length, 0);
    assert.deepEqual(
      {
        ok: (await sync.syncTab("no-such-tab")).ok,
        error: (await sync.syncTab("no-such-tab")).error,
      },
      { ok: false, error: "no_link" },
    );
  });

  await test("late GET after session change cannot update or recreate the tab cache", async () => {
    await tabsDb.upsertTabLink(link({ party_token: null }));
    server.seed({ id: "late-pull-entry", created_by: "b", direction: "b_to_a", amount: "19" });
    for (const nextJWT of ["different-account", null]) {
      session.jwt = "jwt-1";
      const held = holdResponse("GET", `/v1/tabs/${TAB}`);
      const running = sync.syncTab(TAB);
      try {
        await held.wait();
        session.jwt = nextJWT;
        if (!nextJWT) fixture.prepare("DELETE FROM tab_links WHERE tab_id = ?").run(TAB);
        const before = tabCacheSnapshot();
        const emittedBefore = ledgerEmits.length;
        held.release();
        const result = await running;
        assert.deepEqual(
          { ok: result.ok, error: result.error },
          { ok: false, error: "session_changed" },
        );
        assert.deepEqual(
          tabCacheSnapshot(),
          before,
          "late full pull must not change another session's cache or undo deletion",
        );
        assert.equal(ledgerEmits.length, emittedBefore);
        assert.equal(count("tab_entries"), 0);
      } finally {
        held.release();
        await running;
        held.restore();
      }
    }
  });

  await test("late append ACK after session change leaves optimistic entry and outbox untouched", async () => {
    const tl = link({ party_token: null });
    await tabsDb.upsertTabLink(tl);
    await tabsDb.insertOptimisticEntry(tl, {
      id: "late-append",
      type: "debt",
      amount: 12.34,
      note: "unsent",
      occurred_at: 41000,
    });
    await tabsDb.enqueueTabOp({
      id: "late-append",
      tab_id: TAB,
      op: "append",
      created_at: 1,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: JSON.stringify({
        id: "late-append",
        direction: "a_to_b",
        amount: "12.34",
        note: "unsent",
        occurred_at_ms: 41000,
      }),
    });
    for (const nextJWT of ["different-account", null]) {
      session.jwt = "jwt-1";
      const before = tabCacheSnapshot();
      const emittedBefore = ledgerEmits.length;
      const callsBefore = server.calls.length;
      const held = holdResponse("POST", `/v1/tabs/${TAB}/entries`);
      const running = sync.syncTab(TAB);
      try {
        await held.wait();
        assert.ok(
          server.entries.some((e) => e.id === "late-append"),
          "append was accepted remotely before session changed",
        );
        session.jwt = nextJWT;
        held.release();
        const result = await running;
        assert.deepEqual(
          { ok: result.ok, error: result.error, flushed: result.flushed },
          { ok: false, error: "session_changed", flushed: 0 },
        );
        assert.deepEqual(
          tabCacheSnapshot(),
          before,
          "late ACK must not cache, delete, fail or retry an old session's outbox row",
        );
        assert.equal(ledgerEmits.length, emittedBefore);
        assert.equal(sync.takeAppendOutcome("late-append"), null);
        assert.deepEqual(
          server.calls.slice(callsBefore),
          [`POST /v1/tabs/${TAB}/entries`],
          "no follow-up pull after session refusal",
        );
      } finally {
        held.release();
        await running;
        held.restore();
      }
    }
  });

  await test("late /mine response after session change cannot restore shared links", async () => {
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    for (const nextJWT of ["different-account", null]) {
      session.jwt = "jwt-1";
      const before = tabCacheSnapshot();
      const emittedBefore = ledgerEmits.length;
      const held = holdResponse("GET", "/v1/tabs/mine");
      const running = sync.reconcileTabsFromServer();
      try {
        await held.wait();
        session.jwt = nextJWT;
        held.release();
        await running;
        assert.deepEqual(
          tabCacheSnapshot(),
          before,
          "recovery must not restore old account links into a changed or deleted session",
        );
        assert.equal(count("tab_links"), 0);
        assert.equal(ledgerEmits.length, emittedBefore);
      } finally {
        held.release();
        await running;
        held.restore();
      }
    }
  });

  await test("syncTab coalesces per tab and requestTabSync debounces", async () => {
    await tabsDb.upsertTabLink(link());
    const burst = await Promise.all([
      sync.syncTab(TAB),
      sync.syncTab(TAB),
      sync.syncTab(TAB),
      sync.syncTab(TAB),
    ]);
    assert.ok(burst.every((r) => r.ok));
    assert.equal(server.calls.length, 2, "one in flight + one trailing");
    server.calls.length = 0;
    await deliverTabPokes(3);
    assert.equal(server.calls.length, 1, "300 ms debounce → one pull");
  });

  await test("reconcileTabsFromServer inserts missing links from /mine, marks closes, never deletes", async () => {
    session.jwt = "jwt-1";
    server.jwtRole = "a";
    server.mine = [
      { tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL },
      {
        tab: { ...server.view("a"), id: "elsewhere" },
        role: "b",
        vault_id: VAULT,
        relationship_id: "rel-not-restored-yet",
      },
      {
        tab: { ...server.view("a"), id: "web-only" },
        role: "b",
        vault_id: null,
        relationship_id: null,
      },
    ];
    await sync.reconcileTabsFromServer();
    assert.equal(count("tab_links"), 1, "only the tab whose contact exists locally");
    // The App health report's trace of what discovery could not bind (#8).
    assert.deepEqual(sync.tabDiscoveryStatus().skips, { unbound: 1, waiting: 1, conflicts: 0 });
    assert.equal(sync.tabDiscoveryStatus().failures, 0);
    assert.notEqual(sync.tabDiscoveryStatus().lastOkAt, null);
    const stored = storedLink();
    assert.equal(stored.party_token, null, "JWT is the credential");
    assert.equal(stored.rev, 0, "only a pull advances the cursor; this empty tab remains rev 0");
    assert.notEqual(stored.last_synced_at, null, "discovery pulls the new binding immediately");
    assert.equal(stored.my_label, "Synthetic Shop");
    // Local link kept even when /mine stops listing it; a server close lands.
    server.parties.b.account_name = "Live profile";
    server.seed({ id: "just-before-close", created_by: "b", direction: "b_to_a", amount: "17" });
    server.closedAt = 77;
    server.rev++;
    server.mine = [
      {
        tab: { ...server.view("a"), closed_at_ms: 77 },
        role: "a",
        vault_id: VAULT,
        relationship_id: REL,
      },
    ];
    await sync.reconcileTabsFromServer();
    assert.equal(storedLink().closed_at, 77);
    assert.equal(
      count("tab_entries", "WHERE id = 'just-before-close'"),
      1,
      "closing must pull the last peer tally before freezing the cache",
    );
    assert.equal(storedLink().other_account_name, "Live profile");
    // Deleting an account can update an already-closed shared period. Its
    // cache must refresh even though the ordinary open-tab sweep skips it.
    server.closedReason = "account_deleted";
    server.parties.b.account_name = "";
    server.rev++;
    server.mine[0].tab = server.view("a");
    await sync.reconcileTabsFromServer();
    assert.equal(storedLink().closed_reason, "account_deleted");
    assert.equal(storedLink().other_account_name, "");
    assert.equal(storedLink().rev, server.rev);
    assert.equal(
      count("tab_entries", "WHERE id = 'just-before-close'"),
      1,
      "retained evidence survives metadata detachment",
    );
    server.mine = [];
    await sync.reconcileTabsFromServer();
    assert.equal(count("tab_links"), 1);
    // Signed out → no call at all; a failing /mine → swallowed.
    session.jwt = null;
    server.calls.length = 0;
    await sync.reconcileTabsFromServer();
    assert.equal(server.calls.length, 0);
    session.jwt = "jwt-1";
    server.failNext = { status: 500, code: "http_500" };
    await sync.reconcileTabsFromServer();
    assert.equal(
      sync.tabDiscoveryStatus().failures,
      1,
      "a failing /mine is counted for the report",
    );
  });

  await test("restore discovers and pulls the shared book instead of leaving the pre-link 500", async () => {
    fixture
      .prepare(
        `INSERT INTO entries (id, vault_id, relationship_id, type, amount_afn, created_at, updated_at)
       VALUES ('before-link', ?, ?, 'debt', 500, 2, 2)`,
      )
      .run(VAULT, REL);
    assert.equal((await db.getPerson(CONTACT))?.balance, 500);
    server.seed({
      id: "opening",
      kind: "opening",
      created_by: "a",
      direction: "a_to_b",
      amount: "500",
      status: "accepted",
      status_at_ms: 6_000,
    });
    server.seed({
      id: "new-tally",
      created_by: "b",
      direction: "b_to_a",
      amount: "125",
      status: "accepted",
      status_at_ms: 7_000,
    });
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    await sync.reconcileTabsFromServer();
    const restored = await db.getPerson(CONTACT);
    assert.equal(
      restored?.balance,
      375,
      "the opening absorbs the local 500; it is never added twice",
    );
    assert.equal(restored?.tab_id, TAB, "the restored contact is linked");
    const rows = await db.listEntries(CONTACT);
    assert.deepEqual(rows.map((row) => row.id).sort(), ["new-tally", "opening"]);
    assert.equal(rows.find((row) => row.id === "new-tally")?.accepted_at, 7_000);
    assert.equal(count("event_log"), 0, "shared server rows never become signed vault events");
    assert.equal(storedLink().rev, server.rev, "the completed pull owns the cursor");
  });

  await test("an empty recovered shared book refreshes the existing screen and linked badge", async () => {
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    const applied: string[] = [];
    const stop = events.onTabApplied((event) => applied.push(event.tabId));
    try {
      await sync.reconcileTabsFromServer();
      assert.deepEqual(applied, [TAB], "first pull announces a new rev-zero binding");
      assert.equal(ledgerEmits.length, 1, "home and contact refresh without navigation");
      await sync.syncTab(TAB);
      assert.equal(applied.length, 1, "unchanged subsequent pulls are silent");
    } finally {
      stop();
    }
  });

  await test("another phone's re-link pulls the old period's close before inserting the new binding", async () => {
    await tabsDb.upsertTabLink(link({ tab_id: "old-period", linked_at: 1, rev: 2 }));
    server.seed({
      id: "new-opening",
      status: "accepted",
      kind: "opening",
      created_by: "a",
      direction: "a_to_b",
      amount: "375",
    });
    const oldTab = { ...server.view("a"), id: "old-period", rev: 3, closed_at_ms: 50 };
    // /mine is newest-first: inserting this open link before applying the old
    // period's close violates idx_tab_links_open_rel on a second phone.
    server.mine = [
      { tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL, linked_at_ms: 99 },
      { tab: oldTab, role: "a", vault_id: VAULT, relationship_id: REL, linked_at_ms: 1 },
    ];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: Parameters<typeof fakeFetch>[1]) => {
      if (new URL(url).pathname === "/v1/tabs/old-period") {
        server.calls.push("GET /v1/tabs/old-period");
        return reply(200, { tab: oldTab, entries: [], full: false });
      }
      return fakeFetch(url, init);
    }) as typeof fetch;
    try {
      await sync.reconcileTabsFromServer();
      assert.equal((await tabsDb.getTabLink("old-period"))?.closed_at, 50);
      assert.equal((await tabsDb.getTabLink(TAB))?.closed_at, null);
      assert.equal((await db.getPerson(CONTACT))?.tab_id, TAB);
      assert.equal((await db.getPerson(CONTACT))?.balance, 375);
      assert.equal(count("tab_links"), 2, "the old frozen history remains available");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  await test("a live poke discovers a tab linked on another phone and pulls its accepted tallies", async () => {
    server.seed({
      id: "remote-accepted",
      created_by: "b",
      direction: "a_to_b",
      amount: "18",
      status: "accepted",
      status_at_ms: 22_000,
    });
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    await deliverTabPokes(2);
    assert.equal(count("tab_links"), 1);
    assert.equal(count("tab_entries"), 1);
    assert.equal((await db.listEntries(CONTACT))[0].accepted_at, 22_000);
    assert.equal(server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length, 1);
    assert.equal(count("event_log"), 0);
  });

  await test("concurrent account-wide discoveries coalesce and retain the newest missing-contact wait", async () => {
    const held = holdResponse("GET", "/v1/tabs/mine");
    const running = sync.reconcileTabsFromServer();
    try {
      await held.wait();
      // The first response was formed before another phone linked a contact.
      server.seed({ id: "new-binding", created_by: "b", direction: "a_to_b", amount: "13" });
      server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
      assert.equal(sync.reconcileTabsFromServer(), running);
      assert.equal(sync.reconcileTabsFromServer(), running);
      assert.equal(
        server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length,
        1,
        "no overlapping discovery request",
      );
      held.release();
      await running;
      assert.equal(
        server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length,
        2,
        "one trailing discovery fetches the new binding",
      );
      assert.equal(count("tab_entries", "WHERE id = 'new-binding'"), 1);
    } finally {
      held.release();
      await running;
      held.restore();
    }
  });

  await test("a slow first shared contact does not block a later contact's pull", async () => {
    await tabsDb.upsertTabLink(
      link({ tab_id: "slow-tab", relationship_id: "slow-rel", linked_at: 1 }),
    );
    await tabsDb.upsertTabLink(link({ linked_at: 2 }));
    server.seed({ id: "fast-tally", created_by: "b", direction: "a_to_b", amount: "29" });
    const held = holdResponse("GET", "/v1/tabs/slow-tab");
    const running = sync.syncAllTabs();
    try {
      await held.wait();
      await drainFixtureWork();
      assert.equal(
        count("tab_entries", "WHERE id = 'fast-tally'"),
        1,
        "later contact finishes while the first reply is still held",
      );
    } finally {
      held.release();
      await running;
      held.restore();
    }
  });

  await test("network return and a newly restored contact retry tab discovery; background and stop do not", async () => {
    fixture.prepare("DELETE FROM relationships WHERE id = ?").run(REL);
    server.seed({ id: "after-contact", created_by: "b", direction: "a_to_b", amount: "9" });
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    net.connected = false;
    const stop = sync.startTabSyncLoop();
    try {
      await sync.syncAllTabs({ discover: false });
      assert.equal(server.calls.length, 0);
      const discovery = holdResponse("GET", "/v1/tabs/mine");
      try {
        net.connected = true;
        for (const listener of networkListeners) listener({ isConnected: true });
        await discovery.wait();
        const sweep = sync.syncAllTabs({ discover: false });
        discovery.release();
        await sweep;
      } finally {
        discovery.release();
        discovery.restore();
      }
      assert.equal(count("tab_links"), 0, "binding waits for its ordinary vault relationship");
      assert.equal(sync.tabDiscoveryStatus().skips.waiting, 1);
      fixture
        .prepare(`INSERT INTO relationships VALUES (?, ?, ?, 'peer', ?, 1, 1, NULL, NULL)`)
        .run(REL, SELF, CONTACT, VAULT);
      const callsBeforeApply = server.calls.length;
      for (const listener of ledgerListeners) listener(VAULT, "remote");
      await sync.syncAllTabs({ discover: false });
      assert.equal(count("tab_entries"), 1, "vault apply wakes the pending binding immediately");
      assert.ok(
        server.calls.slice(callsBeforeApply).some((call) => call.startsWith("GET /v1/tabs/mine")),
        "the ledger notification triggered discovery without a later network poll",
      );
      appState.currentState = "background";
      for (const listener of appStateListeners) listener("background");
      const calls = server.calls.length;
      net.connected = false;
      for (const listener of networkListeners) listener({ isConnected: false });
      net.connected = true;
      for (const listener of networkListeners) listener({ isConnected: true });
      // Let the network listener finish requeuing offline operations.
      await drainFixtureWork();
      assert.equal(server.calls.length, calls);
    } finally {
      stop();
    }
    assert.equal(appStateListeners.size, 0);
    assert.equal(networkListeners.size, 0);
    assert.equal(ledgerListeners.size, 0);
  });

  await test("readmission immediately refreshes a retained revoked side while its other perspective is already current", async () => {
    const secondVault = "readmission-own-vault",
      secondRel = "readmission-own-rel";
    dbTx.setAccountIdCache("readmitted-account");
    fixture.prepare("INSERT INTO vaults(id,currency) VALUES(?,'AFN')").run(secondVault);
    fixture
      .prepare(
        "INSERT INTO relationships(id,user_a_id,user_b_id,context,vault_id,created_at,updated_at) VALUES(?,?,?,?,?,1,1)",
      )
      .run(secondRel, SELF, CONTACT, "peer", secondVault);
    fixture
      .prepare("INSERT INTO vault_members_mirror VALUES(?,?,1,2)")
      .run(VAULT, "readmitted-account");
    await tabsDb.upsertTabLink(
      link({
        rev: 1,
        last_synced_at: 1,
        last_error: "404 tab_not_found",
        other_joined_at: null,
        party_token: null,
      }),
    );
    server.rev = 1;
    server.bothRoles = true;
    server.parties.b.joined_at_ms = 2_000;
    server.seed({
      id: "kept-on-readmission",
      created_by: "a",
      direction: "a_to_b",
      amount: "500",
      status: "accepted",
      status_at_ms: 3_000,
    });
    server.mine = [
      { tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL },
      { tab: server.view("b"), role: "b", vault_id: secondVault, relationship_id: secondRel },
    ];
    const stop = sync.startTabSyncLoop();
    try {
      await sync.syncAllTabs();
      assert.equal((await tabsDb.getTabLink(TAB, VAULT))?.rev, 1);
      assert.equal((await tabsDb.getTabLink(TAB, secondVault))?.rev, 2);
      const before = server.calls.length;
      fixture
        .prepare("UPDATE vault_members_mirror SET accepted_at=3,revoked_at=NULL WHERE vault_id=?")
        .run(VAULT);
      for (const listener of ledgerListeners) listener(VAULT, "remote");
      await drainFixtureWork();
      const recovered = await tabsDb.getTabLink(TAB, VAULT);
      assert.equal(
        recovered?.rev,
        2,
        "readmission refreshes metadata without a timer tick, navigation or another invite",
      );
      assert.equal(recovered?.other_joined_at, 2_000);
      assert.equal(recovered?.last_error, null);
      assert.ok(server.calls.length > before);
      assert.equal(
        count("tab_entries"),
        1,
        "both perspectives retain one unchanged financial record",
      );
      const settledCalls = server.calls.length;
      for (const listener of ledgerListeners) listener(VAULT, "remote");
      await drainFixtureWork();
      assert.equal(
        server.calls.length,
        settledCalls,
        "ordinary ledger updates stop forcing discovery after readmission is consumed",
      );
    } finally {
      stop();
    }
  });

  await test("foreground fallback pulls a watched tab every 5s; idle links wait for the minute sweep", async () => {
    sync._resetTabSyncPacingForTests();
    await tabsDb.upsertTabLink(link());
    mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
    const tick = async (ms: number) => {
      mock.timers.tick(ms);
      await drainFixtureWork();
    };
    const mine = () => server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length;
    const pulls = () =>
      server.calls.filter((call) => call.startsWith(`GET /v1/tabs/${TAB}?`)).length;
    const stop = sync.startTabSyncLoop();
    const unwatch = sync.watchTab(TAB);
    try {
      await drainFixtureWork();
      assert.equal(mine(), 1);
      assert.equal(pulls(), 1, "one pull when the loop starts");
      await tick(4_999);
      assert.equal(pulls(), 1, "no pull before the 5 s tick");
      await tick(1);
      assert.equal(pulls(), 2, "the watched tab is pulled at 5 s");
      await tick(5_000);
      assert.equal(mine(), 1, "binding discovery keeps its own minute cadence");
      assert.equal(pulls(), 3, "the tab on screen is pulled on every 5 s tick");
      // Polling every link every 5 s spent the per-network read budget
      // (3000/h per IP) at five shared contacts. An idle link waits.
      unwatch();
      await tick(5_000);
      assert.equal(pulls(), 3, "an idle link is not pulled between minute sweeps");
      await tick(45_000);
      assert.equal(pulls(), 4, "the minute sweep still pulls every link");
      assert.equal(mine(), 2, "and discovery runs on its minute");
    } finally {
      unwatch();
      stop();
      mock.timers.reset();
    }
  });

  await test("a failing discovery backs off instead of running every tick; a 429 pauses the loop", async () => {
    sync._resetTabSyncPacingForTests();
    await tabsDb.upsertTabLink(link());
    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    const mine = () => server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length;
    try {
      server.failNext = { status: 503, code: "http_503" };
      await sync.syncAllTabs();
      assert.equal(mine(), 1);
      for (let i = 0; i < 3; i++) await sync.syncAllTabs({ discover: false });
      assert.equal(mine(), 1, "a failed /mine is not retried on every tick");
      offset += 16_000;
      await sync.syncAllTabs({ discover: false });
      assert.equal(mine(), 2, "it is retried after the first backoff step");
      const before = server.calls.length;
      server.failNext = { status: 429, code: "rate_limited" };
      offset += 61_000;
      await sync.syncAllTabs({ discover: false });
      const paused = server.calls.length;
      assert.ok(paused > before, "the sweep that met the 429 ran");
      await sync.syncAllTabs({ discover: false });
      await sync.syncAllTabs();
      assert.equal(server.calls.length, paused, "nothing more is requested while rate-limited");
      offset += 61_000;
      await sync.syncAllTabs();
      assert.ok(server.calls.length > paused, "the loop resumes after the pause");
    } finally {
      Date.now = realNow;
      sync._resetTabSyncPacingForTests();
    }
  });

  await test("a vault apply between a missing relationship read and reply cannot lose the discovery wakeup", async () => {
    fixture.prepare("DELETE FROM relationships WHERE id = ?").run(REL);
    server.seed({ id: "racing-contact", created_by: "b", direction: "a_to_b", amount: "11" });
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    afterMissingRelationshipRead = () => {
      fixture
        .prepare(`INSERT INTO relationships VALUES (?, ?, ?, 'peer', ?, 1, 1, NULL, NULL)`)
        .run(REL, SELF, CONTACT, VAULT);
      for (const listener of ledgerListeners) listener(VAULT, "remote");
    };
    const stop = sync.startTabSyncLoop();
    try {
      await sync.syncAllTabs({ discover: false });
      assert.equal(count("tab_links"), 1, "the racing apply queues a trailing discovery");
      assert.equal(count("tab_entries", "WHERE id = 'racing-contact'"), 1);
      assert.equal(server.calls.filter((call) => call.startsWith("GET /v1/tabs/mine")).length, 2);
    } finally {
      stop();
      afterMissingRelationshipRead = null;
    }
  });

  await test("foreground timer ticks join a slow sweep without making it run forever", async () => {
    await tabsDb.upsertTabLink(link({ party_token: null, last_synced_at: 1 }));
    const unwatch = sync.watchTab(TAB);
    const pulls = () => server.calls.filter((call) => call.startsWith(`GET /v1/tabs/${TAB}?`)).length;
    const held = holdResponse("GET", `/v1/tabs/${TAB}`);
    const running = sync.syncAllTabs();
    try {
      await held.wait();
      assert.equal(pulls(), 1);
      // The public async wrapper returns a separate promise per caller.
      // Check that every caller waits on the same held network pass.
      let completed = 0;
      const ticks = Array.from({ length: 10 }, () =>
        sync.syncAllTabs({ discover: false }).then(() => { completed++; }),
      );
      await drainFixtureWork();
      assert.equal(completed, 0, "timer callers wait for the pending pull");
      held.release();
      await Promise.all([running, ...ticks]);
      assert.equal(completed, ticks.length);
      assert.equal(pulls(), 1, "periodic ticks do not queue another pull for the watched tab");
    } finally {
      unwatch();
      held.release();
      await running;
      held.restore();
    }
  });

  await test("syncAllTabs sweeps open links and still flushes a closed link's close op", async () => {
    await tabsDb.upsertTabLink(link());
    await tabsDb.upsertTabLink({
      ...link({ tab_id: "closed-one", relationship_id: "rel-2", closed_at: 50 }),
    });
    await tabsDb.enqueueTabOp({
      id: "cl",
      tab_id: "closed-one",
      op: "close",
      created_at: 1,
      attempts: 0,
      next_at: null,
      last_error: null,
      payload: "{}",
    });
    await sync.syncAllTabs();
    assert.ok(
      server.calls.some((c) => c === `GET /v1/tabs/${TAB}?after_rev=0`),
      "open link pulled",
    );
    assert.ok(
      server.calls.some((c) => c.startsWith("POST /v1/tabs/closed-one/close")),
      "closed link's op flushed",
    );
    assert.equal(
      count("tab_outbox", "WHERE id = 'cl'"),
      0,
      "the fake 404s the unknown tab id: a verdict, dropped",
    );
  });

  await test("one account discovers both Kaata perspectives without duplicating financial records", async () => {
    const secondVault = "counterparty-vault",
      secondRel = "counterparty-rel";
    fixture.prepare("INSERT INTO vaults(id,currency) VALUES(?, 'AFN')").run(secondVault);
    fixture
      .prepare(
        "INSERT INTO relationships(id,user_a_id,user_b_id,context,vault_id,created_at,updated_at) VALUES(?,?,?,?,?,1,1)",
      )
      .run(secondRel, SELF, CONTACT, "peer", secondVault);
    server.bothRoles = true;
    server.parties.b.joined_at_ms = 2_000;
    server.seed({
      id: "same-transfer",
      created_by: "a",
      direction: "a_to_b",
      amount: "500",
      status: "accepted",
      status_at_ms: 3_000,
    });
    server.mine = [
      { tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL },
      { tab: server.view("b"), role: "b", vault_id: secondVault, relationship_id: secondRel },
    ];
    await sync.reconcileTabsFromServer();
    const a = await tabsDb.getTabLink(TAB, VAULT),
      b = await tabsDb.getTabLink(TAB, secondVault);
    assert.equal(a?.role, "a");
    assert.equal(b?.role, "b");
    assert.equal(count("tab_links"), 2);
    assert.equal(count("tab_entries"), 1, "one shared financial book, two local bindings");
    assert.equal((await db.getPerson(CONTACT))?.balance, 500);
    dbTx.setActiveVaultIdCache(secondVault);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      -500,
      "same transfer reverses perspective in the other Kaata",
    );
    assert.equal(
      (await tabsDb.getTabLink(TAB))?.role,
      "b",
      "default lookups follow selected Kaata",
    );
    const exportedA = await db.listEntriesForExport(VAULT);
    const exportedB = await db.listEntriesForExport(secondVault);
    assert.deepEqual(
      exportedA.map((entry) => [entry.id, entry.type, entry.amount_afn, entry.tab?.by]),
      [["same-transfer", "debt", 500, "me"]],
      "exporting A while B is selected keeps A's money direction and attribution without duplicate rows",
    );
    assert.deepEqual(
      exportedB.map((entry) => [entry.id, entry.type, entry.amount_afn, entry.tab?.by]),
      [["same-transfer", "payment", 500, "them"]],
      "the same shared record exports from B's own perspective",
    );
    await assert.rejects(
      tabsDb.upsertTabFromWire(b!, { tab: server.view("a"), entries: [], full: false }),
      /other Kaata/,
    );
    fixture.prepare("DELETE FROM tab_links WHERE tab_id=? AND vault_id=?").run(TAB, VAULT);
    assert.equal(count("tab_entries"), 1, "leaving one Kaata preserves the other binding's ledger");
    fixture.prepare("DELETE FROM tab_links WHERE tab_id=? AND vault_id=?").run(TAB, secondVault);
    assert.equal(count("tab_entries"), 0, "last binding cleanup removes the shared cache");
  });

  await test("an old member-side cache cannot block recovery of an accepted counterparty binding", async () => {
    const joinedVault = "joined-vault",
      joinedRel = "joined-rel";
    fixture.prepare("INSERT INTO vaults(id,currency) VALUES(?,'AFN')").run(joinedVault);
    fixture
      .prepare(
        "INSERT INTO relationships(id,user_a_id,user_b_id,context,vault_id,created_at,updated_at) VALUES(?,?,?,?,?,1,1)",
      )
      .run(joinedRel, SELF, CONTACT, "peer", joinedVault);
    await tabsDb.upsertTabLink(link({ last_error: "404 tab_not_found", party_token: null }));
    server.jwtRole = "b";
    server.revokedMineVaults.add(VAULT);
    server.parties.b.joined_at_ms = 2_000;
    server.seed({ id: "host-pending", created_by: "a", direction: "a_to_b", amount: "500" });
    server.mine = [
      { tab: server.view("b"), role: "b", vault_id: joinedVault, relationship_id: joinedRel },
    ];
    dbTx.setActiveVaultIdCache(joinedVault);
    await deliverTabPokes(1);
    const recovered = await tabsDb.getTabLink(TAB, joinedVault);
    assert.equal(recovered?.role, "b");
    assert.equal(recovered?.last_error, null);
    assert.equal(
      (await tabsDb.getTabLink(TAB, VAULT))?.role,
      "a",
      "retained old membership cache is independent",
    );
    assert.equal((await db.getPerson(CONTACT))?.tab_id, TAB);
    assert.equal((await db.getPerson(CONTACT))?.tab_pending_count, 1);
    assert.equal(
      (await db.listEntries(CONTACT))[0]?.id,
      "host-pending",
      "the already accepted invite downloads without resending",
    );
    assert.equal(
      (await sync.syncTab(TAB, VAULT)).ok,
      false,
      "the revoked perspective remains refused",
    );
    assert.equal(
      (await tabsDb.getTabLink(TAB, joinedVault))?.last_error,
      null,
      "a refused old-side pull cannot overwrite the new binding's state",
    );
    assert.equal(
      (await db.listEntries(CONTACT))[0]?.id,
      "host-pending",
      "a failed old-side pull cannot erase the recovered record",
    );
  });

  await test("verified revoked views stop polling, preserve queued intent, and resume on readmission", async () => {
    const { isTabVaultRevoked } =
      require("../tabs/binding-access") as typeof import("../tabs/binding-access");
    dbTx.setAccountIdCache("member-account");
    const cached = link({ party_token: null });
    await tabsDb.upsertTabLink(cached);
    server.seed({ id: "kept-record", created_by: "a", direction: "a_to_b", amount: "12" });
    await tabsDb.upsertTabFromWire(cached, {
      tab: server.view("a"),
      entries: server.entries,
      full: true,
    });
    assert.equal(await isTabVaultRevoked(VAULT), false, "missing proof never blocks cache repair");
    fixture
      .prepare("INSERT INTO vault_members_mirror VALUES(?,?,1,2)")
      .run(VAULT, "member-account");
    assert.equal(await isTabVaultRevoked(VAULT), true);
    const before = server.calls.length;
    assert.equal((await sync.syncTab(TAB, VAULT)).error, "membership_revoked");
    await sync.reconcileTabsFromServer();
    assert.equal(
      server.calls.length,
      before,
      "known revoked views make neither history nor discovery requests",
    );
    assert.equal(count("tab_entries"), 1, "the cached record remains available for recovery");

    await tabsDb.enqueueTabOp({
      id: "removed-member-intent",
      tab_id: TAB,
      vault_id: VAULT,
      op: "append",
      payload: JSON.stringify({
        id: "removed-member-intent",
        direction: "a_to_b",
        amount: "5",
        note: null,
        occurred_at_ms: 2_000,
      }),
      created_at: 2_000,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    server.jwtRole = "b";
    await sync.syncTab(TAB, VAULT);
    assert.equal(
      count("tab_outbox"),
      0,
      "the server, not the local mirror, resolves the pending write",
    );
    assert.equal(count("tab_failed_ops"), 1, "the refused intent remains a visible receipt");
    assert.equal(count("tab_entries"), 1);

    fixture.prepare("UPDATE vault_members_mirror SET revoked_at=NULL WHERE vault_id=?").run(VAULT);
    server.jwtRole = "a";
    assert.equal(
      await isTabVaultRevoked(VAULT),
      false,
      "membership changes invalidate the skip immediately",
    );
    assert.equal((await sync.syncTab(TAB, VAULT)).ok, true);
    assert.equal((await tabsDb.getTabLink(TAB, VAULT))?.last_error, null);
  });

  await test("offline intents retain their Kaata role through a switch and concurrent sync", async () => {
    const secondVault = "counterparty-vault",
      secondRel = "counterparty-rel";
    fixture.prepare("INSERT INTO vaults(id,currency) VALUES(?,'AFN')").run(secondVault);
    fixture
      .prepare(
        "INSERT INTO relationships(id,user_a_id,user_b_id,context,vault_id,created_at,updated_at) VALUES(?,?,?,?,?,1,1)",
      )
      .run(secondRel, SELF, CONTACT, "peer", secondVault);
    const a = link(),
      b = link({ vault_id: secondVault, relationship_id: secondRel, role: "b", party_token: null });
    await tabsDb.upsertTabLink(a);
    await tabsDb.upsertTabLink(b);
    server.bothRoles = true;
    const op = (id: string, direction: string) => ({
      id,
      tab_id: TAB,
      op: "append" as const,
      payload: JSON.stringify({ id, direction, amount: "25", note: null, occurred_at_ms: 2_000 }),
      created_at: 2_000,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    await tabsDb.queueTabMutation(a, op("from-a", "a_to_b"));
    await tabsDb.queueTabMutation(b, op("from-b", "b_to_a"));
    dbTx.setActiveVaultIdCache(secondVault);
    const result = await Promise.all([sync.syncTab(TAB, VAULT), sync.syncTab(TAB, secondVault)]);
    assert(result.every((r) => r.ok));
    assert.equal(count("tab_outbox"), 0);
    assert.equal(server.entries.find((e) => e.id === "from-a")?.created_by, "a");
    assert.equal(server.entries.find((e) => e.id === "from-b")?.created_by, "b");
    assert.equal(count("tab_entries"), 2);
    const latest = server.view("b");
    await tabsDb.upsertTabFromWire(a, {
      tab: { ...server.view("a"), rev: 0 },
      entries: [],
      full: true,
    });
    assert.equal(
      count("tab_entries"),
      2,
      "older full snapshot from another perspective cannot erase the newer book",
    );
    assert.equal((await tabsDb.getTabLink(TAB, secondVault))?.rev, latest.rev);
  });

  await test("a refused optimistic close restores every cached Kaata perspective", async () => {
    const a = link(),
      b = link({
        vault_id: "other-vault",
        relationship_id: "other-rel",
        role: "b",
        party_token: null,
      });
    await tabsDb.upsertTabLink(a);
    await tabsDb.upsertTabLink(b);
    await tabsDb.queueTabMutation(a, {
      id: "denied-close",
      tab_id: TAB,
      op: "close",
      payload: "{}",
      created_at: 10,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    assert((await tabsDb.listTabLinksForId(TAB)).every((row) => row.closed_at === 10));
    server.failNext = { status: 403, code: "role_insufficient" };
    const result = await sync.syncTab(TAB, VAULT);
    assert.equal(result.failed, 1);
    assert(
      (await tabsDb.listTabLinksForId(TAB)).every((row) => row.closed_at === null),
      "refusing one side's close cannot leave the other Kaata falsely unlinked",
    );
    assert.equal(count("tab_failed_ops"), 1, "refused intent remains diagnostic evidence");
  });

  await test("discovery notices same-revision acceptance and stale metadata cannot undo it", async () => {
    const a = link({ unjoined_invitation: 0 });
    await tabsDb.upsertTabLink(a);
    await sync.syncTab(TAB);
    const before = server.view("a");
    server.parties.b.joined_at_ms = 7_000;
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    await sync.reconcileTabsFromServer();
    assert.equal((await tabsDb.getTabLink(TAB))?.other_joined_at, 7_000);
    await tabsDb.upsertTabFromWire(a, { tab: before, entries: [], full: false });
    assert.equal(
      (await tabsDb.getTabLink(TAB))?.other_joined_at,
      7_000,
      "same financial revision cannot undo a confirmed join",
    );
  });

  await test("shared badge follows explicit join metadata, without changing balances or retained history", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    server.parties.b = {
      label: "Synthetic Customer",
      account_name: "Known account",
      phone: "+93700000001",
      bound: true,
      joined_at_ms: null,
    };
    const opening = server.seed({
      id: "accepted-without-join",
      created_by: "a",
      direction: "a_to_b",
      amount: "70.25",
      kind: "opening",
      status: "accepted",
      status_at_ms: 6_000,
    });
    const waitingResponse: TabResponse = {
      tab: server.view("a"),
      entries: [opening],
      full: true,
    };
    await tabsDb.upsertTabFromWire(tl, waitingResponse);
    const waiting = await db.getPerson(CONTACT);
    assert.ok(waiting);
    assert.equal(waiting.tab_account_name, "Known account");
    assert.equal(waiting.balance, 70.25);
    assert.equal(waiting.tab_other_joined, 0);
    assert.equal(
      personSharedAccountStatus(waiting),
      "waiting",
      "account binding, a name/phone, and an accepted opening do not prove joining",
    );
    assert.equal(personSharedAccountStatus((await db.listAllPeople())[0]), "waiting");
    assert.equal(sharedAccountLinkStatus(storedLink()), "waiting");
    const originalEntries = fixture.prepare("SELECT * FROM tab_entries ORDER BY id").all();
    const refreshesBefore = ledgerEmits.length;
    const applied: import("../tabs/types").TabAppliedEvent[] = [];
    const stop = events.onTabApplied((event) => applied.push(event));
    try {
      server.parties.b.joined_at_ms = 7_000;
      server.rev++;
      await tabsDb.upsertTabFromWire(tl, {
        tab: server.view("a"),
        entries: [],
        full: false,
      });
      const joined = await db.getPerson(CONTACT);
      assert.ok(joined);
      assert.equal(joined.tab_other_joined, 1);
      assert.equal(personSharedAccountStatus(joined), "joined");
      assert.equal(personSharedAccountStatus((await db.listAllPeople())[0]), "joined");
      assert.equal(sharedAccountLinkStatus(storedLink()), "joined");
      assert.equal(joined.balance, waiting.balance, "joining does not change a financial amount");
      assert.deepEqual(
        fixture.prepare("SELECT * FROM tab_entries ORDER BY id").all(),
        originalEntries,
      );
      assert.equal(
        ledgerEmits.length,
        refreshesBefore + 1,
        "metadata-only join refreshes visible people",
      );
      assert.equal(applied.length, 1);
      assert.equal(applied[0].relationshipId, REL);
      assert.equal(applied[0].origin, "pull");
      assert.equal(applied[0].newFromThem, 0);
      assert.equal(applied[0].statusChangedOnMine, 0);

      await tabsDb.upsertTabFromWire(tl, waitingResponse);
      assert.equal(
        personSharedAccountStatus((await db.getPerson(CONTACT))!),
        "joined",
        "an older full response cannot turn a joined party back into waiting",
      );
      assert.equal(storedLink().other_joined_at, 7_000);
      assert.equal(ledgerEmits.length, refreshesBefore + 1);
      assert.equal(applied.length, 1);

      server.closedAt = 8_000;
      server.rev++;
      await tabsDb.upsertTabFromWire(tl, {
        tab: server.view("a"),
        entries: [],
        full: false,
      });
      const closed = await db.getPerson(CONTACT);
      assert.ok(closed);
      assert.equal(closed.tab_id, TAB, "closing retains the shared period");
      assert.equal(closed.tab_other_joined, 1, "historical joining evidence is retained");
      assert.equal(personSharedAccountStatus(closed), "none");
      assert.equal(personSharedAccountStatus((await db.listAllPeople())[0]), "none");
      assert.equal(sharedAccountLinkStatus(storedLink()), "none");
      assert.equal(closed.balance, 70.25);
      assert.deepEqual(
        fixture.prepare("SELECT * FROM tab_entries ORDER BY id").all(),
        originalEntries,
      );
      assert.equal(ledgerEmits.length, refreshesBefore + 2, "closure refreshes the status too");
    } finally {
      stop();
    }
  });

  await test("a prior invite decline refreshes the sender at the same tally revision", async () => {
    const tl = link();
    session.jwt = "jwt-1";
    await tabsDb.upsertTabLink(tl);
    const opening = server.seed({
      id: "pending-opening",
      created_by: "a",
      direction: "a_to_b",
      amount: "70.25",
      kind: "opening",
    });
    const waiting = server.view("a");
    await tabsDb.upsertTabFromWire(tl, { tab: waiting, entries: [opening], full: true });
    const before = (await db.getPerson(CONTACT))!;
    const originalRows = fixture.prepare("SELECT * FROM tab_entries").all();
    const refreshes = ledgerEmits.length;
    assert.equal(personSharedAccountStatus(before), "waiting");

    server.invitationDeclinedAt = 8_000;
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    await sync.reconcileTabsFromServer();
    assert.ok(server.calls.includes(`GET /v1/tabs/${TAB}?after_rev=${waiting.rev}`));
    assert.equal(storedLink().rev, waiting.rev);
    assert.equal(storedLink().invitation_declined_at, 8_000);
    assert.equal(sharedAccountLinkStatus(storedLink()), "declined");
    const after = (await db.getPerson(CONTACT))!;
    assert.equal(personSharedAccountStatus(after), "declined");
    assert.equal(personSharedAccountStatus((await db.listAllPeople())[0]), "declined");
    assert.equal(after.balance, before.balance);
    assert.deepEqual(fixture.prepare("SELECT * FROM tab_entries").all(), originalRows);
    assert.equal(ledgerEmits.length, refreshes + 1, "visible contacts refresh on the new status");

    await tabsDb.upsertTabFromWire(tl, { tab: waiting, entries: [], full: false });
    assert.equal(sharedAccountLinkStatus(storedLink()), "declined", "a stale pull cannot undo it");
    assert.equal(ledgerEmits.length, refreshes + 1);
  });

  await test("read sites in the real lib/db.ts: linked contact reads the tab, unlinked stays byte-identical", async () => {
    const insertEntry = fixture.prepare(
      `INSERT INTO entries (id, vault_id, relationship_id, type, amount_afn, note, created_at, updated_at, is_deleted, is_settled)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, 0)`,
    );
    insertEntry.run("l1", VAULT, REL, "debt", 100, 1_000, 1_000);
    insertEntry.run("l2", VAULT, REL, "payment", 30, 2_000, 2_000);
    const before = await db.getPerson(CONTACT);
    assert.ok(before);
    assert.deepEqual(
      {
        balance: before.balance,
        last: before.last_entry_at,
        tab_id: before.tab_id,
        pending: before.tab_pending,
        joined: before.tab_other_joined,
      },
      { balance: 70, last: 2_000, tab_id: null, pending: 0, joined: 0 },
    );
    const homeBefore = await db.listAllPeople();
    assert.equal(homeBefore.length, 1);
    assert.equal(homeBefore[0].last_entry_type, "payment");
    assert.equal(homeBefore[0].is_settled, 0);
    assert.equal((await db.listEntries(CONTACT)).map((e) => e.id).join(","), "l2,l1");
    assert.equal(await tabsDb.vaultHasOpenTab(VAULT), false);

    // Link: opening carries the 70; they record 20 received; I add 5 (pending ack).
    await tabsDb.upsertTabLink(link());
    // Discovered but never pulled: the balance is unknown, not 0 (audit #8).
    assert.equal((await db.getPerson(CONTACT))?.tab_unsynced, 1);
    assert.equal((await db.listAllPeople())[0].tab_unsynced, 1);
    server.parties.b = { label: "Synthetic Customer", joined_at_ms: 6_000, bound: true };
    server.seed({
      id: "op",
      status: "accepted",
      created_by: "a",
      direction: "a_to_b",
      amount: "70",
      kind: "opening",
      occurred_at_ms: 5_000,
      created_at_ms: 5_000,
    });
    server.seed({
      id: "b1",
      created_by: "b",
      direction: "b_to_a",
      amount: "20",
      occurred_at_ms: 7_000,
      created_at_ms: 7_000,
    });
    await sync.syncTab(TAB);
    await tabsDb.insertOptimisticEntry(storedLink(), {
      id: "my-opt",
      type: "debt",
      amount: 5,
      note: null,
      occurred_at: 8_000,
    });

    const after = await db.getPerson(CONTACT);
    assert.ok(after);
    assert.deepEqual(
      {
        balance: after.balance,
        last: after.last_entry_at,
        tab_id: after.tab_id,
        pending: after.tab_pending,
        joined: after.tab_other_joined,
      },
      { balance: 70, last: 8_000, tab_id: TAB, pending: 1, joined: 1 },
      "only the acknowledged opening counts; pending repayment and local append stay separate",
    );
    assert.equal(after.tab_recorded_balance, 55);
    assert.equal(after.tab_pending_balance, -15);
    assert.equal(after.tab_pending_count, 2);
    assert.equal(after.tab_unsynced, 0, "the first pull makes the balance known");
    const home = await db.listAllPeople();
    assert.equal(home[0].balance, 70);
    assert.equal(home[0].last_entry_at, 8_000);
    assert.equal(home[0].last_entry_type, "debt", "newest is my a_to_b tally");
    assert.equal(home[0].is_settled, 0);
    const listed = await db.listEntries(CONTACT);
    assert.deepEqual(
      listed.map((e) => e.id),
      ["my-opt", "b1", "op"],
      "tab rows only, newest first",
    );
    assert.equal(listed[0].tab?.local_pending, true);
    assert.equal(listed[1].type, "payment");
    assert.equal(listed[1].amount_afn, 20);
    assert.deepEqual(
      (await tabsDb.listPreLinkEntries(storedLink())).map((e: Entry) => e.id),
      ["l2", "l1"],
    );
    assert.equal(await tabsDb.vaultHasOpenTab(VAULT), true);
    assert.equal(
      (await tabsDb.listVaultContactsForJoin(VAULT)).find((candidate) => candidate.id === CONTACT)
        ?.linked,
      1,
      "an open shared contact cannot take a second binding",
    );

    // Immutability guards, for a tab row AND a frozen pre-link local row.
    await assert.rejects(db.updateEntry("b1", 21, null), errors.TabLinkedEntryError);
    await assert.rejects(db.updateEntry("l1", 101, null), errors.TabLinkedEntryError);
    await assert.rejects(db.softDeleteEntry("my-opt"), errors.TabLinkedEntryError);
    await assert.rejects(db.softDeleteEntry("l2"), errors.TabLinkedEntryError);
    await assert.rejects(
      eventLog.appendEntrySettled({ relationshipId: REL }),
      errors.TabLinkedEntryError,
    );
    assert.equal(count("event_log"), 0);

    // Whole-kaata export: tab rows in, pre-link local rows out, types from my seat.
    const journal = await db.listEntriesForExport(VAULT);
    assert.deepEqual(
      journal.map((r) => [r.id, r.type, r.amount_afn, r.created_at]),
      [
        ["op", "debt", 70, 5_000],
        ["b1", "payment", 20, 7_000],
        ["my-opt", "debt", 5, 8_000],
      ],
    );

    // Unlink FREEZES the shared period, it does not undo it (D8). Reverting
    // to the bare local book here would lose every tally of the shared months
    // AND put the stale pre-link 70 back on the home screen as if it were
    // today's number — the balance stays 55, the rows stay, the pre-link rows
    // stay excluded (the opening entry still carries them).
    await tabsDb.markTabClosedLocally(TAB, 9_000);
    const closed = await db.getPerson(CONTACT);
    assert.deepEqual(
      {
        balance: closed?.balance,
        tab_id: closed?.tab_id,
        closed_at: closed?.tab_closed_at,
        pending: closed?.tab_pending,
        last: closed?.last_entry_at,
      },
      { balance: 70, tab_id: TAB, closed_at: 9_000, pending: 1, last: 8_000 },
      "unlink preserves both the acknowledged balance and unresolved review count",
    );
    assert.equal(closed?.tab_pending_count, 2);
    assert.equal(closed?.tab_pending_balance, -15);
    assert.deepEqual(
      (await db.listEntries(CONTACT)).map((e) => e.id),
      ["my-opt", "b1", "op"],
    );
    assert.deepEqual(
      (await tabsDb.listPreLinkEntries(storedLink())).map((e: Entry) => e.id),
      ["l2", "l1"],
      "the pre-link fold survives the close",
    );
    assert.equal(await tabsDb.vaultHasOpenTab(VAULT), false, "the currency lock lifts");
    assert.equal(
      (await tabsDb.listVaultContactsForJoin(VAULT)).find((candidate) => candidate.id === CONTACT)
        ?.linked,
      0,
      "a closed shared contact is selectable; history preflight still decides whether binding is safe",
    );
    assert.equal(
      (await db.listEntriesForExport(VAULT)).map((r) => r.id).join(","),
      "op,b1,my-opt",
      "the journal still explains the balance it prints",
    );
    // A frozen pre-link row stays immutable forever — its sum lives inside the
    // opening entry, so an edit here would silently move a number nobody sees.
    await assert.rejects(db.updateEntry("l1", 101, null), errors.TabLinkedEntryError);
    // …but the contact is an ordinary local book again for NEW tallies, and
    // they add on top of the frozen balance rather than replacing it.
    await db.createEntry(CONTACT, "debt", 45, "after unlink");
    const afterUnlink = await db.getPerson(CONTACT);
    assert.equal(afterUnlink?.balance, 115, "70 confirmed + 45 private");
    const merged = await db.listEntries(CONTACT);
    assert.equal(merged.length, 4);
    assert.equal(merged[0].note, "after unlink", "newest first across both sources");
    assert.equal(merged[0].tab, undefined, "a post-unlink tally is a plain local row");
    // And that new row edits and deletes like any other local entry.
    await db.updateEntry(merged[0].id, 46, "fixed");
    assert.equal((await db.getPerson(CONTACT))?.balance, 116);
    await db.softDeleteEntry(merged[0].id);
    assert.equal((await db.getPerson(CONTACT))?.balance, 70);
  });

  await test("an account posting from a hawala affects the balance but cannot be changed independently", async () => {
    const { entry_id: id } = await db.createEntryDetailed(CONTACT, "payment", 75, null);
    const create = fixture.prepare("SELECT * FROM event_log WHERE target_id=?").get(id) as any;
    const appliers = require("../projection/entries") as typeof import("../projection/entries");
    const event = {
      ...create,
      origin: "remote",
      payload: { ...JSON.parse(create.payload_json), hawala_id: "hawala" },
      hlc: { pms: create.hlc_physical_ms, l: create.hlc_logical, did: create.hlc_device_id },
    };
    await appliers.applyEntryCreated(sqlite, event);
    const entry = (await db.getEntry(id))!;
    assert.equal(entry.hawala_id, "hawala");
    assert.equal((await db.listEntries(CONTACT))[0].hawala_id, "hawala");
    assert.equal((await db.getPerson(CONTACT))?.balance, -75);
    await assert.rejects(db.updateEntry(id, 100, "changed"), db.EntryEditChangedError);
    await assert.rejects(db.softDeleteEntry(id), db.EntryEditChangedError);
    await assert.rejects(db.updateEntry(id, 75, null, undefined, "AFN", {
      session: { jwt: session.jwt, bindingVersion: 0, accountId: null },
      vaultId: VAULT,
      original: entry,
      receiptMethod: "cash",
      shouldContinue: () => true,
    }), db.EntryEditChangedError);
    await assert.rejects(appliers.applyEntryCreated(sqlite, {
      ...event, payload: { ...event.payload, receipt_method: "bank" },
    }), /Invalid receipt method/);
    assert.equal((await db.getEntry(id))?.receipt_method, null);
    assert.equal((await db.getPerson(CONTACT))?.balance, -75);
  });

  await test("private receipt methods survive edits, explicit clears, and out-of-order delivery", async () => {
    const { entry_id: id } = await db.createEntryDetailed(CONTACT, "payment", 75, null, {
      receiptMethod: "cash",
    });
    const entry = (await db.getEntry(id))!;
    assert.equal(entry.receipt_method, "cash");
    const edit = (original: Entry, receiptMethod: "bank" | null) =>
      db.updateEntry(id, 75, null, undefined, "AFN", {
        session: { jwt: session.jwt, bindingVersion: 0, accountId: null },
        vaultId: VAULT,
        original,
        receiptMethod,
        shouldContinue: () => true,
      });
    await edit(entry, "bank");
    assert.equal((await db.getEntry(id))?.receipt_method, "bank");
    await assert.rejects(edit(entry, null), db.EntryEditChangedError);
    await db.updateEntry(id, 75, "legacy note");
    assert.equal((await db.getEntry(id))?.receipt_method, "bank");
    const current = (await db.getEntry(id))!;
    await db.updateEntry(id, 75, "legacy note", undefined, "AFN", {
      session: { jwt: session.jwt, bindingVersion: 0, accountId: null },
      vaultId: VAULT,
      original: current,
      receiptMethod: null,
      shouldContinue: () => true,
    });
    assert.equal((await db.getEntry(id))?.receipt_method, null);
    const appliers = require("../projection/entries") as typeof import("../projection/entries");
    const stale = fixture
      .prepare(
        `SELECT * FROM event_log WHERE target_id=?
      AND json_extract(payload_json,'$.changes.receipt_method')='bank'`,
      )
      .get(id) as any;
    assert.ok(stale);
    await appliers.applyEntryAmended(sqlite, {
      ...stale,
      payload: JSON.parse(stale.payload_json),
      hlc: { pms: stale.hlc_physical_ms, l: stale.hlc_logical, did: stale.hlc_device_id },
    });
    assert.equal((await db.getEntry(id))?.receipt_method, null);
    assert.equal((await db.getPerson(CONTACT))?.balance, -75);
    const legacy = await db.createEntryDetailed(CONTACT, "payment", 3, null);
    assert.equal((await db.getEntry(legacy.entry_id))?.receipt_method, null);
    const debt = await db.createEntryDetailed(CONTACT, "debt", 1, null, { receiptMethod: "cash" });
    assert.equal((await db.getEntry(debt.entry_id))?.receipt_method, null);
  });

  await test("the cash switch belongs to the same save as a private or shared tally", async () => {
    const marks: unknown[][] = [];
    stub("../cash-book-store", {
      saveOutgoingCash: async (tx: SQLiteTx, vault: string, _session: unknown, ...details: unknown[]) => {
        assert.equal(tx, sqlite);
        assert.equal(fixture.inTransaction, true);
        assert.equal(vault, VAULT);
        marks.push(details);
      },
    });
    for (const cash of [true, false]) {
      const received = await db.createEntryDetailed(CONTACT, "payment", 15, null, { cash });
      assert.equal((await db.getEntry(received.entry_id))?.receipt_method, cash ? "cash" : "other");
    }
    const options = { occurredAtMs: 2_500, cash: true, currency: "AFN" };
    const loan = await db.createEntryDetailed(CONTACT, "debt", 3.29, null, options);
    assert.equal((await db.getEntry(loan.entry_id))?.receipt_method, null);
    await tabsDb.upsertTabLink(link());
    server.parties.b.joined_at_ms = 2_000;
    net.connected = false;
    const credit = await db.createEntryDetailed(CONTACT, "debt", 2, null, { ...options, cash: false });
    const payload = JSON.parse((await tabsDb.listDueTabOps(TAB))[0].payload);
    assert.equal(payload.receipt_method, undefined, "the sender cannot classify a peer's receipt");
    assert.deepEqual(marks, [
      ["private", loan.entry_id, 2_500, "AFN", 3.29, true],
      ["shared", credit.entry_id, 2_500, "AFN", 2, false],
    ]);
  });

  await test("shared receipts keep their method from optimistic save through acknowledgement and full refresh", async () => {
    await tabsDb.upsertTabLink(link());
    server.parties.b.joined_at_ms = 2_000;
    net.connected = false;
    const { entry_id: id } = await db.createEntryDetailed(CONTACT, "payment", 30, "test", {
      receiptMethod: "bank",
    });
    const read = async () =>
      (await tabsDb.listTabEntriesAsEntries(storedLink())).find((e) => e.id === id);
    assert.equal((await read())?.receipt_method, "bank");
    net.connected = true;
    await sync.syncTab(TAB);
    assert.equal(server.entries[0].receipt_method, "bank");
    assert.equal((await read())?.receipt_method, "bank");
    fixture.exec("DELETE FROM tab_entries; UPDATE tab_links SET rev=0;");
    await sync.syncTab(TAB);
    assert.equal((await read())?.receipt_method, "bank");
  });

  await test("private tally dates create/edit without changing shared-link ownership or balances", async () => {
    // This fixture represents a fully read, empty shared period before close.
    await tabsDb.upsertTabLink(link({ last_synced_at: 9_000 }));
    await tabsDb.markTabClosedLocally(TAB, 9_000);
    const result = await db.createEntryDetailed(CONTACT, "debt", 45, "dated", {
      occurredAtMs: 1_000,
    });
    let entry = await db.getEntry(result.entry_id);
    assert.equal(entry?.created_at, 1_000);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      45,
      "a new private tally predating the shared opening still counts",
    );
    assert.ok((await db.listEntries(CONTACT)).some((e) => e.id === result.entry_id));
    assert.equal((await tabsDb.listPreLinkEntries(storedLink())).length, 0);
    assert.ok((await db.listEntriesForExport(VAULT)).some((e) => e.id === result.entry_id));
    const created = fixture
      .prepare("SELECT * FROM event_log WHERE target_id=? AND event_type='entry_created'")
      .get(result.entry_id) as any;
    assert.equal(JSON.parse(created.payload_json).occurred_at_ms, 1_000);
    assert.ok(created.hlc_physical_ms > 9_000, "business date never backdates the causal clock");
    await db.updateEntry(result.entry_id, 46, "fixed date", 2_000);
    entry = await db.getEntry(result.entry_id);
    assert.equal(entry?.created_at, 2_000);
    assert.equal((await db.getPerson(CONTACT))?.balance, 46);
    assert.equal((await tabsDb.listPreLinkEntries(storedLink())).length, 0);
    const countBefore = count("event_log");
    await db.updateEntry(result.entry_id, 46, "fixed date", 2_000);
    assert.equal(count("event_log"), countBefore, "unchanged date saves do not append events");
    await assert.rejects(db.updateEntry(result.entry_id, 46, null, NaN), /Invalid entry date/);
    await assert.rejects(db.createEntry(CONTACT, "debt", 1, null, Infinity), /Invalid entry date/);
    await db.softDeleteEntry(result.entry_id);
    assert.equal((await db.getPerson(CONTACT))?.balance, 0);
  });

  await test("re-link: only the LATEST tab counts, and the journal agrees with the balance", async () => {
    // A contact can hold several tabs over time — idx_tab_links_open_rel only
    // forbids two OPEN ones, and the person screen re-offers linking once a
    // tab is closed. Each new tab's opening entry carries the balance AS
    // DISPLAYED (lib/tabs/link.ts), which already contains the previous tab,
    // so counting an earlier tab again double-counts the whole account. Every
    // read site must therefore resolve exactly ONE link — the open one, else
    // the newest closed one — and the export journal has to end where the
    // person's balance is, or a shopkeeper's PDF contradicts their screen.
    const localEntry = fixture.prepare(
      `INSERT INTO entries (id, vault_id, relationship_id, type, amount_afn, note, created_at, updated_at, is_deleted, is_settled)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, 0)`,
    );
    const tabRow = fixture.prepare(
      `INSERT INTO tab_entries (id, tab_id, seq, rev, created_by, direction, amount_minor, kind,
                                note, occurred_at, created_at, status, status_at, dispute_reason,
                                voids_entry_id, voided_by_entry_id, local_pending)
       VALUES (?, ?, ?, ?, 'a', ?, ?, ?, NULL, ?, ?, 'accepted', NULL, NULL, NULL, NULL, 0)`,
    );

    // Before any link: one local tally of 500.
    localEntry.run("e1", VAULT, REL, "debt", 500, 1_000, 1_000);
    // Tab one: opening 500 (carried), they pay 200 -> 300. Closed at 3000.
    await tabsDb.upsertTabLink(
      link({
        tab_id: "tab-1",
        history_order: "1",
        linked_at: 2_000,
        closed_at: 3_000,
        rev: 9,
        last_synced_at: 3_000,
      }),
    );
    tabRow.run("t1", "tab-1", 1, 1, "a_to_b", 50_000, "opening", 2_000, 2_000);
    tabRow.run("t2", "tab-1", 2, 2, "b_to_a", 20_000, "entry", 2_500, 2_500);
    // Frozen: the contact still reads 300, not the stale local 500.
    assert.equal((await db.getPerson(CONTACT))?.balance, 300, "tab 1 frozen, still counted");
    // A local tally after the close adds on top.
    localEntry.run("e2", VAULT, REL, "debt", 70, 4_000, 4_000);
    assert.equal((await db.getPerson(CONTACT))?.balance, 370);
    // Re-link: tab two opens carrying 370, then a tally of 100.
    await tabsDb.upsertTabLink(
      link({
        tab_id: "tab-2",
        history_order: "2",
        linked_at: 5_000,
        rev: 7,
        last_synced_at: 6_000,
      }),
    );
    tabRow.run("t3", "tab-2", 1, 1, "a_to_b", 37_000, "opening", 5_000, 5_000);
    tabRow.run("t4", "tab-2", 2, 2, "a_to_b", 10_000, "entry", 5_500, 5_500);
    assert.deepEqual(
      await tabsDb.getSharedHistoryReceiptForRelationship(REL, VAULT),
      {
        tab_id: "tab-2",
        rev: 7,
        history_order: "2",
        revisions: { "tab-1": 9, "tab-2": 7 },
      },
      "the binding receipt covers every scoped period, not only the latest revision",
    );
    fixture.prepare("UPDATE tab_links SET rev=10 WHERE tab_id='tab-1'").run();
    const updatedHistoryReceipt = await tabsDb.getSharedHistoryReceiptForRelationship(REL, VAULT);
    assert.equal(
      updatedHistoryReceipt?.rev,
      7,
      "the latest period's revision can remain unchanged",
    );
    assert.equal(
      updatedHistoryReceipt?.revisions["tab-1"],
      10,
      "an older period's final review changes the full history receipt",
    );
    assert.equal(
      await tabsDb.getSharedHistoryReceiptForRelationship(REL, "other-vault"),
      null,
      "history snapshots never cross the vault scope",
    );

    fixture.prepare("UPDATE tab_entries SET status='pending' WHERE id='t3'").run();
    fixture.prepare("UPDATE tab_links SET linked_at=250 WHERE tab_id='tab-1'").run();
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      400,
      "a pending opening cannot erase the older accepted 300; new accepted 100 adds",
    );
    assert.equal(
      (await db.getPerson(CONTACT))?.tab_pending_balance,
      70,
      "only the opening's additional unacknowledged carry stays pending",
    );
    const currentEvidence = await db.listEntries(CONTACT);
    const recordTotals = require("../export/shared-record")
      .recordTotals as typeof import("../export/shared-record").recordTotals;
    assert.equal(recordTotals(currentEvidence).acknowledged, 400);
    assert.equal(
      recordTotals(currentEvidence).pending,
      70,
      "CSV/PDF pending delta agrees with the current balance summary",
    );
    assert.deepEqual((await db.listEntries(CONTACT)).map((entry) => entry.id).sort(), [
      "t1",
      "t2",
      "t3",
      "t4",
    ]);
    assert.deepEqual(
      (await db.listEntriesForExport(VAULT)).map((entry) => entry.id).sort(),
      ["t1", "t2", "t3", "t4"],
      "home and export keep the same acknowledged carry",
    );
    assert.equal(
      (await db.listArchivedSharedPeriodsForExport(CONTACT)).length,
      0,
      "retained balance-bearing evidence is not printed twice",
    );
    fixture.prepare("UPDATE tab_entries SET status='disputed' WHERE id='t3'").run();
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      400,
      "rejecting a replacement opening does not reject the older accepted loan",
    );
    fixture.prepare("UPDATE tab_links SET history_order=NULL WHERE tab_id='tab-1'").run();
    assert.equal(
      (await db.getPerson(CONTACT))?.tab_unsynced,
      1,
      "legacy multi-period cache must refresh server ordering before displaying an amount",
    );
    await assert.rejects(db.listEntries(CONTACT), /shared_history_refresh_required/);
    fixture.prepare("UPDATE tab_links SET history_order='1' WHERE tab_id='tab-1'").run();
    fixture.prepare("UPDATE tab_links SET role='b' WHERE tab_id='tab-2'").run();
    fixture.prepare("UPDATE tab_entries SET direction='b_to_a' WHERE id IN ('t3','t4')").run();
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      400,
      "periods keep their own viewer role when a later invitation reverses parties",
    );
    fixture.prepare("UPDATE tab_links SET role='a' WHERE tab_id='tab-2'").run();
    fixture.prepare("UPDATE tab_entries SET direction='a_to_b' WHERE id IN ('t3','t4')").run();
    fixture.prepare("UPDATE tab_entries SET status='accepted' WHERE id='t3'").run();

    const person = await db.getPerson(CONTACT);
    assert.equal(person?.balance, 470, "tab 2 only: 370 carried + 100");
    assert.equal(person?.tab_id, "tab-2", "the newest link wins");
    assert.equal((await db.listAllPeople())[0].balance, 470, "home agrees with the person screen");
    assert.deepEqual(
      (await db.listEntries(CONTACT)).map((e) => e.id),
      ["t4", "t3"],
      "only the latest tab's rows; tab 1 lives inside t3",
    );

    // The journal: no row twice, and its sum is the balance it explains.
    const journal = await db.listEntriesForExport(VAULT);
    assert.deepEqual(
      journal.map((r) => r.id),
      ["t3", "t4"],
      "no rows from the superseded tab",
    );
    const sum = journal.reduce((n, r) => n + (r.type === "debt" ? r.amount_afn : -r.amount_afn), 0);
    assert.equal(sum, 470, "the journal ends where the balance is");
    const archived = await db.listArchivedSharedPeriodsForExport(CONTACT);
    assert.deepEqual(
      archived.map((p) => p.link.tab_id),
      ["tab-1"],
    );
    assert.deepEqual(
      archived[0].entries.map((e) => e.id).sort(),
      ["t1", "t2"],
      "earlier evidence remains exportable separately",
    );

    // A local tally written after BOTH links must appear exactly once — an
    // unscoped join would emit it once per link row.
    localEntry.run("e3", VAULT, REL, "debt", 5, 7_000, 7_000);
    const journal2 = await db.listEntriesForExport(VAULT);
    assert.deepEqual(
      journal2.map((r) => r.id),
      ["t3", "t4", "e3"],
    );
    assert.equal((await db.getPerson(CONTACT))?.balance, 475);

    // The opening entry stores no note; the exporters label it per document.
    assert.equal(journal2.find((r) => r.id === "t3")?.kind, "opening");
    assert.equal(journal2.find((r) => r.id === "e3")?.kind, "entry");

    // Party b may not join a contact that already holds a tab, open or frozen:
    // it mints no opening entry, so the balance would vanish without a word.
    assert.equal((await tabsDb.getAnyTabLinkForRelationship(REL))?.tab_id, "tab-2");
  });

  await test("atomic queue: a failed outbox insert rolls back the tally and concurrent saves serialize", async () => {
    const l = link();
    await tabsDb.upsertTabLink(l);
    const op = (id: string) => ({
      id,
      tab_id: TAB,
      op: "append" as const,
      payload: JSON.stringify({
        id,
        direction: "a_to_b",
        amount: "0.10",
        note: null,
        occurred_at_ms: 1001,
      }),
      created_at: 1001,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    fixture.exec(
      `CREATE TRIGGER fail_queue BEFORE INSERT ON tab_outbox BEGIN SELECT RAISE(ABORT, 'disk failure'); END`,
    );
    await assert.rejects(tabsDb.queueTabMutation(l, op("failed")), /disk failure/);
    assert.equal(count("tab_entries"), 0);
    assert.equal(count("tab_outbox"), 0);
    fixture.exec(`DROP TRIGGER fail_queue`);
    await Promise.all([
      tabsDb.queueTabMutation(l, op("one")),
      tabsDb.queueTabMutation(l, op("two")),
    ]);
    assert.equal(count("tab_entries"), 2);
    assert.equal(count("tab_outbox"), 2);
    await tabsDb.rejectTabOp(op("one"));
    assert.equal(count("tab_entries", "WHERE id='one'"), 0);
    assert.equal(storedLink().rev, 0, "full repair survives a process restart");
  });

  await test("late full response cannot erase a newer cached balance", async () => {
    const l = link();
    await tabsDb.upsertTabLink(l);
    const row = server.seed({ id: "newer", created_by: "b", direction: "b_to_a", amount: "25" });
    await tabsDb.upsertTabFromWire(l, { tab: server.view("a"), entries: [row], full: true });
    await tabsDb.upsertTabFromWire(l, {
      tab: { ...server.view("a"), rev: 0 },
      entries: [],
      full: true,
    });
    assert.equal(count("tab_entries", "WHERE id='newer'"), 1);
    assert.equal(storedLink().rev, 1);
  });

  await test("signed-in invitation sends BOTH proofs; anonymous invitation is refused", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch;
    const seen: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      seen.push({
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : {},
      });
      return reply(200, { tab: server.view("b"), entries: [], full: true });
    }) as typeof fetch;
    try {
      session.jwt = "jwt-1";
      await api.joinTab({ token: "invitation" }, TAB, {
        label: "B",
        vault_id: VAULT,
        relationship_id: REL,
      });
      assert.equal(seen[0].headers.Authorization, "Bearer jwt-1");
      assert.equal(seen[0].body.token, "invitation");
      session.jwt = null;
      await assert.rejects(() =>
        api.joinTab({ token: "invitation" }, TAB, {
          label: "B",
          vault_id: null,
          relationship_id: null,
        }),
      );
      assert.equal(seen.length, 1, "no anonymous request");
      session.jwt = "jwt-1";
      const auth = await api.resolveTabAuth(link({ role: "b" }));
      await api.fetchTab(auth, TAB, 0);
      assert.equal(
        seen[1].headers["X-Kaata-Party"],
        "b",
        "shared-vault membership cannot switch the authoring side",
      );
    } finally {
      globalThis.fetch = previous;
    }
  });

  await test("pulls expose peer cancellations once without restore or acknowledgement replay", async () => {
    const cacheLink = link({ recording_mode: "notify", last_synced_at: 1000 });
    await tabsDb.upsertTabLink(cacheLink);
    const row = server.seed({
      id: "peer-recorded",
      created_by: "b",
      direction: "b_to_a",
      amount: "12",
      status: "recorded",
    });
    const wire = () => ({ ...server.view("a"), recording_mode: "notify" as const });
    await tabsDb.upsertTabFromWire(cacheLink, { tab: wire(), entries: [row], full: true });
    assert.equal(storedLink().recording_mode, "notify");
    assert.equal(
      (await tabsDb.listTabEntriesAsEntries(cacheLink))[0].tab?.recording_mode,
      "notify",
    );
    const seen: import("../tabs/types").TabAppliedEvent[] = [];
    const stop = events.onTabApplied((event) => seen.push(event));
    try {
      const cancelled = { ...row, rev: row.rev + 1, voided_by_entry_id: "peer-withdrawal" };
      await tabsDb.upsertTabFromWire(cacheLink, {
        tab: { ...wire(), rev: cancelled.rev },
        entries: [cancelled],
        full: false,
      });
      assert.deepEqual(seen.at(-1)?.changes, [
        { entryId: row.id, rev: cancelled.rev, kind: "entry_voided" },
      ]);
      const cancellationCount = () =>
        seen
          .flatMap((event) => event.changes ?? [])
          .filter((change) => change.kind === "entry_voided").length;
      const delivered = cancellationCount();
      await tabsDb.upsertTabFromWire(cacheLink, {
        tab: { ...wire(), rev: cancelled.rev },
        entries: [cancelled],
        full: false,
      });
      assert.equal(
        cancellationCount(),
        delivered,
        "the same server receipt is not a second cancellation",
      );
      fixture.prepare("UPDATE tab_links SET last_synced_at=NULL").run();
      fixture.prepare("DELETE FROM tab_entries").run();
      await tabsDb.upsertTabFromWire(cacheLink, {
        tab: { ...wire(), rev: cancelled.rev },
        entries: [cancelled],
        full: true,
      });
      assert.ok(
        !seen.at(-1)?.changes?.some((change) => change.kind === "entry_voided"),
        "restore cannot announce old cancellations as new",
      );
    } finally {
      stop();
    }
  });
  await test("notification-only requests require explicit capability and advertise their distinct recording semantics", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const priorFetch = globalThis.fetch;
    let supported = false,
      creates = 0,
      writes = 0;
    const seenHeaders: HeadersInit[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      seenHeaders.push(init.headers ?? {});
      if (String(url).endsWith("/v1/sync/capabilities"))
        return reply(200, { multi_currency: true, notification_only_tallies: supported });
      if (String(url).endsWith("/v1/tabs")) creates++;
      else writes++;
      return reply(200, {
        tab: { ...server.view("a"), recording_mode: "notify" },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    const req = {
      currency: "AFN",
      label: "Shop",
      vault_id: VAULT,
      relationship_id: REL,
      opening: null,
      recording_mode: "notify" as const,
    };
    const unsupported = (error: unknown) =>
      error instanceof errors.TabApiError &&
      error.code === "notification_only_unsupported" &&
      errors.isRetryableTabError(error);
    try {
      await assert.rejects(api.createTab(req, { jwt: "jwt-1" }), unsupported);
      assert.equal(creates, 0, "an old server cannot silently create a review link");
      const auth = await api.resolveTabAuth(link({ recording_mode: "notify" }));
      await assert.rejects(
        api.fetchTab(auth, TAB, 0),
        unsupported,
        "an old GET cannot rewrite notify participation metadata",
      );
      await assert.rejects(
        api.appendTabEntry(auth, TAB, {
          id: "notify-entry",
          direction: "a_to_b",
          amount: "5",
          note: null,
          occurred_at_ms: 1,
        }),
        unsupported,
      );
      await assert.rejects(
        api.joinTab({ token: "invite", jwt: "jwt-1", recordingMode: "notify" }, TAB, {
          label: "B",
          vault_id: VAULT,
          relationship_id: REL,
        }),
        unsupported,
      );
      await assert.rejects(
        api.joinTab({ token: "invite", jwt: "jwt-1", requireRecordingSupport: true }, TAB, {
          label: "B",
          vault_id: VAULT,
          relationship_id: REL,
        }),
        unsupported,
        "a mode-omitted preview cannot silently join a rolled-back server",
      );
      assert.equal(writes, 0, "rollback cannot write notify tallies with old review semantics");
      supported = true;
      const response = await api.createTab(req, { jwt: "jwt-1" });
      assert.equal(response.tab.recording_mode, "notify");
      assert.equal(creates, 1);
      assert.ok(
        seenHeaders.every((headers) => new Headers(headers).get("X-Kaata-Tab-Recording") === "1"),
      );
      supported = false;
      await api.createTab({ ...req, recording_mode: "review" }, { jwt: "jwt-1" });
      assert.equal(creates, 2, "legacy review creation stays compatible without the new feature");
    } finally {
      globalThis.fetch = priorFetch;
    }
  });
  await test("one-way recorded cache retains both sides' balances and refuses mode downgrade or unknown metadata", async () => {
    const cacheLink = link({ role: "b", recording_mode: "notify_one_way", last_synced_at: 1000 });
    await tabsDb.upsertTabLink(cacheLink);
    const row = server.seed({
      id: "one-way-record",
      created_by: "a",
      direction: "a_to_b",
      amount: "12.34",
      status: "recorded",
    });
    const current = { ...server.view("b"), recording_mode: "notify_one_way" as const };
    await tabsDb.upsertTabFromWire(cacheLink, { tab: current, entries: [row], full: true });
    const person = (await db.getPerson(CONTACT))!;
    assert.equal(person.balance, -12.34);
    assert.equal(person.tab_recorded_balance, -12.34);
    assert.equal(
      person.tab_confirmed_balance,
      0,
      "a recorded claim is never fabricated peer approval",
    );
    assert.equal(person.tab_pending_count, 0);
    const rendered = (await tabsDb.listTabEntriesAsEntries(storedLink()))[0];
    assert.equal(rendered.tab?.recording_mode, "notify_one_way");
    assert.equal(rendered.tab?.status, "recorded");
    await tabsDb.upsertTabFromWire(cacheLink, { tab: current, entries: [row], full: true });
    assert.equal(count("tab_entries"), 1, "repeated receipts do not duplicate recorded money");
    const frozen = tabCacheSnapshot();
    for (const mode of [undefined, "review", "notify", "future_mode"])
      await assert.rejects(
        tabsDb.upsertTabFromWire(cacheLink, {
          tab: {
            ...current,
            recording_mode: mode as WireTab["recording_mode"],
            rev: current.rev + 1,
          },
          entries: [],
          full: true,
        }),
      );
    assert.deepEqual(
      tabCacheSnapshot(),
      frozen,
      "an incompatible response cannot erase one-way history",
    );
    await assert.rejects(tabsDb.upsertTabLink({ ...storedLink(), recording_mode: "notify" }));
    await assert.rejects(
      tabsDb.upsertTabLink({
        ...storedLink(),
        recording_mode: "future_mode" as TabLink["recording_mode"],
      }),
    );
    assert.deepEqual(
      tabCacheSnapshot(),
      frozen,
      "neither discovery nor a cache writer can switch an existing link's mode",
    );
  });
  await test("one-way requests require both capabilities, advertise additive compatibility, and never fall back to review", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch;
    let notificationSupport = false,
      oneWaySupport = false,
      mutations = 0;
    const seen: Headers[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      seen.push(new Headers(init.headers));
      if (String(url).endsWith("/capabilities"))
        return reply(200, {
          notification_only_tallies: notificationSupport,
          one_way_tallies: oneWaySupport,
        });
      if (init.method === "POST") mutations++;
      return reply(200, {
        tab: { ...server.view("a"), recording_mode: "notify_one_way" },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    const req = {
      currency: "AFN",
      label: "Creator",
      vault_id: VAULT,
      relationship_id: REL,
      opening: null,
      recording_mode: "notify_one_way" as const,
    };
    const auth = {
      jwt: "one-way-capability-fixture",
      role: "a" as const,
      recordingMode: "notify_one_way" as const,
    };
    const unsupported = (error: unknown) =>
      error instanceof errors.TabApiError &&
      error.code === "one_way_tallies_unsupported" &&
      errors.isRetryableTabError(error);
    try {
      for (const supports of [
        [false, false],
        [true, false],
        [false, true],
      ]) {
        [notificationSupport, oneWaySupport] = supports;
        await assert.rejects(api.createTab(req, auth), unsupported);
        await assert.rejects(api.fetchTab(auth, TAB, 0), unsupported);
        await assert.rejects(
          api.appendTabEntry(auth, TAB, {
            id: "new",
            direction: "a_to_b",
            amount: "1",
            note: null,
            occurred_at_ms: 1,
          }),
          unsupported,
        );
        await assert.rejects(
          api.joinTab({ token: "invite", ...auth }, TAB, {
            label: "B",
            vault_id: VAULT,
            relationship_id: REL,
          }),
          unsupported,
        );
      }
      assert.equal(
        mutations,
        0,
        "missing support cannot create, join or append under old semantics",
      );
      notificationSupport = oneWaySupport = true;
      assert.equal((await api.createTab(req, auth)).tab.recording_mode, "notify_one_way");
      await api.fetchMine();
      assert.equal(mutations, 1);
      assert.ok(
        seen.every(
          (headers) =>
            headers.get("X-Kaata-Tab-Recording") === "1" &&
            headers.get("X-Kaata-Tab-One-Way") === "1",
        ),
        "discovery and mutation retain old notify compatibility while advertising the new mode",
      );
    } finally {
      globalThis.fetch = previous;
    }
  });
  await test("one-way read capabilities have an isolated coalesced sixty-second receipt and writes recheck", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch,
      realNow = Date.now;
    let now = realNow(),
      oneWaySupport = false,
      probes = 0,
      mutations = 0;
    Date.now = () => now;
    const notifyAuth = { jwt: "mode-cache-isolation", recordingMode: "notify" as const };
    const oneWayAuth = { ...notifyAuth, recordingMode: "notify_one_way" as const };
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      if (String(url).endsWith("/capabilities")) {
        probes++;
        await drainFixtureWork();
        return reply(200, { notification_only_tallies: true, one_way_tallies: oneWaySupport });
      }
      if (init.method === "POST") mutations++;
      return reply(200, {
        tab: {
          ...server.view("a"),
          recording_mode: String(url).includes("one-way") ? "notify_one_way" : "notify",
        },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    try {
      await api.fetchTab(notifyAuth, TAB, 0);
      await assert.rejects(
        api.fetchTab(oneWayAuth, "one-way", 0),
        (error: any) => error.code === "one_way_tallies_unsupported",
      );
      assert.equal(probes, 2, "notify's weaker receipt never authorizes one-way mode");
      oneWaySupport = true;
      await Promise.all([
        api.fetchTab(oneWayAuth, "one-way", 0),
        api.fetchTab(oneWayAuth, "one-way-other", 0),
      ]);
      assert.equal(probes, 3, "concurrent one-way contacts share only the matching stronger probe");
      await api.fetchTab(notifyAuth, TAB, 0);
      await api.fetchTab(oneWayAuth, "one-way", 0);
      assert.equal(probes, 3);
      now += 60_001;
      await api.fetchTab(oneWayAuth, "one-way", 0);
      assert.equal(probes, 4, "read support expires after sixty seconds");
      oneWaySupport = false;
      await assert.rejects(
        api.setTabLabel(oneWayAuth, "one-way", "A"),
        (error: any) => error.code === "one_way_tallies_unsupported",
      );
      assert.equal(mutations, 0, "a fresh write check detects rollback before any mutation");
      await assert.rejects(
        api.fetchTab(oneWayAuth, "one-way", 0),
        (error: any) => error.code === "one_way_tallies_unsupported",
      );
      assert.equal(probes, 6, "failed write support also invalidates the positive read receipt");
    } finally {
      globalThis.fetch = previous;
      Date.now = realNow;
    }
  });
  await test("notification-only acknowledgements cannot omit or change the requested recording contract", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch;
    let returnedMode: WireTab["recording_mode"];
    const frozen = tabCacheSnapshot();
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).endsWith("/capabilities"))
        return reply(200, { notification_only_tallies: true, one_way_tallies: true });
      return reply(200, {
        tab: { ...server.view("a"), recording_mode: returnedMode },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    try {
      for (const requestedMode of ["notify", "notify_one_way"] as const) {
        const auth = { jwt: `ack-contract-${requestedMode}`, recordingMode: requestedMode };
        const req = {
          currency: "AFN",
          label: "A",
          vault_id: VAULT,
          relationship_id: REL,
          opening: null,
          recording_mode: requestedMode,
        };
        const unsupported = (error: unknown) =>
          error instanceof errors.TabApiError &&
          error.status === 503 &&
          error.code ===
            (requestedMode === "notify_one_way"
              ? "one_way_tallies_unsupported"
              : "notification_only_unsupported");
        for (const mode of [
          undefined,
          "review",
          requestedMode === "notify" ? "notify_one_way" : "notify",
        ] as const) {
          returnedMode = mode;
          await assert.rejects(api.createTab(req, auth), unsupported);
          await assert.rejects(
            api.joinTab({ token: "invite", ...auth }, TAB, {
              label: "B",
              vault_id: VAULT,
              relationship_id: REL,
            }),
            unsupported,
          );
          await assert.rejects(api.fetchTab(auth, TAB, 0), unsupported);
        }
        returnedMode = requestedMode;
        assert.equal((await api.createTab(req, auth)).tab.recording_mode, requestedMode);
        assert.equal(
          (
            await api.joinTab({ token: "invite", ...auth }, TAB, {
              label: "B",
              vault_id: VAULT,
              relationship_id: REL,
            })
          ).tab.recording_mode,
          requestedMode,
        );
      }
      assert.deepEqual(
        tabCacheSnapshot(),
        frozen,
        "incompatible acknowledgements cannot install a writable fallback link",
      );
    } finally {
      globalThis.fetch = previous;
    }
  });
  await test("unknown server modes are rejected before direct pull, invitation or discovery can reach the cache", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch;
    const frozen = tabCacheSnapshot();
    globalThis.fetch = (async (url: string | URL | Request) => {
      const tab = { ...server.view("a"), recording_mode: "future_mode" };
      return reply(
        200,
        String(url).endsWith("/mine")
          ? { tabs: [{ tab, role: "a", vault_id: VAULT, relationship_id: REL }] }
          : { tab, entries: [], full: true },
      );
    }) as typeof fetch;
    const unknown = (error: unknown) =>
      error instanceof errors.TabApiError &&
      error.status === 426 &&
      error.code === "recording_upgrade_required";
    try {
      await assert.rejects(api.fetchTab({ jwt: "unknown-mode-fixture" }, TAB, 0), unknown);
      await assert.rejects(api.fetchTabByToken("invite"), unknown);
      await assert.rejects(api.fetchMine(), unknown);
      await sync.reconcileTabsFromServer();
      assert.deepEqual(
        tabCacheSnapshot(),
        frozen,
        "unknown discovery metadata never creates writable skeleton links",
      );
    } finally {
      globalThis.fetch = previous;
    }
  });
  await test("unknown requested modes cannot send a mutation before rejecting the response", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const previous = globalThis.fetch;
    let httpCalls = 0;
    globalThis.fetch = (async () => {
      httpCalls++;
      return reply(200, { tab: server.view("a"), entries: [], full: true });
    }) as unknown as typeof fetch;
    const unknownMode = "future_mode" as TabLink["recording_mode"];
    const unknown = (error: unknown) =>
      error instanceof errors.TabApiError &&
      error.status === 426 &&
      error.code === "recording_upgrade_required";
    try {
      await assert.rejects(
        api.createTab(
          {
            currency: "AFN",
            label: "A",
            vault_id: VAULT,
            relationship_id: REL,
            opening: null,
            recording_mode: unknownMode,
          },
          { jwt: "unknown-request-fixture" },
        ),
        unknown,
      );
      await assert.rejects(
        api.appendTabEntry({ jwt: "unknown-request-fixture", recordingMode: unknownMode }, TAB, {
          id: "never-sent",
          direction: "a_to_b",
          amount: "1",
          note: null,
          occurred_at_ms: 1,
        }),
        unknown,
      );
      assert.equal(
        httpCalls,
        0,
        "unknown local metadata cannot be interpreted as legacy review by any server",
      );
    } finally {
      globalThis.fetch = previous;
    }
  });
  await test("notify reads share a short capability receipt while every write probes afresh", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const priorFetch = globalThis.fetch;
    const auth = { jwt: "capability-cache-fixture", recordingMode: "notify" as const };
    let probes = 0,
      supported = true,
      upgrade = false;
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).endsWith("/capabilities")) {
        probes++;
        await drainFixtureWork();
        return reply(200, { notification_only_tallies: supported });
      }
      if (upgrade) return errorReply(426, "recording_upgrade_required");
      return reply(200, {
        tab: { ...server.view("a"), recording_mode: "notify" },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    try {
      await Promise.all([
        api.fetchTab(auth, TAB, 0),
        api.fetchTab(auth, "other", 0),
        api.fetchTab(auth, "third", 0),
      ]);
      assert.equal(probes, 1, "concurrent contacts share one read preflight");
      await api.fetchTab(auth, TAB, 0);
      assert.equal(probes, 1, "the frequent foreground poll reuses a positive receipt");
      await api.setTabLabel(auth, TAB, "A");
      await api.setTabLabel(auth, TAB, "B");
      assert.equal(probes, 3, "writes cannot use the cached read receipt");
      upgrade = true;
      await assert.rejects(
        api.fetchTab(auth, TAB, 0),
        (error: any) => error.code === "recording_upgrade_required",
      );
      upgrade = false;
      supported = false;
      await assert.rejects(
        api.fetchTab(auth, TAB, 0),
        (error: any) => error.code === "notification_only_unsupported",
      );
      assert.equal(probes, 4, "an explicit server upgrade error invalidates the read receipt");
      supported = true;
      await api.fetchTab(auth, TAB, 0);
      supported = false;
      await assert.rejects(
        api.setTabLabel(auth, TAB, "C"),
        (error: any) => error.code === "notification_only_unsupported",
      );
      await assert.rejects(
        api.fetchTab(auth, TAB, 0),
        (error: any) => error.code === "notification_only_unsupported",
      );
      assert.equal(probes, 7, "unsupported writes also invalidate the cached read receipt");
    } finally {
      globalThis.fetch = priorFetch;
    }
  });
  await test("old-server recovery remains readable but cannot write until explicit mode metadata arrives", async () => {
    const api = require("../tabs/api") as typeof import("../tabs/api");
    const priorFetch = globalThis.fetch;
    let explicit = false,
      writes = 0;
    server.seed({
      id: "saved",
      created_by: "b",
      direction: "b_to_a",
      amount: "3",
      status: "accepted",
    });
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      const pathname = new URL(String(url)).pathname;
      if (pathname.endsWith("/capabilities"))
        return reply(200, { multi_currency: true, notification_only_tallies: explicit });
      if (init.method === "POST") writes++;
      const response = await fakeFetch(String(url), init as any);
      const body = (await response.json()) as any;
      const metadata = (tab: any) => {
        const copy = { ...tab, unjoined_invitation: false };
        if (!explicit) delete copy.recording_mode;
        return copy;
      };
      if (body.tab) body.tab = metadata(body.tab);
      if (body.tabs)
        body.tabs = body.tabs.map((item: any) => ({ ...item, tab: metadata(item.tab) }));
      return reply(response.status, body);
    }) as typeof fetch;
    server.mine = [{ tab: server.view("a"), role: "a", vault_id: VAULT, relationship_id: REL }];
    try {
      await sync.reconcileTabsFromServer();
      assert.equal(count("tab_entries", "WHERE id='saved'"), 1, "legacy evidence remains readable");
      assert.equal(storedLink().recording_mode_known, 0);
      assert.equal(
        storedLink().unjoined_invitation,
        null,
        "old canonical participation is not irreversible proof",
      );
      const auth = await api.resolveTabAuth(storedLink());
      const unsupported = (error: any) => error.code === "notification_only_unsupported";
      await assert.rejects(
        api.appendTabEntry(auth, TAB, {
          id: "ambiguous",
          direction: "a_to_b",
          amount: "5",
          note: null,
          occurred_at_ms: 1,
        }),
        unsupported,
      );
      await assert.rejects(
        api.bindTab("invite", TAB, { vault_id: VAULT, relationship_id: REL }, "review", false),
        unsupported,
      );
      await tabsDb.enqueueTabOp({
        id: "queued-recovered",
        tab_id: TAB,
        op: "append",
        payload: JSON.stringify({
          id: "queued-recovered",
          direction: "a_to_b",
          amount: "5",
          note: null,
          occurred_at_ms: 1,
        }),
        created_at: 1,
        attempts: 0,
        next_at: null,
        last_error: null,
      });
      const unresolved = await sync.syncTab(TAB);
      assert.equal(unresolved.ok, false);
      assert.equal(
        writes,
        0,
        "neither direct calls nor queued intent can write an unidentified mode",
      );
      assert.equal(count("tab_outbox"), 1);
      explicit = true;
      await sync.syncTab(TAB);
      assert.equal(
        storedLink().recording_mode_known,
        1,
        "equal-revision explicit metadata resolves mode",
      );
      assert.equal(storedLink().recording_mode, "review");
      assert.equal(writes, 1);
      assert.equal(count("tab_outbox"), 0);
      assert.equal(count("tab_entries", "WHERE id='queued-recovered'"), 1);
    } finally {
      globalThis.fetch = priorFetch;
    }
  });
  await test("server rollback keeps notification-only financial intent and optimistic source queued", async () => {
    const priorFetch = globalThis.fetch;
    const notifyLink = link({ recording_mode: "notify" });
    await tabsDb.upsertTabLink(notifyLink);
    await tabsDb.insertOptimisticEntry(notifyLink, {
      id: "queued-notify",
      type: "debt",
      amount: 25,
      note: "Offline",
      occurred_at: 100,
    });
    await tabsDb.enqueueTabOp({
      id: "queued-notify",
      tab_id: TAB,
      op: "append",
      payload: JSON.stringify({
        id: "queued-notify",
        direction: "a_to_b",
        amount: "25",
        note: "Offline",
        occurred_at_ms: 100,
      }),
      created_at: 100,
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    let writes = 0;
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      if (String(url).endsWith("/v1/sync/capabilities"))
        return reply(200, { multi_currency: true, notification_only_tallies: false });
      if (init.method === "POST") writes++;
      return reply(200, {
        tab: { ...server.view("a"), recording_mode: "notify" },
        entries: [],
        full: true,
      });
    }) as typeof fetch;
    try {
      const result = await sync.syncTab(TAB);
      assert.equal(result.failed, 1);
      assert.equal(writes, 0);
      assert.equal(count("tab_outbox"), 1);
      assert.equal(
        count("tab_entries", "WHERE id='queued-notify' AND amount_minor=2500 AND local_pending=1"),
        1,
      );
      assert.equal(
        count("tab_failed_ops"),
        0,
        "unsupported feature is retryable, never a final refusal",
      );
    } finally {
      globalThis.fetch = priorFetch;
    }
  });
  await test("notification action: validate IDs, queue once, keep receipt after acknowledgement", async () => {
    const { parseTabReview, TAB_ACCEPT, TAB_REJECT } = require("../tabs/notification-data");
    const data = {
      tab_id: randomUUID(),
      entry_id: randomUUID(),
      role: "b",
      rev: 12,
      kind: "entry_created",
    };
    assert.equal(parseTabReview(TAB_ACCEPT, data).action, "accept");
    assert.equal(parseTabReview(TAB_REJECT, data).action, "dispute");
    for (const bad of [
      { ...data, rev: -1 },
      { ...data, rev: Infinity },
      { ...data, role: "owner" },
      { ...data, entry_id: "../other" },
      { ...data, kind: "entry_accepted" },
      null,
    ]) {
      assert.equal(parseTabReview(TAB_ACCEPT, bad), null);
    }
    assert.equal(parseTabReview("default", data), null);
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    await Promise.all([
      tabsDb.queueNotificationReview(tl, "their-entry", 12, "accept"),
      tabsDb.queueNotificationReview(tl, "their-entry", 12, "dispute"),
    ]);
    const ops = await tabsDb.listDueTabOps(TAB);
    assert.equal(ops.length, 1, "first tap wins across duplicate OS callbacks");
    assert.deepEqual(JSON.parse(ops[0].payload), {
      entry_id: "their-entry",
      expected_rev: 12,
      reason: "",
    });
    await tabsDb.completeTabOp(ops[0].id);
    await tabsDb.queueNotificationReview(tl, "their-entry", 12, "accept");
    assert.equal(
      (await tabsDb.listDueTabOps(TAB)).length,
      0,
      "cold-start replay cannot repeat a completed action",
    );
  });

  await test("rejected history stays excluded; only a fresh tally can count again", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    server.seed({ id: "goods", created_by: "b", direction: "a_to_b", amount: "100" });
    await sync.syncTab(TAB);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      0,
      "an unreviewed tally is recorded separately",
    );
    const before = await tabsDb.listTabEntriesAsEntries(tl);
    assert.equal(before.length, 1);
    await tabsDb.applyOptimisticStatus(tl, "goods", "disputed", null);
    assert.equal((await db.getPerson(CONTACT))?.balance, 0);
    const rows = await tabsDb.listTabEntriesAsEntries(tl);
    assert.equal(rows.length, 1, "history kept");
    assert.equal(rows[0].tab?.status, "disputed");
    assert.equal(
      (await db.listEntriesForExport(VAULT)).filter((e: any) => e.id === "goods").length,
      1,
      "rejected evidence remains in the full export",
    );
    await assert.rejects(
      tabsDb.applyOptimisticStatus(tl, "goods", "accepted", null),
      errors.TabReviewFinalError,
    );
    assert.equal((await db.getPerson(CONTACT))?.balance, 0);
    // Mirror the committed rejection, then send a distinct correction.
    const original = server.entries.find((e) => e.id === "goods")!;
    original.status = "disputed";
    original.rev = ++server.rev;
    server.seed({ id: "corrected", created_by: "b", direction: "a_to_b", amount: "100" });
    await sync.syncTab(TAB);
    await tabsDb.applyOptimisticStatus(tl, "corrected", "accepted", null);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      0,
      "queued acceptance still awaits the server",
    );
    const corrected = server.entries.find((row) => row.id === "corrected")!;
    corrected.status = "accepted";
    corrected.rev = ++server.rev;
    await sync.syncTab(TAB);
    assert.equal((await db.getPerson(CONTACT))?.balance, 100);
    assert.equal(
      (await tabsDb.listTabEntriesAsEntries(tl)).length,
      2,
      "original history preserved",
    );
  });

  await test("concurrent local reviews queue only the first decision", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    server.seed({ id: "review-once", created_by: "b", direction: "a_to_b", amount: "10" });
    await sync.syncTab(TAB);
    const reviewOp = (op: "accept" | "dispute") => ({
      id: randomUUID(),
      tab_id: TAB,
      op,
      payload: JSON.stringify({ entry_id: "review-once", reason: "" }),
      created_at: Date.now(),
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    const results = await Promise.allSettled([
      tabsDb.queueTabMutation(tl, reviewOp("accept")),
      tabsDb.queueTabMutation(tl, reviewOp("dispute")),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.ok(failure.reason instanceof errors.TabReviewFinalError);
    assert.equal(count("tab_outbox"), 1);
    const before = (await tabsDb.listTabEntriesAsEntries(tl))[0].tab!.status;
    const opposite = before === "accepted" ? "dispute" : "accept";
    await assert.rejects(
      tabsDb.queueTabMutation(tl, reviewOp(opposite)),
      errors.TabReviewFinalError,
    );
    assert.equal(count("tab_outbox"), 1, "refused review creates no durable operation");
    await sync.syncTab(TAB);
    assert.equal(count("tab_outbox"), 0);
    assert.equal(server.entries[0].status, before);
  });

  await test("only my pending tallies can be cancelled, including concurrent taps", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    for (const status of ["accepted", "disputed", "pending"] as const) {
      server.seed({ id: status, created_by: "a", status, amount: "10", direction: "a_to_b" });
    }
    server.seed({
      id: "theirs",
      created_by: "b",
      status: "pending",
      amount: "10",
      direction: "b_to_a",
    });
    await sync.syncTab(TAB);
    const cancel = (id: string) =>
      tabsDb.queueTabMutation(tl, {
        id: randomUUID(),
        tab_id: TAB,
        op: "void",
        payload: JSON.stringify({ entry_id: id }),
        created_at: Date.now(),
        attempts: 0,
        next_at: null,
        last_error: null,
      });
    const before = (await db.getPerson(CONTACT))?.balance;
    for (const id of ["accepted", "disputed", "theirs", "missing"]) {
      await assert.rejects(cancel(id), errors.TabReviewFinalError);
      assert.equal(count("tab_outbox"), 0);
      assert.equal((await db.getPerson(CONTACT))?.balance, before);
    }
    const results = await Promise.allSettled([cancel("pending"), cancel("pending")]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(count("tab_outbox"), 1);
    await sync.syncTab(TAB);
    assert.ok(server.entries.find((e) => e.id === "pending")?.voided_by_entry_id);
    assert.equal(count("tab_outbox"), 0);
  });

  for (const verdict of ["accepted", "disputed"] as const) {
    await test(`offline cancellation cannot override a remote ${verdict} decision`, async () => {
      const tl = link();
      await tabsDb.upsertTabLink(tl);
      const target = server.seed({
        id: "offline-cancel",
        created_by: "a",
        direction: "a_to_b",
        amount: "10",
      });
      await sync.syncTab(TAB);
      await tabsDb.queueTabMutation(tl, {
        id: randomUUID(),
        tab_id: TAB,
        op: "void",
        payload: JSON.stringify({ entry_id: target.id }),
        created_at: Date.now(),
        attempts: 0,
        next_at: null,
        last_error: null,
      });
      assert.equal((await db.getPerson(CONTACT))?.balance, 0);
      target.status = verdict;
      target.rev = ++server.rev;
      const result = await sync.syncTab(TAB);
      assert.equal(result.failed, 1);
      assert.equal(count("tab_outbox"), 0);
      assert.equal(count("tab_failed_ops"), 1);
      const restored = (await tabsDb.listTabEntriesAsEntries(tl))[0];
      assert.equal(restored.tab!.voided, false);
      assert.equal(restored.tab!.status, verdict);
      assert.equal((await db.getPerson(CONTACT))?.balance, verdict === "accepted" ? 10 : 0);
      assert.equal(count("tab_entries"), 1, "reviewed tally is kept, no void row minted");
    });
  }

  await test("another phone's committed review wins over an offline optimistic decision", async () => {
    const tl = link();
    await tabsDb.upsertTabLink(tl);
    const target = server.seed({
      id: "offline-review",
      created_by: "b",
      direction: "a_to_b",
      amount: "10",
    });
    await sync.syncTab(TAB);
    await tabsDb.queueTabMutation(tl, {
      id: randomUUID(),
      tab_id: TAB,
      op: "accept",
      payload: JSON.stringify({ entry_id: target.id }),
      created_at: Date.now(),
      attempts: 0,
      next_at: null,
      last_error: null,
    });
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      0,
      "unconfirmed offline acceptance contributes nothing",
    );
    // Other phone rejected while this one had not yet uploaded its accept.
    target.status = "disputed";
    target.dispute_reason = "Wrong amount";
    target.rev = ++server.rev;
    const outcome = await sync.syncTab(TAB);
    assert.equal(outcome.failed, 1);
    assert.equal(count("tab_outbox"), 0);
    assert.equal(count("tab_failed_ops"), 1, "keep the refused offline intent for diagnostics");
    assert.equal((await tabsDb.listTabEntriesAsEntries(tl))[0].tab!.status, "disputed");
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      0,
      "authoritative rejected balance restored",
    );
    assert.equal(count("tab_entries"), 1, "no history lost");
  });

  await test("notification amounts use recipient perspective, currency and exact cents", async () => {
    const { notificationVars } = await import("../tabs/notification-text");
    const { ltrIsolate } = await import("../bidi");
    const entry = {
      direction: "a_to_b",
      amount_minor: 50025,
      status: "disputed",
    } as import("../tabs/types").TabEntryRow;
    for (const currency of ["AFN", "USD", "AED"]) {
      const tl = {
        ...link(),
        role: "a",
        currency,
        other_label: "احمد",
      } as import("../tabs/types").TabLink;
      assert.deepEqual(notificationVars(tl, entry, "Other"), {
        name: "\u2068Other\u2069",
        amount: `\u2066+500.25 ${currency}\u2069`,
      });
      assert.equal(
        notificationVars({ ...tl, role: "b" }, entry, "Other").amount,
        `\u2066−500.25 ${currency}\u2069`,
      );
    }
    assert.equal(
      notificationVars({ ...link(), other_label: "\n\u202e" }, entry, "Other").name,
      "\u2068Other\u2069",
    );
    assert.equal(ltrIsolate("+93781696644"), "\u2066+93781696644\u2069");
  });

  await test("parallel currencies keep independent links, openings, receipts and balances", async () => {
    // Both openings below are complete cached reads, independent by currency.
    const afn = link({
      tab_id: "afn-tab",
      currency: "AFN",
      history_order: "1",
      linked_at: 2000,
      last_synced_at: 4000,
    });
    const usd = link({
      tab_id: "usd-tab",
      currency: "USD",
      other_joined_at: 3_500,
      history_order: "2",
      linked_at: 3000,
      last_synced_at: 4000,
    });
    await tabsDb.upsertTabLink(afn);
    await tabsDb.upsertTabLink(usd);
    assert.equal((await tabsDb.getTabLinkForPerson(CONTACT, "AFN"))?.tab_id, "afn-tab");
    assert.equal((await tabsDb.getTabLinkForPerson(CONTACT, "USD"))?.tab_id, "usd-tab");
    assert.equal(await tabsDb.getTabLinkForPerson(CONTACT, "EUR"), null);
    assert.deepEqual(
      (await tabsDb.listOpenTabLinksForPerson(CONTACT)).map((row) => row.tab_id),
      ["usd-tab", "afn-tab"],
      "the batched lookup returns both currencies in one newest-link-first read",
    );
    assert.equal((await tabsDb.getLatestTabLinkForPerson(CONTACT, "USD"))?.tab_id, "usd-tab");
    assert.equal((await tabsDb.getAnyTabLinkForRelationship(REL, "AFN"))?.tab_id, "afn-tab");
    await assert.rejects(tabsDb.upsertTabLink({ ...usd, tab_id: "duplicate-usd" }), /UNIQUE/);
    fixture.exec(`INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,currency,created_at,updated_at)
      VALUES ('afn-private','${VAULT}','${REL}','debt',100,'AFN',1000,1000),
             ('usd-private','${VAULT}','${REL}','debt',70,'USD',1000,1000),
             ('usd-post','${VAULT}','${REL}','debt',5,'USD',4000,4000);
      INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,occurred_at,created_at,status)
      VALUES('afn-opening','afn-tab',1,1,'a','a_to_b',10000,'opening',2000,2000,'accepted'),
            ('usd-opening','usd-tab',1,1,'a','a_to_b',7000,'opening',3000,3000,'accepted');`);
    assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 100);
    assert.equal((await db.getPerson(CONTACT, "USD"))?.balance, 75);
    const aggregate = await db.getPerson(CONTACT, "AFN", { allCurrencies: true });
    assert.ok(aggregate);
    assert.equal(aggregate.tab_other_joined, 0, "the primary AFN currency is still waiting");
    assert.equal(
      personSharedAccountStatus(aggregate),
      "joined",
      "the joined USD account qualifies independently of a waiting primary currency",
    );
    const homeAggregate = (
      await db.listAllPeopleForSearch(VAULT, "AFN", { allCurrencies: true })
    )[0];
    assert.equal(personSharedAccountStatus(homeAggregate), "joined");
    assert.deepEqual(
      aggregate.currency_balances?.map((row) => [row.currency, row.balance]),
      [
        ["AFN", 100],
        ["USD", 75],
      ],
      "status aggregation never adds unlike denominations",
    );
    assert.deepEqual(
      (await tabsDb.listPreLinkEntries(usd)).map((e) => e.id),
      ["usd-private"],
    );
    const usdRows = await db.listEntries(CONTACT, "USD");
    assert.deepEqual(new Set(usdRows.map((e) => e.id)), new Set(["usd-opening", "usd-post"]));
    assert.ok(usdRows.every((e) => e.currency === "USD"));
    assert.deepEqual(
      (await tabsDb.getSharedHistoryReceiptForRelationship(REL, VAULT, "USD"))?.revisions,
      { "usd-tab": usd.rev },
    );
    assert.deepEqual(
      (await tabsDb.getSharedHistoryReceiptForRelationship(REL, VAULT, "AFN"))?.revisions,
      { "afn-tab": afn.rev },
    );
    await tabsDb.markTabClosedLocally("usd-tab", 5000);
    assert.deepEqual(
      (await tabsDb.listOpenTabLinksForPerson(CONTACT)).map((row) => row.tab_id),
      ["afn-tab"],
      "closed currency links do not restrict new private entries",
    );
    assert.equal(await tabsDb.getTabLinkForPerson(CONTACT, "USD"), null);
    assert.equal((await tabsDb.getTabLinkForPerson(CONTACT, "AFN"))?.tab_id, "afn-tab");
    assert.equal(
      (await db.getPerson(CONTACT, "USD"))?.balance,
      75,
      "closing USD keeps its history",
    );
    assert.equal(
      personSharedAccountStatus((await db.getPerson(CONTACT, "AFN", { allCurrencies: true }))!),
      "waiting",
      "a formerly joined closed currency cannot hide the remaining invitation",
    );
    assert.equal(
      (await db.listEntriesForExport(VAULT, "USD")).every((e) => e.currency === "USD"),
      true,
    );
    await tabsDb.markTabClosedLocally("afn-tab", 6_000);
    assert.deepEqual(await tabsDb.listOpenTabLinksForPerson(CONTACT), []);
    const closedAggregate = await db.getPerson(CONTACT, "AFN", { allCurrencies: true });
    assert.ok(closedAggregate);
    assert.equal(personSharedAccountStatus(closedAggregate), "none");
    assert.equal(
      personSharedAccountStatus(
        (await db.listAllPeopleForSearch(VAULT, "AFN", { allCurrencies: true }))[0],
      ),
      "none",
    );
    assert.deepEqual(
      closedAggregate.currency_balances?.map((row) => [row.currency, row.balance]),
      [
        ["AFN", 100],
        ["USD", 75],
      ],
      "closing all badges preserves both independent balances",
    );
  });

  await test("batched contact-link lookup preserves relationship priority and excludes archived or foreign scopes", async () => {
    fixture.exec(`
      INSERT INTO vaults(id,currency) VALUES('foreign-vault','AFN');
      INSERT INTO relationships VALUES('newer-rel','${SELF}','${CONTACT}','peer','${VAULT}',20,20,NULL,NULL);
      INSERT INTO relationships VALUES('archived-rel','${SELF}','${CONTACT}','peer','${VAULT}',30,30,40,NULL);
      INSERT INTO relationships VALUES('foreign-rel','${SELF}','${CONTACT}','peer','foreign-vault',50,50,NULL,NULL);
      INSERT INTO relationships VALUES('other-person-rel','${SELF}','${SELF}','peer','${VAULT}',60,60,NULL,NULL);
    `);
    const links = [
      link({ tab_id: "older-afn", linked_at: 9000 }),
      link({
        tab_id: "newer-afn",
        relationship_id: "newer-rel",
        linked_at: 1000,
        recording_mode: "notify_one_way",
        role: "b",
      }),
      link({ tab_id: "current-usd", currency: "USD", linked_at: 8000 }),
      link({ tab_id: "closed-eur", currency: "EUR", closed_at: 10000 }),
      link({ tab_id: "archived-aud", currency: "AUD", relationship_id: "archived-rel" }),
      link({
        tab_id: "foreign-cad",
        currency: "CAD",
        relationship_id: "foreign-rel",
        vault_id: "foreign-vault",
      }),
      link({ tab_id: "mismatched-gbp", currency: "GBP", vault_id: "foreign-vault" }),
      link({ tab_id: "other-person-jpy", currency: "JPY", relationship_id: "other-person-rel" }),
    ];
    for (const row of links) await tabsDb.upsertTabLink(row);
    const open = await tabsDb.listOpenTabLinksForPerson(CONTACT);
    assert.deepEqual(
      open.map((row) => row.tab_id),
      ["newer-afn", "older-afn", "current-usd"],
    );
    const byCurrency = new Map<string, TabLink>();
    for (const row of open) if (!byCurrency.has(row.currency)) byCurrency.set(row.currency, row);
    assert.equal(
      byCurrency.get("AFN")?.tab_id,
      (await tabsDb.getTabLinkForPerson(CONTACT, "AFN"))?.tab_id,
    );
    assert.equal(
      byCurrency.get("AFN")?.recording_mode,
      "notify_one_way",
      "a newer read-only relationship must not be replaced by an older writable link",
    );
    assert.equal(byCurrency.get("USD")?.tab_id, "current-usd");
    dbTx.setActiveVaultIdCache("foreign-vault");
    assert.deepEqual(
      (await tabsDb.listOpenTabLinksForPerson(CONTACT)).map((row) => row.tab_id),
      ["foreign-cad"],
    );
    const originalRead = sqlite.getAllAsync;
    let queries = 0;
    sqlite.getAllAsync = (async (...args: Parameters<typeof originalRead>) => {
      queries++;
      return originalRead(...args);
    }) as typeof originalRead;
    try {
      dbTx.setActiveVaultIdCache(null);
      assert.deepEqual(await tabsDb.listOpenTabLinksForPerson(CONTACT), []);
      assert.equal(queries, 0, "no active Kaata returns before querying SQLite");
    } finally {
      sqlite.getAllAsync = originalRead;
      dbTx.setActiveVaultIdCache(VAULT);
    }
  });

  await test("group cache applies every denomination atomically and retains independent source cutovers", async () => {
    const groupDDL = /"(ALTER TABLE tab_links ADD COLUMN group_id TEXT)"/.exec(dbSource)?.[1];
    assert.ok(groupDDL, "group metadata is an additive shipped migration");
    fixture.exec(groupDDL);
    const records = ["AFN", "USD"].map((currency, index) => ({
      link: link({
        tab_id: `group-${currency}`,
        group_id: "group",
        currency,
        linked_at: 123 + index,
      }),
      response: {
        tab: {
          ...server.view("a"),
          id: `group-${currency}`,
          group_id: "group",
          currency,
          parties: {
            ...server.view("a").parties,
            a: { ...server.view("a").parties.a, linked_at_ms: 123 + index },
          },
        },
        entries: [] as WireEntry[],
        full: true,
      },
    }));
    fixture.exec(`CREATE TRIGGER fail_group_usd BEFORE INSERT ON tab_links
      WHEN NEW.currency='USD' BEGIN SELECT RAISE(ABORT,'synthetic group failure'); END;`);
    const beforeEmits = ledgerEmits.length;
    await assert.rejects(
      tabsDb.upsertTabGroupFromWire(
        records.map((row) => row.link),
        records.map((row) => row.response),
      ),
      /synthetic group failure/,
    );
    assert.equal((fixture.prepare("SELECT COUNT(*) n FROM tab_links").get() as { n: number }).n, 0);
    assert.equal(ledgerEmits.length, beforeEmits, "No partial group is announced before commit");
    fixture.exec("DROP TRIGGER fail_group_usd");
    await tabsDb.upsertTabGroupFromWire(
      records.map((row) => row.link),
      records.map((row) => row.response),
    );
    assert.deepEqual(
      fixture.prepare("SELECT currency,linked_at,group_id FROM tab_links ORDER BY currency").all(),
      [
        { currency: "AFN", linked_at: 123, group_id: "group" },
        { currency: "USD", linked_at: 124, group_id: "group" },
      ],
    );
    assert.equal((await tabsDb.getTabGroupLinkForPerson(CONTACT))?.group_id, "group");
    const saved = tabCacheSnapshot();
    const wrong = records.map((row) => ({ ...row.link, relationship_id: "another-contact" }));
    await assert.rejects(
      tabsDb.upsertTabGroupFromWire(
        wrong,
        records.map((row) => row.response),
      ),
      (error: any) => error.code === "shared_account_conflict",
    );
    assert.deepEqual(tabCacheSnapshot(), saved);
    await tabsDb.upsertTabGroupFromWire(
      records.map((row) => ({ ...row.link, invite_url: "https://kaata.af/t/g_new" })),
      records.map((row) => row.response),
      { revision: 2 },
    );
    await tabsDb.upsertTabGroupFromWire(
      records.map((row) => ({ ...row.link, invite_url: "https://kaata.af/t/g_old" })),
      records.map((row) => row.response),
      { revision: 1 },
    );
    assert.equal(
      (await tabsDb.getTabLink(records[0].link.tab_id))?.invite_url,
      "https://kaata.af/t/g_new",
      "An older group reply cannot replace a freshly regenerated invitation",
    );
    await tabsDb.upsertTabGroupFromWire(
      records.map((row) => ({ ...row.link, invite_url: null })),
      records.map((row) => row.response),
      { revision: 2 },
    );
    assert.equal(
      (await tabsDb.getTabLink(records[0].link.tab_id))?.invite_url,
      "https://kaata.af/t/g_new",
      "A GET with no explicit URL preserves the current invitation at the same revision",
    );
  });

  await test("an unused multi-currency group preserves original recorded balances through cancellation", async () => {
    fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    const afn = await db.createEntry(CONTACT, "debt", 100, "original AFN");
    const usd = (
      await db.createEntryDetailed(CONTACT, "payment", 20, "original USD", { currency: "USD" })
    ).entry_id;
    const originals = fixture.prepare("SELECT * FROM entries ORDER BY id").all();
    const boundary = Date.now() + 1000;
    const currencies = ["AFN", "USD"];
    const links = currencies.map((currency) =>
      link({
        tab_id: `unused-${currency}`,
        group_id: "unused-group",
        currency,
        linked_at: boundary,
        unjoined_invitation: 1,
        other_joined_at: null,
      }),
    );
    const responses = currencies.map((currency, index) => ({
      full: true,
      tab: {
        ...server.view("a"),
        id: links[index].tab_id,
        group_id: "unused-group",
        currency,
        rev: 1,
        unjoined_invitation: true,
        parties: {
          a: { ...server.parties.a, linked_at_ms: boundary, history_order: "1" },
          b: { ...server.parties.b, joined_at_ms: null },
        },
      },
      entries: [
        {
          id: `opening-${currency}`,
          seq: 1,
          rev: 1,
          created_by: "a" as const,
          direction: index === 0 ? ("a_to_b" as const) : ("b_to_a" as const),
          amount: index === 0 ? "100" : "20",
          kind: "opening" as const,
          note: null,
          occurred_at_ms: boundary,
          created_at_ms: boundary,
          status: "pending" as const,
          status_at_ms: null,
          dispute_reason: null,
          voids_entry_id: null,
          voided_by_entry_id: null as string | null,
        },
      ],
    }));
    const pendingKey = `tab_group_create:null:${VAULT}:${REL}`;
    await db.setAppMeta(
      pendingKey,
      JSON.stringify({
        request_id: "unused-group",
        vault_id: VAULT,
        relationship_id: REL,
        currencies: currencies.map((currency) => ({ currency })),
      }),
    );
    await tabsDb.upsertTabGroupFromWire(links, responses);
    assert.equal(
      await db.getAppMeta(pendingKey),
      "",
      "Discovery of the exact complete group releases a lost-create fence",
    );
    assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 100);
    assert.equal((await db.getPerson(CONTACT, "USD"))?.balance, -20);
    assert.deepEqual(
      (await db.listEntries(CONTACT, "AFN")).map((entry) => entry.id),
      [afn],
    );
    assert.deepEqual(
      (await db.listEntries(CONTACT, "USD")).map((entry) => entry.id),
      [usd],
    );
    assert.deepEqual(fixture.prepare("SELECT * FROM entries ORDER BY id").all(), originals);
    for (const response of responses) {
      response.tab.rev = 2;
      response.tab.closed_at_ms = boundary + 1000;
      response.tab.closed_by = "a";
      response.entries[0].rev = 2;
      response.entries[0].voided_by_entry_id = `withdrawal-${response.tab.currency}`;
    }
    await tabsDb.upsertTabGroupFromWire(links, responses);
    assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 100);
    assert.equal((await db.getPerson(CONTACT, "USD"))?.balance, -20);
    assert.deepEqual(
      fixture.prepare("SELECT * FROM entries ORDER BY id").all(),
      originals,
      "Canceling an unused invitation changes no original money",
    );
    await db.updateEntry(afn, 100, "editable again");
    assert.equal((await db.getPerson(CONTACT, "AFN"))?.balance, 100);
    const realNow = Date.now;
    const behindClock = boundary - 5000;
    try {
      Date.now = () => behindClock;
      const after = await db.createEntry(CONTACT, "debt", 7, "after sharing stopped");
      const recorded = JSON.parse(
        (
          fixture
            .prepare(
              "SELECT payload_json FROM event_log WHERE target_id=? AND event_type='entry_created'",
            )
            .get(after) as { payload_json: string }
        ).payload_json,
      );
      assert.equal(
        recorded.recorded_at_ms,
        boundary + 1,
        "Recording order stays after the exact shared cutover even with an older device clock",
      );
      assert.equal(
        recorded.occurred_at_ms,
        behindClock,
        "The user's business date stays independent of the recording-order floor",
      );
      assert.equal(
        (await db.getPerson(CONTACT, "AFN"))?.balance,
        107,
        "A behind-clock tally after close is never absorbed by the old group",
      );
    } finally {
      Date.now = realNow;
    }
  });

  await test("a restored group remains incomplete until every retained financial period has synced", async () => {
    fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    const older = link({
      tab_id: "older",
      history_order: "1",
      linked_at: 10,
      closed_at: 20,
      last_synced_at: null,
    });
    await tabsDb.upsertTabLink(older);
    const latest = link({
      tab_id: "latest",
      group_id: "restored-group",
      history_order: "2",
      linked_at: 30,
      other_joined_at: 31,
      unjoined_invitation: 0,
    });
    const entry = (id: string, status: "pending" | "accepted") => ({
      id,
      seq: 1,
      rev: 1,
      created_by: "a" as const,
      direction: "a_to_b" as const,
      amount: "100",
      kind: "opening" as const,
      note: null,
      occurred_at_ms: 30,
      created_at_ms: 30,
      status,
      status_at_ms: null,
      dispute_reason: null,
      voids_entry_id: null,
      voided_by_entry_id: null,
    });
    await tabsDb.upsertTabGroupFromWire(
      [latest],
      [
        {
          full: true,
          tab: {
            ...server.view("a"),
            id: "latest",
            group_id: "restored-group",
            rev: 1,
            unjoined_invitation: false,
            parties: {
              a: { ...server.parties.a, linked_at_ms: 30, history_order: "2" },
              b: { ...server.parties.b, joined_at_ms: 31 },
            },
          },
          entries: [entry("pending-new-opening", "pending")],
        },
      ],
    );
    assert.equal(
      (await db.getPerson(CONTACT))?.tab_unsynced,
      1,
      "The selected latest leg alone cannot advertise an older missing balance as complete",
    );
    await assert.rejects(db.listEntriesForExport(VAULT), /still syncing/);
    await tabsDb.upsertTabFromWire(older, {
      full: true,
      tab: {
        ...server.view("a"),
        id: "older",
        rev: 1,
        closed_at_ms: 20,
        parties: { a: { ...server.parties.a, history_order: "1" }, b: server.parties.b },
      },
      entries: [entry("acknowledged-old-opening", "accepted")],
    });
    assert.equal((await db.getPerson(CONTACT))?.tab_unsynced, 0);
    assert.equal(
      (await db.getPerson(CONTACT))?.balance,
      100,
      "Once the retained prior period arrives, its acknowledged debt is restored",
    );
  });

  await test("private recurring tally is signed once and recovers an existing credit intent", async () => {
    const occurrence = { entryId: randomUUID(), eventId: randomUUID(), target: "private" };
    const failedOccurrence = { entryId: randomUUID(), eventId: randomUUID(), target: "private" };
    await assert.rejects(db.createEntryDetailed(CONTACT, "debt", 5, null, {
      occurrence: {
        ...failedOccurrence,
        onPosted: async (tx) => {
          await tx.runAsync("INSERT INTO app_meta VALUES('failed_tally','posted')");
          throw new Error("advance failed");
        },
      },
    }), /advance failed/);
    assert.equal(count("event_log"), 0);
    assert.equal(count("entries"), 0);
    assert.equal(count("app_meta", "WHERE key='failed_tally'"), 0);

    let acknowledged = 0;
    const confirm = () => db.createEntryDetailed(CONTACT, "debt", 5, null, {
      occurrence: { ...occurrence, onPosted: async () => { acknowledged++; } },
    });
    const result = await Promise.all([confirm(), confirm()]);
    assert.deepEqual(result.map((item) => item.entry_id), [occurrence.entryId, occurrence.entryId]);
    assert.equal(acknowledged, 2);
    assert.equal(count("entries"), 1);
    assert.deepEqual(fixture.prepare("SELECT event_id,target_id FROM event_log").get(), {
      event_id: occurrence.eventId, target_id: occurrence.entryId,
    });

    fixture.prepare("UPDATE event_log SET applied_at=NULL WHERE event_id=?").run(occurrence.eventId);
    fixture.prepare("INSERT INTO credit_admission_intents(event_id,vault_id,relationship_id,status) VALUES(?,?,?,'pending')")
      .run(occurrence.eventId, VAULT, REL);
    assert.equal((await confirm()).admission_status, "pending");
    fixture.exec("UPDATE credit_admission_intents SET status='refused'");
    assert.equal((await confirm()).admission_status, "refused");
    assert.equal(count("event_log"), 1);
  });

  await test("shared recurring tally uses the same queued and remote ID and cannot move accounts", async () => {
    await tabsDb.upsertTabLink(link());
    server.parties.b.joined_at_ms = 2_000;
    net.connected = false;
    const occurrence = { entryId: randomUUID(), eventId: randomUUID(), target: TAB };
    const confirm = () => db.createEntryDetailed(CONTACT, "debt", 5, null, { occurrence });
    const result = await Promise.all([confirm(), confirm()]);
    assert.deepEqual(result.map((item) => item.entry_id), [occurrence.entryId, occurrence.entryId]);
    assert.deepEqual(fixture.prepare("SELECT id FROM tab_outbox").all(), [{ id: occurrence.entryId }]);
    assert.equal(count("tab_entries"), 1);
    net.connected = true;
    await sync.syncTab(TAB);
    assert.deepEqual(server.entries.map((entry) => entry.id), [occurrence.entryId]);
    assert.equal((await confirm()).entry_id, occurrence.entryId);
    assert.equal(count("tab_outbox"), 0);

    const newOccurrence = { ...occurrence, entryId: randomUUID(), eventId: randomUUID() };
    await tabsDb.markTabClosedLocally(TAB, Date.now());
    await assert.rejects(
      db.createEntryDetailed(CONTACT, "debt", 5, null, { occurrence: newOccurrence }),
      (error: any) => error.code === "recurring_tally_target_changed",
    );
    assert.equal((await confirm()).entry_id, occurrence.entryId, "known saves still replay after closing a link");
    assert.equal(count("event_log"), 0);
  });

  await test("pending invitations and active groups cannot append or alter private financial records", async () => {
    const id = await db.createEntry(CONTACT, "debt", 5, "original");
    const before = fixture.prepare("SELECT * FROM entries ORDER BY id").all();
    const count = (fixture.prepare("SELECT COUNT(*) n FROM event_log").get() as { n: number }).n;
    await db.setAppMeta(`tab_group_create:null:${VAULT}:${REL}`, "pending immutable request");
    for (const action of [
      () =>
        eventLog.appendEntryCreated({
          relationshipId: REL,
          type: "debt",
          amountAfn: 8,
          note: null,
          currency: "USD",
        }),
      () => eventLog.appendEntryAmended({ entryId: id, changes: { note: "changed" } }),
      () => eventLog.appendEntryDeleted({ entryId: id }),
      () => eventLog.appendEntrySettled({ relationshipId: REL }),
    ])
      await assert.rejects(action(), (error: any) => error.code === "shared_account_pending");
    assert.deepEqual(fixture.prepare("SELECT * FROM entries ORDER BY id").all(), before);
    assert.equal(
      (fixture.prepare("SELECT COUNT(*) n FROM event_log").get() as { n: number }).n,
      count,
    );
    await db.setAppMeta(`tab_group_create:null:${VAULT}:${REL}`, "");
    const joinKey = `tab_group_pending_join:null:${VAULT}:${REL}`;
    await db.setAppMeta(joinKey, "pending recipient join");
    await assert.rejects(
      eventLog.appendEntryCreated({ relationshipId: REL, type: "debt", amountAfn: 8, note: null }),
      (error: any) => error.code === "shared_account_pending",
    );
    await assert.rejects(
      eventLog.appendEntryAmended({ entryId: id, changes: { note: "changed" } }),
      (error: any) => error.code === "shared_account_pending",
    );
    await db.setAppMeta(joinKey, "");
    fixture.exec("ALTER TABLE tab_links ADD COLUMN group_id TEXT");
    await tabsDb.upsertTabLink(link({ group_id: "group" }));
    await assert.rejects(
      eventLog.appendEntryCreated({
        relationshipId: REL,
        type: "debt",
        amountAfn: 8,
        note: null,
        currency: "USD",
      }),
      (error: any) => error.code === "shared_tally_required",
    );
    await assert.rejects(db.createEntryDetailed(CONTACT, "debt", 8, null, { currency: "USD" }));
    assert.deepEqual(
      fixture.prepare("SELECT * FROM entries ORDER BY id").all(),
      before,
      "A missing group currency never falls back to a private entry",
    );
    assert.equal(
      (fixture.prepare("SELECT COUNT(*) n FROM event_log").get() as { n: number }).n,
      count,
    );
  });

  console.log(`\n${passed} tab regressions passed; ${failed} failed.`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const [filename, previous] of savedModules) {
      if (previous) require.cache[filename] = previous;
      else delete require.cache[filename];
    }
  });
