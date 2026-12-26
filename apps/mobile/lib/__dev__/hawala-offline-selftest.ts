// Hawalas recorded without internet: the real outbox, journal, cash book, clock
// and entry projection on SQLite, against a server that keeps the rules of
// internal/sync/hawala.go. Only keys, session and transport are fixtures.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { hawalaCopy } from "../hawala-copy";
import {
  hawalaInputOf,
  sameHawalaInput,
  type HawalaInput,
  type HawalaRecord,
} from "../hawala-model";
import { repeatedHawalaNumbers, usualHawalaNumbering } from "../hawala-numbering";
import * as grants from "../transaction-access";
import { transactionDay, transactionTime } from "../transaction-view";
import { Mutex } from "../util/mutex";
import { compileUI } from "./ui-fixture";

const DAY = 86_400_000;
const vault = randomUUID(),
  owner = randomUUID();
const people = ["Karim", "Nadia"].map((name) => ({
  id: randomUUID(),
  relationshipId: randomUUID(),
  name,
  phone: "",
}));

/** The server's own ledger, shared by every phone in a test. */
function server() {
  const saved = new Map<string, { record: HawalaRecord; events: any[] }>();
  let revision = 0;
  const state = {
    // offline: never arrives. lost: saved, but the answer never comes back.
    // portal: a login page of a network answers instead.
    line: "ok" as "ok" | "offline" | "lost" | "portal" | "down",
    refuse: null as string | null,
    forbid: null as string | null,
    posts: [] as { body: string; answer: any }[],
    before: null as null | (() => void | Promise<void>),
    saved,
    put(input: HawalaInput, change: Partial<HawalaRecord> = {}) {
      const record = { ...hawalaInputOf(input), revision: ++revision, ...change };
      saved.set(input.id, { record, events: saved.get(input.id)?.events ?? [] });
      return record;
    },
    fetch: async (url: string, init: RequestInit) => {
      if (state.line === "offline") throw new TypeError("Network request failed");
      if (state.line === "portal")
        return new Response("<html>Sign in to the hotel</html>", { status: 200 });
      if (state.line === "down") return Response.json({ error: "busy" }, { status: 503 });
      if (init.method === "GET") {
        if (url.endsWith("/hawala-settings")) return Response.json({ revision: 0 });
        const after = Number(url.split("after=")[1]);
        const rows = [...saved.values()]
          .map((row) => row.record)
          .filter((row) => row.revision > after)
          .sort((a, b) => a.revision - b.revision);
        // Two at a time, so that a journal arrives in parts.
        return Response.json({ records: rows.slice(0, 2), has_more: rows.length > 2 });
      }
      await state.before?.();
      const body = String(init.body);
      const answer = state.post(JSON.parse(body));
      state.posts.push({ body, answer });
      if ((state.line as string) === "lost") throw new TypeError("Network request failed");
      return Response.json(answer.data, { status: answer.status });
    },
    post(body: any): { status: number; data: any } {
      const { hawala, events, offline, ...rest } = body;
      assert.deepEqual(Object.keys(rest).sort(), ["device_id", "vault_id"]);
      const ids = events.map((event: any) => event.event_id);
      const old = saved.get(hawala.id);
      if (old)
        return sameHawalaInput(old.record, hawala) &&
          JSON.stringify(old.events) === JSON.stringify(events)
          ? { status: 200, data: { hawala: old.record, duplicates: ids } }
          : { status: 409, data: { error_code: "hawala_conflict" } };
      if (state.forbid) return { status: 403, data: { error_code: state.forbid } };
      if (state.refuse) return { status: 200, data: { rejected: [{ reason: state.refuse }] } };
      const taken = [...saved.values()].some(
        ({ record }) => record.number === hawala.number && record.direction === hawala.direction,
      );
      if (taken && !offline) return { status: 409, data: { error_code: "hawala_number_taken" } };
      const record = state.put(hawala);
      saved.get(hawala.id)!.events = events;
      return { status: 200, data: { hawala: record, accepted: events } };
    },
  };
  return state;
}

const source = readFileSync(require.resolve("../db"), "utf8");
function phone(
  net: ReturnType<typeof server>,
  { account = owner, role = "owner" as string | null } = {},
) {
  const sql = new DatabaseSync(":memory:");
  for (const table of [
    "book_cashbook",
    "book_hawala_cash",
    "book_transactions",
    "book_inventory",
    "tally_media_outbox",
  ])
    sql.exec(source.match(new RegExp("CREATE TABLE IF NOT EXISTS " + table + " [^`]+"))![0]);
  for (const migration of ["068", "069"])
    sql.exec(
      source.match(new RegExp("async function runMigration" + migration + "[^`]+`([^`]+)`"))![1],
    );
  sql.exec(`CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT,legacy_currency TEXT);
 CREATE TABLE users(id TEXT PRIMARY KEY,display_name TEXT);
 CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
 CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn NUMERIC,currency TEXT,original_currency TEXT,created_at INTEGER,updated_at INTEGER,note TEXT,proposed_by_user_id TEXT,current_event_id TEXT,is_deleted INTEGER,is_settled INTEGER,accepted_at INTEGER,disputed_at INTEGER,disputed_reason TEXT,settled_at INTEGER,deleted_at INTEGER,field_hlcs TEXT,transfer_id TEXT,transfer_side TEXT,receipt_method TEXT,hawala_id TEXT);
 CREATE TABLE event_log(event_id TEXT,vault_id TEXT,target_id TEXT,relationship_id TEXT,event_type TEXT,server_acked_at INTEGER,rejected_at INTEGER,tombstone_reason TEXT);
 CREATE TABLE settlements(vault_id TEXT,relationship_id TEXT,currency TEXT,settled_at_ms INTEGER);
 CREATE TABLE tab_failed_ops(vault_id TEXT,id TEXT,op TEXT);
 CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,last_synced_at INTEGER,last_error TEXT,history_order TEXT,closed_at INTEGER,linked_at INTEGER);
 CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT,kind TEXT,status TEXT,local_pending INTEGER DEFAULT 0,local_action_pending INTEGER DEFAULT 0,direction TEXT,occurred_at INTEGER,amount_minor INTEGER,receipt_method TEXT,voided_by_entry_id TEXT,removal_state TEXT);`);
  sql.prepare("INSERT INTO vaults VALUES(?,'AFN','AFN')").run(vault);
  for (const person of people) {
    sql.prepare("INSERT INTO users VALUES(?,?)").run(person.id, person.name);
    sql
      .prepare("INSERT INTO relationships VALUES(?,?,?,NULL)")
      .run(person.relationshipId, vault, person.id);
  }
  const db = {
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) =>
      sql.prepare(q).get(...args) ?? null,
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args),
    runAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).run(...args),
    withTransactionAsync: async (run: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await run();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const session = { accountId: account, jwt: "token", bindingVersion: 1 };
  const state = { role, hard: false, signs: true, ledger: 0, ahead: 0, device: randomUUID() };
  const guard = async (s: unknown, work: () => Promise<unknown>) => {
    assert.equal(s, session);
    return work();
  };
  const FakeDate = class extends Date {
    static now() {
      return Date.now() + state.ahead;
    }
  };
  const balances = () => {
    const sums = sql
      .prepare(
        `SELECT relationship_id AS id, SUM(CASE type WHEN 'debt' THEN amount_afn ELSE -amount_afn END) AS balance
         FROM entries WHERE is_deleted=0 AND deleted_at IS NULL GROUP BY relationship_id`,
      )
      .all() as { id: string; balance: number }[];
    return people.map((p) => sums.find((sum) => sum.id === p.relationshipId)?.balance ?? 0);
  };
  const hlc = require("../hlc");
  const scope = require("../currency-scope");
  const meta = (key: string) =>
    (sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value as string) ?? null;
  const common = {
    "expo-crypto": { randomUUID },
    "./auth": {
      SessionChangedError: class extends Error {},
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./db-tx": {
      getInstallIdSync: () => state.device,
      getDb: async () => db,
      getActiveVaultIdSyncMaybe: () => vault,
      isLimitedVault: () => false,
      getAppMetaInTx: async (_: unknown, key: string) => meta(key),
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
    "./currency": { getEnabledCurrencies: async () => ["AFN", "USD"] },
    "./currency-scope": scope,
    "./hlc": hlc,
    "./money": require("../money"),
    "./hawala-model": require("../hawala-model"),
    "./hawala-numbering": require("../hawala-numbering"),
    "./transaction-access": grants,
    "./transaction-model": require("../transaction-model"),
    "./inventory-access": require("../inventory-access"),
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./pro": { hasGold: () => false },
    "./ledger-events": { emitLedgerApplied: () => state.ledger++ },
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => state.role },
    "./util/mutex": { Mutex },
    "./event-sig": {
      signEvent: async (event: any) => {
        assert.equal(event.vault_id, vault);
        assert.equal(event.actor_account_id, account);
        return "signature:" + event.event_id;
      },
    },
    "./mesh/device-key": {
      getDeviceSigner: async () => {
        if (!state.signs) throw new Error("Device key unavailable");
        return { pubkey_b64: "public", sign: async () => "" };
      },
    },
  };
  const entries = compileUI("../projection/entries", {
    "./field-hlc": compileUI("../projection/field-hlc", {
      "../hlc": hlc,
      "../db": { FIELD_HLC_INIT: { pms: 0, l: 0, did: "" } },
    }),
    "./errors": require("../projection/errors"),
    "../entry-date": require("../entry-date"),
    "../currency-scope": scope,
    "../money": require("../money"),
    "../hlc": hlc,
    "../receipt-method": require("../receipt-method"),
  });
  const queue = compileUI("../hawala-queue", {
    ...common,
    "./projection/entries": entries,
  }) as typeof import("../hawala-queue");
  const store = compileUI("../transaction-store", {
    ...common,
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./vault-roles": require("../vault-roles"),
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
    "./hawala-queue": queue,
  }) as typeof import("../transaction-store");
  const client = compileUI(
    "../hawalas",
    {
      ...common,
      "./api": { getBackendUrl: async () => "https://test.invalid" },
      "./credit-limits": { creditWarning: async () => false },
      "./currency-sync": { currencyRequestHeaders: async () => ({}) },
      "./transaction-store": store,
      "./transfers": {
        readTransferAccounts: async () => ({
          canCreate: true,
          accounts: people.map((person, i) => ({ ...person, balances: { AFN: balances()[i] } })),
        }),
      },
    },
    { fetch: net.fetch, Date: FakeDate },
  ) as typeof import("../hawalas");
  const sync = compileUI(
    "../hawala-sync",
    {
      ...common,
      "./credit-admission": { hardLimitApplies: async () => state.hard },
      "./hawala-queue": queue,
      "./hawalas": client,
      "./transaction-store": store,
      "./transaction-sync": { notifyTransactions: () => {} },
      "./sync/push": {
        pushEvents: async () => {
          if (net.line === "ok") sql.exec("UPDATE event_log SET server_acked_at=1");
        },
      },
    },
    // Four seconds of patience pass in a few milliseconds here.
    {
      Date: FakeDate,
      setTimeout: (work: () => void, ms: number) => setTimeout(work, ms / 100),
      clearTimeout,
    },
  ) as typeof import("../hawala-sync");
  const cash = compileUI("../cash-book-store", {
    ...common,
    "./cash-book-model": require("../cash-book-model"),
    "./cash-count": require("../cash-count"),
    "./transaction-store": store,
    "./hawala-queue": queue,
    "./db": { listLedgerCurrencies: async () => ["AFN"] },
    "./tabs/history": require("../tabs/history"),
    "./tally-date-filter": require("../tally-date-filter"),
    "./transaction-view": require("../transaction-view"),
  }) as typeof import("../cash-book-store");
  const rows = async () => (await sync.readJournal(session, vault)).rows;
  return {
    sql,
    state,
    session,
    sync,
    store,
    queue,
    client,
    balances,
    rows,
    meta,
    db: db as any,
    row: async (id: string) => (await rows()).find((row) => row.id === id),
    outbox: () =>
      sql.prepare("SELECT * FROM hawala_outbox ORDER BY created_at,rowid").all() as any[],
    run: (options?: Parameters<typeof sync.syncHawalas>[2]) =>
      sync.syncHawalas(session, vault, options),
    // Opening the app tries at once what was waiting for a pause.
    again: async () => {
      sync.retryHawalas();
      return sync.syncHawalas(session, vault);
    },
    record: async (input: HawalaInput, replaces?: import("../hawala-queue").HawalaRow) =>
      sync.recordHawala(
        session,
        vault,
        await client.reviewHawala(session, vault, input, undefined, replaces),
      ),
    drawer: async (at = Date.now()) => {
      const { day, rows } = await cash.readCashBook(session, vault, "AFN", transactionDay(at));
      return { expected: day.expected, rows: rows.length };
    },
    // The ledger's own sync brings the signed entries.
    pullLedger: async () => {
      for (const { events } of net.saved.values())
        for (const event of events)
          await entries.applyEntryCreated(db, {
            ...event,
            vault_id: vault,
            hlc: { pms: event.hlc.physical_ms, l: event.hlc.logical, did: event.hlc.device_id },
            origin: "remote",
          });
    },
    markers: () =>
      sql
        .prepare(
          "SELECT COUNT(*) AS n FROM entries WHERE json_extract(field_hlcs,'$.hawala_pending') IS NOT NULL",
        )
        .get()!.n,
  };
}

let numbers = 100;
const hawala = (change: Partial<HawalaInput> = {}): HawalaInput => ({
  id: randomUUID(),
  number: String(++numbers),
  direction: "sent",
  origin: "Kabul",
  destination: "Herat",
  district: "",
  sender: {
    name: "Karim",
    phone: "",
    relationship_id: people[0].relationshipId,
    settlement: "ledger",
  },
  recipient: { name: "Ahmad", phone: "", settlement: "cash" },
  currency: "AFN",
  amount_minor: 100_00,
  occurred_at_ms: Date.now(),
  ...change,
});
const toNadia = {
  name: "Nadia",
  phone: "",
  relationship_id: people[1].relationshipId,
  settlement: "ledger" as const,
};
const last = <T>(list: T[]) => list[list.length - 1];

async function saveOnline() {
  const net = server(),
    p = phone(net);
  const saved = await p.record(hawala());
  assert.equal(saved.unsent, undefined);
  assert.equal(saved.revision, 1);
  assert.equal(p.outbox().length, 0);
  assert.equal(p.markers(), 0);
  assert.deepEqual(p.balances(), [100, 0], "The amount counts before the ledger arrives");
  assert.deepEqual(await p.drawer(), { expected: -10000n, rows: 1 });
  await p.pullLedger();
  assert.deepEqual(p.balances(), [100, 0], "The signed entry replaces the one from this phone");
  assert.equal(
    JSON.parse(net.posts[0].body).offline,
    undefined,
    "A form can still change a number",
  );
}

async function saveOffline() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const both = hawala({ recipient: toNadia });
  const waiting = await p.record(both);
  assert.deepEqual(waiting.unsent, { status: "waiting", reason: null, deferred: false });
  const cash = await p.record(hawala({ sender: { name: "A", phone: "" } }));
  assert.equal(cash.revision, waiting.revision + 1);
  assert.deepEqual(p.balances(), [100, -100]);
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 2 });
  assert.equal(p.outbox()[0].request, null, "Nothing is signed before it can be sent");
  assert.equal((await p.sync.readJournal(p.session, vault)).complete, false);
  await assert.rejects(p.record(hawala({ number: both.number })), { code: "duplicate" });
  // Nothing may settle or share these accounts meanwhile.
  for (const person of people)
    await assert.rejects(p.queue.assertNoUnsentHawala(p.db, vault, person.relationshipId), {
      name: "UnsentHawalaError",
    });

  net.line = "ok";
  await p.run();
  assert.equal(net.posts.length, 2);
  assert.ok(net.posts.every(({ body }) => JSON.parse(body).offline === true));
  assert.equal(p.outbox().length, 0);
  assert.equal((await p.row(both.id))!.unsent, undefined);
  assert.deepEqual(p.balances(), [100, -100]);
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 2 });
  await p.queue.assertNoUnsentHawala(p.db, vault, people[0].relationshipId);
  await p.pullLedger();
  assert.deepEqual(p.balances(), [100, -100]);
  assert.ok((await p.sync.readJournal(p.session, vault)).complete);
}

async function lostAnswer() {
  const net = server(),
    p = phone(net);
  net.line = "lost";
  const input = hawala();
  const row = await p.record(input);
  assert.equal(row.unsent?.status, "waiting");
  assert.equal(net.saved.size, 1);
  const [first] = p.outbox();
  assert.equal(first.status, "uncertain");
  assert.ok(first.request);
  await assert.rejects(p.sync.removeHawala(p.session, vault, input.id), { code: "stale" });
  await assert.rejects(p.record(hawala(), { ...row }), { code: "stale" });
  // The journal shows that it was saved. No second request leaves.
  net.line = "ok";
  await p.again();
  assert.equal(net.posts.length, 1);
  assert.equal(p.outbox().length, 0);
  assert.deepEqual(p.balances(), [100, 0]);
  assert.deepEqual(await p.drawer(), { expected: -10000n, rows: 1 });

  // The journal cannot be read first here, so the same request goes again.
  const again = hawala();
  net.line = "offline";
  await p.record(again);
  net.before = () => {
    net.line = "lost";
  };
  net.line = "ok";
  await p.again();
  net.before = null;
  const [kept] = p.outbox();
  assert.equal(kept.status, "uncertain");
  const { record, events } = net.saved.get(again.id)!;
  net.saved.delete(again.id);
  net.line = "ok";
  await p.again();
  assert.equal(
    last(net.posts).body,
    net.posts.at(-2)!.body,
    "An unanswered request stays the same",
  );
  assert.equal(net.saved.get(again.id)!.events.length, events.length);
  assert.ok(record.revision < net.saved.get(again.id)!.record.revision);
  assert.equal(p.outbox().length, 0);
}

async function answersThatProveNothing() {
  const net = server(),
    p = phone(net);
  for (const line of ["portal", "down"] as const) {
    net.line = "ok";
    net.before = () => {
      net.line = line;
      net.before = null;
      throw new TypeError("Network request failed");
    };
    const input = hawala({ sender: { name: "A", phone: "" } });
    assert.equal((await p.record(input)).unsent?.status, "waiting");
    await p.again().catch(() => {});
    assert.equal((await p.row(input.id))!.unsent?.status, "uncertain", line);
    net.line = "ok";
    await p.again();
    assert.equal((await p.row(input.id))!.unsent, undefined);
  }
}

async function refusals() {
  const net = server(),
    p = phone(net);
  net.refuse = "credit_limit_exceeded";
  const input = hawala();
  await assert.rejects(p.record(input), { code: "credit" });
  assert.equal(p.outbox().length, 0, "The form keeps what was typed");
  assert.deepEqual(p.balances(), [0, 0]);
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 0 });

  net.line = "offline";
  await p.record(input);
  assert.deepEqual(p.balances(), [100, 0]);
  net.line = "ok";
  await p.again();
  const row = (await p.row(input.id))!;
  assert.deepEqual(row.unsent, {
    status: "refused",
    reason: "credit_limit_exceeded",
    deferred: false,
  });
  assert.deepEqual(p.balances(), [0, 0], "A refused hawala leaves the balances");
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 0 });
  assert.equal(p.outbox()[0].request, null);
  const tries = net.posts.length;
  await p.again();
  assert.equal(net.posts.length, tries, "What was refused doesn't go again by itself");

  // Recorded again under a new id, with the number of the slip.
  net.refuse = null;
  const second = await p.record({ ...input, id: randomUUID(), amount_minor: 50_00 }, row);
  assert.equal(second.unsent, undefined);
  assert.equal(second.number, input.number);
  assert.equal((await p.rows()).length, 1);
  assert.deepEqual(p.balances(), [50, 0]);
  net.line = "offline";
  const third = await p.record(hawala());
  assert.deepEqual(p.balances(), [150, 0]);
  await p.sync.removeHawala(p.session, vault, third.id);
  assert.deepEqual(p.balances(), [50, 0]);
  assert.equal(p.outbox().length, 0);

  // The review of a change doesn't count the old amounts.
  const wrong = await p.record(hawala({ amount_minor: 900_00 }));
  const review = await p.client.reviewHawala(
    p.session,
    vault,
    { ...hawala(), id: randomUUID() },
    undefined,
    wrong,
  );
  assert.equal(review.parties[0].balance, 50);
  const right = await p.sync.recordHawala(p.session, vault, review);
  assert.ok(right.unsent);
  assert.deepEqual(p.balances(), [150, 0]);
}

async function twoPhones() {
  const net = server(),
    p = phone(net),
    other = phone(net);
  net.line = "offline";
  const mine = hawala({ number: "58", sender: { name: "A", phone: "" } });
  const theirs = { ...mine, id: randomUUID() };
  await p.record(mine);
  await other.record(theirs);
  net.line = "ok";
  await p.again();
  await other.again();
  const rows = await other.rows();
  assert.equal(rows.length, 2, "Both slips are printed, so both stay");
  assert.equal(repeatedHawalaNumbers(rows, usualHawalaNumbering).size, 2);
  const fixed = rows.map((row, i) => (i ? row : { ...row, cancelled: true }));
  assert.equal(repeatedHawalaNumbers(fixed, usualHawalaNumbering).size, 0);
  // With internet the form learns it at once.
  const third = phone(net);
  await assert.rejects(third.record({ ...mine, id: randomUUID() }), { code: "duplicate" });
  assert.equal(third.outbox().length, 0);
  await third.run();
  assert.equal((await third.rows()).length, 2);
}

async function slowAnswer() {
  const net = server(),
    p = phone(net);
  // Somebody else has the number, and the form closes before the answer.
  net.put(hawala({ number: "70", sender: { name: "A", phone: "" } }));
  await p.run();
  net.put(hawala({ number: "71", sender: { name: "A", phone: "" } }));
  let answer!: () => void;
  const waits = new Promise<void>((resolve) => (answer = resolve));
  net.before = () => waits;
  // The download brings 71 as well, so the clash is made after it.
  const input = hawala({ number: "72" });
  const row = await p.record(input);
  assert.equal(row.unsent?.status, "waiting");
  net.put(hawala({ number: "72", sender: { name: "A", phone: "" } }));
  net.before = null;
  answer();
  await p.again();
  assert.deepEqual(
    net.posts.map((post) => [post.answer.status, !!JSON.parse(post.body).offline]),
    [
      [409, false],
      [200, true],
    ],
    "Once the slip is out, its number stays",
  );
  assert.equal((await p.row(input.id))!.unsent, undefined);
  assert.deepEqual(p.balances(), [100, 0]);

  // The same with a refusal: it belongs to the list, not to a closed form.
  const late = new Promise<void>((resolve) => (answer = resolve));
  net.before = () => late;
  net.refuse = "transfer_requires_private_accounts";
  const second = await p.record(hawala());
  net.before = null;
  answer();
  await p.again();
  assert.equal((await p.row(second.id))!.unsent?.status, "refused");
  assert.deepEqual(p.balances(), [100, 0]);
}

async function hardLimit() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  p.state.hard = true;
  const row = await p.record(hawala());
  assert.equal(row.unsent?.deferred, true);
  assert.deepEqual(p.balances(), [0, 0], "A hard limit needs the server's answer first");
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 0 });
  net.line = "ok";
  await p.again();
  assert.equal(p.outbox().length, 0);
  assert.deepEqual(await p.drawer(), { expected: -10000n, rows: 1 });
  await p.pullLedger();
  assert.deepEqual(p.balances(), [100, 0]);
}

async function olderTallies() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  await p.record(hawala());
  const free = await p.record(hawala({ sender: { name: "A", phone: "" } }));
  p.sql
    .prepare("INSERT INTO event_log(event_id,vault_id,relationship_id) VALUES('e',?,?)")
    .run(vault, people[0].relationshipId);
  net.line = "ok";
  const { sync } = p;
  // The ledger cannot be sent now, only this hawala has to wait for it.
  net.before = null;
  const push = p.sql.prepare("SELECT 1 FROM event_log WHERE server_acked_at IS NULL");
  assert.ok(push.get());
  p.sql.exec("CREATE TRIGGER stuck BEFORE UPDATE ON event_log BEGIN SELECT RAISE(IGNORE); END");
  await p.again();
  assert.equal((await p.row(free.id))!.unsent, undefined);
  assert.equal(p.outbox()[0].reason, "transfer_customer_pending");
  assert.equal(p.outbox()[0].status, "waiting");
  p.sql.exec("DROP TRIGGER stuck");
  sync.retryHawalas();
  await p.run();
  assert.equal(p.outbox().length, 0);
}

async function signedAgain() {
  const net = server(),
    p = phone(net);
  // Tried, never arrived, and the account was settled in the meantime.
  net.line = "offline";
  const input = hawala();
  await p.record(input);
  net.line = "ok";
  net.before = () => {
    net.before = null;
    throw new TypeError("Network request failed");
  };
  await p.run();
  await p.run();
  assert.equal(net.posts.length, 0, "A pause passes before the next try");
  const before = JSON.parse(p.outbox()[0].request);
  const settled = Date.now() + 5000;
  p.sql
    .prepare("INSERT INTO settlements VALUES(?,?,'AFN',?)")
    .run(vault, people[0].relationshipId, settled);
  await p.again();
  const sent = JSON.parse(last(net.posts).body);
  assert.equal(sent.hawala.id, before.hawala.id, "The server takes one id only once");
  assert.notEqual(sent.events[0].event_id, before.events[0].event_id);
  assert.equal(sent.events[0].payload.entry_id, before.events[0].payload.entry_id);
  assert.ok(sent.events[0].payload.recorded_at_ms > settled);
  assert.equal(sent.events[0].event_sig_b64, "signature:" + sent.events[0].event_id);
  assert.equal(p.outbox().length, 0);
  assert.deepEqual(p.balances(), [100, 0]);

  // A phone whose clock ran two days ahead dates the hawala today.
  p.state.ahead = 2 * DAY;
  net.line = "offline";
  const future = await p.record(hawala({ occurred_at_ms: Date.now() + 2 * DAY }));
  p.state.ahead = 0;
  net.line = "ok";
  await p.again();
  const dated = (await p.row(future.id))!;
  assert.equal(dated.unsent, undefined);
  assert.ok(Math.abs(dated.occurred_at_ms - Date.now()) < 60_000);
  // A date somebody chose stays.
  net.line = "offline";
  const chosen = Date.now() + 3 * DAY;
  const planned = await p.record(hawala({ occurred_at_ms: chosen }));
  net.line = "ok";
  await p.again();
  assert.equal((await p.row(planned.id))!.occurred_at_ms, chosen);
}

async function anotherHolds() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const input = hawala();
  await p.record(input);
  net.line = "ok";
  net.forbid = "device_removed";
  await p.again();
  assert.deepEqual(
    { ...(await p.row(input.id))!.unsent },
    { status: "waiting", reason: "device_removed", deferred: false },
  );
  assert.deepEqual(p.balances(), [100, 0]);
  assert.equal(net.posts.length, 1);
  net.forbid = null;
  // The phone cannot sign now. Cash between two walk-in people still goes.
  p.state.signs = false;
  net.line = "offline";
  await p.record(hawala({ sender: { name: "A", phone: "" } }));
  await assert.rejects(p.record(hawala()), /Device key|unsaved/);
  net.line = "ok";
  await assert.rejects(p.again());
  assert.equal(p.outbox().length, 1);
  p.state.signs = true;
  await p.again();
  assert.equal(p.outbox().length, 0);
}

async function restored() {
  const net = server(),
    p = phone(net);
  net.line = "lost";
  const input = hawala();
  await p.record(input);
  net.line = "offline";
  const never = await p.record(hawala());
  // What sanitize() in personal-backup-db.ts does to a copy.
  p.sql.exec(`DELETE FROM entries WHERE json_extract(field_hlcs,'$.hawala_pending') IS NOT NULL;
    UPDATE hawala_outbox SET request=NULL,reason='restored',status='refused'`);
  p.state.device = randomUUID();
  net.line = "ok";
  await p.again();
  await p.pullLedger();
  assert.equal(net.posts.length, 1, "A backup sends nothing by itself");
  assert.equal((await p.row(input.id))!.unsent, undefined, "The journal finds what was saved");
  assert.equal((await p.row(never.id))!.unsent?.reason, "restored");
  assert.deepEqual(p.balances(), [100, 0]);
}

async function memberAccess() {
  const net = server(),
    member = randomUUID(),
    p = phone(net, { account: member, role: "editor" });
  await assert.rejects(p.rows(), { code: "access" });
  p.sql
    .prepare("INSERT INTO app_meta VALUES(?,?)")
    .run(grants.grantKey(vault, member), String(Date.now()));
  assert.deepEqual(await p.rows(), [], "The last answer holds without internet");
  net.line = "offline";
  await p.record(hawala());
  assert.deepEqual(p.balances(), [100, 0]);
  // The whole kaata is closed for now. It may open again, so the work stays.
  await p.store.setBookDenied(p.session, vault, true);
  assert.equal(p.outbox()[0].status, "waiting");
  assert.equal(p.meta(grants.grantKey(vault, member)), null);
  // The kaata stays open, but without its hawalas and cash book.
  await p.store.setBookDenied(p.session, vault, false);
  assert.deepEqual(p.balances(), [0, 0], "Nobody will accept it, so it stops counting");
  assert.equal(p.outbox()[0].status, "refused");
  await assert.rejects(p.rows());
  const late = phone(net, { account: member, role: "editor" });
  late.sql
    .prepare("INSERT INTO app_meta VALUES(?,?)")
    .run(grants.grantKey(vault, member), String(Date.now() - 15 * DAY));
  await assert.rejects(late.rows(), { code: "access" });
}

async function corrected() {
  const net = server(),
    p = phone(net);
  const input = hawala({ sender: { name: "A", phone: "" } });
  await p.record(input);
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 2 });
  const edited = net.put({ ...input, amount_minor: 40_00, recipient: toNadia });
  await p.sync.keepHawala(p.session, vault, edited);
  assert.deepEqual(await p.drawer(), { expected: 4000n, rows: 1 });
  net.put({ ...input, amount_minor: 40_00, recipient: toNadia }, { cancelled: true });
  await p.run();
  assert.deepEqual(await p.drawer(), { expected: 0n, rows: 0 });
  await p.sync.keepHawala(p.session, vault, edited);
  assert.equal((await p.row(input.id))!.cancelled, true, "An older answer never wins");
  assert.equal(transactionTime(transactionDay(input.occurred_at_ms)) > 0, true);
}

function texts() {
  for (const lang of ["fa", "ps"] as const)
    for (const [key, text] of Object.entries(hawalaCopy.en)) {
      const own = hawalaCopy[lang][key as keyof typeof hawalaCopy.en];
      assert.ok(own?.trim(), lang + "." + key);
      if (/^[A-Z].* .*\.$/.test(text)) assert.notEqual(own, text, lang + "." + key);
    }
}

async function main() {
  texts();
  for (const test of [
    saveOnline,
    saveOffline,
    lostAnswer,
    answersThatProveNothing,
    refusals,
    twoPhones,
    slowAnswer,
    hardLimit,
    olderTallies,
    signedAgain,
    anotherHolds,
    restored,
    memberAccess,
    corrected,
  ]) {
    try {
      await test();
    } catch (error) {
      console.error("✗ " + test.name);
      throw error;
    }
  }
  console.log("✓ hawalas without internet: saved once, counted once, refused with a reason");
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
