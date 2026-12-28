// The first sizes of a product collide with another phone's change. The app's own database
// and rules: what is left is counted right, an edit from the review page can be saved, and
// a correction in thrown-away sizes is named before new ones are set up.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { databaseErrors, lib, signIn, startApp } from "./headless-phone";
import type { InventoryRow, Product } from "../inventory-model";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-sizes-"));

async function main() {
  const { installId } = await startApp(dir);
  await signIn(ACCOUNT, installId);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const store = lib("inventory-store") as typeof import("../inventory-store");
  const books = lib("transaction-store") as typeof import("../transaction-store");
  const { inventoryView } = lib("inventory-model") as typeof import("../inventory-model");
  const { reviewedProduct } = lib("inventory-view") as typeof import("../inventory-view");
  const { lostSizeLine } = lib("size-ladder") as typeof import("../size-ladder");
  const { keychain } = require("./headless-phone") as typeof import("./headless-phone");
  await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  keychain.write("pro.expiry." + ACCOUNT, String(Date.now() + 86400000));
  await (lib("pro") as typeof import("../pro")).refreshPro();
  const vault = tx.getActiveVaultIdSync();
  const session = await (lib("auth") as typeof import("../auth")).captureCurrentSession();

  const read = async () => {
    const data = await books.readTransactions(session, vault, true);
    const rows = data.inventory as InventoryRow[];
    return { rows, view: inventoryView(rows, data.rows), trades: data.rows };
  };
  const left = async () => (await read()).view.products[0].on_hand_milli;
  const eggs = {
    id: randomUUID(),
    mutation_id: randomUUID(),
    revision: 1,
    kind: "product" as const,
    name: "Eggs",
    unit: "carton",
    sku: "",
    category: "",
    currency: "AFN",
    opening_milli: 10_000,
    low_milli: 1000,
    price_minor: 18000,
    cost_minor: 10000,
    archived: false,
  };
  await store.receiveInventory(session, vault, [eggs], true);

  // Without internet: sizes, two broken trays, and one more tray sold.
  const size = (name: string, factor: number) => ({ id: randomUUID(), name, factor });
  const sizes = [size("piece", 1), size("tray", 30), size("carton", 180)];
  const [, tray] = sizes;
  const inTrays = { size_id: tray.id, size: tray.name, size_factor: tray.factor };
  const [before] = (await read()).view.products;
  await store.saveInventory(session, vault, { ...eggs, sizes }, before);
  const broken = await store.saveInventory(session, vault, {
    kind: "adjustment",
    product_id: eggs.id,
    delta_milli: -2000,
    note: "broken",
    date: "2026-02-10",
    ...inTrays,
  });
  assert.equal(await left(), (1800 - 60) * 1000, "counted in pieces");

  // Another phone was faster: the same product costs something else now.
  const theirs = { ...eggs, revision: 2, mutation_id: randomUUID(), price_minor: 20000 };
  await store.receiveInventory(session, vault, [theirs], true);
  let { rows, view } = await read();
  const change = () => rows.find((row) => row.kind === "product")!;
  assert.equal(change().status, "conflict");
  assert.equal(view.products[0].sizes, undefined, "it counts in cartons until this is settled");
  assert.equal(view.products[0].on_hand_milli, 9667, "10 cartons without 60 of 180 pieces");
  const [moved] = view.movements.filter((line) => line.kind === "adjustment");
  assert.deepEqual([moved.delta_milli, moved.source_milli, moved.size], [-333, -2000, "tray"]);

  // Edit on the review page: my version with my sizes, on top of theirs.
  const mine = reviewedProduct(change(), view.products)!;
  assert.deepEqual(mine.sizes, sizes);
  const { on_hand_milli: _, ...edited } = { ...mine, price_minor: 21000 };
  await store.saveInventory(session, vault, edited, mine as Product);
  ({ rows, view } = await read());
  assert.deepEqual([change().status, change().revision], ["pending", 2]);
  assert.equal((change() as Product).price_minor, 21000);
  assert.equal(view.products[0].on_hand_milli, (1800 - 60) * 1000);

  // It collides once more, and this time the sizes are thrown away.
  await store.receiveInventory(
    session,
    vault,
    [{ ...theirs, revision: 3, mutation_id: randomUUID() }],
    true,
  );
  ({ rows } = await read());
  await store.resolveInventory(session, vault, change(), true);
  let trades;
  ({ rows, view, trades } = await read());
  assert.equal(view.products[0].on_hand_milli, 10_000, "a line in a lost size counts nowhere");
  assert.deepEqual(
    view.movements.map((line) => line.kind),
    ["opening"],
  );
  const [again] = view.products;
  const next = [size("piece", 1), size("tray", 30), size("carton", 180)];
  const setUp = () =>
    store.saveInventory(session, vault, { ...eggs, sizes: next, price_minor: 20000 }, again);
  await assert.rejects(setUp(), /size used/);
  assert.deepEqual(lostSizeLine(again, [...rows, ...trades]), {
    kind: "adjustment",
    date: "2026-02-10",
  });
  // The server refuses it, and then it can be discarded.
  const sent = (await store.nextInventory(session, vault, new Set()))!;
  assert.equal(sent.id, broken);
  await store.rejectInventory(session, vault, sent, false);
  ({ rows, view } = await read());
  assert.equal(view.products[0].on_hand_milli, 10_000);
  await store.resolveInventory(session, vault, rows.find((row) => row.id === broken)!, true);
  ({ rows, trades } = await read());
  assert.equal(lostSizeLine(again, [...rows, ...trades]), undefined);
  await setUp();
  assert.equal(await left(), 1_800_000);
  assert.deepEqual(databaseErrors, []);

  // Both phones set up sizes. Neither side's can be saved over the other's, so there is no
  // edit that fails, only the choice. Where one side has all of the other's, that one goes.
  const row = (own: typeof sizes, server: typeof sizes) =>
    ({
      ...eggs,
      sizes: own,
      status: "conflict",
      server: { ...theirs, sizes: server },
    }) as InventoryRow;
  const known = [{ ...eggs, status: "conflict", on_hand_milli: 5 } as Product];
  assert.equal(reviewedProduct(row(sizes, next), known), undefined);
  const box = size("box", 360);
  assert.deepEqual(reviewedProduct(row([...sizes, box], sizes), known)?.sizes, [...sizes, box]);
  assert.deepEqual(reviewedProduct(row(sizes, [...sizes, box]), known)?.sizes, [...sizes, box]);
}

main().then(
  () => {
    console.log("first sizes against another phone: counted right, edited, named and set up again");
    process.exit(0);
  },
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
