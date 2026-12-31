// Run with the HTTP fixtures from TestRialBookPostgres. Only the network
// and native boundaries use stand-ins. Each child boots a real SQLite file.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { transformSync } from "esbuild";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database as sql, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

if (!process.env.KAATA_RIAL_FIXTURES) {
  console.log("skipped: needs the server answers in KAATA_RIAL_FIXTURES, see docs/rial-toman.md");
  process.exit(0);
}
const read = (stage: string) =>
  JSON.parse(fs.readFileSync(path.join(process.env.KAATA_RIAL_FIXTURES!, stage + ".json"), "utf8"));
const mode = process.argv[2];
const released = process.env.RIAL_RELEASE_PROBE === "1";
// The same native adapter across a real 2.3.6 restore and an upgrade on disk.
async function legacyBoot(dir: string) {
  const compile = require.extensions[".ts"]!;
  require.extensions[".ts"] = (module, file) => {
    const name = path.relative(path.resolve(__dirname, "../.."), file).replaceAll("\\", "/");
    if (
      !/^lib\/(db|db-tx|event-log|shared-tab-bindings-migration|customer-reminders|hawala-recovery|restore)\.ts$/.test(
        name,
      )
    )
      return compile(module, file);
    const source = execFileSync("git", ["show", "d6153bdb:apps/mobile/" + name], {
      cwd: __dirname,
      encoding: "utf8",
      maxBuffer: 2000000,
    });
    const { code } = transformSync(source, {
      loader: "ts",
      format: "cjs",
      target: "node22",
      supported: { "dynamic-import": false },
    });
    (module as any)._compile(code, file);
  };
  phone.dir = dir;
  fs.mkdirSync(dir, { recursive: true });
  const tx = lib("db-tx"),
    db = lib("db");
  const installId = await lib("install-id").ensureInstallId();
  tx.setInstallIdCache(installId);
  await db.initDb({ installId });
  await tx.primeActiveVaultId();
  assert.equal(
    sql
      .prepare("SELECT MAX(CAST(substr(name,1,3) AS INTEGER)) n FROM schema_migrations")
      .pluck()
      .get(),
    55,
  );
  return { installId };
}
async function exercise() {
  if (mode.startsWith("restored"))
    phone.server = (_m, u) =>
      u === "/v1/vaults"
        ? {
            vaults: [
              {
                vault_id: read("initial").web.vault_id,
                role: "owner",
                vault_trust_anchor_pubkey: null,
              },
            ],
          }
        : undefined;
  const { installId } =
    mode === "legacy" ? await legacyBoot(process.argv[3]) : await startApp(process.argv[3]);
  const prefix = mode === "long" ? "long-" : "";
  let page = read(prefix + "initial");
  let delaying = false;
  const v = page.web.vault_id;
  const person = page.web.people[0].user_id;
  const one = (q: string, ...args: unknown[]): any => sql.prepare(q).get(...args);
  const tx = lib("db-tx"),
    db = await tx.getDb();
  await signIn(page.account, installId);
  const session = await lib("auth").captureCurrentSession();
  const pull = () => lib("sync/pull").pullEvents(v, session, { retryPending: true });
  const secondary = () => lib("transaction-sync").syncTransactions(v, true, true);
  const current = () => one("SELECT currency FROM vaults WHERE id=?", v)?.currency;
  const form = () =>
    lib("db").createEntryDetailed(person, "debt", 125, null, {
      session,
      vaultId: v,
      currency: "IRR",
    });
  const confirmed = (table: string) =>
    JSON.parse(one("SELECT confirmed FROM " + table + " WHERE vault_id=?", v).confirmed);
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  let start!: () => void;
  const sending = new Promise<void>((resolve) => {
    start = resolve;
  });
  phone.server = async (_, p, init) => {
    if (p === "/v1/sync/capabilities") return { multi_currency: true };
    if (delaying && p.endsWith("/transactions")) {
      const old = page[p];
      delaying = false;
      start();
      await paused;
      return old;
    }
    if (p === "/v1/sync/push" && mode === "restoredUnsent") {
      const batch = JSON.parse(String(init.body));
      assert.equal(
        new Headers(init.headers).get("X-Kaata-Book-Version"),
        String(page.web.rial_version),
      );
      assert.equal(batch.events.length, 1);
      assert.equal(batch.events[0].payload.amount_afn, 77);
      assert.equal(batch.events[0].payload.currency, "IRT");
      const seq = page.web.rial_version + 1;
      const sent = batch.events[0];
      const event = {
        ...sent,
        server_seq: seq,
        device_id: sent.hlc.device_id,
        hlc: { pms: sent.hlc.physical_ms, l: sent.hlc.logical, did: sent.hlc.device_id },
      };
      page["/v1/sync/snapshot"].events.push(event);
      page["/v1/sync/pull"].events.push(event);
      page["/v1/sync/pull"].next_after_server_seq = seq;
      return {
        accepted: [{ event_id: event.event_id, server_seq: seq }],
        duplicates: [],
        rejected: [],
        vault_server_seq_high: seq,
      };
    }
    if (p === "/v1/sync/push") {
      assert.equal(new Headers(init.headers).get("X-Kaata-Book-Version"), null);
      start();
      await paused;
      return Response.json({ error_code: "book_changed" }, { status: 409 });
    }
    if (p === "/v1/sync/pull") {
      const wire = page[p];
      const cursor =
        one("SELECT last_pulled_server_seq AS n FROM sync_state WHERE vault_id=?", v)?.n ?? 0;
      return { ...wire, events: wire.events.filter((e: any) => e.server_seq > cursor) };
    }
    if (
      !released &&
      p.startsWith("/v1/vaults/") &&
      page.web.rial_version &&
      new Headers(init.headers).get("X-Kaata-Book-Version") !== String(page.web.rial_version)
    )
      return Response.json({ error_code: "book_changed" }, { status: 409 });
    if (p.endsWith("/hawala-settings")) return { revision: 0 };
    return page[p];
  };
  const backup = path.join(process.argv[3], "..", "review.db");
  const answerWire = path.join(process.argv[3], "..", "answer-wire.json");
  const prior = path.join(process.argv[3], "..", "answer.json");
  const review = lib("rial-review");
  // The HTTP fixture supplies no signed membership chain. Mirror its owner
  // and the other install's key before replaying that phone's real events.
  function registerAuthor(wire: any) {
    sql
      .prepare(
        "INSERT OR IGNORE INTO vault_device_registry(vault_id,device_pubkey,device_id,account_id,added_at_ms) VALUES(?,?,?,?,1)",
      )
      .run(v, wire.signer_device_pubkey, wire.device_id, page.account);
    sql
      .prepare(
        `INSERT INTO event_log(event_id,event_type,vault_id,target_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,author_user_id_local_only,actor_account_id,payload_json,payload_schema,appended_at,server_acked_at,origin,ingested_at,applied_at)
      VALUES(?,'vault_member_added',?,?,1,0,?,?,'',?,?,1,1,1,'remote',1,1)`,
      )
      .run(
        randomUUID(),
        v,
        page.account,
        wire.device_id,
        wire.device_id,
        page.account,
        JSON.stringify({ role: "owner", account_id: page.account }),
      );
  }
  if (mode.startsWith("import")) {
    phone.server = (_m, u) =>
      u === "/v1/vaults"
        ? { vaults: [{ vault_id: v, role: "owner", vault_trust_anchor_pubkey: null }] }
        : undefined;
    await lib("personal-backup-db").stagePersonalBackupRestore(
      new Uint8Array(fs.readFileSync(backup)),
      session,
    );
    return;
  }
  if (mode.startsWith("restored")) {
    page = read("switched");
    if (mode === "restoredUnsent") {
      assert.equal(await tx.getAppMetaInTx(db, "rial_version:" + v), String(page.web.rial_version));
      await assert.rejects(pull(), /rial_local_work_pending/);
      assert.equal((await lib("sync/push").pushEvents(v)).pushed, 1);
      await pull();
      assert.equal(
        one("SELECT count(*) n FROM entries WHERE amount_afn=77 AND currency='IRT'").n,
        1,
      );
      assert.equal(await tx.getAppMetaInTx(db, "portable_pull:" + v), null);
      return;
    }
    if (mode === "restoredAnswered") {
      const s = page["/v1/sync/snapshot"];
      s.entries.push({
        ...s.entries.find((r: any) => !r.is_deleted),
        ...JSON.parse(fs.readFileSync(prior, "utf8")),
      });
    }
    await pull();
    const data = await review.readRialReview(v);
    assert.equal(data.version, String(page.web.rial_version));
    assert.equal(data.waiting.length, mode === "restoredAnswered" ? 0 : 1);
    assert.equal(data.counts.length, 1);
    assert.equal(data.counts[0].counted_minor, 14000);
    assert.ok(data.counts[0].id.startsWith("IRR-"));
    if (data.waiting.length) await review.postRialReview(v, data.waiting);
    if (mode === "restoredRace" || mode === "restoredRejected") {
      const ingest = lib("projection/ingest-row");
      const wire = JSON.parse(fs.readFileSync(answerWire, "utf8"));
      assert.notEqual(wire.device_id, installId);
      const id = wire.event_id;
      assert.equal(
        one("SELECT device_id FROM event_log WHERE event_id=?", id).device_id,
        installId,
      );
      if (mode === "restoredRejected")
        assert.ok(
          await lib("credit-admission").revertRefusedClerkTally(
            db,
            id,
            "credit_limit_exceeded",
            Date.now(),
          ),
        );
      registerAuthor(wire);
      const received = ingest.mapPulledWireToEvent(wire, v);
      await assert.rejects(
        ingest.ingestPulledEvents([{ ...received, target_id: randomUUID() }], Date.now()),
        /pulled_event_not_stored/,
      );
      assert.equal(
        one("SELECT device_id FROM event_log WHERE event_id=?", id).device_id,
        installId,
      );
      await assert.rejects(
        ingest.ingestPulledEvents([{ ...received, event_sig_b64: "bad" }], Date.now()),
        /pulled_event_not_stored/,
      );
      await ingest.ingestPulledEvents([received], Date.now());
      await ingest.ingestPulledEvents([received], Date.now());
      assert.equal(
        one("SELECT device_id FROM event_log WHERE event_id=? AND server_acked_at IS NOT NULL", id)
          .device_id,
        wire.device_id,
      );
      assert.equal(one("SELECT 1 FROM credit_admission_intents WHERE event_id=?", id), undefined);
      await lib("projection/sweep").sweepVaultNow(v);
      assert.equal(
        one("SELECT amount_afn FROM entries WHERE id=?", wire.target_id)?.amount_afn,
        12.5,
      );
    }
    assert.equal((await review.readRialReview(v)).answered.length, 1);
    assert.equal(one("SELECT count(*) n FROM entries WHERE is_deleted=0").n, 2);
    return;
  }
  if (mode === "upgrade" || mode === "reopen") {
    assert.equal(tx.getActiveVaultIdSync(), v);
    assert.equal(current(), "IRR");
    assert.equal(one("SELECT amount_afn FROM entries WHERE is_deleted=0").amount_afn, 125);
    if (mode === "upgrade") {
      assert.equal(one("SELECT count(*) n FROM event_log WHERE payload_json='null'").n, 1);
      page = read("switched");
      await assert.rejects(pull(), /rial_local_work_pending/);
    }
    const report = await lib("rial-review").readRialReview(v);
    assert.ok(report.status);
    assert.ok(report.held.some((r: any) => r.kind === "other"));
    assert.equal(one("SELECT COUNT(*) n FROM entries WHERE is_deleted=0").n, 2);
    assert.equal(one("SELECT value FROM app_meta WHERE key=?", "vault_restore:" + v), undefined);
    return;
  }
  if (mode !== "resume") {
    const self = randomUUID();
    sql
      .prepare(
        "INSERT INTO users(id,display_name,is_local_self,account_id,created_at,updated_at) VALUES(?,'self',1,?,1,1)",
      )
      .run(self, page.account);
    tx.setLocalSelfUserIdCache(self);
    const snapshot = page["/v1/sync/snapshot"];
    // The web fixture has no membership chain. Start with the owner's
    // already-applied registers, without pretending to verify unsigned history.
    await lib("restore").restoreFromSnapshot(snapshot, { session });
    sql
      .prepare(
        "INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at) VALUES(?,?,'owner',1)",
      )
      .run(v, page.account);
    sql.exec(
      "UPDATE event_log SET applied_at=1,quarantine_reason=NULL WHERE event_type IN ('entry_settled','person_note_set','person_default_currency_set')",
    );
    const period = snapshot.settlement_events[0];
    sql
      .prepare(
        "INSERT OR IGNORE INTO settlements(id,vault_id,relationship_id,settled_at_ms,created_at,currency) VALUES(?,?,?,?,?,?)",
      )
      .run(
        period.event_id,
        v,
        period.relationship_id,
        period.payload.settled_at_ms,
        period.hlc.pms,
        "IRR",
      );
    sql.exec("UPDATE relationships SET default_entry_currency='IRR',note='fixture'");
    await tx.setActiveVaultId(v);
    if (mode === "legacy") {
      await form();
      sql.exec(
        "UPDATE event_log SET payload_json='null' WHERE origin='local' AND server_acked_at IS NULL",
      );
      return;
    }
    await secondary();
    await lib("recurring-store").saveRecurringPlan(
      v,
      { kind: "tally", personId: person, direction: "debt", currency: "IRR", note: "" },
      {
        mode: "repeat",
        startDate: "2099-01-01",
        pattern: { frequency: "daily" },
        amountMinor: 12500,
      },
      "off",
      session,
    );
    sql
      .prepare("INSERT INTO customer_reminders VALUES(?,?,?,?,?,'{}',123,1,1,'UTC')")
      .run(randomUUID(), page.account, installId, v, person);
  }
  if (mode === "exportUnsent") {
    page = read("switched");
    await pull();
    await lib("db").createEntryDetailed(person, "debt", 77, null, {
      session,
      vaultId: v,
      currency: "IRT",
    });
    const copy = await lib("personal-backup-db").createPersonalBackupSnapshot(false, {
      requireData: true,
      localOnly: true,
      expectedSession: session,
    });
    fs.writeFileSync(backup, copy.file.bytesSync());
    copy.dispose();
    return;
  }
  if (mode === "exportReview") {
    await form();
    sql
      .prepare(
        "UPDATE book_cashbook SET account_id=?,pending=json_set(confirmed,'$.counted_minor',14000,'$.mutation_id',?) WHERE kind='day'",
      )
      .run(page.account, randomUUID());
    page = read("switched");
    await assert.rejects(pull(), /rial_local_work_pending/);
    const item = (await review.readRialReview(v)).held.find((r: any) => r.kind === "cash");
    await review.setAsideCashCount(v, item.count);
    await pull();
    const data = await review.readRialReview(v);
    assert.equal(data.waiting.length, 1);
    const copy = await lib("personal-backup-db").createPersonalBackupSnapshot(false, {
      requireData: true,
      localOnly: true,
      expectedSession: session,
    });
    fs.writeFileSync(backup, copy.file.bytesSync());
    copy.dispose();
    await review.postRialReview(v, data.waiting);
    const answer = one(
      "SELECT * FROM event_log WHERE origin='local' AND rejected_at IS NULL AND event_type='entry_created'",
    );
    fs.writeFileSync(
      answerWire,
      JSON.stringify({
        ...answer,
        account_id: answer.actor_account_id,
        schema_version: answer.payload_schema,
        payload: JSON.parse(answer.payload_json),
        hlc: { pms: answer.hlc_physical_ms, l: answer.hlc_logical, did: answer.hlc_device_id },
      }),
    );
    fs.writeFileSync(
      prior,
      JSON.stringify(
        one(
          "SELECT id,relationship_id,current_event_id,type,amount_afn,currency,created_at,updated_at FROM entries WHERE current_event_id IN (SELECT event_id FROM event_log WHERE origin='local' AND rejected_at IS NULL)",
        ),
      ),
    );
    return;
  }
  if (mode === "partial") {
    await form();
    await new Promise((resolve) => setTimeout(resolve, 4));
    await form();
    page = read("switched");
    await pull();
    const data = await review.readRialReview(v);
    // Settle only the earlier posting, keeping the later one valid.
    const sorted = data.waiting.sort((a: any, b: any) => a.recorded - b.recorded);
    assert.ok(sorted[0].recorded < sorted[1].recorded);
    await db.runAsync(
      "UPDATE settlements SET settled_at_ms=? WHERE vault_id=?",
      sorted[0].recorded,
      v,
    );
    await assert.rejects(review.postRialReview(v, sorted));
    const remaining = await review.readRialReview(v);
    assert.equal(remaining.waiting.length, 1);
    assert.equal(remaining.waiting[0].id, sorted[0].id);
    const changes = () =>
      Number(one("SELECT value FROM app_meta WHERE key='book_transactions_changes'")?.value ?? 0);
    const before = changes();
    await review.skipRialDraft(v, remaining.waiting[0]);
    assert.ok(changes() > before, "retain the explicit choice in the next backup");
    await review.postRialReview(v, sorted);
    assert.equal((await review.readRialReview(v)).waiting.length, 0);
    assert.equal(one("SELECT count(*) n FROM entries WHERE is_deleted=0").n, 2);
    return;
  }
  if (
    [
      "tailEdit",
      "tailDelete",
      "remoteEdit",
      "remoteDelete",
      "writerEdit",
      "writerDelete",
      "late",
    ].includes(mode)
  ) {
    const deleted = mode.endsWith("Delete");
    page = read("switched");
    await pull();
    const row = one("SELECT id FROM entries WHERE is_deleted=0");
    const remote = mode.startsWith("remote");
    const envelope = path.join(process.argv[3], "..", deleted ? "delete.json" : "edit.json");
    if (remote) {
      const wire = JSON.parse(fs.readFileSync(envelope, "utf8"));
      assert.notEqual(wire.device_id, installId);
      registerAuthor(wire);
      const ingest = lib("projection/ingest-row");
      await ingest.ingestPulledEvents([ingest.mapPulledWireToEvent(wire, v)], Date.now());
      await lib("projection/sweep").sweepVaultNow(v);
      assert.deepEqual(one("SELECT amount_afn,is_deleted FROM entries WHERE id=?", row.id), {
        amount_afn: deleted ? 12.5 : 13,
        is_deleted: Number(deleted),
      });
    } else if (deleted) await lib("db").softDeleteEntry(row.id);
    else if (mode === "late")
      await lib("db").createEntryDetailed(person, "debt", 77, null, {
        session,
        vaultId: v,
        currency: "IRT",
      });
    else await lib("db").updateEntry(row.id, 13, null);
    const r = remote
      ? JSON.parse(fs.readFileSync(envelope, "utf8"))
      : one(
          "SELECT * FROM event_log WHERE origin='local' AND server_acked_at IS NULL AND rejected_at IS NULL",
        );
    const seq = page.web.rial_version + 1;
    const event = {
      ...r,
      account_id: r.actor_account_id,
      schema_version: r.payload_schema,
      server_seq: seq,
      payload: JSON.parse(r.payload_json),
      hlc: { pms: r.hlc_physical_ms, l: r.hlc_logical, did: r.hlc_device_id },
    };
    if (mode.startsWith("writer")) {
      fs.writeFileSync(envelope, JSON.stringify(event));
      return;
    }
    page["/v1/sync/snapshot"].events.push(event);
    page["/v1/sync/pull"].events.push(event);
    page["/v1/sync/pull"].next_after_server_seq = seq;
    if (mode !== "late") sql.exec("UPDATE event_log SET server_acked_at=1 WHERE origin='local'");
    sql.exec("UPDATE sync_state SET last_pulled_server_seq=0");
    await tx.setAppMetaInTx(db, "vault_restore:" + v, "downloading");
    await pull();
    assert.ok(
      one("SELECT server_acked_at FROM event_log WHERE event_id=?", r.event_id).server_acked_at,
    );
    const actual = one(
      "SELECT is_deleted,amount_afn,currency FROM entries WHERE id=?",
      r.target_id,
    );
    assert.deepEqual(actual, {
      is_deleted: Number(deleted),
      amount_afn: deleted ? 12.5 : mode === "late" ? 77 : 13,
      currency: "IRT",
    });
    return;
  }
  if (mode === "refusedEdit" || mode === "refusedMove" || mode === "twoRefusals") {
    const wire = page["/v1/sync/pull"].events.find(
      (e: any) => e.event_type === "entry_created" && e.event_sig_b64,
    );
    const ingest = lib("projection/ingest-row");
    await ingest.ingestRowInTx(db, ingest.mapPulledWireToEvent(wire, v), Date.now(), Date.now());
    await db.runAsync("UPDATE event_log SET applied_at=1 WHERE event_id=?", wire.event_id);
    page = read("switched");
    await pull();
    const id = wire.target_id;
    const value = () => one("SELECT amount_afn,currency FROM entries WHERE id=?", id);
    assert.deepEqual(value(), { amount_afn: 12.5, currency: "IRT" });
    if (mode === "twoRefusals") {
      for (const amount of [20, 30]) await lib("db").updateEntry(id, amount, null);
      const edits = sql
        .prepare(
          "SELECT event_id FROM event_log WHERE target_id=? AND event_type='entry_amended' ORDER BY rowid",
        )
        .all(id) as { event_id: string }[];
      assert.equal(edits.length, 2);
      for (const e of edits)
        assert.ok(
          await lib("credit-admission").revertRefusedClerkTally(
            db,
            e.event_id,
            "credit_limit_exceeded",
            Date.now(),
          ),
        );
    } else if (mode === "refusedEdit") {
      await lib("db").updateEntry(id, 20, null);
      const edit = one(
        "SELECT event_id FROM event_log WHERE target_id=? AND event_type='entry_amended'",
        id,
      );
      assert.ok(
        await lib("credit-admission").revertRefusedClerkTally(
          db,
          edit.event_id,
          "credit_limit_exceeded",
          Date.now(),
        ),
      );
    } else {
      await lib("db").createPerson("Destination", null, null);
      sql.exec("UPDATE event_log SET server_acked_at=1 WHERE event_type='person_added'");
      await lib("entry-corrections").moveEntryToPerson(
        id,
        one("SELECT id FROM users WHERE display_name='Destination'").id,
      );
      const move = one(
        "SELECT event_id FROM event_log WHERE target_id=? AND event_type='entry_deleted'",
        id,
      );
      await lib("entry-move-pair").revertEntryMove(
        db,
        v,
        move.event_id,
        "entry_move_changed",
        Date.now(),
      );
    }
    assert.deepEqual(value(), { amount_afn: 12.5, currency: "IRT" });
    await lib("db").updateEntry(id, 13, null);
    assert.deepEqual(value(), { amount_afn: 13, currency: "IRT" });
    await lib("db").softDeleteEntry(id);
    assert.deepEqual(value(), { amount_afn: 13, currency: "IRT" });
    return;
  }
  if (mode === "debtsAfter") {
    // What the owner owes, for the page "Debts after me": the same as "I owe" on Home,
    // before the kaata went from Rial to Toman and after it.
    const owed = async (expected: Record<string, number>) => {
      const code = lib("currency").getCurrentCurrencyCode();
      const people = await lib("db").listAllPeopleForSearch(v, code, { allCurrencies: true });
      const home = lib("multi-currency-view").currencyBalances(people, code);
      const { debts, waiting } = await lib("debts-after-list").readMyDebts();
      assert.equal(waiting, false);
      const page = lib("debts-after-model").debtTotals(debts);
      const seen = (rows: any[], of: (row: any) => number) =>
        Object.fromEntries(rows.filter((row) => of(row)).map((row) => [row.currency, of(row)]));
      assert.deepEqual(seen(page, (row) => row.minor / 100), expected);
      assert.deepEqual(seen(home, (row) => row.pay), expected);
    };
    await lib("db").createPerson("Supplier", null, null);
    const id = one("SELECT id FROM users WHERE display_name='Supplier'").id;
    const owe = (amount: number, currency: string) =>
      lib("db").createEntryDetailed(id, "payment", amount, null, { session, vaultId: v, currency });
    await owe(1250, "IRR");
    await owed({ IRR: 1250 });
    page = read("switched");
    await pull();
    const { waiting } = await review.readRialReview(v);
    // The tally waits for the owner's answer and is in no balance until then.
    assert.equal((await lib("debts-after-list").readMyDebts()).waiting, true);
    await review.postRialReview(v, waiting);
    await owed({ IRT: 125 });
    await owe(30, "IRT");
    await owed({ IRT: 155 });
    return;
  }
  if (mode === "newCustomer") {
    await lib("db").createPerson("New", null, null);
    const id = one("SELECT id FROM users WHERE display_name='New'").id;
    await lib("db").createEntryDetailed(id, "debt", 125, "draft", {
      session,
      vaultId: v,
      currency: "IRR",
    });
    const source = () =>
      one(
        "SELECT event_id,payload_json,event_sig_b64 FROM event_log WHERE event_type='person_added' AND server_acked_at IS NULL AND rejected_at IS NULL",
      );
    const original = source();
    assert.ok(original.event_sig_b64);
    page = read("switched");
    await pull();
    assert.deepEqual(source(), original);
    const data = await review.readRialReview(v);
    assert.equal(data.waiting.length, 1);
    assert.equal(data.waiting[0].name, "New");
    await review.postRialReview(v, data.waiting);
    assert.deepEqual(
      one(
        "SELECT amount_afn,currency,note FROM entries WHERE relationship_id=?",
        data.waiting[0].relationship,
      ),
      { amount_afn: 12.5, currency: "IRT", note: "draft" },
    );
    return;
  }
  if (mode === "cashCount") {
    const mutation = randomUUID();
    sql
      .prepare(
        "UPDATE book_cashbook SET account_id=?,pending=json_set(confirmed,'$.counted_minor',14000,'$.mutation_id',?) WHERE kind='day'",
      )
      .run(page.account, mutation);
    page = read("switched");
    await assert.rejects(pull(), /rial_local_work_pending/);
    const held = (await review.readRialReview(v)).held.find((r: any) => r.kind === "cash");
    assert.ok(held.count);
    sql.exec("UPDATE book_cashbook SET sending=pending WHERE kind='day'");
    await assert.rejects(review.setAsideCashCount(v, held.count));
    sql.exec(
      "UPDATE book_cashbook SET sending=NULL,pending=json_set(pending,'$.counted_minor',15000) WHERE kind='day'",
    );
    await assert.rejects(review.setAsideCashCount(v, held.count));
    const now = (await review.readRialReview(v)).held.find((r: any) => r.kind === "cash");
    await review.setAsideCashCount(v, now.count);
    await assert.rejects(review.setAsideCashCount(v, now.count));
    await pull();
    await secondary();
    assert.equal(current(), "IRT");
    const data = await review.readRialReview(v);
    assert.equal(data.held.length, 0);
    assert.equal(data.counts.length, 1);
    assert.equal(data.counts[0].counted_minor, 15000);
    assert.ok(data.counts[0].id.startsWith("IRR-"));
    assert.equal(one("SELECT count(*) n FROM book_cashbook WHERE pending IS NOT NULL").n, 0);
    await review.acknowledgeCashCount(v, data.counts[0]);
    assert.equal((await review.readRialReview(v)).counts.length, 0);
    assert.equal(one("SELECT count(*) n FROM app_meta WHERE key GLOB 'rial_cash_review:*'").n, 1);
    return;
  }
  if (["other", "mixed", "skippedUndo", "absorbed"].includes(mode)) {
    if (mode === "mixed") await form();
    const currency = mode === "skippedUndo" ? "IRR" : mode === "other" ? "IRT" : "AFN";
    const amount = mode === "skippedUndo" ? 1.23 : 500;
    const saved = await lib("db").createEntryDetailed(person, "debt", amount, null, {
      session,
      vaultId: v,
      currency,
    });
    const source = () =>
      one(
        "SELECT event_id,payload_json,event_sig_b64 FROM event_log WHERE target_id=? AND rejected_at IS NULL",
        saved.entry_id,
      );
    const original = source();
    page = read("switched");
    if (mode === "absorbed") {
      const snapshot = page["/v1/sync/snapshot"];
      const period = snapshot.settlement_events[0];
      snapshot.rial.periods[period.event_id] = currency;
      period.payload.settled_at_ms = Date.now() + 100;
      await assert.rejects(pull(), /rial_local_work_pending/);
      return;
    }
    if (mode === "skippedUndo") {
      await assert.rejects(pull(), /rial_local_work_pending/);
      page = read("undo");
    }
    await pull();
    assert.deepEqual(source(), original);
    assert.equal(current(), mode === "skippedUndo" ? "IRR" : "IRT");
    assert.deepEqual(one("SELECT amount_afn,currency FROM entries WHERE id=?", saved.entry_id), {
      amount_afn: amount,
      currency,
    });
    assert.equal(
      (await lib("rial-review").readRialReview(v)).waiting.length,
      mode === "mixed" ? 1 : 0,
    );
    assert.ok(await lib("rial-restore").hasRialWork(db, v));
    return;
  }
  if (mode === "payments" || mode === "paymentUndo") {
    const methods = [
      ["IRR", "cash"],
      ["IRR", "bank"],
      ["AFN", "cash"],
      ["XAU", "other"],
    ] as const;
    sql
      .prepare("UPDATE vault_settings SET value=? WHERE vault_id=? AND key='enabled_currencies'")
      .run(JSON.stringify(["IRR", "AFN", "XAU"]), v);
    for (const [currency, receiptMethod] of methods)
      await lib("db").createEntryDetailed(person, "payment", 1000, null, {
        session,
        vaultId: v,
        currency,
        receiptMethod,
      });
    page = read(mode === "payments" ? "switched" : "undo");
    await pull();
    const data = await review.readRialReview(v);
    assert.equal(data.waiting.length, mode === "payments" ? 2 : 0);
    await review.postRialReview(v, data.waiting);
    for (const [currency, method] of methods) {
      const changed: boolean = mode === "payments" && currency === "IRR";
      assert.equal(
        one(
          "SELECT count(*) n FROM entries WHERE type='payment' AND currency=? AND amount_afn=? AND receipt_method=?",
          changed ? "IRT" : currency,
          changed ? 100 : 1000,
          method,
        ).n,
        1,
      );
    }
    return;
  }
  if (mode === "reissue" || mode === "fraction" || mode === "twice" || mode === "damaged") {
    await form();
    if (mode === "fraction")
      await lib("db").createEntryDetailed(person, "debt", 1.23, null, {
        session,
        vaultId: v,
        currency: "IRR",
      });
    else await form();
    if (mode === "damaged")
      sql.exec(
        "UPDATE event_log SET event_sig_b64='invalid' WHERE origin='local' AND server_acked_at IS NULL",
      );
    const signed = () =>
      sql
        .prepare(
          "SELECT event_id,payload_json,event_sig_b64 FROM event_log WHERE origin='local' AND json_extract(payload_json,'$.currency')='IRR' ORDER BY event_id",
        )
        .all();
    const originals = signed();
    assert.equal(originals.length, 2);
    page = read(mode === "twice" ? "undo" : "switched");
    if (mode === "twice") {
      await pull();
      assert.equal(current(), "IRR");
      assert.deepEqual(signed(), originals);
      assert.equal((await review.readRialReview(v)).waiting.length, 0);
      assert.equal(
        one(
          "SELECT count(*) n FROM event_log WHERE origin='local' AND server_acked_at IS NULL AND rejected_at IS NULL",
        ).n,
        2,
      );
      assert.equal(await tx.getAppMetaInTx(db, "rial_version:" + v), String(page.web.rial_version));
      await form();
      return;
    }
    if (mode !== "reissue") {
      await assert.rejects(pull(), /rial_local_work_pending/);
      assert.equal(current(), "IRR");
      assert.deepEqual(signed(), originals);
      return;
    }
    await pull();
    const rows = await review.readRialReview(v);
    assert.equal(rows.waiting.length, 2);
    assert.equal(rows.waiting[0].minor, 12500);
    assert.equal(rows.waiting[0].converted, 1250);
    assert.equal(one("SELECT count(*) n FROM entries WHERE is_deleted=0").n, 1);
    // A role or policy can change between the preview and the tap. A
    // pending credit request is not an answer and cannot release the draft.
    sql.exec(
      "UPDATE vault_members_mirror SET role='clerk'; UPDATE customer_credit_limits SET mode='clerk_block'",
    );
    await assert.rejects(review.postRialReview(v, rows.waiting), /rial_local_work_pending/);
    assert.equal((await review.readRialReview(v)).waiting.length, 2);
    assert.equal(one("SELECT count(*) n FROM credit_admission_intents").n, 0);
    sql.exec(
      "UPDATE vault_members_mirror SET role='owner'; UPDATE customer_credit_limits SET mode='warn'",
    );
    await review.postRialReview(v, rows.waiting);
    await review.postRialReview(v, rows.waiting);
    assert.deepEqual(signed(), originals);
    assert.equal((await review.readRialReview(v)).answered.length, 2);
    assert.equal(
      one("SELECT count(*) n FROM entries WHERE amount_afn=12.5 AND currency='IRT'").n,
      3,
    );
    assert.equal(
      one(
        "SELECT count(*) n FROM event_log WHERE origin='local' AND server_acked_at IS NULL AND rejected_at IS NULL",
      ).n,
      2,
    );
    return;
  }
  if (mode === "receipt" || mode === "conflict") {
    const row = page["/v1/sync/pull"].events.find(
      (e: any) => e.event_type === "entry_created" && e.event_sig_b64,
    );
    assert.ok(row?.event_sig_b64);
    const ingest = lib("projection/ingest-row");
    await ingest.ingestRowInTx(db, ingest.mapPulledWireToEvent(row, v), Date.now(), null);
    sql
      .prepare("UPDATE event_log SET applied_at=1,origin='local' WHERE event_id=?")
      .run(row.event_id);
    if (mode === "conflict")
      sql
        .prepare("UPDATE event_log SET event_sig_b64='different' WHERE event_id=?")
        .run(row.event_id);
    sql.exec("UPDATE sync_state SET last_pulled_server_seq=1");
    page = read("switched");
    if (mode === "conflict") {
      await assert.rejects(pull(), /rial_local_work_pending/);
      assert.equal(current(), "IRR");
    } else {
      await pull();
      assert.ok(
        one("SELECT server_acked_at FROM event_log WHERE event_id=?", row.event_id).server_acked_at,
      );
      assert.equal(one("SELECT count(*) n FROM entries WHERE is_deleted=0").n, 1);
      assert.equal(one("SELECT count(*) n FROM app_meta WHERE key GLOB 'rial_review:*'").n, 0);
    }
    return;
  }
  // Phone A goes offline after sharing a signed tally. Phone B goes online
  // before A receives the switch. Use the actual peer storage and projection
  // boundaries without assuming the two phones share a key or a database.
  const nearby = path.join(process.argv[3], "..", "nearby.json");
  if (mode === "sender") {
    await form();
    const r = one("SELECT * FROM event_log WHERE origin='local' AND server_acked_at IS NULL");
    fs.writeFileSync(
      nearby,
      JSON.stringify({
        event_id: r.event_id,
        event_type: r.event_type,
        vault_id: r.vault_id,
        target_id: r.target_id,
        relationship_id: r.relationship_id,
        device_id: r.device_id,
        author_seq: r.author_seq,
        actor_account_id: r.actor_account_id,
        schema_version: r.payload_schema,
        event_sig_b64: r.event_sig_b64,
        signer_device_pubkey: r.signer_device_pubkey,
        payload: JSON.parse(r.payload_json),
        hlc: { pms: r.hlc_physical_ms, l: r.hlc_logical, did: r.hlc_device_id },
      }),
    );
    return;
  }
  if (mode === "offline" || mode === "push" || mode === "peer") {
    if (mode === "peer") {
      const wire = JSON.parse(fs.readFileSync(nearby, "utf8"));
      const event = {
        ...wire,
        author_user_id_local_only: "",
        origin: "remote",
        payload_schema: wire.schema_version,
      };
      assert.notEqual(installId, event.device_id);
      assert.ok(
        lib("event-sig").verifyEventSignature(
          event,
          event.event_sig_b64,
          event.signer_device_pubkey,
        ).valid,
      );
      await db.withTransactionAsync(async () => {
        assert.ok(await lib("projection/ingest-row").ingestRowInTx(db, event, Date.now(), null));
        await lib("projection/entries").applyEntryCreated(db, event);
        await db.runAsync("UPDATE event_log SET applied_at=1 WHERE event_id=?", event.event_id);
      });
      assert.equal(
        one("SELECT amount_afn FROM entries WHERE id=?", event.target_id).amount_afn,
        125,
      );
    } else await form();
    if (mode === "offline") {
      const { kind, amount_minor, currency, date, category, note, payment_method, bill } =
        confirmed("book_transactions");
      await lib("transaction-store").writeTransaction(session, v, {
        kind,
        amount_minor,
        currency,
        date,
        category,
        note,
        payment_method,
        bill,
      });
      sql
        .prepare(
          "UPDATE book_cashbook SET account_id=?,pending=json_set(confirmed,'$.counted_minor',14000)",
        )
        .run(page.account);
    }
    const before = () =>
      sql
        .prepare(
          "SELECT event_id,payload_json FROM event_log WHERE server_acked_at IS NULL UNION ALL SELECT id,pending FROM book_transactions WHERE pending IS NOT NULL UNION ALL SELECT id,pending FROM book_cashbook WHERE pending IS NOT NULL",
        )
        .all();
    const work = before();
    assert.equal(work.length, mode === "offline" ? 3 : 1);
    const push = mode === "push" ? lib("sync/push").pushEvents(v) : null;
    if (push)
      await Promise.race([
        sending,
        push.then(() => {
          throw Error("push did not start");
        }),
      ]);
    page = read("switched");
    if (mode === "peer" && released) {
      await pull();
      const left = one("SELECT count(*) n FROM entries WHERE is_deleted=0 AND currency='IRR'").n;
      assert.equal(left, 1);
      console.log("peer left in switched book", left);
      return;
    }
    await assert.rejects(pull(), /rial_local_work_pending/);
    release();
    if (push) await assert.rejects(push, /409/);
    assert.deepEqual(before(), work);
    if (!released) {
      const result = await lib("rial-review").readRialReview(v);
      assert.ok(result.status);
      if (mode === "offline") {
        assert.equal(result.held.find((r: any) => r.kind === "bill")?.minor, 1300);
        assert.equal(result.held.find((r: any) => r.kind === "cash")?.minor, 14000);
      }
    }
    assert.equal(current(), "IRR");
    if (!released) {
      await assert.rejects(form(), /book_changed/);
      if (push) {
        await pull();
        const recovered = await lib("rial-review").readRialReview(v);
        assert.equal(recovered.status, null);
        assert.equal(recovered.waiting.length, 1);
        assert.equal(current(), "IRT");
      }
    }
    return;
  }
  if (mode === "delayed") {
    delaying = true;
    sql.exec("DELETE FROM app_meta WHERE key GLOB 'book_*cursor:*'");
    const before = secondary();
    await Promise.race([
      sending,
      before.then(() => {
        throw Error("no delayed request");
      }),
    ]);
    page = read("switched");
    await pull();
    release();
    await assert.rejects(before, /book_changed/);
    assert.equal(one("SELECT count(*) n FROM book_transactions").n, 0);
    await secondary();
    assert.equal(confirmed("book_transactions").currency, "IRT");
    return;
  }
  if (mode === "ownerChange") {
    const api = lib("sync/rial");
    const switched = read("switched");
    const change = switched["/v1/sync/pull"].events.find((e: any) => e.event_type === "rial_toman_switched").payload;
    const prior = phone.server;
    let first = "";
    phone.server = async (method, path, init) => {
      if (path !== "/v1/sync/rial-toman") return prior(method, path, init);
      assert.equal(method, "POST");
      const body = String(init.body);
      const event = JSON.parse(body);
      assert.deepEqual(event.payload, change);
      assert.ok(lib("event-sig").verifyEventSignature({
        ...event, vault_id: v, device_id: installId, payload_schema: event.schema_version,
        hlc: { pms: event.hlc.physical_ms, l: event.hlc.logical, did: installId },
      }, event.event_sig_b64, event.signer_device_pubkey).valid);
      if (!first) {
        first = body;
        throw new TypeError("lost reply");
      }
      assert.equal(body, first);
      page = switched;
      return { version: switched.web.rial_version };
    };
    const preview = { version: 0, blocks: [], change, phones: [{ status: "unused" }] };
    await assert.rejects(api.saveChange(session, v, preview), /lost reply/);
    assert.ok((await api.pendingChange(session, v)).path.endsWith("&unused=1"));
    await api.saveChange(session, v, null);
    assert.equal(await api.pendingChange(session, v), null);
    assert.equal(current(), "IRT");
    return;
  }
  if (mode === "behind") {
    sql.exec(
      "UPDATE sync_state SET last_pulled_server_seq=1; DELETE FROM entries WHERE is_deleted=0",
    );
  }
  if (mode === "kill") {
    const run = db.runAsync;
    db.runAsync = async (q: string, ...args: unknown[]) => {
      if (q.includes("INSERT INTO sync_state")) process.exit(77);
      return run(q, ...args);
    };
  }
  for (const stage of ["switched", "undo", "again", "reverse"]) {
    if (mode === "long" && stage !== "switched") break;
    page = read(prefix + stage);
    if (mode === "long") assert.equal(page.web.entries.length, 302);
    if (stage === "switched" && mode === "online" && released) {
      await secondary();
      assert.equal(current(), "IRR");
      assert.equal(confirmed("book_transactions").currency, "IRT");
      console.log("mixed before pull");
    }
    if (stage === "switched" && mode === "online" && !released) {
      await assert.rejects(secondary(), /book_changed/);
      assert.equal(confirmed("book_transactions").currency, "IRR");
    }
    await pull();
    const unit = page.web.currency;
    for (const e of page.web.entries) {
      assert.deepEqual(one("SELECT amount_afn,currency,is_deleted FROM entries WHERE id=?", e.id), {
        amount_afn: Number(e.amount_afn),
        currency: e.currency,
        is_deleted: Number(e.is_deleted),
      });
    }
    assert.equal(
      one("SELECT count(*) n FROM entries WHERE vault_id=?", v).n,
      page.web.entries.length,
    );
    assert.equal(one("SELECT currency FROM settlements WHERE vault_id=?", v)?.currency, unit);
    const rel = one("SELECT * FROM relationships WHERE vault_id=?", v);
    assert.equal(rel.default_entry_currency, page.web.people[0].default_entry_currency);
    assert.equal(rel.note, page.web.people[0].note);
    assert.deepEqual(JSON.parse(rel.group_ids), page.web.people[0].group_ids);
    assert.equal(one("SELECT next_due_at FROM customer_reminders").next_due_at, 123);
    assert.equal(current(), unit);
    assert.equal(lib("currency").getCurrentCurrencyCode(), unit);
    await secondary();
    const factor = unit === "IRR" ? 10 : 1;
    const product = confirmed("book_inventory"),
      sale = confirmed("book_transactions"),
      day = confirmed("book_cashbook");
    const slip = JSON.parse(one("SELECT record FROM hawala_journal").record);
    assert.deepEqual(
      [product.currency, sale.currency, day.id.slice(0, 3), slip.currency],
      [unit, unit, unit, unit],
    );
    assert.deepEqual(
      [
        (product.cost_minor * product.opening_milli) / 1000,
        product.price_minor,
        product.sizes[0].price_minor,
        sale.amount_minor,
        sale.bill.paid_minor,
        sale.bill.discount_minor,
        sale.bill.items[0].unit_minor,
        day.opening_minor,
        day.counted_minor,
        slip.amount_minor,
        slip.commission_minor,
        one("SELECT max_collect_minor n FROM customer_credit_limits").n,
      ],
      [30, 60, 2, 130, 130, 10, 70, 1200, 1330, 90, 2, 9000].map((n) => n * factor),
    );
    assert.equal(day.opening_minor + sale.amount_minor, day.counted_minor);
    if (stage === "switched") {
      const plan = JSON.parse(
        one("SELECT value FROM app_meta WHERE key LIKE 'recurring_plan:%'").value,
      );
      assert.equal(plan.paused, !released);
      if (!released) {
        const review = lib("rial-review");
        const change = await review.readRialReview(v);
        assert.ok(change.notice.endsWith(":IRR"));
        await review.dismissRialNotice(v, change.notice);
        assert.equal((await review.readRialReview(v)).notice, null);
      }
      assert.equal(plan.schedule.amountMinor, 12500);
      if (!released)
        await assert.rejects(
          lib("recurring-store").setRecurringPaused(plan.id, false),
          /currency_disabled/,
        );
      if (mode === "form") {
        if (released) {
          await form();
          assert.equal(
            one("SELECT count(*) n FROM entries WHERE currency='IRR' AND is_deleted=0").n,
            1,
          );
        } else {
          await assert.rejects(form(), /book_changed/);
          await lib("vault-router").changeVaultCurrencySettings(v, {
            defaultCurrency: "IRT", enabledCurrencies: ["IRT", "IRR"],
          }, { session });
          assert.ok((await lib("currency").getEnabledCurrencies(v)).includes("IRR"));
          await form();
          assert.equal(one("SELECT amount_afn FROM entries WHERE currency='IRR' AND is_deleted=0").amount_afn, 125);
        }
        return;
      }
    }
  }
}
function suite() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-rial-"));
  try {
    for (const name of [
      "online",
      "behind",
      "offline",
      "push",
      "form",
      "sender",
      "peer",
      "kill",
      "resume",
      ...(released
        ? []
        : [
            "ownerChange",
            "refusedEdit",
            "refusedMove",
            "newCustomer",
            "debtsAfter",
            "cashCount",
            "other",
            "mixed",
            "skippedUndo",
            "absorbed",
            "exportReview",
            "importReview",
            "restoredReview",
            "importRace",
            "restoredRace",
            "importRejected",
            "restoredRejected",
            "importAnswered",
            "restoredAnswered",
            "exportUnsent",
            "importUnsent",
            "restoredUnsent",
            "partial",
            "writerEdit",
            "remoteEdit",
            "writerDelete",
            "remoteDelete",
            "twoRefusals",
            "payments",
            "paymentUndo",
            "tailEdit",
            "tailDelete",
            "late",
            "receipt",
            "conflict",
            "reissue",
            "fraction",
            "twice",
            "damaged",
            "delayed",
            "long",
            "legacy",
            "upgrade",
            "reopen",
          ]),
    ]) {
      if (process.env.KAATA_RIAL_CASES && !process.env.KAATA_RIAL_CASES.split(",").includes(name))
        continue;
      const child = spawnSync(
        process.execPath,
        [
          ...process.execArgv,
          __filename,
          name,
          path.join(
            base,
            name.startsWith("restored")
              ? name.replace("restored", "import")
              : name === "resume"
                ? "kill"
                : ["upgrade", "reopen"].includes(name)
                  ? "legacy"
                  : name,
          ),
        ],
        { encoding: "utf8", timeout: 30000 },
      );
      if (child.status !== (name === "kill" ? 77 : 0)) {
        console.error(name, child.stderr.slice(0, 1000), child.stdout.slice(-350));
        process.exitCode = 1;
      } else
        console.log(
          name,
          "checked",
          child.stdout
            .split("\n")
            .filter((l) => /mixed|peer left/.test(l))
            .join(""),
        );
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}
if (!mode) suite();
else
  exercise()
    .then(() => {
      assert.deepEqual(databaseErrors, []);
      process.exit(0);
    })
    .catch((e) => {
      console.error(e, databaseErrors);
      process.exit(1);
    });
