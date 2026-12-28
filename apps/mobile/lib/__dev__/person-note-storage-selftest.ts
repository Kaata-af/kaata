// Additive upgrade of a synthetic old database; no phone or user records.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import * as health from "../db-health";
import { compile } from "./person-currency-selftest";

// Drive the real startup dispatcher against two different databases in one
// runtime. A later marker must never hide a missing upgrade in the middle.
const source = readFileSync(require.resolve("../db"), "utf8");
const names = Array.from(source.matchAll(/^const MIGRATION_\d+ = "([^"]+)";/gm), (m) => m[1]);
names.unshift(health.MIGRATION_001);
const note = "048_customer_notes";
assert.ok(names.includes(note) && names.at(-1) !== note);
let connection: unknown;
const { initDb } = compile(source, (name) => {
  if (name === "./db-tx") return { changeDatabaseSchema: (work: (db: unknown) => Promise<void>) => work(connection) };
  // This fixture provides just the columns used by the notes upgrade.
  if (name === "./db-health") return {
    ...health,
    checkedMigrations: async (db: any) =>
      new Set((await db.getAllAsync("SELECT name FROM schema_migrations")).map((row: { name: string }) => row.name)),
  };
  if (name === "./deletion-undo-state") return require("../deletion-undo-state");
  if (name === "./tabs/history") return require("../tabs/history");
  if (name === "./tabs/direction") return require("../tabs/direction");
  if (name === "./money-sql") return require("../money-sql");
  return {};
});

async function main() {
  for (const alreadyHasColumn of [false, true]) {
    let markerReads = 0;
    const sql = new Database(":memory:", {
      verbose: (statement) => {
        if (/\bFROM\s+schema_migrations\b/i.test(String(statement))) markerReads++;
      },
    });
    try {
      sql.exec(`CREATE TABLE schema_migrations(name TEXT PRIMARY KEY,applied_at INTEGER);
        CREATE TABLE users(id TEXT PRIMARY KEY);
        CREATE TABLE shop_profile(id INTEGER PRIMARY KEY);
        CREATE TABLE relationships(id TEXT PRIMARY KEY,field_hlcs TEXT${alreadyHasColumn ? ",note TEXT" : ""});
        CREATE TABLE sync_state(vault_id TEXT,last_pulled_server_seq INTEGER);
        CREATE TABLE entries(id TEXT,amount_afn INTEGER,created_at INTEGER);
        CREATE TABLE event_log(event_id TEXT,applied_at INTEGER,quarantine_reason TEXT);
        INSERT INTO relationships(id,field_hlcs) VALUES('contact','{"default_entry_currency":{"pms":7,"l":0,"did":"old"}}');
        INSERT INTO sync_state VALUES('book',777);
        INSERT INTO entries VALUES('money',12345,456);
        INSERT INTO event_log VALUES('signed-event',789,NULL);`);
      if (alreadyHasColumn) sql.exec("UPDATE relationships SET note='Keep existing instructions'");
      const stamp = sql.prepare("INSERT INTO schema_migrations VALUES (?, 1)");
      for (const name of names) if (name !== note) stamp.run(name);
      const moneyBefore = sql.prepare("SELECT * FROM entries").all();
      const eventsBefore = sql.prepare("SELECT * FROM event_log").all();
      const cursorsBefore = sql.prepare("SELECT * FROM sync_state").all();
      const clocksBefore = sql.prepare("SELECT field_hlcs FROM relationships").get();
      connection = {
        execAsync: async (query: string) => sql.exec(query),
        getAllAsync: async (query: string, ...args: any[]) => sql.prepare(query).all(...args),
        getFirstAsync: async (query: string, ...args: any[]) => sql.prepare(query).get(...args),
        runAsync: async (query: string, ...args: any[]) => sql.prepare(query).run(...args),
        withTransactionAsync: async (work: () => Promise<void>) => {
          sql.exec("BEGIN");
          try {
            await work();
            sql.exec("COMMIT");
          } catch (error) {
            sql.exec("ROLLBACK");
            throw error;
          }
        },
      };
      if (!alreadyHasColumn) {
        sql.exec(`CREATE TRIGGER fail_stamp BEFORE INSERT ON schema_migrations
          BEGIN SELECT RAISE(ABORT, 'stamp failed'); END;`);
        await assert.rejects(initDb(), /stamp failed/);
        assert.throws(() => sql.prepare("SELECT note FROM relationships"), /no such column/);
        sql.exec("DROP TRIGGER fail_stamp");
      }
      markerReads = 0;
      await initDb();
      assert.equal(markerReads, 1, "One marker read for an upgrade or retry");
      await initDb();
      assert.equal(markerReads, 2, "A new launch reads the current database exactly once");
      assert.deepEqual(sql.prepare("SELECT name FROM schema_migrations WHERE applied_at > 1").all(), [
        { name: note },
      ]);
      assert.deepEqual(sql.prepare("SELECT * FROM entries").all(), moneyBefore);
      assert.deepEqual(sql.prepare("SELECT * FROM event_log").all(), eventsBefore);
      assert.deepEqual(sql.prepare("SELECT * FROM sync_state").all(), cursorsBefore);
      assert.deepEqual(sql.prepare("SELECT field_hlcs FROM relationships").get(), clocksBefore);
      assert.equal(
        (sql.prepare("SELECT note FROM relationships").get() as any).note,
        alreadyHasColumn ? "Keep existing instructions" : null,
      );
    } finally {
      sql.close();
    }
  }
  console.log(
    "PASS one migration read per launch, middle gap, rollback, retry and customer note preservation across databases",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
