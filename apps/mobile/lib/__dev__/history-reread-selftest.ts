// A phone that joined a kaata, or was restored, starts from a snapshot. Later it
// can read its whole book again from the first record, as every phone did after
// migration 043. Older creations then arrive for the first time, after changes
// that this phone applied long ago (customer K7335). Runs on the app schema,
// with the real pull, sweep, appliers and boot.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database as sql, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const all = (q: string, ...args: unknown[]): any[] => sql.prepare(q).all(...args);
const one = (q: string, ...args: unknown[]): any => sql.prepare(q).get(...args);
const run = (q: string, ...args: unknown[]) => sql.prepare(q).run(...args);

async function exercise(dir: string) {
  const { installId } = await startApp(dir);
  const db = lib("db"),
    tx = lib("db-tx");
  await signIn(randomUUID(), installId);
  await db.createSelfProfile("Shopkeeper", "Shop", "+93700123456", "AFN", ["AFN", "USD"], "business");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
  const vault = tx.getActiveVaultIdSync();
  const session = await lib("auth").captureCurrentSession();

  // The book as its owner wrote it, before the other phone joined.
  await db.createPerson("Ahmad", null, "0700111222", "AF");
  const user = one("SELECT * FROM users WHERE display_name='Ahmad'");
  for (const [amount, note] of [
    [28111, "stays"],
    [37765, "deleted later"],
    [500, "corrected later"],
    [70, "edited here"],
    [40, "refused"],
  ])
    await db.createEntry(user.id, "debt", amount, note);
  const id = Object.fromEntries(all("SELECT id,note FROM entries").map((e) => [e.note, e.id]));
  const joined = {
    entries: all("SELECT * FROM entries"),
    users: all("SELECT * FROM users WHERE is_local_self=0"),
    // The server never knows the local self, and sends groups as a list.
    relationships: all("SELECT * FROM relationships").map((r) => ({
      ...r, user_a_id: "", group_id: null, group_ids: [],
    })),
  };
  const before = one("SELECT count(*) n FROM event_log").n;

  // What the owner did after the other phone joined.
  assert.equal((await db.softDeleteEntry(id["deleted later"])).ok, true);
  await db.updateEntry(id["corrected later"], 900, "corrected later");
  const log = lib("event-log");
  await log.appendPersonRenamed({ userId: user.id, vaultId: vault, name: "Ahmad Shah" });
  await log.appendPersonPhoneChanged({ userId: user.id, vaultId: vault, phoneE164: "+93700333444" });
  await lib("deletion-undo-state").finalizeDeletionGroups(await tx.getDb(), Date.now(), undefined, true);

  const wires = all("SELECT * FROM event_log WHERE vault_id=? ORDER BY rowid", vault).map((e, i) => ({
    event_id: e.event_id,
    event_type: e.event_type,
    hlc: { pms: e.hlc_physical_ms, l: e.hlc_logical, did: e.hlc_device_id },
    device_id: e.device_id,
    account_id: e.actor_account_id,
    target_id: e.target_id,
    relationship_id: e.relationship_id,
    payload: JSON.parse(e.payload_json),
    schema_version: e.payload_schema,
    server_seq: i + 1,
    event_sig_b64: e.event_sig_b64,
    signer_device_pubkey: e.signer_device_pubkey,
  }));
  assert.ok(wires.length > before);
  let page: unknown;
  phone.server = (_, route) => (route === "/v1/sync/pull" ? page : undefined);
  const pull = async () => {
    const from = await lib("sync/cursor").getLastPulledServerSeq(vault);
    const events = wires.filter((w) => w.server_seq > from);
    page = { vault_id: vault, events, has_more: false, next_after_server_seq: wires.length };
    return lib("sync/pull").pullEvents(vault, session, { retryPending: true });
  };
  const book = async () => ({
    balance: (await db.getPerson(user.id, "AFN")).balance,
    rows: Object.fromEntries(
      all("SELECT note,amount_afn,is_deleted FROM entries").map((e) => [
        e.note, e.is_deleted ? "deleted" : e.amount_afn,
      ]),
    ),
    ...one("SELECT display_name AS name,phone_e164 AS phone FROM users WHERE id=?", user.id),
  });

  // Become the phone that joined: only the snapshot, none of the older log.
  sql.exec("PRAGMA foreign_keys=OFF");
  for (const table of ["entries", "relationships", "event_log", "sync_state"])
    run(`DELETE FROM ${table} WHERE vault_id=?`, vault);
  sql.exec("DELETE FROM users WHERE is_local_self=0");
  sql.exec("DELETE FROM app_meta WHERE key GLOB 'deletion_undo*'");
  sql.exec("PRAGMA foreign_keys=ON");
  await lib("restore").restoreFromSnapshot(
    {
      vault: one("SELECT * FROM vaults WHERE id=?", vault),
      vault_id: vault,
      users: joined.users,
      relationships: joined.relationships,
      entries: joined.entries,
      events: [],
      membership_events: wires.filter((w) => /^vault_(member|device)/.test(w.event_type)),
      generated_at_ms: Date.now(),
      snapshot_server_seq: before,
      hlc_last: wires[before - 1].hlc,
    },
    { session, setActiveDefault: false },
  );
  assert.equal((await book()).balance, 28111 + 37765 + 500 + 70 + 40, "the phone starts from the snapshot");
  await pull();
  // A change made on this phone, and a deletion that the server refused.
  await db.updateEntry(id["edited here"], 75, "edited here");
  assert.equal((await db.softDeleteEntry(id.refused)).ok, true);
  await lib("deletion-undo-state").finalizeDeletionGroups(await tx.getDb(), Date.now(), undefined, true);
  run(
    `UPDATE event_log SET applied_at=NULL,rejected_at=?,last_reject_reason='role_insufficient'
      WHERE event_type='entry_deleted' AND target_id=?`,
    Date.now(), id.refused,
  );
  run("UPDATE entries SET is_deleted=0,deleted_at=NULL WHERE id=?", id.refused);
  const right = {
    balance: 28111 + 900 + 75 + 40,
    rows: { stays: 28111, "deleted later": "deleted", "corrected later": 900, "edited here": 75, refused: 40 },
    name: "Ahmad Shah",
    phone: "+93700333444",
  };
  assert.deepEqual(await book(), right, "later changes arrive in the ordinary way");

  // The update that reads every book again from its first record.
  run("DELETE FROM schema_migrations WHERE name GLOB '043_*'");
  await db.initDb({ installId });
  assert.equal(await lib("sync/cursor").getLastPulledServerSeq(vault), 0);
  await pull();
  assert.equal(
    one("SELECT count(*) n FROM event_log WHERE event_type='entry_created' AND applied_at IS NOT NULL").n, 5,
    "the older creations are on the phone now",
  );
  assert.deepEqual(await book(), right, "a second reading must not undo a deletion or an edit");

  // The same phone as the versions from 2.3.0 to 3.3.6 left it: every creation
  // replaced its row, and before 3.2.0 the customer's name and number too.
  const handle = await tx.getDb();
  const stored = (q: string) =>
    all(`SELECT * FROM event_log WHERE ${q}`).map((e) => ({
      ...e, payload: JSON.parse(e.payload_json),
      hlc: { pms: e.hlc_physical_ms, l: e.hlc_logical, did: e.hlc_device_id },
    }));
  const spoil = async () => {
    for (const event of stored("event_type='entry_created'"))
      await lib("projection/entries").applyEntryCreated(handle, event);
    for (const event of stored("event_type='person_added'"))
      run(
        "UPDATE users SET display_name=?,phone_e164=?,field_hlcs=? WHERE id=?",
        event.payload.name, event.payload.phone_e164,
        JSON.stringify({ display_name: event.hlc, phone_e164: event.hlc }), event.target_id,
      );
    run("DELETE FROM app_meta WHERE key='reread_repair_337'");
  };
  await spoil();
  const wrong = await book();
  assert.equal(wrong.balance, 28111 + 37765 + 500 + 70 + 40, "this is what the customer saw");
  assert.deepEqual([wrong.name, wrong.phone], ["Ahmad", "+93700111222"]);
  await db.initDb({ installId });
  assert.deepEqual(await book(), right, "the next start puts the book right, and a refused deletion stays refused");

  // Changes made while the book was still being read again: the creations were
  // stored before them, but applied after them.
  const order = all("SELECT event_id,rowid AS place,applied_at AS at FROM event_log");
  run("UPDATE event_log SET rowid=-rowid,applied_at=applied_at+86400000 WHERE event_type IN ('entry_created','person_added')");
  await spoil();
  assert.equal((await book()).balance, wrong.balance);
  await db.initDb({ installId });
  assert.deepEqual(await book(), right, "a creation that was only applied later is found too");
  run("UPDATE event_log SET rowid=-rowid WHERE rowid<0");
  for (const { event_id, place, at } of order) {
    assert.equal(one("SELECT rowid AS place FROM event_log WHERE event_id=?", event_id).place, place);
    run("UPDATE event_log SET applied_at=? WHERE event_id=?", at, event_id);
  }

  // Once is enough: later starts leave the book alone.
  run("UPDATE entries SET amount_afn=1 WHERE id=?", id.stays);
  run("UPDATE entries SET is_deleted=0,deleted_at=NULL WHERE id=?", id["deleted later"]);
  await db.initDb({ installId });
  assert.equal((await book()).rows["deleted later"], 37765);
  run("UPDATE entries SET amount_afn=28111 WHERE id=?", id.stays);

  // An event that can't be read keeps neither the other tallies wrong nor the app closed.
  await spoil();
  const [edit] = all("SELECT * FROM event_log WHERE event_type='entry_amended' AND target_id=?", id["corrected later"]);
  const broken = {
    ...edit, event_id: randomUUID(), author_seq: null, hlc_physical_ms: edit.hlc_physical_ms - 1,
    payload_json: '{"changes":{"currency":"?"}}',
  };
  run(
    `INSERT INTO event_log (rowid,${Object.keys(broken)}) VALUES (-1,${Object.keys(broken).map(() => "?")})`,
    ...Object.values(broken),
  );
  await db.initDb({ installId });
  assert.deepEqual(await book(), right);
  assert.deepEqual(databaseErrors, []);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-reread-"));
exercise(dir)
  .then(() => console.log("history reread selftest passed"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    sql?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
