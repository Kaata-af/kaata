// A phone and a server for hawala tests: the real outbox, journal, cash book,
// clock and entry projection on SQLite, against a server that keeps the rules
// of internal/sync/hawala.go. Only keys, session and transport are made up.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  hawalaInputOf,
  sameHawalaInput,
  type HawalaInput,
  type HawalaRecord,
} from "../hawala-model";
import * as grants from "../transaction-access";
import { transactionDay } from "../transaction-view";
import { Mutex } from "../util/mutex";
import { compileUI } from "./ui-fixture";

export const DAY = 86_400_000;
export const vault = randomUUID(),
  owner = randomUUID();
export const people = ["Karim", "Nadia"].map((name) => ({
  id: randomUUID(),
  relationshipId: randomUUID(),
  name,
  phone: "",
}));

/** The server's own ledger, shared by every phone in a test. */
export function server() {
  const saved = new Map<string, { record: HawalaRecord; events: any[] }>();
  let revision = 0;
  const state = {
    // offline: never arrives. lost: saved, but the answer never comes back.
    // portal: a login page of a network answers instead.
    line: "ok" as "ok" | "offline" | "lost" | "portal" | "down",
    refuse: null as string | null,
    forbid: null as string | null,
    // An answer that isn't 200, such as a customer who isn't there yet.
    fail: null as null | { status: number; data: any },
    history: (_id: string): unknown[] => [],
    posts: [] as { body: string; answer: any }[],
    before: null as null | (() => void | Promise<void>),
    saved,
    // Notes that somebody reworded after the hawala was saved.
    notes: {} as Record<string, string>,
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
        if (url.endsWith("/history"))
          return Response.json({ records: state.history(url.split("/").at(-2)!) });
        if (url.includes("/transactions?after="))
          return Response.json({
            transactions: [],
            permissions: ["entry.create", "entry.amend", "entry.delete"],
            has_more: false,
            can_access_transactions: true,
            supports_hawalas: true,
            supports_cashbook: true,
          });
        const { searchParams } = new URL(url);
        const after = Number(searchParams.get("after"));
        const rows = [...saved.values()]
          .map((row) => row.record)
          .filter((row) => row.revision > after)
          .sort((a, b) => a.revision - b.revision);
        // Two at a time, so that a journal arrives in parts.
        const has_more = rows.length > 2;
        const version = JSON.stringify(state.notes);
        const notes =
          has_more || version === searchParams.get("notes")
            ? undefined
            : { version, notes: state.notes };
        return Response.json({ records: rows.slice(0, 2), has_more, notes });
      }
      if (init.method === "PUT") {
        const id = url.split("/").at(-1)!;
        const { note, previous } = JSON.parse(String(init.body));
        const event = [...saved.values()]
          .flatMap((row) => row.events)
          .find((e) => e.target_id === id);
        if (!event) return Response.json({ error_code: "hawala_note_missing" }, { status: 404 });
        const now = state.notes[id] ?? event.payload.note;
        if (now !== note && now !== previous)
          return Response.json({ error_code: "hawala_note_conflict" }, { status: 409 });
        state.notes[id] = note;
        return Response.json({ note });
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
      if (state.fail) return state.fail;
      if (events.some((event: any) => event.hlc.physical_ms > Date.now() + 2 * DAY + 60_000))
        return { status: 200, data: { rejected: [{ reason: "future_hlc" }] } };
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
export function phone(
  net: ReturnType<typeof server>,
  { account = owner, role = "owner" as string | null, patience = 40 } = {},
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
 CREATE TABLE event_log(event_id TEXT,vault_id TEXT,target_id TEXT,relationship_id TEXT,event_type TEXT,actor_account_id TEXT,server_acked_at INTEGER,rejected_at INTEGER,last_reject_reason TEXT,tombstone_reason TEXT);
 CREATE TABLE settlements(vault_id TEXT,relationship_id TEXT,currency TEXT,settled_at_ms INTEGER);
 CREATE TABLE tab_failed_ops(vault_id TEXT,id TEXT,op TEXT);
 CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,last_synced_at INTEGER,last_error TEXT,history_order TEXT,closed_at INTEGER,linked_at INTEGER);
 CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT,kind TEXT,status TEXT,local_pending INTEGER DEFAULT 0,local_action_pending INTEGER DEFAULT 0,direction TEXT,occurred_at INTEGER,amount_minor INTEGER,receipt_method TEXT,voided_by_entry_id TEXT,removal_state TEXT);`);
  sql.exec("CREATE TABLE vault_settings(vault_id TEXT,key TEXT,value TEXT)");
  // The rules that a phone has on its tallies before the last hawala migration.
  for (const rule of ["immutable_transfer_entry", "immutable_hawala_entry"])
    sql.exec(source.match(new RegExp("CREATE TRIGGER IF NOT EXISTS " + rule + "[^;]+; END;"))![0]);
  sql.exec(source.match(/async function runMigration070[^`]+`([^`]+)`/)![1]);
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
  const state = {
    role,
    hard: false,
    warns: false,
    signs: true,
    ledger: 0,
    ahead: 0,
    device: randomUUID(),
  };
  // Screens put the real transaction sync here.
  const transactionSync: Record<string, any> = {
    notifyTransactions: () => {},
    syncTransactions: async () => {},
  };
  const ledgerListeners = new Set<() => void>();
  // What the ledger's own pull brings to this phone.
  let ledgerNews = () => {};
  const guard = async (s: unknown, work: () => Promise<unknown>) => {
    if (s && typeof s === "object" && "rialFeedVersion" in s)
      assert.deepEqual(s, { ...session, rialFeedVersion: "0" });
    else assert.equal(s, session);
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
    "./hawala-notes": require("../hawala-notes"),
    "./transaction-access": grants,
    "./transaction-model": require("../transaction-model"),
    "./inventory-access": require("../inventory-access"),
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./pro": { hasGold: () => false },
    "./ledger-events": {
      emitLedgerApplied: () => {
        state.ledger++;
        ledgerListeners.forEach((listener) => listener());
      },
    },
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
  const profit = compileUI("../profit-data", {
    "./inventory-model": require("../inventory-model"),
    "./inventory-store": { readInventoryRows: async () => [] },
    "./transaction-date": require("../transaction-date"),
  });
  const store = compileUI("../transaction-store", {
    "./deletion-undo-state": require("../deletion-undo-state"),
    "./profit-data": profit,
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
      "./credit-limits": { creditWarning: async () => state.warns },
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
      "./transaction-sync": transactionSync,
      "./sync/pull": {
        pullEvents: async () => {
          if (net.line !== "ok") throw new TypeError("Network request failed");
          ledgerNews();
        },
      },
      "./sync/push": {
        pushEvents: async () => {
          if (net.line === "ok") sql.exec("UPDATE event_log SET server_acked_at=1");
        },
      },
    },
    // Nobody waits four real seconds for an answer here.
    {
      Date: FakeDate,
      setTimeout: (work: () => void, ms: number) => setTimeout(work, (ms / 4000) * patience),
      clearTimeout,
    },
  ) as typeof import("../hawala-sync");
  const cash = compileUI("../cash-book-store", {
    "./profit-data": profit,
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
    common,
    transactionSync,
    ledgerListeners,
    onLedgerPull: (news: () => void) => {
      ledgerNews = news;
    },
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
    record: async (
      input: HawalaInput,
      replaces?: import("../hawala-queue").HawalaRow,
      open?: () => boolean,
    ) =>
      sync.recordHawala(
        session,
        vault,
        await client.reviewHawala(session, vault, input, undefined, replaces),
        open,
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
export const hawala = (change: Partial<HawalaInput> = {}): HawalaInput => ({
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
export const toNadia = {
  name: "Nadia",
  phone: "",
  relationship_id: people[1].relationshipId,
  settlement: "ledger" as const,
};
export const last = <T>(list: T[]) => list[list.length - 1];
