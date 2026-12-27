// What an opened line of the stock reads about its tally, and Undo after a product
// left the list: the app's own code on the database that a phone really has.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, keychain, lib, phone, signIn, startApp } from "./headless-phone";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const warn = console.warn;
console.warn = (...args) => void (/^.contacts-sync/.test(String(args[0])) || warn(...args));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-stock-"));

/** The server's stock, with the one rule of inventory.go that matters here: a change
 *  has to name the revision it was made on. */
const server = { revision: 0, rows: new Map<string, any>(), read: 0, puts: 0, refuse: false };
function answer(method: string, url: string, init: RequestInit) {
  if (url.endsWith("/transactions"))
    return {
      can_access_transactions: true,
      can_read_inventory: true,
      supports_cashbook: true,
      has_more: false,
      permissions: ["entry.create", "entry.amend", "entry.delete"],
      transactions: [],
    };
  if (url.endsWith("/inventory")) {
    const records = [...server.rows.values()].filter((row) => row.revision > server.read);
    server.read = server.revision;
    return { records, has_more: false, supports_adjustment_undo: false, permissions: [], transaction_stock_milli: {} };
  }
  const id = method === "PUT" && url.match(/\/inventory\/product\/([^/]+)$/)?.[1];
  if (!id) return undefined;
  server.puts++;
  const { base_revision, ...fields } = JSON.parse(String(init.body));
  const refuse = (status: number, error_code: string) =>
    Response.json({ error: "x", error_code }, { status });
  if (server.refuse) return refuse(400, "invalid_request");
  if (base_revision !== (server.rows.get(id)?.revision ?? 0)) return refuse(409, "inventory_conflict");
  const row = { ...fields, kind: "product", id, revision: ++server.revision };
  server.rows.set(id, row);
  return row;
}

async function main() {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  keychain.write("pro.expiry." + ACCOUNT, String(Date.now() + 86400000));
  await lib("pro").refreshPro();
  assert.equal(lib("pro").hasGold(), true);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const { captureCurrentSession } = lib("auth") as typeof import("../auth");
  const store = lib("inventory-store") as typeof import("../inventory-store");
  const { readTransactions } = lib("transaction-store") as typeof import("../transaction-store");
  const { readLineTally } = lib("line-tally") as typeof import("../line-tally");
  const { bringProductBack } = lib("product-list") as typeof import("../product-list");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN", "USD"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vault = tx.getActiveVaultIdSync();

  const person = async (name: string) => {
    const result = await db.createPerson(name, null, null, undefined, {});
    assert.ok(result.ok);
    return result.id;
  };
  const tally = (id: string, entryKind: "private" | "shared" = "private", book = vault) =>
    readLineTally(book, { kind: "customer-entry", id, entryKind });
  const entries = (id: string) =>
    database
      .prepare(
        `SELECT e.id FROM entries e JOIN relationships r ON r.id=e.relationship_id
         WHERE r.user_b_id=? ORDER BY e.rowid`,
      )
      .pluck()
      .all(id) as string[];

  const karim = await person("Karim");
  await db.createEntry(karim, "debt", 50, "rice");
  await db.createEntryDetailed(karim, "payment", 20, "", { currency: "USD" });
  const [rice, dollars] = entries(karim);
  assert.deepEqual(tally(rice), { personId: karim, name: "Karim", currency: "AFN", removed: false });
  assert.equal(tally(dollars)!.currency, "USD", "Its page opens in its own currency");
  assert.equal(tally(rice, "private", randomUUID()), null, "Never from another kaata");
  assert.equal(tally(rice, "shared"), null);
  assert.equal(tally(randomUUID()), null);

  // A shared tally. Its currency stands on the link, not on the tally.
  const tab = randomUUID(),
    shared = randomUUID();
  const relationship = (id: string) =>
    database.prepare("SELECT id FROM relationships WHERE user_b_id=?").pluck().get(id) as string;
  database
    .prepare(
      `INSERT INTO tab_links(tab_id,vault_id,relationship_id,role,currency,recording_mode,
         recording_mode_known,other_joined_at,unjoined_invitation,linked_at,last_synced_at,rev)
       VALUES (?,?,?,'a','EUR','notify_one_way',1,1,0,1,1,2)`,
    )
    .run(tab, vault, relationship(karim));
  database
    .prepare(
      `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,occurred_at,
         created_at,status) VALUES (?,?,1,2,?,'a_to_b',5000,'entry',1,1,'accepted')`,
    )
    .run(shared, tab, ACCOUNT);
  assert.deepEqual(tally(shared, "shared"), {
    personId: karim,
    name: "Karim",
    currency: "EUR",
    removed: false,
  });

  const zahra = await person("Zahra");
  await db.createEntry(zahra, "debt", 40, "");
  const [oil] = entries(zahra);
  await db.archivePerson(zahra);
  assert.deepEqual(tally(oil), { personId: zahra, name: "Zahra", currency: "AFN", removed: true });
  await db.unarchivePerson(zahra, vault);
  assert.equal(tally(oil)!.removed, false, "The next frame has the other button");
  await db.softDeleteEntry(oil);
  assert.equal(tally(oil), null, "A deleted tally has nothing to open");

  // A product off the list and back again, from a message that outlived its page.
  const session = await captureCurrentSession();
  const product = async (id: string) => {
    const state = await readTransactions(session, vault, true);
    const row = state.inventory.find((item) => item.id === id);
    assert.ok(row?.kind === "product");
    return row;
  };
  const input = {
    kind: "product" as const,
    name: "Tea",
    sku: "",
    unit: "kg",
    category: "",
    currency: "AFN",
    price_minor: 600,
    cost_minor: 400,
    opening_milli: 3000,
    low_milli: 0,
    archived: false,
  };
  const tea = await store.saveInventory(session, vault, input);
  assert.equal((await product(tea)).archived, false);
  await store.saveInventory(session, vault, { ...input, archived: true }, await product(tea));
  assert.equal((await product(tea)).archived, true);
  const back = bringProductBack(vault, tea);
  // Its price changed meanwhile. Undo must not bring the old one with it.
  await store.saveInventory(
    session,
    vault,
    { ...input, price_minor: 750, archived: true },
    await product(tea),
  );
  assert.equal(await back(), true);
  const now = await product(tea);
  assert.deepEqual([now.archived, now.price_minor, now.opening_milli], [false, 750, 3000]);
  assert.equal(await back(), true, "A second tap changes nothing");
  assert.deepEqual(await product(tea), now);
  assert.equal(await bringProductBack(vault, randomUUID())(), false);
  assert.equal(await bringProductBack(randomUUID(), tea)(), false, "Another kaata is open");

  // Two phones. What the other one changed on the product stays, whatever Undo does.
  phone.server = answer;
  const sync = () =>
    (lib("transaction-sync") as typeof import("../transaction-sync")).syncTransactions(vault);
  /** Off the list on this phone, and Undo of it. `before`: what the server hears first. */
  const removeAndBack = async (name: string, before: (id: string) => Promise<void>) => {
    const id = await store.saveInventory(session, vault, { ...input, name });
    await sync();
    const seen = await product(id);
    assert.equal(seen.status, "saved");
    await store.saveInventory(session, vault, { ...seen, archived: true }, seen);
    const undo = bringProductBack(vault, id);
    await before(id);
    const puts = server.puts;
    assert.equal(await undo(), true, name);
    // Undo starts a sync of its own. This one waits for it, and then runs again.
    await sync();
    const now = await product(id);
    assert.equal(now.archived, false, name);
    assert.equal(now.status, "saved", name + ": nothing is left to review");
    assert.equal(server.rows.get(id).archived, false, name);
    assert.equal(server.rows.get(id).revision, now.revision, name);
    const after = server.puts;
    assert.equal(await undo(), true, name);
    await sync();
    assert.deepEqual(await product(id), now, name);
    assert.equal(server.puts, after, name + ": repeating Undo sends nothing");
    return { id, seen, now, sent: server.puts - puts };
  };
  const elsewhere = (id: string, change: object) =>
    server.rows.set(id, {
      ...server.rows.get(id),
      ...change,
      mutation_id: randomUUID(),
      revision: ++server.revision,
    });
  const newPrice = { price_minor: 20000, low_milli: 5000 };
  const both = await removeAndBack("Sugar", async (id) => {
    elsewhere(id, newPrice);
    await sync();
    assert.equal((await product(id)).status, "conflict");
  });
  assert.deepEqual([both.now.price_minor, both.now.low_milli], [20000, 5000]);
  assert.equal(both.sent, 0, "It never left the server's list, so nothing is sent");
  await assert.rejects(
    store.saveInventory(session, vault, { ...both.seen, archived: true }, both.seen),
    { code: "changed" },
    "Removing from an old page returns the same error the screen handles",
  );
  assert.deepEqual(await product(both.id), both.now);

  const removedTwice = await removeAndBack("Salt", async (id) => {
    elsewhere(id, { ...newPrice, archived: true });
    await sync();
  });
  assert.deepEqual([removedTwice.now.price_minor, removedTwice.now.low_milli], [20000, 5000]);
  assert.equal(removedTwice.sent, 1);

  const refused = await removeAndBack("Oil", async (id) => {
    server.refuse = true;
    await sync();
    server.refuse = false;
    assert.equal((await product(id)).status, "blocked");
  });
  assert.deepEqual([refused.now, refused.sent], [refused.seen, 0]);

  const unsent = await removeAndBack("Rice", async () => {});
  assert.deepEqual([unsent.now, unsent.sent], [unsent.seen, 0], "As if it had never been removed");

  const accepted = await removeAndBack("Flour", async (id) => {
    await sync();
    assert.equal(server.rows.get(id).archived, true);
  });
  assert.deepEqual([accepted.now.price_minor, accepted.sent], [600, 1]);

  // What the page asks for when something changed under it: the store's own error.
  await assert.rejects(
    store.saveInventory(session, vault, { ...accepted.seen, archived: true }, accepted.seen),
    { name: "Error", code: "changed" },
  );

  assert.deepEqual(databaseErrors, []);
  console.log(
    "PASS stock sources: tallies, removed customers, a product back and what another phone changed on it, on a real database",
  );
}
main()
  .catch((error) => {
    console.error(error, databaseErrors);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit();
  });
