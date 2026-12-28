// Real phone schema, signed local saves, server admission and old-snapshot repair.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

async function exercise(folder: string) {
  const { installId } = await startApp(folder);
  const account = randomUUID();
  await signIn(account, installId);
  const db = lib("db"), tx = lib("db-tx"), labels = lib("customer-numbers");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
  const self = (await db.getLocalSelf()).user_id;
  tx.setLocalSelfUserIdCache(self);
  const book = tx.getActiveVaultIdSync();
  const add = (name: string, customerNumber?: string | null, note?: string) =>
    db.createPerson(name, null, null, undefined, { customerNumber, note });
  const next = () => labels.nextCustomerNumber(book);
  const count = () => database.prepare("SELECT count(*) FROM event_log").pluck().get();
  const rel = (id: string) => db.getActiveRelationshipIdForPerson(id);
  const read = async (id: string) => (await db.getPerson(id)).customer_number;
  const settings = "key='auto_customer_numbers' OR key GLOB 'customer_number:*'";
  const writes = () => database.prepare(
    "SELECT * FROM event_log WHERE event_id IN (SELECT customer_number_event_id FROM vault_settings WHERE " +
    settings + ") ORDER BY rowid",
  ).all() as any[];
  const old = await add("Old");
  assert.equal(await next(), undefined);
  const before = Number(count());
  await labels.setAutoCustomerNumbers(book, true);
  assert.equal(count(), before + 1, "one switch, no history rewrite");
  assert.equal(await read(old.id), null);
  assert.equal(await next(), "1");
  const [a, b] = await Promise.all([add("A"), add("B", undefined, "With note")]);
  assert.deepEqual([await read(a.id), await read(b.id)].sort(), ["1", "2"]);
  for (const value of ["0", "۰۰", "-1", "+25", "12 3", "1.5", "1234567", "x"]) {
    assert.equal(labels.normalizeCustomerNumber(value), null);
  }
  const manual = await add("Manual", " ۰۲٥ ");
  assert.equal(manual.customerNumber, "25");
  const manualRel = await rel(manual.id);
  assert.equal(await next(), "26");
  assert.equal((await add("Skip", "")).customerNumber, null);
  assert.equal((await add("Invalid", "1.5")).customerNumber, null);
  assert.equal(await next(), "26");
  await assert.rejects(labels.setCustomerNumber(book, manualRel, "0"));
  await labels.setCustomerNumber(book, manualRel, "999999");
  assert.equal(await next(), null);
  assert.equal((await add("At limit")).customerNumber, null);
  await labels.setCustomerNumber(book, manualRel, "۹۹");
  assert.equal(await next(), "100");
  database.prepare("UPDATE relationships SET archived_at=1 WHERE id=?").run(manualRel);
  assert.equal(await next(), "100");
  assert.equal((await labels.customerNumberMatches(book, "099"))[0].archived_at, 1);
  database.prepare("UPDATE relationships SET archived_at=NULL WHERE id=?").run(manualRel);
  assert.equal(await read(manual.id), "99");
  await labels.setCustomerNumber(book, manualRel, null);
  assert.equal(await next(), "3");
  await labels.setAutoCustomerNumbers(book, false);
  assert.equal(await next(), undefined);
  assert.equal(await read(manual.id), null);

  // Independent offline adds can both have 25. Neither changes on replay.
  await labels.setCustomerNumber(book, manualRel, "24");
  await labels.setAutoCustomerNumbers(book, true);
  const first = await add("First");
  assert.equal(first.customerNumber, "25");
  // Before hearing from the first phone, another phone sees the old maximum.
  const firstKey = "customer_number:" + await rel(first.id);
  const offline = database.prepare("SELECT * FROM vault_settings WHERE key=?").get(firstKey) as any;
  database.prepare("DELETE FROM vault_settings WHERE key=?").run(firstKey);
  const second = await add("Second");
  assert.equal(second.customerNumber, "25");
  database.prepare("INSERT INTO vault_settings(vault_id,key,value,hlc_pms,hlc_l,hlc_did,updated_at,customer_number_event_id) VALUES(@vault_id,@key,@value,@hlc_pms,@hlc_l,@hlc_did,@updated_at,@customer_number_event_id)").run(offline);
  assert.equal(await next(), "26");
  const firstRel = await rel(first.id);
  assert.equal((await labels.customerNumberMatches(book, "25")).length, 2);
  assert.equal(database.prepare("SELECT " + db.emptyRelationshipSql("r") +
    " FROM relationships r WHERE r.id=?").pluck().get(firstRel), 0);
  const rows = await db.listAllPeopleForSearch(book, "AFN", { allCurrencies: true });
  const query = (text: string) => lib("contacts-merge").splitSearchQuery(text);
  const find = (text: string) => lib("search").searchCustomerMatches(query(text), rows);
  const named = { ...rows[0], name: "Shop 25", id: "shop", balance: 1000, customer_number: null };
  rows.unshift(named);
  const matches = find("۰۲۵");
  assert.equal(matches.relevanceById.get(first.id), 4);
  const result = find("25");
  const sorted = lib("customer-list").selectSearchCustomers(result.people,
    { sort: "amount_desc", group: "all", direction: "all" }, {}, "en", result.relevanceById);
  assert.deepEqual(sorted.map((p: any) => p.id), [first.id, second.id, "shop"]);
  assert.deepEqual(lib("customer-picker-search").customerPickerMatches("25", rows)
    .map((p: any) => p.customer_number), ["25", "25", null]);
  assert.equal(find("+25").relevanceById.has(first.id), false);
  assert.equal(find("5").relevanceById.has(first.id), false);

  const ingest = lib("projection/ingest-row");
  const history = writes().map((row, i) => ({
    ...row, payload: JSON.parse(row.payload_json),
    hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
    account_id: row.actor_account_id, schema_version: row.payload_schema,
    server_seq: i + 1, customer_number_verified: true,
  }));
  const wire = history.find((e) => e.relationship_id === firstRel);
  const map = (e: any) => ingest.mapPulledWireToEvent(e, book);
  for (const e of history)
    assert.ok(lib("event-sig").verifyEventSignature(map(e), e.event_sig_b64, e.signer_device_pubkey).valid);
  const forget = () => database.exec("DELETE FROM vault_settings WHERE " + settings);
  forget();
  database.prepare("UPDATE users SET display_name='New name' WHERE id=?").run(first.id);
  await ingest.ingestPulledEvents([
    map({ ...wire, customer_number_verified: undefined }),
    map({ ...wire, event_sig_b64: null }),
    map({ ...wire, payload: { ...wire.payload, customer_number: "81" } }),
  ], Date.now());
  assert.equal(await read(first.id), null, "missing marker, unsigned and forged numbers ignored");
  await ingest.ingestPulledEvents([map(wire)], Date.now());
  assert.equal(await read(first.id), "25", "verified pull repairs an already ingested event");
  // An ordinary signed add without server number authority still creates the person.
  const user = randomUUID(), relationship = randomUUID();
  const unproven = { ...map(wire), event_id: randomUUID(), author_seq: null,
    target_id: user, relationship_id: relationship, customer_number_verified: undefined,
    payload: { ...wire.payload, user_id: user, name: "Unconfirmed", customer_number: "81" } };
  unproven.event_sig_b64 = await lib("event-sig").signEvent(unproven, lib("mesh/device-key").signWithDeviceKey);
  await ingest.ingestPulledEvents([unproven], Date.now());
  await lib("projection/sweep").sweepVaultNow(book);
  assert.equal(await read(user), null);
  assert.equal((await db.getPerson(user)).name, "Unconfirmed");
  const again = { ...map(wire), event_id: randomUUID(), author_seq: null,
    customer_number_verified: undefined, payload: { ...wire.payload, customer_number: "47" },
    hlc: { ...wire.hlc, l: wire.hlc.l + 1 } };
  again.event_sig_b64 = await lib("event-sig").signEvent(again, lib("mesh/device-key").signWithDeviceKey);
  await ingest.ingestPulledEvents([again], Date.now());
  await lib("projection/sweep").sweepVaultNow(book);
  assert.equal(await read(first.id), "25");
  assert.equal((await db.getPerson(first.id)).name, "New name");

  forget();
  const snapshot = {
    vault_id: book, vault: database.prepare("SELECT * FROM vaults WHERE id=?").get(book),
    users: [], relationships: [], entries: [], events: [], customer_number_events: history,
    snapshot_server_seq: 10, generated_at_ms: Date.now(), hlc_last: wire.hlc,
  };
  await lib("restore").restoreFromSnapshot(snapshot, { localSelfId: self, setActiveDefault: false });
  assert.equal(await read(first.id), "25");
  assert.equal((await db.getPerson(first.id)).name, "New name");
  forget();
  const cursor = database.prepare("SELECT last_pulled_server_seq FROM sync_state WHERE vault_id=?").pluck();
  const original = cursor.get(book);
  let pages = 0;
  phone.server = (_method, url) => {
    if (url !== "/v1/sync/customer-numbers") return;
    pages++;
    const events = pages === 1 ? history.slice(0, 2) : history.slice(2);
    return { vault_id: book, events, has_more: pages === 1, next_after_server_seq: events.at(-1).server_seq };
  };
  const recover = () => lib("person-note-sync").syncCustomerNumbersHistory(book);
  assert.equal(await recover(), true);
  assert.equal(await recover(), true);
  assert.equal(pages, 2);
  assert.equal(cursor.get(book), original);
  assert.equal(await read(first.id), "25");
  assert.equal(await read(second.id), "25");
  assert.equal((await db.getPerson(first.id)).name, "New name");
  await labels.setCustomerNumber(book, firstRel, "");
  await ingest.ingestPulledEvents(history.map(map).reverse(), Date.now(), "customer_numbers");
  assert.equal(await read(first.id), null, "stale restore cannot undo a clear");
  assert.equal(await read(second.id), "25");
  await assert.rejects(labels.nextCustomerNumber(randomUUID()));
  tx.cacheLimitedState({ books: [{ id: book, owner: randomUUID(), name: "Limited", currency: "AFN", active: true }], noMesh: [] });
  await assert.rejects(labels.nextCustomerNumber(book));
  await assert.rejects(labels.customerNumberMatches(book, "25"));
  await assert.rejects(labels.setCustomerNumber(book, firstRel, "7"));
  assert.deepEqual(await db.listAllPeopleForSearch(book), []);
  assert.deepEqual(databaseErrors, []);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-number-"));
exercise(dir).then(() => {
  console.log("Customer numbers selftest passed");
}).catch((error) => {
  console.error(error, databaseErrors);
  process.exitCode = 1;
}).finally(() => {
  database?.close();
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
});
