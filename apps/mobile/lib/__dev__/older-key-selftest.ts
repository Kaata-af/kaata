// A phone that lost its key writes the record of its new key first. Only then does
// it download the record of its older key, together with the entries that the older
// key signed. Until 3.3.8 that older key was left out, and the kaata stayed empty.
// Runs on the app schema, with the real pull, sweep, role gate and appliers.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database as sql, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const all = (q: string, ...args: unknown[]): any[] => sql.prepare(q).all(...args);
const one = (q: string, ...args: unknown[]): any => sql.prepare(q).get(...args);
const run = (q: string, ...args: unknown[]) => sql.prepare(q).run(...args);

type Key = { pub: string; sign: (m: Uint8Array) => Promise<Uint8Array> };
function newKey(): Key {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = Buffer.from(publicKey.export({ format: "der", type: "spki" })).subarray(-32);
  return {
    pub: pub.toString("base64"),
    sign: async (m: Uint8Array) => new Uint8Array(sign(null, Buffer.from(m), privateKey)),
  };
}

async function exercise(dir: string) {
  const { installId } = await startApp(dir);
  const db = lib("db"),
    tx = lib("db-tx");
  const account = randomUUID();
  await signIn(account, installId);
  await db.createSelfProfile("Shopkeeper", "Shop", "+93700123456", "AFN", ["AFN"], "business");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
  const vault = tx.getActiveVaultIdSync();
  const session = await lib("auth").captureCurrentSession();
  const server = newKey(),
    older = newKey(),
    newer = newKey();
  await db.setAppMeta("mesh_server_pubkey_primary", server.pub);
  const { canonicalize, signEvent } = lib("event-sig");
  const { deviceWitnessTuple, memberWitnessTuple } = lib("trust/chain");
  const signed = async (event: any, key: Key) => ({
    ...event,
    account_id: event.actor_account_id,
    schema_version: event.payload_schema,
    signer_device_pubkey: key.pub,
    event_sig_b64: await signEvent(event, key.sign),
  });
  type Author = { key: Key; phone: string; account: string };
  const me = (key: Key, by = installId): Author => ({ key, phone: by, account });
  const record = (book: string, pms: number, type: string, payload: any, by: Author) =>
    signed(
      {
        event_id: randomUUID(),
        event_type: type,
        vault_id: book,
        target_id: payload.device_id ?? payload.account_id,
        relationship_id: null,
        hlc: { pms, l: 0, did: by.phone },
        device_id: by.phone,
        actor_account_id: by.account,
        payload_schema: 1,
        author_seq: null,
        payload,
      },
      by.key,
    );
  /** The server confirms who this is. The phone puts that into its own record. */
  const witness = async (tuple: any, issued_at_ms: number) => ({
    issued_at_ms,
    sig_b64: Buffer.from(
      await server.sign(new TextEncoder().encode(canonicalize(tuple))),
    ).toString("base64"),
  });
  const keyRecord = async (key: Key, pms: number, book = vault, by = installId) => {
    const binding = { account_id: account, device_id: by, device_pubkey: key.pub };
    const tuple = deviceWitnessTuple({
      vault_id: book,
      account_id: account,
      device_id: by,
      device_pubkey_b64: key.pub,
      issued_at_ms: pms,
    });
    const payload = { ...binding, witness: await witness(tuple, pms) };
    return record(book, pms, "vault_device_added", payload, me(key, by));
  };

  // One customer and seven entries, written with the older key.
  const start = one(
    "SELECT MAX(rowid) n, MAX(hlc_physical_ms) pms FROM event_log WHERE vault_id=?",
    vault,
  );
  await new Promise((done) => setTimeout(done, 30));
  await db.createPerson("Ahmad", null, "0700111222", "AF");
  const ahmad = one("SELECT id FROM users WHERE display_name='Ahmad'").id;
  for (let n = 1; n <= 7; n++) await db.createEntry(ahmad, "debt", n * 100, "entry " + n);
  const book: any[] = [];
  for (const e of all(
    "SELECT * FROM event_log WHERE vault_id=? AND rowid>? ORDER BY rowid",
    vault,
    start.n,
  ))
    book.push(
      await signed(
        {
          event_id: e.event_id,
          event_type: e.event_type,
          vault_id: vault,
          target_id: e.target_id,
          relationship_id: e.relationship_id,
          device_id: e.device_id,
          actor_account_id: e.actor_account_id,
          hlc: { pms: e.hlc_physical_ms, l: e.hlc_logical, did: e.hlc_device_id },
          payload: JSON.parse(e.payload_json),
          payload_schema: e.payload_schema,
          author_seq: e.author_seq,
        },
        older,
      ),
    );
  const olderRecord = await keyRecord(older, start.pms + 10);
  const newerRecord = await keyRecord(newer, Date.now() + 1000);
  // A backup of such a phone can also be opened on another phone.
  const away = randomUUID();
  const olderAway = await keyRecord(older, start.pms + 10, vault, away);
  const newerAway = await keyRecord(newer, Date.now() + 1000, vault, away);

  /** Back to an old copy of the data: none of this is on the phone. */
  const forget = () => {
    sql.exec("PRAGMA foreign_keys=OFF");
    for (const table of ["entries", "relationships"]) run(`DELETE FROM ${table}`);
    run("DELETE FROM event_log WHERE rowid>?", start.n);
    run("DELETE FROM users WHERE is_local_self=0");
    run("DELETE FROM vault_device_registry WHERE device_pubkey IN (?,?)", older.pub, newer.pub);
    run("DELETE FROM sync_state");
    sql.exec("PRAGMA foreign_keys=ON");
  };
  const state = (book = vault) => ({
    customers: one("SELECT count(*) n FROM relationships WHERE vault_id=?", book).n,
    entries: one("SELECT count(*) n FROM entries WHERE vault_id=?", book).n,
    total: one("SELECT COALESCE(sum(amount_afn),0) n FROM entries WHERE vault_id=?", book).n,
    keys: one(
      "SELECT count(*) n FROM vault_device_registry WHERE vault_id=? AND device_pubkey IN (?,?) AND removed_at_ms IS NULL",
      book,
      older.pub,
      newer.pub,
    ).n,
    waiting: one("SELECT count(*) n FROM event_log WHERE vault_id=? AND applied_at IS NULL", book)
      .n,
  });
  let seq = 100;
  const pull = async (book: string, events: any[]) => {
    const page = events.map((event) => ({ ...event, server_seq: ++seq }));
    phone.server = (_, route) =>
      route === "/v1/sync/pull"
        ? { vault_id: book, events: page, has_more: false, next_after_server_seq: seq }
        : undefined;
    await lib("sync/pull").pullEvents(book, session, { retryPending: true });
  };
  const whole = { customers: 1, entries: 7, total: 2800, keys: 2, waiting: 0 };
  for (const [name, pages] of [
    ["the older key first", [[olderRecord, ...book], [newerRecord]]],
    ["the newer key first", [[newerRecord], [olderRecord, ...book]]],
    ["the entries before both keys", [book, [newerRecord], [olderRecord]]],
    ["the keys of another phone", [[newerAway], [olderAway, ...book]]],
  ] as [string, any[][]][]) {
    forget();
    for (const events of pages) await pull(vault, events);
    assert.deepEqual(state(), whole, name);
  }

  // The gate decides about the record of a key. Until it has, nothing notes that key.
  forget();
  await pull(vault, [newerRecord]);
  await pull(vault, book);
  await lib("projection/ingest-row").ingestPulledEvents(
    [{ ...olderRecord, origin: "remote", server_acked_at: Date.now(), rejected_at: null }],
    Date.now(),
  );
  assert.equal(await lib("projection/missing-keys").addMissingKeys(vault), false);
  assert.equal(state().keys, 1);
  await lib("projection/sweep").sweepVaultNow(vault);
  assert.deepEqual(state(), whole);

  // The same phone as the versions until 3.3.7 left it: the record is here, the key
  // is not, and the customer sees an empty kaata.
  sql.exec("PRAGMA foreign_keys=OFF");
  for (const table of ["entries", "relationships"])
    run(`DELETE FROM ${table} WHERE vault_id=?`, vault);
  run("DELETE FROM users WHERE is_local_self=0");
  sql.exec("PRAGMA foreign_keys=ON");
  run("DELETE FROM vault_device_registry WHERE device_pubkey=?", older.pub);
  for (const event of book)
    run(
      "UPDATE event_log SET applied_at=NULL,quarantine_reason='unknown_actor' WHERE event_id=?",
      event.event_id,
    );
  assert.deepEqual(state(), { customers: 0, entries: 0, total: 0, keys: 1, waiting: 8 });
  // The next start tries what waits, and that brings the key and its entries back.
  await lib("projection/sweep").sweepAllQuarantinedVaults();
  for (let n = 0; n < 50 && state().waiting; n++)
    await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(state(), whole);

  // The same phone in somebody else's kaata, first joined by a link.
  forget();
  const owner = { key: newKey(), phone: randomUUID(), account: randomUUID() };
  const shared = randomUUID(),
    base = start.pms;
  run(
    "INSERT INTO vaults (id,name,created_at,updated_at,vault_trust_anchor_pubkey) VALUES (?,?,?,?,?)",
    shared,
    "Shared",
    base,
    base,
    owner.key.pub,
  );
  const member = { account_id: account, role: "editor" };
  const invited = memberWitnessTuple({
    vault_id: shared,
    account_id: account,
    inviter_account_id: owner.account,
    role: "editor",
    issued_at_ms: base + 2,
  });
  const byLink = { ...(await witness(invited, base + 2)), inviter_account_id: owner.account };
  const opened = { account_id: owner.account, role: "owner" };
  const joining = [
    await record(shared, base + 1, "vault_member_added", opened, owner),
    await record(shared, base + 2, "vault_member_added", { ...member, witness: byLink }, me(older)),
    await keyRecord(older, base + 3, shared),
  ];
  const now = Date.now();
  const mine = await Promise.all(
    book.map((event) => signed({ ...event, event_id: randomUUID(), vault_id: shared }, older)),
  );
  // An editor may not write about keys. The role gate lets a key in because the server
  // confirms it, so the record of a key must reach the gate before anything notes the key.
  await pull(shared, [...joining, await keyRecord(newer, now, shared)]);
  assert.deepEqual(state(shared), { customers: 0, entries: 0, total: 0, keys: 2, waiting: 0 });
  await pull(shared, mine);
  assert.deepEqual(state(shared), whole);

  // Removed after the sixth entry, and back with a new key. That key is here first.
  // What the older key signed before the removal shows, and what it signed later doesn't.
  forget();
  const last = mine.at(-1);
  const back = { account_id: account, device_id: installId, device_pubkey: newer.pub };
  await pull(shared, [
    joining[0],
    await record(shared, now + 1, "vault_member_added", member, owner),
    await record(shared, now + 2, "vault_device_added", back, owner),
  ]);
  await pull(shared, [
    ...joining.slice(1),
    ...mine,
    await record(
      shared,
      last.hlc.pms,
      "vault_member_removed",
      { account_id: account },
      { ...owner, phone: "00000000-0000-4000-8000-000000000000" },
    ),
  ]);
  assert.deepEqual(state(shared), { customers: 1, entries: 6, total: 2100, keys: 1, waiting: 1 });
  assert.deepEqual(databaseErrors, []);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-older-key-"));
exercise(dir)
  .then(() => console.log("older key selftest passed"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    sql?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    // A sweep may still be planned.
    process.exit();
  });
