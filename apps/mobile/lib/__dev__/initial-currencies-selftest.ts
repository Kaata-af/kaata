// Real SQLite, signing, role gate and projection. Only native key storage,
// notification edges and the unrelated post-commit profile event are replaced.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import ts from "typescript";
import * as ed from "@noble/ed25519";
import type { SQLiteTx } from "../db-tx";
import type { LedgerEvent } from "../events";
import { buildLocalAccountId } from "../trust/account-id";
import { compileUI } from "./ui-fixture";

function fixture() {
  const sql = new Database(":memory:");
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,phone_e164 TEXT,display_name TEXT,is_local_self INTEGER,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE relationships(vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
    CREATE UNIQUE INDEX one_self ON users(is_local_self) WHERE is_local_self=1;
    CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE vaults(id TEXT PRIMARY KEY,name TEXT,currency TEXT,legacy_currency TEXT,default_entry_currency TEXT,created_at INTEGER,updated_at INTEGER,archived_at INTEGER,is_default INTEGER,account_id TEXT,registered_with_server_at INTEGER,vault_epoch INTEGER,hlc_logical INTEGER,hlc_wall_ms INTEGER,vault_trust_anchor_pubkey TEXT);
    CREATE TRIGGER initial_currency AFTER INSERT ON vaults BEGIN UPDATE vaults SET legacy_currency=NEW.currency,default_entry_currency=NEW.currency WHERE id=NEW.id; END;
    CREATE TABLE shop_profile(vault_id TEXT PRIMARY KEY,owner_name TEXT,shop_name TEXT,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE vault_settings(vault_id TEXT REFERENCES vaults(id),key TEXT,value TEXT,hlc_pms INTEGER,hlc_l INTEGER,hlc_did TEXT,updated_at INTEGER,PRIMARY KEY(vault_id,key));
    CREATE TABLE vault_members_mirror(vault_id TEXT,account_id TEXT,role TEXT,accepted_at INTEGER,revoked_at INTEGER,display_name TEXT,PRIMARY KEY(vault_id,account_id));
    CREATE TABLE event_log(event_id TEXT PRIMARY KEY,event_type TEXT,vault_id TEXT,target_id TEXT,relationship_id TEXT,hlc_physical_ms INTEGER,hlc_logical INTEGER,hlc_device_id TEXT,device_id TEXT,author_user_id_local_only TEXT NOT NULL,actor_account_id TEXT,payload_json TEXT,payload_schema INTEGER,appended_at INTEGER,server_acked_at INTEGER,rejected_at INTEGER,origin TEXT,event_sig_b64 TEXT,signer_device_pubkey TEXT,ingested_at INTEGER,applied_at INTEGER,author_seq INTEGER,quarantine_reason TEXT);
    CREATE UNIQUE INDEX author_slot ON event_log(vault_id,device_id,author_seq);
    CREATE TABLE projection_conflicts(id INTEGER PRIMARY KEY,kind TEXT,vault_id TEXT,detail_json TEXT,created_at INTEGER);
    CREATE TABLE vault_device_registry(vault_id TEXT,device_pubkey TEXT,device_id TEXT,account_id TEXT,added_at_ms INTEGER,removed_at_ms INTEGER,removed_at_l INTEGER,removed_at_did TEXT);
    CREATE TABLE vault_credentials(vault_id TEXT,device_id TEXT,account_id TEXT,device_pubkey TEXT);
    CREATE TABLE revocation_list(vault_id TEXT,device_id TEXT,lifted_at INTEGER);`);
  let account: string | null = null;
  let limited: string | null = null;
  let bindingVersion = 0;
  let cachedSelf: string | null = null;
  let cachedVault: string | null = null;
  let signerReads = 0;
  let signerFailure = false;
  let signatureCalls = 0;
  let failedSignatureCall: number | null = null;
  let refuseEnabledRole = false;
  let afterSignerRead: (() => void) | null = null;
  let notifications = 0;
  let transactions = 0;
  const tx = {
    getFirstAsync: async (query: string, ...args: unknown[]) =>
      sql.prepare(query).get(...args) ?? null,
    getAllAsync: async (query: string, ...args: unknown[]) => sql.prepare(query).all(...args),
    runAsync: async (query: string, ...args: unknown[]) => sql.prepare(query).run(...args),
    withTransactionAsync: async (work: () => Promise<void>) => {
      assert.equal(sql.inTransaction, false, "creation never nests SQLite transactions");
      transactions++;
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as SQLiteTx;
  const meta = async (_: unknown, key: string) =>
    (
      sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key) as
        | { value: string }
        | undefined
    )?.value ?? null;
  const setMeta = async (_: unknown, key: string, value: string) => {
    sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value);
  };
  const dbTx = {
    getDb: async () => tx,
    isLimitedVault: (id: string) => id === limited,
    getInstallIdSync: () => "device",
    getAccountIdSync: () => account,
    getLocalSelfUserIdSync: () => cachedSelf,
    getAppMetaInTx: meta,
    setAppMetaInTx: setMeta,
  };
  const crypto = { randomUUID, getRandomBytes: randomBytes };
  const signature = compileUI("../event-sig", {
    "expo-crypto": crypto,
    "@noble/ed25519": ed,
    "@noble/hashes/sha512": require("@noble/hashes/sha512"),
  }) as typeof import("../event-sig");
  const secret = new Uint8Array(32).fill(11);
  const pubkey = Buffer.from(ed.getPublicKey(secret)).toString("base64");
  let currentSecret = secret;
  const currentPubkey = () => Buffer.from(ed.getPublicKey(currentSecret)).toString("base64");
  class DeviceKeyUnavailableError extends Error {
    reason = "test";
  }
  const device = {
    DeviceKeyUnavailableError,
    ensureDeviceKey: async () => {},
    getDevicePubkey: currentPubkey,
    getDeviceSigner: async () => {
      assert.equal(sql.inTransaction, false, "key access precedes mint transaction");
      signerReads++;
      if (signerFailure) throw new DeviceKeyUnavailableError("key unavailable");
      afterSignerRead?.();
      return {
        pubkey_b64: currentPubkey(),
        sign: async (bytes: Uint8Array) => {
          signatureCalls++;
          if (signatureCalls === failedSignatureCall)
            throw new Error("injected second signature failure");
          return ed.sign(bytes, currentSecret);
        },
      };
    },
    isOwnDevicePubkey: async (key: string) => key === currentPubkey(),
  };
  const required = (name: string) => require(name);
  const gate = compileModule("../projection/role-gate", (name) => {
    if (name === "../db-tx") return dbTx;
    if (name === "../event-sig") return signature;
    if (name === "../events") return require("../events");
    if (name === "../tally-note-policy")
      return { readCurrentTallyNoteRole: () => assert.fail("unexpected tally note") };
    if (name === "../mesh/device-key") return device;
    if (name === "../effective-account")
      return { resolveAccountIdCandidates: async (id: string) => [id] };
    if (name === "../hlc") return require("../hlc");
    if (name === "../trust/ownership-transfer") return require("../trust/ownership-transfer");
    if (name === "../trust/admin-invite") return require("../trust/admin-invite");
    if (name === "../trust/dev-witness-key") return require("../trust/dev-witness-key");
    if (name === "../trust/chain" || name === "../trust/crypto-runtime") return {};
    throw Error(`Unexpected role import ${name}`);
  });
  const realRoleGate = gate.checkRoleForEvent;
  gate.checkRoleForEvent = (tx: SQLiteTx, event: LedgerEvent) =>
    refuseEnabledRole &&
    event.event_type === "vault_setting_set" &&
    event.payload.key === "enabled_currencies"
      ? Promise.resolve({
          ok: false,
          reason: "insufficient_role",
          current_role: "viewer",
          required_role: "manager",
        })
      : realRoleGate(tx, event);
  const roleNotifications = {
    invalidateVaultRoleCache: () => {},
    withDeferredVaultRoleNotifications: (work: () => Promise<unknown>) => work(),
  };
  const members = compileUI("../projection/vault_members", {
    "../hlc": require("../hlc"),
    "../use-vault-role": roleNotifications,
  });
  const settings = compileUI("../projection/vault_settings", {
    "../hlc": require("../hlc"),
    "../currency-settings": require("../currency-settings"),
  });
  const customRolePolicy = compileUI("../vault-custom-role-policy", {
    "./db-tx": dbTx,
    "./vault-roles": require("../vault-roles"),
  });
  const projection = compileModule("../projection", (name) => {
    if (name === "../vault-custom-role-policy") return customRolePolicy;
    if (name === "../db-tx") return dbTx;
    if (name === "../events") return require("../events");
    if (name === "../event-sig") return signature;
    if (name === "../mesh/device-key") return device;
    if (name === "../hlc") return require("../hlc");
    if (name === "./role-gate") return gate;
    if (name === "./vault_members") return members;
    if (name === "./vault_settings") return settings;
    if (name === "../use-vault-role") return roleNotifications;
    if (name === "../util/mutex") return require("../util/mutex");
    if (name === "../projection-conflicts") return { notifyProjectionConflictsChanged() {} };
    if (name === "../credit-admission")
      return {
        captureCreditMutationBaseline: async () => {},
        requiresCreditAdmission: async () => false,
      };
    if (name === "./sweep") return { scheduleSweep() {} };
    if (name === "../ledger-events")
      return {
        emitLedgerApplied() {
          assert.equal(sql.inTransaction, false);
          assert.equal(
            (
              sql
                .prepare(
                  "SELECT COUNT(*) AS n FROM vault_settings WHERE key IN ('default_entry_currency','enabled_currencies')",
                )
                .get() as { n: number }
            ).n,
            2,
            "observers only see both committed currency settings",
          );
          notifications++;
        },
      };
    if (name.startsWith("./")) return {};
    return required(name);
  }) as typeof import("../projection");
  const helper = compileUI("../vault-initial-currencies", {
    "expo-crypto": crypto,
    "./db-tx": dbTx,
    "./currency-settings": require("../currency-settings"),
    "./currency-scope": require("../currency-scope"),
    "./projection": projection,
    "./trust/account-id": { buildLocalAccountId },
  }) as typeof import("../vault-initial-currencies");
  const eventLog = compileUI("../event-log", {
    "./transaction-model": require("../transaction-model"),
    "./customer-note": require("../customer-note"),
    "expo-crypto": crypto,
    "./db-tx": dbTx,
    "./mesh/device-key": device,
    "./event-sig": signature,
    "./money": require("../money"),
    "./money-sql": require("../money-sql"),
    "./tabs/errors": require("../tabs/errors"),
    "./tabs/history": require("../tabs/history"),
    "./entry-date": require("../entry-date"),
    "./currency-scope": require("../currency-scope"),
    "./currency-settings": require("../currency-settings"),
    "./projection": projection,
  }) as typeof import("../event-log");
  const session = () => ({ accountId: account, jwt: null, bindingVersion });
  const auth = {
    captureCurrentSession: async () => session(),
    applyForUnchangedLocalSession: async (
      expected: ReturnType<typeof session>,
      work: () => Promise<unknown>,
    ) => {
      if (expected.accountId !== account || expected.bindingVersion !== bindingVersion)
        throw new Error("stale local session");
      return work();
    },
  };
  const billLinks = compileUI("../bill-link-settings", {
    "./auth": auth,
    "./bill-template": require("../bill-template"),
    "./db-tx": dbTx,
    "./event-log": eventLog,
    "./i18n": { getShareLangPref: async () => (await meta(tx, "share_lang_pref")) ?? "auto" },
    "./projection": projection,
  }) as typeof import("../bill-link-settings");
  const router = compileUI("../vault-router", {
    "./auth": auth,
    "./db-tx": dbTx,
    "./effective-account": {},
    "./event-log": eventLog,
    "./vault-api": {},
    "./ownership-transfer-readiness": {},
    "./currency-settings": require("../currency-settings"),
    "./currency-scope": require("../currency-scope"),
  }) as typeof import("../vault-router");
  const source = readFileSync(require.resolve("../db"), "utf8");
  const ast = ts.createSourceFile("db.ts", source, ts.ScriptTarget.ES2022, true);
  const declaration = ast.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === "createSelfProfile",
  )!;
  const profile: any = {};
  const bindings = {
    ...helper,
    KAATA_USE_KEY: require("../kaata-use").KAATA_USE_KEY,
    Crypto: crypto,
    getDb: async () => tx,
    getAccountIdSync: dbTx.getAccountIdSync,
    getActiveVaultId: async () => meta(tx, "active_vault_id"),
    getAppMetaInTx: meta,
    setAppMetaInTx: setMeta,
    setActiveVaultIdCache: (id: string) => {
      cachedVault = id;
    },
    refreshLocalSelfUserIdCache: async () => {
      cachedSelf =
        (
          sql.prepare("SELECT id FROM users WHERE is_local_self=1").get() as
            | { id: string }
            | undefined
        )?.id ?? null;
    },
    normalizePhone: (value: string) => value,
    appendShopProfileUpdated: async () => {},
    requestImmediateCheckIn: () => {},
    require: (name: string) => {
      assert.equal(name, "./mesh/device-key");
      return device;
    },
  };
  const js = ts.transpileModule(declaration.getText(ast), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", ...Object.keys(bindings), js)(profile, ...Object.values(bindings));
  const count = (table: string) =>
    (sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const values = () =>
    Object.fromEntries(
      (
        sql.prepare("SELECT key,value FROM vault_settings ORDER BY key").all() as {
          key: string;
          value: string;
        }[]
      ).map((row) => [row.key, row.value]),
    );
  return {
    sql,
    tx,
    pubkey,
    signature,
    projection,
    helper,
    eventLog,
    billLinks,
    router,
    session,
    limitVault: (id: string) => {
      limited = id;
    },
    addCustomer: (vault: string, id: string, name = id, phone: string | null = null) => {
      sql
        .prepare("INSERT OR IGNORE INTO users(id,display_name,phone_e164) VALUES(?,?,?)")
        .run(id, name, phone);
      sql.prepare("INSERT INTO relationships VALUES(?,?,NULL)").run(vault, id);
    },
    create: profile.createSelfProfile as typeof import("../db").createSelfProfile,
    count,
    values,
    counts: () => ({ signerReads, transactions, notifications, cachedSelf, cachedVault }),
    account: (id: string | null) => {
      account = id;
      bindingVersion++;
    },
    failSigner: () => {
      signerFailure = true;
    },
    refuseEnabledRole: (value: boolean) => {
      refuseEnabledRole = value;
    },
    failSecondSignature: (value: boolean) => {
      failedSignatureCall = value ? signatureCalls + 2 : null;
    },
    usePairedSigner: () => {
      currentSecret = new Uint8Array(32).fill(22);
    },
    afterSigner: (work: (() => void) | null) => {
      afterSignerRead = work;
    },
  };
}

function compileModule(path: string, required: (name: string) => unknown): any {
  const exports = {};
  const js = ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", js)(required, exports);
  return exports;
}

function currencyReader(dbTx: { getDb: () => Promise<unknown> }, historical: string[] = []) {
  return compileUI("../currency", {
    "./db": {
      getAppMeta: async () => null,
      setAppMeta: async () => {},
      listLedgerCurrencies: async () => historical,
    },
    "./db-tx": dbTx,
    "./i18n": { getLocale: () => "en" },
    "./bidi": require("../bidi"),
    react: {},
    "./currency-scope": require("../currency-scope"),
    "./currency-settings": require("../currency-settings"),
    "./currency-catalog": require("../currency-catalog"),
  }) as typeof import("../currency");
}

async function main() {
  await billLinkSettings();
  await billMessageSettings();
  await customerBillLanguages();
  await atomicCurrencySettings();
  await snapshotCurrencyRecovery();
  {
    const f = fixture();
    for (const currencies of [[], ["USD"], ["AFN", "AFN"], ["AFN", "usd"]]) {
      await assert.rejects(f.create("Owner", "Shop", null, "AFN", currencies));
      assert.equal(f.count("users"), 0);
      assert.equal(f.count("vaults"), 0);
    }
    assert.equal(f.counts().signerReads, 0, "invalid draft fails before key preparation");
    assert.equal(f.counts().transactions, 0);
    await f.create("Owner", "Shop", null, "AFN", ["USD", "AFN", "AUM"], "hawala");
    const layout = f.sql.prepare("SELECT value FROM app_meta WHERE key='kaata_use'");
    assert.equal((layout.get() as { value: string }).value, "hawala");
    assert.equal(f.counts().transactions, 1);
    assert.equal(f.counts().notifications, 1);
    assert.equal(f.count("vaults"), 1);
    assert.equal(f.count("users"), 1);
    assert.deepEqual(f.values(), {
      default_entry_currency: "AFN",
      enabled_currencies: '["USD","AFN","AUM"]',
    });
    const saved = f.sql.prepare("SELECT * FROM event_log ORDER BY author_seq").all() as any[];
    assert.deepEqual(
      saved.map((row) => row.event_type),
      ["vault_member_added", "vault_setting_set", "vault_setting_set"],
    );
    assert.equal(JSON.parse(saved[0].payload_json).account_id, buildLocalAccountId(f.pubkey));
    assert.ok(
      saved.every(
        (row) =>
          row.event_sig_b64 &&
          row.signer_device_pubkey === f.pubkey &&
          row.applied_at &&
          row.server_acked_at == null,
      ),
    );
    assert.ok(saved.every((row) => row.author_user_id_local_only === f.counts().cachedSelf));
    const events = saved.map(
      (row): LedgerEvent => ({
        event_id: row.event_id,
        event_type: row.event_type,
        vault_id: row.vault_id,
        target_id: row.target_id,
        relationship_id: null,
        hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
        device_id: row.device_id,
        author_user_id_local_only: "", // Device-local author IDs never cross the wire.
        actor_account_id: row.actor_account_id,
        payload_schema: row.payload_schema,
        payload: JSON.parse(row.payload_json),
        appended_at: row.appended_at,
        server_acked_at: null,
        rejected_at: null,
        origin: "remote",
        event_sig_b64: row.event_sig_b64,
        signer_device_pubkey: row.signer_device_pubkey,
        author_seq: row.author_seq,
      }),
    );
    f.sql.exec(
      "DELETE FROM event_log; DELETE FROM vault_settings; DELETE FROM vault_device_registry; DELETE FROM vault_members_mirror; DELETE FROM app_meta WHERE key='hlc_last'; UPDATE vaults SET default_entry_currency='USD';",
    );
    for (const event of events)
      assert.equal(
        (await f.projection.applyEvent(event, { origin: "remote" })).applied,
        true,
        "signed genesis-first history replays through actual peer role gate",
      );
    assert.deepEqual(f.values(), {
      default_entry_currency: "AFN",
      enabled_currencies: '["USD","AFN","AUM"]',
    });
    assert.equal(
      (f.sql.prepare("SELECT default_entry_currency FROM vaults").get() as any)
        .default_entry_currency,
      "AFN",
    );
    const before = f.values();
    await f.create("Renamed Owner", "Ignored Shop", null, "USD", ["USD"]);
    assert.equal((layout.get() as { value: string }).value, "hawala");
    assert.equal(f.count("vaults"), 1);
    assert.deepEqual(
      f.values(),
      before,
      "existing book settings are never overwritten by onboarding rerun",
    );
    f.sql.close();
  }
  {
    const f = fixture();
    f.account("account-owner");
    await f.create("Owner", "New", null, "USD");
    assert.equal(
      f.values().enabled_currencies,
      '["USD"]',
      "old four-argument callers keep a single default",
    );
    const genesis = JSON.parse(
      (
        f.sql
          .prepare("SELECT payload_json FROM event_log WHERE event_type='vault_member_added'")
          .get() as any
      ).payload_json,
    );
    assert.equal(genesis.account_id, "account-owner");
    f.sql.close();
  }
  {
    const f = fixture();
    f.account("account-owner");
    const selected = ["AFN", "USD", "IRT"];
    await f.create("Owner", "Shop", null, "USD", selected);
    const id = f.counts().cachedVault;
    assert.ok(id);
    const data = f.sql.serialize();
    f.sql.close();
    const reopened = new Database(data);
    try {
      const currency = currencyReader({
        getDb: async () => ({
          getFirstAsync: async (query: string, ...args: unknown[]) =>
            reopened.prepare(query).get(...args) ?? null,
        }),
      });
      assert.equal(await currency.getDefaultEntryCurrency(id), "USD");
      assert.deepEqual(await currency.getEnabledCurrencies(id), selected);
    } finally {
      reopened.close();
    }
  }
  for (const failure of ["setting", "signer", "account"] as const) {
    const f = fixture();
    if (failure === "setting")
      f.sql.exec(
        "CREATE TRIGGER deny_enabled BEFORE INSERT ON vault_settings WHEN NEW.key='enabled_currencies' BEGIN SELECT RAISE(ABORT,'injected setting failure'); END;",
      );
    if (failure === "signer") f.failSigner();
    if (failure === "account") f.afterSigner(() => f.account("different-account"));
    await assert.rejects(
      f.create("Owner", "Failing Shop", null, "AFN", ["AFN", "USD"], "personal"),
    );
    for (const table of [
      "users",
      "vaults",
      "shop_profile",
      "vault_settings",
      "event_log",
      "vault_members_mirror",
      "vault_device_registry",
      "app_meta",
    ])
      assert.equal(f.count(table), 0, `${failure} failure rolls back ${table}`);
    assert.equal(f.counts().cachedVault, null);
    assert.equal(f.counts().cachedSelf, null);
    assert.equal(f.counts().notifications, 0);
    f.sql.close();
  }
  {
    const f = fixture();
    await f.create("Self Only", "");
    assert.equal(f.count("users"), 1);
    assert.equal(f.count("vaults"), 0, "identity-only creation still mints no book/settings");
    assert.equal(f.count("event_log"), 0);
    const choices = ["AUD", "USD"];
    f.afterSigner(() => choices.push("EUR"));
    await f.helper.createVaultWithCurrencies(
      {
        vaultId: "later-book",
        currency: "AUD",
        enabledCurrencies: choices,
        expectedSignerPubkey: f.pubkey,
        accountId: null,
      },
      async (tx) => {
        await tx.runAsync(
          `INSERT INTO vaults(id,name,currency,created_at,updated_at,vault_epoch,hlc_logical,hlc_wall_ms,vault_trust_anchor_pubkey)
           VALUES('later-book','Later book','AUD',1,1,0,0,0,?)`,
          f.pubkey,
        );
        await tx.runAsync("INSERT INTO app_meta VALUES('active_vault_id','later-book')");
      },
    );
    assert.equal(
      f.values().enabled_currencies,
      '["AUD","USD"]',
      "the committed draft is copied before asynchronous key access",
    );
    assert.equal(f.values().default_entry_currency, "AUD");
    const before = f.values();
    let initializedAgain = false;
    await assert.rejects(
      f.helper.createVaultWithCurrencies(
        { vaultId: "later-book", currency: "USD", expectedSignerPubkey: f.pubkey },
        async () => {
          initializedAgain = true;
        },
      ),
      /already exists/,
    );
    assert.equal(initializedAgain, false);
    assert.deepEqual(f.values(), before, "a duplicate mint cannot overwrite an existing book");
    assert.equal(f.count("event_log"), 3);
    f.sql.close();
  }
  console.log(
    "initial-currencies: atomic mint, signed genesis-first replay, local/signed-in defaults, validation, rollback and existing-book preservation passed",
  );
}

async function billMessageSettings() {
  const f = fixture();
  try {
    await f.create("Owner", "Message settings", null, "AFN");
    const vaultId = (f.sql.prepare("SELECT id FROM vaults").get() as { id: string }).id;
    const { getBillPreferences, getBillLanguage, changeBillLanguage, changeBillMessage } =
      f.billLinks;
    const originalEvents = f.count("event_log");
    f.sql.prepare("INSERT INTO app_meta VALUES('share_lang_pref','ps')").run();
    assert.deepEqual(await getBillPreferences(vaultId), { language: "ps", messages: {} });
    assert.equal(f.count("event_log"), originalEvents, "reading old settings signs nothing");

    const signerReads = f.counts().signerReads;
    await assert.rejects(changeBillLanguage(vaultId, "xx" as "en"), /Invalid/);
    await assert.rejects(changeBillMessage(vaultId, "ask" as "en", "hi"), /Invalid/);
    for (const text of ["🙂".repeat(1001), "a\u0000b", "\uD800"])
      await assert.rejects(changeBillMessage(vaultId, "en", text), /Invalid/);
    assert.equal(f.counts().signerReads, signerReads, "invalid input never reaches signing");

    await changeBillLanguage(vaultId, "auto");
    assert.equal(await getBillLanguage(vaultId), "auto", "explicit auto overrides legacy ps");
    await changeBillLanguage(vaultId, "ask");
    const first = "Hello {name}\n\n{balances}";
    await changeBillMessage(vaultId, "en", " " + first + " ", { previous: "" });
    await changeBillMessage(vaultId, "fa", "سلام");
    const maxLength = "🙂".repeat(1000);
    await changeBillMessage(vaultId, "ps", maxLength);
    assert.deepEqual(await getBillPreferences(vaultId), {
      language: "ask",
      messages: { en: first, fa: "سلام", ps: maxLength },
    });
    assert.deepEqual(
      await getBillPreferences("other-book"),
      { language: "ps", messages: {} },
      "a Kaata edit never changes another book or the legacy language",
    );

    await changeBillMessage(vaultId, "en", "newer", { previous: first });
    const before = f.count("event_log");
    for (const text of ["outdated", ""])
      await assert.rejects(
        changeBillMessage(vaultId, "en", text, { previous: first }),
        /bill_message_changed/,
      );
    await assert.rejects(
      changeBillMessage(vaultId, "en", "stale", { previous: "" }),
      /bill_message_changed/,
    );
    assert.equal(f.count("event_log"), before, "stale saves and resets add no events");
    await changeBillMessage(vaultId, "en", "", { previous: "newer" });
    await changeBillMessage(vaultId, "ps", " \n ");
    assert.equal(f.values().bill_message_en, "", "reset is retained for offline peers");
    assert.deepEqual(await getBillPreferences(vaultId), {
      language: "ask",
      messages: { fa: "سلام" },
    });

    f.sql.prepare("UPDATE vault_settings SET value='bogus' WHERE key='bill_language'").run();
    f.sql
      .prepare("UPDATE vault_settings SET value=? WHERE key='bill_message_fa'")
      .run(maxLength + "x");
    assert.deepEqual(
      await getBillPreferences(vaultId),
      { language: "ps", messages: {} },
      "invalid stored choices fall back to usable defaults",
    );
  } finally {
    f.sql.close();
  }
}

async function customerBillLanguages() {
  const f = fixture();
  try {
    await f.create("Owner", "Customer languages", null, "AFN");
    const vault = (f.sql.prepare("SELECT id FROM vaults").get() as { id: string }).id;
    const { getBillCustomers, getBillPreferences, changeBillLanguage, changeCustomerBillLanguage } =
      f.billLinks;
    const first = randomUUID();
    const second = "legacy_b-2";
    f.addCustomer(vault, first, "Sam", "+123");
    f.addCustomer(vault, first);
    f.addCustomer(vault, second, "Abid");
    f.addCustomer("other", first);
    f.addCustomer("other", "other-only");
    f.sql.exec("INSERT INTO vaults(id) VALUES('other')");
    f.sql.exec("INSERT INTO app_meta VALUES('share_lang_pref','ps')");
    await f.billLinks.changeBillMessage(vault, "fa", "سلام");
    assert.deepEqual(await getBillCustomers(vault), [
      { id: second, name: "Abid", phone: null, language: "default" },
      { id: first, name: "Sam", phone: "+123", language: "default" },
    ]);
    await changeCustomerBillLanguage(vault, first, "fa", { previous: "default" });
    assert.equal((await getBillCustomers(vault))[0].id, first, "saved choices appear first on open");
    assert.deepEqual(await getBillPreferences(vault, first), {
      language: "fa",
      messages: { fa: "سلام" },
    });
    assert.equal((await getBillPreferences(vault, second)).language, "ps");
    assert.equal((await getBillPreferences("other", first)).language, "ps");
    await changeBillLanguage(vault, "en");
    await changeCustomerBillLanguage(vault, second, "ask");
    assert.equal((await getBillPreferences(vault, first)).language, "fa");
    assert.equal((await getBillPreferences(vault, second)).language, "ask");
    assert.equal((await getBillPreferences(vault)).language, "en");
    assert.deepEqual(
      (await getBillCustomers(vault)).map((row) => row.language),
      ["ask", "fa"],
    );
    await changeCustomerBillLanguage(vault, first, "default", { previous: "fa" });
    assert.equal(f.values()[`bill_language:${first}`], "default");
    assert.equal((await getBillPreferences(vault, first)).language, "en");
    await changeBillLanguage(vault, "ask");
    assert.equal((await getBillPreferences(vault, first)).language, "ask");
    f.sql
      .prepare("UPDATE vault_settings SET value='auto' WHERE key=?")
      .run(`bill_language:${first}`);
    assert.equal((await getBillPreferences(vault, first)).language, "ask");
    const before = f.count("event_log");
    for (const id of ["", "bad:key", "invalid\n", "x".repeat(65)])
      await assert.rejects(changeCustomerBillLanguage(vault, id, "en"), /Invalid/);
    await assert.rejects(changeCustomerBillLanguage(vault, first, "auto" as "en"), /Invalid/);
    await assert.rejects(
      changeCustomerBillLanguage(vault, "other-only", "fa"),
      /bill_customer_missing/,
    );
    await assert.rejects(
      changeCustomerBillLanguage(vault, second, "default", { previous: "en" }),
      /bill_customer_language_changed/,
    );
    f.afterSigner(() => {
      f.sql.prepare("UPDATE relationships SET archived_at=1 WHERE user_b_id=?").run(second);
    });
    await assert.rejects(changeCustomerBillLanguage(vault, second, "ps"), /bill_customer_missing/);
    f.afterSigner(null);
    assert.deepEqual(
      (await getBillCustomers(vault)).map((row) => row.id),
      [first],
    );
    f.limitVault(vault);
    assert.deepEqual(await getBillCustomers(vault), []);
    assert.deepEqual(await getBillPreferences(vault), { language: "auto", messages: {} });
    assert.equal(await f.billLinks.getBillLinksEnabled(vault), false);
    await assert.rejects(getBillPreferences(vault, first), /limited_vault/);
    await assert.rejects(changeCustomerBillLanguage(vault, first, "en"), /limited_vault/);
    assert.equal(f.count("event_log"), before, "stale or invalid edits cannot publish changes");
  } finally {
    f.sql.close();
  }
  console.log("PASS per-customer bill language, Kaata defaults, reset, stale edits and access");
}

async function billLinkSettings() {
  const f = fixture();
  try {
    await f.create("Owner", "Sharing preference", null, "AFN", ["AFN", "USD"]);
    const vaultId = (f.sql.prepare("SELECT id FROM vaults").get() as { id: string }).id;
    assert.equal(await f.billLinks.getBillLinksEnabled(vaultId), true, "old books default ON");
    const raw = (value: string) =>
      f.sql
        .prepare(
          "INSERT OR REPLACE INTO vault_settings(vault_id,key,value,hlc_pms,hlc_l,hlc_did,updated_at) VALUES(?,'share_bill_links',?,1,0,'old',1)",
        )
        .run(vaultId, value);
    for (const value of ["", "False", "0", "null", '"false"', "corrupt"]) {
      raw(value);
      assert.equal(await f.billLinks.getBillLinksEnabled(vaultId), true, value);
    }
    raw("false");
    assert.equal(await f.billLinks.getBillLinksEnabled(vaultId), false);
    assert.equal(
      await f.billLinks.getBillLinksEnabled("other-book"),
      true,
      "the preference is scoped to one Kaata",
    );
    f.sql.prepare("DELETE FROM vault_settings WHERE key='share_bill_links'").run();

    const originalVault = f.sql.prepare("SELECT * FROM vaults").get();
    await f.billLinks.changeBillLinksEnabled(vaultId, false, { session: f.session() });
    assert.equal(await f.billLinks.getBillLinksEnabled(vaultId), false);
    let transactionReady!: () => void;
    let releaseTransaction!: () => void;
    const ready = new Promise<void>((resolve) => {
      transactionReady = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    const pendingWrite = f.projection.applyEventMutex.runExclusive(async () => {
      await f.tx.withTransactionAsync(async () => {
        await f.tx.runAsync(
          "UPDATE vault_settings SET value='true' WHERE vault_id=? AND key='share_bill_links'",
          vaultId,
        );
        transactionReady();
        await release;
        throw new Error("rollback pending bill preference");
      });
    });
    const rolledBack = assert.rejects(pendingWrite, /rollback pending bill preference/);
    await ready;
    let readCompleted = false;
    const pendingRead = f.billLinks.getBillLinksEnabled(vaultId).then((value) => {
      readCompleted = true;
      return value;
    });
    let readWaited = false;
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      readWaited = !readCompleted;
    } finally {
      releaseTransaction();
    }
    await rolledBack;
    const committedValue = await pendingRead;
    assert.equal(readWaited, true, "a send waits for a committed preference");
    assert.equal(
      committedValue,
      false,
      "getter observes the saved OFF after pending projection rolls back",
    );
    const saved = f.sql
      .prepare(
        "SELECT * FROM event_log WHERE event_type='vault_setting_set' ORDER BY author_seq DESC LIMIT 1",
      )
      .get() as any;
    const event = {
      event_id: saved.event_id,
      event_type: saved.event_type,
      vault_id: saved.vault_id,
      target_id: saved.target_id,
      relationship_id: saved.relationship_id,
      hlc: { pms: saved.hlc_physical_ms, l: saved.hlc_logical, did: saved.hlc_device_id },
      device_id: saved.device_id,
      actor_account_id: saved.actor_account_id,
      payload_schema: saved.payload_schema,
      payload: JSON.parse(saved.payload_json),
      author_seq: saved.author_seq,
    } as LedgerEvent;
    assert.deepEqual(event.payload, { key: "share_bill_links", value: "false" });
    assert.deepEqual(
      f.signature.verifyEventSignature(event, saved.event_sig_b64, saved.signer_device_pubkey),
      { valid: true },
    );
    assert.deepEqual(
      f.sql.prepare("SELECT * FROM vaults").get(),
      originalVault,
      "sharing choice does not alter vault currency or financial metadata",
    );
    assert.equal(f.values().enabled_currencies, '["AFN","USD"]');
    await f.billLinks.changeBillLinksEnabled(vaultId, true);
    assert.equal(await f.billLinks.getBillLinksEnabled(vaultId), true);
    const state = () => ({
      settings: f.values(),
      events: f.sql.prepare("SELECT * FROM event_log ORDER BY author_seq").all(),
      meta: f.sql.prepare("SELECT * FROM app_meta ORDER BY key").all(),
    });
    const before = state();
    const signerReads = f.counts().signerReads;
    await assert.rejects(
      f.billLinks.changeBillLinksEnabled(vaultId, "false" as unknown as boolean),
      /Invalid/,
    );
    await assert.rejects(f.billLinks.changeBillLinksEnabled("", false), /Invalid/);
    await assert.rejects(
      f.billLinks.changeBillLinksEnabled(vaultId, false, { shouldContinue: () => false }),
      /scope/,
    );
    assert.equal(
      f.counts().signerReads,
      signerReads,
      "invalid/stale consent is refused before key access",
    );
    let current = true;
    f.afterSigner(() => {
      current = false;
    });
    await assert.rejects(
      f.billLinks.changeBillLinksEnabled(vaultId, false, { shouldContinue: () => current }),
      /scope/,
    );
    f.afterSigner(null);
    const stale = f.session();
    f.account("different-account");
    f.account(null);
    await assert.rejects(
      f.billLinks.changeBillLinksEnabled(vaultId, false, { session: stale }),
      /stale local session/,
    );
    await assert.rejects(
      f.billLinks.changeBillLinksEnabled("missing-book", false),
      /no longer exists/,
    );
    assert.deepEqual(
      state(),
      before,
      "lost scope/session or missing Kaata leaves no signed setting/event/HLC changes",
    );

    f.sql.exec(
      "CREATE TRIGGER fail_bill_choice BEFORE INSERT ON vault_settings WHEN NEW.key='share_bill_links' BEGIN SELECT RAISE(ABORT,'injected preference storage failure'); END;",
    );
    await assert.rejects(f.billLinks.changeBillLinksEnabled(vaultId, false), /injected/);
    f.sql.exec("DROP TRIGGER fail_bill_choice");
    assert.deepEqual(
      state(),
      before,
      "write failure rolls back the signed preference and event together",
    );
    f.failSigner();
    await assert.rejects(f.billLinks.changeBillLinksEnabled(vaultId, false));
    assert.deepEqual(state(), before, "missing signer cannot make an unsigned preference");
  } finally {
    f.sql.close();
  }
  for (const role of ["manager", "editor", "viewer"] as const) {
    const f = fixture();
    try {
      await f.create("Owner", "Role check", null, "AFN");
      const vaultId = (f.sql.prepare("SELECT id FROM vaults").get() as { id: string }).id;
      f.addCustomer(vaultId, "customer");
      await f.eventLog.appendVaultMemberAdded({
        targetVaultId: vaultId,
        accountId: "paired-account",
        role,
      });
      f.usePairedSigner();
      f.account("paired-account");
      if (role === "manager") {
        await f.billLinks.changeBillLinksEnabled(vaultId, false);
        await f.billLinks.changeBillLanguage(vaultId, "fa");
        await f.billLinks.changeBillMessage(vaultId, "fa", "سلام");
        await f.billLinks.changeCustomerBillLanguage(vaultId, "customer", "en");
        assert.equal((await f.billLinks.getBillPreferences(vaultId, "customer")).language, "en");
        assert.deepEqual(await f.billLinks.getBillPreferences(vaultId), {
          language: "fa",
          messages: { fa: "سلام" },
        });
        assert.equal(
          await f.billLinks.getBillLinksEnabled(vaultId),
          false,
          "manager can change the preference",
        );
      } else {
        await assert.rejects(
          f.billLinks.changeBillLinksEnabled(vaultId, false),
          f.eventLog.RoleGateRejectionError,
        );
        await assert.rejects(
          f.billLinks.changeBillLanguage(vaultId, "fa"),
          f.eventLog.RoleGateRejectionError,
        );
        await assert.rejects(
          f.billLinks.changeBillMessage(vaultId, "fa", "سلام"),
          f.eventLog.RoleGateRejectionError,
        );
        await assert.rejects(
          f.billLinks.changeCustomerBillLanguage(vaultId, "customer", "en"),
          f.eventLog.RoleGateRejectionError,
        );
        assert.deepEqual(await f.billLinks.getBillPreferences(vaultId), {
          language: "auto",
          messages: {},
        });
        assert.equal(
          await f.billLinks.getBillLinksEnabled(vaultId),
          true,
          `${role} cannot change the preference`,
        );
      }
    } finally {
      f.sql.close();
    }
  }
  console.log(
    "bill-link-settings: explicit OFF, signed per-Kaata saves, manager role, rollback, scope and session guards passed",
  );
}

async function atomicCurrencySettings() {
  const f = fixture();
  try {
    await f.create("Owner", "Atomic settings", null, "AFN", ["AFN", "USD"]);
    const vaultId = (f.sql.prepare("SELECT id FROM vaults").get() as { id: string }).id;
    f.sql.exec(
      "CREATE TABLE entries(id TEXT PRIMARY KEY,currency TEXT,amount_afn REAL,created_at INTEGER); INSERT INTO entries VALUES('historical','AFN',123.45,1000);",
    );
    const state = () => ({
      vault: f.sql
        .prepare("SELECT currency,legacy_currency,default_entry_currency FROM vaults")
        .get(),
      settings: f.values(),
      events: f.sql.prepare("SELECT * FROM event_log ORDER BY author_seq").all(),
      meta: f.sql.prepare("SELECT * FROM app_meta ORDER BY key").all(),
      entries: f.sql.prepare("SELECT * FROM entries").all(),
    });
    const previous = () => ({
      enabledValue: f.values().enabled_currencies,
      defaultCurrency: f.values().default_entry_currency,
    });
    const counts = f.counts();
    const before = state();
    const result = await f.router.changeVaultCurrencySettings(
      vaultId,
      { defaultCurrency: "EUR", enabledCurrencies: ["EUR", "USD"] },
      { session: f.session(), previous: previous() },
    );
    assert.equal(result.kind, "local");
    assert.deepEqual(f.values(), {
      default_entry_currency: "EUR",
      enabled_currencies: '["EUR","USD"]',
    });
    assert.deepEqual(
      f.sql.prepare("SELECT currency,legacy_currency,default_entry_currency FROM vaults").get(),
      { currency: "AFN", legacy_currency: "AFN", default_entry_currency: "EUR" },
    );
    assert.deepEqual(
      state().entries,
      before.entries,
      "default changes never relabel historical money or dates",
    );
    assert.equal(
      f.counts().transactions,
      counts.transactions + 1,
      "both settings use exactly one transaction",
    );
    assert.equal(
      f.counts().notifications,
      counts.notifications + 1,
      "observers see one complete committed pair",
    );
    const writes = state().events.slice(-2) as any[];
    assert.deepEqual(
      writes.map((row) => JSON.parse(row.payload_json).key),
      ["default_entry_currency", "enabled_currencies"],
    );
    for (const row of writes) {
      const event = {
        event_id: row.event_id,
        event_type: row.event_type,
        vault_id: row.vault_id,
        target_id: row.target_id,
        relationship_id: row.relationship_id,
        hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
        device_id: row.device_id,
        actor_account_id: row.actor_account_id,
        payload_schema: row.payload_schema,
        payload: JSON.parse(row.payload_json),
        author_seq: row.author_seq,
      } as LedgerEvent;
      assert.deepEqual(
        f.signature.verifyEventSignature(event, row.event_sig_b64, row.signer_device_pubkey),
        { valid: true },
        "both saved settings retain authentic signatures",
      );
    }
    if (result.kind === "local") assert.equal(result.eventId, writes[1].event_id);

    const stable = state();
    const signerReads = f.counts().signerReads;
    for (const changes of [
      { defaultCurrency: "eur", enabledCurrencies: ["EUR"] },
      { defaultCurrency: "EUR", enabledCurrencies: [] },
      { defaultCurrency: "EUR", enabledCurrencies: ["USD"] },
      { defaultCurrency: "EUR", enabledCurrencies: ["EUR", "EUR"] },
      {
        defaultCurrency: "AFN",
        enabledCurrencies: require("../currency-catalog")
          .CURRENCIES.slice(0, 65)
          .map((row: any) => row.code),
      },
    ])
      await assert.rejects(f.router.changeVaultCurrencySettings(vaultId, changes));
    assert.equal(
      f.counts().signerReads,
      signerReads,
      "invalid complete drafts fail before signing",
    );
    assert.deepEqual(state(), stable);

    f.sql.exec(
      "CREATE TRIGGER reject_second_setting BEFORE INSERT ON vault_settings WHEN NEW.key='enabled_currencies' BEGIN SELECT RAISE(ABORT,'second setting failed'); END;",
    );
    const beforeRollback = state(),
      notices = f.counts().notifications;
    await assert.rejects(
      f.router.changeVaultCurrencySettings(vaultId, {
        defaultCurrency: "GBP",
        enabledCurrencies: ["GBP"],
      }),
      /second setting failed/,
    );
    assert.deepEqual(
      state(),
      beforeRollback,
      "second-setting failure rolls back default, signatures, clock, sequence and money",
    );
    assert.equal(f.counts().notifications, notices);
    f.sql.exec("DROP TRIGGER reject_second_setting");

    const enabledBaseline = previous();
    f.afterSigner(() =>
      f.sql
        .prepare(
          "UPDATE vault_settings SET value='[\"EUR\",\"GBP\"]' WHERE key='enabled_currencies'",
        )
        .run(),
    );
    await assert.rejects(
      f.router.changeVaultCurrencySettings(
        vaultId,
        { defaultCurrency: "USD", enabledCurrencies: ["USD"] },
        { previous: enabledBaseline },
      ),
      f.router.CurrencySettingsChangedError,
    );
    f.afterSigner(null);
    assert.equal(
      f.values().enabled_currencies,
      '["EUR","GBP"]',
      "a remote enabled-list edit wins over the stale draft",
    );
    assert.equal(f.count("event_log"), stable.events.length);
    const defaultBaseline = previous();
    f.afterSigner(() =>
      f.sql.exec(
        "UPDATE vault_settings SET value='GBP' WHERE key='default_entry_currency'; UPDATE vaults SET default_entry_currency='GBP';",
      ),
    );
    await assert.rejects(
      f.router.changeVaultCurrencySettings(
        vaultId,
        { defaultCurrency: "USD", enabledCurrencies: ["USD"] },
        { previous: defaultBaseline },
      ),
      f.router.CurrencySettingsChangedError,
    );
    f.afterSigner(null);
    assert.equal(f.values().default_entry_currency, "GBP", "a remote default edit also conflicts");

    const scopeState = state();
    let current = true;
    f.afterSigner(() => {
      current = false;
    });
    await assert.rejects(
      f.router.changeVaultCurrencySettings(
        vaultId,
        { defaultCurrency: "USD", enabledCurrencies: ["USD"] },
        { shouldContinue: () => current },
      ),
      /scope/,
    );
    f.afterSigner(null);
    assert.deepEqual(
      state(),
      scopeState,
      "losing focus/scope during key preparation writes neither setting",
    );
    const stale = f.session();
    f.account("other");
    f.account(null);
    await assert.rejects(
      f.router.changeVaultCurrencySettings(
        vaultId,
        { defaultCurrency: "USD", enabledCurrencies: ["USD"] },
        { session: stale },
      ),
      /stale local session/,
    );
    assert.deepEqual(state(), scopeState, "account ABA rejects retained Save consent");
    f.refuseEnabledRole(true);
    await assert.rejects(
      f.router.changeVaultCurrencySettings(vaultId, {
        defaultCurrency: "USD",
        enabledCurrencies: ["USD"],
      }),
      f.eventLog.RoleGateRejectionError,
    );
    f.refuseEnabledRole(false);
    assert.deepEqual(
      state(),
      scopeState,
      "a role refusal on the second event rolls back the first setting and both event rows",
    );
    f.failSecondSignature(true);
    await assert.rejects(
      f.router.changeVaultCurrencySettings(vaultId, {
        defaultCurrency: "USD",
        enabledCurrencies: ["USD"],
      }),
    );
    f.failSecondSignature(false);
    assert.deepEqual(
      state(),
      scopeState,
      "second-event signing failure rolls back the whole draft",
    );
    await f.eventLog.appendVaultMemberAdded({
      targetVaultId: vaultId,
      accountId: "viewer-account",
      role: "viewer",
    });
    const restrictedState = state();
    f.usePairedSigner();
    f.account("viewer-account");
    await assert.rejects(
      f.router.changeVaultCurrencySettings(vaultId, {
        defaultCurrency: "USD",
        enabledCurrencies: ["USD"],
      }),
      f.eventLog.RoleGateRejectionError,
    );
    f.account(null);
    assert.deepEqual(
      state(),
      restrictedState,
      "the actual role gate refuses a paired viewer's complete draft",
    );
    f.failSigner();
    await assert.rejects(
      f.router.changeVaultCurrencySettings(vaultId, {
        defaultCurrency: "USD",
        enabledCurrencies: ["USD"],
      }),
    );
    assert.deepEqual(
      state(),
      restrictedState,
      "unavailable signing keys never leave a partial choice",
    );
  } finally {
    f.sql.close();
  }
}

async function snapshotCurrencyRecovery() {
  const f = fixture();
  try {
    await f.create("Owner", "Shop", null, "AFN", ["AFN", "EUR"]);
    const vault = f.sql.prepare("SELECT * FROM vaults").get() as any;
    await f.billLinks.changeBillLinksEnabled(vault.id, false);
    await f.billLinks.changeBillLanguage(vault.id, "fa");
    await f.billLinks.changeBillMessage(vault.id, "en", "Hello {name}");
    await f.billLinks.changeBillMessage(vault.id, "fa", "سلام");
    await f.billLinks.changeBillMessage(vault.id, "ps", "سلامونه");
    await f.billLinks.changeBillMessage(vault.id, "en", "");
    f.addCustomer(vault.id, "customer");
    f.addCustomer(vault.id, "reset");
    await f.billLinks.changeCustomerBillLanguage(vault.id, "customer", "ps");
    await f.billLinks.changeCustomerBillLanguage(vault.id, "reset", "ask");
    await f.billLinks.changeCustomerBillLanguage(vault.id, "reset", "default");
    const saved = f.sql.prepare("SELECT * FROM event_log ORDER BY author_seq").all() as any[];
    const wire = saved.map((row) => ({
      event_id: row.event_id,
      event_type: row.event_type,
      hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
      device_id: row.device_id,
      account_id: row.actor_account_id,
      target_id: row.target_id,
      relationship_id: row.relationship_id,
      schema_version: row.payload_schema,
      payload: JSON.parse(row.payload_json),
      author_seq: row.author_seq,
      event_sig_b64: row.event_sig_b64,
      signer_device_pubkey: row.signer_device_pubkey,
      server_seq: row.author_seq,
    }));
    const last = wire[wire.length - 1];
    const self = f.sql.prepare("SELECT id FROM users WHERE is_local_self=1").get() as {
      id: string;
    };
    f.sql
      .exec(`DELETE FROM event_log; DELETE FROM vault_settings; DELETE FROM vault_device_registry; DELETE FROM vault_members_mirror;
      CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn REAL,note TEXT,currency TEXT,created_at INTEGER,updated_at INTEGER,deleted_at INTEGER,proposed_by_user_id TEXT,current_event_id TEXT,is_deleted INTEGER,is_settled INTEGER,accepted_at INTEGER,disputed_at INTEGER,disputed_reason TEXT,settled_at INTEGER,field_hlcs TEXT);`);
    const dbTx = {
      getDb: async () => f.tx,
      getAppMetaInTx: async (_: unknown, key: string) =>
        (f.sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key) as any)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        f.sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    };
    const mapping = compileUI("../projection/ingest-row", {
      "../db-tx": dbTx,
      "../entry-move-pair": require("../entry-move-pair"),
      "../recurring-tally-conflict": {},
      "../events": require("../events"),
      "../hlc": require("../hlc"),
      "./index": {},
    });
    const pending = new Map<string, LedgerEvent>();
    const received: LedgerEvent[] = [];
    let cursor = 0;
    const restore = compileUI("../restore", {
      "./credit-alert-observation": require("../credit-alert-observation"),
      "./projection": {
        applyEventMutex: { runExclusive: async (work: () => Promise<unknown>) => work() },
      },
      "./credit-policy-cache": {},
      "./api": {},
      "./currency-sync": {},
      "./auth": {},
      "./db-tx": dbTx,
      "./hlc": require("../hlc"),
      "./projection/field-hlc": { serializeFieldHLCs: JSON.stringify },
      "./entry-date": require("../entry-date"),
      "./currency-metadata": require("../currency-metadata"),
      "./currency-scope": require("../currency-scope"),
      "./customer-group-restore": { seedSnapshotCustomerGroups: async () => {} },
      // Keep the production wire mapper and real signed projection/role gate.
      // Only durable queue scheduling is controlled at this restore boundary.
      "./projection/ingest-row": {
        mapPulledWireToEvent: mapping.mapPulledWireToEvent,
        ingestPulledEvents: async (events: LedgerEvent[]) => {
          for (const event of events) {
            received.push(event);
            pending.set(event.event_id, event);
          }
          return events.length;
        },
      },
      "./projection/sweep": {
        sweepVaultNow: async () => {
          const ordered = [...pending.values()].sort((a, b) =>
            require("../hlc").compareHLC(a.hlc, b.hlc),
          );
          pending.clear();
          for (const event of ordered) await f.projection.applyEvent(event, { origin: "remote" });
          return { pendingApply: false };
        },
      },
      "./sync/cursor": {
        setLastPulledServerSeq: async (_: string, value: number) => {
          cursor = value;
        },
      },
    });
    const snapshot = {
      vault,
      vault_id: vault.id,
      shop_profile: null,
      users: [],
      relationships: [],
      entries: [
        {
          id: "historical-usd",
          vault_id: vault.id,
          relationship_id: "person",
          type: "debt",
          amount_afn: 12.5,
          note: null,
          currency: "USD",
          created_at: 1000,
          recorded_at_ms: 2000,
          occurred_at_hlc: wire[2].hlc,
          updated_at: wire[2].hlc.pms,
          deleted_at: null,
          proposed_by_user_id: null,
          current_event_id: null,
          is_deleted: 0,
          is_settled: 0,
          accepted_at: null,
          disputed_at: null,
          disputed_reason: null,
          settled_at: null,
        },
      ],
      membership_events: [wire[0]],
      // An unrelated setting cannot use this narrowly scoped field, even if
      // it was correctly signed. The tail overlap is normal and idempotent.
      enabled_currency_events: [wire[2], wire[1]],
      bill_link_events: [
        ...wire.slice(3),
        wire[1],
        wire[0],
        { ...wire[3], payload: { key: "bill_language:malformed:key", value: "ps" } },
        { ...wire[3], payload: { key: "bill_language:other", value: "auto" } },
      ],
      events: [wire[2], wire[3]],
      snapshot_server_seq: 500,
      generated_at_ms: Date.now(),
      hlc_last: last.hlc,
    };
    await restore.restoreFromSnapshot(snapshot, { localSelfId: self.id, setActiveDefault: false });
    const expectedSettings = {
      enabled_currencies: '["AFN","EUR"]',
      share_bill_links: "false",
      bill_language: "fa",
      bill_message_en: "",
      bill_message_fa: "سلام",
      bill_message_ps: "سلامونه",
      "bill_language:customer": "ps",
      "bill_language:reset": "default",
    };
    assert.deepEqual(
      f.values(),
      expectedSettings,
      "pre-cursor explicit choices survive without republishing other settings",
    );
    assert.equal(
      await f.billLinks.getBillLinksEnabled(vault.id),
      false,
      "a pre-cursor OFF survives reinstall recovery",
    );
    assert.deepEqual(
      await f.billLinks.getBillPreferences(vault.id),
      { language: "fa", messages: { fa: "سلام", ps: "سلامونه" } },
      "a fresh device recovers signed language, messages and resets",
    );
    assert.equal(cursor, 500, "the normal snapshot cursor still skips old history");
    assert.equal((await f.billLinks.getBillPreferences(vault.id, "customer")).language, "ps");
    assert.equal((await f.billLinks.getBillPreferences(vault.id, "reset")).language, "fa");
    assert.ok(
      received.every(
        (event) =>
          event.event_type !== "vault_setting_set" ||
          Object.hasOwn(expectedSettings, event.payload.key),
      ),
    );
    const enabled = received.find((event) => event.event_id === wire[2].event_id)!;
    const billLink = received.find((event) => event.event_id === wire[3].event_id)!;
    assert.equal(
      billLink.event_sig_b64,
      wire[3].event_sig_b64,
      "bill preference retains original signed authority",
    );
    assert.equal(
      enabled.event_sig_b64,
      wire[2].event_sig_b64,
      "restore forwards the original signature unchanged",
    );
    assert.equal(
      f.count("event_log"),
      wire.length - 1,
      "tail overlap does not duplicate signed settings",
    );
    const historical = f.sql
      .prepare("SELECT * FROM entries WHERE id='historical-usd'")
      .get() as any;
    assert.equal(historical.currency, "USD");
    assert.equal(historical.created_at, 1000);
    assert.equal(JSON.parse(historical.field_hlcs).recorded_at_ms.pms, 2000);
    const currency = currencyReader(dbTx, ["AFN", "EUR", "USD"]);
    assert.deepEqual(
      await currency.getEnabledCurrencies(vault.id),
      ["AFN", "EUR"],
      "disabled historical USD is not silently selectable after reinstall",
    );
    const newer = {
      ...enabled,
      event_id: randomUUID(),
      author_seq: (last.author_seq ?? 0) + 1,
      hlc: { ...last.hlc, pms: last.hlc.pms + 10 },
      payload: { key: "enabled_currencies", value: '["AFN"]' },
    } as LedgerEvent;
    newer.event_sig_b64 = await f.signature.signEvent(newer, async (bytes) =>
      ed.sign(bytes, new Uint8Array(32).fill(11)),
    );
    assert.equal((await f.projection.applyEvent(newer, { origin: "remote" })).applied, true);
    const newerBillLink = {
      ...billLink,
      event_id: randomUUID(),
      author_seq: (newer.author_seq ?? 0) + 1,
      hlc: { ...newer.hlc, pms: newer.hlc.pms + 10 },
      payload: { key: "share_bill_links", value: "true" },
    } as LedgerEvent;
    newerBillLink.event_sig_b64 = await f.signature.signEvent(newerBillLink, async (bytes) =>
      ed.sign(bytes, new Uint8Array(32).fill(11)),
    );
    assert.equal(
      (await f.projection.applyEvent(newerBillLink, { origin: "remote" })).applied,
      true,
    );
    await restore.restoreFromSnapshot(snapshot, { localSelfId: self.id, setActiveDefault: false });
    assert.deepEqual(
      await currency.getEnabledCurrencies(vault.id),
      ["AFN"],
      "an existing newer choice is not regressed by old snapshot history",
    );
    assert.equal(
      await f.billLinks.getBillLinksEnabled(vault.id),
      true,
      "newer sharing preference wins over old snapshot history",
    );
  } finally {
    f.sql.close();
  }
}
void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
