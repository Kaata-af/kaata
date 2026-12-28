import assert from "node:assert/strict";
import { fixture } from "./person-currency-selftest";
import { compileUI } from "./ui-fixture";
import { assertRialSnapshot, switchSequence } from "../rial-restore";
import { currencyRequestHeaders } from "../currency-sync";

async function main() {
  const f = await fixture();
  const { sql } = f;
  const row = (query: string) => sql.prepare(query).get() as any;
  sql.exec(`
    UPDATE vaults SET currency='IRR',legacy_currency='IRR',default_entry_currency='IRR' WHERE id='v1';
    UPDATE event_log SET server_acked_at=1, applied_at=1;
    UPDATE entries SET currency='IRR',amount_afn=123 WHERE vault_id='v1';
    ALTER TABLE settlements ADD COLUMN created_at INTEGER;
    ALTER TABLE customer_credit_limits ADD COLUMN sync_pending INTEGER;
    CREATE TABLE credit_alert_policies(vault_id,sync_pending);
    CREATE TABLE customer_credit_limit_notifications(vault_id,sync_pending);
    CREATE TABLE sync_state(vault_id,last_pulled_server_seq);
    CREATE TABLE hawala_outbox(vault_id);
    CREATE TABLE book_hawala_cash(vault_id);
    CREATE TABLE hawala_journal(vault_id);
    CREATE TABLE book_inventory(vault_id,pending);
    CREATE TABLE book_transactions(vault_id,pending);
    CREATE TABLE book_cashbook(vault_id,pending);
    INSERT INTO book_inventory VALUES('v1','waiting');
    INSERT INTO book_cashbook VALUES('v1',NULL),('v2',NULL);
    INSERT INTO app_meta VALUES('book_cashbook_exchange_cursor:v1','7');
  `);
  const old = { event_type: "entry_settled", event_id: "s", relationship_id: "r1",
    hlc: { pms: 1, l: 0, did: "d" }, payload: { settled_at_ms: 1, currency: "IRR" }, server_seq: 2 };
  const seen: string[] = [];
  let cursor = 0;
  const { restoreFromSnapshot } = compileUI("../restore", {
    "./api": {}, "./auth": {}, "./credit-policy-cache": {},
    "./credit-alert-observation": require("../credit-alert-observation"),
    "./currency": { applyVaultCurrency: async () => {} },
    "./currency-metadata": require("../currency-metadata"),
    "./currency-scope": require("../currency-scope"),
    "./db-tx": f.dbTx, "./hlc": require("../hlc"),
    "./entry-date": require("../entry-date"),
    "./projection": { applyEventMutex: { runExclusive: (fn: () => unknown) => fn() } },
    "./projection/field-hlc": { serializeFieldHLCs: JSON.stringify },
    "./customer-group-restore": {
      seedSnapshotCustomerGroups() {}, restoredRelationshipFieldHLCs: (x: string) => x,
      restoredRelationshipGroupIds: () => "[]",
    },
    "./projection/ingest-row": {
      mapPulledWireToEvent: (e: unknown) => e,
      ingestPulledEvents: async (events: typeof old[]) => {
        for (const e of events) seen.push(e.event_id);
        return events.length;
      },
    },
    "./projection/sweep": { sweepVaultNow: async () => ({ pendingApply: false }) },
    "./sync/cursor": { setLastPulledServerSeq: (_: string, n: number) => { cursor = n; } },
  });
  const snapshot: any = {
    vault_id: "v1", snapshot_server_seq: 10, generated_at_ms: 12, hlc_last: old.hlc,
    vault: { ...row("SELECT * FROM vaults WHERE id='v1'"), currency: "IRT", default_entry_currency: "IRT" },
    users: [row("SELECT * FROM users WHERE id='person'")],
    relationships: [row("SELECT * FROM relationships WHERE id='r1'")],
    entries: [{ ...row("SELECT * FROM entries WHERE id='old-money'"), currency: "IRT", amount_afn: 12.3 }],
    membership_events: [], settlement_events: [old], events: [],
    person_currency_events: [{ ...old, event_id: "old-setting", event_type: "person_default_currency_set" }],
    enabled_currency_events: [{ ...old, event_id: "old-list", event_type: "vault_setting_set",
      payload: { key: "enabled_currencies", value: '["IRR"]' } }],
    rial: { version: 10, people: { r1: "IRT" }, enabled: '["IRT"]', periods: { s: "IRT" } },
  };
  const restore = () => restoreFromSnapshot(snapshot, { setActiveDefault: false });
  const money = () => row("SELECT currency,amount_afn FROM entries WHERE id='old-money'");
  const barrier = { event_type: "rial_toman_switched", server_seq: 10 };
  assert.equal(switchSequence([old, barrier]), 10);
  assert.throws(() => assertRialSnapshot(snapshot, 11));
  assert.throws(() => assertRialSnapshot({ ...snapshot, events: [barrier] }));
  await assert.rejects(restore(), /rial_local_work_pending/);
  assert.equal(cursor, 0);
  assert.equal(row("SELECT pending FROM book_inventory").pending, "waiting");
  assert.deepEqual(money(), { currency: "IRR", amount_afn: 123 });
  sql.exec("UPDATE book_inventory SET pending=NULL");
  assert.ok((await restore()).ok);
  assert.equal(cursor, 10);
  assert.deepEqual(money(), { currency: "IRT", amount_afn: 12.3 });
  assert.equal(row("SELECT currency FROM settlements").currency, "IRT");
  assert.equal(row("SELECT default_entry_currency AS c FROM relationships WHERE id='r1'").c, "IRT");
  assert.equal(row("SELECT value FROM vault_settings WHERE key='enabled_currencies'").value, '["IRT"]');
  assert.deepEqual(seen, ["s"]);
  assert.equal(old.payload.currency, "IRR");
  assert.equal(row("SELECT count(*) AS n FROM book_cashbook").n, 1);
  assert.equal(row("SELECT vault_id FROM book_cashbook").vault_id, "v2");
  assert.equal(row("SELECT value FROM app_meta WHERE key='book_cashbook_exchange_cursor:v1'"), undefined);
  const headers = await currencyRequestHeaders(f.tx, "v1");
  assert.equal(headers["X-Kaata-Book-Version"], "10");
  assert.equal(headers["X-Kaata-Legacy-Currency"], "IRR");
  sql.exec("INSERT OR REPLACE INTO app_meta VALUES ('vault_restore:v1','downloading')");
  cursor = 0;
  await restore();
  assert.equal(cursor, 10, "an interrupted tail resumes from the switch snapshot");
  sql.exec("UPDATE entries SET amount_afn=14.99 WHERE id='old-money'");
  await restore();
  assert.equal(money().amount_afn, 14.99);
  const prior = snapshot.rial;
  snapshot.rial = { version: 12, people: { r1: "IRR" }, enabled: '["IRR"]', periods: { s: "IRR" } };
  snapshot.snapshot_server_seq = 12;
  snapshot.vault.currency = snapshot.vault.default_entry_currency = "IRR";
  Object.assign(snapshot.entries[0], { currency: "IRR", amount_afn: 149.9 });
  await restore();
  assert.deepEqual(money(), { currency: "IRR", amount_afn: 149.9 });
  assert.equal(row("SELECT currency FROM settlements").currency, "IRR");
  snapshot.rial = prior;
  await assert.rejects(restore(), /invalid_rial_snapshot/);
  sql.close();
  console.log("Rial restore, offline work, snapshot replay and reverse switch passed");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
