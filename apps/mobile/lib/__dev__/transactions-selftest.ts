// In-memory SQLite + simulated two-phone responses. No Expo app or live account.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { compileUI } from "./ui-fixture";
import { Mutex } from "../util/mutex";
import * as model from "../transaction-model";
import * as inventory from "../inventory-model";
import * as grants from "../transaction-access";
import * as inventoryState from "../inventory-state";
import { transactionCopy } from "../transaction-copy";
import {
  formatTransactionAmount,
  transactionDay,
  transactionSearch,
  transactionTime,
  transactionTotals,
} from "../transaction-view";

const sale: model.TransactionInput = {
  kind: "sale",
  amount_minor: 29,
  currency: "AFN",
  category: "Food",
  date: "2024-02-29",
  note: "Bread",
};
const example: model.BookTransaction = {
  ...sale,
  deleted: false,
  id: randomUUID(),
  revision: 1,
  mutation_id: randomUUID(),
  status: "saved",
};

async function main() {
  const mixed: model.BookTransaction[] = [
    example,
    { ...example, kind: "income", amount_minor: 51 },
    { ...example, kind: "purchase", amount_minor: 9 },
    { ...example, kind: "expense", amount_minor: 12 },
    { ...example, currency: "IRT" },
    { ...example, deleted: true },
  ];
  assert.deepEqual(transactionTotals(mixed, "AFN"), {
    income: BigInt(80),
    expenses: BigInt(21),
    net: BigInt(59),
  });
  assert.equal(formatTransactionAmount(-345020), "−3,450.20");
  assert.equal(formatTransactionAmount(BigInt("9007199254740993")), "90,071,992,547,409.93");
  assert.equal(transactionDay(transactionTime(sale.date)), sale.date);
  assert.deepEqual(transactionSearch([example], "food ۰٫۲۹", transactionCopy.en), [example]);
  for (const invalid of [
    { amount_minor: -1 },
    { amount_minor: 0 },
    { amount_minor: 1.5 },
    { amount_minor: 1000000000000 },
    { date: "2026-02-29" },
    { date: "1899-01-01" },
    { note: "\0" },
    { category: "a".repeat(61) },
    { currency: "usd" },
    { kind: "debt" },
  ])
    assert.throws(() => model.transactionInput({ ...sale, ...invalid } as model.TransactionInput));
  const sql = new DatabaseSync(":memory:");
  const schema = readFileSync(require.resolve("../db"), "utf8").match(
    /CREATE TABLE IF NOT EXISTS book_transactions [^`]+/,
  )?.[0];
  assert.ok(schema);
  sql.exec(schema);
  const stockSchema = readFileSync(require.resolve("../db"), "utf8").match(
    /CREATE TABLE IF NOT EXISTS book_inventory [^`]+/,
  )?.[0];
  assert.ok(stockSchema);
  sql.exec(stockSchema);
  sql.exec(`CREATE TABLE entries(id,vault_id,type,is_deleted);
    CREATE TABLE event_log(event_id,vault_id,target_id,event_type,rejected_at,server_acked_at);
    CREATE TABLE credit_admission_intents(event_id,vault_id,status);
    CREATE TABLE tab_entries(id,tab_id,voided_by_entry_id,local_pending,local_action_pending);
    CREATE TABLE tab_links(tab_id,vault_id);
    CREATE TABLE tab_outbox(id,vault_id,op);
    CREATE TABLE tab_failed_ops(id,vault_id,op);`);
  sql.exec("CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT)");
  const db = {
    runAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).run(...args),
    getFirstAsync: async (query: string, ...args: SQLInputValue[]) =>
      sql.prepare(query).get(...args),
    getAllAsync: async (query: string, ...args: SQLInputValue[]) => sql.prepare(query).all(...args),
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
  const vault = randomUUID();
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  let active: string = vault,
    gold = true,
    forbidden = false,
    stockDenied = false,
    hiddenStock: Record<string, number> = {},
    limited = false,
    role: string | null = "owner";
  const guard = async (s: typeof session, run: () => Promise<unknown>) => {
    assert.equal(s, session);
    return run();
  };
  const common = {
    "./pro": { hasGold: () => gold },
    "./inventory-model": inventory,
    "./transaction-access": grants,
    "./receipt-method": require("../receipt-method"),
    "./auth": {
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./db-tx": {
      getDb: async () => db,
      getActiveVaultIdSyncMaybe: () => active,
      isLimitedVault: () => limited,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) =>
        sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value),
    },
    "./transaction-model": model,
  };
  const inventoryStore = {};
  const store = compileUI("../transaction-store", {
    ...common,
    "./inventory-store": inventoryStore,
    "expo-crypto": { randomUUID },
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => role },
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
    "./vault-roles": require("../vault-roles"),
  });
  const stock = Object.assign(
    inventoryStore,
    compileUI("../inventory-store", {
      ...common,
      "expo-crypto": { randomUUID },
      "./transaction-store": store,
      "./inventory-state": inventoryState,
    }),
  );
  const write = (
    edit: model.TransactionInput | "delete" | "discard",
    original?: model.BookTransaction,
  ) => store.writeTransaction(session, vault, edit, original);
  const rows = async (): Promise<model.BookTransaction[]> =>
    (await store.readTransactions(session, vault)).rows;
  let remote: model.TransactionRecord | undefined;
  let puts = 0;
  const sync = compileUI(
    "../transaction-sync",
    {
      ...common,
      "./api": { getBackendUrl: async () => "https://fixture.invalid" },
      "./transaction-store": store,
      "./inventory-store": stock,
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        const stockEndpoint = "https://fixture.invalid/v1/vaults/" + vault + "/inventory";
        if (url.startsWith(stockEndpoint + "/") && init.method === "PUT") {
          const [kind, id] = url.slice(stockEndpoint.length + 1).split("/");
          const { base_revision, ...fields } = JSON.parse(String(init.body));
          return Response.json({ ...fields, kind, id, revision: base_revision + 1 });
        }
        if (url.startsWith(stockEndpoint + "?")) {
          if (stockDenied) return Response.json({ error_code: "pro_required" }, { status: 403 });
          return Response.json({
            records: [],
            ...(forbidden && { transaction_stock_milli: hiddenStock }),
            has_more: false,
            permissions: ["entry.create", "entry.amend"],
          });
        }
        const endpoint = "https://fixture.invalid/v1/vaults/" + vault + "/transactions";
        assert.ok(url.startsWith(endpoint));
        if (init.method === "GET") {
          if (forbidden)
            return Response.json({ error_code: "transaction_forbidden" }, { status: 403 });
          const after = Number(new URL(url).searchParams.get("after"));
          return Response.json({
            can_access_transactions: true,
            transactions: remote && remote.revision > after ? [remote] : [],
            has_more: false,
            permissions: ["entry.create", "entry.amend", "entry.delete"],
          });
        }
        const { base_revision, ...fields } = JSON.parse(String(init.body));
        assert.equal(base_revision, remote?.revision ?? 0);
        assert.equal(init.method, "PUT");
        if (fields.deleted)
          assert.deepEqual(model.transactionInput(fields), model.transactionInput(remote!));
        remote = model.transactionRecord({
          ...fields,
          id: url.split("/").pop(),
          revision: base_revision + 1,
        });
        if (++puts === 1) throw new Error("lost reply");
        return Response.json(remote);
      },
    },
  );
  try {
    gold = false;
    await assert.rejects(write({ ...sale, currency: "XAU" }));
    await assert.rejects(store.readTransactions(session, vault, true));
    gold = true;
    await write(sale);
    const [first] = await rows();
    assert.equal(first.status, "pending");
    assert.equal(
      sql.prepare("SELECT value FROM app_meta WHERE key='book_transactions_changes'").get()?.value,
      "1",
      "a sale alone counts as new data for a portable cloud backup",
    );
    await write("delete", first);
    assert.equal((await rows()).length, 0);
    await write(sale);
    stockDenied = true;
    await assert.rejects(sync.syncTransactions(vault), /lost reply/);
    stockDenied = false;
    await write({ ...sale, amount_minor: 60 }, (await rows())[0]);
    await sync.syncTransactions(vault);
    const [saved] = await rows();
    assert.equal(puts, 2, "only create and its following edit are sent");
    assert.equal(saved.status, "saved");
    assert.equal(saved.amount_minor, 60);
    assert.equal(
      await store.transactionCursor(session, vault),
      1,
      "PUT never skips unread changes",
    );
    await write({ ...sale, amount_minor: 75 }, saved);
    remote = { ...remote!, revision: 3, amount_minor: 71, mutation_id: randomUUID() };
    await sync.syncTransactions(vault);
    const [conflict] = await rows();
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.amount_minor, 75);
    assert.equal(conflict.server?.amount_minor, 71);
    await assert.rejects(write(sale, saved));
    await write("discard", conflict);
    assert.equal((await rows())[0].amount_minor, 71);
    await write(sale, (await rows())[0]);
    await write("delete", (await rows())[0]);
    await sync.syncTransactions(vault);
    assert.equal((await rows()).length, 0);
    assert.equal(puts, 3);
    const product = {
      kind: "product",
      name: "Rice",
      sku: "R",
      unit: "kg",
      category: "Food",
      opening_milli: 10000,
      currency: "AFN",
      price_minor: 1000,
      cost_minor: 800,
      low_milli: 2000,
      archived: false,
    };
    await stock.saveInventory(session, vault, product);
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "r" }));
    const view = async () => {
      const snapshot = await store.readTransactions(session, vault, true);
      return inventory.inventoryView(snapshot.inventory, snapshot.rows);
    };
    const [rice] = (await view()).products;
    const onHand = async () => (await view()).products[0].on_hand_milli;
    const line = { product_id: rice.id, qty_milli: 1500, unit_minor: rice.price_minor };
    gold = false;
    await assert.rejects(write({ ...sale, stock: [line] }));
    gold = true;
    await write({ ...sale, stock: [line] });
    assert.equal(await onHand(), 8500);
    await write({ ...sale, note: "price only" }, (await rows())[0]);
    assert.equal(await onHand(), 8500);
    await write({ ...sale, stock: [{ ...line, qty_milli: 2500 }] }, (await rows())[0]);
    assert.equal(await onHand(), 7500);
    await write({ ...sale, kind: "purchase", stock: [line] }, (await rows())[0]);
    assert.equal(await onHand(), 11500);
    await write({ ...sale, stock: [] }, (await rows())[0]);
    assert.equal(await onHand(), 10000);
    await write("delete", (await rows())[0]);
    await stock.saveInventory(session, vault, {
      kind: "adjustment",
      product_id: rice.id,
      delta_milli: -500,
      note: "Damage",
      date: sale.date,
    });
    assert.equal(await onHand(), 9500);
    const entry = randomUUID(),
      event = randomUUID();
    sql.prepare("INSERT INTO entries VALUES (?,?,'debt',0)").run(entry, vault);
    sql
      .prepare("INSERT INTO event_log VALUES (?,?,?,'entry_created',NULL,NULL)")
      .run(event, vault, entry);
    const attach = () =>
      stock.saveTallyInventory(
        db,
        vault,
        session,
        entry,
        "private",
        "debt",
        sale.date,
        { stock: [line] },
        false,
        event,
      );
    await assert.rejects(
      db.withTransactionAsync(async () => {
        await attach();
        throw new Error("aborted");
      }),
    );
    assert.equal(await onHand(), 9500);
    await attach();
    assert.equal(await onHand(), 8000);
    sql.prepare("INSERT INTO credit_admission_intents VALUES (?,?,'pending')").run(event, vault);
    assert.equal(await onHand(), 9500, "credit holds do not sell goods");
    sql.exec("DELETE FROM credit_admission_intents");
    const amendment = randomUUID();
    sql
      .prepare("INSERT INTO event_log VALUES (?,?,?,'entry_amended',NULL,NULL)")
      .run(amendment, vault, entry);
    const original = (await store.readTransactions(session, vault, true)).inventory.find(
      (item: inventory.InventoryRow) => item.kind === "private",
    );
    await stock.saveTallyInventory(
      db,
      vault,
      session,
      entry,
      "private",
      "debt",
      sale.date,
      { stock: [{ ...line, qty_milli: 3000 }], original },
      true,
      amendment,
    );
    assert.equal(await onHand(), 6500);
    sql.prepare("UPDATE event_log SET rejected_at=1 WHERE event_id=?").run(amendment);
    assert.equal(
      await onHand(),
      8000,
      "a refused second edit restores the original offline stock quantity",
    );
    sql.exec("UPDATE entries SET is_deleted=1");
    assert.equal(await onHand(), 9500, "deleting a loan restores units");
    sql.exec("UPDATE entries SET is_deleted=0");
    sql.exec("UPDATE event_log SET rejected_at=1");
    assert.equal(await onHand(), 9500, "a refused loan has no effect");
    const shared = randomUUID();
    sql.prepare("INSERT INTO tab_links VALUES ('t',?)").run(vault);
    sql.prepare("INSERT INTO tab_entries VALUES (?,'t',NULL,1,0)").run(shared);
    await stock.saveTallyInventory(
      db,
      vault,
      session,
      shared,
      "shared",
      "payment",
      sale.date,
      { stock: [line] },
      false,
    );
    assert.equal(await onHand(), 11000);
    sql.exec("UPDATE tab_entries SET voided_by_entry_id='void'");
    assert.equal(await onHand(), 9500, "voids reverse received stock");
    role = "manager";
    await assert.rejects(rows(), "an old owner decision is not a manager grant");
    await assert.rejects(write(sale));
    role = "viewer";
    const older = grants.beginTransactionCheck();
    await assert.rejects(store.receiveTransactions(session, vault, [], ["entry.create"]));
    const seat = {
      vault_id: vault,
      role: "viewer",
      name: "Shop",
      members_count: 2,
      created_at_ms: 1,
      vault_epoch: 1,
    };
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), [seat]);
    await assert.rejects(rows(), "missing grant on an older server fails closed");
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), [
      { ...seat, can_access_transactions: true },
    ]);
    assert.equal((await rows()).length, 0);
    assert.equal(
      grants.canAccessTransactions({ ...session, bindingVersion: 2 }, vault, false),
      false,
    );
    assert.equal(
      grants.canAccessTransactions({ ...session, accountId: randomUUID() }, vault, false),
      false,
    );
    await assert.rejects(write(sale));
    await assert.rejects(stock.saveInventory(session, vault, { ...product, sku: "X" }));
    role = "clerk";
    await write(sale);
    await assert.rejects(write("delete", (await rows())[0]));
    forbidden = true;
    hiddenStock = { [rice.id]: -500 };
    await store.setBookDenied(session, vault, true);
    await sync.syncTransactions(vault);
    grants.setTransactionAccess(session, vault, older, true, false);
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    const redacted = await store.readTransactions(session, vault, true);
    assert.equal(redacted.canAccessTransactions, false);
    assert.deepEqual(redacted.rows, []);
    const privateStock = inventory.inventoryView(
      redacted.inventory,
      redacted.rows,
      redacted.transactionStockMilli,
    );
    assert.equal(privateStock.products[0].on_hand_milli, 9000);
    assert.ok(privateStock.movements.every((m) => m.kind !== "sale" && m.kind !== "purchase"));
    assert.throws(() => inventory.parseTransactionStock({ bad: 5 }));
    assert.throws(() => inventory.parseTransactionStock({ [rice.id]: 0.5 }));
    grants.setTransactionAccess(session, vault, grants.beginTransactionCheck(), true, false);
    assert.equal((await rows()).length, 1, "denial preserved the member's unsynced work");
    grants.applyTransactionListings(session, grants.beginTransactionCheck(), []);
    await assert.rejects(rows(), "a removed seat loses access before the next transaction request");
    limited = true;
    await assert.rejects(rows());
    await assert.rejects(write(sale));
    limited = false;
    role = null;
    await assert.rejects(rows());
    role = "owner";
    active = randomUUID();
    await assert.rejects(rows());
    await assert.rejects(write(sale));
  } finally {
    sql.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
