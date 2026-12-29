import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import * as ed from "@noble/ed25519";
import { transformSync } from "esbuild";
import Database from "better-sqlite3";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { LedgerEvent } from "../events";
import type { TransferDraft } from "../transfer-model";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const account = "11111111-1111-4111-8111-111111111111";

const toLedger = (stored: Record<string, any>): LedgerEvent => ({
  ...stored, payload: JSON.parse(stored.payload_json),
  hlc: { pms: stored.hlc_physical_ms, l: stored.hlc_logical, did: stored.hlc_device_id },
} as LedgerEvent);

type UndoRace = {
  vaultId: string;
  original: string;
  entryId: string;
  undoId: string;
  customers: [string, string];
  before: number[];
  after: number[];
  pullFirst: boolean;
  winner?: LedgerEvent[];
};

async function checkTransferUndoRace(folder: string, phase: string): Promise<void> {
  const fixture = JSON.parse(fs.readFileSync(path.join(folder, "undo-race.json"), "utf8")) as UndoRace;
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const { vaultId, original, entryId, undoId, customers, before, after, pullFirst, winner } = fixture;
  const db = lib("db") as typeof import("../db");
  const ops = lib("entry-corrections") as typeof import("../entry-corrections");
  const balances = async () => (await Promise.all(customers.flatMap((id) => [
    db.getPerson(id, "AFN"), db.getPerson(id, "USD"),
  ]))).map((person) => person?.balance);

  if (phase === "--undo-race-queue") {
    assert.deepEqual(await balances(), before);
    assert.deepEqual(await ops.undoTransfer(original), { ok: true, transferId: undoId, pending: true, credit_pending: false });
    assert.deepEqual(await balances(), before);
    assert.deepEqual(databaseErrors, []);
    return;
  }

  assert.ok(winner && winner.length === 2);
  const sync = lib("sync/push") as typeof import("../sync/push");
  const ingest = lib("projection/ingest-row") as typeof import("../projection/ingest-row");
  const sweep = lib("projection/sweep") as typeof import("../projection/sweep");
  const loser = database.prepare(`SELECT event_id,target_id FROM event_log WHERE origin='local' AND device_id=?
    AND json_extract(payload_json,'$.transfer_id')=? ORDER BY target_id`).all(installId, undoId) as
    { event_id: string; target_id: string }[];
  assert.deepEqual(loser.map((event) => event.target_id), winner.map((event) => event.target_id).sort());
  assert.equal(new Set([...loser.map((event) => event.event_id), ...winner.map((event) => event.event_id)]).size, 4);

  const pull = async (expected: number) => {
    if (expected) {
      assert.equal(await ingest.ingestPulledEvents(winner.slice(0, 1), Date.now()), 1);
      await sweep.sweepVaultNow(vaultId);
      assert.deepEqual(await balances(), before);
    }
    assert.equal(await ingest.ingestPulledEvents(winner, Date.now()), expected ? 1 : 0);
    await sweep.sweepVaultNow(vaultId);
    assert.deepEqual(await balances(), after);
    assert.equal((await ops.readTransferUndo(entryId)).status, "already_undone");
  };
  const refuse = async () => {
    let pushes = 0;
    phone.server = (_method, url) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url !== "/v1/sync/transfer") return;
      pushes++;
      return { accepted: [], duplicates: [], vault_server_seq_high: 2,
        rejected: loser.map(({ event_id }) => ({ event_id, reason: "transfer_conflict" })) };
    };
    await sync.pushEvents(vaultId);
    assert.equal(pushes, 1);
    assert.equal(database.prepare(`SELECT COUNT(*) FROM event_log WHERE device_id=? AND applied_at IS NULL
      AND last_reject_reason='transfer_conflict' AND rejected_at IS NOT NULL`).pluck().get(installId), 2);
  };

  if (phase === "--undo-race-first") {
    assert.deepEqual(await balances(), before);
    if (pullFirst) await pull(2);
    else {
      await refuse();
      assert.deepEqual(await balances(), before);
    }
  } else {
    assert.deepEqual(await balances(), pullFirst ? after : before);
    if (pullFirst) await refuse();
    else await pull(2);
    assert.deepEqual(await balances(), after);
    await pull(0);
    assert.deepEqual(await ops.undoTransfer(original), { ok: false, reason: "already_undone" });
    assert.deepEqual(database.prepare(`SELECT current_event_id FROM entries WHERE transfer_id=? ORDER BY current_event_id`)
      .pluck().all(undoId), winner.map((event) => event.event_id).sort());
  }
  assert.deepEqual(databaseErrors, []);
}

async function checkRefusalRestart(folder: string, crash: boolean): Promise<void> {
  const { vaultId, sourceEventId, source, target } = JSON.parse(fs.readFileSync(path.join(folder, "refusal.json"), "utf8"));
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const db = lib("db") as typeof import("../db");
  const balances = async () => [(await db.getPerson(source))?.balance, (await db.getPerson(target))?.balance];
  assert.deepEqual(await balances(), [0, 12.34]);
  if (crash) {
    const connection = await lib("db-tx").getDb();
    await connection.withTransactionAsync(async () => {
      assert.ok(await lib("credit-admission").revertCreationWithPendingMove(connection, sourceEventId, "credit_limit_exceeded", Date.now()));
      // Exit with the writer still open, after the rollback mutations and before COMMIT.
      process.exit(37);
    });
  }
  let pushes = 0;
  phone.server = (_method, url) => {
    if (url === "/v1/sync/capabilities") return { multi_currency: true };
    if (url !== "/v1/sync/push") return;
    pushes++;
    return { accepted: [], duplicates: [], rejected: [{ event_id: sourceEventId, reason: "credit_limit_exceeded" }], vault_server_seq_high: 0 };
  };
  await lib("sync/push").pushEvents(vaultId);
  assert.deepEqual(await balances(), [0, 0]);
  await lib("sync/push").pushEvents(vaultId);
  assert.equal(pushes, 1);
  const connection = await lib("db-tx").getDb();
  await connection.withTransactionAsync(async () => {
    assert.equal(await lib("credit-admission").revertCreationWithPendingMove(connection, sourceEventId, "credit_limit_exceeded", Date.now()), false);
  });
  assert.deepEqual(await balances(), [0, 0]);
  assert.deepEqual(databaseErrors, []);
}

async function checkMoveReplica(folder: string): Promise<void> {
  const { vaultId, events } = JSON.parse(fs.readFileSync(path.join(folder, "move.json"), "utf8")) as {
    vaultId: string; events: LedgerEvent[];
  };
  const { installId } = await startApp(folder);
  const ingest = lib("projection/ingest-row") as typeof import("../projection/ingest-row");
  const sweep = lib("projection/sweep") as typeof import("../projection/sweep");
  if (events[0].event_type === "entry_created") {
    const db = lib("db") as typeof import("../db");
    const customer = database.prepare("SELECT user_b_id FROM relationships WHERE id=?")
      .pluck().get(events[0].relationship_id) as string;
    assert.equal((await db.getPerson(customer))?.balance, 12.89);
    await ingest.ingestPulledEvents([events[0]], Date.now());
    assert.equal((await sweep.sweepVaultNow(vaultId)).pendingApply, true);
    assert.equal((await db.getPerson(customer))?.balance, 12.89);
    await ingest.ingestPulledEvents([events[1]], Date.now());
    assert.equal((await sweep.sweepVaultNow(vaultId)).pendingApply, false);
    assert.equal((await db.getPerson(customer))?.balance, -6.51);
    // A portable restore can already have both projected rows, with newer
    // contents on the replacement, before it has either signed envelope.
    database.prepare("DELETE FROM event_log WHERE event_id IN (?,?)").run(events[0].event_id, events[1].event_id);
    database.prepare("UPDATE entries SET amount_afn=7.5 WHERE id=?").run(events[0].target_id);
    await ingest.ingestPulledEvents(events, Date.now(), true);
    assert.equal((await sweep.sweepVaultNow(vaultId)).pendingApply, false);
    assert.equal((await db.getPerson(customer))?.balance, -7.5);
    assert.deepEqual(databaseErrors, []);
    return;
  }
  const visibility = () => database.prepare(`SELECT
    (SELECT is_deleted FROM entries WHERE id=?) AS removed,
    (SELECT amount_afn FROM entries WHERE id=? AND type='payment' AND currency='USD') AS received`,
  ).get(events[0].target_id, events[1].target_id);
  assert.deepEqual(visibility(), { removed: 0, received: null });
  await ingest.ingestPulledEvents([events[0]], Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.deepEqual(visibility(), { removed: 0, received: null });

  await signIn(account, installId);
  const destination = database.prepare("SELECT user_b_id FROM relationships WHERE id=?")
    .pluck().get(events[1].relationship_id) as string;
  const ops = lib("entry-corrections") as typeof import("../entry-corrections");
  const competing = await ops.moveEntryToPerson(events[0].target_id, destination);
  assert.ok(competing.ok && competing.pending);
  const competingVisible = () => database.prepare("SELECT amount_afn FROM entries WHERE id=? AND deleted_at IS NULL")
    .pluck().get(competing.entryId);
  assert.equal(competingVisible(), 1.41);
  assert.deepEqual(visibility(), { removed: 1, received: null });
  // The other phone could not know about a photo waiting only here.
  const queued = randomUUID();
  database.prepare(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
    VALUES(?,?,?,?,?,'private','image','image/jpeg',x'0102')`).run(queued, vaultId, account, installId, events[0].target_id);
  await ingest.ingestPulledEvents([events[1]], Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.deepEqual(visibility(), { removed: 1, received: 2.14 });
  assert.equal(competingVisible(), undefined);
  assert.equal(database.prepare("SELECT entry_id FROM tally_media_outbox WHERE id=?").pluck().get(queued),
    events[1].target_id, "pending photo follows the ordinary move pulled from another phone");
  assert.deepEqual(await ops.readEntryMoveStatus(competing.moveId), { ok: false, reason: "changed" });
  assert.deepEqual(databaseErrors, []);
}

async function checkOfflineMove(folder: string, reopened: boolean): Promise<void> {
  await startApp(folder);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const ops = lib("entry-corrections") as typeof import("../entry-corrections");
  const deletion = lib("deletion-undo") as typeof import("../deletion-undo");
  const stateFile = path.join(folder, "offline-move.json");
  if (!reopened) {
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
    const source = await db.createPerson("Source", null, null);
    const target = await db.createPerson("Target", null, null);
    assert.ok(source.ok && target.ok);
    const entry = await db.createEntry(source.id, "debt", 5.19, "offline");
    assert.equal((await db.getPerson(source.id))?.balance, 5.19);
    const moved = await ops.moveEntryToPerson(entry, target.id);
    assert.ok(moved.ok && moved.pending);
    const tallied = await db.createEntry(source.id, "payment", 0.46, "local only");
    const undoable = await ops.deleteEntryWithUndo(tallied);
    assert.ok(undoable.ok && undoable.token.accountId === null);
    assert.equal((await db.getPerson(source.id))?.balance, 0);
    assert.ok((await deletion.undo(undoable.token)).ok);
    assert.equal((await db.getPerson(source.id))?.balance, -0.46);
    const closing = await ops.deleteEntryWithUndo(tallied);
    assert.ok(closing.ok);
    assert.equal((await deletion.read(closing.token)).status, "open");
    const sender = await db.createPerson("Offline sender", null, null);
    const recipient = await db.createPerson("Offline recipient", null, null);
    assert.ok(sender.ok && recipient.ok);
    const localSession = await lib("auth").captureCurrentSession();
    const draft = { fromId: sender.id, toId: recipient.id, fromCurrency: "AFN", toCurrency: "AFN",
      fromAmount: 4.29, toAmount: 4.29, occurredAtMs: Date.now(), locale: "en", note: "" } as const;
    const original = await lib("transfers").createTransfer(localSession, tx.getActiveVaultIdSync(), draft);
    assert.equal((await db.getPerson(sender.id))?.balance, 4.29);
    assert.ok((await ops.undoTransfer(original.transferId)).ok);
    assert.equal((await db.getPerson(sender.id))?.balance, 0);
    assert.equal((await db.getPerson(recipient.id))?.balance, 0);
    assert.deepEqual(await ops.undoTransfer(original.transferId), { ok: false, reason: "already_undone" });
    fs.writeFileSync(stateFile, JSON.stringify({ source: source.id, target: target.id, moveId: moved.moveId, closing,
      original: original.transferId, from: sender.id, to: recipient.id }));
  }
  const saved = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
    source: string; target: string; moveId: string; closing: { token: import("../entry-corrections").EntryDeletionUndoToken };
    original: string; from: string; to: string;
  };
  assert.equal((await db.getPerson(saved.source))?.balance, 0);
  assert.equal((await db.getPerson(saved.target))?.balance, 5.19);
  assert.deepEqual(await ops.readEntryMoveStatus(saved.moveId), { ok: true, status: "pending", pending: true, credit_pending: false });
  const lanes = database.prepare(`SELECT actor_account_id,server_acked_at,applied_at IS NOT NULL AS applied
    FROM event_log WHERE json_extract(payload_json,'$.entry_move_id')=?`).all(saved.moveId);
  assert.deepEqual(lanes, Array(2).fill({ actor_account_id: null, server_acked_at: null, applied: 1 }));
  if (reopened) {
    assert.deepEqual(await deletion.read(saved.closing.token), { status: "final" });
    assert.deepEqual(await deletion.undo(saved.closing.token), { ok: false, reason: "too_late" });
    assert.deepEqual(database.prepare("SELECT next_push_at,author_seq FROM event_log WHERE event_id=?")
      .get(saved.closing.token.deletionEventId), { next_push_at: null, author_seq: null });

    await signIn(account, tx.getInstallIdSync());
    const pending = JSON.stringify([saved.original, lib("entry-correction-ids").transferUndoId(saved.original)]);
    const setAck = database.prepare(`UPDATE event_log SET server_acked_at=?
      WHERE COALESCE(json_extract(payload_json,'$.transfer_id'),'') NOT IN (SELECT value FROM json_each(?))`);
    setAck.run(Date.now(), pending);
    const postpone = database.prepare("UPDATE event_log SET next_push_at=? WHERE json_extract(payload_json,'$.transfer_id')=?");
    postpone.run(Date.now() + 60_000, saved.original);
    const acknowledgeOne = database.prepare(`UPDATE event_log SET server_acked_at=? WHERE
      json_extract(payload_json,'$.transfer_id')=? AND json_extract(payload_json,'$.transfer_side')='from'`);
    acknowledgeOne.run(Date.now(), saved.original);
    const submitted: string[] = [];
    phone.server = (_method, url, request) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url !== "/v1/sync/transfer") return;
      const { events } = JSON.parse(String(request.body));
      submitted.push(events[0].payload.transfer_id);
      assert.equal(events[0].payload.transfer_id, saved.original);
      return { accepted: [], duplicates: [], vault_server_seq_high: 0,
        rejected: events.map(({ event_id }: { event_id: string }) => ({ event_id, reason: "transfer_conflict" })) };
    };
    const sync = lib("sync/push") as typeof import("../sync/push");
    await sync.pushEvents(tx.getActiveVaultIdSync());
    assert.deepEqual(submitted, []);
    acknowledgeOne.run(null, saved.original);
    postpone.run(null, saved.original);
    await sync.pushEvents(tx.getActiveVaultIdSync());
    assert.deepEqual(submitted, [saved.original]);
    assert.deepEqual([(await db.getPerson(saved.from))?.balance, (await db.getPerson(saved.to))?.balance], [0, 0]);
    assert.equal(database.prepare(`SELECT COUNT(*) FROM event_log WHERE applied_at IS NULL AND rejected_at IS NOT NULL
      AND json_extract(payload_json,'$.transfer_id') IN (SELECT value FROM json_each(?))`).pluck().get(pending), 4);
  }
  assert.deepEqual(databaseErrors, []);
}

export async function exerciseEntryCorrections(folder: string) {
  const { installId } = await startApp(folder);
  await signIn(account, installId);
  const db = lib("db") as typeof import("../db");
  const ops = lib("entry-corrections") as typeof import("../entry-corrections");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const sync = lib("sync/push") as typeof import("../sync/push");
  const sweep = lib("projection/sweep") as typeof import("../projection/sweep");
  const ids = lib("entry-correction-ids") as typeof import("../entry-correction-ids");
  const session = await lib("auth").captureCurrentSession();
  await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN", "USD"], "inventory");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vaultId = tx.getActiveVaultIdSync();

  const person = async (name: string) => {
    const result = await db.createPerson(name, null, null);
    assert.ok(result.ok);
    return result.id;
  };
  const karim = await person("Karim");
  const nadia = await person("Nadia");
  const balance = async () => (await Promise.all([
    db.getPerson(karim, "AFN"), db.getPerson(karim, "USD"),
    db.getPerson(nadia, "AFN"), db.getPerson(nadia, "USD"),
  ])).map((p) => p?.balance);
  const create = async (personId: string, type: "debt" | "payment", amount: number, note: string, currency = "AFN") =>
    (await db.createEntryDetailed(personId, type, amount, note, {
      currency, receiptMethod: type === "payment" ? "bank" : null,
    })).entry_id;
  const undoId = (original: string) => ids.transferUndoId(original)!;
  const rowsFor = (transferId: string) => database.prepare(
    "SELECT * FROM event_log WHERE json_extract(payload_json,'$.transfer_id')=? ORDER BY hlc_logical",
  ).all(transferId) as Record<string, any>[];
  const rowEntry = (transferId: string) => database.prepare(
    "SELECT id FROM entries WHERE transfer_id=? LIMIT 1",
  ).pluck().get(transferId) as string;
  const ack = () => database.prepare(
    `UPDATE event_log SET server_acked_at=? WHERE rejected_at IS NULL AND applied_at IS NOT NULL
     AND (next_push_at IS NULL OR next_push_at<=?)`,
  ).run(Date.now(), Date.now());
  const transfer = async (draft: Partial<TransferDraft> = {}) =>
    (await lib("transfers").createTransfer(session, vaultId, {
      fromId: karim, toId: nadia, fromCurrency: "AFN", toCurrency: "AFN",
      fromAmount: 3.21, toAmount: 3.21, occurredAtMs: Date.now(), locale: "en", note: "",
      ...draft,
    })).transferId as string;

  function serverVerdict(transferId: string, resource: "transfer" | "balance-exchange", reason?: string) {
    let pushes = 0;
    phone.server = (_method, url) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url !== `/v1/sync/${resource}`) return;
      pushes++;
      const events = rowsFor(transferId);
      assert.equal(events.length, 2);
      const ids = events.map((row) => row.event_id);
      return {
        accepted: reason ? [] : ids.map((event_id, index) => ({ event_id, server_seq: index + 1 })),
        duplicates: [], rejected: reason ? ids.map((event_id) => ({ event_id, reason })) : [],
        vault_server_seq_high: reason ? 0 : 2,
      };
    };
    return () => assert.equal(pushes, 1);
  }

  const first = await create(karim, "debt", 12.34, "initial");
  const seen = (await db.getEntry(first))!;
  assert.deepEqual(await balance(), [12.34, 0, 0, 0]);
  const update = async (id: string, type: "debt" | "payment", amount: number, currency: string) => {
    const original = (await db.getEntry(id))!;
    const date = original.created_at - 3600000;
    await db.updateEntry(id, amount, "corrected", date, currency, {
      session, vaultId, original, type, receiptMethod: type === "payment" ? "bank" : null,
      shouldContinue: () => true,
    });
    return date;
  };
  const date = await update(first, "payment", 2.35, "USD");
  assert.deepEqual(await balance(), [0, -2.35, 0, 0]);
  assert.deepEqual(await ops.deleteEntryWithUndo(first, seen), { ok: false, reason: "changed" });
  assert.deepEqual(await db.softDeleteEntry(first, seen), { ok: false, reason: "changed" });
  assert.deepEqual(await ops.moveEntryToPerson(first, nadia, {}, seen), { ok: false, reason: "changed" });
  const changes = database.prepare(
    "SELECT payload_json FROM event_log WHERE target_id=? AND event_type='entry_amended'",
  ).pluck().all(first).map((raw) => JSON.parse(raw as string).changes);
  assert.deepEqual(changes, [{
    type: "payment", amount_afn: 2.35, currency: "USD", note: "corrected", occurred_at_ms: date, receipt_method: "bank",
  }]);
  await update(first, "debt", 2.35, "USD");
  assert.deepEqual(await balance(), [0, 2.35, 0, 0]);
  assert.equal((await db.getEntry(first))!.receipt_method, null);
  assert.deepEqual(await balance(), [0, 2.35, 0, 0]);

  const received = await create(karim, "payment", 1.12, "receipt", "USD");
  const before = (await db.getEntry(received))!;
  const [deleted, other] = await ops.deleteEntriesWithUndo([received, first]);
  assert.ok(deleted.ok && other.ok);
  assert.deepEqual(await balance(), [0, 0, 0, 0]);
  assert.deepEqual(await ops.undoEntryDeletion({ ...deleted.token, accountId: randomUUID() }), { ok: false, reason: "changed" });
  const [[restored, restoredOther], secondTap] = await Promise.all([
    ops.undoEntryDeletions([deleted.token, other.token]), ops.undoEntryDeletion(deleted.token),
  ]);
  assert.ok(restored.ok && restoredOther.ok);
  assert.deepEqual(secondTap, { ok: false, reason: "already_undone" });
  assert.equal(deleted.undoUntil, other.undoUntil);
  assert.equal(restored.entryId, received);
  assert.equal(restoredOther.entryId, first);
  const after = (await db.getEntry(restored.entryId))!;
  assert.deepEqual([after.created_at, after.recorded_at_ms, after.receipt_method, after.note],
    [before.created_at, before.recorded_at_ms, "bank", "receipt"]);
  assert.equal(after.proposed_by_user_id, before.proposed_by_user_id);
  assert.deepEqual(await balance(), [0, 1.23, 0, 0]);

  // Both the in-progress stock link and a queued attachment block replacement.
  database.prepare(`INSERT INTO book_inventory(vault_id,kind,id,account_id,pending) VALUES(?,'private',?,?,?)`)
    .run(vaultId, restoredOther.entryId, account, JSON.stringify({ stock: [{ product_id: randomUUID() }] }));
  await assert.rejects(update(restoredOther.entryId, "payment", 2.35, "USD"), { reason: "stock" });
  assert.deepEqual(await ops.deleteEntryWithUndo(restoredOther.entryId), { ok: false, reason: "stock" });
  database.prepare(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
    VALUES(?,?,?,?,?,'private','image','image/jpeg',?)`).run(randomUUID(), vaultId, account, installId, after.id, Buffer.from("image"));
  assert.deepEqual(await ops.deleteEntryWithUndo(after.id), { ok: false, reason: "attachment" });
  assert.deepEqual(await balance(), [0, 1.23, 0, 0]);

  const original = await transfer();
  assert.deepEqual(await balance(), [3.21, 1.23, -3.21, 0]);
  assert.deepEqual(await ops.undoTransfer(original), { ok: false, reason: "unverified" });
  ack();
  assert.equal((await ops.readTransferUndo(rowEntry(original))).status, "available");
  lib("i18n").setLocale("fa");
  assert.deepEqual(await ops.undoTransfer(original), { ok: true, transferId: undoId(original), pending: true, credit_pending: false });
  lib("i18n").setLocale("en");
  assert.deepEqual(await ops.undoTransfer(original), { ok: true, transferId: undoId(original), pending: true, credit_pending: false });
  assert.equal(rowsFor(undoId(original)).length, 2);
  assert.deepEqual(rowsFor(undoId(original)).map((row: any) => JSON.parse(row.payload_json).note.split(" #")[0]).sort(),
    ["انتقال از حساب", "انتقال به حساب"], "the undo is written in the language of the app");
  assert.deepEqual(await balance(), [3.21, 1.23, -3.21, 0]);
  const accepted = serverVerdict(undoId(original), "transfer");
  await sync.pushEvents(vaultId);
  await sweep.sweepVaultNow(vaultId);
  accepted();
  assert.deepEqual(await balance(), [0, 1.23, 0, 0]);
  assert.equal((await ops.readTransferUndo(rowEntry(original))).status, "already_undone");
  assert.deepEqual(await ops.undoTransfer(original), { ok: false, reason: "already_undone" });
  assert.deepEqual(await ops.undoTransfer(undoId(original)), { ok: false, reason: "is_undo" });

  const cancelled = await transfer({ fromAmount: 1.11, toAmount: 1.11 });
  ack();
  phone.server = () => undefined;
  assert.equal((await ops.undoTransfer(cancelled)).ok, true);
  const rejectedCredit = serverVerdict(undoId(cancelled), "transfer", "credit_limit_exceeded");
  await sync.pushEvents(vaultId);
  rejectedCredit();
  const retryable = await ops.readTransferUndo(rowEntry(cancelled));
  assert.ok(retryable.status === "available" && retryable.previousRefusal === "credit_limit");
  assert.deepEqual(await balance(), [1.11, 1.23, -1.11, 0]);

  const conversion = await transfer({ toId: karim, fromCurrency: "AFN", toCurrency: "USD",
    fromAmount: 10.1, toAmount: 1.2, exchangeSource: "to" });
  ack();
  assert.deepEqual(await balance(), [11.21, 0.03, -1.11, 0]);
  const payment = await create(karim, "payment", 2, "later payment");
  assert.deepEqual(await ops.undoTransfer(conversion), { ok: false, reason: "conversion_balance" });
  assert.equal(rowsFor(undoId(conversion)).length, 0);
  await db.softDeleteEntry(payment);
  ack();
  const converted = serverVerdict(undoId(conversion), "balance-exchange");
  assert.deepEqual(await ops.undoTransfer(conversion), { ok: true, transferId: undoId(conversion), pending: false, credit_pending: false });
  converted();
  assert.deepEqual(await balance(), [1.11, 1.23, -1.11, 0]);

  const demoted = await transfer({ fromAmount: 0.23, toAmount: 0.23 });
  ack();
  const refusedRole = serverVerdict(undoId(demoted), "transfer", "insufficient_role");
  assert.deepEqual(await ops.undoTransfer(demoted), { ok: false, reason: "role" });
  refusedRole();
  assert.deepEqual(await balance(), [1.34, 1.23, -1.34, 0]);

  // Three devices queue the same undo offline. Each losing phone restarts
  // between the server's refusal and the winning envelopes, in opposite orders.
  const replicas = [true, false].map((pullFirst) => {
    const replica = path.join(folder, pullFirst ? "undo-pull-first" : "undo-refuse-first");
    fs.mkdirSync(replica);
    const install = randomUUID();
    const secret = randomBytes(32);
    const pubkey = Buffer.from(ed.getPublicKey(secret)).toString("base64");
    fs.writeFileSync(path.join(replica, "keychain.json"), JSON.stringify({ kaata_mesh_device_privkey: secret.toString("base64") }));
    return { replica, install, pubkey, secret, pullFirst };
  });
  for (const { install, pubkey } of replicas) {
    await lib("event-log").appendVaultDeviceAdded({
      targetVaultId: vaultId, accountId: account, deviceId: install, devicePubkeyB64: pubkey,
    });
  }
  const contested = await transfer();
  ack();
  const race: Omit<UndoRace, "pullFirst"> = {
    vaultId, original: contested, undoId: undoId(contested), entryId: rowEntry(contested),
    customers: [karim, nadia], before: [4.55, 1.23, -4.55, 0], after: [1.34, 1.23, -1.34, 0],
  };
  const runReplica = (phase: string, replica: string) =>
    execFileSync(process.execPath, [...process.execArgv, __filename, phase, replica], { stdio: "inherit" });
  for (const { replica, install, pubkey, pullFirst } of replicas) {
    const snapshot = path.join(replica, "kaata.db");
    await database.backup(snapshot);
    const copy = new Database(snapshot);
    copy.prepare("UPDATE app_meta SET value=? WHERE key='install_id'").run(install);
    copy.prepare("UPDATE app_meta SET value=? WHERE key='mesh_device_ed25519_pubkey'").run(pubkey);
    copy.close();
    fs.writeFileSync(path.join(replica, "undo-race.json"), JSON.stringify({ ...race, pullFirst }));
    runReplica("--undo-race-queue", replica);
  }
  phone.server = () => undefined;
  assert.equal((await ops.undoTransfer(contested)).ok, true);
  const pair = rowsFor(undoId(contested));
  assert.deepEqual(pair.map((row) => row.author_seq), [null, null]);
  for (const stored of pair) {
    const payload = JSON.parse(stored.payload_json);
    assert.equal(payload.entry_id, ids.transferUndoEntryId(undoId(contested), payload.transfer_side));
    assert.equal(stored.event_id, ids.transferUndoEventId(undoId(contested), payload.transfer_side, installId));
  }
  const acceptContested = serverVerdict(undoId(contested), "transfer");
  await sync.pushEvents(vaultId);
  await sweep.sweepVaultNow(vaultId);
  acceptContested();
  assert.deepEqual(await balance(), race.after);
  const winner = rowsFor(undoId(contested)).map(toLedger);
  for (const { replica, pullFirst } of replicas) {
    fs.writeFileSync(path.join(replica, "undo-race.json"), JSON.stringify({ ...race, pullFirst, winner }));
    runReplica("--undo-race-first", replica);
    runReplica("--undo-race-finish", replica);
  }
  const ingest = lib("projection/ingest-row") as typeof import("../projection/ingest-row");
  const [{ install: otherInstall, pubkey: otherPublic, secret: otherSecret }] = replicas;
  const signature = lib("event-sig") as typeof import("../event-sig");
  assert.equal((await ops.readTransferUndo(rowEntry(contested))).status, "already_undone");

  // Older clients can have projected both claims already. A refusal must
  // replay the accepted amount while retaining lawful edits and tombstones.
  const audit = async () => (await lib("projection/audit-log-local").fetchLocalAuditLog(vaultId,
    { cursor: null, limit: 200 })).entries as { id: string }[];
  const collisionPerson = await person("Stable posting");
  for (const reason of ["credit_limit_exceeded", "insufficient_role"]) {
    const entry = await create(collisionPerson, "debt", 6.28, "accepted", "USD");
    ack();
    const acceptedRow = database.prepare("SELECT * FROM event_log WHERE target_id=? AND event_type='entry_created'").get(entry) as Record<string, any>;
    const base = toLedger(acceptedRow);
    assert.ok(base.event_type === "entry_created");
    const refused = { ...base, event_id: randomUUID(), payload: { ...base.payload, amount_afn: 9.72 } };
    await tx.withIsolatedLedgerWrite(async (connection) => {
      await connection.runAsync(`INSERT INTO event_log(event_id,event_type,vault_id,target_id,relationship_id,
        hlc_physical_ms,hlc_logical,hlc_device_id,device_id,author_user_id_local_only,actor_account_id,
        payload_json,payload_schema,appended_at,ingested_at,applied_at,origin)
        SELECT ?,event_type,vault_id,target_id,relationship_id,hlc_physical_ms,hlc_logical,hlc_device_id,
          device_id,author_user_id_local_only,actor_account_id,?,payload_schema,appended_at,ingested_at,applied_at,origin
        FROM event_log WHERE event_id=?`, refused.event_id, JSON.stringify(refused.payload), base.event_id);
      await lib("projection/entries").applyEntryCreated(connection, refused);
    });
    assert.equal((await db.getEntry(entry))?.amount_afn, 9.72);
    if (reason === "credit_limit_exceeded") {
      await db.updateEntry(entry, 9.72, "independent note", undefined, "USD");
    } else {
      assert.ok((await db.softDeleteEntry(entry)).ok);
    }
    const beforeRefusal = (await db.getPerson(collisionPerson, "USD"))?.balance;
    assert.equal(beforeRefusal, reason === "credit_limit_exceeded" ? 9.72 : 6.28);
    await tx.withIsolatedLedgerWrite(async (connection) => {
      assert.ok(await lib("credit-admission").revertRefusedClerkTally(connection, refused.event_id, reason, Date.now()));
    });
    assert.equal((await db.getPerson(collisionPerson, "USD"))?.balance, 6.28);
    if (reason === "credit_limit_exceeded") assert.equal((await db.getEntry(entry))?.note, "independent note");
    assert.equal(database.prepare("SELECT event_id FROM event_log WHERE target_id=? AND rejected_at IS NOT NULL").pluck().get(entry), refused.event_id);
    if (reason === "credit_limit_exceeded") {
      const editId = (await db.getEntry(entry))!.current_event_id!;
      assert.ok((await audit()).some(({ id }) => id === editId));
      await tx.withIsolatedLedgerWrite(async (connection) => {
        assert.ok(await lib("credit-admission").revertRefusedClerkTally(connection, editId, reason, Date.now()));
      });
      const evidence = database.prepare("SELECT rejected_at,event_sig_b64 FROM event_log WHERE event_id=?").get(editId) as
        { rejected_at: number; event_sig_b64: string };
      assert.ok(evidence.rejected_at && evidence.event_sig_b64);
      assert.ok(!(await audit()).some(({ id }) => id === editId));
      assert.equal((await db.getEntry(entry))?.note, "accepted");
      assert.equal((await db.getPerson(collisionPerson, "USD"))?.balance, 6.28);
    }
    if (reason === "insufficient_role") {
      assert.ok(database.prepare("SELECT deleted_at FROM entries WHERE id=?").pluck().get(entry));
      const deletionId = database.prepare("SELECT current_event_id FROM entries WHERE id=?").pluck().get(entry) as string;
      await tx.withIsolatedLedgerWrite(async (connection) => {
        assert.ok(await lib("credit-admission").revertRefusedClerkTally(connection, deletionId, reason, Date.now(), true));
      });
      assert.equal((await db.getEntry(entry))?.amount_afn, 6.28);
      assert.equal((await db.getPerson(collisionPerson, "USD"))?.balance, 12.56);
    }
  }

  const protectedReceipt = await create(karim, "payment", 0.31, "credit policy");
  ack();
  database.prepare("UPDATE vaults SET registered_with_server_at=? WHERE id=?").run(Date.now(), vaultId);
  const deletion = lib("deletion-undo") as typeof import("../deletion-undo");
  const advance = async <T>(until: number, work: () => Promise<T>): Promise<T> => {
    const realNow = Date.now;
    const offset = Math.max(0, until + 1 - realNow());
    Date.now = () => realNow() + offset;
    try { return await work(); } finally { Date.now = realNow; }
  };
  phone.server = () => { throw new Error("Undo must work offline without querying photos"); };
  assert.deepEqual((await ops.getEntryCorrectionCapabilities(protectedReceipt)).deleteWithUndo, { ok: true });
  assert.deepEqual(await deletion.begin([protectedReceipt, randomUUID()]), { ok: false, reason: "missing" });
  assert.deepEqual(await balance(), [1.03, 1.23, -1.34, 0]);
  let notices = 0;
  const unsubscribe = deletion.subscribe(() => { notices++; });
  const held = await ops.deleteEntryWithUndo(protectedReceipt);
  assert.ok(held.ok);
  assert.deepEqual(await deletion.read(held.token), { status: "open", until: held.undoUntil });
  assert.deepEqual(await balance(), [1.34, 1.23, -1.34, 0]);
  assert.deepEqual(await sync.pushEvents(vaultId), { pushed: 0, duplicates: 0, rejected: 0 });

  // An ordinary HTTP push already in flight must not include the held row.
  const extra = await create(await person("Concurrent push"), "debt", 2.01, "unrelated");
  ack();
  const unrelated = database.prepare("SELECT event_id FROM event_log WHERE target_id=?").pluck().get(extra) as string;
  database.prepare("UPDATE event_log SET server_acked_at=NULL WHERE event_id=?").run(unrelated);
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  phone.server = async (_method, url, request) => {
    if (url !== "/v1/sync/push") return;
    const events = JSON.parse(String(request.body)).events;
    assert.deepEqual(events.map((event: LedgerEvent) => event.event_id), [unrelated]);
    started.resolve();
    await reply.promise;
    return { accepted: [{ event_id: unrelated, server_seq: 1 }], duplicates: [], rejected: [], vault_server_seq_high: 1 };
  };
  const concurrentPush = sync.pushEvents(vaultId);
  await Promise.race([started.promise, concurrentPush.then(() => { throw new Error("Push never reached server"); })]);
  assert.deepEqual(await ops.undoEntryDeletion(held.token), { ok: true, entryId: protectedReceipt, pending: false, credit_pending: false });
  assert.deepEqual(await deletion.read(held.token), { status: "undone" });
  assert.deepEqual(await balance(), [1.03, 1.23, -1.34, 0]);
  reply.resolve();
  await concurrentPush;
  assert.equal(database.prepare("SELECT event_id FROM event_log WHERE event_id=?").get(held.token.deletionEventId), undefined);
  unsubscribe();
  assert.ok(notices >= 2);

  const storedDeletion = (id: string) => database.prepare("SELECT * FROM event_log WHERE event_id=?").get(id) as Record<string, any>;
  for (const [reason, typed] of [["credit_limit_exceeded", "credit_limit"], ["insufficient_role", "role"]]) {
    const expired = await ops.deleteEntryWithUndo(protectedReceipt);
    assert.ok(expired.ok);
    assert.equal(storedDeletion(expired.token.deletionEventId).author_seq, null);
    phone.server = (_method, url, request) => {
      if (url !== "/v1/sync/push") return;
      const events = JSON.parse(String(request.body)).events;
      assert.deepEqual(events.map((event: LedgerEvent) => [event.event_id, event.event_type, event.payload]),
        [[expired.token.deletionEventId, "entry_deleted", {}]]);
      return { accepted: [], duplicates: [], vault_server_seq_high: 0,
        rejected: [{ event_id: expired.token.deletionEventId, reason }] };
    };
    await advance(expired.undoUntil, async () => {
      assert.deepEqual(await deletion.undo(expired.token), { ok: false, reason: "too_late" });
      if (typed === "role") await assert.rejects(sync.pushEvents(vaultId), /insufficient_role/);
      else await sync.pushEvents(vaultId);
      assert.deepEqual(await deletion.read(expired.token), { status: "refused", reason: typed });
    });
    assert.deepEqual(await balance(), [1.03, 1.23, -1.34, 0]);
  }

  const remoteSource = await person("Remote edits");
  const remotelyEdited = await create(remoteSource, "debt", 2.43, "original");
  const remotelyRemoved = await create(remoteSource, "payment", 0.19, "remote deletes");
  ack();
  const [editHeld, deleteHeld] = await ops.deleteEntriesWithUndo([remotelyEdited, remotelyRemoved]);
  assert.ok(editHeld.ok && deleteHeld.ok);
  assert.equal((await db.getPerson(remoteSource))?.balance, 0);
  const remoteHub = [editHeld, deleteHeld].map(({ token }, index): LedgerEvent => {
    const event = toLedger(storedDeletion(token.deletionEventId));
    const remote = { ...event, origin: "remote" as const, event_id: randomUUID(),
      device_id: otherInstall, author_user_id_local_only: "", hlc: { ...event.hlc, pms: event.hlc.pms + 30, did: otherInstall } };
    const changed = index === 0
      ? { ...remote, event_type: "entry_amended" as const, payload: { changes: { amount_afn: 8.76, note: "other phone" } } } as LedgerEvent
      : remote;
    return { ...changed, signer_device_pubkey: otherPublic,
      event_sig_b64: Buffer.from(ed.sign(signature.canonicalizeEvent(changed), otherSecret)).toString("base64") };
  });
  await ingest.ingestPulledEvents(remoteHub, Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.equal((await db.getPerson(remoteSource))?.balance, 0);
  assert.ok((await deletion.undo(editHeld.token)).ok);
  assert.equal((await db.getPerson(remoteSource))?.balance, 8.76);
  assert.equal((await db.getEntry(remotelyEdited))?.note, "other phone");
  assert.equal(await db.getEntry(remotelyRemoved), null);

  const lost = await ops.deleteEntryWithUndo(remotelyEdited);
  assert.ok(lost.ok);
  let attempts = 0;
  let firstWire: unknown;
  phone.server = (_method, url, request) => {
    if (url !== "/v1/sync/push") return;
    const wire = JSON.parse(String(request.body)).events;
    attempts++;
    if (attempts === 1) { firstWire = wire; return; }
    assert.deepEqual(wire, firstWire);
    return { accepted: [], duplicates: [lost.token.deletionEventId], rejected: [], vault_server_seq_high: 1 };
  };
  await advance(lost.undoUntil, async () => {
    await assert.rejects(sync.pushEvents(vaultId), /Network request failed/);
    assert.equal(storedDeletion(lost.token.deletionEventId).server_acked_at, null);
    assert.equal((await db.getPerson(remoteSource))?.balance, 0);
    await sync.pushEvents(vaultId);
  });
  assert.equal(attempts, 2);
  assert.notEqual(storedDeletion(lost.token.deletionEventId).server_acked_at, null);
  assert.deepEqual(await deletion.read(lost.token), { status: "final" });

  const eventuallyPulled = await create(remoteSource, "debt", 0.38, "accepted before a permission change");
  ack();
  const ambiguous = await ops.deleteEntryWithUndo(eventuallyPulled);
  assert.ok(ambiguous.ok);
  const admitted = toLedger(storedDeletion(ambiguous.token.deletionEventId));
  phone.server = () => undefined;
  await advance(ambiguous.undoUntil, async () => {
    await assert.rejects(sync.pushEvents(vaultId), /Network request failed/);
    phone.server = (_method, url) => url === "/v1/sync/push" ? {
      accepted: [], duplicates: [], vault_server_seq_high: 0,
      rejected: [{ event_id: admitted.event_id, reason: "insufficient_role" }],
    } : undefined;
    await assert.rejects(sync.pushEvents(vaultId), /insufficient_role/);
  });
  assert.equal((await db.getPerson(remoteSource))?.balance, 0.38);
  assert.deepEqual(await deletion.read(ambiguous.token), { status: "refused", reason: "role" });
  await ingest.ingestPulledEvents([admitted], Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.equal((await db.getPerson(remoteSource))?.balance, 0);
  assert.deepEqual(await deletion.read(ambiguous.token), { status: "final" });

  const lens = lib("cash-book-store") as typeof import("../cash-book-store");
  const moneyBook = lib("transaction-store") as typeof import("../transaction-store");
  const cashAmount = (id: string) => async () => (await lens.readCashBook(session, vaultId, "USD", "2026-12-20"))
    .rows.find((row) => row.source === "transaction" && row.id === id)?.amount;
  const income = await moneyBook.writeTransaction(session, vaultId, {
    kind: "income", amount_minor: 453, currency: "USD", date: "2026-12-20", category: "Income", note: "Cash",
    payment_method: "cash",
  });
  assert.equal(await cashAmount(income)(), 453n);
  const deleteDraft = await deletion.begin({ kind: "transaction", id: income });
  assert.ok(deleteDraft.ok);
  assert.equal(await cashAmount(income)(), undefined);
  assert.equal(await moneyBook.nextTransaction(session, vaultId), null);
  assert.ok((await deletion.undo(deleteDraft.token)).ok);
  assert.equal(await cashAmount(income)(), 453n);
  const saveIncome = await moneyBook.nextTransaction(session, vaultId);
  assert.ok(saveIncome && saveIncome !== "blocked");
  await moneyBook.receiveTransactions(session, vaultId, [{ ...saveIncome, revision: 1 }], null);
  const deleteSaved = await deletion.begin({ kind: "transaction", id: income });
  assert.ok(deleteSaved.ok);
  assert.equal(await cashAmount(income)(), undefined);
  await advance(deleteSaved.undoUntil, async () => {
    const draft = await moneyBook.nextTransaction(session, vaultId);
    assert.ok(draft && draft !== "blocked" && draft.deleted);
    await moneyBook.rejectTransaction(session, vaultId, draft, false, "insufficient_role");
  });
  assert.equal(await cashAmount(income)(), 453n);
  assert.deepEqual(await deletion.read(deleteSaved.token), { status: "refused", reason: "role" });

  const expense = await moneyBook.writeTransaction(session, vaultId, {
    kind: "expense", amount_minor: 201, currency: "USD", date: "2026-12-20", category: "Expense", note: "Cash",
    payment_method: "cash",
  });
  const expireDraft = await deletion.begin({ kind: "transaction", id: expense });
  assert.ok(expireDraft.ok);
  await advance(expireDraft.undoUntil, async () => {
    assert.equal(await moneyBook.nextTransaction(session, vaultId), null);
    assert.deepEqual(await deletion.read(expireDraft.token), { status: "final" });
  });
  assert.equal(await cashAmount(expense)(), undefined);

  const switchAway = await deletion.begin({ kind: "transaction", id: income });
  assert.ok(switchAway.ok);
  await tx.setActiveVaultId(randomUUID());
  assert.deepEqual(await deletion.undo(switchAway.token), { ok: false, reason: "changed" });
  await tx.setActiveVaultId(vaultId);
  assert.deepEqual(await deletion.undo(switchAway.token), { ok: false, reason: "too_late" });
  const finalDelete = await moneyBook.nextTransaction(session, vaultId);
  assert.ok(finalDelete && finalDelete !== "blocked" && finalDelete.deleted);
  await moneyBook.receiveTransactions(session, vaultId, [{ ...finalDelete, revision: 2 }], null);
  assert.equal(await cashAmount(income)(), undefined);

  const moving = await create(karim, "debt", 1.41, "wrong customer");
  ack();
  const oldFile = path.join(folder, "old-phone.db");
  await database.backup(oldFile);
  const replicaFolder = path.join(folder, "move-replica");
  fs.mkdirSync(replicaFolder, { recursive: true });
  const replicaDatabase = path.join(replicaFolder, "kaata.db");
  await database.backup(replicaDatabase);
  const replica = new Database(replicaDatabase);
  replica.prepare("UPDATE app_meta SET value=? WHERE key='install_id'").run(randomUUID());
  replica.close();
  phone.server = () => undefined;
  const moved = await ops.moveEntryToPerson(moving, nadia, {
    type: "payment", amountAfn: 2.14, currency: "USD", note: "corrected customer",
    occurredAtMs: date, receiptMethod: "bank",
  });
  assert.ok(moved.ok && moved.pending);
  assert.deepEqual(await balance(), [1.03, 1.23, -1.34, -2.14]);
  assert.deepEqual(await ops.readEntryMoveStatus(moved.moveId), { ok: true, status: "pending", pending: true, credit_pending: false });
  assert.deepEqual(await ops.moveEntryToPerson(moved.entryId, karim), { ok: false, reason: "pending" });
  const moveEvents = (moveId: string) => database.prepare(
    "SELECT * FROM event_log WHERE json_extract(payload_json,'$.entry_move_id')=? ORDER BY event_type DESC",
  ).all(moveId) as Record<string, any>[];
  const pairRows = moveEvents(moved.moveId);
  assert.equal(pairRows.length, 2);
  assert.deepEqual(pairRows.map((row) => row.author_seq), [null, null]);
  let routeObserved = false;
  phone.server = (_method, url) => {
    if (url !== "/v1/sync/entry-move") return;
    routeObserved = true;
    return { accepted: pairRows.map((row, i) => ({ event_id: row.event_id, server_seq: i + 1 })),
      duplicates: [], rejected: [], vault_server_seq_high: 2 };
  };
  await sync.pushEvents(vaultId);
  assert.ok(routeObserved);
  assert.deepEqual(await ops.readEntryMoveStatus(moved.moveId), { ok: true, status: "recorded", pending: false, credit_pending: false });
  assert.deepEqual(await balance(), [1.03, 1.23, -1.34, -2.14]);
  fs.writeFileSync(path.join(replicaFolder, "move.json"), JSON.stringify({ vaultId, events: pairRows.map(toLedger) }));
  execFileSync(process.execPath, [...process.execArgv, __filename, "--move-replica", replicaFolder], { stdio: "inherit" });

  const oldSourceFile = path.resolve(__dirname, "../projection/entries.ts");
  const oldProjectionPath = "apps/mobile/lib/projection/entries.ts";
  const oldConnection: import("../db-tx").SQLiteTx = await require("expo-sqlite").openDatabaseAsync("old-phone.db");
  try {
    for (const release of ["08fd8f44", "bd641457"]) {
      const source = execFileSync("git", ["show", `${release}:${oldProjectionPath}`], { encoding: "utf8" });
      const { code } = transformSync(source, { loader: "ts", format: "cjs", target: "node22" });
      const oldModule = { exports: {} as typeof import("../projection/entries") };
      new Function("require", "exports", "module", code)(createRequire(oldSourceFile), oldModule.exports, oldModule);
      await oldConnection.execAsync("BEGIN");
      try {
        await oldModule.exports.applyEntryDeleted(oldConnection, toLedger(pairRows[0]) as import("../events").EntryDeletedEvent);
        await oldModule.exports.applyEntryCreated(oldConnection, toLedger(pairRows[1]) as import("../events").EntryCreatedEvent);
        const result: { removed: number; received: number } | null = await oldConnection.getFirstAsync(
          "SELECT (SELECT is_deleted FROM entries WHERE id=?) AS removed,(SELECT amount_afn FROM entries WHERE id=? AND type='payment' AND currency='USD') AS received",
          moving, moved.entryId,
        );
        assert.deepEqual(result, { removed: 1, received: 2.14 });
      } finally {
        await oldConnection.execAsync("ROLLBACK");
      }
    }
  } finally {
    await oldConnection.closeAsync();
  }

  for (const reason of ["credit_limit_exceeded", "insufficient_role", "old_server"]) {
    const tally = await create(karim, "debt", 0.07, reason);
    ack();
    const beforeMove = await balance();
    const attempt = await ops.moveEntryToPerson(tally, nadia);
    assert.ok(attempt.ok);
    assert.deepEqual(await balance(), [lib("money").addAmounts(beforeMove[0], -0.07), 1.23, -1.27, -2.14]);
    phone.server = (_method, url) => {
      if (url !== "/v1/sync/entry-move") return;
      if (reason === "old_server") return new Response(null, { status: 404 });
      return { accepted: [], duplicates: [], vault_server_seq_high: 0,
        rejected: moveEvents(attempt.moveId).map(({ event_id }) => ({ event_id, reason })) };
    };
    await sync.pushEvents(vaultId);
    assert.deepEqual(await ops.readEntryMoveStatus(attempt.moveId), {
      ok: false, reason: reason === "old_server" ? "atomic_move_unavailable" : reason === "insufficient_role" ? "role" : "credit_limit",
    });
    assert.deepEqual(await balance(), beforeMove);
    const refusedMove = moveEvents(attempt.moveId);
    assert.equal(refusedMove.length, 2);
    assert.ok(refusedMove.every((event) => event.rejected_at && event.event_sig_b64));
    assert.ok(!(await audit()).some(({ id }) => refusedMove.some((event) => event.event_id === id)));
    if (reason === "old_server") {
      // An earlier request may have committed before a deployment change.
      // Exact signatures pulled from HTTPS take precedence over local refusal.
      const confirmed = moveEvents(attempt.moveId).map(toLedger);
      await ingest.ingestPulledEvents([confirmed[0]], Date.now());
      await sweep.sweepVaultNow(vaultId);
      assert.deepEqual(await balance(), beforeMove);
      await ingest.ingestPulledEvents([confirmed[1]], Date.now());
      await sweep.sweepVaultNow(vaultId);
      assert.deepEqual(await balance(), [lib("money").addAmounts(beforeMove[0], -0.07), 1.23, -1.27, -2.14]);
      assert.deepEqual(await ops.readEntryMoveStatus(attempt.moveId), { ok: true, status: "recorded", pending: false, credit_pending: false });
    }
  }

  // Rebuild the fixture entries from the applied, lawful journal. The live
  // projection and a replay must agree on each customer and denomination.
  const current = await balance();
  const journal = database.prepare(`SELECT * FROM event_log WHERE applied_at IS NOT NULL AND rejected_at IS NULL
    AND event_type IN ('entry_created','entry_amended','entry_deleted')
    ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id`).all() as Record<string, any>[];
  const { applyEventMutex } = lib("projection") as typeof import("../projection");
  await applyEventMutex.runExclusive(async () => {
    const connection = await tx.getDb();
    const appliers = lib("projection/entries") as typeof import("../projection/entries");
    await connection.withTransactionAsync(async () => {
      await connection.runAsync("DELETE FROM entries WHERE vault_id=?", vaultId);
      for (const stored of journal) {
        const event = toLedger(stored);
        if (event.event_type === "entry_created") await appliers.applyEntryCreated(connection, event);
        else if (event.event_type === "entry_amended") await appliers.applyEntryAmended(connection, event);
        else if (event.event_type === "entry_deleted") await appliers.applyEntryDeleted(connection, event);
      }
    });
  });
  assert.deepEqual(await balance(), current);

  const repeatPerson = await person("Record again");
  const repeatId = await create(repeatPerson, "debt", 12.89, "repeat this");
  const queuedMedia = randomUUID();
  database.prepare(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
    VALUES(?,?,?,?,?,'private','image','image/jpeg',?)`).run(queuedMedia, vaultId, account, installId, repeatId, Buffer.from("photo"));
  ack();
  const repeatReplica = path.join(folder, "record-again-replica");
  fs.mkdirSync(repeatReplica);
  const repeatReplicaFile = path.join(repeatReplica, "kaata.db");
  await database.backup(repeatReplicaFile);
  const repeatReplicaDb = new Database(repeatReplicaFile);
  repeatReplicaDb.prepare("UPDATE app_meta SET value=? WHERE key='install_id'").run(randomUUID());
  repeatReplicaDb.close();
  const replacement = await ops.recordEntryAgain(repeatId, { type: "payment", amountAfn: 6.51 }, (await db.getEntry(repeatId))!);
  assert.ok(replacement.ok && replacement.pending);
  assert.equal((await db.getPerson(repeatPerson))?.balance, -6.51);
  assert.equal(database.prepare("SELECT entry_id FROM tally_media_outbox WHERE id=?").pluck().get(queuedMedia), repeatId);
  const phases = await ops.readCustomerEntryMoves(repeatPerson);
  assert.ok(phases.ok);
  assert.deepEqual(phases.moves.map(({ status, entryId }) => [status, entryId]), [["pending", replacement.entryId]]);
  let recordedReplacement = false;
  phone.server = (_method, url, request) => {
    if (url !== "/v1/sync/entry-move") return;
    const [tombstone, creation] = JSON.parse(String(request.body)).events;
    assert.equal(tombstone.payload.record_again, true);
    assert.equal(creation.target_id, replacement.entryId);
    assert.ok(tombstone.hlc.physical_ms > creation.hlc.physical_ms || tombstone.hlc.logical > creation.hlc.logical);
    recordedReplacement = true;
    return { accepted: [creation, tombstone].map((event, index) => ({ event_id: event.event_id, server_seq: index + 1 })),
      duplicates: [], rejected: [], vault_server_seq_high: 2 };
  };
  await sync.pushEvents(vaultId);
  assert.ok(recordedReplacement);
  assert.equal(database.prepare("SELECT entry_id FROM tally_media_outbox WHERE id=?").pluck().get(queuedMedia), replacement.entryId);
  const [repeatDeletion, repeatCreation] = moveEvents(replacement.moveId).map(toLedger);
  fs.writeFileSync(path.join(repeatReplica, "move.json"), JSON.stringify({ vaultId, events: [repeatCreation, repeatDeletion] }));
  execFileSync(process.execPath, [...process.execArgv, __filename, "--move-replica", repeatReplica], { stdio: "inherit" });

  const limitedSource = await person("Source with a hard limit");
  const limitedTarget = await person("Target with a hard limit");
  const limitedEntry = await create(limitedSource, "debt", 9.41, "credit admission");
  const limitedReceipt = await create(limitedSource, "payment", 0.34, "hold deletion");
  const relation = (personId: string) => database.prepare("SELECT id FROM relationships WHERE vault_id=? AND user_b_id=?")
    .pluck().get(vaultId, personId) as string;
  ack();
  const priorRoles = database.prepare("SELECT account_id,role FROM vault_members_mirror WHERE vault_id=?")
    .all(vaultId) as { account_id: string; role: string }[];
  assert.ok(priorRoles.length);
  database.prepare("UPDATE vault_members_mirror SET role='editor' WHERE vault_id=?").run(vaultId);
  for (const personId of [limitedSource, limitedTarget]) {
    database.prepare(`INSERT INTO customer_credit_limits(vault_id,relationship_id,currency,max_collect_minor,mode,restrict_editors,updated_at_ms)
      VALUES(?,?,'AFN',0,'clerk_block',1,?)`).run(vaultId, relation(personId), Date.now());
  }
  const creditDeletion = await ops.deleteEntryWithUndo(limitedReceipt, (await db.getEntry(limitedReceipt))!);
  assert.ok(creditDeletion.ok && creditDeletion.credit_pending);
  assert.equal((await db.getPerson(limitedSource))?.balance, 9.07);
  assert.ok((await deletion.undo(creditDeletion.token)).ok);
  const creditMove = await ops.moveEntryToPerson(limitedEntry, limitedTarget);
  assert.ok(creditMove.ok && creditMove.credit_pending);
  assert.equal((await db.getPerson(limitedSource))?.balance, 9.07);
  assert.equal((await db.getPerson(limitedTarget))?.balance, 0);
  const creditMoves = await ops.readCustomerEntryMoves(limitedSource);
  assert.ok(creditMoves.ok && creditMoves.moves[0].credit_pending);
  phone.server = (_method, url) => url === "/v1/sync/entry-move" ? {
    accepted: [], duplicates: [], vault_server_seq_high: 0,
    rejected: moveEvents(creditMove.moveId).map(({ event_id }) => ({ event_id, reason: "credit_limit_exceeded" })),
  } : undefined;
  await sync.pushEvents(vaultId);
  assert.deepEqual(await ops.readEntryMoveStatus(creditMove.moveId), { ok: false, reason: "credit_limit" });
  assert.equal((await db.getPerson(limitedSource))?.balance, 9.07);
  assert.equal((await db.getPerson(limitedTarget))?.balance, 0);
  phone.server = () => undefined;
  const heldRepeat = await ops.recordEntryAgain(limitedEntry, { amountAfn: 10.41 });
  assert.ok(heldRepeat.ok && heldRepeat.credit_pending);
  const [heldDeletion, heldCreation] = moveEvents(heldRepeat.moveId).map(toLedger);
  assert.equal((await db.getPerson(limitedSource))?.balance, 9.07);
  await ingest.ingestPulledEvents([heldCreation], Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.equal(moveEvents(heldRepeat.moveId).filter((row) => row.server_acked_at != null).length, 1);
  assert.ok(moveEvents(heldRepeat.moveId).every((row) => row.applied_at == null));
  assert.equal((await db.getPerson(limitedSource))?.balance, 9.07);
  await ingest.ingestPulledEvents([heldDeletion], Date.now());
  assert.equal((await sweep.sweepVaultNow(vaultId)).pendingApply, false);
  assert.equal((await db.getPerson(limitedSource))?.balance, 10.07);
  assert.deepEqual(await ops.readEntryMoveStatus(heldRepeat.moveId), {
    ok: true, status: "recorded", pending: false, credit_pending: false,
  });
  for (const old of priorRoles)
    database.prepare("UPDATE vault_members_mirror SET role=? WHERE vault_id=? AND account_id=?").run(old.role, vaultId, old.account_id);

  const source = await person("Refused source"), target = await person("First destination"), last = await person("Second destination");
  ack();
  const setPairAck = database.prepare("UPDATE event_log SET server_acked_at=? WHERE json_extract(payload_json,'$.entry_move_id')=?");
  const sourceEvent = database.prepare("SELECT event_id FROM event_log WHERE target_id=? AND event_type='entry_created'").pluck();
  const affectedBalances = async (currency = "AFN") => Promise.all([source, target, last].map(async (id) => (await db.getPerson(id, currency))?.balance));
  const failures = [
    ["move", "credit_limit_exceeded", "credit_limit"],
    ["chain", "insufficient_role", "role"],
    ["edit", "customer_archived", "archived"],
  ] as const;
  for (const [scenario, wireReason, reason] of failures) {
    phone.server = () => undefined;
    const original = await create(source, "debt", 12.34, scenario);
    const sourceEventId = sourceEvent.get(original) as string;
    const move = await ops.moveEntryToPerson(original, target);
    assert.ok(move.ok && move.pending);
    assert.deepEqual(await affectedBalances(), [0, 12.34, 0]);
    const moveIds = [move.moveId];
    if (scenario !== "move") {
      // Seed an older or recovered journal with further local work. The
      // current save APIs ordinarily prevent editing a pending destination.
      setPairAck.run(Date.now(), move.moveId);
      if (scenario === "chain") {
        const second = await ops.moveEntryToPerson(move.entryId, last);
        assert.ok(second.ok);
        moveIds.push(second.moveId);
        assert.deepEqual(await affectedBalances(), [0, 0, 12.34]);
      } else {
        await update(move.entryId, "payment", 8.43, "USD");
        assert.deepEqual(await affectedBalances("USD"), [0, -8.43, 0]);
        await db.softDeleteEntry(move.entryId);
      }
      setPairAck.run(null, move.moveId);
    } else {
      const crashFolder = path.join(folder, "refusal-restart");
      fs.mkdirSync(crashFolder);
      await database.backup(path.join(crashFolder, "kaata.db"));
      fs.writeFileSync(path.join(crashFolder, "refusal.json"), JSON.stringify({ vaultId, sourceEventId, source, target }));
      assert.throws(() => execFileSync(process.execPath, [...process.execArgv, __filename, "--refusal-crash", crashFolder],
        { stdio: "inherit" }), { status: 37 });
      execFileSync(process.execPath, [...process.execArgv, __filename, "--refusal-reopen", crashFolder], { stdio: "inherit" });
    }
    let sends = 0;
    phone.server = (_method, url, request) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url !== "/v1/sync/push") return;
      sends++;
      const { events } = JSON.parse(String(request.body));
      assert.ok(events.some((event: LedgerEvent) => event.event_id === sourceEventId));
      return { accepted: [], duplicates: [], vault_server_seq_high: 0,
        rejected: events.map((event: LedgerEvent) => ({ event_id: event.event_id, reason: wireReason })) };
    };
    if (reason === "role") await assert.rejects(sync.pushEvents(vaultId), /insufficient_role/);
    else await sync.pushEvents(vaultId);
    assert.deepEqual(await affectedBalances(), [0, 0, 0]);
    assert.deepEqual(await affectedBalances("USD"), [0, 0, 0]);
    for (const id of moveIds) {
      assert.deepEqual(await ops.readEntryMoveStatus(id), { ok: false, reason });
      assert.ok(moveEvents(id).every((row) => row.rejected_at != null && row.applied_at == null));
    }
    const refused = await ops.readCustomerEntryMoves(target);
    assert.ok(refused.ok);
    const draft = refused.moves.find(({ moveId }) => moveId === move.moveId)?.refusedDraft;
    assert.deepEqual([draft?.personId, draft?.amountAfn, draft?.note, draft?.receiptMethod], scenario === "edit"
      ? [target, 8.43, "corrected", "bank"] : [target, 12.34, scenario, null]);
    await sync.pushEvents(vaultId);
    assert.equal(sends, 1);
  }

  const inventory = lib("inventory-store") as typeof import("../inventory-store");
  const pro = lib("pro") as typeof import("../pro");
  const membership = { checkout_ready: false, checkout_hosts: [], pending_order_id: null, plans: [] };
  phone.server = (_method, url) => url === "/v1/web-pro" ? { ...membership, status: "active",
    subscription_expires_at: new Date(Date.now() + 60_000).toISOString() } : undefined;
  await pro.refreshPro(session);
  const product = await inventory.saveInventory(session, vaultId, {
    kind: "product", name: "Test rice", sku: "", unit: "bag", category: "", currency: "AFN",
    price_minor: 375, cost_minor: 250, opening_milli: 10000, low_milli: 0, archived: false,
  });
  const originalWithStock = await create(source, "debt", 12.34, "Refused with stock");
  const originalEvent = sourceEvent.get(originalWithStock) as string;
  const stock = [{ product_id: product, qty_milli: 1500, unit_minor: 375 }];
  const sample = (await db.getEntry(originalWithStock))!;
  const connection = await tx.getDb();
  await applyEventMutex.runExclusive(() => connection.withTransactionAsync(async () => {
    const day = lib("transaction-view").transactionDay(sample.created_at);
    await inventory.saveTallyInventory(connection, vaultId, session, originalWithStock, "private", "debt", day, { stock }, false, originalEvent);
    await lens.saveOutgoingCash(connection, vaultId, session, "private", originalWithStock, sample.created_at, "AFN", 12.34, true);
  }));
  const photoId = randomUUID();
  database.prepare(`INSERT INTO tally_media_outbox(id,vault_id,account_id,install_id,entry_id,scope,kind,content_type,data)
    VALUES(?,?,?,?,?,'private','image','image/jpeg',?)`).run(photoId, vaultId, account, installId, originalWithStock, Buffer.from("receipt"));
  const stockRetry = await ops.recordEntryAgain(originalWithStock, { amountAfn: 15.19 });
  assert.ok(stockRetry.ok);
  assert.deepEqual(await affectedBalances(), [15.19, 0, 0]);
  const countStock = async (id: string) => (await inventory.readTallyStock(vaultId, "private", id)).length;
  assert.equal(await countStock(stockRetry.entryId), 1);
  phone.server = (_method, url) => url === "/v1/sync/capabilities" ? { multi_currency: true }
    : url === "/v1/sync/push" ? { accepted: [], duplicates: [], vault_server_seq_high: 0,
      rejected: [{ event_id: originalEvent, reason: "credit_limit_exceeded" }] } : undefined;
  await sync.pushEvents(vaultId);
  assert.deepEqual(await affectedBalances(), [0, 0, 0]);
  assert.equal(await countStock(originalWithStock), 0);
  assert.equal(await countStock(stockRetry.entryId), 0);
  const day = lib("transaction-view").transactionDay(sample.created_at);
  assert.ok(!(await lens.readCashBook(session, vaultId, "AFN", day)).rows.some((row) => row.id === originalWithStock || row.id === stockRetry.entryId));
  await lib("tally-media").flushTallyMedia();
  assert.equal(database.prepare("SELECT entry_id FROM tally_media_outbox WHERE id=?").pluck().get(photoId), originalWithStock);
  const stockDraft = await ops.readCustomerEntryMoves(source);
  assert.ok(stockDraft.ok);
  const refusedStock = stockDraft.moves.find(({ moveId }) => moveId === stockRetry.moveId);
  assert.deepEqual([refusedStock?.refusedDraft?.inventory?.stock, refusedStock?.queuedMediaEntryId], [stock, originalWithStock]);
  phone.server = (_method, url) => url === "/v1/web-pro"
    ? { ...membership, status: "trial", subscription_expires_at: null } : undefined;
  await pro.refreshPro(session);

  const retryId = await transfer({ fromAmount: 0.38, toAmount: 0.38 });
  ack();
  phone.server = () => undefined;
  assert.ok((await ops.undoTransfer(retryId)).ok);
  const retryRows = () => rowsFor(undoId(retryId));
  const refuseRetry = serverVerdict(undoId(retryId), "transfer", "insufficient_role");
  await sync.pushEvents(vaultId);
  refuseRetry();
  assert.ok(retryRows().every((row) => row.rejected_at != null));
  phone.server = () => undefined;
  assert.ok((await ops.undoTransfer(retryId)).ok);
  const activeRetry = retryRows().filter((row) => row.rejected_at == null);
  assert.equal(activeRetry.length, 2);
  assert.equal(new Set(retryRows().map((row) => row.event_id)).size, 4);
  phone.server = (_method, url) => url === "/v1/sync/transfer" ? {
    accepted: activeRetry.map(({ event_id }, index) => ({ event_id, server_seq: index + 1 })),
    duplicates: [], rejected: [], vault_server_seq_high: 2,
  } : undefined;
  await sync.pushEvents(vaultId);
  await sweep.sweepVaultNow(vaultId);
  assert.equal((await ops.readTransferUndo(rowEntry(retryId))).status, "already_undone");

  const settledOriginal = await transfer({ fromAmount: 0.61, toAmount: 0.61 });
  ack();
  const beforeSettledUndo = await balance();
  const settledRefusal = serverVerdict(undoId(settledOriginal), "transfer", "transfer_original_settled");
  assert.deepEqual(await ops.undoTransfer(settledOriginal), { ok: false, reason: "settled" });
  settledRefusal();
  assert.deepEqual(await balance(), beforeSettledUndo);
  assert.deepEqual(await ops.readTransferUndo(rowEntry(settledOriginal)), { status: "unavailable", reason: "settled" });

  const historyPerson = await person("Deleted history");
  phone.server = () => undefined;
  const historyEntry = await create(historyPerson, "debt", 10, "before");
  await update(historyEntry, "debt", 100, "AFN");
  await db.softDeleteEntry(historyEntry);
  const history = database.prepare("SELECT * FROM event_log WHERE target_id=? ORDER BY hlc_physical_ms,hlc_logical")
    .all(historyEntry) as Record<string, any>[];
  const [historyCreate, historyEdit, historyDelete] = history.map(toLedger);
  const inOrder = await ops.readDeletedTally(historyEntry);
  assert.ok(inOrder.ok && inOrder.tally.amountAfn === 100);
  assert.equal(inOrder.tally.editedByAccountId, account);
  assert.equal(inOrder.tally.deletedByAccountId, account);
  const appliers = lib("projection/entries") as typeof import("../projection/entries");
  await applyEventMutex.runExclusive(() => connection.withTransactionAsync(async () => {
    await connection.runAsync("DELETE FROM event_log WHERE event_id=?", historyEdit.event_id);
    await appliers.applyEntryCreated(connection, historyCreate as import("../events").EntryCreatedEvent);
    await appliers.applyEntryDeleted(connection, historyDelete as import("../events").EntryDeletedEvent);
  }));
  assert.equal(database.prepare("SELECT amount_afn FROM entries WHERE id=?").pluck().get(historyEntry), 10);
  await ingest.ingestPulledEvents([historyEdit], Date.now());
  await sweep.sweepVaultNow(vaultId);
  assert.deepEqual(await ops.readDeletedTally(historyEntry), inOrder);
  assert.equal(database.prepare("SELECT amount_afn FROM entries WHERE id=?").pluck().get(historyEntry), 100);
  assert.equal((await db.getPerson(historyPerson))?.balance, 0);

  const backupPerson = await person("Backup boundary");
  const backupEntry = await create(backupPerson, "debt", 1.06, "backup");
  const beforeBackup = await ops.deleteEntryWithUndo(backupEntry);
  assert.ok(beforeBackup.ok);
  const backupPath = path.join(folder, "undo-backup.db");
  await deletion.withFinalizedDeletions(() => database.backup(backupPath));
  const copied = new Database(backupPath, { readonly: true });
  try {
    assert.deepEqual(copied.prepare(`SELECT e.is_deleted,ev.next_push_at FROM entries e
      JOIN event_log ev ON ev.event_id=e.current_event_id WHERE e.id=?`).get(backupEntry),
      { is_deleted: 1, next_push_at: null });
  } finally {
    copied.close();
  }
  assert.deepEqual(await deletion.read(beforeBackup.token), { status: "final" });

  const signedOutTally = await create(backupPerson, "payment", 0.11, "sign-out");
  const beforeSignOut = await ops.deleteEntryWithUndo(signedOutTally);
  assert.ok(beforeSignOut.ok);
  phone.server = () => undefined;
  await lib("auth").signOut();
  assert.deepEqual(await deletion.undo(beforeSignOut.token), { ok: false, reason: "changed" });
  assert.equal(storedDeletion(beforeSignOut.token.deletionEventId).next_push_at, null);
  const anotherTally = await db.createEntry(backupPerson, "payment", 0.12, "signed out");
  const signedOut = await ops.deleteEntryWithUndo(anotherTally);
  assert.ok(signedOut.ok && signedOut.token.accountId == null);
  assert.equal((await db.getPerson(backupPerson))?.balance, 0);
  assert.ok((await deletion.undo(signedOut.token)).ok);
  assert.equal((await db.getPerson(backupPerson))?.balance, -0.12);
  assert.deepEqual(databaseErrors, []);
  const offline = path.join(folder, "signed-out-move");
  for (const step of ["--offline-move", "--offline-move-reopen"])
    execFileSync(process.execPath, [...process.execArgv, __filename, step, offline], { stdio: "inherit" });
}

if (require.main === module && ["--move-replica", "--offline-move", "--offline-move-reopen", "--refusal-crash", "--refusal-reopen", "--undo-race-queue", "--undo-race-first", "--undo-race-finish"].includes(process.argv[2])) {
  const [, , step, folder] = process.argv;
  const test = step === "--move-replica" ? checkMoveReplica(folder)
    : step.startsWith("--undo-race-") ? checkTransferUndoRace(folder, step)
    : step.startsWith("--refusal-") ? checkRefusalRestart(folder, step === "--refusal-crash")
    : checkOfflineMove(folder, step === "--offline-move-reopen");
  test
    .then(() => process.exit(0))
    .catch((error) => { console.error(error, databaseErrors); process.exit(1); });
} else if (require.main === module) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-corrections-"));
  let finished = false;
  exerciseEntryCorrections(folder)
    .then(() => { finished = true; })
    .catch((error) => { console.error(error, databaseErrors); process.exitCode = 1; });
  // Leave the fixture open until the app's debounced sweeps have drained.
  process.once("beforeExit", () => {
    if (database?.open) database.close();
    fs.rmSync(folder, { recursive: true, force: true });
    if (finished && !databaseErrors.length) console.log("Entry corrections selftest passed");
    else process.exitCode = 1;
  });
}
