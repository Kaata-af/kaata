import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { createDriveBackup, openDriveBackup, readDriveBackupTables } from "../drive-backup";

async function main() {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE vaults(id, name, currency, legacy_currency);
      INSERT INTO vaults VALUES('shop','Demo shop','USD','AFN');
      CREATE TABLE users(id, display_name, phone_e164);
      INSERT INTO users VALUES('user','احمد', '+93700000000');
      CREATE TABLE relationships(id, vault_id, user_b_id, note, archived_at);
      INSERT INTO relationships VALUES('contact','shop','user',' =1+1',NULL);
      CREATE TABLE entries(id, vault_id, relationship_id, type, amount_afn, currency, note, created_at, is_deleted);
      INSERT INTO entries VALUES('private','shop','contact','debt',25.75,NULL,'Tea',1700000000000,0);
      INSERT INTO entries VALUES('deleted','shop','contact','debt',99,NULL,'Hidden',1700000000000,1);
      ALTER TABLE entries ADD COLUMN current_event_id TEXT;
      CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE tab_links(tab_id, relationship_id, vault_id, role, currency, other_label);
      INSERT INTO tab_links VALUES('tab','contact','shop','b','USD','Ahmad');
      CREATE TABLE tab_entries(id, tab_id, direction, amount_minor, note, kind, occurred_at, status, voided_by_entry_id, local_pending);
      INSERT INTO tab_entries VALUES('shared','tab','b_to_a',1075,'Bread','entry',1700000000000,'accepted',NULL,0);
      CREATE TABLE settlements(id, vault_id, relationship_id, settled_at_ms);
      INSERT INTO settlements VALUES('paid','shop','contact',1700000000000);
      CREATE TABLE tab_settlements(id, tab_id, settled_at_ms);
      INSERT INTO tab_settlements VALUES('cleared','tab',1700000000000);
      CREATE TABLE tally_notes(id, vault_id, relationship_id, note, created_at, removed_at, number_text);
      CREATE TABLE book_transactions(id,vault_id,confirmed,pending,problem);
      CREATE TABLE book_inventory(id,vault_id,kind,confirmed,pending,event_id);
      CREATE TABLE event_log(event_id,vault_id,rejected_at,server_acked_at);
      CREATE TABLE credit_admission_intents(event_id,vault_id,status);
      CREATE TABLE tab_outbox(id,vault_id,op,tab_id,payload);
      INSERT INTO tab_outbox VALUES ('change','shop','proposal','tab','{"entry_id":"shared","direct":"remove"}');
      CREATE TABLE tab_failed_ops(id,vault_id,op);
      INSERT INTO book_inventory VALUES ('sku','shop','product',NULL,
        '{"name":"Flour","sku":"F","category":"Food","unit":"kg","opening_milli":10000,"low_milli":1000,"currency":"AFN","price_minor":5000,"cost_minor":4400,"archived":false}',NULL);
      INSERT INTO book_inventory VALUES ('private','shop','private',NULL,
        '{"direction":"out","voided":false,"stock":[{"product_id":"sku","qty_milli":1250}]}',NULL);
      INSERT INTO book_inventory VALUES ('deleted','shop','private',NULL,
        '{"direction":"out","voided":false,"stock":[{"product_id":"sku","qty_milli":100}]}',NULL);
      INSERT INTO book_inventory VALUES ('adjust','shop','adjustment',NULL,
        '{"product_id":"sku","delta_milli":500}',NULL);
      INSERT INTO book_inventory VALUES ('eggs','shop','product',NULL,
        '{"name":"Eggs","sku":"E","category":"Food","unit":"carton","opening_milli":3000,"low_milli":1000,"currency":"AFN","price_minor":5000,"cost_minor":4400,"archived":false,"sizes":[{"name":"piece","factor":1},{"name":"carton","factor":180}]}',NULL);
      INSERT INTO book_inventory VALUES ('egg-drop','shop','adjustment',NULL,
        '{"product_id":"eggs","delta_milli":-3000,"size_factor":1}',NULL);
      INSERT INTO book_transactions VALUES ('old-sale','shop',NULL,
        '{"kind":"sale","amount_minor":5000,"currency":"AFN","deleted":false,"stock":[{"product_id":"eggs","qty_milli":1000}]}',NULL);
      INSERT INTO book_inventory VALUES ('tea','shop','product',NULL,
        '{"name":"Tea","unit":"piece","sizes":[{"id":"piece","name":"piece","factor":1},{"id":"carton","name":"carton","factor":12}],"opening_milli":0,"currency":"AFN","price_minor":5000,"cost_minor":0,"archived":false}',NULL);
      INSERT INTO book_transactions VALUES ('buy','shop',NULL,
        '{"date":"2026-12-16","kind":"purchase","currency":"AFN","deleted":false,"stock":[{"product_id":"tea","unit_minor":1206,"qty_milli":1000,"size_factor":12,"size_id":"carton","size":"carton"}]}',NULL);
      INSERT INTO book_transactions VALUES ('discarded','shop',NULL,
        '{"date":"2026-12-15","kind":"purchase","currency":"AFN","deleted":false,"stock":[{"product_id":"tea","unit_minor":500,"qty_milli":1000,"size_id":"gone","size":"pack","size_factor":5}]}',NULL);
      ALTER TABLE book_inventory ADD COLUMN prior TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE book_inventory ADD COLUMN problem TEXT;
      INSERT INTO book_transactions VALUES ('sale','shop',NULL,
        '{"date":"2026-12-16","kind":"sale","amount_minor":2901,"currency":"AFN","category":"Tea","note":"=test","deleted":false,"stock":[{"product_id":"sku","qty_milli":2000}]}',NULL);
      INSERT INTO book_transactions VALUES ('removed','shop','{"kind":"expense","deleted":true}',NULL,NULL);
      INSERT INTO tally_notes VALUES('note','shop','contact','Check with Ahmad',1700000000000,NULL,'5.00');
    `);
    // An edit that wasn't accepted, in cartons: 3 to begin with, then one sale. Its price
    // stays in the list, but the stock counts in the sizes that are saved.
    const sizes = [{ name: "piece", factor: 1 }, { name: "carton", factor: 180 }];
    for (const [id, problem, saved, edited, sold] of [
      ["conflict", "conflict", { sizes }, {}, { qty_milli: 3000, size_factor: 1 }],
      ["refused", "blocked", {}, { sizes }, { qty_milli: 1000 }],
      ["waiting", null, {}, { sizes }, { qty_milli: 1000 }],
    ] as const) {
      const product = { name: id, sku: id, category: "Food", unit: "carton", opening_milli: 3000,
        low_milli: 0, currency: "AFN", price_minor: 5000, cost_minor: 4400, archived: false };
      db.prepare(
        "INSERT INTO book_inventory(id,vault_id,kind,confirmed,pending,problem) VALUES (?,'shop','product',?,?,?)",
      ).run(id, JSON.stringify({ ...product, ...saved }),
        JSON.stringify({ ...product, price_minor: 6000, ...edited }), problem);
      db.prepare("INSERT INTO book_transactions VALUES (?,'shop',?,NULL,NULL)").run(id + "-sale",
        JSON.stringify({ kind: "sale", amount_minor: 100, currency: "AFN", deleted: false,
          stock: [{ product_id: id, ...sold }] }));
    }
    const files = await readDriveBackupTables({
      async *getEachAsync<T>(sql: string) {
        yield* db.prepare<[], T>(sql).iterate();
      },
    });
    const database = db.serialize();
    const zip = createDriveBackup(database, files);
    const members = unzipSync(zip);
    assert.deepEqual(Buffer.from(openDriveBackup(zip)), database);
    assert.match(strFromU8(members["Contacts.csv"]), /احمد.*'\+93700000000.*' =1\+1/);
    assert.match(strFromU8(members["Private tallies.csv"]), /"Gave",25.75,"AFN","Tea"/);
    assert.doesNotMatch(strFromU8(members["Private tallies.csv"]), /Hidden/);
    assert.match(strFromU8(members["Shared tallies.csv"]), /"Gave",10.75,"USD","Bread","entry","accepted","No","Yes","shared"/);
    assert.match(strFromU8(members["Settlements.csv"]), /"Shared","cleared"/);
    assert.match(strFromU8(members["Tally notes.csv"]), /"Check with Ahmad","5\.00"/);
    assert.match(
      strFromU8(members["Transactions.csv"]),
      /"2026-12-16","sale","In",29.01,"AFN","Tea","'=test","pending"/,
    );
    assert.doesNotMatch(strFromU8(members["Transactions.csv"]), /removed/);
    assert.match(strFromU8(members["Inventory.csv"]), /"Tea".*"AFN",50,1\.01,"No","tea"/);
    assert.match(strFromU8(members["Inventory.csv"]), /"Eggs","E","Food","piece",357,180,"AFN",50,44,"No","eggs","carton"/);
    assert.match(strFromU8(members["Inventory.csv"]), /"Flour","F","Food","kg",7.25,1,"AFN",50,44/);
    for (const [id, unit, onHand] of [["conflict", "piece", 537], ["refused", "carton", 2], ["waiting", "piece", 360]])
      assert.match(strFromU8(members["Inventory.csv"]),
        new RegExp(`"${id}","${id}","Food","${unit}",${onHand},0,"AFN",60,44,`), String(id));
    assert.match(strFromU8(members["Read me.txt"]), /unencrypted/);
    assert.match(strFromU8(members["Read me.txt"]), /excludes photos, PDFs and voice notes/);
    const rawDb = new Database(Buffer.from(members["Kaata.sqlite3"]));
    try {
      assert.deepEqual(rawDb.prepare("SELECT amount_afn FROM entries WHERE id='private'").get(), {
        amount_afn: 25.75,
      });
    } finally {
      rawDb.close();
    }
    members["Kaata-backup-v1.sha256"] = strToU8("0".repeat(64));
    assert.throws(() => openDriveBackup(zipSync(members, { level: 0 })), /checksum/);
    assert.throws(() => openDriveBackup(zipSync(members)), /Invalid Kaata ZIP member/);
    assert.throws(() => openDriveBackup(zipSync({ "unrelated.txt": strToU8("other") })));
    console.log(
      "PASS Google Drive backup: standard ZIP, readable CSVs, SQLite restore and bounded validation",
    );
  } finally {
    db.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
