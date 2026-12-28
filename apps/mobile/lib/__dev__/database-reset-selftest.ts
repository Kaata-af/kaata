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
    "CREATE TABLE users(id TEXT);",
    "CREATE TABLE entries(id TEXT); INSERT INTO entries VALUES('ledger');",
    "CREATE TABLE event_log(sent INTEGER); INSERT INTO event_log VALUES(0);",
    "CREATE TABLE tally_media_outbox(id TEXT); INSERT INTO tally_media_outbox VALUES('pending');",
    'CREATE TABLE "some""thing"(id INTEGER); INSERT INTO "some""thing" VALUES(1);',
  ]) {
    const file = fixture(broken + extra, true);
    const before = fs.readFileSync(file);
    await assert.rejects(install.ensureInstallId(), /ledger tables are missing/);
    await assert.rejects(db.initDb(), /ledger tables are missing/);
    await close();
    assert.ok(before.equals(fs.readFileSync(file)), "unsafe file must remain byte-identical");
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
    return {};
  };
  await lib("crash-report").reportDatabaseStartFailure(installId, boot.reason);
  assert.equal(report.install_id, installId);
  assert.equal(report.reports[0].message, "Migration 001 failed");
  assert.ok(!JSON.stringify(report).includes("fixture refused stamp"));
  await shared.execAsync("DROP TRIGGER refuse");
  await db.initDb({ installId });
  await close();
}

async function main() {
  const timeout = setTimeout(() => { throw new Error("Database reset stalled"); }, 180_000);
  try {
    await race();
    await recovery();
    await failedMigration();
    console.log("Database reset passed at delays 0–40, restored and protected files, rollback and retry");
  } finally {
    clearTimeout(timeout);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("kaata-db-reset-"));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
