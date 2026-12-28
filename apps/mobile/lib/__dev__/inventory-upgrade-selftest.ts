// Run from apps/mobile with tsx. Use the shipped phone's actual migrations,
// persistence and denial path. Only native modules and HTTP are simulated.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [, , root, step] = process.argv;
const release = "9c37abbf";
const account = "11111111-1111-4111-8111-111111111111";
const old = step === "before";
async function exercise() {
  const { lib, phone, startApp, keychain, signIn, databaseErrors } = require(
    old ? path.join(root, "apps/mobile/lib/__dev__/headless-phone.ts") : "./headless-phone",
  );
  const newPhone = step === "stage" || step === "restored";
  if (newPhone)
    phone.server = (_method: string, route: string) =>
      route === "/v1/vaults" ? { vaults: [] } : undefined;
  const { installId, restored } = await startApp(path.join(root, newPhone ? "restored" : "phone"));
  await signIn(account, installId);
  const db = lib("db"),
    tx = lib("db-tx"),
    store = lib("transaction-store"),
    inventory = lib("inventory-store");
  const sql = await tx.getDb();
  keychain.write("pro.expiry." + account, String(Date.now() + 86400000));
  await lib("pro").refreshPro();
  assert.ok(lib("pro").hasGold());
  const session = await lib("auth").captureCurrentSession();
  const pending = () =>
    sql.getFirstAsync("SELECT id,pending FROM book_transactions WHERE pending IS NOT NULL");
  const sync = lib("transaction-sync").syncTransactions;
  const fixture = path.join(root, "fixture.json");
  const backupPath = path.join(root, "snapshot.db");
  if (step === "stage") {
    await lib("personal-backup-db").stagePersonalBackupRestore(
      new Uint8Array(fs.readFileSync(backupPath)),
      session,
    );
  } else if (step === "restored") {
    assert.equal(restored, true);
    const { vault } = JSON.parse(fs.readFileSync(fixture, "utf8"));
    const data = await store.readTransactions(session, vault, true);
    const sale = data.rows.find((r: any) => r.note === "three");
    assert.equal(sale.status, "blocked");
    assert.equal(sale.stock[0].size, "piece");
    assert.equal(sale.stock[0].cost_factor, 180);
    assert.equal(data.inventory[0].sizes[1].factor, 30);
    assert.equal(
      lib("inventory-model").inventoryView(data.inventory, data.rows).products[0].on_hand_milli,
      360000,
    );
  } else if (old) {
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = tx.getActiveVaultIdSync();
    const product = {
      id: randomUUID(),
      mutation_id: randomUUID(),
      revision: 1,
      kind: "product",
      name: "Eggs",
      unit: "carton",
      sku: "",
      category: "",
      currency: "AFN",
      opening_milli: 3000,
      low_milli: 1000,
      price_minor: 18000,
      cost_minor: 10001,
      archived: false,
    };
    await inventory.receiveInventory(session, vault, [product], true);
    await store.writeTransaction(session, vault, {
      kind: "sale",
      currency: "AFN",
      date: "2026-12-01",
      category: "",
      note: "unsent",
      amount_minor: 18000,
      stock: [
        { product_id: product.id, qty_milli: 1000, unit_minor: 18000, unit_cost_minor: 10001 },
      ],
    });
    const request = await pending();
    assert.ok(request);
    const data = await store.readTransactions(session, vault, true);
    assert.equal(
      lib("inventory-model").inventoryView(data.inventory, data.rows).products[0].on_hand_milli,
      2000,
    );
    phone.server = (_method: string, route: string) => {
      const code = route.endsWith("/transactions")
        ? "visibility_restricted"
        : route.endsWith("/inventory")
          ? "inventory_forbidden"
          : null;
      if (code) return Response.json({ error_code: code }, { status: 403 });
    };
    await assert.rejects(sync(vault, false, true), (e: any) => e.code === "visibility_restricted");
    for (const include of [true, false])
      await assert.rejects(
        store.readTransactions(session, vault, include),
        store.TransactionAccessError,
      );
    assert.deepEqual(await pending(), request);
    assert.equal((await sql.getFirstAsync("SELECT count(*) AS n FROM schema_migrations")).n, 72);
    fs.writeFileSync(fixture, JSON.stringify({ vault, request, product }));
  } else {
    const { vault, request, product } = JSON.parse(fs.readFileSync(fixture, "utf8"));
    assert.deepEqual(await pending(), request);
    assert.equal((await sql.getFirstAsync("SELECT count(*) AS n FROM schema_migrations")).n, 73);
    await assert.rejects(
      store.readTransactions(session, vault, true),
      store.TransactionAccessError,
    );
    const sized = {
      ...product,
      revision: 2,
      mutation_id: randomUUID(),
      sizes: [
        { name: "piece", id: randomUUID(), factor: 1 },
        { name: "tray", id: randomUUID(), factor: 30 },
        { name: "carton", id: randomUUID(), factor: 180 },
      ],
    };
    const permissions = [
      "entry.create",
      "entry.amend",
      "entry.delete",
      "inventory.read",
      "inventory.manage",
      "inventory.use",
    ];
    let puts = 0;
    phone.server = (method: string, route: string, init: RequestInit) => {
      if (!route.includes("/transactions") && !route.includes("/inventory")) return;
      assert.equal(new Headers(init.headers).get("X-Kaata-Inventory-Units"), "1");
      if (route.endsWith("/transactions"))
        return {
          can_access_transactions: true,
          can_read_inventory: true,
          supports_stock_costs: true,
          permissions,
          transactions: [],
          has_more: false,
        };
      if (route.endsWith("/inventory"))
        return { permissions, records: puts ? [] : [sized], has_more: false };
      assert.equal(method, "PUT");
      assert.ok(route.endsWith("/" + request.id));
      const sent = JSON.parse(String(init.body));
      assert.equal(sent.mutation_id, JSON.parse(request.pending).mutation_id);
      puts++;
      return { ...sent, id: request.id, revision: 1 };
    };
    await sync(vault);
    await sync(vault);
    assert.equal(puts, 1);
    assert.equal(await pending(), null);
    assert.equal(await inventory.hasInventorySizes(session, vault), true);
    const data = await store.readTransactions(session, vault, true);
    const view = lib("inventory-model").inventoryView(data.inventory, data.rows);
    assert.equal(view.products[0].on_hand_milli, 360000);
    assert.equal(data.rows[0].stock[0].qty_milli, 1000);
    assert.equal(data.rows[0].stock[0].size_id, undefined);
    assert.equal(lib("profit").profitOf(data.rows).cost, 10001n);
    const line = lib("inventory-units").stockLineForSize(sized, sized.sizes[0].id, 3000, "sale");
    await store.writeTransaction(session, vault, {
      kind: "sale",
      currency: "AFN",
      date: "2026-12-02",
      category: "",
      note: "three",
      amount_minor: 300,
      stock: [line],
    });
    const later = await store.readTransactions(session, vault, true);
    assert.equal(
      lib("inventory-model").inventoryView(later.inventory, later.rows).products[0].on_hand_milli,
      357000,
    );
    const changed = {
      ...sized,
      sizes: [sized.sizes[0], sized.sizes[1], { ...sized.sizes[2], factor: 150 }],
    };
    await assert.rejects(
      inventory.saveInventory(session, vault, changed, later.inventory[0]),
      /size used/,
    );
    const backup = await lib("personal-backup-db").createPersonalBackupSnapshot(false, {
      requireData: true,
      localOnly: true,
      expectedSession: session,
    });
    assert.ok(backup.file.bytesSync().length);
    fs.writeFileSync(backupPath, backup.file.bytesSync());
    backup.dispose();
  }
  assert.deepEqual(databaseErrors, []);
}
if (step) {
  exercise().then(
    () => process.exit(0),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-inventory-"));
  try {
    const archive = path.join(folder, "release.tar");
    execFileSync(
      "git",
      [
        "archive",
        "-o",
        archive,
        release,
        "apps/mobile/lib",
        "apps/mobile/constants",
        "apps/mobile/app.json",
        "apps/_shared",
      ],
      { cwd: path.resolve(__dirname, "../../../..") },
    );
    execFileSync("tar", ["-xf", archive, "-C", folder]);
    for (const phase of ["before", "after", "stage", "restored"])
      execFileSync(process.execPath, [...process.execArgv, __filename, folder, phase], {
        stdio: "inherit",
        env: { ...process.env, NODE_PATH: path.resolve(__dirname, "../../node_modules") },
      });
    console.log("3.2.0 denial, SQLite upgrade, single sale retry, sizes and backup passed");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
