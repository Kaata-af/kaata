// Hawalas recorded without internet, from the form to the server and back.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hawalaCopy } from "../hawala-copy";
import { repeatedHawalaNumbers, usualHawalaNumbering } from "../hawala-numbering";
import type { HawalaInput } from "../hawala-model";
import * as stockAccess from "../inventory-access";
import * as grants from "../transaction-access";
import { transactionDay, transactionTime } from "../transaction-view";
import { DAY, hawala, last, people, phone, server, toNadia, vault } from "./hawala-offline-fixture";
import { compileUI, unansweredCash } from "./ui-fixture";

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

// Cash on both sides leaves nothing in anyone's account, only in the drawer.
async function onlyCash() {
  const net = server(),
    p = phone(net);
  assert.equal(await p.client.hasHawalas(vault), false);
  await p.record(hawala({ sender: { name: "A", phone: "" } }));
  assert.equal(p.outbox().length, 0);
  assert.deepEqual(p.balances(), [0, 0]);
  assert.equal(await p.client.hasHawalas(vault), true);
  p.sql.exec("DELETE FROM hawala_journal");
  assert.equal(await p.client.hasHawalas(vault), true, "3.1.1 kept only the cash");
  p.sql.exec("DELETE FROM book_hawala_cash");
  assert.equal(await p.client.hasHawalas(vault), false);
}

// Deleting an account reads the queues as a phone has them. A query with a
// wrong column would keep everyone from deleting their account.
async function deletionReadsEveryQueue() {
  const { sql } = phone(server());
  sql.exec(`ALTER TABLE event_log ADD COLUMN payload_json TEXT;
    ALTER TABLE tab_failed_ops ADD COLUMN payload TEXT`);
  const { assertAccountDeletionCleanupSafe: safe } = compileUI("../account-deletion-backup", {
    "./cash-book-store": { unansweredCash },
    "./db-tx": { getDb: async () => ({ getAllAsync: async (q: string) => sql.prepare(q).all() }) },
    "./events": { isUserLedgerEventType: () => true },
    "expo-crypto": {
      CryptoDigestAlgorithm: {},
      digestStringAsync: async (_: string, text: string) => text,
    },
  });
  await safe(null);
  for (const [table, columns, values] of [
    ["book_transactions", "id,pending", "'sale','{}'"],
    ["book_inventory", "id,kind,pending", "'rice','product','{}'"],
    ["book_cashbook", "id,kind,pending", "'today','day','{}'"],
    ["hawala_outbox", "id,created_at,input,entries,status,deferred", "'h',1,'{}','[]','waiting',0"],
  ]) {
    sql.exec(`INSERT INTO ${table}(vault_id,account_id,${columns}) VALUES('v','me',${values})`);
    await assert.rejects(safe(null), /late_edits/, table);
    sql.exec("DELETE FROM " + table);
  }
  await safe(null);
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

/** Staff keep the stock after a start without internet, as the server last allowed it. */
async function memberStock() {
  const member = randomUUID(),
    p = phone(server(), { account: member, role: "editor" });
  const caps = () => p.store.bookAccess(p.db, vault, p.session);
  const last = () => p.meta(stockAccess.stockGrantKey(vault, member));
  const remember = (value: string) =>
    p.sql
      .prepare("INSERT OR REPLACE INTO app_meta VALUES(?,?)")
      .run(stockAccess.stockGrantKey(vault, member), value);
  assert.equal((await caps()).canReadInventory, false, "Nothing is allowed without an answer");
  remember(stockAccess.stockGrant("use"));
  const { canReadInventory, inventoryRoleCanUse, inventoryRoleCanManage } = await caps();
  assert.deepEqual(
    [canReadInventory, inventoryRoleCanUse, inventoryRoleCanManage],
    [true, true, false],
  );
  for (const bad of ["manage", "manage:x", "all:" + Date.now(), stockAccess.stockGrant("manage", 1)])
    assert.equal(stockAccess.lastStockGrant(bad), undefined);
  remember(stockAccess.stockGrant("use", Date.now() - 15 * DAY));
  assert.equal((await caps()).canReadInventory, false, "Two weeks without an answer end it");

  const heard: [string, boolean][] = [];
  const stop = stockAccess.onInventoryAccessChanged((id, confirmed) => heard.push([id, confirmed]));
  const answer = (mode: "view" | "hidden") =>
    stockAccess.setInventoryAccess(
      p.session,
      vault,
      stockAccess.beginInventoryCheck(),
      mode,
      false,
    );
  remember(stockAccess.stockGrant("use"));
  answer("view");
  assert.deepEqual(heard, [[vault, true]], "The first answer keeps an open form");
  assert.equal((await caps()).inventoryRoleCanUse, false, "An answer replaces the old one");
  await p.store.saveTransactionStock(p.session, vault, {}, ["inventory.read"]);
  assert.match(last()!, /^view:\d+$/);
  await p.store.keepBookGrants(p.session, [], [vault]);
  assert.ok(last());
  answer("hidden");
  assert.deepEqual(heard.at(-1), [vault, false]);
  await p.store.keepBookGrants(p.session, [], [vault]);
  assert.equal(last(), null, "A list without the stock ends it");
  answer("view");
  await p.store.saveTransactionStock(p.session, vault, {}, ["inventory.read"]);
  await p.store.setInventoryDenied(p.session, vault);
  assert.equal(last(), null);
  await p.store.saveTransactionStock(p.session, vault, {}, ["inventory.read"]);
  await p.store.keepBookGrants(p.session, [], []);
  assert.equal(last(), null, "And so does a kaata that is no longer listed");
  stop();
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

// The customer's first entry is still here, and the server doesn't know them.
async function newCustomer() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const cash = hawala();
  cash.sender.settlement = "cash";
  await p.record(cash);
  p.sql
    .prepare(
      "INSERT INTO event_log(event_id,vault_id,relationship_id,event_type) VALUES('e',?,?,'person_added')",
    )
    .run(vault, people[0].relationshipId);
  p.sql.exec("CREATE TRIGGER stuck BEFORE UPDATE ON event_log BEGIN SELECT RAISE(IGNORE); END");
  net.line = "ok";
  await p.again();
  assert.equal(net.posts.length, 0, "A cash hawala names this customer too");
  assert.equal((await p.row(cash.id))!.unsent?.reason, "transfer_customer_pending");
  p.sql.exec("DROP TRIGGER stuck");
  // Another phone added them, or their entry was refused. The server says so.
  net.fail = { status: 409, data: { error_code: "transfer_customer_pending" } };
  await p.again();
  assert.equal(net.posts.length, 1);
  assert.deepEqual((await p.row(cash.id))!.unsent, {
    status: "waiting",
    reason: "transfer_customer_pending",
    deferred: false,
  });
  net.fail = null;
  await p.again();
  assert.equal(p.outbox().length, 0);
}

async function settledElsewhere() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const input = hawala();
  await p.record(input);
  net.line = "ok";
  net.refuse = "transfer_requires_private_accounts";
  // Another phone settled the account. The refusal is for the old signature.
  const settled = Date.now() + 5000;
  p.onLedgerPull(() => {
    p.sql
      .prepare("INSERT INTO settlements VALUES(?,?,'AFN',?)")
      .run(vault, people[0].relationshipId, settled);
    net.refuse = null;
  });
  await p.again();
  assert.equal(net.posts.length, 2);
  const [first, second] = net.posts.map(({ body }) => JSON.parse(body));
  assert.equal(first.hawala.id, second.hawala.id);
  assert.ok(first.events[0].payload.recorded_at_ms < settled);
  assert.ok(second.events[0].payload.recorded_at_ms > settled);
  assert.equal((await p.row(input.id))!.unsent, undefined);
  assert.deepEqual(p.balances(), [100, 0]);

  // Without the ledger nobody knows why. It waits.
  net.line = "offline";
  const shared = await p.record(hawala());
  net.line = "ok";
  net.refuse = "transfer_requires_private_accounts";
  p.onLedgerPull(() => {
    throw new TypeError("Network request failed");
  });
  await p.again();
  assert.equal((await p.row(shared.id))!.unsent?.status, "waiting");
  // The account is shared now, so nothing changes with a new signature.
  p.onLedgerPull(() => {});
  const tries = net.posts.length;
  await p.again();
  assert.equal(net.posts.length, tries + 1);
  assert.equal((await p.row(shared.id))!.unsent?.status, "refused");
}

async function stuckTallies() {
  const net = server(),
    p = phone(net);
  const add = p.sql.prepare(
    "INSERT INTO event_log(event_id,vault_id,relationship_id,event_type,last_reject_reason,actor_account_id) VALUES(?,?,?,'entry_created',?,?)",
  );
  add.run("answered", vault, people[0].relationshipId, "invalid_payload", null);
  add.run("stranger", vault, people[0].relationshipId, null, randomUUID());
  p.sql.exec("CREATE TRIGGER stuck BEFORE UPDATE ON event_log BEGIN SELECT RAISE(IGNORE); END");
  assert.equal((await p.record(hawala())).unsent, undefined, "They may stay for good");
}

async function wrongDate() {
  const net = server(),
    p = phone(net);
  await p.record(hawala());
  const before = p.meta("hlc_last");
  p.state.ahead = 5 * DAY;
  const input = hawala();
  assert.equal((await p.record(input)).unsent?.status, "waiting");
  assert.equal((await p.row(input.id))!.unsent?.reason, "future_hlc");
  assert.equal(p.meta("hlc_last"), before, "Tallies don't go on from the wrong date");
  p.state.ahead = 0;
  await p.again();
  assert.equal(p.outbox().length, 0);
  // A tally took the wrong date first, and the clock of the ledger stays there.
  const hlc = require("../hlc");
  const wrong = hlc.serializeHLC({ pms: Date.now() + 5 * DAY, l: 0, did: p.state.device });
  p.sql.prepare("UPDATE app_meta SET value=? WHERE key='hlc_last'").run(wrong);
  assert.equal((await p.record(hawala())).unsent, undefined, "No need to wait for that day");
  assert.equal(p.meta("hlc_last"), wrong);
}

async function heldWhileEdited() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const old = await p.record(hawala());
  const release = p.sync.holdHawala(vault, old.id);
  net.line = "ok";
  await p.again();
  assert.equal(net.posts.length, 0, "The old version doesn't leave during an edit");
  assert.equal((await p.sync.hawalaBooksDue(p.db, p.session.accountId)).size, 0);
  let synced = 0;
  p.transactionSync.syncTransactions = async () => void synced++;
  release();
  assert.equal(synced, 1);
  await p.again();
  assert.equal(net.posts.length, 1);
}

async function refusedReplacement() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const old = await p.record(hawala());
  net.line = "ok";
  net.refuse = "credit_limit_exceeded";
  const row = await p.record({ ...hawala(), amount_minor: 70_00 }, old);
  assert.equal(row.unsent?.status, "refused", "The form says so and doesn't close on nothing");
  assert.equal((await p.row(row.id))!.unsent?.reason, "credit_limit_exceeded");
  assert.equal(p.outbox().length, 1);
  assert.deepEqual(p.balances(), [0, 0]);
  // Nobody looks at this form any more, so the list keeps it.
  const closed = await p.record(hawala(), undefined, () => false);
  assert.equal(closed.unsent?.status, "refused");
  assert.equal(p.outbox().length, 2);
  // The number was used elsewhere meanwhile, but this slip is already printed.
  net.refuse = null;
  net.put(hawala({ number: row.number, sender: { name: "A", phone: "" } }));
  const kept = await p.record({ ...hawala(), number: row.number }, row);
  assert.equal(kept.unsent, undefined);
  assert.equal(kept.number, row.number);
}

async function secondAccount() {
  const net = server(),
    p = phone(net);
  net.line = "lost";
  const tried = await p.record(hawala());
  net.line = "offline";
  const never = await p.record(hawala({ sender: { name: "A", phone: "" } }));
  const first = p.session.accountId;
  p.session.accountId = randomUUID();
  net.line = "ok";
  net.saved.clear();
  await p.again();
  assert.equal(net.posts.length, 1, "Only their own account sends them");
  assert.equal((await p.row(tried.id))!.unsent?.other, true);
  assert.deepEqual(p.balances(), [100, 0]);
  assert.deepEqual(await p.drawer(), { expected: -10000n, rows: 3 });
  net.line = "offline";
  await assert.rejects(p.sync.removeHawala(p.session, vault, tried.id));
  assert.equal(p.outbox().length, 2, "It may be saved already, and only the journal knows");
  p.state.role = "clerk";
  await assert.rejects(p.sync.removeHawala(p.session, vault, never.id), { code: "access" });
  p.state.role = "owner";
  await p.sync.removeHawala(p.session, vault, never.id);
  net.line = "ok";
  await p.sync.removeHawala(p.session, vault, tried.id);
  assert.deepEqual(p.balances(), [0, 0]);
  p.session.accountId = first;
  assert.equal(p.outbox().length, 0);
}

function firstAnswer() {
  const book = randomUUID();
  const heard: boolean[] = [];
  const stop = grants.onTransactionAccessChanged((id, confirmed) => {
    if (id === book) heard.push(confirmed);
  });
  const session = { accountId: randomUUID(), jwt: "token", bindingVersion: 1 };
  const answer = (allowed: boolean, bindingVersion = 1) =>
    grants.setTransactionAccess(
      { ...session, bindingVersion },
      book,
      grants.beginTransactionCheck(),
      allowed,
      false,
    );
  answer(true);
  answer(true);
  answer(false);
  answer(true);
  answer(true, 2);
  answer(false, 3);
  assert.deepEqual(heard, [true, false, false, true, false], "Only a first yes keeps a form open");
  stop();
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
    onlyCash,
    deletionReadsEveryQueue,
    lostAnswer,
    answersThatProveNothing,
    refusals,
    twoPhones,
    slowAnswer,
    hardLimit,
    olderTallies,
    newCustomer,
    settledElsewhere,
    stuckTallies,
    signedAgain,
    wrongDate,
    heldWhileEdited,
    refusedReplacement,
    secondAccount,
    firstAnswer,
    anotherHolds,
    restored,
    memberAccess,
    memberStock,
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
