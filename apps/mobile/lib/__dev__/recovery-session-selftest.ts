// Execute real recovery/snapshot/pull/witness boundaries with a synthetic local
// store. No backend or persistent database is involved in these race checks.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { pickInitialRoute } from "../onboarding-route";
import { compileUI, deferred, settleUI } from "./ui-fixture";

function fixture() {
  // A second worker may have the mutex while the first one makes an HTTP
  // request. Check which async call actually holds it.
  const insideSession = new AsyncLocalStorage<boolean>();
  let accountId = "account-a",
    version = 0,
    locked = false;
  let tail = Promise.resolve();
  const writes: string[] = [],
    calls: string[] = [],
    pulled: string[] = [];
  const sqlWrites: { sql: string; args: unknown[] }[] = [];
  const meta = new Map<string, string>([["signin_default_vault_id", "vault-a"]]);
  class SessionChangedError extends Error {}
  const session = () => ({ accountId, jwt: `jwt-${accountId}`, bindingVersion: version });
  const auth = {
    SessionChangedError,
    getSessionJWT: async () => session().jwt,
    captureCurrentSession: async () => session(),
    applyForCurrentSession: async (before: any, work: () => Promise<any>) => {
      assert.ok(!insideSession.getStore(), "local callbacks must not call another session helper");
      const previous = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        if (
          before.bindingVersion !== version ||
          before.accountId !== accountId ||
          before.jwt !== session().jwt
        )
          throw new SessionChangedError();
        locked = true;
        return await insideSession.run(true, work);
      } finally {
        locked = false;
        release();
      }
    },
  };
  const write = (name: string) => {
    assert.ok(locked && insideSession.getStore(), `${name} must be session-serialized`);
    writes.push(name);
  };
  const remote = (name: string) => {
    assert.ok(!insideSession.getStore(), `${name} must not hold the session mutex`);
    calls.push(name);
  };
  let relationshipExists = true;
  const knownBooks = new Set<string>();
  const db = {
    getAllAsync: async (sql: string) => {
      assert.ok(sql.includes("FROM vaults") && sql.includes("revoked_at IS NOT NULL"));
      return [...knownBooks].map((id) => ({ id }));
    },
    runAsync: async (sql: string, ...args: unknown[]) => {
      const key = String(args[0]);
      if (sql.startsWith("DELETE FROM app_meta WHERE key=?") && meta.get(key) === "downloading")
        meta.delete(key);
      if (sql.startsWith("UPDATE app_meta SET value='applying'") && meta.get(key) === "downloading")
        meta.set(key, "applying");
      sqlWrites.push({ sql, args });
      write(sql.trim().split(/\s+/).slice(0, 3).join(" "));
      return { changes: 0 };
    },
    getFirstAsync: async (sql: string, id?: string) => {
      if (sql.includes("is_local_self")) return { id: "self-a" };
      if (sql.startsWith("SELECT 1 FROM vaults WHERE id=?") && id && knownBooks.has(id))
        return { one: 1 };
      return sql.includes("FROM relationships") && relationshipExists ? { one: 1 } : null;
    },
    withTransactionAsync: async (run: () => Promise<void>) => run(),
  };
  const dbTx = {
    getDb: async () => db,
    getAccountIdSync: () => accountId,
    refreshAccountIdCache: async () => accountId,
    getInstallIdSync: () => "install",
    ACTIVE_VAULT_META_KEY: "active_vault_id",
    setActiveVaultIdCache: () => write("active-cache"),
    setLocalSelfUserIdCache: () => write("self-cache"),
    getAppMetaInTx: async (_: any, key: string) => meta.get(key),
    setAppMetaInTx: async (_: any, key: string, value: string) => {
      write(key);
      meta.set(key, value);
    },
  };
  const dbModule = {
    getAppMeta: async (key: string) => meta.get(key) ?? null,
    getLocalSelf: async () => ({ name: "Ahmad" }),
    setAppMeta: async (key: string, value: string) => {
      write(key);
      meta.set(key, value);
    },
    healActiveVaultId: async () => write("heal-active"),
  };
  const ingest = {
    mapPulledWireToEvent: (value: any) => value,
    ingestPulledEvents: async (values: any[]) => {
      write(`ingest:${values.length}`);
      return values.length;
    },
  };
  const sweep = {
    sweepVaultNow: async (vaultId: string) => {
      write("sweep");
      const key = `vault_restore:${vaultId}`;
      if (!waiting && meta.get(key) === "applying") meta.delete(key);
      return { pendingApply: waiting };
    },
    scheduleSweep: () => write("schedule-sweep"),
  };
  const cursor = {
    getLastPulledServerSeq: async () => 0,
    setLastPulledServerSeq: async () => write("cursor"),
  };
  const snapshot = {
    vault: {
      id: "vault-a",
      name: "Home",
      currency: "AFN",
      account_id: "account-a",
      created_at: 1,
      updated_at: 1,
      is_default: 1,
    },
    users: [],
    relationships: [],
    entries: [],
    events: [],
    membership_events: [],
    snapshot_server_seq: 3,
    generated_at_ms: 5,
    hlc_last: { pms: 1, l: 0, did: "d" },
  };
  const restore = compileUI("../restore", {
    "./credit-alert-observation": require("../credit-alert-observation"),
    "./projection": {
      applyEventMutex: { runExclusive: async (work: () => Promise<unknown>) => work() },
    },
    "./credit-policy-cache": { cacheCreditPolicies: async () => write("credit") },
    "./api": { getBackendUrl: async () => "https://test.invalid" },
    "./auth": auth,
    "./db-tx": dbTx,
    "./hlc": { compareHLC: () => 0, deserializeHLC: JSON.parse, serializeHLC: JSON.stringify },
    "./projection/field-hlc": { serializeFieldHLCs: JSON.stringify },
    "./entry-date": require("../entry-date"),
    "./currency-metadata": require("../currency-metadata"),
    "./currency-scope": require("../currency-scope"),
    "./currency-sync": require("../currency-sync"),
    "./customer-group-restore": {
      seedSnapshotCustomerGroups: async () => write("groups"),
      restoredRelationshipFieldHLCs: () => "{}",
      restoredRelationshipGroupIds: () => "[]",
    },
    "./projection/ingest-row": ingest,
    "./projection/sweep": sweep,
    "./sync/cursor": cursor,
  });
  let listingGate: Promise<any> | null = null,
    snapshotGate: Promise<any> | null = null;
  let tabsGate: Promise<any> | null = null;
  let mineGate: Promise<any> | null = null,
    pullError: Error | null = null,
    mineError: Error | null = null;
  let mine = { tabs: [] as any[] };
  const links = new Map<string, any>();
  let tabTimeout: (() => void) | undefined;
  let snapshots = true;
  let waiting = false;
  let realPull: typeof import("../sync/pull").pullEvents | undefined;
  const pullGates = new Map<string, Promise<void>>();
  let failedSnapshotId: string | null = null;
  let listing: any[] = [
    {
      vault_id: "vault-a",
      name: "Home",
      currency: "AFN",
      role: "viewer",
      archived_at_ms: null,
      created_at_ms: 1,
      vault_epoch: 0,
    },
  ];
  const recovery = compileUI(
    "../recovery",
    {
      "react-native": { Platform: { OS: "android" } },
      "expo-constants": { default: { expoConfig: { version: "2.2.0" } } },
      "expo-crypto": { randomUUID: () => "self-a" },
      "./api": {
        checkIn: async () => {
          remote("check-in");
          return { mesh_server_pubkeys: { primary: "key" } };
        },
      },
      "./auth": auth,
      "./db": dbModule,
      "./db-backup": { PERSONAL_BACKUP_JOINED_RECOVERY_KEY: "personal_backup_joined_recovery_account" },
      "./db-tx": dbTx,
      "./currency-metadata": require("../currency-metadata"),
      "./i18n": { t: (s: string) => s, isPlaceholderSelfName: () => false },
      "./install-id": { ensureInstallId: async () => "install" },
      "./restore": {
        fetchSnapshot: async ({ defaultVaultId, fallbackToEvents }: { defaultVaultId: string; fallbackToEvents?: boolean }) => {
          assert.equal(fallbackToEvents, true, "mandatory recovery also permits paginated fallback");
          remote("snapshot");
          if (defaultVaultId === failedSnapshotId) throw new Error("snapshot unavailable");
          return snapshotGate ? snapshotGate : snapshots ? snapshot : null;
        },
        restoreFromSnapshot: restore.restoreFromSnapshot,
      },
      "./vault-roles": { parseVaultRole: (role: string) => role },
      "./sync/errors": require("../sync/errors"),
      "./sync/pull": {
        pullEvents: async (vaultId: string, before: any, options: any) => {
          if (realPull) return realPull(vaultId, before, options);
          remote("pull");
          pulled.push(vaultId);
          await pullGates.get(vaultId);
          if (pullError) throw pullError;
          await auth.applyForCurrentSession(before, async () => {
            write("pull-apply");
            await sweep.sweepVaultNow(vaultId);
          });
          return { pulled: 0, pendingApply: waiting };
        },
      },
      "./mesh/device-key": {
        ensureDeviceKey: async () => write("device-key"),
        registerDeviceKey: async () => {
          remote("register");
        },
      },
      "./projection/sweep": sweep,
      "./projection": { applyEventMutex: { runExclusive: async (work: () => Promise<unknown>) => work() } },
      "./tabs/sync": {
        syncAllTabs: async () => {
          remote("tabs");
          if (tabsGate) await tabsGate;
        },
      },
      "./tabs/api": {
        fetchMine: async () => {
          remote("mine");
          if (mineError) throw mineError;
          return mineGate ? mineGate : mine;
        },
      },
      "./tabs/db": { getTabLink: async (id: string) => links.get(id) ?? null },
      "./ledger-events": { emitLedgerApplied: () => write("ledger-applied") },
      "./trust/backfill": {
        emitWitnessedSelfAdmission: async (_: string, opts: any) => {
          remote("witness");
          await auth.applyForCurrentSession(opts.session, async () => write("bind"));
        },
        witnessEmitPendingKey: (id: string) => `witness:${id}`,
      },
      "./trust/proof": { persistPinnedServerPubkeys: async () => write("pin") },
      "./vault-api": {
        listVaults: async () => {
          remote("list");
          return listingGate ? listingGate : listing;
        },
      },
      "./use-vault-role": { invalidateVaultRoleCache: () => {} },
      "./event-log": {
        appendVaultMemberAdded: async () => {
          write("owner-append");
          return { event_id: "owner-event" };
        },
      },
    },
    {
      __DEV__: false,
      setTimeout: (run: () => void) => {
        tabTimeout = run;
        return 1;
      },
      clearTimeout: () => {
        tabTimeout = undefined;
      },
    },
  );
  return {
    auth,
    knownBooks,
    restore,
    recovery,
    meta,
    writes,
    sqlWrites,
    calls,
    pulled,
    pullGates,
    setWaiting: (value: boolean) => { waiting = value; },
    setPull: (pull: typeof import("../sync/pull").pullEvents) => { realPull = pull; },
    db,
    dbModule,
    dbTx,
    ingest,
    sweep,
    cursor,
    snapshot,
    SessionChangedError,
    session,
    remote,
    write,
    switchAccount: () => {
      assert.equal(locked, false);
      accountId = "account-b";
      version++;
    },
    setListingGate: (promise: Promise<any>) => {
      listingGate = promise;
    },
    setSnapshotGate: (promise: Promise<any>) => {
      snapshotGate = promise;
    },
    setTabsGate: (promise: Promise<any>) => {
      tabsGate = promise;
    },
    setMineGate: (promise: Promise<any>) => {
      mineGate = promise;
    },
    setMine: (tabs: any[]) => {
      mine = { tabs };
    },
    setListing: (value: any[]) => {
      listing = value;
    },
    setMineError: (error: Error) => {
      mineError = error;
    },
    setPullError: (error: Error | null) => {
      pullError = error;
    },
    setLink: (id: string, link: any) => {
      links.set(id, link);
    },
    missingRelationship: () => {
      relationshipExists = false;
    },
    expireTabSweep: () => {
      assert.ok(tabTimeout);
      tabTimeout!();
    },
    noSnapshot: () => {
      snapshots = false;
    },
    failSnapshot: (id: string) => {
      failedSnapshotId = id;
    },
  };
}

function pullFixture(f: ReturnType<typeof fixture>, response: Promise<any> | (() => Promise<any>)) {
  class SessionExpiredError extends Error {}
  class VaultNotRegisteredError extends Error {}
  const pull = compileUI(
    "../sync/pull",
    {
      "../api": { getBackendUrl: async () => "https://test.invalid" },
      "../person-note-sync": {
        syncPersonNotesHistory: async () => false,
        syncTallyNotesHistory: async () => false,
      },
      "../auth": f.auth,
      "../db": f.dbModule,
      "../db-tx": f.dbTx,
      "../currency-sync": require("../currency-sync"),
      "../hawala-recovery": { needsHawalaRecovery: async () => false },
      "../entry-currency-baselines": {
        needsEntryCurrencyBaselines: async () => false,
        applyEntryCurrencyBaselines: async () => 0,
        validateEntryCurrencyBaselines: () => {},
      },
      "../projection": {
        applyEventMutex: { runExclusive: async (work: () => Promise<unknown>) => work() },
      },
      "../recurring-tally-conflict": { RECURRING_PULL_PREFIX: "recurring_tally_pull:" },
      "../ledger-events": { emitLedgerApplied: () => {} },
      "../effective-account": { resolveAccountIdCandidates: async (id: string) => [id] },
      "../projection/ingest-row": f.ingest,
      "../projection/sweep": f.sweep,
      "../use-vault-role": { invalidateVaultRoleCache: () => {} },
      "./cursor": f.cursor,
      "./priority": require("../sync/priority"),
      "./errors": {
        SessionExpiredError,
        SyncTimeoutError: class extends Error {},
        SyncTransientError: class extends Error {},
        VaultNotRegisteredError,
      },
    },
    {
      __DEV__: false,
      fetch: async () => {
        f.remote("page");
        return typeof response === "function" ? response() : response;
      },
    },
  );
  return pull;
}
const page = (events: any[] = []) => ({
  status: 200,
  ok: true,
  headers: { get: () => null },
  json: async () => ({ vault_id: "vault-a", events, has_more: false, next_after_server_seq: 4 }),
});

function witnessFixture(f: ReturnType<typeof fixture>, response: Promise<any>) {
  let bound = false;
  return compileUI("../trust/backfill", {
    "../db-tx": f.dbTx,
    "../auth": f.auth,
    "../db": {
      ...f.dbModule,
      getAppMeta: async (key: string) =>
        key === "mesh_server_pubkey_primary" ? "pinned-key" : f.dbModule.getAppMeta(key),
    },
    "../i18n": { isPlaceholderSelfName: () => false },
    "../event-log": {
      RoleGateRejectionError: class extends Error {},
      appendVaultMemberAdded: async () => f.write("member-append"),
      appendVaultDeviceAdded: async () => {
        f.write("device-append");
        bound = true;
      },
    },
    "../vault-roles": { parseVaultRole: (role: string) => role },
    "../mesh/device-key": {
      ensureDeviceKey: async () => {},
      getDevicePubkey: () => "pubkey",
      META_REBIND_PENDING_KEY: "rebind",
      META_REREGISTER_PENDING_KEY: "reregister",
      registerDeviceKey: async () => {
        f.remote("register");
        return "registered";
      },
    },
    "./account-id": { buildLocalAccountId: () => "sentinel" },
    "../vault-api": {
      ApiError: class extends Error {},
      fetchMembershipWitness: async () => {
        f.remote("witness");
        return response;
      },
    },
    "./proof": {
      PROOF_BUNDLE_CAP: 500,
      loadPinnedWitnessPubkeysB64: async () => ["pinned-key"],
      getLocalMembershipState: async () => ({
        hasGenesis: true,
        members: new Map([["account-a", { removed: false }]]),
        devices: new Map(
          bound
            ? [["pubkey", { removed: false, account_id: "account-a", device_id: "install" }]]
            : [],
        ),
      }),
    },
    "./chain": {
      MEMBERSHIP_EVENT_TYPES: new Set(["vault_member_added", "vault_device_added"]),
      deviceWitnessTuple: (input: unknown) => input,
    },
    "./crypto-runtime": {
      runtimeChainCrypto: { canonicalize: JSON.stringify, verifyRaw: () => true },
    },
  });
}
const witness = { server_key_id: "key", device_witness: { sig_b64: "sig", issued_at_ms: 1 } };

async function main() {
  const good = fixture();
  const result = await good.recovery.recoverAllVaults();
  assert.deepEqual(result.recovered, ["vault-a"]);
  assert.equal(result.activeVaultId, "vault-a");
  assert.equal(good.meta.get("default_vault_id"), "vault-a");
  assert.ok(good.writes.includes("bind") && good.writes.includes("cursor"));
  assert.ok(
    good.calls.includes("mine"),
    "a newly materialized book must verify tab discovery",
  );
  const seeded = fixture();
  seeded.noSnapshot();
  await seeded.recovery.recoverAllVaults();
  assert.ok(
    seeded.writes.includes("INSERT OR IGNORE"),
    "no-snapshot recovery keeps its bare seed behavior",
  );

  const pendingKey = "vault_recovery_pending:account-a";
  const firstBook = {
    vault_id: "vault-a",
    name: "Home",
    role: "viewer",
    archived_at_ms: null,
    created_at_ms: 1,
    vault_epoch: 0,
  };
  const missingBook = { ...firstBook, vault_id: "missing", role: "owner" };
  const setupBook = { ...firstBook, vault_id: "blank-setup", role: "owner" };
  const returning = fixture();
  returning.meta.set("default_vault_id", "blank-setup");
  returning.setListing([setupBook, missingBook, firstBook]);
  const restored = await returning.recovery.recoverAllVaults({ preferAnotherVault: "blank-setup" });
  assert.deepEqual(restored.recovered, ["blank-setup", "missing", "vault-a"]);
  assert.equal(restored.activeVaultId, "vault-a", "prefer the account's recovered default");
  assert.equal(returning.meta.get("default_vault_id"), "vault-a");

  const onlySetup = fixture();
  onlySetup.meta.set("default_vault_id", "blank-setup");
  onlySetup.setListing([setupBook]);
  assert.equal(
    (await onlySetup.recovery.recoverAllVaults({ preferAnotherVault: "blank-setup" })).activeVaultId,
    "blank-setup",
    "a sole restored setup book is still usable",
  );
  const oldPhone = fixture();
  oldPhone.meta.set("onboarding_step", "done");
  oldPhone.meta.set("active_vault_id", "vault-a");
  oldPhone.knownBooks.add("vault-a");
  oldPhone.knownBooks.add("deleted-here");
  const roster = [
    firstBook,
    missingBook,
    { ...missingBook, vault_id: "deleted-here" },
    { ...missingBook, vault_id: "limited", visibility: { hide_totals: true } },
    { ...missingBook, vault_id: "archived", archived_at_ms: 1 },
  ];
  oldPhone.setListing(roster);
  assert.equal(await oldPhone.recovery.findMissingVaults(oldPhone.session(), roster), null);
  assert.equal(oldPhone.calls.length, 0, "use the sweep's existing roster");
  assert.equal(oldPhone.meta.get(pendingKey), "missing");
  await oldPhone.recovery.retryPendingVaultRecovery(oldPhone.session());
  assert.deepEqual(oldPhone.pulled, ["missing"]);
  assert.deepEqual(
    oldPhone.sqlWrites
      .filter(({ sql }) => sql.includes("UPDATE sync_state"))
      .map(({ args }) => args[0]),
    ["missing"],
    "only a missing ledger may discard a dangling cursor",
  );
  assert.ok(
    !oldPhone.calls.includes("snapshot"),
    "an automatic addition cannot replace local records",
  );
  assert.equal(oldPhone.meta.get("active_vault_id"), "vault-a");
  oldPhone.knownBooks.add("missing");
  roster.push({ ...missingBook, vault_id: "third" });
  await oldPhone.recovery.findMissingVaults(oldPhone.session(), roster);
  assert.equal(
    oldPhone.meta.get(pendingKey),
    "",
    "a second foreground in the hour skips discovery",
  );
  oldPhone.meta.set("owner_books_checked:account-a", String(Date.now() - 3_600_000));
  await oldPhone.recovery.findMissingVaults(oldPhone.session(), roster);
  assert.equal(oldPhone.meta.get(pendingKey), "third");
  oldPhone.setPullError(new Error("download interrupted"));
  assert.equal(await oldPhone.recovery.retryPendingVaultRecovery(oldPhone.session()), false);
  assert.equal(oldPhone.meta.get(pendingKey), "third");
  assert.equal(oldPhone.meta.get("vault_restore:third"), "downloading");
  oldPhone.setPullError(null);
  assert.equal(await oldPhone.recovery.retryPendingVaultRecovery(oldPhone.session()), true);
  assert.equal(oldPhone.meta.has("vault_restore:third"), false);
  assert.equal(oldPhone.meta.get(pendingKey), "");
  oldPhone.knownBooks.add("third");
  oldPhone.setListing([
    ...roster,
    { ...missingBook, vault_id: "fourth" },
    { ...firstBook, vault_id: "shared" },
  ]);
  const offer = await oldPhone.recovery.findMissingVaults(oldPhone.session());
  assert.equal(oldPhone.meta.get(pendingKey), "fourth", "manual refresh bypasses the hour");
  assert.equal(offer.count, 1, "only unfamiliar shared books require confirmation");
  await offer.queue();
  assert.equal(oldPhone.meta.get(pendingKey), "fourth,shared");
  oldPhone.switchAccount();
  await assert.rejects(offer.queue(), oldPhone.SessionChangedError);
  await oldPhone.recovery.findMissingVaults(oldPhone.session(), [setupBook]);
  assert.equal(oldPhone.meta.get("vault_recovery_pending:account-b"), "blank-setup");
  assert.equal(
    oldPhone.meta.get(pendingKey),
    "fourth,shared",
    "account clocks and queues are independent",
  );

  const slow = fixture();
  slow.meta.set("onboarding_step", "done");
  slow.meta.set("active_vault_id", "vault-a");
  slow.setListing([missingBook, setupBook]);
  const delayed = deferred<void>();
  slow.pullGates.set("missing", delayed.promise);
  await slow.recovery.findMissingVaults(slow.session(), [missingBook, setupBook]);
  const downloading = slow.recovery.retryPendingVaultRecovery(slow.session());
  for (let i = 0; i < 20 && !slow.writes.includes("ledger-applied"); i++) await settleUI();
  assert.ok(slow.writes.includes("ledger-applied"), "second book published before slow first pull");
  delayed.resolve();
  assert.equal(await downloading, true);

  const partial = fixture();
  partial.setListing([firstBook, missingBook]);
  partial.failSnapshot("missing");
  const initial = await partial.recovery.recoverAllVaults();
  assert.deepEqual(initial.recovered, ["vault-a"]);
  assert.equal(partial.meta.get(pendingKey), "missing");
  partial.meta.set("onboarding_step", "done");
  partial.meta.set("active_vault_id", "still-selected");
  partial.setListing([firstBook, missingBook, { ...missingBook, vault_id: "never-selected" }]);
  partial.setPullError(new Error("connection lost"));
  assert.equal(await partial.recovery.retryPendingVaultRecovery(partial.session()), false);
  assert.equal(partial.meta.get(pendingKey), "missing", "an empty seed still needs its event pull");
  partial.setPullError(null);
  const retry = () => partial.recovery.retryPendingVaultRecovery(partial.session());
  assert.deepEqual(await Promise.all([retry(), retry()]), [true, true]);
  assert.deepEqual(partial.pulled, ["vault-a", "missing", "missing"]);
  assert.equal(partial.calls.filter((call) => call === "snapshot").length, 2);
  assert.equal(partial.meta.get("active_vault_id"), "still-selected");
  assert.equal(partial.meta.get(pendingKey), "");
  assert.ok(partial.writes.includes("ledger-applied"));

  const notRestored = fixture();
  notRestored.noSnapshot();
  notRestored.setPullError(new Error("offline"));
  assert.deepEqual((await notRestored.recovery.recoverAllVaults()).recovered, []);
  notRestored.meta.set("onboarding_step", "done");
  notRestored.meta.set("restore_skipped_for_account_account-a", "1");
  notRestored.setListing(roster);
  await notRestored.recovery.findMissingVaults(notRestored.session(), roster);
  assert.ok(!notRestored.meta.get(pendingKey));
  assert.equal(await notRestored.recovery.findMissingVaults(notRestored.session()), null);
  await notRestored.recovery.retryPendingVaultRecovery(notRestored.session());
  assert.deepEqual(notRestored.pulled, ["vault-a"], "Start fresh does not queue a cloud restore");

  const waiting = fixture();
  waiting.meta.set("onboarding_step", "done");
  waiting.setWaiting(true);
  const incomplete = await waiting.recovery.recoverAllVaults();
  assert.deepEqual(incomplete.recovered, []);
  assert.equal(incomplete.activeVaultId, null);
  assert.equal(waiting.meta.get("vault_restore:vault-a"), "applying");
  waiting.knownBooks.add("vault-a");
  assert.equal(waiting.meta.get(pendingKey), "vault-a");
  assert.equal(await waiting.recovery.retryPendingVaultRecovery(waiting.session()), false);
  assert.equal(waiting.meta.get(pendingKey), "vault-a");
  waiting.setWaiting(false);
  assert.equal(await waiting.recovery.retryPendingVaultRecovery(waiting.session()), true);
  assert.equal(waiting.meta.has("vault_restore:vault-a"), false);
  assert.equal(waiting.meta.get(pendingKey), "");

  const withdrawn = fixture();
  withdrawn.meta.set("onboarding_step", "done");
  withdrawn.meta.set(pendingKey, "removed,archived");
  withdrawn.setListing([{ ...firstBook, vault_id: "archived", archived_at_ms: 2 }]);
  await withdrawn.recovery.retryPendingVaultRecovery(withdrawn.session());
  assert.deepEqual(withdrawn.pulled, [], "only active server memberships can be retried");
  assert.equal(withdrawn.meta.get(pendingKey), "");

  const differentUser = fixture();
  differentUser.meta.set("onboarding_step", "done");
  differentUser.meta.set(pendingKey, "vault-a");
  differentUser.switchAccount();
  await differentUser.recovery.retryPendingVaultRecovery(differentUser.session());
  assert.deepEqual(differentUser.calls, [], "another account cannot inherit pending restores");
  assert.equal(differentUser.meta.get(pendingKey), "vault-a");

  const personal = fixture();
  const marker = "personal_backup_joined_recovery_account";
  personal.meta.set(marker, "account-a");
  personal.meta.set("active_vault_id", "owned");
  personal.setListing([
    { vault_id: "owned", name: "Owned", role: "owner", archived_at_ms: null, created_at_ms: 1 },
    { vault_id: "joined", name: "Joined", role: "manager", archived_at_ms: null, created_at_ms: 2 },
  ]);
  personal.setPullError(new Error("temporary connection loss"));
  await personal.recovery.recoverPersonalBackupMemberships(personal.session());
  assert.equal(personal.meta.get(marker), "account-a", "failed joined recovery retries later");
  personal.setPullError(null);
  await personal.recovery.recoverPersonalBackupMemberships(personal.session());
  assert.deepEqual(personal.pulled, ["joined", "joined"]);
  assert.ok(!personal.calls.includes("snapshot"), "existing ZIP and global contacts stay intact");
  assert.equal(personal.meta.get("active_vault_id"), "owned");
  assert.equal(personal.meta.get(marker), "", "successful joined recovery clears its retry marker");

  for (const stage of ["list", "snapshot", "tabs"] as const) {
    const f = fixture(),
      gate = deferred<any>();
    if (stage === "list") f.setListingGate(gate.promise);
    if (stage === "snapshot") f.setSnapshotGate(gate.promise);
    if (stage === "tabs") f.setTabsGate(gate.promise);
    const restore = f.recovery.recoverAllVaults();
    for (let i = 0; i < 10 && !f.calls.includes(stage); i++) await settleUI();
    assert.ok(f.calls.includes(stage), `recovery reached ${stage}`);
    const before = [...f.writes];
    f.switchAccount();
    gate.resolve(
      stage === "list" ? [{ vault_id: "vault-a" }] : stage === "snapshot" ? f.snapshot : undefined,
    );
    await assert.rejects(restore, f.SessionChangedError);
    assert.deepEqual(
      f.writes,
      before,
      `no old-account local writes occur after ${stage} completes`,
    );
  }

  const snapshot = fixture(),
    old = snapshot.session();
  snapshot.switchAccount();
  await assert.rejects(
    snapshot.restore.restoreFromSnapshot(snapshot.snapshot, { session: old }),
    snapshot.SessionChangedError,
  );
  assert.deepEqual(
    snapshot.writes,
    [],
    "snapshot rejects before its projection/ingest/cursor writes",
  );

  const joined = fixture(),
    joinedGate = deferred<any>();
  joined.setSnapshotGate(joinedGate.promise);
  const pendingJoin = joined.recovery.recoverJoinedVault("vault-a");
  for (let i = 0; i < 10 && !joined.calls.includes("snapshot"); i++) await settleUI();
  const joinedBefore = [...joined.writes];
  joined.switchAccount();
  joinedGate.resolve(null);
  await assert.rejects(pendingJoin, joined.SessionChangedError);
  assert.deepEqual(
    joined.writes,
    joinedBefore,
    "joined-vault bare fallback cannot bypass the account guard",
  );

  // A mandatory first restore has created the self row, and the first page
  // was committed before the network died. Relaunch sees only durable state.
  const interrupted = fixture();
  interrupted.meta.set("onboarding_restore_account", "account-a");
  interrupted.setListing([{ ...firstBook, role: "owner" }]);
  interrupted.noSnapshot();
  let pages = 0;
  interrupted.setPull(pullFixture(interrupted, async () => {
    if (++pages === 2) throw new Error("offline");
    const first = page([{ event_id: "customer", server_seq: 4 }]);
    return { ...first, json: async () => ({ ...(await first.json()), has_more: true }) };
  }).pullEvents);
  const broken = await interrupted.recovery.recoverAllVaults({ requireComplete: true });
  assert.equal(pages, 2);
  assert.ok(interrupted.writes.includes("ingest:1") && interrupted.writes.includes("cursor"));
  assert.deepEqual(broken.recovered, []);
  assert.equal(broken.activeVaultId, null);
  assert.equal(interrupted.writes.includes("active-cache"), false);
  const disk = new Map(interrupted.meta);
  assert.equal(disk.get("vault_restore:vault-a"), "downloading");
  assert.equal(disk.has("active_vault_id") || disk.has("default_vault_id"), false);
  assert.equal(pickInitialRoute({
    accountId: "account-a", hasOnboarded: true, onboardingStep: "auth",
    restoreAccountId: disk.get("onboarding_restore_account"), deviceIsPersian: false,
  }), "onboarding/restore");

  const normalPull = fixture();
  const responsePage = page([{ event_id: "event", server_seq: 4 }]);
  await pullFixture(normalPull, Promise.resolve(responsePage)).pullEvents(
    "vault-a",
    normalPull.session(),
  );
  assert.ok(
    normalPull.writes.includes("ingest:1") &&
      normalPull.writes.includes("cursor") &&
      normalPull.writes.includes("sweep"),
  );
  for (const status of [200, 403]) {
    const f = fixture(),
      response = deferred<any>();
    const pending = pullFixture(f, response.promise).pullEvents("vault-a", f.session());
    for (let pass = 0; pass < 10 && !f.calls.includes("page"); pass++) await settleUI();
    assert.ok(f.calls.includes("page"));
    f.switchAccount();
    response.resolve(
      status === 200
        ? page([{ event_id: "old-event", server_seq: 4 }])
        : {
            status: 403,
            ok: false,
            json: async () => ({ error_code: "not_member" }),
            headers: { get: () => null },
          },
    );
    await assert.rejects(pending, f.SessionChangedError);
    assert.deepEqual(f.writes, [], "late page or membership refusal cannot mutate the new account");
  }

  const bound = fixture();
  await witnessFixture(bound, Promise.resolve(witness)).emitWitnessedSelfAdmission("vault-a", {
    session: bound.session(),
  });
  assert.ok(bound.writes.includes("device-append"));
  const changed = fixture(),
    witnessGate = deferred<any>();
  const lateBind = witnessFixture(changed, witnessGate.promise).emitWitnessedSelfAdmission(
    "vault-a",
    { session: changed.session() },
  );
  for (let pass = 0; pass < 5 && !changed.calls.includes("witness"); pass++) await settleUI();
  assert.ok(changed.calls.includes("witness"));
  changed.switchAccount();
  witnessGate.resolve(witness);
  await assert.rejects(lateBind, changed.SessionChangedError);
  assert.deepEqual(changed.writes, [], "old witness cannot admit the new account or device");

  const boundTab = {
    vault_id: "vault-a",
    relationship_id: "person-a",
    role: "a",
    tab: {
      id: "tab-a",
      rev: 5,
      closed_at_ms: null,
      closed_reason: null,
    },
  };
  const currentLink = {
    tab_id: "tab-a",
    vault_id: "vault-a",
    relationship_id: "person-a",
    role: "a",
    rev: 5,
    closed_at: null,
    closed_reason: null,
    last_synced_at: 5,
  };
  const complete = fixture();
  complete.setMine([boundTab]);
  complete.setLink("tab-a", currentLink);
  const completed = await complete.recovery.recoverAllVaults({ requireComplete: true });
  assert.deepEqual(completed.failed, []);
  assert.ok(
    complete.calls.includes("mine"),
    "strict completion re-reads server revisions after the sweep",
  );
  const bestEffort = fixture();
  bestEffort.setPullError(new Error("offline"));
  const ordinary = await bestEffort.recovery.recoverAllVaults();
  assert.deepEqual(ordinary.recovered, []);
  assert.equal(bestEffort.meta.get("vault_restore:vault-a"), "downloading");
  const interruptedJoin = fixture();
  interruptedJoin.noSnapshot();
  interruptedJoin.setPullError(new Error("page two failed"));
  assert.equal(await interruptedJoin.recovery.recoverJoinedVault("vault-a"), false);
  assert.equal(interruptedJoin.meta.get("vault_restore:vault-a"), "downloading");
  interruptedJoin.setPullError(null);
  assert.equal(await interruptedJoin.recovery.recoverJoinedVault("vault-a"), true);
  assert.equal(interruptedJoin.meta.has("vault_restore:vault-a"), false);

  const discovery = fixture();
  discovery.meta.set("onboarding_step", "done");
  discovery.setMine([boundTab]);
  assert.deepEqual((await discovery.recovery.recoverAllVaults()).recovered, []);
  assert.equal(discovery.meta.get("vault_restore:vault-a"), "downloading");
  assert.equal(discovery.meta.get(pendingKey), "vault-a");
  discovery.knownBooks.add("vault-a");
  discovery.setLink("tab-a", currentLink);
  assert.equal(await discovery.recovery.retryPendingVaultRecovery(discovery.session()), true);
  assert.equal(discovery.meta.has("vault_restore:vault-a"), false);
  assert.equal(discovery.meta.get(pendingKey), "");
  const strictPull = fixture();
  strictPull.setPullError(new Error("offline"));
  const notPulled = await strictPull.recovery.recoverAllVaults({ requireComplete: true });
  assert.deepEqual(notPulled.recovered, []);
  assert.equal(notPulled.failed[0].vaultId, "vault-a");
  for (const fault of [
    "missing-link",
    "missing-person",
    "stale-rev",
    "wrong-person",
    "wrong-vault",
    "wrong-role",
    "never-pulled",
    "closed",
    "close-reason",
    "api-failed",
  ]) {
    const f = fixture();
    f.setMine([boundTab]);
    let link: any = { ...currentLink };
    if (fault === "missing-person") f.missingRelationship();
    if (fault === "stale-rev") link.rev = 4;
    if (fault === "wrong-person") link.relationship_id = "other-person";
    if (fault === "wrong-vault") link.vault_id = "other-vault";
    if (fault === "wrong-role") link.role = "b";
    if (fault === "never-pulled") link.last_synced_at = null;
    if (fault === "closed") link.closed_at = 10;
    if (fault === "close-reason") link.closed_reason = "account_deleted";
    if (fault === "api-failed") f.setMineError(new Error("network"));
    if (fault !== "missing-link") f.setLink("tab-a", link);
    const unfinished = await f.recovery.recoverAllVaults({ requireComplete: true });
    assert.ok(
      unfinished.failed.some((failure: any) => failure.vaultId === "*tabs*"),
      `${fault} leaves deletion recovery retryable`,
    );
  }
  const irrelevant = fixture();
  irrelevant.setMine([
    { ...boundTab, vault_id: "archived-vault" },
    { ...boundTab, relationship_id: null },
  ]);
  assert.deepEqual(
    (await irrelevant.recovery.recoverAllVaults({ requireComplete: true })).failed,
    [],
    "archived/unbound tabs do not create impossible restore requirements",
  );
  const timeout = fixture(),
    never = deferred<any>();
  timeout.setTabsGate(never.promise);
  const timed = timeout.recovery.recoverAllVaults({ requireComplete: true });
  for (let i = 0; i < 10 && !timeout.calls.includes("tabs"); i++) await settleUI();
  timeout.expireTabSweep();
  assert.ok(
    (await timed).failed.some((failure: any) => failure.vaultId === "*tabs*"),
    "expired shared-account budget keeps the retry marker",
  );
  const mineRace = fixture(),
    mineGate = deferred<any>();
  mineRace.setMineGate(mineGate.promise);
  const readingMine = mineRace.recovery.recoverAllVaults({ requireComplete: true });
  for (let i = 0; i < 10 && !mineRace.calls.includes("mine"); i++) await settleUI();
  const beforeMine = [...mineRace.writes];
  mineRace.switchAccount();
  mineGate.resolve({ tabs: [boundTab] });
  await assert.rejects(readingMine, mineRace.SessionChangedError);
  assert.deepEqual(mineRace.writes, beforeMine);

  const archived = {
    vault_id: "vault-a",
    name: "Archive",
    role: "owner",
    archived_at_ms: 123,
    created_at_ms: 1,
    vault_epoch: 0,
  };
  const excluded = fixture();
  excluded.setListing([archived]);
  assert.deepEqual(
    (await excluded.recovery.recoverAllVaults()).recovered,
    [],
    "ordinary restore still excludes archives",
  );
  assert.ok(!excluded.calls.includes("snapshot"));
  const archivedOwner = fixture();
  archivedOwner.setListing([archived]);
  const restoredArchive = await archivedOwner.recovery.recoverAllVaults({
    includeArchived: true,
    requireComplete: true,
  });
  assert.deepEqual(restoredArchive.failed, []);
  assert.deepEqual(restoredArchive.recovered, ["vault-a"]);
  assert.equal(
    restoredArchive.activeVaultId,
    null,
    "restored archives never become the active kaata",
  );
  assert.ok(archivedOwner.calls.includes("snapshot") && archivedOwner.calls.includes("pull"));
  assert.ok(
    archivedOwner.sqlWrites.some(
      (row) => row.sql.startsWith("UPDATE vaults SET archived_at") && row.args[0] === 123,
    ),
    "snapshot/tail restore preserves the authoritative archive timestamp",
  );
  const archivedMember = fixture();
  archivedMember.setListing([{ ...archived, role: "viewer" }]);
  archivedMember.setMine([boundTab]);
  const metadata = await archivedMember.recovery.recoverAllVaults({
    includeArchived: true,
    requireComplete: true,
  });
  assert.deepEqual(metadata.failed, []);
  assert.deepEqual(metadata.recovered, ["vault-a"]);
  assert.ok(
    !archivedMember.calls.includes("snapshot") && !archivedMember.calls.includes("pull"),
    "member archive metadata does not bypass stop-sharing access",
  );
  assert.ok(
    archivedMember.sqlWrites.some(
      (row) => row.sql.includes("INSERT OR IGNORE INTO vaults") && row.args[7] === 123,
    ),
  );
  const archivedStale = fixture();
  archivedStale.setListing([archived]);
  archivedStale.setMine([boundTab]);
  assert.ok(
    (
      await archivedStale.recovery.recoverAllVaults({
        includeArchived: true,
        requireComplete: true,
      })
    ).failed.some((failure: any) => failure.vaultId === "*tabs*"),
    "strict recovery also verifies readable archived-owner shared history",
  );
  console.log(
    "Recovery session: ordinary/seed restore, remote-boundary races, snapshot/pull/cursor and witnessed binding guards passed.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
