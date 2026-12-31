// Exercise the signed local write, SQLite rollback, admission and replay
// together. All customers, device keys and balances live in this process.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import ts from "typescript";
import * as ed from "@noble/ed25519";
import type { SQLiteTx } from "../db-tx";
import {
  exchangeFits,
  transferBalances,
  transferRate,
  validateTransfer,
  transferNote,
  type TransferDraft,
} from "../transfer-model";

const vault = randomUUID();
const device = randomUUID();
const session = { accountId: null, jwt: null, bindingVersion: 0 };
const draft: TransferDraft = {
  fromId: "a",
  toId: "b",
  fromCurrency: "USD",
  toCurrency: "AFN",
  fromAmount: 1.29,
  toAmount: 90.3,
  occurredAtMs: 100,
  note: "Exchange 🤝",
  locale: "en",
};
const codes = ["USD", "AFN"];
validateTransfer(draft, codes);
validateTransfer({ ...draft, fromCurrency: "AFN", fromAmount: 90.3 }, codes);
for (const patch of [
  { fromId: "" },
  { toId: "a" },
  { toAmount: -1 },
  { fromAmount: 0 },
  { fromAmount: NaN },
  { toAmount: Infinity },
  { toAmount: 0.001 },
  { toAmount: 10_000_000_000 },
  { fromCurrency: "AFN" },
  { fromCurrency: "XYZ" },
  { occurredAtMs: 0 },
  { occurredAtMs: 1.5 },
  { note: "x".repeat(421) },
  { note: "\uD800" },
])
  assert.throws(() => validateTransfer({ ...draft, ...patch }, codes));
assert.deepEqual(transferBalances(-0.3, 0.3, 0.1, 0.1), { from: -0.2, to: 0.2 });
assert.equal(transferRate(1.29, 90.3), "70");
assert.equal(transferRate(100_000_000, 0.01), "0.0000000001");
const convert = { ...draft, toId: "a", exchangeSource: "from" as const };
validateTransfer(convert, codes);
assert.ok(exchangeFits(convert, -1.29, 0));
assert.ok(!exchangeFits(convert, -1.28, 0));
assert.ok(exchangeFits({ ...convert, exchangeSource: "to" }, 0, 90.3));
assert.ok(!exchangeFits({ ...convert, exchangeSource: "to" }, 0, -90.3));
assert.throws(() => validateTransfer({ ...convert, toCurrency: "USD" }, codes));
assert.throws(() => validateTransfer({ ...convert, toId: "b" }, codes));
for (const lang of ["fa", "ps", "en"] as const)
  assert.ok(transferNote(randomUUID(), "from", "x".repeat(420), lang).length <= 500);

const sql = new Database(":memory:");
sql.exec(`
CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT,legacy_currency TEXT);
CREATE TABLE users(id TEXT PRIMARY KEY,is_local_self INTEGER,display_name TEXT);
CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER,default_entry_currency TEXT);
CREATE TABLE tab_links(vault_id TEXT,relationship_id TEXT,closed_at INTEGER,linked_at INTEGER,
  tab_id TEXT,role TEXT,other_joined_at INTEGER,unjoined_invitation INTEGER);
CREATE TABLE tab_entries(tab_id TEXT,kind TEXT,status TEXT,voided_by_entry_id TEXT,created_by TEXT,
  local_pending INTEGER,local_action_pending INTEGER);
CREATE TABLE settlements(vault_id TEXT,relationship_id TEXT,settled_at_ms INTEGER,currency TEXT);
CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at INTEGER);
CREATE TABLE event_log(event_id TEXT PRIMARY KEY,event_type TEXT,vault_id TEXT,target_id TEXT,relationship_id TEXT,
  hlc_physical_ms INTEGER,hlc_logical INTEGER,hlc_device_id TEXT,device_id TEXT,author_user_id_local_only TEXT,
  actor_account_id TEXT,payload_json TEXT,payload_schema INTEGER,appended_at INTEGER,server_acked_at INTEGER,
  rejected_at INTEGER,origin TEXT,event_sig_b64 TEXT,signer_device_pubkey TEXT,ingested_at INTEGER,
  applied_at INTEGER,author_seq INTEGER,quarantine_reason TEXT,tombstone_reason TEXT,last_reject_reason TEXT);
CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn NUMERIC,note TEXT,
  currency TEXT,created_at INTEGER,updated_at INTEGER,proposed_by_user_id TEXT,current_event_id TEXT,is_deleted INTEGER,
  is_settled INTEGER,accepted_at INTEGER,disputed_at INTEGER,disputed_reason TEXT,settled_at INTEGER,deleted_at INTEGER,field_hlcs TEXT);
CREATE TABLE customer_credit_limits(vault_id TEXT,relationship_id TEXT,currency TEXT,mode TEXT,restrict_editors INTEGER);
CREATE TABLE kaata_credit_defaults(vault_id TEXT,currency TEXT,mode TEXT,restrict_editors INTEGER);
CREATE TABLE credit_admission_intents(event_id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,status TEXT,reason TEXT);
CREATE TABLE credit_mutation_baselines(event_id TEXT,vault_id TEXT,entry_id TEXT,row_json TEXT);
INSERT INTO users VALUES('a',0,'Adam'),('b',0,'Maryam'),('c',0,'Jane');
INSERT INTO relationships VALUES('ra','${vault}','a',NULL,'USD'),('rb','${vault}','b',NULL,'AFN'),('rc','${vault}','c',NULL,NULL);
INSERT INTO tab_links(vault_id,relationship_id,closed_at,linked_at) VALUES('${vault}','rc',NULL,10);
INSERT INTO settlements VALUES('${vault}','rb',9000000000000,'AFN');`);
const tx = {
  getFirstAsync: async (q: string, ...args: unknown[]) => sql.prepare(q).get(...args) ?? null,
  getAllAsync: async (q: string, ...args: unknown[]) => sql.prepare(q).all(...args),
  execAsync: async (q: string) => sql.exec(q),
  runAsync: async (q: string, ...args: unknown[]) => sql.prepare(q).run(...args),
  withTransactionAsync: async (fn: () => Promise<void>) => {
    sql.exec("BEGIN");
    try {
      await fn();
      sql.exec("COMMIT");
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  },
} as unknown as SQLiteTx;
function stub(path: string, exports: object) {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports } as NodeJS.Module;
}
let canCreate = true;
let role = "owner";
let balance = 0;
let failSecond = false;
let notifications = 0;
const db = {
  getDb: async () => tx,
  getActiveVaultIdSyncMaybe: () => vault,
  getActiveVaultIdSync: () => vault,
  getLocalSelfUserIdSync: () => "self",
  getAccountIdSync: () => null,
  getInstallIdSync: () => device,
  getAppMetaInTx: async (_: unknown, key: string) =>
    sql.prepare("SELECT value FROM app_meta WHERE key=?").pluck().get(key) ?? null,
  setAppMetaInTx: async (_: unknown, key: string, value: string) =>
    sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
  getPerson: async () => ({ balance }),
  listLedgerCurrencies: async () => codes,
  listAllPeopleForSearch: async () => ["a", "b", "c"].map((id) => ({ id, name: id, balance })),
};
// Exercise the production migration against a previous-version entries table.
const schema = readFileSync(require.resolve("../db"), "utf8");
const migration = schema.slice(
  schema.indexOf("async function runMigration059"),
  schema.indexOf("async function getLocalSelfUserId("),
);
const recovery = require("../hawala-recovery") as typeof import("../hawala-recovery");
const { runMigration059, runMigration065, runMigration066 } = new Function(
  "columnExists",
  "MIGRATION_059",
  "MIGRATION_065",
  "MIGRATION_066",
  "recovery",
  ts.transpile(migration.replace('await import("./hawala-recovery")', "recovery"), {
    target: ts.ScriptTarget.ES2022,
  }) + "\nreturn { runMigration059, runMigration065, runMigration066 };",
)(async () => false, "059_customer_transfers", "065_hawalas", "066_hawala_recovery", recovery);
stub("expo-crypto", { randomUUID, getRandomBytes: randomBytes });
stub("../db-tx", db);
stub("../db", db);
stub("../auth", {
  SessionChangedError: class extends Error {},
  applyForUnchangedLocalSession: async (_: unknown, fn: () => unknown) => fn(),
});
stub("../currency", { getEnabledCurrencies: async () => codes });
stub("../transaction-store", {
  TransactionAccessError: class extends Error {},
  bookAccess: async () => ({ canCreate }),
  withBookStore: async (
    _: unknown,
    _v: string,
    _mode: string,
    work: (db: unknown, access: unknown) => unknown,
  ) => work(tx, { canCreate }),
});
stub("../credit-limits", {
  creditWarning: async (id: string) => id === "b",
  finishCreditAdmission: async () => "pending",
});
stub("../projection/role-gate", {
  checkRoleForEvent: async () => ({ ok: true, current_role: role }),
});
stub("../use-vault-role", {
  withDeferredVaultRoleNotifications: (fn: () => unknown) => fn(),
  invalidateVaultRoleCache: () => {},
});
stub("../vault-custom-role-policy", { deniedCustomRoleForEvent: async () => false });
stub("../ledger-events", {
  emitLedgerApplied: () => {
    assert.ok(!sql.inTransaction);
    notifications++;
  },
});
stub("../projection-conflicts", {});
stub("../projection/missing-keys", { addMissingKeys: async () => false });
for (const name of [
  "account",
  "customer_groups",
  "persons",
  "shop",
  "tally_notes",
  "vault_devices",
  "vault_members",
  "vault_settings",
])
  stub("../projection/" + name, {});
const key = new Uint8Array(32).fill(3);
stub("../mesh/device-key", {
  getDeviceSigner: async () => {
    let n = 0;
    return {
      pubkey_b64: Buffer.from(ed.getPublicKey(key)).toString("base64"),
      sign: async (bytes: Uint8Array) => {
        if (++n === 2 && failSecond) throw new Error("second signature failed");
        return ed.sign(bytes, key);
      },
    };
  },
});
const { createTransfer, readTransferAccounts, transferCreditWarning } =
  require("../transfers") as typeof import("../transfers");
const { sweepVaultNow } = require("../projection/sweep") as typeof import("../projection/sweep");
const count = (table: string) =>
  sql
    .prepare("SELECT COUNT(*) FROM " + table)
    .pluck()
    .get();

async function run() {
  await runMigration059(tx);
  await assert.rejects(createTransfer(session, vault, { ...draft, fromCurrency: "XAU" }), {
    code: "invalid",
  });
  assert.equal(count("event_log"), 0);
  const accounts = await readTransferAccounts(session, vault);
  assert.deepEqual(
    accounts.accounts.map((a) => a.id),
    ["a", "b"],
  );
  assert.ok(await transferCreditWarning(session, vault, draft));
  canCreate = false;
  await assert.rejects(createTransfer(session, vault, draft), { code: "access" });
  canCreate = true;
  await assert.rejects(createTransfer(session, vault, { ...draft, toId: "c" }), { code: "shared" });
  sql
    .prepare("INSERT INTO app_meta VALUES(?, 'pending')")
    .run("tab_group_pending_join:null:" + vault + ":rb");
  await assert.rejects(createTransfer(session, vault, draft), { code: "shared" });
  sql.exec("DELETE FROM app_meta");
  balance = 1;
  await assert.rejects(createTransfer(session, vault, draft, { from: 0, to: 0 }), {
    code: "changed",
  });
  balance = 0;
  failSecond = true;
  await assert.rejects(createTransfer(session, vault, draft), { code: "storage" });
  assert.equal(count("event_log"), 0);
  assert.equal(count("entries"), 0);
  assert.equal(notifications, 0);
  failSecond = false;
  const saved = await createTransfer(session, vault, draft);
  assert.equal(saved.pending, false);
  assert.equal(notifications, 1);
  const pair = sql.prepare("SELECT * FROM entries ORDER BY transfer_side").all() as any[];
  assert.deepEqual(
    pair.map((p) => [p.transfer_id, p.transfer_side, p.type, p.currency, p.amount_afn]),
    [
      [saved.transferId, "from", "debt", "USD", 1.29],
      [saved.transferId, "to", "payment", "AFN", 90.3],
    ],
  );
  assert.equal(pair[0].note.match(/#\w+/)[0], pair[1].note.match(/#\w+/)[0]);
  assert.ok(!pair[0].note.includes("Maryam"));
  const { readTransferPeer } = require("../transfers") as typeof import("../transfers");
  assert.deepEqual(await readTransferPeer(session, vault, pair[0].id), {
    name: "Maryam",
    currency: "AFN",
    amount: 90.3,
    side: "to",
  });
  assert.equal(count("event_log"), 2);
  for (const p of pair) {
    assert.equal(p.created_at, 100);
    assert.equal(JSON.parse(p.field_hlcs).recorded_at_ms.pms, 9000000000001);
    assert.throws(
      () => sql.prepare("UPDATE entries SET amount_afn=33 WHERE id=?").run(p.id),
      /reversed/,
    );
    assert.throws(
      () => sql.prepare("UPDATE entries SET is_deleted=1 WHERE id=?").run(p.id),
      /reversed/,
    );
  }
  // Simulate delivery with only one acknowledged leg, then a failure in
  // the second projection. Neither attempt may expose half the transfer.
  sql.exec(
    "DELETE FROM entries; UPDATE event_log SET applied_at=NULL,origin='remote'; UPDATE event_log SET server_acked_at=1 WHERE author_seq=1",
  );
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 0);
  sql.exec(`UPDATE event_log SET server_acked_at=1;
    CREATE TRIGGER fail_second BEFORE INSERT ON entries WHEN NEW.type='payment'
    BEGIN SELECT RAISE(ABORT,'synthetic interrupted projection'); END;`);
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 0);
  // The copy pulled via HTTPS can have a post-sign-in actor even if the
  // counterpart previously ingested from a nearby phone has none.
  sql.exec("DROP TRIGGER fail_second; UPDATE event_log SET actor_account_id='bound' WHERE author_seq=2");
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 2);
  sql.prepare("INSERT INTO customer_credit_limits VALUES(?,'rb','AFN','clerk_block',0)").run(vault);
  role = "clerk";
  assert.equal((await createTransfer(session, vault, draft)).pending, true);
  assert.equal(count("credit_admission_intents"), 2);
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 2);
  sql.exec("UPDATE event_log SET server_acked_at=2");
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 4);
  assert.equal(
    sql.prepare("SELECT count(*) FROM event_log WHERE length(event_sig_b64)=88").pluck().get(),
    4,
  );
  // An optimistic pair refused after the other device opened a shared
  // account must remain auditable and must not return on the next sweep.
  role = "owner";
  const optimistic = await createTransfer(session, vault, draft);
  const ids = sql
    .prepare("SELECT current_event_id FROM entries WHERE transfer_id=?")
    .pluck()
    .all(optimistic.transferId) as string[];
  assert.equal(ids.length, 2);
  const { revertRefusedClerkTally } = require("../credit-admission");
  await tx.withTransactionAsync(async () => {
    for (const id of ids)
      assert.ok(
        await revertRefusedClerkTally(tx, id, "transfer_requires_private_accounts", Date.now()),
      );
  });
  await sweepVaultNow(vault);
  assert.equal(count("entries"), 4);
  assert.equal(
    sql
      .prepare("SELECT COUNT(*) FROM credit_admission_intents WHERE status='refused'")
      .pluck()
      .get(),
    2,
  );
  // Earlier builds read the underlying tally without knowing about hawalas.
  // The migration recovers only applied creations from the right vault.
  sql.exec(`ALTER TABLE entries ADD COLUMN receipt_method TEXT;
    INSERT INTO entries(id,vault_id,receipt_method) VALUES('single','${vault}','cash'),('ordinary','${vault}','bank');
    INSERT INTO event_log(event_id,event_type,vault_id,target_id,payload_json,applied_at,rejected_at)
      VALUES('one','entry_created','${vault}','single','{"hawala_id":"link"}',1,NULL),
        ('other','entry_created','other','ordinary','{"hawala_id":"wrong"}',1,NULL),
        ('failed','entry_created','${vault}','ordinary','{"hawala_id":"failed"}',1,1);`);
  const legacy = {
    entry_id: randomUUID(),
    relationship_id: randomUUID(),
    hawala_id: randomUUID(),
    type: "debt",
    amount_afn: 28030,
    currency: "AFN",
    note: "حواله #2107",
    occurred_at_ms: 120,
  };
  const snapshot = { ...legacy, entry_id: randomUUID(), hawala_id: randomUUID() };
  sql.exec(`ALTER TABLE entries ADD COLUMN original_currency TEXT;
    CREATE TABLE book_cashbook(vault_id TEXT,kind TEXT,id TEXT);`);
  const creationID = randomUUID();
  sql
    .prepare(
      "INSERT INTO event_log(event_id,vault_id,target_id,event_type,server_acked_at,applied_at,payload_json) VALUES(?,?,?,'entry_created',1,1,?)",
    )
    .run(creationID, vault, legacy.entry_id, JSON.stringify(legacy));
  for (const p of [legacy, snapshot]) {
    sql
      .prepare(
        "INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,note,currency,is_deleted,deleted_at,receipt_method) VALUES(?,?,?,'payment',1,'wrong','USD',1,123,'cash')",
      )
      .run(p.entry_id, vault, p.relationship_id);
    sql.prepare("INSERT INTO book_cashbook VALUES(?,'private',?)").run(vault, p.entry_id);
    sql.prepare(`UPDATE entries SET field_hlcs='{"bill_balance":{"pms":100},"note":{"pms":99}}'
      WHERE id=?`).run(p.entry_id);
    for (const type of ["entry_deleted", "entry_amended"]) {
      sql
        .prepare(
          "INSERT INTO event_log(event_id,vault_id,target_id,event_type,applied_at,payload_json) VALUES(?,?,?,?,1,'{}')",
        )
        .run(randomUUID(), vault, p.entry_id, type);
    }
  }
  // A phone from before transfers (2.3.6) got both sides of a hawala between two
  // customers and edited one of them. Migration 059 found no link for that one, and
  // on 28 December 2026 the update then stopped at every start.
  const twoSides = ["from", "to"].map((side) => ({
    ...legacy,
    entry_id: randomUUID(),
    relationship_id: randomUUID(),
    hawala_id: "7c1f6f8a-1111-4111-8111-111111111111",
    transfer_id: "7c1f6f8a-1111-4111-8111-111111111111",
    transfer_side: side,
    type: side === "from" ? "debt" : "payment",
  }));
  // Something else can be wrong with an entry. That one is left alone.
  const broken = { ...legacy, entry_id: randomUUID(), hawala_id: randomUUID(), note: null };
  for (const p of [...twoSides, broken]) {
    const edited = p === twoSides[1];
    const creation = randomUUID();
    sql
      .prepare(
        "INSERT INTO event_log(event_id,vault_id,target_id,event_type,server_acked_at,applied_at,payload_json) VALUES(?,?,?,'entry_created',1,1,?)",
      )
      .run(creation, vault, p.entry_id, JSON.stringify(p));
    sql
      .prepare(
        "INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,note,currency,is_deleted,current_event_id,transfer_id,transfer_side) VALUES(?,?,?,?,?,?,'AFN',0,?,?,?)",
      )
      .run(
        p.entry_id, vault, p.relationship_id, p.type, edited ? 5 : p.amount_afn, "x",
        edited ? randomUUID() : creation,
        edited || p === broken ? null : twoSides[0].transfer_id,
        edited || p === broken ? null : "from",
      );
    if (edited)
      sql
        .prepare(
          "INSERT INTO event_log(event_id,vault_id,target_id,event_type,applied_at,payload_json) VALUES(?,?,?,'entry_amended',1,'{}')",
        )
        .run(randomUUID(), vault, p.entry_id);
  }
  await runMigration065(tx);
  await runMigration066(tx);
  const side = sql.prepare(
    "SELECT type,amount_afn,hawala_id,transfer_id,transfer_side,is_deleted FROM entries WHERE id=?",
  );
  for (const p of twoSides)
    assert.deepEqual(side.get(p.entry_id), {
      type: p.type,
      amount_afn: 28030,
      hawala_id: p.hawala_id,
      transfer_id: p.transfer_id,
      transfer_side: p.transfer_side,
      is_deleted: 0,
    });
  assert.equal(
    sql
      .prepare("SELECT last_reject_reason FROM event_log WHERE target_id=? AND event_type='entry_amended'")
      .pluck()
      .get(twoSides[1].entry_id),
    "transfer_immutable",
  );
  assert.equal((side.get(broken.entry_id) as any).amount_afn, 28030);
  sql.exec("DELETE FROM entries WHERE transfer_id='7c1f6f8a-1111-4111-8111-111111111111'");
  const verifyRecovery = (p: typeof legacy) => {
    assert.deepEqual(
      JSON.parse(sql.prepare("SELECT field_hlcs FROM entries WHERE id=?").pluck().get(p.entry_id) as string),
      { note: { pms: 99 } },
    );
    assert.deepEqual(
      sql
        .prepare(
          "SELECT amount_afn,type,note,currency,hawala_id,is_deleted,deleted_at,receipt_method FROM entries WHERE id=?",
        )
        .get(p.entry_id),
      {
        amount_afn: 28030,
        type: "debt",
        note: p.note,
        currency: "AFN",
        hawala_id: p.hawala_id,
        is_deleted: 0,
        deleted_at: null,
        receipt_method: null,
      },
    );
    assert.equal(
      sql
        .prepare(
          "SELECT COUNT(*) FROM event_log WHERE target_id=? AND rejected_at IS NOT NULL AND applied_at IS NULL",
        )
        .pluck()
        .get(p.entry_id),
      2,
    );
    assert.throws(
      () => sql.prepare("UPDATE entries SET amount_afn=10 WHERE id=?").run(p.entry_id),
      /read-only/,
    );
  };
  verifyRecovery(legacy);
  assert.ok(await recovery.needsHawalaRecovery(tx, vault));
  assert.equal(
    await recovery.recoverHawalaTallies(tx, vault, [
      { event_id: randomUUID(), payload: snapshot },
      { event_id: creationID, payload: legacy },
    ]),
    1,
  );
  assert.ok(!(await recovery.needsHawalaRecovery(tx, vault)));
  verifyRecovery(snapshot);
  assert.equal(count("book_cashbook"), 0);
  const posting = sql.prepare("SELECT hawala_id,receipt_method FROM entries WHERE id=?");
  assert.deepEqual(posting.get("single"), { hawala_id: "link", receipt_method: null });
  assert.deepEqual(posting.get("ordinary"), { hawala_id: null, receipt_method: "bank" });
  for (const change of ["receipt_method='bank'", "is_deleted=1", "note='edit'", "hawala_id=NULL"])
    assert.throws(() => sql.exec(`UPDATE entries SET ${change} WHERE id='single'`), /read-only/);
  const appliers = require("../projection/entries") as typeof import("../projection/entries");
  for (const [i, row] of pair.entries()) {
    const create = sql.prepare("SELECT * FROM event_log WHERE event_id=?").get(row.current_event_id) as any;
    const payload = {
      ...JSON.parse(create.payload_json),
      entry_id: "posted-" + i,
      transfer_id: "both",
      hawala_id: "both",
    };
    await appliers.applyEntryCreated(tx, {
      ...create, origin: "remote", payload, target_id: payload.entry_id,
      hlc: { pms: create.hlc_physical_ms, l: create.hlc_logical, did: create.hlc_device_id },
    });
    assert.deepEqual(posting.get(payload.entry_id), { hawala_id: "both", receipt_method: null });
    assert.throws(() => sql.exec(`UPDATE entries SET receipt_method='cash' WHERE id='posted-${i}'`), /read-only/);
  }
  // A currency correction may yield four postings, split over several
  // pages. Don't expose a partial balance if any one leg fails to project.
  const group = randomUUID();
  const insert = sql.prepare(`INSERT INTO event_log(event_id,event_type,vault_id,target_id,
    relationship_id,payload_json,origin,device_id,hlc_physical_ms,hlc_logical,hlc_device_id,
    appended_at,ingested_at,server_acked_at,payload_schema)
    VALUES(?,'entry_created',?,?,?,?,'remote',?,100,?,?,100,100,1,1)`);
  const before = count("entries");
  for (let i = 0; i < 4; i++) {
    const posting = {
      ...legacy,
      entry_id: randomUUID(),
      relationship_id: i % 2 ? "rb" : "ra",
      currency: i > 1 ? "AFN" : "USD",
      type: i % 2 ? "payment" : "debt",
      recorded_at_ms: 123,
      hawala_change_id: group,
      hawala_change_count: 4,
      bill_balance: true,
    };
    insert.run(
      randomUUID(),
      vault,
      posting.entry_id,
      posting.relationship_id,
      JSON.stringify(posting),
      device,
      i,
      device,
    );
    if (i === 3)
      sql.exec(`CREATE TRIGGER fail_last BEFORE INSERT ON entries WHEN NEW.id='${posting.entry_id}'
        BEGIN SELECT RAISE(ABORT,'interrupted correction'); END;`);
    await sweepVaultNow(vault);
    assert.equal(count("entries"), before);
  }
  sql.exec("DROP TRIGGER fail_last");
  await sweepVaultNow(vault);
  assert.equal(count("entries"), Number(before) + 4);
  assert.equal(
    sql.prepare(`SELECT COUNT(*) FROM entries WHERE hawala_id=?
      AND json_extract(field_hlcs,'$.bill_balance') IS NOT NULL`).pluck().get(legacy.hawala_id),
    0,
    "a current phone never treats legacy-locked journal entries as sales",
  );
  await sweepVaultNow(vault);
  assert.equal(count("entries"), Number(before) + 4);
  balance = -200;
  const converted = await createTransfer(session, vault, {
    ...convert,
    fromAmount: 200,
    toAmount: 6500,
  });
  const conversionEvents = sql.prepare(`SELECT event_id FROM event_log
    WHERE json_extract(payload_json,'$.transfer_id')=? ORDER BY author_seq`)
    .pluck().all(converted.transferId) as string[];
  assert.equal(conversionEvents.length, 2);
  const countConversion = () => sql.prepare("SELECT COUNT(*) FROM entries WHERE transfer_id=?")
    .pluck().get(converted.transferId);
  assert.equal(countConversion(), 2);
  sql.prepare("DELETE FROM entries WHERE transfer_id=?").run(converted.transferId);
  const remote = sql.prepare("UPDATE event_log SET applied_at=NULL, origin='remote', server_acked_at=? WHERE event_id=?");
  remote.run(1, conversionEvents[0]);
  remote.run(null, conversionEvents[1]);
  await sweepVaultNow(vault);
  assert.equal(countConversion(), 0);
  remote.run(1, conversionEvents[1]);
  await sweepVaultNow(vault);
  assert.equal(countConversion(), 2);
  console.log(
    "PASS transfer math, eligibility, stale review, atomic signing, paired admission, immutable history and interrupted replica replay",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
