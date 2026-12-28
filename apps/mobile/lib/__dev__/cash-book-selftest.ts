// Exercise production SQLite reads, access control, date arithmetic, and the
// offline queue. Native storage and authenticated transport are test fixtures.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as model from "../cash-book-model";
import { cashMovementSource } from "../ledger-source";
import * as grants from "../transaction-access";
import { transactionDay, transactionTime } from "../transaction-view";
import { shiftLocalDay } from "../tally-date-filter";
import { Mutex } from "../util/mutex";
import { compileUI, deferred, jsx, uiHooks } from "./ui-fixture";

async function run() {
  const sql = new DatabaseSync(":memory:");
  const source = readFileSync(require.resolve("../db"), "utf8");
  for (const table of [
    "book_cashbook",
    "book_hawala_cash",
    "book_transactions",
    "book_inventory",
    "tally_media_outbox",
  ]) {
    const schema = source.match(new RegExp("CREATE TABLE IF NOT EXISTS " + table + " [^`]+"))?.[0];
    assert.ok(schema);
    sql.exec(schema);
  }
  sql.exec(`CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT,legacy_currency TEXT);
 CREATE TABLE users(id TEXT PRIMARY KEY,display_name TEXT);
 CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
 CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn NUMERIC,currency TEXT,created_at INTEGER,deleted_at INTEGER,is_deleted INTEGER DEFAULT 0,settled_at INTEGER,disputed_at INTEGER,transfer_id TEXT,transfer_side TEXT,receipt_method TEXT,field_hlcs TEXT);
 ALTER TABLE entries ADD COLUMN hawala_id TEXT;
 CREATE TABLE event_log(vault_id TEXT,target_id TEXT,event_type TEXT,rejected_at INTEGER);
 CREATE TABLE tab_failed_ops(vault_id TEXT,id TEXT,op TEXT);
 CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,last_synced_at INTEGER,last_error TEXT,history_order TEXT,closed_at INTEGER,PRIMARY KEY(tab_id,vault_id));
 CREATE TABLE tab_entries(id TEXT PRIMARY KEY,tab_id TEXT,kind TEXT,status TEXT,local_pending INTEGER DEFAULT 0,local_action_pending INTEGER DEFAULT 0,direction TEXT,occurred_at INTEGER,amount_minor INTEGER,receipt_method TEXT,voided_by_entry_id TEXT,removal_state TEXT);
 INSERT INTO users VALUES('customer','Farid');`);
  const db = {
    runAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).run(...args),
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args),
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const vault = randomUUID(),
    other = randomUUID(),
    session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  let active: string = vault,
    role: string | null = "owner",
    limited = false;
  for (const id of [vault, other]) {
    sql.prepare("INSERT INTO vaults VALUES(?,'USD','AFN')").run(id);
    sql.prepare("INSERT INTO relationships VALUES(?,?,'customer',NULL)").run(id, id);
  }
  const guard = async (s: typeof session, work: () => Promise<unknown>) => {
    if ("rialFeedVersion" in s) assert.deepEqual(s, { ...session, rialFeedVersion: "0" });
    else assert.equal(s, session);
    return work();
  };
  const common = {
    "expo-crypto": { randomUUID },
    "./pro": { hasGold: () => false },
    "./transaction-access": grants,
    "./inventory-access": require("../inventory-access"),
    "./transaction-model": require("../transaction-model"),
    "./inventory-model": require("../inventory-model"),
    "./receipt-method": require("../receipt-method"),
    "./cash-book-model": model,
    "./cash-count": require("../cash-count"),
    "./money": require("../money"),
    "./auth": {
      SessionChangedError: class SessionChangedError extends Error {},
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./db-tx": {
      getDb: async () => db,
      isLimitedVault: () => limited,
      getActiveVaultIdSyncMaybe: () => active,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
  };
  const tx = compileUI("../transaction-store", {
    "./deletion-undo-state": require("../deletion-undo-state"),
    ...common,
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => role },
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
    "./vault-roles": require("../vault-roles"),
  }) as typeof import("../transaction-store");
  let enabled = ["AFN", "XAU"],
    historical = ["USD", "AUM"];
  const queue = compileUI("../hawala-queue", {
    ...common,
    "./hawala-model": require("../hawala-model"),
    "./currency-scope": require("../currency-scope"),
    "./hlc": require("../hlc"),
    "./projection/entries": {},
  }) as typeof import("../hawala-queue");
  const store = compileUI("../cash-book-store", {
    ...common,
    "./profit-data": compileUI("../profit-data", {
      ...common,
      "./transaction-date": require("../transaction-date"),
    }),
    "./hawala-queue": queue,
    "./hawala-model": require("../hawala-model"),
    "./transaction-store": tx,
    "./currency": { getEnabledCurrencies: async () => enabled },
    "./currency-scope": require("../currency-scope"),
    "./db": { listLedgerCurrencies: async () => historical },
    "./tabs/history": require("../tabs/history"),
    "./tally-date-filter": require("../tally-date-filter"),
    "./transaction-view": require("../transaction-view"),
  }) as typeof import("../cash-book-store");
  const date = "2026-03-08",
    now = transactionTime(date),
    start = shiftLocalDay(now, 0),
    end = shiftLocalDay(now, 1);
  const read = (day = date, currency = "AFN") => store.readCashBook(session, vault, currency, day);
  const change = (edit: Parameters<typeof store.changeCash>[3]) =>
    store.changeCash(session, vault, "AFN", edit);
  const save = (day: model.CashDay, opening: number | null, counted: number | null) =>
    change({ day, opening, counted });
  const classify = (row: model.CashMovement, cash: boolean) => change({ row, cash });
  const receive = (records: Parameters<typeof queue.keepHawalas>[2]) =>
    db.withTransactionAsync(async () => void (await queue.keepHawalas(db as any, vault, records)));
  const hawala = {
    id: randomUUID(),
    revision: 1,
    number: "2107",
    direction: "received" as const,
    currency: "AFN",
    amount_minor: 2803000,
    occurred_at_ms: now,
    origin: "",
    destination: "خوست",
    district: "",
    sender: { name: "سیلاب", phone: "" },
    recipient: { name: "قمرالله", phone: "" },
  };
  sql
    .prepare(`INSERT INTO book_hawala_cash
       (vault_id,id,revision,number,currency,amount_minor,occurred_at_ms,cash_in,cash_out)
       VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(vault, hawala.id, hawala.revision, hawala.number, "AFN", hawala.amount_minor, now, 1, 1);
  const hawalaCashAmounts = source.match(/async function runMigration068[^`]+`([^`]+)`/)?.[1];
  assert.ok(hawalaCashAmounts);
  sql.exec(hawalaCashAmounts);
  sql.exec(source.match(/async function runMigration069[^`]+`([^`]+)`/)![1]);
  assert.deepEqual((await read()).currencies, ["AFN", "USD"]);
  assert.equal((await read(date, "XAU")).currency, "AFN");
  assert.equal((await read()).day.received, 2803000n, "v4 flags still read the original amount");
  assert.equal((await read()).day.lent, 2803000n);
  const mixed = {
    ...hawala,
    id: randomUUID(),
    revision: 2,
    number: "2108",
    sender: { ...hawala.sender, relationship_id: randomUUID() },
  };
  await receive([hawala, mixed]);
  await receive([hawala, mixed]);
  const drawer = await read();
  assert.equal(drawer.rows.length, 3);
  assert.equal(drawer.day.received, 2803000n);
  assert.equal(drawer.day.lent, 5606000n);
  assert.equal(drawer.day.expected, -2803000n);
  assert.equal(drawer.day.unclassified, 0);
  await assert.rejects(classify(drawer.rows[0], false));
  const corrected = { ...mixed, revision: 3, amount_minor: 2830000 };
  await receive([corrected]);
  await receive([mixed]);
  assert.equal((await read()).day.expected, -2830000n);
  await receive([{ ...corrected, revision: 4, cancelled: true }]);
  await receive([corrected]);
  assert.equal((await read()).day.expected, 0n);
  assert.equal((await read()).rows.length, 2);
  await receive([{ ...hawala, revision: 5, cancelled: true }]);
  assert.equal((await read()).rows.length, 0);
  // Keep both contacts attached through a method switch, a new business
  // day/currency, duplicate delivery and cancellation. Never count a tally
  // reversal as cash in the drawer.
  const linked = {
    ...mixed,
    id: randomUUID(),
    revision: 6,
    sender: { ...mixed.sender, settlement: "cash" as const },
    recipient: { ...mixed.recipient, relationship_id: randomUUID(), settlement: "ledger" as const },
  };
  await receive([linked, linked]);
  const received = await read();
  assert.equal(received.day.expected, 2803000n);
  assert.equal(received.rows.length, 1);
  assert.equal(received.rows[0].kind, "received");
  const paid = {
    ...linked,
    revision: 7,
    sender: { ...linked.sender, settlement: "ledger" as const },
    recipient: { ...linked.recipient, settlement: "cash" as const },
    currency: "USD",
    amount_minor: 17005,
    occurred_at_ms: end,
  };
  await receive([paid, linked]);
  const tomorrow = transactionDay(end);
  assert.equal((await read()).rows.length, 0);
  assert.equal((await read(date, "USD")).rows.length, 0);
  assert.equal((await read(tomorrow, "USD")).day.expected, -17005n);
  const allCash = { ...paid, revision: 8, sender: linked.sender };
  const deducted = { ...allCash, commission_minor: 5, commission_payer: "recipient" as const };
  await receive([deducted, paid]);
  const fee = await read(tomorrow, "USD");
  assert.equal(fee.day.received, 17005n);
  assert.equal(fee.day.lent, 17000n);
  assert.equal(fee.day.expected, 5n);
  assert.deepEqual(fee.rows.map((row) => row.amount).sort(), [17000n, 17005n]);
  const separatelyPaid = { ...deducted, revision: 9, commission_payer: "sender" as const };
  await receive([separatelyPaid, deducted]);
  const editedFee = await read(tomorrow, "USD");
  assert.equal(editedFee.day.received, 17010n);
  assert.equal(editedFee.day.lent, 17005n);
  assert.equal(editedFee.day.expected, 5n);
  await receive([
    { ...separatelyPaid, revision: 10, cancelled: true },
    paid,
  ]);
  assert.equal((await read(tomorrow, "USD")).rows.length, 0);
  sql.exec("DELETE FROM book_hawala_cash");
  enabled = ["XAU"];
  historical = ["AGM"];
  assert.equal((await read()).canSave, false);
  assert.equal((await read()).currency, "");
  enabled = ["AFN"];
  historical = ["USD"];
  const add = (
    type: "payment" | "debt",
    amount: number,
    method: string | null,
    at = now,
    code: string | null = null,
    book = vault,
  ) => {
    const id = randomUUID();
    sql
      .prepare(
        "INSERT INTO entries(id,vault_id,relationship_id,type,amount_afn,currency,created_at,receipt_method) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(id, book, book, type, amount, code, at, method);
    return id;
  };
  const receipt = add("payment", 12.19, "cash", start);
  const unpaidBalance = add("debt", 32, null);
  sql
    .prepare("UPDATE entries SET field_hlcs=? WHERE id=?")
    .run('{"bill_balance":{"pms":1}}', unpaidBalance);
  sql.prepare("UPDATE entries SET settled_at=123 WHERE id=?").run(receipt);
  const debt = add("debt", 30, null),
    unmarked = add("payment", 0.25, null);
  for (const update of [
    "deleted_at=1",
    "is_deleted=1",
    "disputed_at=1",
    "transfer_id='link'",
    "hawala_id='hawala'",
    "transfer_side='to'",
  ]) {
    const id = add("payment", 50, "cash");
    sql.prepare("UPDATE entries SET " + update + " WHERE id=?").run(id);
  }
  const stock = add("debt", 40, null);
  sql
    .prepare(
      "INSERT INTO book_inventory(vault_id,kind,id,account_id,pending) VALUES(?,'private',?,?,?)",
    )
    .run(vault, stock, session.accountId, JSON.stringify({ stock: [{ qty_milli: 1000 }] }));
  add("payment", 50, "bank");
  add("payment", 70, "other");
  add("payment", 500, "cash", end);
  add("payment", 400, "cash", now, "USD");
  add("payment", 500, "cash", now, "AUM");
  add("payment", 500, "cash", now, null, other);
  sql
    .prepare(
      "INSERT INTO tab_links VALUES('a',?,?,'a','AFN',1,NULL,'1',10),('b',?,?,'b','AFN',1,NULL,'2',NULL),('a',?,?,'b','AFN',1,NULL,'1',NULL)",
    )
    .run(vault, vault, vault, vault, other, other);
  const shared = (
    tab: string,
    direction: string,
    method: string | null = "cash",
    status = "accepted",
    kind = "entry",
  ) => {
    const id = randomUUID();
    sql
      .prepare(
        "INSERT INTO tab_entries(id,tab_id,kind,status,direction,occurred_at,amount_minor,receipt_method) VALUES(?,?,?,?,?,?,125,?)",
      )
      .run(id, tab, kind, status, direction, end - 1, method);
    return id;
  };
  shared("a", "b_to_a");
  shared("b", "a_to_b", "cash", "recorded");
  shared("b", "b_to_a");
  const loan = shared("a", "a_to_b", null);
  shared("a", "b_to_a", "cash", "disputed");
  shared("a", "b_to_a", "cash", "pending");
  shared("a", "b_to_a", "cash", "accepted", "opening");
  shared("a", "b_to_a", "cash", "accepted", "void");
  for (const update of [
    "voided_by_entry_id='void'",
    "removal_state='approved'",
    "local_pending=1",
    "local_action_pending=1",
  ]) {
    sql.prepare("UPDATE tab_entries SET " + update + " WHERE id=?").run(shared("b", "a_to_b"));
  }
  const initial = await read();
  assert.equal(initial.day.received, 1469n);
  assert.equal(initial.day.lent, 125n, "a receipt on the other side moves cash out");
  assert.equal(initial.day.unclassified, 3);
  assert.equal(initial.day.expected, 1344n);
  assert.equal(initial.rows.length, 7);
  assert.deepEqual(cashMovementSource(initial.rows.find((row) => row.id === loan)!), {
    kind: "customer-entry", id: loan, entryKind: "shared",
  });
  assert.equal(initial.missing, true);
  sql.prepare("UPDATE relationships SET archived_at=1 WHERE vault_id=?").run(vault);
  const archived = await read();
  assert.equal(archived.day.expected, initial.day.expected, "Archiving cannot undo past cash");
  assert.equal(archived.rows.length, initial.rows.length);
  assert.ok(archived.rows.every((row) => row.name === "Farid" && row.customer?.state === "removed"));
  const privateLine = archived.rows.find((row) => row.source === "private")!;
  const sharedLine = archived.rows.find((row) => row.id === loan)!;
  assert.deepEqual(privateLine.customer, {
    name: "Farid", personId: "customer", relationshipId: vault, state: "removed", removedAt: 1,
  });
  class SessionChangedError extends Error {}
  class SettledChapterError extends Error {}
  class TabLinkedEntryError extends Error {}
  let lockedChapter = false;
  const actions = compileUI("../cash-customer", {
    ...common,
    "./auth": { ...common["./auth"], SessionChangedError },
    "./cash-book-store": store,
    "./db": {
      assertNotTabLinked: async () => {},
      assertNotInSettledChapter: async () => { if (lockedChapter) throw new SettledChapterError(); },
      SettledChapterError,
      TabLinkedEntryError,
    },
    "./event-log": {
      RoleGateRejectionError: class extends Error {},
      appendEntryDeleted: async (args: {
        entryId: string; guard: () => void; preflight: (db: unknown) => Promise<void>;
      }) => {
        await db.withTransactionAsync(async () => {
          args.guard();
          await args.preflight(db);
          sql.prepare("UPDATE entries SET deleted_at=1,is_deleted=1 WHERE id=?").run(args.entryId);
        });
        return { event_id: "delete" };
      },
      appendPersonUnarchived: async (args: {
        relationshipId: string; guard: () => void; preflight: (db: unknown) => Promise<void>;
      }) => {
        await db.withTransactionAsync(async () => {
          args.guard();
          await args.preflight(db);
          sql.prepare("UPDATE relationships SET archived_at=NULL WHERE id=?").run(args.relationshipId);
        });
        return { event_id: "restore" };
      },
    },
    "./tabs/errors": require("../tabs/errors"),
    "./transaction-store": tx,
  }) as typeof import("../cash-customer");
  assert.deepEqual(await actions.deleteCashCustomerEntry(vault, "AFN", sharedLine), {
    ok: false, reason: "shared",
  });
  lockedChapter = true;
  assert.deepEqual(await actions.deleteCashCustomerEntry(vault, "AFN", privateLine), {
    ok: false, reason: "settled",
  });
  lockedChapter = false;
  assert.deepEqual(await actions.deleteCashCustomerEntry(vault, "AFN", privateLine), {
    ok: true, value: { status: "recorded" },
  });
  assert.ok(!(await read()).rows.some((row) => row.id === privateLine.id));
  sql.prepare("UPDATE entries SET deleted_at=NULL,is_deleted=0 WHERE id=?").run(privateLine.id);
  assert.deepEqual(await actions.restoreCashCustomer(vault, "AFN", sharedLine), {
    ok: true, value: { personId: "customer" },
  });
  assert.deepEqual(await actions.deleteCashCustomerEntry(vault, "AFN", privateLine), {
    ok: false, reason: "changed",
  });
  assert.equal((await read(date, "USD")).day.received, 40000n);
  sql
    .prepare("UPDATE book_inventory SET pending=json_set(pending,'$.voided',1) WHERE id=?")
    .run(stock);
  assert.equal((await read()).day.unclassified, 4);
  sql
    .prepare("UPDATE book_inventory SET pending=json_set(pending,'$.voided',0) WHERE id=?")
    .run(stock);
  const large = model.deriveCashBook(
    "AFN",
    date,
    ["AFN"],
    ["AFN"],
    { canCreate: true, canEdit: true, owner: session.accountId },
    [],
    [Number.MAX_SAFE_INTEGER, 2].map((amount_minor) => ({
      amount_minor,
      id: randomUUID(),
      direction: "in" as const,
      method: "cash" as const,
      source: "shared" as const,
      name: "Farid",
      currency: "AFN",
      pending: 0,
      occurred_at_ms: now,
    })),
    [],
    false,
  );
  assert.equal(large.day.expected, BigInt(Number.MAX_SAFE_INTEGER) + 2n);
  const get = (book: model.CashBook, id: string) => book.rows.find((row) => row.id === id)!;
  await assert.rejects(
    classify(get(initial, receipt), false),
    "explicit receipts cannot be overridden",
  );
  await classify(get(initial, debt), true);
  await classify(get(initial, unmarked), false);
  await classify(get(initial, loan), true);
  const marked = await read();
  assert.equal(marked.day.lent, 3250n);
  assert.equal(marked.day.unclassified, 0);
  await assert.rejects(save(initial.day, 1000, 1000), "stale movements invalidate a count form");
  assert.deepEqual(await store.correctCashCount(session, vault, "AFN", initial.day, "delete"), {
    ok: false, reason: "changed",
  });
  await assert.rejects(classify(get(initial, debt), false));
  sql.prepare("UPDATE entries SET amount_afn=31 WHERE id=?").run(debt);
  assert.equal(
    (await read()).day.unclassified,
    1,
    "a changed financial fingerprint invalidates the mark",
  );
  await assert.rejects(classify(get(marked, debt), false), "re-read stale form under write lock");
  assert.deepEqual(await store.classifyCashMovement(session, vault, "AFN", get(marked, debt), false), {
    ok: false, reason: "changed",
  });
  await classify(get(await read(), debt), true);
  const sale = {
    kind: "sale" as const,
    currency: "AFN",
    amount_minor: 5000,
    date,
    category: "Groceries",
    note: "",
    payment_method: "cash" as const,
  };
  const bill = {
    customer: "Mina",
    items: [{ name: "Rice", unit_minor: 5000, qty_milli: 1000 }],
    discount_minor: 0,
    paid_minor: 2000,
  };
  const afnProduct = randomUUID(), usdProduct = randomUUID();
  const lines = [
    { product_id: afnProduct, qty_milli: 1000, unit_minor: 20000, unit_cost_minor: 10000 },
    { product_id: usdProduct, qty_milli: 1000, unit_minor: 5000, unit_cost_minor: 2000 },
  ];
  const mixedSale = {
    ...sale,
    id: randomUUID(),
    revision: 1,
    mutation_id: randomUUID(),
    deleted: false,
    currency: "USD",
    amount_minor: 25000,
    stock: lines,
    bill: { ...bill, paid_minor: 20000, items: lines.map((line) => ({ ...line, name: "Stock" })) },
  };
  const purchase = {
    ...sale,
    id: randomUUID(),
    revision: 1,
    mutation_id: randomUUID(),
    deleted: false,
    currency: "USD",
    kind: "purchase" as const,
    amount_minor: 8000,
  };
  const costs = new Map([
    [afnProduct, { currency: "AFN", cost_minor: 999900 }],
    [usdProduct, { currency: "USD", cost_minor: 9000 }],
  ]);
  const report = (transactions: Parameters<typeof model.deriveCashBook>[7]) => model.deriveCashBook(
    "USD", date, ["AFN", "USD"], ["AFN", "USD"],
    { canCreate: true, canEdit: true, owner: session.accountId },
    [], [], transactions, false, [], true, costs,
  );
  const settled = report([
    { ...mixedSale, status: "saved" },
    { ...purchase, status: "conflict", amount_minor: 9900, server: purchase },
    { ...purchase, status: "blocked", id: randomUUID() },
  ]);
  assert.equal(settled.day.income, 20000n);
  assert.equal(settled.day.spent, 8000n, "Only the confirmed purchase affects the drawer");
  assert.equal(settled.day.expected, 12000n);
  assert.equal(settled.day.sales, 25000n);
  assert.equal(settled.day.soldCost, 12000n, "Catalog edits cannot change saved sale cost");
  assert.equal(settled.day.estimatedCost, false);
  assert.equal(settled.transactionProblem, true);
  const bank = report([{ ...mixedSale, status: "saved", payment_method: "bank" }]);
  assert.equal(bank.day.income, 0n);
  assert.equal(bank.day.sales, 25000n);
  assert.equal(bank.day.soldCost, 12000n);
  const estimated = report([{ ...mixedSale, status: "saved", stock: [lines[0], { ...lines[1], unit_cost_minor: undefined }] }]);
  assert.equal(estimated.day.soldCost, 19000n);
  assert.equal(estimated.day.estimatedCost, true);
  const unknown = report([{ ...mixedSale, status: "saved", stock: [{ ...lines[0], unit_cost_minor: undefined }, lines[1]] }]);
  assert.equal(unknown.day.soldCost, null, "A missing foreign cost cannot use another currency's catalog amount");
  for (const edit of [
    { ...sale, kind: "expense" as const, amount_minor: 750 },
    { ...sale, payment_method: "bank" as const },
    { ...sale, kind: "purchase" as const, amount_minor: 900, payment_method: undefined },
  ])
    await tx.writeTransaction(session, vault, edit);
  // Legacy unlinked bills are still readable. Never post them retroactively.
  for (const paid_minor of [2000, 0]) {
    const id = randomUUID();
    sql
      .prepare("INSERT INTO book_transactions(vault_id,id,account_id,confirmed) VALUES(?,?,'',?)")
      .run(
        vault,
        id,
        JSON.stringify({
          ...sale,
          bill: { ...bill, paid_minor },
          id,
          mutation_id: randomUUID(),
          deleted: false,
          revision: 1,
        }),
      );
  }
  const billed = await read();
  assert.equal(billed.day.income, 2000n, "one partial bill, paid portion exactly once");
  assert.equal(billed.day.spent, 750n);
  assert.equal(billed.day.unclassified, 1, "unpaid bills need no classification");
  assert.equal(billed.day.expected, -631n);
  assert.equal(billed.day.noBaseline, true);
  const partialBill = billed.rows.find((row) => row.name === "Mina")!;
  assert.equal(partialBill.amount, 2000n);
  assert.deepEqual(cashMovementSource(partialBill), { kind: "bill", id: partialBill.id });
  const expense = billed.rows.find((row) => row.transaction?.kind === "expense")!;
  assert.deepEqual(cashMovementSource(expense), {
    kind: "transaction", id: expense.id, transactionKind: "expense",
  });
  await save(billed.day, 10000, 9500);
  const counted = (await read()).day;
  assert.equal(counted.expected, 9369n);
  assert.equal(counted.difference, 131n);
  await assert.rejects(save(billed.day, 1, 1), "stale opening cannot replace an edit");
  await assert.rejects(save(counted, -1, 1));
  const next = (await read("2026-03-09")).day;
  assert.equal(next.opening, 9500n);
  assert.equal(next.incompleteCarry, false);
  assert.equal(next.received, 50000n);
  assert.equal(next.noBaseline, false);
  await save(next, null, null);
  const later = await read("2026-03-12");
  assert.equal(later.day.opening, 59500n);
  assert.equal(later.day.carriedFrom, "2026-03-09");
  assert.deepEqual(
    later.history.map((day) => day.date),
    ["2026-03-09", date],
  );
  add("payment", 1, null, transactionTime("2026-03-11"));
  assert.equal((await read("2026-03-12")).day.incompleteCarry, true);
  await save(later.day, 0, 0);
  const explicit = (await read("2026-03-12")).day;
  assert.equal(explicit.opening, 0n);
  assert.equal(explicit.carry, 59500n);
  assert.equal(explicit.incompleteCarry, false);
  assert.equal((await read("2026-03-14")).day.opening, 0n);
  active = other;
  await assert.rejects(read());
  active = vault;
  limited = true;
  await assert.rejects(read());
  limited = false;
  role = "viewer";
  await assert.rejects(read());
  grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, false);
  const viewer = await read();
  assert.equal(viewer.canSave, false);
  assert.equal(
    viewer.rows.some((row) => row.canClassify),
    false,
  );
  await assert.rejects(save(viewer.day, 1, 1));
  await assert.rejects(classify(get(viewer, debt), false));
  grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), false, false);
  await assert.rejects(read());
  role = "owner";
  grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, true);

  // Revoking access on a mounted page must clear the data immediately, and
  // a previously captured form cannot write through the stale callback.
  const hooks = uiHooks();
  const noopSubscription = () => () => {};
  const { useCashBook } = compileUI("../cash-book", {
    ...common,
    react: hooks.react,
    "expo-router": {
      useFocusEffect: (fn: () => () => void) => hooks.react.useEffect(fn, [fn]),
    },
    "react-native": {
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    },
    "./db-tx": {
      ...common["./db-tx"],
      getAccountIdSync: () => session.accountId,
      onAccountIdentityChanged: noopSubscription,
      onLimitedAccessChanged: noopSubscription,
    },
    "./cash-book-store": store,
    "./transaction-store": tx,
    "./ledger-events": { useLedgerRefresh() {} },
    "./sync/scheduler": { syncActiveVaultNow: async () => "updated" },
    "./use-book-sync-status": compileUI("../use-book-sync-status", {
      react: hooks.react,
      "expo-network": { useNetworkState: () => ({ isConnected: true }) },
      "react-native": { AppState: { currentState: "active" } },
    }),
    "./transaction-sync": {
      notifyTransactions() {},
      subscribeTransactions: noopSubscription,
      syncTransactions: async () => {},
    },
  }) as typeof import("../cash-book");
  const render = () =>
    hooks.render(() => jsx("probe", useCashBook("AFN", date))).props as ReturnType<
      typeof useCashBook
    >;
  try {
    render();
    await new Promise<void>((done) => setImmediate(done));
    const current = render();
    assert.equal(current.data?.canSave, true);
    const purchase = current.data!.rows.find((row) => row.kind === "spent" && row.cash === null)!;
    await current.classify(purchase, true);
    assert.equal(render().data?.day.spent, 1650n);
    grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), false, false);
    assert.equal(render().data, null);
    await assert.rejects(current.save(1, 1));
  } finally {
    hooks.unmount();
    grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, true);
  }

  // Isolate the outbound queue. A lost acknowledgment, a second local edit
  // and a concurrent server change must never cause a duplicate or blind retry.
  sql.exec("DELETE FROM book_cashbook; DELETE FROM book_transactions;");
  const exchange = compileUI("../cash-book-sync", {
    "./cash-book-model": model,
    "./cash-book-store": store,
    "./transaction-store": tx,
    "./transaction-model": common["./transaction-model"],
  }) as typeof import("../cash-book-sync");
  const permissions = ["entry.create", "entry.amend", "entry.delete"];
  const remote: model.CashRecord[] = [];
  const sharedStock = shared("b", "a_to_b", null);
  const remoteStock = ["private:" + unmarked, "shared:" + sharedStock];
  let puts = 0,
    lost = true,
    supported = true,
    forbidden = false;
  const requests: string[] = [];
  let interruptedPull: (() => Promise<void>) | undefined;
  const sync = compileUI(
    "../transaction-sync",
    {
      ...common,
      "./hawala-sync": { syncHawalas: async () => {}, hawalaBooksDue: async () => [] },
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./transaction-store": tx,
      "./cash-book-sync": exchange,
      "./inventory-store": {},
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        const endpoint = url.slice(("https://fixture.invalid/v1/vaults/" + vault + "/").length);
        requests.push(endpoint);
        if (endpoint.startsWith("transactions?")) {
          await interruptedPull?.();
          return Response.json({
            transactions: [],
            permissions,
            can_access_transactions: true,
            has_more: false,
            ...(supported && { supports_cashbook: true }),
          });
        }
        if (forbidden)
          return Response.json({ error_code: "transaction_forbidden" }, { status: 403 });
        if (endpoint.startsWith("cashbook?")) {
          const cursor = Number(new URL(url).searchParams.get("after"));
          const records = remote.filter((row) => row.revision > cursor);
          return Response.json({
            records: records.slice(0, 1),
            ...(records.length <= 1 && { stock_tallies: remoteStock }),
            permissions,
            can_access_transactions: true,
            has_more: records.length > 1,
          });
        }
        const [resource, kind, id] = endpoint.split("?")[0].split("/");
        assert.equal(resource, "cashbook");
        assert.equal(init.method, "PUT");
        const { base_revision, ...body } = JSON.parse(String(init.body));
        if (kind !== "day") return Response.json({ error_code: "tally_missing" }, { status: 404 });
        assert.equal(base_revision, remote.filter((r) => r.id === id).at(-1)?.revision ?? 0);
        const row = model.cashRecord({ ...body, id, kind, revision: remote.length + 1 });
        remote.push(row);
        puts++;
        if (lost) {
          lost = false;
          throw new Error("lost response");
        }
        return Response.json(row);
      },
    },
  ) as typeof import("../transaction-sync");
  await save((await read()).day, 500, 450);
  const beforeExclusions = await read();
  assert.ok(get(beforeExclusions, unmarked) && get(beforeExclusions, sharedStock));
  await assert.rejects(sync.syncTransactions(vault, true), /lost response/);
  const excluded = await read();
  assert.equal(get(excluded, unmarked), undefined);
  assert.equal(get(excluded, sharedStock), undefined);
  await assert.rejects(classify(get(beforeExclusions, unmarked), true));
  await save((await read()).day, 500, 460);
  const savedToken = (await read()).day.token;
  await sync.syncTransactions(vault, true);
  assert.equal((await read()).day.token, savedToken);
  assert.equal(puts, 2);
  assert.equal((await read()).day.counted, 460);
  assert.equal(await store.cashCursor(session, vault), 1, "PUT must not skip an unread page");

  const pullStarted = deferred<void>();
  const oldPull = deferred<void>();
  interruptedPull = () => {
    interruptedPull = undefined;
    pullStarted.resolve();
    return oldPull.promise;
  };
  let failures = 0;
  const stopWatching = sync.subscribeTransactions((_, change) => {
    if (change === "failed") failures++;
  });
  const beforeReconnect = requests.length;
  const startedOffline = sync.syncTransactions(vault, true);
  await pullStarted.promise;
  const reconnected = sync.syncTransactions(vault, false, false, { retryActiveFailure: true });
  oldPull.reject(new Error("The old connection dropped"));
  await Promise.all([startedOffline, reconnected]);
  stopWatching();
  const reconnectRequests = requests.slice(beforeReconnect);
  assert.equal(
    reconnectRequests.filter((endpoint) => endpoint.startsWith("transactions?")).length,
    2,
  );
  assert.ok(reconnectRequests.some((endpoint) => endpoint.startsWith("cashbook?")));
  assert.equal(failures, 0, "The stale failure stays hidden when the fresh pass succeeds");

  await save((await read()).day, 500, 470);
  remote.push(
    model.cashRecord({ ...remote[1], mutation_id: randomUUID(), revision: 3, counted_minor: 510 }),
  );
  await sync.syncTransactions(vault, true);
  const conflict = await read();
  assert.equal(conflict.day.problem, true);
  assert.equal(conflict.day.counted, 470);
  assert.equal(puts, 2);
  await change({ discard: true, day: conflict.day });
  assert.equal((await read()).day.counted, 510);
  await classify(get(await read(), debt), true);
  await save((await read()).day, 550, 560);
  await sync.flushTransactions();
  assert.equal(puts, 3, "a missing tally cannot stall unrelated counts");
  assert.equal((await read()).pending, true);
  const stale = await store.nextCash(session, vault, new Set());
  assert.ok(stale && stale !== "blocked" && stale.id === debt);
  sql.prepare("UPDATE entries SET amount_afn=99 WHERE id=?").run(debt);
  await store.rejectCash(session, vault, stale, true);
  assert.equal(get(await read(), debt).cash, null);
  assert.equal(sql.prepare("SELECT 1 FROM book_cashbook WHERE id=?").get(debt), undefined);
  await assert.rejects(
    exchange.exchangeCash(session, vault, async () => ({
      records: [{ ...remote[0], revision: 100, counted_minor: -1 }],
      stock_tallies: [],
      permissions,
      can_access_transactions: true,
      has_more: false,
    })),
  );
  await assert.rejects(
    exchange.exchangeCash(session, vault, async () => ({
      records: [],
      stock_tallies: ["private:bad"],
      permissions,
      can_access_transactions: true,
      has_more: false,
    })),
    /stock exclusions/,
  );
  assert.equal(
    await store.cashCursor(session, vault),
    3,
    "a rejected page cannot advance the cursor",
  );
  await sync.syncTransactions(vault, true);
  assert.equal(await store.cashCursor(session, vault), 4);
  const beforeCheck = requests.length;
  await sync.flushTransactions(vault);
  assert.ok(
    requests.slice(beforeCheck).some((endpoint) => endpoint.startsWith("cashbook?")),
    "the open kaata brings its cash book along",
  );
  sql
    .prepare(
      "INSERT INTO book_inventory(vault_id,kind,id,account_id,confirmed) VALUES(?,'private',?,'',?)",
    )
    .run(vault, unmarked, JSON.stringify({ stock: [{ qty_milli: 1000 }] }));
  remoteStock.length = 0;
  await sync.syncTransactions(vault, true);
  assert.ok(get(await read(), unmarked), "a fresh exclusion list supersedes outdated inventory");
  assert.equal(get(await read(), stock), undefined, "local stock edits still apply");

  // Exercise the same transaction hook as the I gave sheet. An explicit
  // credit sale stays out of the drawer even when money is lent separately.
  const outgoing = (id: string, cash: boolean, shared = false, currency = "AFN") =>
    store.saveOutgoingCash(
      db as unknown as import("../db-tx").SQLiteTx,
      vault,
      session,
      shared ? "shared" : "private",
      id,
      shared ? end - 1 : now,
      currency,
      shared ? 1.25 : 3.29,
      cash,
    );
  const beforeCash = (await read()).day;
  const given = add("debt", 3.29, null);
  const credit = add("debt", 3.29, null);
  await outgoing(given, true);
  await outgoing(credit, false);
  const posted = await read();
  assert.equal(posted.day.expected, beforeCash.expected - 329n);
  assert.equal(posted.day.unclassified, beforeCash.unclassified);
  assert.equal(get(posted, credit).cash, false);
  assert.equal(get(posted, given).cash, true);
  await assert.rejects(outgoing(given, false), "a duplicate create cannot replace a decision");
  await assert.rejects(outgoing(randomUUID(), true, false, "XAU"));
  grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), false, true);
  const count = () => sql.prepare("SELECT COUNT(*) AS n FROM entries").get()?.n;
  const beforeDenied = count();
  await assert.rejects(
    db.withTransactionAsync(async () => outgoing(add("debt", 3.29, null), true)),
  );
  assert.equal(count(), beforeDenied, "losing book access rolls back the linked tally");
  grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, true);

  const proposal = shared("a", "a_to_b", null, "pending");
  const held = randomUUID();
  const refused = randomUUID();
  await outgoing(proposal, true, true);
  await outgoing(held, true);
  await outgoing(refused, true, true);
  const skip = new Set(["private:" + given, "private:" + credit]);
  assert.equal(await store.nextCash(session, vault, skip), null);
  // Only the mark that waits for the other side's answer. The others still
  // wait for their own tally to leave this phone.
  const unanswered = () =>
    sql.prepare(`SELECT m.id FROM book_cashbook m WHERE ${store.unansweredCash}`).all();
  assert.deepEqual(unanswered().map((row) => row.id), [proposal]);
  assert.equal((await read()).day.expected, posted.day.expected);
  sql.prepare("INSERT INTO event_log VALUES(?,?,'entry_created',1)").run(vault, held);
  sql.prepare("INSERT INTO tab_failed_ops VALUES(?,?,'append')").run(vault, refused);
  await store.receiveCash(session, vault, [], true, []);
  assert.equal(
    sql.prepare("SELECT id FROM book_cashbook WHERE id IN (?,?)").get(held, refused),
    undefined,
  );
  sql.prepare("UPDATE tab_entries SET status='accepted' WHERE id=?").run(proposal);
  assert.deepEqual(unanswered(), []);
  const ready = await store.nextCash(session, vault, skip);
  assert.ok(ready && ready !== "blocked" && ready.kind === "shared" && ready.id === proposal);
  assert.equal(ready.direction, "out");
  await store.receiveCash(session, vault, [{ ...ready, revision: 5 }], false);
  assert.equal((await read()).day.expected, posted.day.expected - 125n);
  const draft = {
    from_currency: "USD",
    to_currency: "AFN",
    from_minor: 20000,
    to_minor: 650000,
    date: transactionDay(end),
    note: "Exchange at the market",
  };
  await assert.rejects(store.changeCashExchange(session, vault, draft), "old backend stays gated");
  const migrate = source.match(/async function runMigration067[^`]+`([^`]+)`/)?.[1];
  assert.ok(migrate);
  sql.exec(migrate);
  assert.ok(get(await read(), given), "cash marks survive the exchange schema upgrade");
  await store.receiveCash(session, vault, [], true, [], true);
  enabled = ["AFN", "USD", "XAU"];
  const beforeUsd = (await read(draft.date, "USD")).day;
  const beforeAfn = (await read(draft.date, "AFN")).day;
  await assert.rejects(store.changeCashExchange(session, vault, { ...draft, to_currency: "USD" }));
  await assert.rejects(store.changeCashExchange(session, vault, { ...draft, to_currency: "XAU" }));
  await assert.rejects(store.changeCashExchange(session, vault, { ...draft, to_currency: "EUR" }));
  await store.changeCashExchange(session, vault, draft);
  const usd = await read(draft.date, "USD");
  const afn = await read(draft.date, "AFN");
  assert.equal(usd.day.exchangeOut, 20000n);
  assert.equal(usd.day.expected, beforeUsd.expected - 20000n);
  assert.equal(afn.day.exchangeIn, 650000n);
  assert.equal(afn.day.expected, beforeAfn.expected + 650000n);
  assert.equal(afn.day.income, beforeAfn.income);
  assert.equal(usd.day.spent, beforeUsd.spent);
  assert.equal((await read(date, "USD")).day.exchangeOut, 0n);
  assert.equal((await read(date, "AFN")).day.exchangeIn, 0n);
  const savedExchange = await store.nextCash(session, vault, skip);
  assert.ok(savedExchange && savedExchange !== "blocked" && savedExchange.kind === "exchange");
  assert.deepEqual(await store.nextCash(session, vault, skip), savedExchange, "retry freezes both sides");
  await store.receiveCash(session, vault, [{ ...savedExchange, revision: 6 }], false);
  const originalExchange = get(await read(draft.date), savedExchange.id);
  await store.changeCashExchange(session, vault, { ...draft, to_minor: 655000 }, originalExchange);
  assert.equal((await read(draft.date)).day.exchangeIn, 655000n);
  await store.receiveCash(session, vault, [model.cashRecord({
    ...savedExchange, to_minor: 640000, revision: 7, mutation_id: randomUUID(),
  })], true);
  const conflicted = await read(draft.date);
  assert.equal(conflicted.day.exchangeIn, 640000n, "a rejected edit uses the confirmed exchange");
  assert.ok(get(conflicted, savedExchange.id).problem);
  await assert.rejects(store.changeCashExchange(session, vault, "void", originalExchange));
  assert.deepEqual(await store.correctCashExchange(session, vault, originalExchange, "delete"), {
    ok: false, reason: "changed",
  });
  await store.changeCashExchange(session, vault, "discard", get(conflicted, savedExchange.id));
  const confirmedExchange = get(await read(draft.date), savedExchange.id);
  assert.deepEqual(await store.correctCashExchange(session, vault, confirmedExchange, "delete"), {
    ok: true, value: undefined,
  });
  const voidedExchange = await store.nextCash(session, vault, skip);
  assert.ok(voidedExchange && voidedExchange !== "blocked" && voidedExchange.kind === "exchange" && voidedExchange.voided);
  await store.receiveCash(session, vault, [{ ...voidedExchange, revision: 8 }], false);
  assert.equal((await read(draft.date, "USD")).day.expected, beforeUsd.expected);
  assert.equal((await read(draft.date, "AFN")).day.expected, beforeAfn.expected);
  assert.equal((await read(draft.date, "AFN")).day.counted, beforeAfn.counted);
  supported = false;
  await tx.writeTransaction(session, vault, {
    ...sale,
    bill: { ...bill, paid_minor: sale.amount_minor },
  });
  requests.length = 0;
  await sync.syncTransactions(vault);
  assert.deepEqual(requests, ["transactions?after=0"], "old servers keep new bill fields queued");
  supported = true;
  sql.exec("DELETE FROM book_transactions");
  const correctionExpense = { ...sale, kind: "expense" as const, amount_minor: 100 };
  const expenseId = await tx.writeTransaction(session, vault, correctionExpense);
  const expenseVersion = async () => (
    await tx.withBookStore(session, vault, "read", (db, caps) => tx.readTransactionRows(db, vault, caps))
  ).find((row) => row.id === expenseId);
  const originalExpense = await expenseVersion();
  assert.ok(originalExpense);
  assert.deepEqual(await tx.correctTransaction(session, vault, originalExpense, { ...correctionExpense, amount_minor: 200 }), {
    ok: true, value: expenseId,
  });
  assert.deepEqual(await tx.correctTransaction(session, vault, originalExpense, "delete"), {
    ok: false, reason: "changed",
  });
  const editedExpense = await expenseVersion();
  assert.ok(editedExpense);
  assert.deepEqual(await tx.correctTransaction(session, vault, editedExpense, "delete"), { ok: true, value: expenseId });
  forbidden = true;
  await assert.rejects(sync.syncTransactions(vault, true));
  await assert.rejects(read(), "cash access revoked while syncing must clear access locally");
  sql.close();
  console.log(
    "PASS cash book: receipts, marks, bills, carry, counts, exchanges, isolation, permissions, queues and recovery",
  );
}
void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
