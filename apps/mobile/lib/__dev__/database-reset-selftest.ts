// Exercise the real migrations and expo-sqlite transaction ordering on disposable files.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { lib, phone, startApp } from "./headless-phone";

const db = lib("db");
const tx = lib("db-tx");
const install = lib("install-id");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-db-reset-"));
const metadata = `
  CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  INSERT INTO app_meta VALUES('locale_pref','ps');
  CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);`;
const broken = metadata + `
  INSERT INTO schema_migrations VALUES('001_v0_to_users_relationships',1),('002_add_updated_at',2);
  CREATE TABLE scratch(id INTEGER PRIMARY KEY AUTOINCREMENT);
  DROP TABLE scratch;`;

async function close() {
  await (await tx.getDb()).closeAsync();
  tx._resetDbHandleForReset();
}

function fixture(sql: string, restored = false) {
  phone.dir = fs.mkdtempSync(path.join(root, "phone-"));
  const file = path.join(phone.dir, tx.DB_NAME);
  const source = restored ? path.join(root, randomUUID()) : file;
  const raw = new Database(source);
  raw.pragma("journal_mode = WAL");
  raw.exec(sql);
  raw.close();
  if (restored) fs.copyFileSync(source, file);
  return file;
}

async function otherWriter(delay: number) {
  for (let i = 0; i < delay; i++) await new Promise<void>((done) => setImmediate(done));
  const other = await tx.getDb();
  await other.withTransactionAsync(async () => {
    await other.getAllAsync("SELECT * FROM tab_outbox");
  });
}

async function race() {
  await startApp(path.join(root, "switch"));
  const markers = "SELECT name FROM schema_migrations ORDER BY name";
  const expected = await (await tx.getDb()).getAllAsync(markers);
  for (let delay = 0; delay <= 40; delay++) {
    await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
    const installId = randomUUID();
    const reset = db.resetAllLocalData({ freshInstallId: installId });
    assert.equal(tx.getAppMetaSync("install_id"), null);
    assert.equal(tx.getFirstRowSync("SELECT * FROM users"), null);
    await Promise.all([reset, otherWriter(delay)]);
    assert.equal(tx.getAppMetaSync("install_id"), installId);
    assert.equal(tx.getInstallIdSync(), installId);
    assert.equal(tx.getLocalSelfUserIdSync(), null);
    assert.equal(await db.getLocalSelf(), null);
    // A task already holding the shared connection can start just before boot.
    await Promise.all([otherWriter(delay), db.initDb({ installId })]);
    await db.initDb({ installId });
    const shared = await tx.getDb();
    assert.deepEqual(await shared.getAllAsync(markers), expected);
    assert.deepEqual(await shared.getAllAsync("PRAGMA foreign_key_check"), []);
  }
  // Account deletion owns this lock from the final data check through reset.
  await lib("projection").applyEventMutex.runExclusive(() => db.resetAllLocalData());
  await otherWriter(0);
  await close();
}

async function recovery() {
  for (const [restored, id] of [[false, randomUUID()], [true, null], [true, randomUUID()]] as const) {
    fixture(broken + (id ? `INSERT INTO app_meta VALUES('install_id','${id}');` : ""), restored);
    const result = await startApp(phone.dir);
    if (id) assert.equal(result.installId, id);
    assert.ok(result.installId);
    assert.equal(tx.getAppMetaSync("locale_pref"), "ps");
    await db.initDb(result);
    await otherWriter(0);
    await close();
  }

  for (const extra of [
    "CREATE TABLE users(id TEXT); INSERT INTO users VALUES('local');",
    "CREATE TABLE entries(id TEXT); INSERT INTO entries VALUES('ledger');",
    "CREATE TABLE event_log(sent INTEGER); INSERT INTO event_log VALUES(0);",
    "CREATE TABLE tally_media_outbox(id TEXT); INSERT INTO tally_media_outbox VALUES('pending');",
    'CREATE TABLE "some""thing"(id INTEGER); INSERT INTO "some""thing" VALUES(1);',
  ]) {
    const file = fixture(broken + extra, true);
    const before = fs.readFileSync(file);
    await assert.rejects(install.ensureInstallId(), /missing database objects/);
    await assert.rejects(db.initDb(), /missing database objects/);
    await close();
    assert.ok(before.equals(fs.readFileSync(file)), "unsafe file must remain byte-identical");
  }
}

// SQL differences from a clean copy at the last recorded step, captured
// with e51dad66 and a competing transaction after 0, 10, ... 240 ticks.
// The remaining objects come from that migration, so there is no database
// file or second copy of all 74 migrations in the test.
const delays = [0, 2, 2, 4, 4, 6, 6, 6, 7, 9, 11, 13, 14, 13, 15, 16, 74, 20, 22, 74, 25, 27, 29, 32, 35];
const damage: Record<number, string> = {
  90: `DROP TABLE pending_invitations; DROP TABLE vault_settings;
       ALTER TABLE entries DROP COLUMN field_hlcs; ALTER TABLE shop_profile DROP COLUMN field_hlcs;`,
  100: "DROP TABLE revocation_list; DROP TABLE vault_credentials;",
  140: "ALTER TABLE vault_members_mirror DROP COLUMN display_name;",
  180: "ALTER TABLE event_log DROP COLUMN push_attempts;",
  240: "DROP TABLE customer_groups;",
};

async function atStep(step: number) {
  if (!step) return fixture("CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
  const file = fixture(metadata + `CREATE TRIGGER stop_at_step BEFORE INSERT ON schema_migrations
    WHEN CAST(substr(NEW.name,1,3) AS INTEGER)>${step}
    BEGIN SELECT RAISE(ABORT,'end of fixture'); END;`);
  const installId = await install.ensureInstallId();
  const log = console.error;
  try {
    console.error = (...args) => { if (!String(args).includes("end of fixture")) log(...args); };
    await db.initDb({ installId }).catch((err: unknown) => assert.match(String(err), /end of fixture/));
  } finally {
    console.error = log;
  }
  const handle = await tx.getDb();
  assert.equal((await handle.getFirstAsync("SELECT count(*) AS n FROM schema_migrations")).n, step);
  await handle.execAsync("DROP TRIGGER stop_at_step");
  await close();
  return file;
}

async function recordedSteps() {
  const shape = async () => (await tx.getDb()).getAllAsync(
    `SELECT type,name,sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name NOT IN ('app_meta','schema_migrations','sqlite_sequence')
      ORDER BY type,name`,
  );
  await startApp(path.join(root, "reference"));
  const expected = await shape();
  await close();
  const snapshots = new Map<number, Buffer>();
  for (const [i, step] of delays.entries()) {
    const delay = i * 10;
    if (!snapshots.has(step)) snapshots.set(step, fs.readFileSync(await atStep(step)));
    phone.dir = fs.mkdtempSync(path.join(root, "old-"));
    const file = path.join(phone.dir, tx.DB_NAME);
    fs.writeFileSync(file, snapshots.get(step)!);
    if (damage[delay]) {
      const raw = new Database(file);
      raw.exec(damage[delay]);
      raw.close();
    }
    const result = await startApp(phone.dir);
    await db.initDb(result);
    assert.deepEqual(await shape(), expected, `incomplete schema at old delay ${delay}`);
    await close();
  }

  // A failed boot can populate both diagnostic tables. Where the captured
  // delay left a sound prefix, remove one recorded index to force the rescue.
  for (const [i, step] of delays.entries()) {
    const delay = i * 10;
    if (delay < 160) continue;
    phone.dir = fs.mkdtempSync(path.join(root, "diagnostics-"));
    const file = path.join(phone.dir, tx.DB_NAME);
    fs.writeFileSync(file, snapshots.get(step)!);
    const raw = new Database(file);
    raw.exec(damage[delay] ?? "DROP INDEX idx_event_log_by_device_hlc");
    raw.exec(`INSERT INTO mem_samples(at) VALUES(1);
              INSERT INTO crash_outbox(kind,created_at) VALUES('boot',1),('boot',2)`);
    raw.close();
    await startApp(phone.dir);
    assert.deepEqual(await shape(), expected, `diagnostic rows at delay ${delay}`);
    const shared = await tx.getDb();
    assert.equal(await shared.getFirstAsync("SELECT * FROM crash_outbox"), null);
    assert.equal(await shared.getFirstAsync("SELECT * FROM mem_samples"), null);
    await close();
  }

  const onePerson = `INSERT INTO users(id,display_name,is_local_self,created_at,updated_at)
                     VALUES('person','Private name',0,1,1)`;
  for (const [sql, message] of [
    ["DROP INDEX idx_event_log_by_device_hlc", "014 idx_event_log_by_device_hlc"],
    ["DROP TRIGGER event_log_state_machine_update", "014 event_log_state_machine_update"],
    [damage[180], "022 event_log.push_attempts"],
    [damage[240], "035 customer_groups"],
  ]) {
    const file = await atStep(74);
    const raw = new Database(file);
    raw.exec(sql);
    raw.exec(onePerson);
    raw.exec("DELETE FROM app_meta WHERE key='install_id'");
    raw.exec("INSERT INTO mem_samples(at) VALUES(9)");
    const person = raw.prepare("SELECT * FROM users").all();
    const schema = raw.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all();
    raw.close();
    for (let boot = 0; boot < 2; boot++) {
      await startApp(phone.dir);
      const shared = await tx.getDb();
      assert.deepEqual(await shared.getAllAsync("SELECT * FROM users"), person);
      assert.deepEqual(await shared.getAllAsync("SELECT at FROM mem_samples"), [{ at: 9 }]);
      assert.deepEqual(await shared.getAllAsync("SELECT name,sql FROM sqlite_master ORDER BY name"), schema);
      assert.deepEqual(await shared.getAllAsync("SELECT stage,message FROM crash_outbox"),
        [{ stage: "db_schema_gap", message }]);
      await close();
    }
    // The report can already have been sent and pruned.
    const sent = new Database(file);
    sent.exec("DELETE FROM crash_outbox");
    sent.close();
    await startApp(phone.dir);
    assert.equal(await (await tx.getDb()).getFirstAsync("SELECT * FROM crash_outbox"), null);
    await close();
  }

  // With no outbox, use the same anonymous endpoint as a failed start.
  const noOutbox = new Database(await atStep(74));
  noOutbox.exec("DROP TABLE crash_outbox");
  noOutbox.exec(onePerson);
  noOutbox.close();
  const messages: string[] = [];
  phone.server = (_method, endpoint, request) => {
    if (endpoint === "/v1/crash-reports") messages.push(JSON.parse(String(request.body)).reports[0].message);
    return {};
  };
  for (let boot = 0; boot < 2; boot++) {
    await startApp(phone.dir);
    await close();
  }
  assert.deepEqual(messages, ["017 crash_outbox"]);

  // With a person present, let the original upgrade run. Its own failure
  // still reaches the caller, including when the catalog detected the gap.
  const partial = new Database(await atStep(11));
  partial.exec(damage[100]);
  partial.exec(onePerson);
  partial.close();
  await assert.rejects(startApp(phone.dir), /runMigration013 failed: .*no such table: revocation_list/);
  assert.equal((await (await tx.getDb()).getFirstAsync("SELECT id FROM users")).id, "person");
  await close();

  for (const sql of [
    "DROP INDEX idx_event_log_by_device_hlc",
    "DROP TRIGGER event_log_state_machine_update",
    "DROP TABLE customer_groups",
  ]) {
    const file = await atStep(74);
    const raw = new Database(file);
    raw.exec(sql);
    raw.close();
    await startApp(phone.dir);
    assert.deepEqual(await shape(), expected);
    await close();
  }
  // An unrecorded step can itself discover a missing dependency. Recovery
  // discards the failed stamp trigger along with the empty migration table.
  fixture(metadata + `CREATE TRIGGER missing_dependency BEFORE INSERT ON schema_migrations
    BEGIN SELECT 1 FROM missing_table; END;`);
  const log = console.error;
  try {
    console.error = (...args) => { if (!String(args).includes("missing_table")) log(...args); };
    await startApp(phone.dir);
  } finally {
    console.error = log;
  }
  assert.deepEqual(await shape(), expected);
  await close();

  if (process.argv[2]) {
    phone.dir = fs.mkdtempSync(path.join(root, "copy-"));
    fs.copyFileSync(process.argv[2], path.join(phone.dir, tx.DB_NAME));
    await startApp(phone.dir);
    assert.deepEqual(await shape(), expected);
    await close();
    console.log("Supplied copy opened with the full schema");
  }
}

async function failedMigration() {
  fixture(metadata + `CREATE TRIGGER refuse BEFORE INSERT ON schema_migrations
    BEGIN SELECT RAISE(ABORT,'fixture refused stamp'); END;`);
  const installId = await install.ensureInstallId();
  const [boot, waiter] = await Promise.allSettled([db.initDb({ installId }), tx.getDb()]);
  assert.ok(boot.status === "rejected" && waiter.status === "rejected");
  assert.equal(waiter.reason, boot.reason);
  assert.match(boot.reason.message, /fixture refused stamp/);
  const shared = await tx.getDb();
  assert.equal(await shared.getFirstAsync("SELECT * FROM schema_migrations"), null);
  assert.equal(await shared.getFirstAsync("SELECT name FROM sqlite_master WHERE name='users'"), null);
  let report: any;
  phone.server = (_method, endpoint, request) => {
    if (endpoint === "/v1/crash-reports") report = JSON.parse(String(request.body));
    return { status: "ok", accepted: 1 };
  };
  const { databaseStartReporter } = lib("crash-report");
  const send = (id: string | null, error: unknown) => databaseStartReporter(id, error)();
  assert.equal(await send(installId, boot.reason), true, "the server accepted this report");
  assert.equal(report.install_id, installId);
  assert.equal(report.reports[0].message, "Migration 001 failed");
  assert.ok(!JSON.stringify(report).includes("fixture refused stamp"));
  await shared.execAsync("DROP TRIGGER refuse");
  await db.initDb({ installId });
  await close();

  const previous = new Database(await atStep(73));
  previous.exec(`CREATE TRIGGER refuse BEFORE INSERT ON schema_migrations
    BEGIN SELECT RAISE(ABORT,'fixture refused upgrade'); END;`);
  previous.close();
  const upgradeId = await install.ensureInstallId();
  const error = await db.initDb({ installId: upgradeId }).catch((err: unknown) => err);
  assert.match(error.message, /^runMigration074 failed: .*fixture refused upgrade/);
  await send(upgradeId, error);
  assert.equal(report.install_id, upgradeId);
  assert.equal(report.reports[0].message, "Migration 074 failed");
  assert.ok(!JSON.stringify(report).includes("fixture refused upgrade"));
  await close();

  // Most steps carry no name of their own. The report still says where it stopped.
  const unnamed = new Database(await atStep(65));
  unnamed.exec(`CREATE TRIGGER refuse BEFORE INSERT ON schema_migrations
    BEGIN SELECT RAISE(ABORT,'fixture refused unnamed'); END;`);
  unnamed.close();
  const unnamedId = await install.ensureInstallId();
  const stopped = await db.initDb({ installId: unnamedId }).catch((err: unknown) => err);
  assert.match(stopped.message, /fixture refused unnamed/);
  const retry = databaseStartReporter(unnamedId, stopped);
  await retry();
  assert.equal(report.reports[0].message, "Stopped after migration 065");
  assert.ok(!JSON.stringify(report).includes("fixture refused unnamed"));
  const accept = phone.server;
  for (const response of [
    undefined,
    {},
    { status: "ok", accepted: 0 },
    new Response("unreadable"),
    Response.json({ accepted: 1 }, { status: 500 }),
  ]) {
    phone.server = () => response;
    assert.equal(await retry(), false, "no confirmation without acceptance");
  }
  phone.server = accept;
  assert.equal(await send(null, stopped), false);
  assert.equal(await retry(), true, "a later retry can succeed");
  assert.ok(!JSON.stringify(report).includes("fixture refused unnamed"));
  await close();
}

async function main() {
  const timeout = setTimeout(() => { throw new Error("Database reset stalled"); }, 180_000);
  try {
    await race();
    await recovery();
    await recordedSteps();
    await failedMigration();
    console.log("Database reset passed at delays 0–40, old files 0–240, protected files, rollback and retry");
  } finally {
    clearTimeout(timeout);
    await close().catch(() => {});
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("kaata-db-reset-"));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
