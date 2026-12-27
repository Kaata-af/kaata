import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as ed from "@noble/ed25519";
import Database from "better-sqlite3";
import type { PulledWireEvent } from "../projection/ingest-row";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const account = "11111111-1111-4111-8111-111111111111";
const occurrence = { entryId: "67af0e55-6117-8c1b-994a-5df4961183d1",
  eventId: "27c4b9be-ad8e-8dda-8d37-61c6a79264bf", target: "private" };
type Fixture = { vault: string; customer: string; occurredAtMs: number; canonical: PulledWireEvent };

function runChild(folder: string, phase: string) {
  execFileSync(process.execPath, [...process.execArgv, __filename, folder, phase], { stdio: "inherit" });
}

async function checkReplica(folder: string, phase: string) {
  const { vault, customer, occurredAtMs, canonical }: Fixture = JSON.parse(fs.readFileSync(path.join(folder, "race.json"), "utf8"));
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const db = lib("db") as typeof import("../db");
  const correction = lib("entry-corrections") as typeof import("../entry-corrections");
  const { pushEvents } = lib("sync/push") as typeof import("../sync/push");
  const { pullEvents } = lib("sync/pull") as typeof import("../sync/pull");
  const { ingestPulledEvents, mapPulledWireToEvent } = lib("projection/ingest-row") as typeof import("../projection/ingest-row");
  const balance = async () => (await db.getPerson(customer, "AFN"))?.balance;
  const journal = () => database.prepare("SELECT device_id,payload_json,event_sig_b64,server_acked_at,rejected_at FROM event_log WHERE event_id=?")
    .get(occurrence.eventId) as { device_id: string; payload_json: string; event_sig_b64: string; server_acked_at: number | null; rejected_at: number | null };

  if (phase === "post") {
    await db.createEntryDetailed(customer, "debt", 7.05, "my draft", { occurrence, occurredAtMs, currency: "AFN" });
    assert.equal(await balance(), 7.05);
    return;
  }

  const refusal = (legacy = false) => ({ accepted: [], duplicates: [], vault_server_seq_high: 5,
    rejected: [{ event_id: occurrence.eventId, reason: "credit_limit_exceeded",
      ...(legacy ? {} : { conflict_code: "recurring_tally_collision" }) }] });
  const respond = (_method: string, url: string, request: RequestInit) => {
    if (url === "/v1/sync/capabilities") return { multi_currency: true };
    if (url !== "/v1/sync/pull") return;
    // The fixture keeps the accepted envelope available across launches.
    const after = database.prepare("SELECT last_pulled_server_seq FROM sync_state WHERE vault_id=?").pluck().get(vault) ?? 0;
    assert.ok(request.headers);
    return { vault_id: vault, has_more: false, next_after_server_seq: 5,
      events: Number(after) < 5 ? [canonical] : [] };
  };
  const pull = () => pullEvents(vault);
  if (phase === "refusal" || phase === "legacy-refusal") {
    assert.equal(await balance(), 7.05);
    const legacy = phase === "legacy-refusal";
    phone.server = (method, url, request) => url === "/v1/sync/push" ? refusal(legacy) : respond(method, url, request);
    assert.equal((await pushEvents(vault)).rejected, 1);
    assert.equal(await balance(), legacy ? 0 : 7.05);
    return;
  }

  if (phase === "stage") {
    const remote = mapPulledWireToEvent(canonical, vault);
    assert.ok(remote.event_type === "entry_created");
    await assert.rejects(ingestPulledEvents([{ ...remote, payload: { ...remote.payload, amount_afn: 100 } }], Date.now()),
      /invalid_recurring_tally_signature/);
    await assert.rejects(ingestPulledEvents([{ ...remote, vault_id: randomUUID() }], Date.now()), /pulled_event_not_stored/);
    const impostor = randomBytes(32);
    const forged = { ...remote, signer_device_pubkey: Buffer.from(ed.getPublicKey(impostor)).toString("base64"),
      event_sig_b64: Buffer.from(ed.sign(lib("event-sig").canonicalizeEvent(remote), impostor)).toString("base64") };
    await ingestPulledEvents([forged], Date.now());
    await lib("projection/sweep").sweepVaultNow(vault);
    assert.equal(journal().device_id, installId);
    await ingestPulledEvents([remote], Date.now());
    await lib("sync/cursor").setLastPulledServerSeq(vault, 5);
    assert.equal(await balance(), 7.05);
    return;
  }

  if (phase === "late-accepted" || phase === "late-refused") {
    let sent!: () => void;
    let reply!: (verdict: object) => void;
    const requestSent = new Promise<void>((resolve) => { sent = resolve; });
    const response = new Promise<object>((resolve) => { reply = resolve; });
    phone.server = (method, url, request) => {
      if (url !== "/v1/sync/push") return respond(method, url, request);
      const { events } = JSON.parse(String(request.body));
      assert.equal(events[0].event_sig_b64, journal().event_sig_b64);
      sent();
      return response;
    };
    const pushed = pushEvents(vault);
    await Promise.race([requestSent, pushed.then(() => assert.fail("Expected a push in flight"))]);
    await pull();
    const winner = journal();
    reply(phase === "late-refused" ? refusal(true) : { accepted: [{ event_id: occurrence.eventId, server_seq: 5 }],
      rejected: [], duplicates: [], vault_server_seq_high: 5 });
    assert.deepEqual(await pushed, { pushed: 0, duplicates: 0, rejected: 0 });
    assert.deepEqual(journal(), winner);
  } else if (["undo", "legacy-undo", "legacy-undo-before-pull", "legacy-expiry"].includes(phase)) {
    const held = await correction.deleteEntryWithUndo(occurrence.entryId);
    assert.ok(held.ok);
    assert.equal(await balance(), 0);
    const deletionId = held.token.deletionEventId;
    const deletionRow = () => database.prepare("SELECT * FROM event_log WHERE event_id=?").get(deletionId) as
      { event_sig_b64: string; server_acked_at: number | null; rejected_at: number | null };
    const signature = deletionRow().event_sig_b64;
    let requests = 0;
    phone.server = (method, url, request) => {
      if (url !== "/v1/sync/push") return respond(method, url, request);
      const { events } = JSON.parse(String(request.body));
      if (++requests === 1) {
        assert.deepEqual(events.map(({ event_id }: { event_id: string }) => event_id), [occurrence.eventId]);
        return refusal(phase !== "undo");
      }
      assert.equal(phase, "legacy-expiry");
      assert.deepEqual(events.map(({ event_id }: { event_id: string }) => event_id), [deletionId]);
      assert.equal(events[0].event_sig_b64, signature);
      return { accepted: [{ event_id: deletionId, server_seq: 6 }], duplicates: [], rejected: [], vault_server_seq_high: 6 };
    };
    const undo = async () => assert.deepEqual(await correction.undoEntryDeletion(held.token),
      { ok: true, entryId: occurrence.entryId, pending: false, credit_pending: false });
    const realClock = Date.now;
    // Keep the open-window checks independent of machine load.
    Date.now = () => held.undoUntil - 1;
    try {
      assert.equal((await pushEvents(vault)).rejected, 1);
      assert.deepEqual(await lib("deletion-undo").read(held.token), { status: "open", until: held.undoUntil });
      if (phase === "legacy-undo-before-pull") {
        await undo();
        assert.equal(deletionRow(), undefined);
        await pull();
      } else if (phase === "legacy-expiry") {
        Date.now = () => held.undoUntil + 1;
        // Until the winning creation is verified, a real denial and an old
        // duplicate refusal are indistinguishable. The deletion cannot ship.
        assert.equal((await pushEvents(vault)).pushed, 0);
        assert.equal(requests, 1);
        await pull();
        assert.equal(await balance(), 0);
        assert.equal((await pushEvents(vault)).pushed, 1);
        assert.equal(requests, 2);
        assert.ok(deletionRow().server_acked_at);
        assert.equal(deletionRow().rejected_at, null);
        assert.equal(await balance(), 0);
        assert.equal(journal().event_sig_b64, canonical.event_sig_b64);
        return;
      } else {
        await pull();
        assert.equal(await balance(), 0, "a held deletion still hides the canonical posting");
        await undo();
      }
    } finally {
      Date.now = realClock;
    }
  } else if (phase === "old-cursor") {
    // Both shipped releases could acknowledge the losing envelope by ID and
    // advance their cursor. Its projection key still matches the server digest.
    await lib("sync/cursor").setLastPulledServerSeq(vault, 5);
    database.prepare("UPDATE event_log SET server_acked_at=? WHERE event_id=?").run(Date.now(), occurrence.eventId);
    database.prepare("INSERT INTO app_meta(key,value) VALUES(?,?)")
      .run(`history_check_320:${vault}`, JSON.stringify({ through: 5, due: 0 }));
    const key = `e${occurrence.entryId}`;
    const audit = [
      { digests: { [key.slice(0, 2)]: createHash("sha256").update(key).digest("hex") } },
      { keys: [{ key, seq: 5 }], has_more: false },
      { events: [canonical] },
    ];
    let count = 0;
    phone.server = (method, url, request) => url === "/v1/sync/history-check"
      ? { vault_id: vault, through: 5, ...audit[count++] }
      : respond(method, url, request);
    await lib("sync/history-check").checkPulledHistory(await lib("auth").captureCurrentSession(), [vault]);
    assert.equal(count, 3);
    assert.equal(await lib("sync/cursor").getLastPulledServerSeq(vault), 5);
  } else {
    phone.server = respond;
    await pull();
  }

  assert.equal(await balance(), 6.38);
  assert.equal(journal().event_sig_b64, canonical.event_sig_b64);
  assert.ok(journal().server_acked_at);
  assert.equal(journal().rejected_at, null);
  assert.equal(database.prepare("SELECT COUNT(*) FROM entries WHERE id=? AND is_deleted=0").pluck().get(occurrence.entryId), 1);
  const state = await correction.readRecurringTallyConflict(occurrence.entryId);
  assert.ok(state.ok && state.conflict?.status === "superseded");
  assert.equal(state.conflict.attempted.amountAfn, 7.05);
  assert.equal(state.conflict.accepted.amountAfn, 6.38);
  await pull();
  assert.equal(await balance(), 6.38);
  assert.deepEqual(await pushEvents(vault), { pushed: 0, duplicates: 0, rejected: 0 });
}

export async function exerciseRecurringTallySync(folder: string) {
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vault = tx.getActiveVaultIdSync();
  const customer = await db.createPerson("Customer", null, null);
  assert.ok(customer.ok);
  const otherInstall = randomUUID();
  const secret = randomBytes(32);
  const pubkey = Buffer.from(ed.getPublicKey(secret)).toString("base64");
  await lib("event-log").appendVaultDeviceAdded({ targetVaultId: vault, accountId: account, deviceId: otherInstall, devicePubkeyB64: pubkey });
  database.prepare("UPDATE event_log SET server_acked_at=? WHERE applied_at IS NOT NULL").run(Date.now());
  const baseline = path.join(folder, "baseline.db");
  await database.backup(baseline);

  const occurredAtMs = Date.now();
  await db.createEntryDetailed(customer.id, "debt", 6.38, "accepted posting", { occurrence, occurredAtMs, currency: "AFN" });
  phone.server = (_method, url) => url === "/v1/sync/capabilities" ? { multi_currency: true }
    : url === "/v1/sync/push" ? { accepted: [{ event_id: occurrence.eventId, server_seq: 5 }], duplicates: [], rejected: [], vault_server_seq_high: 5 }
    : undefined;
  assert.equal((await lib("sync/push").pushEvents(vault)).pushed, 1);
  assert.equal((await db.getPerson(customer.id))?.balance, 6.38);
  const row = database.prepare("SELECT * FROM event_log WHERE event_id=?").get(occurrence.eventId) as Record<string, any>;
  const canonical: PulledWireEvent = { ...row, event_id: row.event_id, event_type: row.event_type, target_id: row.target_id,
    relationship_id: row.relationship_id, device_id: row.device_id, account_id: row.actor_account_id,
    payload: JSON.parse(row.payload_json), schema_version: row.payload_schema, server_seq: 5,
    hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id } };
  const staged = path.join(folder, "loser");
  fs.mkdirSync(staged);
  fs.copyFileSync(baseline, path.join(staged, "kaata.db"));
  fs.writeFileSync(path.join(staged, "keychain.json"), JSON.stringify({ kaata_mesh_device_privkey: secret.toString("base64") }));
  fs.writeFileSync(path.join(staged, "race.json"), JSON.stringify({ vault, customer: customer.id, occurredAtMs, canonical } satisfies Fixture));
  const copy = new Database(path.join(staged, "kaata.db"));
  copy.prepare("UPDATE app_meta SET value=? WHERE key='install_id'").run(otherInstall);
  copy.prepare("UPDATE app_meta SET value=? WHERE key='mesh_device_ed25519_pubkey'").run(pubkey);
  copy.close();
  runChild(staged, "post");
  const posted = new Database(path.join(staged, "kaata.db"));
  try {
    for (const phases of [["refusal", "pull"], ["legacy-refusal", "pull"], ["stage", "pull"],
      ["late-accepted"], ["late-refused"], ["undo"], ["legacy-undo"], ["legacy-undo-before-pull"],
      ["legacy-expiry"], ["old-cursor"]]) {
      const replica = path.join(folder, phases[0]);
      fs.mkdirSync(replica);
      await posted.backup(path.join(replica, "kaata.db"));
      for (const file of ["race.json", "keychain.json"]) fs.copyFileSync(path.join(staged, file), path.join(replica, file));
      for (const phase of phases) runChild(replica, phase);
    }
  } finally {
    posted.close();
  }
  assert.deepEqual(databaseErrors, []);
  console.log("Private recurring tally collision selftest passed");
}

if (require.main === module) {
  const [, , folder, phase] = process.argv;
  const target = folder ?? fs.mkdtempSync(path.join(os.tmpdir(), "kaata-recurring-tally-"));
  const run = async () => {
    if (phase) await checkReplica(target, phase);
    else await exerciseRecurringTallySync(target);
    assert.deepEqual(databaseErrors, []);
  };
  run().then(() => { if (database?.open) database.close(); if (!folder) fs.rmSync(target, { recursive: true, force: true }); process.exit(0); })
    .catch((error) => { console.error(error, databaseErrors); process.exit(1); });
}
