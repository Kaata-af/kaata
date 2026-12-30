// Real temporary SQLite databases/files. Native I/O and auth are adapted only
// at their boundaries; the production backup/restore implementation executes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MIGRATION_001 } from "../db-health";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  unlinkSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { sha256 } from "@noble/hashes/sha256";
import { createDriveBackup, openDriveBackup } from "../drive-backup";
import { compile, declaration } from "./person-currency-selftest";
import { compileUI } from "./ui-fixture";
const temporaryParent = path.resolve(tmpdir());
const temporaryRoot = path.resolve(
  mkdtempSync(path.join(temporaryParent, "personal-backup-test-")),
);
const ACCOUNT = "11111111-1111-4111-8111-111111111111",
  OTHER = "22222222-2222-4222-8222-222222222222";
const VAULT = "33333333-3333-4333-8333-333333333333",
  INSTALL = "44444444-4444-4444-8444-444444444444";
const TARGET = "55555555-5555-4555-8555-555555555555";
const PUB = Buffer.alloc(32, 7).toString("base64");
const localAccount = (key: string) =>
  "local:" + Buffer.from(key, "base64").toString("base64url").slice(0, 16);
const jwt = (account: string) =>
  "header." +
  Buffer.from(JSON.stringify({ account_id: account })).toString("base64url") +
  ".signature";
const handles = new Set<Database.Database>();
const tallyNotesMigration = "052_tally_notes";
const tallyNoteNumbersMigration = "053_tally_note_number";
const sharedInvitationDeclineMigration = "054_shared_invitation_decline";
const sharedTabBindingsMigration = "055_shared_tab_bindings";
const mediaMigration = "056_tally_media_outbox";
const transactionMigration = "057_book_transactions";
const inventoryMigration = "058_book_inventory";
const transferMigration = "059_customer_transfers";
const receiptMigration = "060_receipt_method";
const cashMigration = "061_book_cashbook";
const pdfMigration = "062_tally_pdf";
const billMediaMigration = "063_bill_attachments";
const productPhotoMigration = "064_product_photos";
const hawalaMigration = "065_hawalas";
const cashExchangeMigration = "067_cashbook_exchanges";
const hawalaCashAmountsMigration = "068_hawala_cash_amounts";
const hawalaOfflineMigration = "069_hawala_offline";
const hawalaNotesMigration = "070_hawala_notes";
const dbSource = readFileSync(require.resolve("../db"), "utf8");
const hawalaSchema = dbSource.match(/CREATE TRIGGER IF NOT EXISTS immutable_hawala_entry[^`]+/)?.[0];
assert.ok(hawalaSchema?.includes("book_hawala_cash"));
const cashSchema = dbSource.match(/CREATE TABLE IF NOT EXISTS book_cashbook [^`]+/)?.[0];
assert.ok(cashSchema?.includes("book_cashbook_pending"));
const cashExchangeSchema = dbSource.match(/async function runMigration067[^`]+`([^`]+)`/)?.[1];
assert.ok(cashExchangeSchema?.includes("book_cashbook_previous"));
const hawalaCashAmountsSchema = dbSource.match(/async function runMigration068[^`]+`([^`]+)`/)?.[1];
assert.ok(hawalaCashAmountsSchema?.includes("cash_out_minor"));
const hawalaOfflineSchema = dbSource.match(/async function runMigration069[^`]+`([^`]+)`/)?.[1];
assert.ok(hawalaOfflineSchema?.includes("hawala_outbox"));
const hawalaNotesSchema = dbSource.match(/async function runMigration070[^`]+`([^`]+)`/)?.[1];
assert.ok(hawalaNotesSchema?.includes("hawala_note_shown"));
const settingsSchema = dbSource.match(/CREATE TABLE IF NOT EXISTS vault_settings [^`]+/)?.[0];
assert.ok(settingsSchema?.includes("idx_vault_settings_vault"));
const transferSchema = dbSource.match(
  /CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_transfer_side[^`]+/,
)?.[0];
assert.ok(transferSchema?.includes("immutable_transfer_entry"));
const receiptColumn = dbSource.match(/ADD COLUMN receipt_method TEXT\s+CHECK[^`]+/)?.[0];
assert.ok(receiptColumn?.includes("'cash','bank','other'"));
const inventorySchema = dbSource.match(/CREATE TABLE IF NOT EXISTS book_inventory [^`]+/)?.[0];
assert.ok(inventorySchema?.includes("book_inventory_pending"));
const transactionSchema = dbSource.match(/CREATE TABLE IF NOT EXISTS book_transactions [^`]+/)?.[0];
assert.ok(transactionSchema?.includes("book_transactions_pending"));
const mediaSchema = dbSource.match(/CREATE TABLE IF NOT EXISTS tally_media_outbox [^`]+/)?.[0];
assert.ok(mediaSchema?.includes("tally_media_parent"));
const billMediaSchema = mediaSchema!.replace(",'product'", "");
const preBillMediaSchema = billMediaSchema
  .replace(",'bill'", "")
  .replace(/,\s+bill_mutation TEXT/, "");
const migrationNames = [...dbSource.matchAll(/const MIGRATION_\d+ = "([^"]+)"/g)].map(
  (match) => match[1],
);
migrationNames.unshift(MIGRATION_001);
let checks = 0;
function ok(condition: unknown, message: string) {
  checks++;
  assert.ok(condition, message);
}
const entryColumns = `note TEXT, relationship_id TEXT, current_event_id TEXT, field_hlcs TEXT,
  amount_afn NUMERIC, created_at INTEGER, is_deleted INTEGER DEFAULT 0, deleted_at INTEGER`;
const schema = (
  schemaVersion: number,
) => `CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE schema_migrations(name TEXT PRIMARY KEY,applied_at INTEGER);
${migrationNames.map((name) => `INSERT INTO schema_migrations VALUES('${name}',1);`).join("\n")}
CREATE TABLE users(id TEXT PRIMARY KEY,account_id TEXT,is_local_self INTEGER);
CREATE TABLE vaults(id TEXT PRIMARY KEY,account_id TEXT,registered_with_server_at INTEGER,vault_trust_anchor_pubkey TEXT,is_default INTEGER,archived_at INTEGER);
CREATE TABLE vault_members_mirror(vault_id TEXT REFERENCES vaults(id),account_id TEXT,role TEXT,accepted_at INTEGER,revoked_at INTEGER);
CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT REFERENCES vaults(id),user_a_id TEXT REFERENCES users(id),user_b_id TEXT REFERENCES users(id));
CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT REFERENCES vaults(id),${entryColumns});
CREATE TABLE event_log(event_id TEXT PRIMARY KEY,vault_id TEXT REFERENCES vaults(id),event_type TEXT,payload_json TEXT,server_acked_at INTEGER,tombstone_reason TEXT);
CREATE TABLE shop_profile(vault_id TEXT REFERENCES vaults(id),name TEXT);
CREATE TABLE pending_invitations(token TEXT);
CREATE TABLE vault_credentials(vmc_blob TEXT);
CREATE TABLE sync_state(vault_id TEXT,last_pulled_server_seq INTEGER);
${schemaVersion >= 55 ? "CREATE TABLE tab_books(tab_id TEXT PRIMARY KEY);" : ""}
CREATE TABLE tab_links(tab_id TEXT ${schemaVersion >= 55 ? "NOT NULL" : "PRIMARY KEY"},vault_id TEXT REFERENCES vaults(id),party_token TEXT,invite_url TEXT,last_error TEXT,last_synced_at INTEGER,rev INTEGER,relationship_id TEXT,currency TEXT,closed_at INTEGER${schemaVersion >= 55 ? ",invitation_expires_at INTEGER,PRIMARY KEY(tab_id,vault_id)" : ""});
CREATE UNIQUE INDEX idx_tab_links_open_rel ON tab_links(${schemaVersion >= 55 ? "vault_id," : ""}relationship_id,currency) WHERE closed_at IS NULL;
CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT REFERENCES ${schemaVersion >= 55 ? "tab_books" : "tab_links"}(tab_id),note TEXT);
CREATE TABLE tab_settlements(id TEXT PRIMARY KEY,tab_id TEXT REFERENCES ${schemaVersion >= 55 ? "tab_books" : "tab_links"}(tab_id),note TEXT);
CREATE TABLE tab_outbox(id TEXT PRIMARY KEY,tab_id TEXT,op TEXT CHECK(op IN ('append','accept','dispute','void','label','close'${schemaVersion >= 71 ? ",'proposal'" : ""})),attempts INTEGER,next_at INTEGER,last_error TEXT,payload TEXT${schemaVersion >= 55 ? ",vault_id TEXT NOT NULL DEFAULT ''" : ""});
CREATE TABLE tab_failed_ops(id TEXT PRIMARY KEY,tab_id TEXT,last_error TEXT${schemaVersion >= 55 ? ",vault_id TEXT NOT NULL DEFAULT ''" : ""});
${
  schemaVersion >= 55
    ? `CREATE TRIGGER tab_links_insert_book BEFORE INSERT ON tab_links BEGIN
  INSERT OR IGNORE INTO tab_books(tab_id) VALUES(NEW.tab_id);
END;
CREATE TRIGGER tab_links_delete_book AFTER DELETE ON tab_links BEGIN
  DELETE FROM tab_books WHERE tab_id=OLD.tab_id AND NOT EXISTS(SELECT 1 FROM tab_links WHERE tab_id=OLD.tab_id);
END;
CREATE INDEX idx_tab_outbox_scope ON tab_outbox(tab_id,vault_id);
CREATE INDEX idx_tab_failed_ops_scope ON tab_failed_ops(tab_id,vault_id);`
    : ""
}
CREATE TABLE customer_groups(id TEXT PRIMARY KEY,vault_id TEXT REFERENCES vaults(id));`;
function fixture(name: string, account: string | null = null, schemaVersion = 74) {
  const dir = path.join(temporaryRoot, name);
  mkdirSync(dir);
  const dbPath = path.join(dir, "kaata.db");
  const raw = new Database(dbPath);
  raw.exec(schema(schemaVersion));
  if (schemaVersion < 66)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run("066_hawala_recovery");
  raw.exec(settingsSchema!);
  if (schemaVersion < 74)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run("074_customer_numbers");
  else raw.exec("ALTER TABLE vault_settings ADD COLUMN customer_number_event_id TEXT");
  if (schemaVersion < 64)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(productPhotoMigration);
  if (schemaVersion < 63)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(billMediaMigration);
  if (schemaVersion < 62)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(pdfMigration);
  if (schemaVersion < 61)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(cashMigration);
  else raw.exec(cashSchema!);
  if (schemaVersion < 67)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(cashExchangeMigration);
  else raw.exec(cashExchangeSchema!);
  if (schemaVersion < 59)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(transferMigration);
  else
    raw.exec(`ALTER TABLE entries ADD COLUMN transfer_id TEXT;
      ALTER TABLE entries ADD COLUMN transfer_side TEXT;
      ${transferSchema}`);
  if (schemaVersion < 60)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(receiptMigration);
  else raw.exec(`ALTER TABLE entries ${receiptColumn}; ALTER TABLE tab_entries ${receiptColumn}`);
  if (schemaVersion < 65)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(hawalaMigration);
  else raw.exec(`ALTER TABLE entries ADD COLUMN hawala_id TEXT; ${hawalaSchema}`);
  if (schemaVersion < 68)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(hawalaCashAmountsMigration);
  else raw.exec(hawalaCashAmountsSchema!);
  if (schemaVersion < 69)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(hawalaOfflineMigration);
  else raw.exec(hawalaOfflineSchema!);
  if (schemaVersion < 70)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(hawalaNotesMigration);
  else raw.exec(hawalaNotesSchema!);
  if (schemaVersion < 72)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run("072_check_pulled_history");
  if (schemaVersion < 71)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run("071_tab_proposals");
  else raw.exec(`ALTER TABLE tab_entries ADD COLUMN proposal_json TEXT;
    ALTER TABLE tab_entries ADD COLUMN replaces_entry_id TEXT;
    ALTER TABLE tab_entries ADD COLUMN replaced_by_entry_id TEXT;`);
  if (schemaVersion < 58)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(inventoryMigration);
  else raw.exec(inventorySchema!);
  if (schemaVersion < 73)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run("073_inventory_sizes");
  else raw.exec(dbSource.match(/CREATE INDEX IF NOT EXISTS book_inventory_sizes [^`]+/)![0]);
  if (schemaVersion < 57)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(transactionMigration);
  else raw.exec(transactionSchema!);
  if (schemaVersion < 56)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(mediaMigration);
  else
    raw.exec(
      schemaVersion < 62
        ? preBillMediaSchema.replace(",'pdf'", "")
        : schemaVersion < 63
          ? preBillMediaSchema
          : schemaVersion < 64
            ? billMediaSchema
            : mediaSchema!,
    );
  if (schemaVersion < 55)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(sharedTabBindingsMigration);
  if (schemaVersion < 54)
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(sharedInvitationDeclineMigration);
  else raw.exec("ALTER TABLE tab_links ADD COLUMN invitation_declined_at INTEGER");
  if (schemaVersion < 53) {
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(tallyNoteNumbersMigration);
  }
  if (schemaVersion < 52) {
    raw.prepare("DELETE FROM schema_migrations WHERE name=?").run(tallyNotesMigration);
  } else {
    raw.exec(`CREATE TABLE tally_notes(id TEXT PRIMARY KEY,vault_id TEXT REFERENCES vaults(id),relationship_id TEXT REFERENCES relationships(id),note TEXT);
CREATE INDEX idx_tally_notes_relationship ON tally_notes(vault_id,relationship_id);`);
    if (schemaVersion >= 53) raw.exec("ALTER TABLE tally_notes ADD COLUMN number_text TEXT");
  }
  raw.close();
  let cached: ReturnType<typeof open> | null = null;
  let version = 0,
    currentAccount = account,
    currentJWT = account ? jwt(account) : null;
  const failMove = new Set<string>();
  let fetchCount = 0,
    beforeFetch: (() => void) | null = null,
    waitForNetwork: Promise<void> | null = null,
    cloudAllowed = true;
  const remote: Array<{
    vault_id: string;
    role: string;
    vault_trust_anchor_pubkey: string;
  }> = [{ vault_id: VAULT, role: "owner", vault_trust_anchor_pubkey: PUB }];
  class File {
    uri: string;
    constructor(
      ...parts: Array<
        | string
        | {
            uri: string;
          }
      >
    ) {
      this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
    }
    get filename() {
      const candidate = path.resolve(this.uri.replace(/^file:\/\//, ""));
      assert.equal(path.dirname(candidate), dir);
      return candidate;
    }
    get exists() {
      return existsSync(this.filename);
    }
    get size() {
      return this.exists ? statSync(this.filename).size : 0;
    }
    bytesSync() {
      return new Uint8Array(readFileSync(this.filename));
    }
    textSync() {
      return readFileSync(this.filename, "utf8");
    }
    writeSync(value: string | Uint8Array) {
      writeFileSync(this.filename, value);
    }
    delete() {
      unlinkSync(this.filename);
    }
    moveSync(to: File) {
      if (failMove.has(path.basename(this.filename))) throw new Error("injected rename failure");
      renameSync(this.filename, to.filename);
      this.uri = to.uri;
    }
  }
  function open(name: string) {
    const filename = path.join(dir, name);
    let db = new Database(filename);
    handles.add(db);
    return {
      get db() {
        return db;
      },
      filename,
      getAllAsync: async (sql: string, ...args: any[]) => db.prepare(sql).all(...args),
      getFirstAsync: async (sql: string, ...args: any[]) => db.prepare(sql).get(...args) ?? null,
      runAsync: async (sql: string, ...args: any[]) => db.prepare(sql).run(...args),
      execAsync: async (sql: string) => {
        db.exec(sql);
      },
      isInTransactionAsync: async () => db.inTransaction,
      closeAsync: async () => {
        if (db.open) {
          db.close();
          handles.delete(db);
        }
      },
      reopen: () => {
        db = new Database(filename);
        handles.add(db);
      },
    };
  }
  const getDb = async () => (cached ??= open("kaata.db"));
  class SessionChangedError extends Error {}
  const auth = {
    SessionChangedError,
    captureCurrentSession: async () => ({
      bindingVersion: version,
      jwt: currentJWT,
      accountId: currentAccount,
    }),
    applyForUnchangedLocalSession: async (s: any, work: () => Promise<any>) => {
      if (s.bindingVersion !== version || s.jwt !== currentJWT || s.accountId !== currentAccount)
        throw new SessionChangedError();
      return work();
    },
  };
  const createModule = () =>
    compileUI(
      "../personal-backup-db",
      {
        "expo-file-system": { File },
        "expo-sqlite": {
          defaultDatabaseDirectory: dir,
          openDatabaseAsync: async (name: string) => open(name),
          backupDatabaseAsync: async ({ sourceDatabase, destDatabase }: any) => {
            await destDatabase.closeAsync();
            await sourceDatabase.db.backup(destDatabase.filename);
            destDatabase.reopen();
          },
        },
        "@noble/hashes/sha256": { sha256 },
        "../constants/env": { BACKEND_URL_FALLBACK: "https://trusted.example" },
        "./auth": auth,
        "./deletion-undo": { withFinalizedDeletions: (work: () => Promise<unknown>) => work() },
        "./db-tx": { DB_NAME: "kaata.db", getDb },
        "./drive-backup": require("../drive-backup"),
        "./transaction-model": require("../transaction-model"),
        "./bill-rollback": require("../bill-rollback"),
        "./inventory-state": require("../inventory-state"),
        "./cash-book-model": require("../cash-book-model"),
        "./hawala-model": require("../hawala-model"),
        "./db-backup": {
          PERSONAL_BACKUP_EXPORT: "kaata.personal.export.db",
          PERSONAL_BACKUP_RESTORE_STAGE: "kaata.personal.restore.db",
          PERSONAL_BACKUP_RESTORE_MARKER: "kaata.personal.restore.json",
          PERSONAL_BACKUP_RESTORE_MARKER_SCRATCH: "kaata.personal.restore.json.tmp",
          PERSONAL_BACKUP_RESTORE_PARKED: "kaata.personal.original.db",
          PERSONAL_BACKUP_JOINED_RECOVERY_KEY: "personal_backup_joined_recovery_account",
        },
        "./trust/account-id": { buildLocalAccountId: localAccount },
      },
      {
        fetch: async (url: string, options: any) => {
          fetchCount++;
          assert.equal(url, "https://trusted.example/v1/vaults", "never use imported backend URL");
          assert.equal(options.headers.Authorization, `Bearer ${currentJWT}`);
          beforeFetch?.();
          await waitForNetwork;
          return { ok: cloudAllowed, json: async () => ({ vaults: remote }) };
        },
      },
    );
  const module = createModule();
  function sql(query: string, ...args: any[]) {
    const db = new Database(dbPath);
    try {
      return db.prepare(query).run(...args);
    } finally {
      db.close();
    }
  }
  function rows(query: string) {
    const db = new Database(dbPath);
    try {
      return db.prepare(query).all();
    } finally {
      db.close();
    }
  }
  function metadata(key: string, value: string) {
    sql("INSERT OR REPLACE INTO app_meta VALUES(?,?)", key, value);
  }
  metadata("install_id", INSTALL);
  metadata("installed_at_unix_ms", "1234");
  metadata("mesh_device_ed25519_pubkey", PUB);
  if (account) metadata("account_id", account);
  function seed(ledger = true) {
    sql("INSERT INTO users VALUES('self',?,1)", account);
    sql("INSERT INTO vaults VALUES(?,?,?,?,1,NULL)", VAULT, account, account ? 1 : null, PUB);
    sql(
      "INSERT INTO vault_members_mirror VALUES(?,?,'owner',1,NULL)",
      VAULT,
      account ?? localAccount(PUB),
    );
    sql(
      "INSERT INTO event_log VALUES('genesis',?,'vault_member_added',?,NULL,NULL)",
      VAULT,
      JSON.stringify({ role: "owner", account_id: account ?? localAccount(PUB) }),
    );
    sql(
      "INSERT INTO event_log VALUES('currency',?,'vault_setting_set',?,NULL,NULL)",
      VAULT,
      JSON.stringify({ key: "enabled_currencies", value: '["AFN"]' }),
    );
    sql("INSERT INTO event_log VALUES('profile',?,'shop_profile_updated','{}',NULL,NULL)", VAULT);
    if (ledger) {
      sql("INSERT INTO relationships VALUES('person',?,'self',NULL)", VAULT);
      sql("INSERT INTO entries(id,vault_id,note) VALUES('tally',?,'Keep this tally')", VAULT);
    }
  }
  async function close() {
    if (cached) {
      await cached.closeAsync();
      cached = null;
    }
  }
  async function boot() {
    await close();
    return createModule().finishPendingPersonalBackupRestore();
  }
  return {
    module,
    sql,
    rows,
    metadata,
    seed,
    boot,
    close,
    dir,
    failMove,
    remote,
    get fetchCount() {
      return fetchCount;
    },
    switchAccount: (value: string | null) => {
      version++;
      currentAccount = value;
      currentJWT = value ? jwt(value) : null;
    },
    expireSession: () => {
      version++;
      currentJWT = null;
    },
    onFetch: (fn: () => void) => {
      beforeFetch = fn;
    },
    /** The server answers only after the returned function is called. */
    holdNetwork: () => {
      let answer!: () => void;
      waitForNetwork = new Promise<void>((resolve) => (answer = resolve));
      return answer;
    },
    denyCloud: () => {
      cloudAllowed = false;
    },
    allowCloud: () => {
      cloudAllowed = true;
    },
    read: (name: string) => new Uint8Array(readFileSync(path.join(dir, name))),
    exists: (name: string) => existsSync(path.join(dir, name)),
  };
}
async function errorCode(work: () => Promise<unknown>, code: string) {
  let caught: any;
  try {
    await work();
  } catch (error) {
    caught = error;
  }
  checks++;
  assert.equal(caught?.code, code);
}
async function exported(f: ReturnType<typeof fixture>, { localOnly = false } = {}) {
  const result = await f.module.createPersonalBackupSnapshot(false, { localOnly });
  try {
    return result.file.bytesSync() as Uint8Array;
  } finally {
    result.dispose();
  }
}
async function billPreviews() {
  const source = fixture("bill-previews", ACCOUNT);
  source.seed(false);
  const relationship = randomUUID();
  source.sql("INSERT INTO relationships VALUES(?,?,'self',NULL)", relationship, VAULT);
  const confirmedDate = "2026-12-14",
    draftDate = "2026-12-15";
  function preview(
    name: string,
    type: "entry_created" | "entry_amended" | "entry_deleted",
    owner = ACCOUNT,
  ) {
    const entry = randomUUID(),
      id = randomUUID(),
      mutation_id = randomUUID();
    const hlc = { pms: 123456, l: 2, did: INSTALL };
    const bill = {
      customer: "Rashid",
      customer_id: TARGET,
      relationship_id: relationship,
      entry_id: entry,
      items: [{ name: "Tea", qty_milli: 1000, unit_minor: 5000 }],
      discount_minor: 0,
      paid_minor: 500,
    };
    const base = {
      id,
      kind: "sale",
      amount_minor: 5000,
      currency: "AFN",
      date: draftDate,
      category: "",
      note: "",
      deleted: false,
      revision: type === "entry_created" ? 0 : 1,
      bill,
    };
    const confirmed =
      type === "entry_created"
        ? null
        : JSON.stringify({
            ...base,
            mutation_id: randomUUID(),
            date: confirmedDate,
            bill: { ...bill, paid_minor: 1000 },
          });
    const removed = type === "entry_deleted";
    const pending = JSON.stringify({
      ...base,
      mutation_id,
      deleted: removed,
      posting: { type, entry, relationship, hlc, recorded: hlc.pms, deferred: false },
    });
    source.sql(
      `INSERT INTO book_transactions(vault_id,id,account_id,confirmed,pending,sending)
      VALUES(?,?,?,?,?,?)`,
      VAULT,
      id,
      owner,
      confirmed,
      pending,
      pending,
    );
    source.sql(
      `INSERT INTO entries(id,vault_id,relationship_id,current_event_id,note,field_hlcs,amount_afn,created_at,is_deleted,deleted_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      entry,
      VAULT,
      relationship,
      mutation_id,
      name,
      JSON.stringify({
        bill_balance: hlc,
        bill_pending: name === "newer" ? { ...hlc, l: 3 } : hlc,
      }),
      45,
      Date.parse(draftDate + "T12:00:00Z"),
      +removed,
      removed ? hlc.pms : null,
    );
    return { id, pending };
  }
  const own = preview("create", "entry_created");
  preview("change", "entry_amended");
  preview("remove", "entry_deleted");
  preview("newer", "entry_created");
  preview("other-create", "entry_created", OTHER);
  preview("other-change", "entry_amended", OTHER);
  const bytes = await exported(source);
  const copy = new Database(Buffer.from(bytes));
  try {
    assert.deepEqual(
      copy.prepare("SELECT note,amount_afn FROM entries ORDER BY note").all(),
      [
        { note: "change", amount_afn: 45 },
        { note: "create", amount_afn: 45 },
        { note: "newer", amount_afn: 45 },
        { note: "other-change", amount_afn: 40 },
        { note: "remove", amount_afn: 45 },
      ],
      "only foreign previews roll back during export",
    );
    assert.equal(
      copy
        .prepare("SELECT count(*) FROM book_transactions WHERE pending IS NOT NULL")
        .pluck()
        .get(),
      4,
    );
    ok(
      source.rows("SELECT * FROM entries WHERE amount_afn=45").length === 6,
      "rollback never touches the live book",
    );
  } finally {
    copy.close();
  }
  const target = fixture("bill-previews-restored", ACCOUNT);
  target.seed(false);
  target.metadata("install_id", TARGET);
  await target.module.stagePersonalBackupRestore(bytes);
  ok(await target.boot(), "portable bill previews restore safely on a new device");
  assert.deepEqual(
    target.rows(
      "SELECT note,amount_afn,is_deleted,deleted_at,created_at FROM entries ORDER BY note",
    ),
    ["change", "newer", "other-change", "remove"].map((note) => ({
      note,
      amount_afn: note === "newer" ? 45 : 40,
      is_deleted: 0,
      deleted_at: null,
      created_at: Date.parse((note === "newer" ? draftDate : confirmedDate) + "T12:00:00Z"),
    })),
    "new debts disappear, edits and deletes revert, a higher clock wins",
  );
  assert.deepEqual(
    target.rows(
      "SELECT note FROM entries WHERE json_extract(field_hlcs,'$.bill_pending') IS NOT NULL",
    ),
    [{ note: "newer" }],
  );
  ok(
    target.rows(
      "SELECT * FROM book_transactions WHERE sending IS NOT NULL OR (pending IS NOT NULL AND problem IS NULL)",
    ).length === 0,
    "no restored bill is ready to auto-post",
  );
  assert.deepEqual(
    target.rows("SELECT pending,problem FROM book_transactions WHERE id='" + own.id + "'"),
    [{ pending: own.pending, problem: "blocked" }],
    "owner can review the complete pending bill and posting",
  );
}
// A hawala that is still on its way exists nowhere else, so the copy has it.
// What a phone signed or downloaded stays behind.
async function unsentHawalas() {
  const source = fixture("unsent-hawalas", ACCOUNT);
  source.seed(false);
  const relationship = randomUUID();
  source.sql("INSERT INTO relationships VALUES(?,?,'self',NULL)", relationship, VAULT);
  function record(number: string, status: string, reason: string | null, owner = ACCOUNT) {
    const id = randomUUID(),
      entry = randomUUID();
    source.sql(
      "INSERT INTO hawala_outbox VALUES(?,?,?,1,?,?,?,?,?,0)",
      VAULT,
      id,
      owner,
      JSON.stringify({
        id,
        number,
        direction: "sent",
        origin: "",
        destination: "Herat",
        district: "",
        sender: {
          name: "Rashid",
          phone: "",
          relationship_id: relationship,
          settlement: "ledger",
        },
        recipient: { name: "Karim", phone: "", settlement: "cash" },
        currency: "AFN",
        amount_minor: 5000,
        occurred_at_ms: 1_700_000_000_000,
      }),
      JSON.stringify([entry]),
      status === "uncertain" ? '{"events":[]}' : null,
      status,
      reason,
    );
    if (status !== "refused")
      source.sql(
        "INSERT INTO entries(id,vault_id,relationship_id,hawala_id,note,field_hlcs,amount_afn,is_deleted) VALUES(?,?,?,?,?,?,50,0)",
        entry,
        VAULT,
        relationship,
        id,
        number,
        JSON.stringify({ hawala_pending: { pms: 1, l: 0, did: INSTALL } }),
      );
    return id;
  }
  record("1", "waiting", null);
  record("2", "uncertain", null);
  record("3", "refused", "credit_limit_exceeded");
  record("4", "waiting", null, OTHER);
  source.sql("INSERT INTO hawala_journal VALUES(?,?,1,'{}')", VAULT, randomUUID());
  source.metadata("hawala_cursor:" + VAULT, "7");
  const bytes = await exported(source);
  const copy = new Database(Buffer.from(bytes));
  const query = "SELECT json_extract(input,'$.number') AS number,request,status,reason FROM hawala_outbox ORDER BY 1";
  try {
    assert.deepEqual(copy.prepare(query).all(), [
      { number: "1", request: null, status: "waiting", reason: null },
      { number: "2", request: null, status: "uncertain", reason: null },
      { number: "3", request: null, status: "refused", reason: "credit_limit_exceeded" },
    ]);
    assert.deepEqual(copy.prepare("SELECT note FROM entries ORDER BY note").pluck().all(), ["1", "2"]);
    assert.equal(copy.prepare("SELECT count(*) FROM hawala_journal").pluck().get(), 0);
    assert.equal(
      copy.prepare("SELECT count(*) FROM app_meta WHERE key LIKE 'hawala_cursor:%'").pluck().get(),
      0,
      "A restored phone downloads the whole journal again",
    );
  } finally {
    copy.close();
  }
  ok(source.rows("SELECT * FROM entries").length === 3, "the live book keeps every amount");
  const target = fixture("unsent-hawalas-restored", ACCOUNT);
  target.seed(false);
  target.metadata("install_id", TARGET);
  await target.module.stagePersonalBackupRestore(bytes);
  ok(await target.boot(), "a backup with unsent hawalas restores");
  assert.deepEqual(target.rows(query), [
    { number: "1", request: null, status: "refused", reason: "restored" },
    { number: "2", request: null, status: "refused", reason: "restored" },
    { number: "3", request: null, status: "refused", reason: "credit_limit_exceeded" },
  ]);
  ok(
    target.rows("SELECT * FROM entries").length === 0,
    "they count again only once the server or the person says so",
  );
  for (const damage of [
    "UPDATE hawala_outbox SET account_id='" + OTHER + "'",
    "UPDATE hawala_outbox SET input='{}'",
    "UPDATE hawala_outbox SET entries='[\"x\"]'",
    "UPDATE hawala_outbox SET request='{}'",
  ]) {
    const broken = new Database(Buffer.from(bytes));
    broken.exec(damage);
    const next = fixture("unsent-hawalas-damaged-" + randomUUID(), ACCOUNT);
    await errorCode(
      () => next.module.stagePersonalBackupRestore(new Uint8Array(broken.serialize())),
      "invalid",
    );
    broken.close();
  }
}
/** Android keeps the process when Kaata is left with the back button. Opening it again runs
 *  the start once more, in the middle of whatever a backup was doing. */
async function startDuringBackupWork() {
  const EXPORT = "kaata.personal.export.db",
    RECEIPT = "kaata.personal.restore.json";
  const source = fixture("start-during-copy", ACCOUNT);
  source.seed();
  const start = (f: typeof source) => f.module.finishPendingPersonalBackupRestore();
  const until = async (seen: () => boolean) => {
    for (let turn = 0; turn < 1000 && !seen(); turn++) await new Promise((done) => setTimeout(done, 5));
    assert.ok(seen(), "the backup work reached the server");
  };

  const answerCopy = source.holdNetwork();
  const copying = source.module.createPersonalBackupSnapshot();
  await until(() => source.fetchCount === 1);
  assert.equal(await start(source), false, "a copy waiting for the server does not stop the start");
  await errorCode(() => source.module.createPersonalBackupSnapshot(), "busy");
  answerCopy();
  const copy = await copying;
  assert.equal(await start(source), false, "a finished copy in use does not stop the start");
  ok(source.exists(EXPORT), "the start leaves the copy in use alone");
  const bytes = copy.file.bytesSync() as Uint8Array;
  copy.dispose();
  ok(!source.exists(EXPORT), "the copy is still removed by its owner");
  writeFileSync(path.join(source.dir, EXPORT), "left over");
  assert.equal(await source.boot(), false);
  ok(!source.exists(EXPORT), "a cold start still clears a left over copy");

  const target = fixture("start-during-restore", ACCOUNT);
  const answerRestore = target.holdNetwork();
  const staging = target.module.stagePersonalBackupRestore(bytes).then(() => target.close());
  await until(() => target.fetchCount === 1);
  let started = false;
  const waiting = start(target).then((restored: boolean) => {
    started = true;
    return restored;
  });
  await new Promise((done) => setTimeout(done, 30));
  ok(!started, "the start waits for a restore that is still being prepared");
  answerRestore();
  await staging;
  assert.equal(await waiting, true, "the start then installs the prepared restore");
  ok(target.rows("SELECT * FROM entries").length === 1, "the restored tally is there");
  ok(!target.exists(RECEIPT), "nothing stays pending after it");

  const refused = fixture("start-during-refused-restore", ACCOUNT);
  const answerRefusal = refused.holdNetwork();
  const refusal = errorCode(
    () => refused.module.stagePersonalBackupRestore(bytes),
    "ownershipUnavailable",
  );
  await until(() => refused.fetchCount === 1);
  const afterRefusal = start(refused);
  refused.denyCloud();
  answerRefusal();
  await refusal;
  assert.equal(await afterRefusal, false, "a refused restore lets the start go on");

  const both = fixture("two-starts", ACCOUNT);
  await both.module.stagePersonalBackupRestore(bytes);
  await both.close();
  assert.deepEqual(
    await Promise.all([start(both), start(both)]),
    [true, false],
    "two starts at once install a restore once",
  );
  ok(both.rows("SELECT * FROM entries").length === 1, "two starts keep the restored tally");
}
async function upgradeMediaQueue() {
  // Portable backups deliberately omit attachments. A device upgrade, on
  // the other hand, must preserve the complete outbox, including retries.
  const raw = new Database(":memory:");
  const { runMigration064 } = compile(
    `const mediaOutboxSchema = ${JSON.stringify(mediaSchema)};
     const MIGRATION_064 = ${JSON.stringify(productPhotoMigration)};
     export ${declaration("../db", "runMigration064")}`,
    assert.fail,
  );
  const { runMigration063 } = compile(
    `const mediaOutboxSchema = ${JSON.stringify(billMediaSchema)};
     const MIGRATION_062 = ${JSON.stringify(pdfMigration)};
     const MIGRATION_063 = ${JSON.stringify(billMediaMigration)};
     export ${declaration("../db", "runMigration063")}`,
    assert.fail,
  );
  const db = {
    withTransactionAsync: async (work: () => Promise<void>) => {
      raw.exec("BEGIN");
      try {
        await work();
        raw.exec("COMMIT");
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    execAsync: async (sql: string) => raw.exec(sql),
    runAsync: async (sql: string, ...args: unknown[]) => raw.prepare(sql).run(...args),
  };
  try {
    raw.exec("CREATE TABLE schema_migrations(name TEXT PRIMARY KEY,applied_at INTEGER)");
    raw.exec(preBillMediaSchema.replace(",'pdf'", ""));
    raw.exec(`INSERT INTO tally_media_outbox VALUES
      ('photo','a','','phone','one','private','image','image/jpeg',X'00FF01',2,900,0,0),
      ('voice','b','user','phone','two','shared','voice','audio/mp4',X'0002FF',4,300,1,1)`);
    const rows = () => raw.prepare("SELECT * FROM tally_media_outbox ORDER BY id").all();
    const before = rows();
    const insertPdf = () =>
      raw.exec(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,attempts,next_at,blocked,sent) VALUES
        ('pdf','b','user','phone','two','shared','pdf','application/pdf',X'25504446',0,0,0,0)`);
    assert.throws(insertPdf, /CHECK constraint failed/);
    await runMigration063(db, true, true);
    assert.deepEqual(
      rows(),
      before.map((row) => ({ ...(row as object), bill_mutation: null })),
      "schema 063 preserves upload bytes and delivery status",
    );
    assert.deepEqual(raw.prepare("SELECT name FROM schema_migrations").all(), [
      { name: pdfMigration },
      { name: billMediaMigration },
    ]);
    assert.deepEqual(
      raw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'tally_media_%' ORDER BY name",
        )
        .all(),
      [{ name: "tally_media_next" }, { name: "tally_media_parent" }],
    );
    insertPdf();
    ok(rows().length === 3, "an upgraded queue accepts PDFs beside old photos and recordings");
    await assert.rejects(runMigration063(db, true, false), /UNIQUE constraint failed/);
    ok(rows().length === 3, "a failed rebuild rolls back the entire queue");
    raw.exec(
      "DELETE FROM schema_migrations WHERE name='063_bill_attachments'; DROP TABLE tally_media_outbox;",
    );
    raw.exec(preBillMediaSchema);
    insertPdf();
    await runMigration063(db, true, false);
    raw.exec(`INSERT INTO tally_media_outbox VALUES
      ('bill-photo','b','user','phone','sale','bill','image','image/jpeg',X'0102',0,0,0,0,'mutation')`);
    ok(rows().length === 2, "upgrading schema 062 keeps PDFs and accepts private bill media");
    const beforeProducts = rows();
    await runMigration064(db, true);
    assert.deepEqual(rows(), beforeProducts, "product migration preserves pending bill uploads");
    raw.exec(`INSERT INTO tally_media_outbox VALUES
      ('product-photo','b','user','phone','item','product','image','image/jpeg',X'0102',0,0,0,0,'mutation')`);
    ok(rows().length === 3, "product photos can wait alongside private bill media");
  } finally {
    raw.close();
  }
}

async function main() {
  await startDuringBackupWork();
  await upgradeMediaQueue();
  await billPreviews();
  await unsentHawalas();
  const source = fixture("ninja-source");
  source.seed();
  source.metadata("share_lang_pref", "ps");
  source.metadata("kaata_use", "hawala");
  const billSettings = {
    bill_language: "fa",
    bill_message_en: "",
    bill_message_fa: "سلام {name}\n\n{balances}",
    bill_message_ps: "{kaata} · سلامونه",
    share_bill_links: "false",
  };
  for (const [key, value] of Object.entries(billSettings)) {
    source.sql("INSERT INTO vault_settings(vault_id,key,value,hlc_pms,hlc_l,hlc_did,updated_at) VALUES(?,?,?,123,1,?,123)", VAULT, key, value, INSTALL);
    source.sql(
      "INSERT INTO event_log VALUES(?,?,'vault_setting_set',?,NULL,NULL)",
      key,
      VAULT,
      JSON.stringify({ key, value }),
    );
  }
  source.sql("UPDATE entries SET receipt_method='bank' WHERE id='tally'");
  source.metadata("pending_pair_tokens", "PAIR_SECRET_123");
  source.metadata("backend_url_override", "https://untrusted.example");
  source.metadata("pending_join:secret", "JOIN_SECRET_456");
  source.sql("INSERT INTO pending_invitations VALUES('INVITE_SECRET_789')");
  source.sql("INSERT INTO vault_credentials VALUES('VMC_SECRET_987')");
  source.sql(
    "INSERT INTO tab_links(tab_id,vault_id,party_token,invite_url,last_synced_at,rev,invitation_declined_at) VALUES('shared',?,'TOKEN_SECRET_654','URL_SECRET_321',1,99,1234)",
    VAULT,
  );
  source.sql("INSERT INTO tab_entries(id,tab_id,note,receipt_method) VALUES('shared-tally','shared','Shared history','cash')");
  source.sql("INSERT INTO tally_notes VALUES('note-1',?,'person','Review this','12.500')", VAULT);
  const product = JSON.stringify({
    id: INSTALL,
    mutation_id: TARGET,
    revision: 0,
    kind: "product",
    name: "Tea",
    sku: "T",
    unit: "kg",
    sizes: [
      { id: VAULT, name: "kg", factor: 1 },
      { id: TARGET, name: "bag", factor: 10 },
    ],
    category: "Food",
    currency: "AFN",
    price_minor: 1900,
    cost_minor: 1000,
    opening_milli: 5000,
    low_milli: 1000,
    archived: false,
  });
  source.sql(
    "INSERT INTO book_inventory(vault_id,kind,id,account_id,pending,sending) VALUES(?,'product',?,'',?,?)",
    VAULT,
    INSTALL,
    product,
    product,
  );
  const count = JSON.stringify({
    id: "AFN-2026-12-15",
    mutation_id: TARGET,
    revision: 0,
    kind: "day",
    opening_minor: 0,
    counted_minor: 2190,
  });
  source.sql(
    "INSERT INTO book_cashbook(vault_id,kind,id,account_id,pending,sending) VALUES(?,'day','AFN-2026-12-15','',?,?)",
    VAULT,
    count,
    count,
  );
  const cashExchange = JSON.stringify({
    id: INSTALL,
    mutation_id: TARGET,
    revision: 0,
    kind: "exchange",
    from_currency: "USD",
    to_currency: "AFN",
    from_minor: 20000,
    to_minor: 650000,
    date: "2026-12-16",
    note: "Market",
    voided: false,
  });
  source.sql(
    "INSERT INTO book_cashbook(vault_id,kind,id,account_id,pending,sending) VALUES(?,'exchange',?,'',?,?)",
    VAULT,
    INSTALL,
    cashExchange,
    cashExchange,
  );
  const sale = JSON.stringify({
    id: INSTALL,
    mutation_id: TARGET,
    revision: 0,
    kind: "sale",
    amount_minor: 1290,
    currency: "AFN",
    date: "2026-12-15",
    category: "Food",
    note: "Tea",
    deleted: false,
  });
  source.sql(
    "INSERT INTO book_transactions(vault_id,id,account_id,pending,sending) VALUES(?,?,'',?,?)",
    VAULT,
    INSTALL,
    sale,
    sale,
  );
  for (const [id, account, kind, mime, blocked, sent] of [
    ["IMAGE_SECRET_001", "", "image", "image/jpeg", 0, 0],
    ["VOICE_SECRET_002", OTHER, "voice", "audio/mp4", 1, 1],
    ["PDF_SECRET_003", "", "pdf", "application/pdf", 0, 0],
  ] as const) {
    source.sql(
      "INSERT INTO tally_media_outbox (id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,blocked,sent) VALUES(?,?,?,?,?,'private',?,?,?,?,?)",
      id,
      VAULT,
      account,
      INSTALL,
      "entry",
      kind,
      mime,
      Buffer.from("BINARY_" + id),
      blocked,
      sent,
    );
  }
  source.sql(
    "INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data,bill_mutation) VALUES('receipt',?,'',?,'bill-id','bill','pdf','application/pdf',?,'queued')",
    VAULT,
    INSTALL,
    Buffer.from("BINARY_BILL_SECRET_004"),
  );
  const bytes = await exported(source, { localOnly: true });
  assert.equal(source.fetchCount, 0, "a Ninja file export makes no request");
  for (const secret of [
    "PAIR_SECRET_123",
    "JOIN_SECRET_456",
    "INVITE_SECRET_789",
    "VMC_SECRET_987",
    "TOKEN_SECRET_654",
    "URL_SECRET_321",
    "BINARY_IMAGE_SECRET_001",
    "BINARY_VOICE_SECRET_002",
    "BINARY_PDF_SECRET_003",
    "BINARY_BILL_SECRET_004",
    "untrusted.example",
  ])
    ok(!Buffer.from(bytes).includes(Buffer.from(secret)), `portable bytes remove ${secret}`);
  ok(
    source.rows("SELECT token FROM pending_invitations").length === 1,
    "source invitations remain untouched",
  );
  ok(source.rows("SELECT note FROM entries").length === 1, "source ledger untouched");
  ok(source.rows("SELECT * FROM tally_media_outbox").length === 4, "source upload queue untouched");
  const target = fixture("ninja-target");
  target.seed(false);
  await errorCode(
    () => target.module.createPersonalBackupSnapshot(true, { requireData: true }),
    "empty",
  );
  target.metadata("install_id", TARGET);
  target.metadata("installed_at_unix_ms", "5678");
  await target.module.stagePersonalBackupRestore(bytes);
  ok(target.rows("SELECT * FROM entries").length === 0, "staging never changes live ledger");
  assert.equal(await target.boot(), true, "reports a successfully installed backup");
  assert.equal(await target.boot(), false, "does not repeat the success on the next boot");
  assert.deepEqual(
    target.rows("SELECT * FROM vault_settings ORDER BY key"),
    source.rows("SELECT * FROM vault_settings ORDER BY key"),
    "per-Kaata bill settings retain their templates, reset, link choice, scope and timestamps",
  );
  assert.deepEqual(
    target.rows("SELECT * FROM event_log WHERE event_type='vault_setting_set' ORDER BY event_id"),
    source.rows("SELECT * FROM event_log WHERE event_type='vault_setting_set' ORDER BY event_id"),
    "bill settings history is retained with the restored projection",
  );
  assert.deepEqual(
    target.rows("SELECT value FROM app_meta WHERE key='share_lang_pref'"),
    [{ value: "ps" }],
    "books without a language override retain the legacy preference",
  );
  assert.deepEqual(target.rows("SELECT value FROM app_meta WHERE key='kaata_use'"), [
    { value: "hawala" },
  ]);
  assert.deepEqual(target.rows("SELECT receipt_method FROM entries"), [{ receipt_method: "bank" }]);
  assert.deepEqual(target.rows("SELECT receipt_method FROM tab_entries"), [
    { receipt_method: "cash" },
  ]);
  ok(!target.rows("SELECT * FROM tally_media_outbox").length, "restoring never enqueues media");
  assert.deepEqual(
    target.rows("SELECT pending,sending,problem FROM book_inventory"),
    [{ pending: product, sending: null, problem: "blocked" }],
    "restore preserves stock but requires review before upload",
  );
  assert.deepEqual(
    target.rows("SELECT pending,sending,problem FROM book_cashbook ORDER BY kind"),
    [
      { pending: count, sending: null, problem: "blocked" },
      { pending: cashExchange, sending: null, problem: "blocked" },
    ],
    "restored cash counts and both exchange amounts need review before upload",
  );
  assert.deepEqual(
    target.rows("SELECT pending,sending,problem FROM book_transactions"),
    [{ pending: sale, sending: null, problem: "blocked" }],
    "the restored sale is visible but needs review before transmission",
  );
  assert.deepEqual(
    source.rows("SELECT sending,problem FROM book_transactions"),
    [{ sending: sale, problem: null }],
    "the original phone can still finish its upload",
  );
  ok(
    (target.rows("SELECT note FROM entries")[0] as any).note === "Keep this tally",
    "Ninja restore retains data",
  );
  ok(
    (target.rows("SELECT number_text FROM tally_notes WHERE note='Review this'")[0] as any)
      .number_text === "12.500",
    "portable restore retains tally notes and their optional number",
  );
  ok(
    (target.rows("SELECT value FROM app_meta WHERE key='install_id'")[0] as any).value === TARGET,
    "target install identity survives",
  );
  ok(
    (target.rows("SELECT value FROM app_meta WHERE key='installed_at_unix_ms'")[0] as any).value ===
      "5678",
    "target install time survives",
  );
  ok(
    (target.rows("SELECT value FROM app_meta WHERE key='mesh_device_ed25519_pubkey'")[0] as any)
      .value === PUB,
    "public mirror remains for normal retirement",
  );
  ok(
    (target.rows("SELECT party_token,invite_url FROM tab_links")[0] as any).party_token === null,
    "bearer token not restored",
  );
  ok(
    (target.rows("SELECT invitation_declined_at FROM tab_links")[0] as any)
      .invitation_declined_at === 1234,
    "portable restore retains the declined invitation status",
  );
  ok(!target.exists("kaata.personal.restore.json"), "successful restore clears pending receipt");
  const preExchange = fixture("before-cash-exchanges", null, 66);
  preExchange.seed();
  preExchange.sql(
    "INSERT INTO book_cashbook(vault_id,kind,id,account_id,pending) VALUES(?,'day','AFN-2026-12-15','',?)",
    VAULT,
    count,
  );
  const postExchange = fixture("after-cash-exchanges");
  await postExchange.module.stagePersonalBackupRestore(await exported(preExchange));
  await postExchange.boot();
  assert.deepEqual(postExchange.rows("SELECT pending FROM book_cashbook"), [{ pending: count }]);
  await errorCode(() => target.module.stagePersonalBackupRestore(bytes), "notEmpty");
  const oldSource = fixture("before-tally-notes", null, 51);
  oldSource.seed();
  const oldBackup = await exported(oldSource);
  const updated = fixture("after-tally-notes");
  await updated.module.stagePersonalBackupRestore(oldBackup);
  await updated.boot();
  ok(updated.rows("SELECT * FROM entries").length === 1, "pre-notes backup restores on update");
  const textOnly = fixture("text-only-tally-notes", null, 52);
  textOnly.seed();
  textOnly.sql("INSERT INTO tally_notes VALUES('note-2',?,'person','A text-only note')", VAULT);
  const upgraded = fixture("after-tally-note-numbers");
  await upgraded.module.stagePersonalBackupRestore(await exported(textOnly));
  await upgraded.boot();
  ok(
    (upgraded.rows("SELECT note FROM tally_notes")[0] as any).note === "A text-only note",
    "text-only tally note backups restore on update",
  );
  const beforeDecline = fixture("before-invitation-decline", null, 53);
  beforeDecline.seed();
  beforeDecline.sql("INSERT INTO tab_links(tab_id,vault_id,rev) VALUES('old-tab',?,0)", VAULT);
  const afterDecline = fixture("after-invitation-decline");
  await afterDecline.module.stagePersonalBackupRestore(await exported(beforeDecline));
  await afterDecline.boot();
  ok(
    afterDecline.rows("SELECT * FROM tab_links WHERE tab_id='old-tab'").length === 1,
    "shared links from a backup without decline metadata restore on update",
  );
  const beforeBindings = fixture("before-shared-bindings", null, 54);
  beforeBindings.seed();
  beforeBindings.sql("INSERT INTO tab_links(tab_id,vault_id,rev) VALUES('legacy-tab',?,0)", VAULT);
  beforeBindings.sql(
    "INSERT INTO tab_entries VALUES('legacy-entry','legacy-tab','Legacy shared history')",
  );
  beforeBindings.sql(
    "INSERT INTO tab_outbox VALUES('legacy-intent','legacy-tab','append',0,NULL,NULL,'{}')",
  );
  const afterBindings = fixture("after-shared-bindings");
  await afterBindings.module.stagePersonalBackupRestore(await exported(beforeBindings));
  await afterBindings.boot();
  ok(
    afterBindings.rows("SELECT * FROM tab_entries WHERE id='legacy-entry'").length === 1,
    "schema54 shared history restores on the current schema",
  );
  ok(
    afterBindings.rows("SELECT * FROM tab_outbox WHERE id='legacy-intent'").length === 1,
    "schema54 queued intent is preserved for the normal boot migration",
  );
  const beforeMedia = fixture("before-tally-media", null, 55);
  beforeMedia.seed();
  const afterMedia = fixture("after-tally-media");
  await afterMedia.module.stagePersonalBackupRestore(await exported(beforeMedia));
  await afterMedia.boot();
  ok(
    afterMedia.rows("SELECT * FROM entries").length === 1,
    "schema55 restores on the current schema",
  );
  const beforeTransactions = fixture("before-transactions", null, 56);
  beforeTransactions.seed();
  const afterTransactions = fixture("after-transactions");
  await afterTransactions.module.stagePersonalBackupRestore(await exported(beforeTransactions));
  await afterTransactions.boot();
  ok(
    afterTransactions.rows("SELECT * FROM entries").length === 1,
    "schema56 restores on the current schema",
  );
  const beforeStock = fixture("before-stock", null, 57);
  beforeStock.seed();
  const afterStock = fixture("stock");
  await afterStock.module.stagePersonalBackupRestore(await exported(beforeStock));
  await afterStock.boot();
  ok(
    afterStock.rows("SELECT * FROM entries").length === 1,
    "schema57 restores on the current schema",
  );
  const beforeTransfers = fixture("before-transfers", null, 58);
  beforeTransfers.seed();
  const afterTransfers = fixture("after-transfers");
  await afterTransfers.module.stagePersonalBackupRestore(await exported(beforeTransfers));
  ok(await afterTransfers.boot(), "schema58 restores without transfer metadata");
  const beforeReceipts = fixture("before-receipts", null, 59);
  const beforePdf = fixture("before-pdf", null, 61);
  beforePdf.seed();
  const afterPdf = fixture("after-pdf");
  await afterPdf.module.stagePersonalBackupRestore(await exported(beforePdf));
  ok(await afterPdf.boot(), "schema61 restores with its original media queue constraints");
  const beforeBillMedia = fixture("before-bill-media", null, 62);
  beforeBillMedia.seed();
  const afterBillMedia = fixture("after-bill-media");
  await afterBillMedia.module.stagePersonalBackupRestore(await exported(beforeBillMedia));
  ok(await afterBillMedia.boot(), "schema62 restores with its original media queue constraints");
  const beforeProducts = fixture("before-product-photos", null, 63);
  beforeProducts.seed();
  const afterProducts = fixture("after-product-photos");
  await afterProducts.module.stagePersonalBackupRestore(await exported(beforeProducts));
  ok(await afterProducts.boot(), "schema63 restores without the product scope");
  const beforeHawalas = fixture("before-hawalas", null, 64);
  beforeHawalas.seed();
  const afterHawalas = fixture("after-hawalas");
  await afterHawalas.module.stagePersonalBackupRestore(await exported(beforeHawalas));
  ok(await afterHawalas.boot(), "schema64 restores without hawala postings");
  const withHawala = fixture("with-hawala");
  withHawala.seed();
  withHawala.sql("UPDATE entries SET hawala_id=? WHERE id='tally'", TARGET);
  const restoredHawala = fixture("restored-hawala");
  await restoredHawala.module.stagePersonalBackupRestore(await exported(withHawala));
  ok(await restoredHawala.boot(), "hawala postings restore read-only");
  assert.deepEqual(restoredHawala.rows("SELECT hawala_id FROM entries"), [{ hawala_id: TARGET }]);
  assert.throws(() => restoredHawala.sql("UPDATE entries SET receipt_method='cash'"), /read-only/);
  const beforeHawalaCashAmounts = fixture("before-hawala-cash-amounts", null, 67);
  beforeHawalaCashAmounts.seed();
  const restoredLegacyAmounts = fixture("restored-legacy-hawala-cash-amounts");
  await restoredLegacyAmounts.module.stagePersonalBackupRestore(
    await exported(beforeHawalaCashAmounts),
  );
  ok(await restoredLegacyAmounts.boot(), "schema67 restores without cached commission amounts");
  for (const version of [72, 73]) {
    const old = fixture("before-numbers-" + version, null, version);
    old.seed();
    const restored = fixture("upgrade-" + version);
    await restored.module.stagePersonalBackupRestore(await exported(old));
    ok(await restored.boot(), "restore a book before customer numbers at " + version);
  }
  const beforeOffline = fixture("before-hawala-offline", null, 68);
  beforeOffline.seed();
  const afterOffline = fixture("after-hawala-offline");
  await afterOffline.module.stagePersonalBackupRestore(await exported(beforeOffline));
  ok(await afterOffline.boot(), "schema68 restores without unsent hawalas");
  for (const restored of [afterOffline, target]) {
    assert.deepEqual(restored.rows("SELECT key,value FROM app_meta WHERE key GLOB 'history_check_320:*'"),
      [{ key: "history_check_320:" + VAULT, value: '{"through":0,"due":0}' }],
      "both 3.1.1 and 3.2.0 copies request fresh verification on the destination");
    assert.deepEqual(restored.rows("SELECT * FROM sync_state"), []);
  }
  const beforeCash = fixture("before-cash", null, 60);
  beforeCash.seed();
  const afterCash = fixture("after-cash");
  await afterCash.module.stagePersonalBackupRestore(await exported(beforeCash));
  ok(await afterCash.boot(), "schema60 restores without cash counts");
  beforeReceipts.seed();
  beforeReceipts.sql(
    "UPDATE entries SET transfer_id=?,transfer_side='from' WHERE id='tally'",
    TARGET,
  );
  const afterReceipts = fixture("after-receipts");
  await afterReceipts.module.stagePersonalBackupRestore(await exported(beforeReceipts));
  ok(await afterReceipts.boot(), "schema59 restores without receipt methods");
  assert.deepEqual(afterReceipts.rows("SELECT transfer_id,transfer_side FROM entries"), [
    { transfer_id: TARGET, transfer_side: "from" },
  ]);
  assert.throws(
    () => afterReceipts.sql("UPDATE entries SET note='changed' WHERE id='tally'"),
    /Transfer entries must be reversed together/,
    "the restored trigger still protects both transfer sides",
  );
  const withOnlySales = fixture("only-sales");
  withOnlySales.seed(false);
  withOnlySales.sql(
    "INSERT INTO book_transactions(vault_id,id,account_id,pending) VALUES(?,?,'',?)",
    VAULT,
    INSTALL,
    sale,
  );
  await errorCode(() => withOnlySales.module.stagePersonalBackupRestore(bytes), "notEmpty");
  const withQueuedMedia = fixture("pending-target-media");
  withQueuedMedia.seed(false);
  withQueuedMedia.sql(
    "INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data) VALUES('file',?,'',?,'entry','private','voice','audio/mp4',X'01')",
    VAULT,
    INSTALL,
  );
  await errorCode(() => withQueuedMedia.module.stagePersonalBackupRestore(bytes), "notEmpty");
  await errorCode(
    () => withQueuedMedia.module.createPersonalBackupSnapshot(false, { requireData: true }),
    "empty",
  );
  const signed = fixture("signed-source", ACCOUNT);
  signed.seed();
  const signedBytes = await exported(signed);
  ok(signed.fetchCount === 2, "export verifies current server ownership before and after snapshot");
  const offlineSource = fixture("signed-offline-file-source", ACCOUNT);
  offlineSource.seed();
  offlineSource.denyCloud();
  offlineSource.sql("INSERT INTO vaults VALUES(?,?,?,?,0,NULL)", TARGET, OTHER, 1, PUB);
  offlineSource.sql(
    "INSERT INTO vault_members_mirror VALUES(?,?,'editor',1,NULL)",
    TARGET,
    ACCOUNT,
  );
  offlineSource.sql(
    "INSERT INTO entries(id,vault_id,note) VALUES('joined',?,'PRIVATE_JOINED_OFFLINE')",
    TARGET,
  );
  offlineSource.sql(
    "INSERT INTO event_log VALUES('joined-pending',?,'entry_created','{}',NULL,NULL)",
    TARGET,
  );
  offlineSource.sql(
    "INSERT INTO event_log VALUES('owned-pending',?,'entry_created','{}',NULL,NULL)",
    VAULT,
  );
  const offline = await offlineSource.module.createPersonalBackupSnapshot(false, {
    localOnly: true,
    requireData: true,
  });
  let offlineBytes: Uint8Array;
  try {
    assert.deepEqual(offline.coverage, {
      included: 1,
      skipped: 1,
      skippedPending: 1,
      vaults: [VAULT],
    });
    offlineBytes = openDriveBackup(createDriveBackup(offline.file.bytesSync(), {}));
  } finally {
    offline.dispose();
  }
  ok(offlineSource.fetchCount === 0, "signed local export never calls Kaata Cloud");
  ok(
    !Buffer.from(offlineBytes).includes("PRIVATE_JOINED_OFFLINE") &&
      offlineSource.rows("SELECT * FROM entries WHERE id='joined'").length === 1,
    "skipped data is absent from the ZIP and retained on the phone",
  );
  const offlineTarget = fixture("signed-offline-file-target", ACCOUNT);
  offlineTarget.denyCloud();
  await errorCode(
    () => offlineTarget.module.stagePersonalBackupRestore(offlineBytes),
    "ownershipUnavailable",
  );
  assert(!offlineTarget.exists("kaata.personal.restore.json"));
  offlineTarget.allowCloud();
  await offlineTarget.module.stagePersonalBackupRestore(offlineBytes);
  await offlineTarget.boot();
  assert.deepEqual(offlineTarget.rows("SELECT id FROM vaults"), [{ id: VAULT }]);
  assert.deepEqual(offlineTarget.rows("SELECT id FROM entries"), [{ id: "tally" }]);
  ok(
    offlineTarget.rows(
      "SELECT * FROM event_log WHERE event_id='owned-pending' AND server_acked_at IS NULL",
    ).length === 1,
    "the offline ZIP restores to the same account with pending changes intact",
  );
  await errorCode(
    () =>
      offlineSource.module.createPersonalBackupSnapshot(false, {
        localOnly: true,
        expectedSession: { bindingVersion: -1, jwt: jwt(ACCOUNT), accountId: ACCOUNT },
      }),
    "sessionChanged",
  );
  offlineSource.sql("INSERT INTO vaults VALUES(?,?,?,?,0,NULL)", OTHER, ACCOUNT, 1, PUB);
  await errorCode(
    () => offlineSource.module.createPersonalBackupSnapshot(false, { localOnly: true }),
    "ownership",
  );
  assert.equal(
    offlineSource.fetchCount,
    0,
    "an ambiguous local book fails without using the network",
  );
  const staleOwner = fixture("stale-export-owner", ACCOUNT);
  staleOwner.seed();
  staleOwner.remote[0].role = "editor";
  await errorCode(() => exported(staleOwner), "noOwnedVaults");
  const localOnly = fixture("signed-local-only", ACCOUNT);
  localOnly.seed();
  localOnly.sql("UPDATE vaults SET account_id=NULL,registered_with_server_at=NULL");
  localOnly.sql("UPDATE vault_members_mirror SET account_id=?", localAccount(PUB));
  localOnly.remote.length = 0;
  const localBytes = await exported(localOnly);
  const localTarget = fixture("signed-local-target", ACCOUNT);
  localTarget.remote.length = 0;
  await localTarget.module.stagePersonalBackupRestore(localBytes);
  await localTarget.boot();
  ok(
    localTarget.rows("SELECT * FROM entries").length === 1,
    "signed unregistered local-owner book survives",
  );
  const boundSetup = fixture("signed-pristine-after-ninja", ACCOUNT);
  boundSetup.seed(false);
  boundSetup.sql(
    "INSERT INTO vault_members_mirror VALUES(?,?,'owner',1,2)",
    VAULT,
    localAccount(PUB),
  );
  await boundSetup.module.stagePersonalBackupRestore(signedBytes);
  await boundSetup.boot();
  ok(
    boundSetup.rows("SELECT * FROM entries").length === 1,
    "ordinary sign-in retired owner sentinel is still pristine",
  );
  const signedTarget = fixture("signed-target", ACCOUNT);
  signedTarget.metadata("install_id", TARGET);
  await signedTarget.module.stagePersonalBackupRestore(signedBytes);
  ok(signedTarget.fetchCount === 1, "signed restore checks authoritative owner");
  await signedTarget.boot();
  ok(signedTarget.fetchCount === 2, "boot repeats owner verification");
  const wrong = fixture("wrong-account", OTHER);
  await errorCode(() => wrong.module.stagePersonalBackupRestore(signedBytes), "differentAccount");
  const signedOut = fixture("signed-out", ACCOUNT);
  signedOut.expireSession();
  await errorCode(
    () => signedOut.module.stagePersonalBackupRestore(signedBytes),
    "differentAccount",
  );
  const foreign = fixture("foreign-member", ACCOUNT);
  foreign.seed();
  foreign.sql("UPDATE vaults SET account_id=?", OTHER);
  await errorCode(() => foreign.module.createPersonalBackupSnapshot(), "ownership");
  const member = fixture("member-not-owner", ACCOUNT);
  member.seed();
  member.sql("UPDATE vault_members_mirror SET role='editor'");
  member.remote[0].role = "editor";
  await errorCode(() => member.module.createPersonalBackupSnapshot(), "noOwnedVaults");

  const mixed = fixture("mixed-owner-and-member", ACCOUNT);
  mixed.seed();
  mixed.sql("INSERT INTO vaults VALUES(?,?,?,?,0,NULL)", TARGET, ACCOUNT, 1, PUB);
  mixed.sql("INSERT INTO vaults VALUES(?,?,?,?,0,100)", OTHER, ACCOUNT, 1, PUB);
  mixed.remote.push(
    { vault_id: TARGET, role: "manager", vault_trust_anchor_pubkey: PUB },
    { vault_id: OTHER, role: "viewer", vault_trust_anchor_pubkey: PUB },
  );
  // Simulate one missing local membership mirror and one explicit joined seat.
  mixed.sql("INSERT INTO vault_members_mirror VALUES(?,?,'viewer',1,NULL)", OTHER, ACCOUNT);
  mixed.metadata("active_vault_id", TARGET);
  mixed.metadata("default_vault_id", TARGET);
  mixed.sql("INSERT INTO users VALUES('PRIVATE_JOINED_CONTACT',NULL,0)");
  mixed.sql("INSERT INTO users VALUES('shared-contact',NULL,0)");
  mixed.sql("UPDATE relationships SET user_b_id='shared-contact' WHERE id='person'");
  mixed.sql(
    "INSERT INTO relationships VALUES('joined-only',?,'self','PRIVATE_JOINED_CONTACT')",
    TARGET,
  );
  mixed.sql("INSERT INTO relationships VALUES('joined-shared',?,'self','shared-contact')", OTHER);
  mixed.sql(
    "INSERT INTO entries(id,vault_id,note) VALUES('joined-tally',?,'PRIVATE_JOINED_TALLY')",
    TARGET,
  );
  mixed.sql(
    "INSERT INTO event_log VALUES('joined-event',?,'entry_created',?,NULL,NULL)",
    TARGET,
    JSON.stringify({ note: "PRIVATE_JOINED_EVENT" }),
  );
  mixed.sql(
    "INSERT INTO tab_links(tab_id,vault_id,party_token,last_synced_at,rev) VALUES('joined-tab',?,'PRIVATE_JOINED_TOKEN',1,1)",
    TARGET,
  );
  for (const vault of [VAULT, TARGET]) {
    mixed.sql("INSERT INTO tab_links(tab_id,vault_id,rev) VALUES('both-books',?,7)", vault);
    mixed.sql(
      "INSERT INTO tab_outbox(id,tab_id,attempts,payload,vault_id) VALUES(?,'both-books',0,?,?)",
      `pending-${vault}`,
      vault === VAULT ? "OWNED_INTENT" : "PRIVATE_JOINED_INTENT",
      vault,
    );
    mixed.sql(
      "INSERT INTO tab_failed_ops(id,tab_id,last_error,vault_id) VALUES(?,'both-books',?,?)",
      `failed-${vault}`,
      vault === VAULT ? "OWNED_FAILED" : "PRIVATE_JOINED_FAILED",
      vault,
    );
  }
  mixed.sql(
    "INSERT INTO tab_entries(id,tab_id,note) VALUES('both-entry','both-books','History in the owned book')",
  );
  mixed.sql(
    "INSERT INTO tab_settlements VALUES('both-settlement','both-books','Settled in the owned book')",
  );
  mixed.sql(
    "INSERT INTO tab_entries(id,tab_id,note) VALUES('joined-tab-entry','joined-tab','PRIVATE_JOINED_SHARED_TALLY')",
  );
  mixed.sql(
    "INSERT INTO tab_outbox(id,tab_id,attempts,next_at,last_error,payload,vault_id) VALUES('joined-op','joined-tab',0,NULL,NULL,?,?)",
    JSON.stringify({ note: "PRIVATE_JOINED_OP" }),
    TARGET,
  );
  const mixedBackup = await mixed.module.createPersonalBackupSnapshot();
  let mixedBytes: Uint8Array;
  try {
    assert.deepEqual(mixedBackup.coverage, {
      included: 1,
      skipped: 2,
      skippedPending: 1,
      vaults: [VAULT],
    });
    mixedBytes = mixedBackup.file.bytesSync();
    ok(
      !Buffer.from(mixedBytes).includes("PRIVATE_JOINED_"),
      "no skipped data remains in SQLite bytes",
    );
    ok(!Buffer.from(mixedBytes).includes(TARGET), "skipped active/default metadata is replaced");
  } finally {
    mixedBackup.dispose();
  }
  ok(mixed.rows("SELECT * FROM vaults").length === 3, "pruning never touches live Kaatas");
  ok(mixed.rows("SELECT * FROM tab_outbox").length === 3, "all pending edits remain on the phone");
  const mixedTarget = fixture("mixed-restore-target", ACCOUNT);
  await mixedTarget.module.stagePersonalBackupRestore(mixedBytes);
  await mixedTarget.boot();
  assert.deepEqual(mixedTarget.rows("SELECT id FROM vaults"), [{ id: VAULT }]);
  assert.deepEqual(mixedTarget.rows("SELECT id FROM users ORDER BY id"), [
    { id: "self" },
    { id: "shared-contact" },
  ]);
  assert.deepEqual(
    mixedTarget.rows(
      "SELECT value FROM app_meta WHERE key IN ('active_vault_id','default_vault_id')",
    ),
    [{ value: VAULT }, { value: VAULT }],
  );
  assert.deepEqual(
    mixedTarget.rows(
      "SELECT value FROM app_meta WHERE key='personal_backup_joined_recovery_account'",
    ),
    [{ value: ACCOUNT }],
  );
  assert.deepEqual(mixedTarget.rows("SELECT tab_id,vault_id FROM tab_links"), [
    { tab_id: "both-books", vault_id: VAULT },
  ]);
  assert.deepEqual(mixedTarget.rows("SELECT tab_id FROM tab_books"), [{ tab_id: "both-books" }]);
  assert.deepEqual(mixedTarget.rows("SELECT id FROM tab_entries"), [{ id: "both-entry" }]);
  assert.deepEqual(mixedTarget.rows("SELECT id FROM tab_settlements"), [{ id: "both-settlement" }]);
  assert.deepEqual(mixedTarget.rows("SELECT id,vault_id FROM tab_outbox"), [
    { id: `pending-${VAULT}`, vault_id: VAULT },
  ]);
  assert.deepEqual(mixedTarget.rows("SELECT id,vault_id FROM tab_failed_ops"), [
    { id: `failed-${VAULT}`, vault_id: VAULT },
  ]);

  const ownedPending = fixture("shared-book-owned-intent-only", ACCOUNT);
  ownedPending.seed();
  ownedPending.sql("INSERT INTO vaults VALUES(?,?,?,?,0,NULL)", TARGET, OTHER, 1, PUB);
  ownedPending.sql("INSERT INTO vault_members_mirror VALUES(?,?,'viewer',1,NULL)", TARGET, ACCOUNT);
  ownedPending.remote.push({ vault_id: TARGET, role: "viewer", vault_trust_anchor_pubkey: PUB });
  for (const vault of [VAULT, TARGET])
    ownedPending.sql(
      "INSERT INTO tab_links(tab_id,vault_id,rev) VALUES('owned-pending-book',?,1)",
      vault,
    );
  ownedPending.sql(
    "INSERT INTO tab_outbox(id,tab_id,payload,vault_id) VALUES('own-only','owned-pending-book','{}',?)",
    VAULT,
  );
  const ownedPendingCopy = await ownedPending.module.createPersonalBackupSnapshot();
  try {
    assert.deepEqual(
      ownedPendingCopy.coverage,
      { included: 1, skipped: 1, skippedPending: 0, vaults: [VAULT] },
      "owned intent must not be counted as skipped through the other binding",
    );
  } finally {
    ownedPendingCopy.dispose();
  }

  // 30 days after a kaata is deleted the server erases it and stops listing it, while the phone
  // keeps its row. Through 3.3.6 that stopped every later copy and refused the older ones.
  const withDeletedKaata = (name: string, archivedAt: number | null = 100, version?: number) => {
    const phone = fixture(name, ACCOUNT, version);
    phone.seed();
    phone.sql("INSERT INTO vaults VALUES(?,?,?,?,0,?)", TARGET, ACCOUNT, 1, PUB, archivedAt);
    phone.sql("INSERT INTO vault_members_mirror VALUES(?,?,'owner',1,NULL)", TARGET, ACCOUNT);
    phone.sql("INSERT INTO users VALUES('DELETED_CONTACT',NULL,0)");
    phone.sql(
      "INSERT INTO relationships VALUES('deleted-person',?,'self','DELETED_CONTACT')",
      TARGET,
    );
    phone.sql(
      "INSERT INTO entries(id,vault_id,note) VALUES('deleted-tally',?,'DELETED_TALLY')",
      TARGET,
    );
    phone.sql(
      "INSERT INTO event_log VALUES('deleted-event',?,'entry_created',?,1,NULL)",
      TARGET,
      JSON.stringify({ note: "DELETED_EVENT" }),
    );
    return phone;
  };
  const listed = { vault_id: TARGET, role: "owner", vault_trust_anchor_pubkey: PUB };
  const erasedKaata = withDeletedKaata("deleted-and-erased");
  const erasedCopy = await erasedKaata.module.createPersonalBackupSnapshot(false, {
    requireData: true,
  });
  try {
    assert.deepEqual(erasedCopy.coverage, {
      included: 1,
      skipped: 1,
      skippedPending: 0,
      vaults: [VAULT],
    });
    const erasedBytes = Buffer.from(erasedCopy.file.bytesSync());
    ok(
      erasedBytes.includes("Keep this tally") && !erasedBytes.includes("DELETED_"),
      "a copy goes on without a kaata that the server has erased",
    );
  } finally {
    erasedCopy.dispose();
  }
  ok(
    erasedKaata.rows("SELECT * FROM entries").length === 2,
    "the phone itself keeps the deleted kaata",
  );
  const recentlyDeleted = withDeletedKaata("deleted-still-listed");
  recentlyDeleted.remote.push(listed);
  const recentCopy = await recentlyDeleted.module.createPersonalBackupSnapshot();
  let recentBytes: Uint8Array;
  try {
    assert.deepEqual(
      recentCopy.coverage,
      { included: 2, skipped: 0, skippedPending: 0, vaults: [VAULT, TARGET] },
      "a deleted kaata stays in the copy while it can still come back",
    );
    recentBytes = recentCopy.file.bytesSync();
  } finally {
    recentCopy.dispose();
  }
  await errorCode(() => exported(withDeletedKaata("live-not-listed", null)), "ownership");
  const onlyErased = fixture("only-erased", ACCOUNT);
  onlyErased.seed();
  onlyErased.sql("UPDATE vaults SET archived_at=100");
  const onlyErasedBytes = await exported(onlyErased);
  onlyErased.remote.length = 0;
  await errorCode(() => exported(onlyErased), "noOwnedVaults");
  const signedOutErased = fixture("signed-out-deleted");
  signedOutErased.seed();
  signedOutErased.sql("INSERT INTO vaults VALUES(?,NULL,1,?,0,100)", TARGET, PUB);
  signedOutErased.sql(
    "INSERT INTO vault_members_mirror VALUES(?,?,'owner',1,NULL)",
    TARGET,
    localAccount(PUB),
  );
  await errorCode(() => exported(signedOutErased), "ownership");

  // The same for a restore: the server's list decides, for copies of every version.
  for (const version of [51, 54, 66, 74]) {
    const older = await exported(withDeletedKaata(`deleted-source-${version}`, 100, version), {
      localOnly: true,
    });
    ok(Buffer.from(older).includes("DELETED_TALLY"), "a copy made without the server has both");
    const phone = fixture(`deleted-target-${version}`, ACCOUNT);
    await phone.module.stagePersonalBackupRestore(older);
    assert.equal(await phone.boot(), true, `a copy of version ${version} comes back`);
    assert.deepEqual(phone.rows("SELECT id FROM vaults"), [{ id: VAULT }]);
    assert.deepEqual(phone.rows("SELECT id FROM entries"), [{ id: "tally" }]);
    assert.deepEqual(phone.rows("SELECT id FROM users"), [{ id: "self" }]);
    ok(
      !Buffer.from(phone.read("kaata.db")).includes("DELETED_"),
      "nothing of the erased kaata comes back",
    );
  }
  const stillListed = fixture("deleted-target-still-listed", ACCOUNT);
  stillListed.remote.push(listed);
  await stillListed.module.stagePersonalBackupRestore(recentBytes);
  await stillListed.boot();
  assert.deepEqual(stillListed.rows("SELECT id FROM vaults ORDER BY id"), [
    { id: VAULT },
    { id: TARGET },
  ]);
  const nothingLeft = fixture("deleted-target-nothing-left", ACCOUNT);
  nothingLeft.remote.length = 0;
  await errorCode(
    () => nothingLeft.module.stagePersonalBackupRestore(onlyErasedBytes),
    "ownership",
  );
  const liveNotListed = fixture("deleted-target-live-not-listed", ACCOUNT);
  await errorCode(
    async () =>
      liveNotListed.module.stagePersonalBackupRestore(
        await exported(withDeletedKaata("live-source", null), { localOnly: true }),
      ),
    "ownership",
  );

  const verificationUnavailable = fixture("owner-verification-unavailable", ACCOUNT);
  verificationUnavailable.seed();
  verificationUnavailable.denyCloud();
  await errorCode(
    () => verificationUnavailable.module.createPersonalBackupSnapshot(),
    "ownershipUnavailable",
  );
  const denied = fixture("server-denial", ACCOUNT);
  denied.denyCloud();
  await errorCode(
    () => denied.module.stagePersonalBackupRestore(signedBytes),
    "ownershipUnavailable",
  );
  const demoted = fixture("server-role", ACCOUNT);
  demoted.remote[0].role = "editor";
  await errorCode(() => demoted.module.stagePersonalBackupRestore(signedBytes), "ownership");
  const anchor = fixture("server-anchor", ACCOUNT);
  anchor.remote[0].vault_trust_anchor_pubkey = Buffer.alloc(32, 9).toString("base64");
  await errorCode(() => anchor.module.stagePersonalBackupRestore(signedBytes), "ownership");
  const race = fixture("session-race", ACCOUNT);
  race.onFetch(() => race.switchAccount(OTHER));
  await errorCode(() => race.module.stagePersonalBackupRestore(signedBytes), "sessionChanged");
  ok(
    !race.exists("kaata.personal.restore.json"),
    "late response cannot stage into changed session",
  );
  const late = fixture("late-tally");
  await late.module.stagePersonalBackupRestore(bytes);
  late.seed();
  await errorCode(() => late.boot(), "notEmpty");
  ok(late.rows("SELECT * FROM entries").length === 1, "late live edits preserved");
  ok(!late.exists("kaata.personal.restore.json"), "refused boot does not repeat forever");
  const secondary = fixture("secondary");
  secondary.seed(false);
  secondary.sql("INSERT INTO vaults VALUES(?,NULL,NULL,?,0,NULL)", OTHER, PUB);
  await errorCode(() => secondary.module.stagePersonalBackupRestore(bytes), "notEmpty");
  const edited = fixture("edited-setup");
  edited.seed(false);
  edited.sql(
    "INSERT INTO event_log VALUES('profile2',?,'shop_profile_updated','{}',NULL,NULL)",
    VAULT,
  );
  await errorCode(() => edited.module.stagePersonalBackupRestore(bytes), "notEmpty");
  const revoked = fixture("revoked-after-stage", ACCOUNT);
  await revoked.module.stagePersonalBackupRestore(signedBytes);
  revoked.remote[0].role = "viewer";
  await errorCode(() => revoked.boot(), "ownership");
  ok(
    revoked.rows("SELECT * FROM entries").length === 0,
    "revoked restore leaves original empty ledger",
  );
  const failed = fixture("rename-failure");
  await failed.module.stagePersonalBackupRestore(bytes);
  failed.failMove.add("kaata.personal.restore.db");
  await errorCode(() => failed.boot(), "invalid");
  ok(failed.exists("kaata.db"), "rename failure restores original path");
  ok(failed.rows("SELECT * FROM entries").length === 0, "rename failure never partly imports");
  const parked = fixture("crash-before-landing");
  await parked.module.stagePersonalBackupRestore(bytes);
  await parked.close();
  renameSync(
    path.join(parked.dir, "kaata.db"),
    path.join(parked.dir, "kaata.personal.original.db"),
  );
  assert.equal(await parked.boot(), false, "rolling back an interrupted restore is not success");
  ok(parked.rows("SELECT * FROM entries").length === 0, "interrupted parking rolls original back");
  const landed = fixture("crash-after-landing");
  await landed.module.stagePersonalBackupRestore(bytes);
  await landed.close();
  renameSync(
    path.join(landed.dir, "kaata.db"),
    path.join(landed.dir, "kaata.personal.original.db"),
  );
  renameSync(path.join(landed.dir, "kaata.personal.restore.db"), path.join(landed.dir, "kaata.db"));
  assert.equal(await landed.boot(), true, "reports an installed backup after interrupted cleanup");
  ok(landed.rows("SELECT * FROM entries").length === 1, "completed landing survives interruption");
  const malformed = fixture("malformed");
  await errorCode(
    () => malformed.module.stagePersonalBackupRestore(new Uint8Array(120)),
    "invalid",
  );
  const oversized = new Uint8Array(64 * 1024 * 1024 + 1);
  await errorCode(() => malformed.module.stagePersonalBackupRestore(oversized), "tooLarge");
  const tampered = fixture("tampered-staging");
  await tampered.module.stagePersonalBackupRestore(bytes);
  writeFileSync(path.join(tampered.dir, "kaata.personal.restore.db"), "wrong");
  await errorCode(() => tampered.boot(), "invalid");
  ok(
    tampered.rows("SELECT * FROM entries").length === 0,
    "staged hash mismatch preserves live ledger",
  );
  const damagedReceipt = fixture("damaged-receipt");
  await damagedReceipt.module.stagePersonalBackupRestore(bytes);
  writeFileSync(path.join(damagedReceipt.dir, "kaata.personal.restore.json"), "{");
  await errorCode(() => damagedReceipt.boot(), "invalid");
  ok(!damagedReceipt.exists("kaata.personal.restore.json"), "damaged pre-swap receipt is cleared");
  await damagedReceipt.boot();
  const noReceipt = fixture("parked-without-receipt");
  await noReceipt.module.stagePersonalBackupRestore(bytes);
  await noReceipt.close();
  renameSync(
    path.join(noReceipt.dir, "kaata.db"),
    path.join(noReceipt.dir, "kaata.personal.original.db"),
  );
  unlinkSync(path.join(noReceipt.dir, "kaata.personal.restore.json"));
  await noReceipt.boot();
  ok(
    noReceipt.rows("SELECT * FROM entries").length === 0 &&
      !noReceipt.exists("kaata.personal.original.db"),
    "missing receipt still rolls parked original back",
  );
  const partial = fixture("partial-landing");
  await partial.module.stagePersonalBackupRestore(bytes);
  await partial.close();
  renameSync(
    path.join(partial.dir, "kaata.db"),
    path.join(partial.dir, "kaata.personal.original.db"),
  );
  writeFileSync(path.join(partial.dir, "kaata.db"), "partial bytes");
  await errorCode(() => partial.boot(), "invalid");
  ok(partial.rows("SELECT * FROM entries").length === 0, "partial landing rolls original back");
  const legacy = fixture("legacy-source");
  legacy.seed();
  legacy.sql("CREATE TABLE _old_shopkeeper(name TEXT)");
  legacy.sql("INSERT INTO _old_shopkeeper VALUES('OLD_SECRET')");
  const legacyBytes = await exported(legacy);
  ok(
    !Buffer.from(legacyBytes).includes(Buffer.from("OLD_SECRET")),
    "legacy migration source is removed from portable copy",
  );
  const alterBytes = (sql: string) => {
    const filename = path.join(temporaryRoot, "altered.db");
    writeFileSync(filename, bytes);
    const db = new Database(filename);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
    const result = new Uint8Array(readFileSync(filename));
    unlinkSync(filename);
    return result;
  };
  const missingSchema = fixture("missing-schema");
  await errorCode(
    () =>
      missingSchema.module.stagePersonalBackupRestore(
        alterBytes(
          "INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data) VALUES('attack','book','','install','entry','private','image','image/jpeg',X'01')",
        ),
      ),
    "invalid",
  );
  for (const statement of [
    "ALTER TABLE vault_settings DROP COLUMN customer_number_event_id",
    "DELETE FROM schema_migrations WHERE name='074_customer_numbers'",
    "DELETE FROM schema_migrations WHERE name='067_cashbook_exchanges'",
    "DELETE FROM schema_migrations WHERE name='068_hawala_cash_amounts'",
    "DELETE FROM schema_migrations WHERE name='069_hawala_offline'",
    "DELETE FROM schema_migrations WHERE name='070_hawala_notes'",
    "DELETE FROM schema_migrations WHERE name='071_tab_proposals'",
    "ALTER TABLE tab_entries DROP COLUMN proposal_json",
    "DROP TABLE hawala_notes",
    "DROP TRIGGER immutable_hawala_note",
    "DROP TRIGGER hawala_note_shown",
    "DROP TABLE hawala_outbox",
    "DROP TABLE hawala_journal",
    "ALTER TABLE book_hawala_cash DROP COLUMN cash_out_minor",
    "DELETE FROM schema_migrations WHERE name='060_receipt_method'",
    "DELETE FROM schema_migrations WHERE name='061_book_cashbook'",
    "DELETE FROM schema_migrations WHERE name='062_tally_pdf'",
    "DELETE FROM schema_migrations WHERE name='063_bill_attachments'",
    "DELETE FROM schema_migrations WHERE name='065_hawalas'",
    "DROP TRIGGER immutable_hawala_entry",
    "DROP TABLE book_hawala_cash",
    "DROP INDEX book_cashbook_pending",
    "DROP TABLE book_cashbook",
    "DELETE FROM schema_migrations WHERE name='059_customer_transfers'",
    "ALTER TABLE entries DROP COLUMN receipt_method",
    "ALTER TABLE tab_entries DROP COLUMN receipt_method",
    "ALTER TABLE entries DROP COLUMN receipt_method; ALTER TABLE entries ADD COLUMN receipt_method TEXT",
    "DROP TRIGGER immutable_transfer_entry",
    "DROP TRIGGER immutable_transfer_entry; CREATE TRIGGER immutable_transfer_entry BEFORE UPDATE ON entries BEGIN SELECT 1; END",
    "DROP INDEX idx_customer_transfer_side",
    "DROP INDEX idx_customer_transfer_side; CREATE INDEX idx_customer_transfer_side ON entries(vault_id,transfer_id,transfer_side) WHERE transfer_id IS NOT NULL",
    "DROP TABLE book_transactions",
    "DROP TABLE book_inventory",
    "DROP INDEX book_inventory_pending",
    "DELETE FROM schema_migrations WHERE name='058_book_inventory'",
    "DROP INDEX book_transactions_pending",
    "DELETE FROM schema_migrations WHERE name='057_book_transactions'",
    "DROP TABLE tally_media_outbox",
    "DROP INDEX tally_media_next",
    "DELETE FROM schema_migrations WHERE name='056_tally_media_outbox'",
  ])
    await errorCode(
      () => missingSchema.module.stagePersonalBackupRestore(alterBytes(statement)),
      "unsupported",
    );
  await errorCode(
    () =>
      missingSchema.module.stagePersonalBackupRestore(alterBytes("DROP TABLE pending_invitations")),
    "unsupported",
  );
  const missingMigration = fixture("missing-migration");
  await errorCode(
    () =>
      missingMigration.module.stagePersonalBackupRestore(
        alterBytes("DELETE FROM schema_migrations WHERE name LIKE '001_%'"),
      ),
    "unsupported",
  );
  const inconsistentTallyMigration = fixture("inconsistent-tally-migration");
  await errorCode(
    () =>
      inconsistentTallyMigration.module.stagePersonalBackupRestore(
        alterBytes("DELETE FROM schema_migrations WHERE name='052_tally_notes'"),
      ),
    "unsupported",
  );
  const missingNumberColumn = fixture("missing-note-number-column");
  await errorCode(
    () =>
      missingNumberColumn.module.stagePersonalBackupRestore(
        alterBytes("ALTER TABLE tally_notes DROP COLUMN number_text"),
      ),
    "unsupported",
  );
  const inconsistentDecline = fixture("inconsistent-invitation-decline");
  await errorCode(
    () =>
      inconsistentDecline.module.stagePersonalBackupRestore(
        alterBytes("ALTER TABLE tab_links DROP COLUMN invitation_declined_at"),
      ),
    "unsupported",
  );
  await errorCode(
    () =>
      inconsistentDecline.module.stagePersonalBackupRestore(
        alterBytes("DELETE FROM schema_migrations WHERE name='054_shared_invitation_decline'"),
      ),
    "unsupported",
  );
  const reordered = fixture("upgraded-column-order");
  const inconsistentBindings = fixture("inconsistent-shared-bindings");
  await errorCode(
    () =>
      inconsistentBindings.module.stagePersonalBackupRestore(
        alterBytes("ALTER TABLE tab_links DROP COLUMN invitation_expires_at"),
      ),
    "unsupported",
  );
  await errorCode(
    () =>
      inconsistentBindings.module.stagePersonalBackupRestore(
        alterBytes("DROP TRIGGER tab_links_delete_book"),
      ),
    "unsupported",
  );
  await errorCode(
    () =>
      inconsistentBindings.module.stagePersonalBackupRestore(
        alterBytes("DROP INDEX idx_tab_outbox_scope"),
      ),
    "unsupported",
  );
  await reordered.module.stagePersonalBackupRestore(
    alterBytes(
      "DROP TABLE customer_groups; CREATE TABLE customer_groups(vault_id TEXT REFERENCES vaults(id),id TEXT PRIMARY KEY);",
    ),
  );
  ok(
    reordered.exists("kaata.personal.restore.json"),
    "semantically equivalent upgrade column order is accepted",
  );
  const weakened = fixture("weakened-constraint");
  await errorCode(
    () =>
      weakened.module.stagePersonalBackupRestore(
        alterBytes(
          `DROP TRIGGER hawala_note_saved;
          CREATE TABLE replacement(id TEXT PRIMARY KEY,vault_id TEXT,${entryColumns},transfer_id TEXT,transfer_side TEXT);
          ALTER TABLE replacement ${receiptColumn};
          ALTER TABLE replacement ADD COLUMN hawala_id TEXT;
          INSERT INTO replacement SELECT * FROM entries; DROP TABLE entries; ALTER TABLE replacement RENAME TO entries;
          ${transferSchema}
          ${hawalaSchema}
          ${hawalaNotesSchema}`,
        ),
      ),
    "unsupported",
  );
  console.log(`personal-backup-db: ${checks} checks passed`);
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const db of handles) if (db.open) db.close();
    assert.equal(path.dirname(temporaryRoot), temporaryParent);
    assert.ok(path.basename(temporaryRoot).startsWith("personal-backup-test-"));
    rmSync(temporaryRoot, { recursive: true, force: true });
  });
