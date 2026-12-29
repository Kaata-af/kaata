import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as tx from "../transaction-model";
import * as grants from "../transaction-access";
import { inventoryView, type InventoryRow } from "../inventory-model";
import { transactionTotals } from "../transaction-view";
import { deriveCashBook } from "../cash-book-model";
import { Mutex } from "../util/mutex";
import { compileUI } from "./ui-fixture";

// Use real book outbox, projection appliers, date guards, money and stock
// math. Substitute only the native database, keys, catalog and transport.
async function main() {
  const sql = new DatabaseSync(":memory:");
  const schema = readFileSync(require.resolve("../db"), "utf8");
  sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS book_transactions [^`]+/)![0]);
  sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS tally_media_outbox [^`]+/)![0]);
  sql.exec(schema.match(/CREATE TABLE IF NOT EXISTS book_inventory [^`]+/)![0]);
  sql.exec(`CREATE TABLE app_meta(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE users(id TEXT PRIMARY KEY,is_local_self INTEGER,display_name TEXT);
 CREATE TABLE vaults(id TEXT PRIMARY KEY,currency TEXT,legacy_currency TEXT);
 CREATE TABLE relationships(id TEXT PRIMARY KEY,vault_id TEXT,user_b_id TEXT,archived_at INTEGER);
 CREATE TABLE entries(id TEXT PRIMARY KEY,vault_id TEXT,relationship_id TEXT,type TEXT,amount_afn NUMERIC,currency TEXT,original_currency TEXT,created_at INTEGER,updated_at INTEGER,note TEXT,proposed_by_user_id TEXT,current_event_id TEXT,is_deleted INTEGER,is_settled INTEGER,accepted_at INTEGER,disputed_at INTEGER,disputed_reason TEXT,settled_at INTEGER,deleted_at INTEGER,field_hlcs TEXT);
 CREATE TABLE settlements(vault_id TEXT,relationship_id TEXT,currency TEXT,settled_at_ms INTEGER);
 CREATE TABLE tab_links(tab_id TEXT,vault_id TEXT,relationship_id TEXT,role TEXT,currency TEXT,history_order TEXT,closed_at INTEGER,linked_at INTEGER,other_joined_at INTEGER,unjoined_invitation INTEGER);
 CREATE TABLE tab_entries(tab_id TEXT,created_by TEXT,kind TEXT,status TEXT,local_pending INTEGER,local_action_pending INTEGER,voided_by_entry_id TEXT);`);
  const db = {
    getFirstAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).get(...args),
    getAllAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).all(...args),
    runAsync: async (q: string, ...args: SQLInputValue[]) => sql.prepare(q).run(...args),
    withTransactionAsync: async (run: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await run();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const person = randomUUID(),
    vault = randomUUID(),
    relationship = randomUUID(),
    device = randomUUID(),
    product = randomUUID();
  sql.prepare("INSERT INTO users VALUES(?,0,'Sample')").run(person);
  sql.prepare("INSERT INTO relationships VALUES(?,?,?,NULL)").run(relationship, vault, person);
  sql.prepare("INSERT INTO vaults VALUES(?,'AFN','AFN')").run(vault);
  const session = { accountId: randomUUID(), jwt: "test", bindingVersion: 1 };
  const hlc = require("../hlc");
  const scope = require("../currency-scope");
  const clock = compileUI("../projection/field-hlc", {
    "../hlc": hlc,
    "../db": { FIELD_HLC_INIT: { pms: 0, l: 0, did: "" } },
  });
  const entries = compileUI("../projection/entries", {
    "./field-hlc": clock,
    "./errors": require("../projection/errors"),
    "../entry-date": require("../entry-date"),
    "../currency-scope": scope,
    "../money": require("../money"),
    "../hlc": hlc,
    "../receipt-method": require("../receipt-method"),
  });
  const stock = {
    kind: "product",
    id: product,
    opening_milli: 12000,
    status: "saved",
  } as Extract<InventoryRow, { kind: "product" }>;
  let deferred = false,
    gold = true,
    failReplacementNote = false,
    notifications = 0;
  const guard = async (s: unknown, work: () => Promise<unknown>) => {
    if (s && typeof s === "object" && "rialFeedVersion" in s)
      assert.deepEqual(s, { ...session, rialFeedVersion: "0" });
    else assert.equal(s, session);
    return work();
  };
  const common = {
    "expo-crypto": { randomUUID },
    "./auth": {
      captureCurrentSession: async () => session,
      applyForCurrentSession: guard,
      applyForUnchangedLocalSession: guard,
    },
    "./credit-admission": { hardLimitApplies: async () => deferred },
    "./db-tx": {
      getInstallIdSync: () => device,
      getDb: async () => db,
      getActiveVaultIdSyncMaybe: () => vault,
      isLimitedVault: () => false,
      getAppMetaInTx: async (_: unknown, key: string) =>
        sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key)?.value ?? null,
      setAppMetaInTx: async (_: unknown, key: string, value: string) => {
        if (failReplacementNote && key.startsWith("bill_replacement:"))
          throw new Error("Could not store replacement note");
        return sql.prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)").run(key, value);
      },
    },
    "./inventory-model": require("../inventory-model"),
    "./transaction-model": tx,
    "./transaction-access": grants,
    "./inventory-access": require("../inventory-access"),
    "./tally-note-policy": { readCurrentTallyNoteRole: async () => "owner" },
    "./pro": { hasGold: () => gold },
    "./receipt-method": require("../receipt-method"),
    "./ledger-events": { emitLedgerApplied: () => notifications++ },
    "./inventory-store": {
      requireProducts: async (
        _: unknown,
        v: string,
        _id: string,
        stock: { product_id: string }[],
      ) => {
        assert.equal(v, vault);
        assert.equal(stock[0].product_id, product);
      },
      inventoryCursor: async () => 0,
      receiveInventory: async () => {},
      nextInventory: async () => null,
    },
  };
  const posting = compileUI("../bill-posting", {
    ...common,
    "./bill-rollback": require("../bill-rollback"),
    "./tabs/history": require("../tabs/history"),
    "./hlc": hlc,
    "./money": require("../money"),
    "./projection/entries": entries,
    "./currency-scope": scope,
    "./entry-date": require("../entry-date"),
    "./event-log": {
      stampSignature: async (e: any) => {
        assert.equal(e.vault_id, vault);
        assert.equal(e.actor_account_id, session.accountId);
        return { event_sig_b64: "signed", signer_device_pubkey: "public" };
      },
    },
  });
  const file = {
    id: randomUUID(),
    uri: "file:///cache/receipt.jpg",
    kind: "image",
    content_type: "image/jpeg",
  } as const;
  const media = compileUI("../tally-media", {
    ...common,
    "./api": {},
    "./util/mutex": { Mutex },
    "./tally-media-format": require("../tally-media-format"),
    "./product-photo-cache": {},
    "expo-file-system": {
      File: class {
        size = 3;
        exists = true;
        bytes = async () => new Uint8Array([4, 5, 6]);
      },
    },
  });
  let mediaFlushes = 0;
  const queued = () =>
    sql
      .prepare(
        "SELECT entry_id,bill_mutation,hex(data) AS bytes FROM tally_media_outbox WHERE scope='bill'",
      )
      .all();
  const store = compileUI("../transaction-store", {
    "./deletion-undo-state": require("../deletion-undo-state"),
    "./profit-data": { readSaleCosts: async () => new Map(), readCommissions: async () => [] },
    ...common,
    "./tally-media": { ...media, flushTallyMedia: async () => mediaFlushes++ },
    "./bill-posting": posting,
    "./bill-replacement-state": require("../bill-replacement-state"),
    "./projection": { applyEventMutex: new Mutex() },
    "./limited-access": { restrictedVisibility: () => false },
    "./vault-roles": require("../vault-roles"),
    "./vault-custom-role-policy": {
      readCachedCustomRole: async () => null,
      customRoleAllowsAction: () => true,
    },
  }) as typeof import("../transaction-store");
  const requests: any[] = [];
  let outcome: "missing" | "ok" | "lost" | "refused" | "older" | "invalid" = "missing",
    revision = 0,
    rejectQuote = false,
    supportsBillCosts = false,
    supportsQuotes = false,
    supportsDetails = true,
    supports = true;
  let supportsReplacements = true;
  let competingReplacementId: string | undefined;
  const claims: unknown[] = [];
  let transactionPage: ((after: number) => Response) | undefined;
  const { syncTransactions } = compileUI(
    "../transaction-sync",
    {
      ...common,
      "./hawala-sync": { syncHawalas: async () => {}, hawalaBooksDue: async () => [] },
      "./bill-posting": posting,
      "./api": { getBackendUrl: async () => "https://test.invalid" },
      "./transaction-store": store,
      "./currency-sync": require("../currency-sync"),
    },
    {
      fetch: async (url: string, init: RequestInit) => {
        if (url.includes("/inventory?"))
          return Response.json({
            records: [],
            has_more: false,
            permissions: ["entry.create", "inventory.read", "inventory.use", "inventory.manage"],
          });
        if (transactionPage && url.includes("transactions?"))
          return transactionPage(Number(new URL(url).searchParams.get("after")));
        if (url.includes("transactions?"))
          return Response.json({
            transactions: [],
            has_more: false,
            permissions: ["entry.create", "entry.amend", "entry.delete"],
            supports_cashbook: true,
            supports_bill_links: supports,
            supports_bill_details: supportsDetails,
            ...(supportsBillCosts && { supports_bill_costs: true }),
            ...(supportsQuotes && { supports_bill_quotes: true }),
            supports_bill_replacements: supportsReplacements,
            can_access_transactions: true,
          });
        const body = JSON.parse(String(init.body));
        const id = url.split("/transactions/")[1].split("/")[0];
        const change = body.transaction ?? body;
        if (rejectQuote && change.bill?.items.some((item: tx.BillItem) => item.price_quote)) {
          rejectQuote = false;
          return Response.json({ error_code: "invalid_transaction" }, { status: 400 });
        }
        if (change.replacement) {
          claims.push(change.replacement);
          if (competingReplacementId)
            return Response.json({
              error_code: "bill_replacement_conflict", replacement_id: competingReplacementId,
            }, { status: 409 });
          delete change.replacement;
        }
        if (body.event) {
          assert.ok(url.endsWith("/bill"));
          assert.equal(body.event.event_id, body.transaction.mutation_id);
          assert.equal(body.event.payload.bill_balance, true);
          const target = sql.prepare("SELECT id FROM relationships WHERE vault_id=? AND user_b_id=?")
            .get(vault, body.transaction.bill.customer_id);
          assert.equal(body.event.relationship_id, target?.id);
          assert.equal(body.event.hlc.device_id, device);
          assert.equal(body.event.event_sig_b64, "signed");
          assert.equal(body.transaction.posting, undefined);
          requests.push(body);
          if (outcome === "missing")
            return Response.json({ error_code: "customer_missing" }, { status: 404 });
          if (outcome === "refused")
            return Response.json({ error_code: "credit_limit_exceeded" }, { status: 422 });
          if (outcome === "older" || outcome === "invalid")
            return Response.json({
              error_code: "invalid_transaction",
              ...(outcome === "invalid" && { supports_bill_costs: true }),
            }, { status: 400 });
          if (outcome === "lost") throw Error("Lost reply");
        }
        return Response.json({ ...(body.transaction ?? body), id, revision: ++revision });
      },
    },
  );
  const read = async () => (await store.readTransactions(session, vault)).rows;
  const write = (input: tx.TransactionInput | "delete" | "discard", row?: tx.BookTransaction) =>
    store.writeTransaction(session, vault, input, row);
  const balance = () =>
    sql
      .prepare(
        "SELECT COALESCE(SUM(amount_afn),0) AS total FROM entries WHERE is_deleted=0 AND deleted_at IS NULL",
      )
      .get()?.total;
  const onHand = async () => inventoryView([stock], await read()).products[0].on_hand_milli;
  const sale = (paid_minor: number, qty_milli = 2000): tx.TransactionInput => {
    const line = { product_id: product, unit_minor: 30000, qty_milli };
    return {
      kind: "sale",
      currency: "AFN",
      date: "2026-12-17",
      category: "",
      note: "",
      amount_minor: qty_milli * 30 - 1000,
      payment_method: "cash",
      stock: [line],
      bill: {
        customer: "Sample",
        customer_id: person,
        items: [{ name: "Tea", ...line }],
        discount_minor: 1000,
        paid_minor,
      },
    };
  };
  const bad = sale(9000);
  delete bad.bill!.customer_id;
  await assert.rejects(write(bad), { code: "bill_customer_missing" });
  gold = false;
  await assert.rejects(write(sale(9000)));
  await assert.rejects(store.writeTransaction(session, vault, sale(9000), undefined, [file]));
  gold = true;
  await assert.rejects(
    store.writeTransaction(session, vault, sale(9000), undefined, [file, file]),
    /UNIQUE/,
  );
  assert.deepEqual(queued(), [], "a duplicate file aborts every insertion");
  assert.equal(balance(), 0, "a failed attachment also rolls back customer debt");
  assert.equal(
    (await read()).length,
    0,
    "a failed attachment cannot leave a sale or stock posting",
  );
  assert.throws(() => tx.transactionInput({ ...sale(9000), stock: [] }));
  sql
    .prepare("INSERT INTO tab_links(vault_id,relationship_id) VALUES(?,?)")
    .run(vault, relationship);
  await assert.rejects(write(sale(9000)), { code: "bill_requires_private_customer" });
  sql.exec("DELETE FROM tab_links");
  await store.writeTransaction(session, vault, sale(9000), undefined, [file]);
  const [first] = await read();
  assert.equal(queued()[0].bill_mutation, first.mutation_id);
  assert.equal(
    queued()[0].entry_id,
    first.id,
    "the sale owns the receipt, never its balance entry",
  );
  assert.equal(queued()[0].bytes, "040506");
  assert.equal(balance(), 500);
  assert.equal(await onHand(), 10000);
  await write(sale(19000), (await read())[0]);
  assert.equal(
    queued()[0].bill_mutation,
    (await read())[0].mutation_id,
    "an offline edit keeps its file",
  );
  assert.equal(balance(), 400);
  assert.equal(await onHand(), 10000);
  await write("delete", (await read())[0]);
  assert.deepEqual(queued(), [], "deleting an unconfirmed bill removes its drafts");
  assert.equal(balance(), 0);
  assert.equal(await onHand(), 12000);
  // The same sale must produce four different figures in the four books.
  const demo = sale(10000);
  demo.bill!.number = "QA-77";
  demo.bill!.discount_minor = 0;
  demo.amount_minor = 60000;
  stock.opening_milli = 10000;
  await write(demo);
  const demoRows = await read();
  assert.equal(
    sql.prepare("SELECT note FROM entries WHERE id=?").get(demoRows[0].bill!.entry_id!)?.note,
    "#QA-77",
  );
  assert.equal(
    inventoryView([stock], demoRows).movements.find((item) => item.id === demoRows[0].id)
      ?.billNumber,
    "QA-77",
  );
  assert.equal(await onHand(), 8000);
  assert.equal(balance(), 500);
  assert.equal(transactionTotals(demoRows, "AFN").income, 60000n);
  const drawer = deriveCashBook(
    "AFN",
    demo.date,
    ["AFN"],
    ["AFN"],
    { canCreate: true, canEdit: true, owner: session.accountId },
    [],
    [],
    demoRows,
    false,
  );
  assert.equal(drawer.day.income, 10000n);
  supportsDetails = false;
  await syncTransactions(vault);
  assert.equal(
    requests.length,
    0,
    "Do not send a numbered bill to a server that rejects its fields",
  );
  supportsDetails = true;
  await write("delete", demoRows[0]);
  stock.opening_milli = 12000;
  const foreign = sale(9000);
  foreign.bill!.items[0].price_quote = "USD:1/60";
  const id = await store.writeTransaction(session, vault, foreign, undefined, [file]);
  const get = async () => (await read()).find((r) => r.id === id)!;
  const original = await get();
  assert.equal(original.bill?.relationship_id, relationship);
  const debt = original.bill?.entry_id;
  supports = false;
  await syncTransactions(vault);
  assert.equal(requests.length, 0);
  supports = true;
  sql
    .prepare(
      "INSERT INTO book_inventory(vault_id,kind,id,account_id,pending) VALUES(?,'product',?,?,?)",
    )
    .run(vault, product, session.accountId, JSON.stringify({ archived: false }));
  const expense: tx.TransactionInput = {
    kind: "expense",
    currency: "AFN",
    date: "2026-12-17",
    amount_minor: 100,
    category: "",
    note: "",
  };
  await write(expense);
  await syncTransactions(vault);
  assert.equal(
    (await read()).find((row) => row.kind === "expense")?.status,
    "saved",
    "an offline product must not stall unrelated expenses",
  );
  assert.equal(requests.length, 0, "the linked debt waits for its product");
  assert.equal(balance(), 500);
  assert.equal(await onHand(), 10000);
  sql.exec(`UPDATE book_inventory SET confirmed='{"archived":true}'`);
  await syncTransactions(vault);
  assert.equal(requests.length, 0, "a queued product restore also precedes the bill");
  sql.exec("UPDATE book_inventory SET confirmed=pending,pending=NULL");
  const other = await write(expense);
  await syncTransactions(vault);
  assert.equal(
    (await read()).find((row) => row.id === other)?.status,
    "saved",
    "an offline customer must not stall other sales",
  );
  await assert.rejects(write(sale(49000), await get()), { code: "bill_pending" });
  outcome = "lost";
  await assert.rejects(syncTransactions(vault), /Lost reply/);
  assert.equal(
    queued()[0].bill_mutation,
    original.mutation_id,
    "never upload ahead of acknowledgement",
  );
  outcome = "ok";
  await syncTransactions(vault);
  assert.deepEqual(requests[0], requests[2], "lost replies retry one frozen signed mutation");
  assert.equal(original.bill!.items[0].price_quote, "USD:1/60");
  assert.ok(!JSON.stringify(requests).includes("price_quote"), "legacy server receives the whole sale without the quote");
  assert.equal((await get()).bill!.items[0].price_quote, undefined);
  assert.equal(requests[0].event.payload.amount_afn, 500);
  assert.equal(requests[0].event.payload.occurred_at_ms, Date.parse("2026-12-17T12:00:00Z"));
  assert.equal((await get()).status, "saved");
  assert.equal(queued()[0].bill_mutation, null, "acknowledged sale releases the file");
  assert.equal(mediaFlushes, 1);
  assert.ok(
    !JSON.stringify(requests).includes(file.uri),
    "draft URIs are never part of the sale payload",
  );
  assert.equal(balance(), 500);
  supportsQuotes = true;
  const quoted = sale(60000, 3000);
  quoted.bill!.items[0].price_quote = "USD:1/60";
  await write(quoted, await get());
  assert.equal(balance(), 290);
  assert.equal(await onHand(), 9000);
  await syncTransactions(vault);
  assert.equal((await get()).bill!.items[0].price_quote, "USD:1/60");
  assert.ok(!JSON.stringify(requests.at(-1).event).includes("price_quote"), "private ledger stays debt-only");
  assert.equal(requests.at(-1).event.event_type, "entry_amended");
  assert.equal(requests.at(-1).event.target_id, debt);
  assert.equal(balance(), 290);
  sql
    .prepare("INSERT INTO settlements VALUES(?,?,?,?)")
    .run(vault, relationship, "AFN", Date.now() + 1000);
  await assert.rejects(write("delete", await get()), { code: "bill_balance_locked" });
  sql.exec("DELETE FROM settlements");
  await store.writeTransaction(session, vault, sale(89000, 3000), await get(), [
    { ...file, id: randomUUID() },
  ]);
  assert.equal(balance(), 0);
  // The normal ledger pull can arrive behind the sale outbox. Neither
  // accepted event should cancel a newer local payment-in-full preview.
  const replay = async (which: number) => {
    const e = requests[which].event;
    const ev = {
      ...e,
      vault_id: vault,
      hlc: { pms: e.hlc.physical_ms, l: e.hlc.logical, did: e.hlc.device_id },
      origin: "remote",
    };
    if (e.event_type === "entry_created") await entries.applyEntryCreated(db, ev);
    else await entries.applyEntryAmended(db, ev);
  };
  await replay(0);
  await replay(3);
  assert.equal(balance(), 0);
  sql.exec(
    "UPDATE entries SET field_hlcs=json_set(field_hlcs,'$.bill_balance',json_extract(field_hlcs,'$.amount_afn'))",
  );
  await replay(0);
  assert.equal(balance(), 0, "the original sale cannot replace a newer snapshot");
  outcome = "refused";
  await syncTransactions(vault);
  assert.equal(balance(), 290, "rejected payment leaves confirmed debt");
  assert.equal((await get()).status, "blocked");
  assert.equal((await get()).posting?.refusal, "credit_limit_exceeded");
  assert.ok(
    queued().some((row) => !!row.bill_mutation),
    "files of rejected edits stay private",
  );
  await write("discard", await get());
  assert.equal(queued().length, 1);
  assert.equal(queued()[0].bill_mutation, null, "discard keeps only previously confirmed media");
  outcome = "ok";
  await write(sale(89000, 3000), await get());
  await syncTransactions(vault);
  assert.equal(requests.at(-1).event.event_type, "entry_deleted");
  assert.equal(balance(), 0);
  assert.equal((await get()).bill?.entry_id, undefined);
  const rolling = sale(30000);
  rolling.bill!.items[0].price_quote = "USD:1/60";
  rejectQuote = true;
  await write(rolling, await get());
  await syncTransactions(vault);
  assert.equal(rejectQuote, false);
  assert.equal((await get()).status, "saved");
  assert.equal((await get()).bill!.items[0].price_quote, undefined);
  assert.notEqual(
    (await get()).bill?.entry_id,
    debt,
    "a cleared balance never reuses its tombstone",
  );
  assert.equal(balance(), 290);
  assert.equal(await onHand(), 10000);
  await write("delete", await get());
  assert.equal(balance(), 0);
  await syncTransactions(vault);
  assert.deepEqual(queued(), [], "deleting a confirmed sale purges queued files");
  assert.equal(await onHand(), 12000);
  assert.equal(await get(), undefined);
  const privateSale = sale(0);
  delete privateSale.stock;
  privateSale.bill!.items = [{ name: "Box", qty_milli: 2000, unit_minor: 30000, unit_cost_minor: 12345 }];
  const privateID = await write(privateSale);
  const own = async () => (await read()).find((row) => row.id === privateID)!;
  await syncTransactions(vault);
  assert.equal((await own()).status, "pending", "wait for a capable server without losing cost");
  supportsBillCosts = true;
  // During a deployment another server can answer the save than the one that was asked before.
  outcome = "older";
  await syncTransactions(vault);
  assert.equal((await own()).status, "pending", "an older server's refusal is no verdict");
  outcome = "invalid";
  await syncTransactions(vault);
  assert.equal((await own()).status, "blocked");
  outcome = "ok";
  await write(privateSale, await own());
  await syncTransactions(vault);
  assert.equal((await own()).status, "saved");
  assert.equal((await own()).bill!.items[0].unit_cost_minor, 12345);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).event), /:12345[,}]|unit_cost_minor|Box/);
  await write("delete", await own());
  await syncTransactions(vault);
  deferred = true;
  const nextId = await write(sale(0));
  assert.equal(balance(), 0);
  assert.equal(await onHand(), 12000);
  assert.equal(transactionTotals(await read(), "AFN").income, 0n);
  await syncTransactions(vault);
  assert.equal(balance(), 590);
  assert.equal(await onHand(), 10000);
  const updated = (await read()).find((row) => row.id === nextId)!;
  await write(sale(80000, 3000), updated);
  outcome = "refused";
  await syncTransactions(vault);
  assert.equal(balance(), 590);
  assert.equal(await onHand(), 10000);
  assert.equal(transactionTotals(await read(), "AFN").income, 59000n);
  assert.ok(notifications > 0);

  await write("discard", (await read()).find((row) => row.id === nextId));
  deferred = false;
  outcome = "ok";
  const newPerson = randomUUID();
  const newRelationship = randomUUID();
  sql.prepare("INSERT INTO users VALUES(?,0,'Mina')").run(newPerson);
  sql.prepare("INSERT INTO relationships VALUES(?,?,?,NULL)").run(newRelationship, vault, newPerson);
  const replacements = compileUI("../bill-replacement", {
    ...common,
    "./auth": { SessionChangedError: class extends Error {} },
    "./bill-book": require("../bill-book"),
    "./bill-posting": posting,
    "./bill-replacement-state": require("../bill-replacement-state"),
    "./currency": { getEnabledCurrencies: async () => ["AFN"] },
    "./transaction-store": store,
    "./transaction-sync": { notifyTransactions: () => {}, syncTransactions: async () => {} },
  }) as typeof import("../bill-replacement");
  const toCash = await replacements.copyBillForReplacement(session, vault, nextId, { kind: "cash" });
  assert.ok(toCash.ok);
  assert.equal(toCash.value.input.bill?.paid_minor, 59000);
  assert.equal(toCash.value.input.payment_method, "cash");
  assert.equal(toCash.value.input.bill?.customer_id, undefined);
  const target = { kind: "customer", customerId: newPerson } as const;
  sql.prepare("INSERT INTO settlements VALUES(?,?,?,?)").run(vault, relationship, "AFN", Date.now() + 1000);
  const locked = await replacements.copyBillForReplacement(session, vault, nextId, target);
  assert.ok(locked.ok, JSON.stringify(locked));
  assert.deepEqual(locked.value.removal, { ok: false, reason: "balance_locked" });
  assert.deepEqual(await replacements.saveBillReplacement(session, locked.value), locked.value.removal);
  sql.exec("DELETE FROM settlements");
  const draft = await replacements.copyBillForReplacement(session, vault, nextId, target);
  assert.ok(draft.ok, JSON.stringify(draft));
  assert.ok(draft.value.removal.ok);
  assert.equal(draft.value.input.bill?.number, undefined);
  assert.deepEqual(draft.value.input.bill, {
    customer: "Mina", customer_id: newPerson, paid_minor: 0, discount_minor: 1000, items: sale(0).bill!.items,
  });
  assert.equal(draft.value.input.date, sale(0).date);
  assert.equal(draft.value.input.currency, sale(0).currency);
  assert.equal(draft.value.input.note, sale(0).note);
  const repeatedNumber = {
    ...draft.value.input,
    bill: { ...draft.value.input.bill!, number: tx.billNumber(nextId) },
  };
  assert.deepEqual(await replacements.saveBillReplacement(session, draft.value, repeatedNumber), {
    ok: false, reason: "duplicate_number",
  });
  assert.equal((await read()).filter((row) => row.bill).length, 1, "copy is an unsaved draft");
  // Here each bill sells two units for 590 AFN. Check the four books together
  // before and after admission, failure, rollback and retries.
  const checkBooks = async (count: number, cash: number) => {
    const rows = await read();
    const day = deriveCashBook("AFN", sale(0).date, ["AFN"], ["AFN"], {
      canCreate: true, canEdit: true, owner: session.accountId,
    }, [], [], rows, false).day;
    assert.deepEqual(
      [transactionTotals(rows, "AFN").income, balance(), day.income, await onHand()],
      [BigInt(59000 * count), 590 * count - cash, BigInt(100 * cash), 12000 - 2000 * count],
    );
  };
  await checkBooks(1, 0);
  failReplacementNote = true;
  assert.deepEqual(await replacements.saveBillReplacement(session, draft.value), {
    ok: false, reason: "unavailable",
  });
  assert.equal(balance(), 590, "rollback keeps the original debt only");
  assert.equal(await onHand(), 10000);
  assert.deepEqual(await replacements.listBillReplacementNotes(session, vault), { ok: true, value: [] });
  await checkBooks(1, 0);
  failReplacementNote = false;
  const savedCopy = await replacements.saveBillReplacement(session, draft.value, {
    ...draft.value.input, bill: { ...draft.value.input.bill!, number: "REPLACEMENT-25" },
  });
  assert.ok(savedCopy.ok, JSON.stringify(savedCopy));
  const replacementId = savedCopy.value.replacementId;
  assert.deepEqual(await replacements.saveBillReplacement(session, draft.value), savedCopy);
  assert.equal(balance(), 1180);
  assert.equal(await onHand(), 8000);
  await checkBooks(2, 0);
  const notesBefore = await replacements.listBillReplacementNotes(session, vault);
  assert.ok(notesBefore.ok);
  assert.equal(notesBefore.value[0].replacementStatus, "pending");
  assert.equal(notesBefore.value[0].replacementNumber, "REPLACEMENT-25");
  assert.deepEqual(await replacements.removeOriginalBillForReplacement(session, vault, nextId, replacementId), {
    ok: false, reason: "replacement_not_saved",
  });
  const afterRestart = compileUI("../bill-replacement", {
    ...common,
    "./auth": { SessionChangedError: class extends Error {} },
    "./bill-book": require("../bill-book"),
    "./bill-posting": posting,
    "./bill-replacement-state": require("../bill-replacement-state"),
    "./currency": { getEnabledCurrencies: async () => ["AFN"] },
    "./transaction-store": store,
    "./transaction-sync": { notifyTransactions: () => {}, syncTransactions: async () => {} },
  }) as typeof import("../bill-replacement");
  assert.deepEqual(await afterRestart.listBillReplacementNotes(session, vault), notesBefore);
  supportsReplacements = false;
  await syncTransactions(vault);
  assert.equal(claims.length, 0, "older servers must not receive an ordinary replacement create");
  assert.deepEqual(await replacements.listBillReplacementNotes(session, vault), notesBefore);
  supportsReplacements = true;
  await syncTransactions(vault);
  assert.deepEqual(claims, [{
    source_id: nextId, source_revision: draft.value.original.revision,
    source_mutation_id: draft.value.original.mutationId,
  }]);
  await checkBooks(2, 0);
  const waitForDeletion = await replacements.removeOriginalBillForReplacement(session, vault, nextId, replacementId);
  assert.deepEqual(waitForDeletion, { ok: true, value: "pending" });
  await checkBooks(1, 0);
  const notesAfterDelete = await replacements.listBillReplacementNotes(session, vault);
  assert.ok(notesAfterDelete.ok && notesAfterDelete.value.length === 1);
  await syncTransactions(vault);
  assert.deepEqual(await replacements.listBillReplacementNotes(session, vault), { ok: true, value: [] });
  assert.equal(balance(), 590);
  assert.equal(await onHand(), 10000);
  assert.equal(sql.prepare("SELECT amount_afn FROM entries WHERE relationship_id=? AND is_deleted=0").get(newRelationship)?.amount_afn, 590);
  assert.equal((await read()).find((row) => row.id === replacementId)?.bill?.customer_id, newPerson);

  await checkBooks(1, 0);
  const cashDraft = await replacements.copyBillForReplacement(session, vault, replacementId, { kind: "cash" });
  assert.ok(cashDraft.ok);
  const cashBill = await replacements.saveBillReplacement(session, cashDraft.value);
  assert.ok(cashBill.ok);
  const cashBefore = deriveCashBook("AFN", sale(0).date, ["AFN"], ["AFN"], {
    canCreate: true, canEdit: true, owner: session.accountId,
  }, [], [], await read(), false).day.income;
  assert.equal(cashBefore, 59000n);
  await checkBooks(2, 590);
  assert.deepEqual(await replacements.dismissBillReplacement(session, vault, replacementId, cashBill.value.replacementId), {
    ok: true, value: undefined,
  });
  assert.deepEqual(await replacements.saveBillReplacement(session, cashDraft.value), cashBill);
  assert.deepEqual(await replacements.listBillReplacementNotes(session, vault), { ok: true, value: [] });
  assert.equal(balance(), 590, "dismissal leaves the original debt alone");
  await write("delete", (await read()).find((row) => row.id === cashBill.value.replacementId));
  const fresh = await replacements.copyBillForReplacement(session, vault, replacementId, { kind: "cash" });
  assert.ok(fresh.ok, JSON.stringify(fresh));
  assert.notEqual(fresh.value.replacementId, cashBill.value.replacementId);
  assert.equal((await replacements.saveBillReplacement(session, fresh.value)).ok, true);
  assert.equal(await onHand(), 8000);
  competingReplacementId = randomUUID();
  await syncTransactions(vault);
  const cashAfter = deriveCashBook("AFN", sale(0).date, ["AFN"], ["AFN"], {
    canCreate: true, canEdit: true, owner: session.accountId,
  }, [], [], await read(), false).day.income;
  assert.equal(cashAfter, 0n);
  await checkBooks(1, 0);
  assert.equal(await onHand(), 10000);
  const duplicate = await replacements.listBillReplacementNotes(session, vault);
  assert.ok(duplicate.ok);
  assert.equal(duplicate.value[0].refusal, "replacement_conflict");
  assert.equal(duplicate.value[0].competingReplacementId, competingReplacementId);
  assert.deepEqual(duplicate.value[0].removal, {
    ok: false, reason: "replacement_conflict", replacementId: competingReplacementId,
  });
  assert.equal((await read()).some((row) => row.id === fresh.value.replacementId), false);
  assert.equal(balance(), 590);
  assert.ok(competingReplacementId);
  assert.ok((await replacements.dismissBillReplacement(session, vault, replacementId, fresh.value.replacementId)).ok);
  assert.deepEqual(await replacements.copyBillForReplacement(session, vault, replacementId, { kind: "cash" }), {
    ok: false, reason: "replacement_conflict", replacementId: competingReplacementId,
  });
  await store.receiveTransactions(session, vault, [tx.transactionRecord({
    ...cashDraft.value.input, id: competingReplacementId, revision: ++revision,
    mutation_id: randomUUID(), deleted: true,
  })], null);
  const afterWinnerDeleted = await replacements.copyBillForReplacement(session, vault, replacementId, { kind: "cash" });
  assert.ok(afterWinnerDeleted.ok, JSON.stringify(afterWinnerDeleted));
  assert.notEqual(afterWinnerDeleted.value.replacementId, fresh.value.replacementId);

  competingReplacementId = undefined;
  const anotherSale = await write(sale(0));
  await syncTransactions(vault);
  const linkedCopy = await replacements.copyBillForReplacement(session, vault, anotherSale, target);
  assert.ok(linkedCopy.ok);
  assert.equal((await replacements.saveBillReplacement(session, linkedCopy.value)).ok, true);
  assert.equal(balance(), 1770, "the linked copy is provisionally visible before admission");
  competingReplacementId = randomUUID();
  await syncTransactions(vault);
  assert.equal(balance(), 1180, "the losing linked copy and its provisional debt are gone");
  assert.equal(await onHand(), 8000);

  // Another phone made these sales. Only the feed can tell this phone they are a pair.
  const remoteSale = (rev: number, source?: tx.TransactionRecord): tx.TransactionRecord => {
    const input = sale(59000);
    return {
      ...input, stock: [{ ...input.stock![0], unit_cost_minor: 1200 }],
      id: randomUUID(), revision: rev, mutation_id: randomUUID(), deleted: false,
      ...(source && { replaces_bill: { id: source.id, revision: source.revision, mutation_id: source.mutation_id } }),
    };
  };
  const source = remoteSale(1);
  const copy = remoteSale(2, source);
  const visible = [source];
  const cursors: number[] = [];
  let legacy = false, noLinksAt = -1, interruptAt = -1;
  transactionPage = (after) => {
    cursors.push(after);
    assert.ok(cursors.length < 20, "a mixed rollout must not loop");
    if (after === interruptAt) throw new Error("Interrupted bill replay");
    const links = !legacy && after !== noLinksAt;
    const rows = visible.filter((row) => row.revision > after);
    return Response.json({
      can_access_transactions: true, permissions: ["entry.create", "entry.amend", "entry.delete"],
      ...(links && { supports_bill_replacements: true }),
      ...(!legacy && { supports_stock_costs: true, can_read_inventory: true }),
      has_more: rows.length > 1,
      transactions: rows.slice(0, 1).map((row) => ({
        ...row, replaces_bill: links ? row.replaces_bill : undefined,
        stock: legacy ? row.stock?.map(({ unit_cost_minor: _, ...line }) => line) : row.stock,
      })),
    });
  };
  const pairs = async () => {
    const result = await replacements.listBillReplacementNotes(session, vault);
    assert.ok(result.ok);
    return result.value.filter((note) => visible.some((row) => row.id === note.replacementId))
      .map((note) => [note.originalId, note.replacementId]);
  };
  const totals = async () => [
    await onHand(), balance(), deriveCashBook("AFN", sale(0).date, ["AFN"], ["AFN"], {
      canCreate: true, canEdit: true, owner: session.accountId,
    }, [], [], await read(), false).day.income,
  ];
  await syncTransactions(vault);
  visible.push(copy);
  legacy = true;
  await syncTransactions(vault);
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [0, 1, 2], "legacy servers keep the ordinary cursor");
  assert.deepEqual(await pairs(), []);
  assert.deepEqual(await totals(), [4000, 1180, 118000n]);
  legacy = false;
  await syncTransactions(vault);
  assert.deepEqual(await pairs(), [[source.id, copy.id]]);
  assert.equal((await read()).find((row) => row.id === copy.id)?.stock?.[0].unit_cost_minor, 1200);
  assert.deepEqual(cursors.splice(0), [2, 1], "only the missing range needs replay");
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [2], "the next capable sync is incremental again");
  assert.deepEqual(await totals(), [4000, 1180, 118000n]);

  const second = remoteSale(3);
  const secondCopy = remoteSale(4, second);
  const tombstone = { ...source, mutation_id: randomUUID(), revision: 5, deleted: true };
  visible.splice(0, 1);
  visible.push(second, secondCopy, tombstone);
  noLinksAt = 3;
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [2, 3, 4]);
  assert.deepEqual(await pairs(), [], "the original was removed and the second link is still missing");
  const beforeReplay = await totals();
  // Keep answering the repair request with a cost-capable server lacking
  // links. The phone must not loop or mark that gap as repaired.
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [5, 3, 5]);
  assert.deepEqual(await pairs(), []);
  noLinksAt = -1;
  interruptAt = 4;
  await assert.rejects(syncTransactions(vault), /Interrupted bill replay/);
  assert.equal(await store.transactionCursor(session, vault), 5);
  interruptAt = -1;
  cursors.length = 0;
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [5, 4], "resume at the last committed capable page");
  assert.deepEqual(await pairs(), [[second.id, secondCopy.id]]);
  assert.deepEqual(await totals(), beforeReplay);

  // Alternating empty replies after a completed replay must never download
  // the same pages again, even when both capabilities disappear together.
  for (let i = 0; i < 2; i++) {
    legacy = true;
    await syncTransactions(vault);
    assert.deepEqual(await store.transactionPullCursors(session, vault), {
      transactions: 5, replacements: 5, costs: 5,
    });
    legacy = false;
    await syncTransactions(vault);
    assert.deepEqual(cursors.splice(0), [5, 5], "empty legacy page preserves coverage");
    assert.deepEqual(await pairs(), [[second.id, secondCopy.id]]);
    assert.deepEqual(await totals(), beforeReplay);
  }

  // A legacy tombstone is already authoritative. Replaying the same removal
  // must neither restore the reminder nor reverse the stock a second time.
  visible.splice(visible.indexOf(secondCopy), 1);
  visible.push({ ...secondCopy, mutation_id: randomUUID(), revision: 6, deleted: true });
  legacy = true;
  await syncTransactions(vault);
  assert.deepEqual(await pairs(), []);
  assert.deepEqual(await totals(), [4000, 1180, 118000n]);
  legacy = false;
  await syncTransactions(vault);
  assert.deepEqual(cursors.splice(0), [5, 6, 5], "only the legacy deletion needs replay");
  assert.deepEqual(await pairs(), []);
  assert.deepEqual(await totals(), [4000, 1180, 118000n]);
  sql.close();
  console.log(
    "PASS linked bill lifecycle, signed retries, credit admission, stock and durable bill replacement",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
