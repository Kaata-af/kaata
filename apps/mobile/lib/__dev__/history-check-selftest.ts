// Runs on the app schema, including the real event state triggers and writer lock.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database as sql, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

async function exercise(dir: string) {
  const { installId } = await startApp(dir);
  const db = lib("db"),
    tx = lib("db-tx"),
    sweep = lib("projection/sweep").sweepVaultNow;
  const ingest = lib("projection/ingest-row");
  await signIn(randomUUID(), installId);
  await db.createSelfProfile(
    "Shopkeeper",
    "Shop",
    "+93700123456",
    "AFN",
    ["AFN", "USD"],
    "business",
  );
  tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
  const vault = tx.getActiveVaultIdSync();
  const session = await lib("auth").captureCurrentSession();
  const one = (q: string, ...args: unknown[]): any => sql.prepare(q).get(...args);
  await db.createPerson("Alice", null, "0700111222", "AF");
  const user = one("SELECT * FROM users WHERE display_name='Alice'");
  const person = () => db.getPerson(user.id, "AFN");
  await db.createEntry(user.id, "debt", 12.34, "test");
  const original = one("SELECT * FROM entries");
  const ev = one("SELECT * FROM event_log WHERE event_type='entry_created'");
  const wire = {
    event_id: ev.event_id,
    event_type: ev.event_type,
    hlc: { pms: ev.hlc_physical_ms, l: ev.hlc_logical, did: ev.hlc_device_id },
    device_id: ev.device_id,
    account_id: ev.actor_account_id,
    target_id: ev.target_id,
    relationship_id: ev.relationship_id,
    payload: JSON.parse(ev.payload_json),
    schema_version: ev.payload_schema,
    server_seq: 9,
    event_sig_b64: ev.event_sig_b64,
    signer_device_pubkey: ev.signer_device_pubkey,
  };
  const forget = () => {
    sql.prepare("DELETE FROM entries WHERE id=?").run(original.id);
    sql.prepare("DELETE FROM event_log WHERE event_id=?").run(wire.event_id);
  };
  forget();
  const cursor = () => lib("sync/cursor").getLastPulledServerSeq(vault);
  const pull = () => lib("sync/pull").pullEvents(vault, session, { retryPending: true });
  let event: any = { ...wire, hlc: null };
  phone.server = (_, p) =>
    p === "/v1/sync/pull"
      ? { vault_id: vault, events: [event], has_more: false, next_after_server_seq: 9 }
      : undefined;
  await assert.rejects(pull);
  assert.equal(await cursor(), 0);
  event = wire;
  const clock = Date.now;
  try {
    Date.now = () => clock() - 48 * 3600_000;
    sql.prepare("DELETE FROM app_meta WHERE key='hlc_last'").run();
    const handle = await tx.getDb();
    assert.equal(
      await ingest.ingestRowInTx(
        handle,
        ingest.mapPulledWireToEvent(wire, vault),
        Date.now(),
        null,
      ),
      false,
    );
    await pull();
    assert.equal(await cursor(), 9);
    assert.equal((await person()).balance, 12.34);
    assert.ok(JSON.parse(await db.getAppMeta("hlc_last")).pms >= wire.hlc.pms);
    await db.updateEntry(original.id, 20, "test", undefined, "USD");
    assert.equal(
      (await person()).balance,
      0,
      "an edit on the slow phone wins after its observed create",
    );
  } finally {
    Date.now = clock;
  }
  const edit = one("SELECT * FROM event_log WHERE event_type='entry_amended'");
  const setOld = sql.prepare(
    "UPDATE entries SET field_hlcs=?,amount_afn=?,currency=?,current_event_id=?,updated_at=? WHERE id=?",
  );
  const reset = () =>
    sql
      .prepare(
        "UPDATE event_log SET applied_at=NULL,quarantine_reason=NULL,server_acked_at=1 WHERE event_id=?",
      )
      .run(edit.event_id);
  sql.exec("UPDATE event_log SET server_acked_at=1");
  const marker = "vault_restore:" + vault;
  reset();
  const floor = { did: "", pms: edit.hlc_physical_ms + 1, l: 0 };
  setOld.run(
    JSON.stringify({ ...JSON.parse(original.field_hlcs), amount_afn: floor }),
    12.34,
    "AFN",
    ev.event_id,
    floor.pms,
    original.id,
  );
  await db.setAppMeta(marker, "applying");
  assert.equal((await sweep(vault)).pendingApply, true);
  assert.equal((await person()).tab_unsynced, 1, "an uncertain amount floor needs its baseline");
  setOld.run(original.field_hlcs, 12.34, "AFN", ev.event_id, original.updated_at, original.id);
  sql.prepare("DELETE FROM app_meta WHERE key=?").run(marker);
  reset();
  assert.equal((await person()).tab_unsynced, 1, "restart before the resume marker was written");
  sql.exec(
    "CREATE TRIGGER failentry BEFORE UPDATE ON entries BEGIN SELECT raise(abort,'simulated failure'); END",
  );
  assert.equal((await sweep(vault)).pendingApply, true);
  assert.equal((await person()).tab_unsynced, 1);
  assert.equal(await db.getAppMeta(marker), "applying");
  sql.exec("DROP TRIGGER failentry");
  assert.equal((await sweep(vault)).pendingApply, false);
  assert.equal((await person()).balance, 0);
  assert.equal((await person()).tab_unsynced, 0);
  assert.equal(await db.getAppMeta(marker), null);
  assert.ok(databaseErrors.splice(0).every((e) => e.includes("simulated failure")));

  // Force a competing projection on another book while the first user is being seeded.
  reset();
  const second = randomUUID(),
    firstUser = randomUUID(),
    secondUser = randomUUID();
  const snapshot = {
    vault: { ...one("SELECT * FROM vaults WHERE id=?", vault), id: second },
    users: [firstUser, secondUser].map((id) => ({ ...user, id, phone_e164: null })),
    relationships: [],
    entries: [],
    events: [],
    generated_at_ms: clock(),
    snapshot_server_seq: 44,
    hlc_last: wire.hlc,
  };
  const handle = await tx.getDb(),
    run = handle.runAsync;
  let overlap: Promise<unknown> | undefined;
  handle.runAsync = async (query: string, ...values: unknown[]) => {
    const result = await run(query, ...values);
    if (!overlap && /INSERT OR REPLACE INTO users/.test(query)) {
      assert.ok(sql.inTransaction);
      overlap = sweep(vault);
      for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
      assert.ok(sql.inTransaction, "the competing sweep rolled back the seed");
    }
    return result;
  };
  await lib("restore").restoreFromSnapshot(snapshot, {
    session,
    setActiveDefault: false,
    waitForPull: true,
  });
  handle.runAsync = run;
  assert.ok(overlap);
  await overlap;
  assert.equal(one("SELECT count(*) n FROM users WHERE id IN (?,?)", firstUser, secondUser).n, 2);
  assert.ok(one("SELECT 1 FROM vaults WHERE id=?", second));
  assert.deepEqual(databaseErrors, []);

  // A 3.1.1 phone advanced its cursor over this debt. Keep an equal-count,
  // different-ID row on disk to ensure counts alone cannot mask the hole.
  sql.prepare("DELETE FROM event_log WHERE event_id=?").run(edit.event_id);
  forget();
  const otherID = original.id[0] + randomUUID().slice(1);
  await db.createEntry(user.id, "debt", 1, "retained");
  sql.prepare("UPDATE entries SET id=? WHERE note='retained'").run(otherID);
  sql.prepare("DELETE FROM schema_migrations WHERE name='072_check_pulled_history'").run();
  await db.initDb({ installId });
  const key = "history_check_320:" + vault;
  const progress = async () => JSON.parse(await db.getAppMeta(key));
  assert.equal((await progress()).through, 9);
  const ready = async () => db.setAppMeta(key, JSON.stringify({ ...(await progress()), due: 0 }));
  const check = () => lib("sync/history-check").checkPulledHistory(session, [vault]);
  const realFetch = globalThis.fetch;
  const digest = (ids: string[]) => createHash("sha256").update(ids.sort().join(",")).digest("hex");
  const bucket = "e" + original.id[0];
  let offline = true,
    same = false,
    oldServer = true;
  const seen: string[] = [];
  globalThis.fetch = async (url) => {
    const params = new URL(String(url)).searchParams;
    const mode = params.get("mode")!;
    seen.push(mode);
    if (oldServer) return new Response(null, { status: 404 });
    const answer = (value: object) => Response.json({ vault_id: vault, through: 9, ...value });
    if (mode === "summary")
      return answer({
        digests: {
          [bucket]: digest(same ? ["e" + otherID, "e" + original.id] : ["e" + original.id]),
        },
      });
    if (mode === "keys") {
      const resume = params.get("after") === "7";
      return answer({
        keys: resume ? [{ seq: 9, key: "e" + original.id }] : [{ seq: 7, key: "e" + otherID }],
        has_more: !resume,
      });
    }
    if (mode === "events") {
      assert.equal(params.get("seqs"), "9");
      if (offline) throw new TypeError("offline");
      return answer({ events: [wire] });
    }
    throw new Error("unexpected request");
  };
  try {
    await ready();
    await check();
    assert.equal((await progress()).through, 9);
    const delay = (await progress()).due - Date.now();
    assert.ok(delay > 20 * 3600000 && delay <= 27 * 3600000);
    await check();
    assert.deepEqual(seen, ["summary"], "old server backs off without affecting pull");
    oldServer = false;
    seen.length = 0;
    await ready();
    await check();
    assert.equal((await progress()).after, 7);
    await check();
    assert.equal((await progress()).after, 7);
    offline = false;
    await db.initDb({ installId });
    // A genuine envelope from this vault with the requested sequence but a
    // different identity cannot satisfy the index or advance its checkpoint.
    const retained = one("SELECT * FROM event_log WHERE payload_json LIKE '%retained%' AND event_type='entry_created'");
    const validFetch = globalThis.fetch;
    globalThis.fetch = async (url) => new URL(String(url)).searchParams.get("mode") === "events"
      ? Response.json({ vault_id: vault, through: 9, events: [{
          ...wire, event_id: retained.event_id, target_id: retained.target_id,
          payload: JSON.parse(retained.payload_json), event_sig_b64: retained.event_sig_b64,
          hlc: { pms: retained.hlc_physical_ms, l: retained.hlc_logical, did: retained.hlc_device_id },
        }] })
      : validFetch(url);
    await ready();
    await check();
    assert.equal((await progress()).after, 7);
    assert.equal(one("SELECT 1 FROM entries WHERE id=?", original.id), undefined);
    assert.equal(one("SELECT server_acked_at FROM event_log WHERE event_id=?", retained.event_id).server_acked_at, null);
    globalThis.fetch = validFetch;
    // The check steps aside for a pass that is already running, which then applies the row.
    // Let the delayed one of the tally above finish, so that the check does it itself.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await sweep(vault, true);
    await ready();
    await check();
    assert.equal(await progress(), null);
    assert.equal((await person()).balance, 13.34);
    assert.equal(await cursor(), 9);
    await check();
    assert.deepEqual(seen, ["summary", "keys", "keys", "events", "keys", "keys", "events"]);
    // A restored personal ZIP discards the source's cursor. The receiving
    // phone verifies against its own first pull and needs no payloads here.
    await db.setAppMeta(key, JSON.stringify({ through: 0, due: 0 }));
    same = true;
    seen.length = 0;
    await check();
    assert.equal((await progress()).through, 0);
    assert.deepEqual(seen, [], "an audit cannot start at an unfinished portable cursor");
    const fetchAudit = globalThis.fetch;
    globalThis.fetch = realFetch;
    phone.server = (_, path) => path === "/v1/sync/pull"
      ? { vault_id: vault, events: [], has_more: false, next_after_server_seq: 9 } : undefined;
    await pull();
    assert.equal((await progress()).through, 9);
    // A new entry in the same digest partition after freezing the cursor
    // must not cause a healthy book to download that entire partition.
    const laterID = original.id[0] + randomUUID().slice(1);
    sql.prepare(`INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,created_at,updated_at)
      SELECT ?,vault_id,relationship_id,type,amount_afn,created_at,updated_at FROM entries WHERE id=?`)
      .run(laterID, original.id);
    globalThis.fetch = fetchAudit;
    await check();
    sql.prepare("DELETE FROM entries WHERE id=?").run(laterID);
    assert.equal(await progress(), null);
    assert.deepEqual(seen, ["summary"]);
    assert.equal((await person()).balance, 13.34);

    // A snapshot-only 55 AFN row has no create in its log. Interrupt the
    // real ordinary pull after page one. The audit cannot freeze that prefix.
    sql.prepare("DELETE FROM event_log WHERE event_id=?").run(wire.event_id);
    sql.prepare("UPDATE entries SET amount_afn=55 WHERE id=?").run(original.id);
    await lib("sync/cursor").setLastPulledServerSeq(vault, 0);
    await db.setAppMeta(key, JSON.stringify({ through: 0, due: 0 }));
    await db.setAppMeta("portable_pull:" + vault, "1");
    let page = 0;
    let resume!: () => void;
    const delayed = new Promise<void>((resolve) => { resume = resolve; });
    globalThis.fetch = realFetch;
    phone.server = async (_, path) => {
      if (path !== "/v1/sync/pull") return;
      if (++page === 1) return { vault_id: vault, events: [], has_more: true, next_after_server_seq: 1 };
      if (page === 2) throw new TypeError("lost page");
      if (page === 3) await delayed;
      return { vault_id: vault, events: [wire], has_more: false, next_after_server_seq: 9 };
    };
    await assert.rejects(pull);
    assert.equal(await cursor(), 1);
    globalThis.fetch = fetchAudit;
    seen.length = 0;
    await check();
    assert.deepEqual(seen, []);
    assert.equal((await progress()).through, 0);
    assert.equal(await db.getAppMeta("portable_pull:" + vault), "1");
    await db.initDb({ installId });
    globalThis.fetch = realFetch;
    const late = pull();
    for (let i = 0; page < 3 && i < 1000; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(page, 3);
    await pull();
    resume();
    await late;
    assert.equal(await cursor(), 9);
    assert.equal(await db.getAppMeta("portable_pull:" + vault), null);
    assert.equal((await progress()).through, 9);
    assert.equal(one("SELECT amount_afn FROM entries WHERE id=?", original.id).amount_afn, 55);
    sql.prepare("UPDATE entries SET amount_afn=25 WHERE id=?").run(original.id);

    // Simulate a native JSON reader ignoring AbortSignal and a second sweep.
    // Both the session slot and the deadline must survive this failure.
    const schedule = globalThis.setTimeout;
    let fire: (() => void) | undefined;
    let bodies = 0;
    try {
      globalThis.setTimeout = ((callback: () => void, ms: number) => {
        if (ms !== 20_000) return schedule(callback, ms);
        fire = callback;
        return schedule(callback, ms);
      }) as typeof setTimeout;
      globalThis.fetch = async () => ({
        ok: true, status: 200, json: () => { bodies++; return new Promise(() => {}); },
      }) as unknown as Response;
      const pending = check();
      for (let i = 0; !fire && i < 1000; i++) await new Promise((resolve) => setImmediate(resolve));
      assert.ok(fire, "history request must have a deadline");
      await check();
      assert.equal(bodies, 1);
      fire();
      await pending;
      assert.ok((await progress()).due > Date.now());
    } finally {
      globalThis.setTimeout = schedule;
    }
    await ready();
    globalThis.fetch = async () => new Response(null, { status: 204 });
    await check();
    assert.ok((await progress()).due > Date.now() + 20 * 3600000);
  } finally {
    globalThis.fetch = realFetch;
  }
  // A clock ahead of the server's 48-hour limit must not burn the write.
  // Let server time catch up, then verify that the identical event retries.
  sql.prepare("UPDATE event_log SET server_acked_at=1 WHERE vault_id=? AND server_acked_at IS NULL").run(vault);
  try {
    Date.now = () => clock() + 72 * 3600_000;
    await db.createEntry(user.id, "debt", 5, "fast phone");
  } finally {
    Date.now = clock;
  }
  const fast = () => one("SELECT * FROM event_log WHERE vault_id=? AND payload_json LIKE '%fast phone%'", vault);
  const signed = fast();
  assert.ok(signed.hlc_physical_ms > Date.now() + 48 * 3600_000);
  assert.ok(signed.event_sig_b64);
  let caughtUp = false;
  const attempts: unknown[] = [];
  phone.server = (_, path, request) => {
    if (path === "/v1/sync/capabilities") return { multi_currency: true };
    if (path !== "/v1/sync/push") return undefined;
    const { events } = JSON.parse(String(request.body));
    assert.equal(events.length, 1);
    assert.equal(events[0].event_id, signed.event_id);
    attempts.push(events[0]);
    return caughtUp
      ? { accepted: [{ event_id: signed.event_id, server_seq: 10 }] }
      : { rejected: [{ event_id: signed.event_id, reason: "future_hlc" }] };
  };
  const push = () => lib("sync/push").pushEvents(vault);
  await push();
  assert.equal((await person()).balance, 31);
  assert.equal(fast().last_reject_reason, "future_hlc");
  assert.equal(fast().rejected_at, null);
  assert.equal(fast().server_acked_at, null);
  caughtUp = true;
  await push();
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.ok(fast().server_acked_at);
  // Projected replacement, live original, and a key page ending between
  // the two signed move envelopes. A partial response must insert nothing.
  const source = await db.createPerson("Source", null, null);
  const target = await db.createPerson("Target", null, null);
  const live = await db.createEntry(source.id, "debt", 5.19, "moving");
  const before = one("SELECT * FROM entries WHERE id=?", live);
  sql.exec("UPDATE event_log SET server_acked_at=1");
  phone.server = () => undefined;
  const moved = await lib("entry-corrections").moveEntryToPerson(live, target.id);
  assert.ok(moved.ok);
  const rows = sql.prepare(
    "SELECT * FROM event_log WHERE json_extract(payload_json,'$.entry_move_id')=? ORDER BY event_type DESC",
  ).all(moved.moveId) as any[];
  assert.equal(rows.length, 2);
  const pair = rows.map((row, i) => ({
    ...wire, event_id: row.event_id, event_type: row.event_type, target_id: row.target_id,
    relationship_id: row.relationship_id, account_id: row.actor_account_id,
    event_sig_b64: row.event_sig_b64, signer_device_pubkey: row.signer_device_pubkey,
    hlc: { pms: row.hlc_physical_ms, l: row.hlc_logical, did: row.hlc_device_id },
    payload: JSON.parse(row.payload_json), server_seq: 8 + i,
  }));
  const group = pair.map((w) => ({ key: "i" + w.event_id, seq: w.server_seq }));
  sql.prepare("DELETE FROM event_log WHERE event_id IN (?,?)").run(pair[0].event_id, pair[1].event_id);
  sql.prepare("UPDATE entries SET amount_afn=7.5 WHERE id=?").run(moved.entryId);
  sql.prepare("UPDATE entries SET is_deleted=0,deleted_at=NULL,current_event_id=?,updated_at=? WHERE id=?")
    .run(before.current_event_id, before.updated_at, live);
  const buckets = [...new Set(group.map((k) => k.key.slice(0, 2)))];
  await db.setAppMeta(key, JSON.stringify({ through: 9, due: 0, buckets }));
  let partial = true;
  const fetched: string[] = [];
  globalThis.fetch = async (url) => {
    const params = new URL(String(url)).searchParams;
    const answer = (data: object) => Response.json({ vault_id: vault, through: 9, ...data });
    if (params.get("mode") === "keys") {
      const i = params.get("after") === "8" ? 1 : 0;
      return answer({ keys: [{ ...group[i], group }], has_more: i === 0 });
    }
    fetched.push(params.get("seqs")!);
    return answer({ events: partial ? pair.slice(0, 1) : pair });
  };
  try {
    await check();
    assert.equal((await progress()).after, undefined);
    assert.equal(one("SELECT 1 FROM event_log WHERE event_id=?", moved.moveId), undefined);
    assert.equal(one("SELECT is_deleted FROM entries WHERE id=?", live).is_deleted, 0);
    partial = false;
    await ready();
    await db.initDb({ installId });
    await check();
    assert.equal((await progress()).after, 8);
    // The audit can yield projection to the ordinary sweep started by initDb.
    await sweep(vault, true);
    assert.equal(one("SELECT is_deleted FROM entries WHERE id=?", live).is_deleted, 1);
    assert.equal(one("SELECT amount_afn FROM entries WHERE id=?", moved.entryId).amount_afn, 7.5);
    await check();
    assert.equal(await progress(), null);
    assert.deepEqual(fetched, ["8,9", "8,9"]);
    assert.equal((await sweep(vault)).pendingApply, false);

    const { checkedEvents, insertHistory, historyBatch } = lib("sync/history-batch");
    const ninetyNine = Array.from({ length: 99 }, (_, i) => ({ key: "i" + randomUUID(), seq: 1 + i }));
    const last = group.map((g, i) => ({ ...g, seq: 100 + i }));
    assert.equal(historyBatch([...ninetyNine, { ...last[0], group: last }], 101).consumed, 99,
      "two signed envelopes never share the last slot of a batch");

    // The check may find a missing create and commit it to the durable
    // queue just before another writer restores the edited projection.
    const checkpoint = JSON.stringify({ through: 9, due: 0 });
    await db.setAppMeta(key, checkpoint);
    sql.prepare("CREATE TEMP TABLE edited AS SELECT * FROM entries WHERE id=?").run(original.id);
    forget();
    const recovered = checkedEvents(vault, [{ seq: 9, key: "e" + original.id }], [wire]);
    await db.setAppMeta(marker, "downloading");
    await assert.rejects(insertHistory(vault, key, checkpoint, recovered), /history_deferred/);
    assert.equal(one("SELECT 1 FROM event_log WHERE event_id=?", wire.event_id), undefined);
    // The tally moved above has a debounced sweep of its own. It may release this marker,
    // so let it finish first.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await sweep(vault, true);
    await db.setAppMeta(marker, "applying");
    await insertHistory(vault, key, checkpoint, recovered);
    sql.exec("INSERT INTO entries SELECT * FROM edited; DROP TABLE edited");
    await db.initDb({ installId });
    await sweep(vault, true);
    assert.equal(await db.getAppMeta(marker), "applying");
    assert.equal(one("SELECT amount_afn FROM entries WHERE id=?", original.id).amount_afn, 25);
    assert.equal(await db.getAppMeta("history_add:" + wire.event_id), null);
    await sweep(vault);
    assert.equal(await db.getAppMeta(marker), null);

    const posting = (kind: "transfer" | "hawala", n: number) => {
      const transfer = randomUUID(), change = randomUUID(), hawala = randomUUID();
      const batch = Array.from({ length: n }, (_, i) => {
        const id = randomUUID();
        return {
          ...wire, event_id: randomUUID(), target_id: id, server_seq: i + 1,
          payload: { ...wire.payload, entry_id: id, ...(kind === "transfer"
            ? { transfer_id: transfer, transfer_side: i ? "to" : "from" }
            : { hawala_id: hawala, hawala_change_id: change, hawala_change_count: n }) },
        };
      });
      const keys = batch.map((w) => ({ key: "i" + w.event_id, seq: w.server_seq }));
      assert.throws(() => checkedEvents(vault, keys.slice(1), batch.slice(1)), /incomplete_history/);
      assert.equal(checkedEvents(vault, keys, batch).length, n);
      assert.throws(() => checkedEvents(vault, keys, [...batch.slice(0, -1), wire]), /history_changed/);
    };
    posting("transfer", 2);
    posting("hawala", 4);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal((await person()).balance, 31);
  assert.deepEqual(databaseErrors, []);

  // Pause a real history comparison and then the second of three signed
  // postings. A pull must reach HTTP and local session work must run
  // before either read is released. No deadline-based latency assertions.
  const gate = () => {
    let open!: () => void;
    const wait = new Promise<void>((resolve) => { open = resolve; });
    return { wait, open };
  };
  const bounded = async (work: Promise<unknown>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("history blocked ordinary work")), 5000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  };
  const debts = [];
  for (let i = 0; i < 4; i++) {
    const id = await db.createEntry(user.id, "debt", i + 1, "priority " + i);
    const e = one("SELECT * FROM event_log WHERE target_id=? AND event_type='entry_created'", id);
    debts.push({
      ...wire, target_id: id, event_id: e.event_id, server_seq: i + 1,
      event_sig_b64: e.event_sig_b64, signer_device_pubkey: e.signer_device_pubkey,
      hlc: { pms: e.hlc_physical_ms, l: e.hlc_logical, did: e.hlc_device_id },
      payload: JSON.parse(e.payload_json),
    });
  }
  // Let the app's own debounced sweeps for those local writes complete.
  await new Promise((resolve) => setTimeout(resolve, 150));
  await sweep(vault);
  const page = debts.slice(0, 3), unrelated = debts[3];
  for (const debt of debts) sql.prepare("DELETE FROM entries WHERE id=?").run(debt.target_id);
  for (const debt of page) sql.prepare("DELETE FROM event_log WHERE event_id=?").run(debt.event_id);
  sql.prepare("UPDATE event_log SET applied_at=NULL,server_acked_at=1 WHERE event_id=?").run(unrelated.event_id);
  const due = { through: 9, due: 0 };
  const keys = page.map((e) => ({ key: "e" + e.target_id, seq: e.server_seq }));
  const partitions = [...new Set(keys.map((e) => e.key.slice(0, 2)))];
  const read = handle.getAllAsync;
  const reached = gate(), releasePull = gate(), compared = gate(), releaseDigest = gate();
  const reading = gate(), releasePosting = gate();
  let reads = 0;
  const applied = (e: typeof wire) =>
    one("SELECT applied_at FROM event_log WHERE event_id=?", e.event_id)?.applied_at;
  try {
    await db.setAppMeta(key, JSON.stringify(due));
    phone.server = async (_, path) => {
      if (path !== "/v1/sync/pull") return;
      reached.open();
      await releasePull.wait;
      return { vault_id: vault, events: [], has_more: false, next_after_server_seq: 9 };
    };
    globalThis.fetch = async (url, init) => {
      const request = new URL(String(url));
      if (request.pathname !== "/v1/sync/history-check") return realFetch(url, init);
      const mode = request.searchParams.get("mode");
      return Response.json({ vault_id: vault, through: 9, ...(mode === "summary"
        ? { digests: Object.fromEntries(partitions.map((b) => [b, "0".repeat(64)])) }
        : mode === "keys" ? { keys, has_more: false } : { events: page }) });
    };
    handle.getAllAsync = async (query: string, ...args: unknown[]) => {
      if (query.includes("group_concat(k,")) {
        compared.open();
        await releaseDigest.wait;
      }
      if (query.includes("ORDER BY hlc_physical_ms ASC")) {
        assert.equal(args.length, 2, "only this posting may be read");
        if (++reads === 2) {
          reading.open();
          await releasePosting.wait;
        }
      }
      return read.call(handle, query, ...args);
    };
    const repair = check();
    const localWork = () => lib("auth").applyForCurrentSession(session, async () => {});
    await bounded(compared.wait);
    await bounded(localWork());
    releaseDigest.open();
    await bounded(reading.wait);
    assert.ok(applied(page[0]));
    assert.equal(applied(page[1]), null);
    assert.equal(applied(page[2]), null);
    assert.equal(applied(unrelated), null);
    assert.equal(await progress(), null, "the full page is durable before optional replay");
    assert.equal(lib("projection").applyEventMutex.busy, false);
    assert.equal(lib("projection/sweep").sweepMutex.busy, false);
    const download = pull();
    await bounded(Promise.all([reached.wait, localWork()]));
    releasePosting.open();
    await bounded(repair);
    assert.equal(reads, 2, "yield to the in-flight pull before starting another posting");
    assert.equal(applied(page[1]), null);
    assert.equal(applied(page[2]), null);
    handle.getAllAsync = read;
    releasePull.open();
    await bounded(download);
    for (const debt of debts) assert.ok(applied(debt), "ordinary sweep drains the durable queue");
    assert.equal((await person()).balance, 41);
  } finally {
    releaseDigest.open();
    releasePosting.open();
    releasePull.open();
    handle.getAllAsync = read;
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(databaseErrors, []);
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-history-"));
exercise(folder)
  .then(() => {
    console.log(
      "PASS durable pull, clock drift, waiting edits, concurrent snapshot, resumable upgrade and backup verification",
    );
  })
  .catch((error) => {
    console.error(error, databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    if (sql?.open) sql.close();
    fs.rmSync(folder, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
