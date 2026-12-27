// Real push worker + SQLite, synthetic records only. No phone/production data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { pushFailureMessage } from "../sync/push-error";
import { Mutex } from "../util/mutex";
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

const fixture = new Database(":memory:");
fixture.exec(`
  CREATE TABLE vaults(id TEXT PRIMARY KEY, legacy_currency TEXT);
  CREATE TABLE event_log (
    event_id TEXT PRIMARY KEY, event_type TEXT, vault_id TEXT, target_id TEXT,
    relationship_id TEXT, hlc_physical_ms INTEGER, hlc_logical INTEGER,
    hlc_device_id TEXT, device_id TEXT, author_user_id_local_only TEXT,
    actor_account_id TEXT, payload_json TEXT, payload_schema INTEGER,
    appended_at INTEGER, author_seq INTEGER, event_sig_b64 TEXT,
    signer_device_pubkey TEXT, push_attempts INTEGER DEFAULT 0,
    server_acked_at INTEGER, rejected_at INTEGER, tombstone_reason TEXT,
    next_push_at INTEGER, last_reject_reason TEXT, applied_at INTEGER, origin TEXT DEFAULT 'local'
  );
  CREATE TABLE credit_admission_intents(event_id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,status TEXT,reason TEXT);
  CREATE TABLE credit_mutation_baselines(event_id TEXT PRIMARY KEY,vault_id TEXT,entry_id TEXT,row_json TEXT);
  CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,accepted_at INTEGER,disputed_at INTEGER,
    disputed_reason TEXT,settled_at INTEGER,is_settled INTEGER);
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE projection_conflicts(id INTEGER PRIMARY KEY,kind TEXT,detail_json TEXT,vault_id TEXT,created_at INTEGER);
`);
const sqlite = {
  getAllAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).all(...args),
  getFirstAsync: async (sql: string, ...args: unknown[]) =>
    fixture.prepare(sql).get(...args) ?? null,
  runAsync: async (sql: string, ...args: unknown[]) => fixture.prepare(sql).run(...args),
  withTransactionAsync: async (callback: () => Promise<void>) => {
    fixture.exec("BEGIN");
    try {
      await callback();
      fixture.exec("COMMIT");
    } catch (error) {
      fixture.exec("ROLLBACK");
      throw error;
    }
  },
};
const installId = randomUUID();
const vaultId = randomUUID();
const accountId = randomUUID();
let markedBackedUp = 0;
function stub(name: string, exports: object) {
  const filename = require.resolve(name);
  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports: { __esModule: true, ...exports },
  } as NodeJS.Module;
}
stub("../api", { getBackendUrl: async () => "https://synthetic.invalid" });
let jwt = "synthetic-session";
stub("../auth", { getSessionJWT: async () => jwt });
stub("../db", {
  getAppMeta: async (key: string) =>
    (
      fixture.prepare("SELECT value FROM app_meta WHERE key=?").get(key) as
        | { value: string }
        | undefined
    )?.value ?? null,
  setAppMeta: async (key: string, value: string) =>
    fixture.prepare("INSERT OR REPLACE INTO app_meta VALUES (?,?)").run(key, value),
});
stub("../db-tx", {
  isLimitedVault: () => false,
  getDb: async () => sqlite,
  getInstallIdSync: () => installId,
  getSessionAccountIdSync: () => accountId,
});
const applyEventMutex = new Mutex();
stub("../projection", { applyEventMutex });
stub("../projection-conflicts", { notifyProjectionConflictsChanged: () => {} });
let creditRepaints = 0,
  sweeps = 0;
stub("../ledger-events", {
  emitLedgerApplied: () => {
    creditRepaints++;
  },
});
stub("../projection/sweep", {
  scheduleSweep: () => {
    sweeps++;
  },
});
stub("../sync/cursor", {
  markPushDone: async () => {
    markedBackedUp++;
  },
});
stub("../sync/pull", {
  markSelfMembershipRevoked: async () => {},
  markVaultArchivedFromServer: async () => {},
});
const { pushEvents } = require("../sync/push") as typeof import("../sync/push");

async function run() {
  const localID = "local:AbCdEfGhIjKlMnOp";
  const genesisID = randomUUID();
  const insert = fixture.prepare(`INSERT INTO event_log
    (event_id,event_type,vault_id,target_id,hlc_physical_ms,hlc_logical,hlc_device_id,
     device_id,author_user_id_local_only,actor_account_id,payload_json,payload_schema,
     appended_at,author_seq,event_sig_b64,signer_device_pubkey)
    VALUES (?,?,?,?,?,0,?,?,?,NULL,?,1,?, ?,?,?)`);
  const payload = JSON.stringify({ account_id: localID, role: "owner" });
  // Opaque proof bytes must pass through; cryptographic verification is pinned
  // by the real Go HTTP/Ed25519/restore test, not this network stub.
  insert.run(
    genesisID,
    "vault_member_added",
    vaultId,
    localID,
    100,
    installId,
    installId,
    "self",
    payload,
    100,
    1,
    "signature",
    "public-key",
  );
  for (let i = 0; i < 103; i++) {
    insert.run(
      randomUUID(),
      "entry_created",
      vaultId,
      randomUUID(),
      101 + i,
      installId,
      installId,
      "self",
      JSON.stringify({ amount_afn: 12.34 }),
      101 + i,
      2 + i,
      "signature",
      "public-key",
    );
  }
  const before = fixture.prepare("SELECT * FROM event_log ORDER BY event_id").all();
  const realFetch = globalThis.fetch;
  let failure = true;
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.events.length, 104);
    const genesis = request.events[0];
    assert.equal(genesis.target_id, localID);
    assert.equal(genesis.actor_account_id, null);
    assert.equal(genesis.event_sig_b64, "signature");
    assert.equal(genesis.signer_device_pubkey, "public-key");
    assert.deepEqual(genesis.payload, JSON.parse(payload));
    if (failure)
      return new Response(JSON.stringify({ error: "events[0].target_id must be a uuid" }), {
        status: 400,
      });
    return new Response(
      JSON.stringify({
        accepted: request.events.map((e: { event_id: string }, i: number) => ({
          event_id: e.event_id,
          server_seq: i + 1,
        })),
        duplicates: [],
        rejected: [],
      }),
    );
  };
  try {
    await assert.rejects(
      pushEvents(vaultId),
      /push failed: 400: events\[0\]\.target_id must be a uuid/,
    );
    assert.deepEqual(
      fixture.prepare("SELECT * FROM event_log ORDER BY event_id").all(),
      before,
      "HTTP failure must neither rewrite nor discard queued history",
    );
    assert.equal(markedBackedUp, 0);
    failure = false;
    assert.deepEqual(await pushEvents(vaultId), { pushed: 104, duplicates: 0, rejected: 0 });
    assert.equal(markedBackedUp, 1);
    const after = fixture.prepare("SELECT * FROM event_log ORDER BY event_id").all() as Array<
      Record<string, unknown>
    >;
    assert.deepEqual(
      after.map((row) => ({ ...row, server_acked_at: null })),
      before,
      "successful retry only acknowledges records; signed contents survive",
    );
    assert.deepEqual(await pushEvents(vaultId), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.equal(sweeps, 1, "HTTPS acknowledgement wakes deferred projection replay");
    assert.equal(creditRepaints, 1, "acknowledgement repaints the separate intent surface");
    const deferred = randomUUID(),
      historical = randomUUID();
    for (const id of [deferred, historical])
      insert.run(
        id,
        "entry_created",
        vaultId,
        randomUUID(),
        200,
        installId,
        installId,
        "self",
        JSON.stringify({ amount_afn: 12.34 }),
        200,
        null,
        "signature",
        "public-key",
      );
    fixture.prepare("UPDATE event_log SET applied_at=1 WHERE event_id=?").run(historical);
    for (const id of [deferred, historical])
      fixture
        .prepare("INSERT INTO credit_admission_intents VALUES(?,?,?,'pending',NULL)")
        .run(id, vaultId, "rel");
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          accepted: [],
          duplicates: [],
          rejected: [deferred, historical].map((event_id) => ({
            event_id,
            reason: "credit_limit_exceeded",
          })),
        }),
      );
    await pushEvents(vaultId);
    const verdict = (id: string) =>
      fixture
        .prepare("SELECT rejected_at,applied_at,last_reject_reason FROM event_log WHERE event_id=?")
        .get(id) as {
        rejected_at: number | null;
        applied_at: number | null;
        last_reject_reason: string | null;
      };
    assert.ok(verdict(deferred).rejected_at, "unapplied clerk attempt is terminally refused");
    assert.equal(
      verdict(historical).rejected_at,
      null,
      "already-visible history never silently disappears",
    );
    assert.equal(verdict(historical).applied_at, 1);
    assert.equal(
      (
        fixture
          .prepare("SELECT status FROM credit_admission_intents WHERE event_id=?")
          .get(deferred) as { status: string }
      ).status,
      "refused",
    );
    assert.equal(creditRepaints, 2, "background refusal immediately repaints intent status");
    const membership = randomUUID();
    insert.run(
      membership,
      "vault_member_role_changed",
      vaultId,
      randomUUID(),
      300,
      installId,
      installId,
      "self",
      JSON.stringify({ account_id: "new-owner", role: "owner" }),
      300,
      null,
      "signature",
      "public-key",
    );
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          accepted: [],
          duplicates: [],
          rejected: [{ event_id: membership, reason: "membership_unverified" }],
        }),
      );
    await pushEvents(vaultId);
    const conflict = fixture.prepare("SELECT detail_json FROM projection_conflicts").get() as {
      detail_json: string;
    };
    assert.deepEqual(
      JSON.parse(conflict.detail_json),
      {
        event_id: membership,
        event_type: "vault_member_role_changed",
        reason: "membership_unverified",
        current_role: null,
        required_role: null,
      },
      "server rejections retain their actual event type for the notification surface",
    );

    // A scheduler push can already be running when a transfer starts. This
    // shared SQLite connection permits reads during a transaction, so the
    // outbox snapshot itself must wait for the writer's mutex, even when no
    // transfer notification has fired yet.
    const transferVault = randomUUID();
    let firstWritten!: () => void, finishTransfer!: () => void;
    const promotionWritten = new Promise<void>((resolve) => {
      firstWritten = resolve;
    });
    const mayFinish = new Promise<void>((resolve) => {
      finishTransfer = resolve;
    });
    const writeRole = (role: string, seq: number) =>
      insert.run(
        randomUUID(),
        "vault_member_role_changed",
        transferVault,
        randomUUID(),
        400 + seq,
        installId,
        installId,
        "self",
        JSON.stringify({ account_id: role === "owner" ? "successor" : "former-owner", role }),
        400 + seq,
        seq,
        "signature",
        "public-key",
      );
    const transfer = applyEventMutex.runExclusive(() =>
      sqlite.withTransactionAsync(async () => {
        writeRole("owner", 1);
        firstWritten();
        await mayFinish;
        writeRole("editor", 2);
      }),
    );
    await promotionWritten;
    const transferRequests: any[] = [];
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      transferRequests.push(request);
      return Response.json({
        accepted: request.events.map((e: any, index: number) => ({
          event_id: e.event_id,
          server_seq: index + 1,
        })),
        duplicates: [],
        rejected: [],
      });
    };
    const concurrentPush = pushEvents(transferVault);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const requestsBeforeCommit = transferRequests.length;
    finishTransfer();
    await transfer;
    assert.deepEqual(await concurrentPush, { pushed: 2, duplicates: 0, rejected: 0 });
    assert.equal(
      requestsBeforeCommit,
      0,
      "background sync cannot publish an uncommitted promotion",
    );
    assert.equal(transferRequests.length, 1);
    assert.deepEqual(
      transferRequests[0].events.map((e: any) => e.payload.role),
      ["owner", "editor"],
    );
    const enabledVault = randomUUID();
    const enabledEvent = randomUUID();
    insert.run(
      enabledEvent,
      "vault_setting_set",
      enabledVault,
      enabledVault,
      500,
      installId,
      installId,
      "self",
      JSON.stringify({ key: "enabled_currencies", value: '["AFN","USD"]' }),
      500,
      1,
      "signature",
      "public-key",
    );
    let currencySupported = false,
      probes = 0,
      uploads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/capabilities")) {
        probes++;
        return currencySupported
          ? Response.json({ multi_currency: true })
          : new Response(null, { status: 404 });
      }
      uploads++;
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.events[0].payload, {
        key: "enabled_currencies",
        value: '["AFN","USD"]',
      });
      return Response.json({
        accepted: [{ event_id: enabledEvent, server_seq: 1 }],
        duplicates: [],
        rejected: [],
      });
    };
    await assert.rejects(pushEvents(enabledVault), /server needs an update/);
    assert.equal(uploads, 0, "old backend never receives unsupported chooser settings");
    assert.equal(
      (
        fixture
          .prepare("SELECT server_acked_at FROM event_log WHERE event_id=?")
          .get(enabledEvent) as any
      ).server_acked_at,
      null,
    );
    currencySupported = true;
    assert.deepEqual(await pushEvents(enabledVault), { pushed: 1, duplicates: 0, rejected: 0 });
    assert.equal(probes, 2);
    assert.equal(uploads, 1);

    const preferenceVault = randomUUID();
    const preferences: string[] = [];
    for (let i = 0; i < 500; i++) {
      const id = randomUUID();
      preferences.push(id);
      insert.run(
        id,
        "person_default_currency_set",
        preferenceVault,
        "relationship",
        600 + i,
        installId,
        installId,
        "self",
        JSON.stringify({ currency: i % 2 ? null : "USD" }),
        600 + i,
        i + 1,
        "preference-signature",
        "public-key",
      );
    }
    const ordinary = randomUUID();
    insert.run(
      ordinary,
      "person_renamed",
      preferenceVault,
      "person",
      1200,
      installId,
      installId,
      "self",
      JSON.stringify({ name: "Synthetic" }),
      1200,
      501,
      "name-signature",
      "public-key",
    );
    const unchangedPreferences = fixture
      .prepare(
        "SELECT * FROM event_log WHERE vault_id=? AND event_type='person_default_currency_set' ORDER BY event_id",
      )
      .all(preferenceVault);
    let personSupported = false;
    let personPosts = 0;
    let personProbes = 0;
    let rejectPreference = false;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/capabilities")) {
        personProbes++;
        return Response.json({ multi_currency: true, person_default_currency: personSupported });
      }
      personPosts++;
      const body = JSON.parse(String(init?.body));
      if (!personSupported)
        assert.deepEqual(
          body.events.map((e: any) => e.event_id),
          [ordinary],
        );
      return Response.json({
        accepted: rejectPreference
          ? []
          : body.events.map((e: any, i: number) => ({ event_id: e.event_id, server_seq: i + 1 })),
        duplicates: [],
        rejected: rejectPreference
          ? body.events.map((e: any) => ({ event_id: e.event_id, reason: "unhandled" }))
          : [],
      });
    };
    const backedUpBefore = markedBackedUp;
    assert.deepEqual(await pushEvents(preferenceVault), { pushed: 1, duplicates: 0, rejected: 0 });
    assert.equal(
      personPosts,
      1,
      "500 deferred old preferences cannot starve a later ordinary edit",
    );
    assert.equal(
      markedBackedUp,
      backedUpBefore,
      "partial capability support never claims all changes backed up",
    );
    assert.deepEqual(await pushEvents(preferenceVault), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.equal(personPosts, 1, "preference-only outbox sends no unsupported POST");
    assert.equal(markedBackedUp, backedUpBefore);
    assert.deepEqual(
      fixture
        .prepare(
          "SELECT * FROM event_log WHERE vault_id=? AND event_type='person_default_currency_set' ORDER BY event_id",
        )
        .all(preferenceVault),
      unchangedPreferences,
      "capability deferral changes no signature, ack, rejection, or retry metadata",
    );
    personSupported = true;
    assert.deepEqual(await pushEvents(preferenceVault), {
      pushed: 500,
      duplicates: 0,
      rejected: 0,
    });
    assert.equal(personProbes, 3, "the new capability is rechecked after a server upgrade");
    assert.equal(markedBackedUp, backedUpBefore + 1);
    const rolling = randomUUID();
    insert.run(
      rolling,
      "person_default_currency_set",
      preferenceVault,
      "relationship",
      1300,
      installId,
      installId,
      "self",
      JSON.stringify({ currency: null }),
      1300,
      502,
      "reset-signature",
      "public-key",
    );
    rejectPreference = true;
    const conflictsBefore = (
      fixture.prepare("SELECT COUNT(*) AS n FROM projection_conflicts").get() as any
    ).n;
    assert.deepEqual(await pushEvents(preferenceVault), { pushed: 0, duplicates: 0, rejected: 1 });
    const rollingRow = fixture
      .prepare("SELECT * FROM event_log WHERE event_id=?")
      .get(rolling) as any;
    assert.equal(
      rollingRow.rejected_at,
      null,
      "a rolling older server cannot permanently discard the new preference",
    );
    assert.equal(rollingRow.server_acked_at, null);
    assert.equal(rollingRow.event_sig_b64, "reset-signature");
    assert.equal(
      (fixture.prepare("SELECT COUNT(*) AS n FROM projection_conflicts").get() as any).n,
      conflictsBefore,
    );
    console.log(
      "PASS person currency push: unsupported outbox retained, ordinary sync unblocked, upgrade retry and rolling-server rejection safe",
    );
    const noteVault = randomUUID();
    const noteIDs: string[] = [];
    const notePreferenceIDs: string[] = [];
    const insertNoteRow = (type: string, payload: unknown, tick: number, vault = noteVault) => {
      const id = randomUUID();
      insert.run(
        id,
        type,
        vault,
        "relationship",
        tick,
        installId,
        installId,
        "self",
        JSON.stringify(payload),
        tick,
        tick,
        "note-signature",
        "public-key",
      );
      return id;
    };
    for (let i = 0; i < 500; i++)
      noteIDs.push(
        insertNoteRow(
          "person_note_set",
          { note: i % 2 ? null : "Internal delivery instructions" },
          3000 + i,
        ),
      );
    for (let i = 0; i < 500; i++)
      notePreferenceIDs.push(
        insertNoteRow("person_default_currency_set", { currency: "USD" }, 4000 + i),
      );
    const laterTally = insertNoteRow("entry_created", { amount_afn: 42 }, 5000);
    const originalNotes = fixture
      .prepare(
        "SELECT * FROM event_log WHERE vault_id=? AND event_type='person_note_set' ORDER BY event_id",
      )
      .all(noteVault);
    let notesSupported = false;
    let noteCurrencySupported = false;
    let notePosts = 0;
    let rejectNotes = false;
    const noteBackedUpBefore = markedBackedUp;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/capabilities"))
        return Response.json({
          multi_currency: true,
          person_notes: notesSupported,
          person_default_currency: noteCurrencySupported,
        });
      notePosts++;
      const body = JSON.parse(String(init?.body));
      assert.ok(
        body.events.every((event: any) => event.event_type !== "person_note_set" || notesSupported),
      );
      assert.ok(
        body.events.every(
          (event: any) =>
            event.event_type !== "person_default_currency_set" || noteCurrencySupported,
        ),
      );
      if (!notesSupported && !noteCurrencySupported)
        assert.deepEqual(
          body.events.map((event: any) => event.event_id),
          [laterTally],
        );
      return Response.json({
        accepted: rejectNotes
          ? []
          : body.events.map((event: any, i: number) => ({
              event_id: event.event_id,
              server_seq: i + 1,
            })),
        duplicates: [],
        rejected: rejectNotes
          ? body.events.map((event: any) => ({ event_id: event.event_id, reason: "unhandled" }))
          : [],
      });
    };
    assert.deepEqual(await pushEvents(noteVault), { pushed: 1, duplicates: 0, rejected: 0 });
    assert.equal(notePosts, 1, "two full deferred feature batches cannot starve a later tally");
    assert.equal(markedBackedUp, noteBackedUpBefore);
    assert.deepEqual(await pushEvents(noteVault), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.equal(notePosts, 1);
    assert.equal(markedBackedUp, noteBackedUpBefore);
    assert.deepEqual(
      fixture
        .prepare(
          "SELECT * FROM event_log WHERE vault_id=? AND event_type='person_note_set' ORDER BY event_id",
        )
        .all(noteVault),
      originalNotes,
      "deferring notes rewrites no signed bytes, ack, retry or rejection state",
    );
    notesSupported = true;
    assert.deepEqual(await pushEvents(noteVault), { pushed: 500, duplicates: 0, rejected: 0 });
    assert.equal(markedBackedUp, noteBackedUpBefore);
    noteCurrencySupported = true;
    assert.deepEqual(await pushEvents(noteVault), { pushed: 500, duplicates: 0, rejected: 0 });
    assert.equal(markedBackedUp, noteBackedUpBefore + 1);
    const rollingNote = insertNoteRow("person_note_set", { note: null }, 5001);
    rejectNotes = true;
    assert.deepEqual(await pushEvents(noteVault), { pushed: 0, duplicates: 0, rejected: 1 });
    const rollingNoteRow = fixture
      .prepare("SELECT * FROM event_log WHERE event_id=?")
      .get(rollingNote) as any;
    assert.equal(rollingNoteRow.rejected_at, null, "rolling server cannot discard internal notes");
    assert.equal(rollingNoteRow.server_acked_at, null);
    assert.equal(rollingNoteRow.event_sig_b64, "note-signature");
    assert.equal(
      (
        fixture
          .prepare(
            "SELECT COUNT(*) AS n FROM event_log WHERE vault_id=? AND server_acked_at IS NOT NULL",
          )
          .get(noteVault) as { n: number }
      ).n,
      1001,
    );
    console.log(
      "PASS customer note push: independent feature gating, 1000 deferred rows cannot starve money, upgrade drains originals and rolling rejection retains notes",
    );

    const tallyNoteVault = randomUUID();
    const numberedIDs = Array.from({ length: 500 }, (_, index) =>
      insertNoteRow(
        "tally_note_added",
        { note: "Items taken", number: "12.500" },
        index + 1,
        tallyNoteVault,
      ),
    );
    const textOnlyID = insertNoteRow(
      "tally_note_added",
      { note: "Delivery complete" },
      501,
      tallyNoteVault,
    );
    const removalID = insertNoteRow("tally_note_removed", {}, 502, tallyNoteVault);
    const ordinaryTallyID = insertNoteRow("entry_created", { amount_afn: 7 }, 503, tallyNoteVault);
    const numberedRows = () =>
      fixture
        .prepare(
          "SELECT * FROM event_log WHERE vault_id=? AND json_type(payload_json, '$.number')='text' ORDER BY event_id",
        )
        .all(tallyNoteVault);
    const originals = numberedRows();
    let supportsTallyNotes = false;
    let supportsNumbers = false;
    let rollingTallyNote = false;
    let tallyNotePosts = 0;
    const tallyNoteBackupsBefore = markedBackedUp;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/capabilities")) {
        return Response.json({
          tally_notes: supportsTallyNotes,
          ...(supportsNumbers ? { tally_note_numbers: true } : {}),
        });
      }
      tallyNotePosts++;
      const { events } = JSON.parse(String(init?.body));
      if (!supportsTallyNotes) {
        assert.deepEqual(
          events.map((event: any) => event.event_id),
          [ordinaryTallyID],
        );
      } else if (!supportsNumbers) {
        assert.deepEqual(
          events.map((event: any) => event.event_id),
          [textOnlyID, removalID],
        );
      } else if (!rollingTallyNote) {
        assert.deepEqual(
          events.map((event: any) => event.event_id),
          numberedIDs,
        );
        assert.ok(
          events.every(
            (event: any) =>
              event.payload.number === "12.500" && event.event_sig_b64 === "note-signature",
          ),
        );
      }
      return Response.json({
        accepted: rollingTallyNote
          ? []
          : events.map((event: any, index: number) => ({
              event_id: event.event_id,
              server_seq: index + 1,
            })),
        duplicates: [],
        rejected: rollingTallyNote
          ? events.map((event: any) => ({
              event_id: event.event_id,
              reason: "invalid_payload",
            }))
          : [],
      });
    };
    assert.deepEqual(await pushEvents(tallyNoteVault), { pushed: 1, duplicates: 0, rejected: 0 });
    supportsTallyNotes = true;
    assert.deepEqual(await pushEvents(tallyNoteVault), { pushed: 2, duplicates: 0, rejected: 0 });
    assert.deepEqual(await pushEvents(tallyNoteVault), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.equal(tallyNotePosts, 2);
    assert.equal(markedBackedUp, tallyNoteBackupsBefore);
    assert.deepEqual(
      numberedRows(),
      originals,
      "an older server cannot mutate or ack numbered notes",
    );
    supportsNumbers = true;
    assert.deepEqual(await pushEvents(tallyNoteVault), { pushed: 500, duplicates: 0, rejected: 0 });
    assert.equal(markedBackedUp, tallyNoteBackupsBefore + 1);
    const rollingTallyNoteID = insertNoteRow(
      "tally_note_added",
      { note: "Check after rollout", number: "0" },
      504,
      tallyNoteVault,
    );
    rollingTallyNote = true;
    assert.deepEqual(await pushEvents(tallyNoteVault), { pushed: 0, duplicates: 0, rejected: 1 });
    assert.deepEqual(
      fixture
        .prepare("SELECT rejected_at,server_acked_at,event_sig_b64 FROM event_log WHERE event_id=?")
        .get(rollingTallyNoteID),
      { rejected_at: null, server_acked_at: null, event_sig_b64: "note-signature" },
    );
    console.log(
      "PASS tally note push: old servers defer numbers, plain notes and money sync, upgrades send original signed numbers",
    );

    const editVault = randomUUID();
    const editIDs = [randomUUID(), randomUUID(), randomUUID()];
    for (let i = 0; i < editIDs.length; i++) {
      insert.run(
        editIDs[i],
        "entry_amended",
        editVault,
        "same-tally",
        2000 + i,
        installId,
        installId,
        "self",
        JSON.stringify({
          changes: i === 1 ? { amount_afn: 125.5, currency: "USD" } : { note: `note-${i}` },
        }),
        2000 + i,
        i + 1,
        `immutable-signature-${i}`,
        "public-key",
      );
    }
    const queuedEdit = () =>
      fixture
        .prepare(
          "SELECT * FROM event_log WHERE vault_id=? AND server_acked_at IS NULL ORDER BY appended_at",
        )
        .all(editVault);
    const pristine = queuedEdit().slice(1);
    let editSupported = false,
      editUploads = 0,
      editProbes = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/capabilities")) {
        editProbes++;
        return Response.json({ multi_currency: true, entry_currency_edit: editSupported });
      }
      editUploads++;
      assert.equal((init?.headers as Record<string, string>)["X-Kaata-Entry-Currency-Edit"], "1");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(
        body.events.map((event: any) => event.event_id),
        editSupported ? editIDs.slice(1) : editIDs.slice(0, 1),
      );
      return Response.json({
        accepted: body.events.map((event: any, i: number) => ({
          event_id: event.event_id,
          server_seq: i + 1,
        })),
        duplicates: [],
        rejected: [],
      });
    };
    const editsBackedUpBefore = markedBackedUp;
    assert.deepEqual(
      await pushEvents(editVault),
      { pushed: 1, duplicates: 0, rejected: 0 },
      "An older server can accept earlier ordinary edits",
    );
    assert.deepEqual(
      queuedEdit(),
      pristine,
      "Currency edit and every later dependent write retain all signed/retry metadata",
    );
    assert.equal(markedBackedUp, editsBackedUpBefore);
    assert.deepEqual(await pushEvents(editVault), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.deepEqual(queuedEdit(), pristine);
    assert.equal(editUploads, 1, "Never post a partial or unsupported monetary edit");
    editSupported = true;
    assert.deepEqual(await pushEvents(editVault), { pushed: 2, duplicates: 0, rejected: 0 });
    assert.equal(queuedEdit().length, 0);
    assert.equal(markedBackedUp, editsBackedUpBefore + 1);
    assert.equal(
      editProbes,
      3,
      "An upgrade is retried without caching a stale capability response",
    );
    console.log(
      "PASS currency-edit push: older-server deferral, ordered dependency hold, untouched signatures and upgrade retry",
    );
    const sharedVault = randomUUID(),
      sharedIntent = randomUUID();
    insert.run(
      sharedIntent,
      "entry_created",
      sharedVault,
      randomUUID(),
      800,
      installId,
      installId,
      "self",
      JSON.stringify({ amount_afn: 8, currency: "AFN" }),
      800,
      1,
      "original-signature",
      "original-public-key",
    );
    fixture.prepare("UPDATE event_log SET applied_at=1 WHERE event_id=?").run(sharedIntent);
    const proof = () =>
      fixture
        .prepare(
          "SELECT payload_json,event_sig_b64,signer_device_pubkey,author_seq,applied_at FROM event_log WHERE event_id=?",
        )
        .get(sharedIntent);
    const originalProof = proof();
    let sharedUploads = 0;
    globalThis.fetch = async (url, options) => {
      if (String(url).endsWith("/capabilities")) return Response.json({ multi_currency: true });
      sharedUploads++;
      assert.equal((options?.headers as Record<string, string>)["X-Kaata-Tab-Group"], "1");
      return Response.json({
        accepted: [],
        duplicates: [],
        rejected: [{ event_id: sharedIntent, reason: "shared_tally_required" }],
      });
    };
    assert.deepEqual(await pushEvents(sharedVault), { pushed: 0, duplicates: 0, rejected: 1 });
    assert.ok(
      (
        fixture
          .prepare("SELECT rejected_at FROM event_log WHERE event_id=?")
          .get(sharedIntent) as any
      ).rejected_at,
    );
    assert.deepEqual(
      proof(),
      originalProof,
      "A refused private transfer retains its signed original and recorded local evidence",
    );
    assert.deepEqual(await pushEvents(sharedVault), { pushed: 0, duplicates: 0, rejected: 0 });
    assert.equal(
      sharedUploads,
      1,
      "A private transfer into a shared account is not retried or converted",
    );
    console.log(
      "PASS shared account push refusal: immutable signed intent and one permanent receipt",
    );

    const mixedVault = randomUUID();
    const peer = randomUUID();
    const setActor = fixture.prepare("UPDATE event_log SET actor_account_id=? WHERE event_id=?");
    for (let i = 0; i < 500; i++) {
      setActor.run(peer, insertNoteRow("entry_created", { amount_afn: 15 }, i, mixedVault));
    }
    const own = insertNoteRow("entry_created", { amount_afn: 25 }, 501, mixedVault);
    setActor.run(accountId, own);
    const relay = insertNoteRow("tally_note_removed", {}, 502, mixedVault);
    setActor.run(peer, relay);
    globalThis.fetch = async (url, options) => {
      if (String(url).endsWith("/capabilities")) return Response.json({ tally_notes: true });
      const { events } = JSON.parse(String(options?.body));
      assert.deepEqual(events.map((e: any) => e.event_id), [own, relay]);
      return Response.json({ accepted: [{ event_id: own }, { event_id: relay }] });
    };
    const beforeMixedPush = markedBackedUp;
    assert.equal((await pushEvents(mixedVault)).pushed, 2);
    assert.equal(markedBackedUp, beforeMixedPush, "foreign edits still await server confirmation");
    assert.equal(
      fixture
        .prepare(
          `SELECT 1 FROM event_log WHERE vault_id=? AND actor_account_id=?
             AND event_type='entry_created' AND (server_acked_at IS NOT NULL OR rejected_at IS NOT NULL)`,
        )
        .get(mixedVault, peer),
      undefined,
    );

    const pairVault = randomUUID();
    const addPair = (tick: number) => {
      const transfer_id = randomUUID();
      return ["from", "to"].map((transfer_side, offset) =>
        insertNoteRow("entry_created", { transfer_id, transfer_side }, tick + offset, pairVault),
      );
    };
    const prefix = Array.from({ length: 499 }, (_, index) =>
      insertNoteRow("entry_created", { amount_afn: 5 }, index, pairVault),
    );
    const pair = addPair(500);
    const tail = insertNoteRow("account_bound", { account_id: accountId }, 502, pairVault);
    const requests: string[] = [];
    globalThis.fetch = async (url, options) => {
      const ids = JSON.parse(String(options?.body)).events.map((e: any) => e.event_id);
      requests.push(String(url).split("/").pop()!);
      assert.deepEqual(ids, [prefix, pair, [tail]][requests.length - 1]);
      return Response.json({ accepted: ids.map((event_id: string) => ({ event_id })) });
    };
    assert.equal((await pushEvents(pairVault)).pushed, 502);
    assert.deepEqual(requests, ["push", "transfer", "push"]);
    const retry = addPair(503);
    const unacked = () =>
      fixture
        .prepare(
          "SELECT event_id FROM event_log WHERE vault_id=? AND server_acked_at IS NULL ORDER BY hlc_physical_ms",
        )
        .pluck()
        .all(pairVault);
    globalThis.fetch = async () => Response.json({ accepted: [{ event_id: retry[0] }] });
    await assert.rejects(pushEvents(pairVault), /Incomplete transfer/);
    assert.deepEqual(unacked(), retry);
    const afterPair = insertNoteRow("entry_created", { amount_afn: 10 }, 505, pairVault);
    globalThis.fetch = async (url, options) => {
      const ids = JSON.parse(String(options?.body)).events.map((e: any) => e.event_id);
      if (String(url).endsWith("/transfer")) {
        assert.deepEqual(ids, retry);
        return new Response(null, { status: 404 });
      }
      assert.deepEqual(ids, [afterPair]);
      return Response.json({ accepted: [{ event_id: afterPair }] });
    };
    assert.equal((await pushEvents(pairVault)).pushed, 1);
    assert.deepEqual(
      unacked(),
      retry,
      "an older server cannot split a pair or starve ordinary entries",
    );
    fixture.prepare("UPDATE event_log SET next_push_at=NULL WHERE vault_id=?").run(pairVault);
    globalThis.fetch = async () => Response.json({ duplicates: retry });
    assert.equal((await pushEvents(pairVault)).duplicates, 2);
    assert.deepEqual(unacked(), []);
    const pending = addPair(506);
    for (const id of pending)
      fixture
        .prepare("INSERT INTO credit_admission_intents VALUES(?,?,?,'pending',NULL)")
        .run(id, pairVault, randomUUID());
    globalThis.fetch = async () =>
      Response.json({
        rejected: pending.map((event_id) => ({ event_id, reason: "credit_limit_exceeded" })),
      });
    assert.equal((await pushEvents(pairVault)).rejected, 2);
    assert.equal(
      fixture
        .prepare(
          "SELECT COUNT(*) FROM credit_admission_intents WHERE vault_id=? AND status='refused'",
        )
        .pluck()
        .get(pairVault),
      2,
    );
    console.log(
      "PASS transfer push boundary, partial response, legacy fallback, duplicate retry and paired refusal",
    );

    // A locally recorded transfer may reach the server after Gold expires.
    // Revert both sides once and leave the original signatures for review.
    const expired = addPair(508);
    for (const id of expired) {
      fixture.prepare("UPDATE event_log SET target_id=?,relationship_id=?,applied_at=1 WHERE event_id=?")
        .run(id, randomUUID(), id);
      fixture.prepare("INSERT INTO entries(id,vault_id) VALUES(?,?)").run(id, pairVault);
    }
    const cash = insertNoteRow("entry_created", { amount_afn: 9 }, 511, pairVault);
    globalThis.fetch = async (url) => String(url).endsWith("/transfer")
      ? Response.json({ rejected: expired.map((event_id) => ({ event_id, reason: "pro_required" })) })
      : Response.json({ accepted: [{ event_id: cash }] });
    assert.deepEqual(await pushEvents(pairVault), { pushed: 1, duplicates: 0, rejected: 2 });
    assert.equal(fixture.prepare("SELECT COUNT(*) FROM entries").pluck().get(), 0);
    assert.equal(fixture.prepare(`
      SELECT COUNT(*) FROM event_log e JOIN credit_admission_intents i ON i.event_id=e.event_id
      WHERE e.vault_id=? AND e.rejected_at IS NOT NULL AND e.applied_at IS NULL
        AND i.status='refused' AND i.reason='pro_required' AND e.event_sig_b64='note-signature'
    `).pluck().get(pairVault), 2);
    const metalVault = randomUUID();
    const metalEvents = Array.from({ length: 500 }, (_, i) => i === 0
      ? insertNoteRow("vault_setting_set", { key: "default_entry_currency", value: "AUM" }, i, metalVault)
      : insertNoteRow("entry_created", { currency: "AUM", amount_afn: 10 }, i, metalVault));
    const afterMetals = insertNoteRow("entry_created", { amount_afn: 9 }, 501, metalVault);
    let renewed = false;
    globalThis.fetch = async (url, options) => {
      if (String(url).endsWith("/capabilities")) return Response.json({ multi_currency: true });
      const { events } = JSON.parse(String(options?.body));
      const ids = events.map((event: any) => event.event_id);
      if (ids[0] === afterMetals) {
        assert.deepEqual(ids, [afterMetals]);
        return Response.json({ accepted: [{ event_id: afterMetals }] });
      }
      assert.deepEqual(ids, metalEvents);
      assert.ok(events.every((event: any) => event.event_sig_b64 === "note-signature"));
      return Response.json(renewed ? { duplicates: ids } :
        { rejected: ids.map((event_id: string) => ({ event_id, reason: "pro_required" })) });
    };
    assert.deepEqual(await pushEvents(metalVault), { pushed: 1, duplicates: 0, rejected: 500 });
    assert.equal(fixture.prepare(`
      SELECT COUNT(*) FROM event_log WHERE vault_id=? AND rejected_at IS NULL
        AND last_reject_reason='pro_required' AND next_push_at IS NOT NULL
    `).pluck().get(metalVault), 500);
    renewed = true;
    fixture.prepare("UPDATE event_log SET next_push_at=NULL WHERE vault_id=?").run(metalVault);
    assert.equal((await pushEvents(metalVault)).duplicates, 500);
    console.log("PASS offline Gold expiry, paired transfer rollback and signed metal retry");

    const backlogVault = randomUUID();
    const backlog = Array.from({ length: 2501 }, (_, index) =>
      insertNoteRow("entry_created", { amount_afn: 1 }, index + 1, backlogVault),
    );
    const backupBeforeDrain = markedBackedUp;
    const batches: number[] = [];
    const sent: string[] = [];
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(String(options?.body)) as { events: { event_id: string }[] };
      const ids = body.events.map((event) => event.event_id);
      batches.push(ids.length);
      sent.push(...ids);
      if (batches.length === 4) jwt = "replacement-session";
      const duplicate = batches.length === 2;
      const rejected = batches.length === 5 ? ids.splice(0, 1) : [];
      return Response.json({
        accepted: duplicate
          ? []
          : ids.map((event_id, index) => ({ event_id, server_seq: index + 1 })),
        duplicates: duplicate ? ids : [],
        rejected: rejected.map((event_id) => ({ event_id, reason: "unhandled" })),
      });
    };
    assert.deepEqual(await pushEvents(backlogVault), {
      pushed: 1000,
      duplicates: 500,
      rejected: 0,
    });
    assert.deepEqual(batches, [500, 500, 500], "a backlog yields after three full batches");
    assert.deepEqual(await pushEvents(backlogVault), { pushed: 500, duplicates: 0, rejected: 0 });
    assert.equal(batches.length, 4, "a session change stops the continuation");
    assert.deepEqual(await pushEvents(backlogVault), { pushed: 499, duplicates: 0, rejected: 1 });
    assert.equal(batches.length, 5, "a partial acknowledgement stops the continuation");
    assert.deepEqual(await pushEvents(backlogVault), { pushed: 1, duplicates: 0, rejected: 0 });
    assert.deepEqual(sent, backlog, "each batch re-reads the oldest eligible events in order");
    assert.equal(markedBackedUp, backupBeforeDrain, "a backed-off row keeps the backup pending");
  } finally {
    globalThis.fetch = realFetch;
    fixture.close();
  }

  for (const error of [
    "events[103].hlc.device_id must be a uuid",
    "events[0].actor_account_id does not match session account",
    "events[1]: event_sig_b64 and signer_device_pubkey must be supplied together",
    "invalid json body",
  ]) {
    assert.equal(pushFailureMessage(400, { error }), `push failed: 400: ${error}`);
  }
  for (const body of [
    null,
    {},
    "private",
    { error: 45 },
    { error: "<html>gateway failed</html>" },
    { error: "events[0].payload customer private note" },
    { error: "events[0].target_id must be a uuid\nsecret" },
    { error: "a".repeat(1000) },
  ]) {
    assert.equal(
      pushFailureMessage(400, body),
      "push failed: 400",
      "unknown server text must not leak into shared diagnostics",
    );
  }
  assert.equal(pushFailureMessage(502, { error: "invalid json body" }), "push failed: 502");
  console.log(
    "PASS sync push: 104-record retry, immutable proof/history, honest backup status, bounded private-safe diagnostics",
  );
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
