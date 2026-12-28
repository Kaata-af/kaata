// The bill that somebody is putting together stays when Android closes the app, in this
// account and this kaata only. On the app's own database, with a new process for each
// start of the app. The page over it is in inventory-home-selftest.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Product } from "../inventory-model";

const [, , dir, step] = process.argv;
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const product = (id: string, name: string, change: Partial<Product> = {}): Product => ({
  id,
  mutation_id: id,
  revision: 1,
  status: "saved",
  kind: "product",
  name,
  sku: "",
  unit: "kg",
  category: "",
  currency: "AFN",
  price_minor: 5000,
  cost_minor: 4000,
  opening_milli: 0,
  low_milli: 0,
  archived: false,
  on_hand_milli: 9000,
  ...change,
});

async function start() {
  const phone = require("./headless-phone") as typeof import("./headless-phone");
  const { databaseErrors, lib, signIn, startApp } = phone;
  const { installId } = await startApp(dir);
  const { database } = phone;
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const auth = lib("auth") as typeof import("../auth");
  const bills = lib("running-bill") as typeof import("../running-bill");
  const rules = lib("sale-bill") as typeof import("../sale-bill");
  const stored = () =>
    (
      database
        .prepare("SELECT key FROM app_meta WHERE key GLOB 'running_bill*' ORDER BY key")
        .all() as { key: string }[]
    ).map(({ key }) => key);
  const vault = () => tx.getActiveVaultIdSync();
  const key = (account = ACCOUNT, of = vault()) => bills.runningBillKey(account, of);
  const tea = product("7ea00000-0000-4000-8000-000000000000", "Tea");

  if (step === "sell") {
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
    await signIn(ACCOUNT, installId);
    assert.equal(bills.runningBill(key()).sale.items.length, 0);
    let heard = 0;
    const stop = bills.onRunningBill(() => heard++);
    // Three quick taps and a customer. The phone writes once at the end.
    let sale = rules.emptySale();
    for (let i = 0; i < 3; i++) {
      sale = rules.putOnBill(sale, tea, undefined, "AFN");
      bills.keepRunningBill(key(), sale);
    }
    sale = { ...sale, customer: "Farah", payment: "bank", paid: "50" };
    bills.keepRunningBill(key(), sale);
    assert.equal(heard, 4, "a second open Inventory shows the same bill at once");
    assert.equal(bills.runningBill(key()).sale, sale);
    await bills.runningBillWritten();
    stop();
    assert.deepEqual(stored(), [key()]);
  }

  if (step === "again") {
    // Android closed the app. The first frame has it, with what was chosen for paying.
    const { sale } = bills.runningBill(key());
    assert.deepEqual(
      sale.items.map((line) => [line.name, line.quantity, line.price]),
      [["Tea", "3", "50"]],
    );
    assert.deepEqual([sale.customer, sale.payment, sale.paid], ["Farah", "bank", "50"]);
    // The price changed meanwhile. It comes back with the one of today.
    const now = rules.settleSale(sale, [{ ...tea, price_minor: 6000 }]);
    assert.deepEqual([now.sale.items[0].price, now.repriced], ["60", ["Tea"]]);
    // Nobody else sees it: not another account, and not another kaata.
    assert.equal(bills.runningBill(key(OTHER)).sale.items.length, 0);
    assert.equal(bills.runningBill(key(ACCOUNT, randomUUID())).sale.items.length, 0);
    // Emptied or saved, it is gone here and after the next start.
    bills.keepRunningBill(key(), rules.emptySale());
    await bills.runningBillWritten();
    assert.deepEqual(stored(), []);
    bills.keepRunningBill(key(), sale);
    await bills.runningBillWritten();
  }

  if (step === "damaged") {
    // Something half written, from another version, or by hand never closes Inventory.
    for (const value of ["", "{", "null", "[]", '{"items":[{}]}', '{"items":[1]}']) {
      const other = key(ACCOUNT, randomUUID());
      await db.setAppMeta(other, value);
      assert.deepEqual(bills.runningBill(other).sale, rules.emptySale(), value);
    }
    await bills.runningBillWritten();
    assert.equal(bills.runningBill(key()).sale.items.length, 1);

    // A deleted kaata takes its bill along, and the one that stays keeps its own.
    const gone = randomUUID();
    database
      .prepare("INSERT INTO vaults(id,name,created_at,updated_at) VALUES(?,?,1,1)")
      .run(gone, "Second");
    const { sale } = bills.runningBill(key());
    bills.keepRunningBill(key(ACCOUNT, gone), sale);
    await bills.runningBillWritten();
    assert.ok(stored().includes(key(ACCOUNT, gone)));
    database.prepare("UPDATE vaults SET archived_at=1 WHERE id=?").run(gone);
    const here = vault();
    tx.setActiveVaultIdCache(gone);
    tx.setActiveVaultIdCache(here);
    await bills.runningBillWritten();
    assert.deepEqual(stored(), [key()]);
    assert.equal(bills.runningBill(key(ACCOUNT, gone)).sale.items.length, 0);
  }

  if (step === "out") {
    const { sale } = bills.runningBill(key());
    assert.equal(sale.items.length, 1);
    let heard = 0;
    bills.onRunningBill(() => heard++);
    await auth.signOut();
    await bills.runningBillWritten();
    assert.ok(heard, "the page empties at once");
    assert.equal(bills.runningBill(key()).sale.items.length, 0);
    assert.deepEqual(stored(), [], "nothing of it stays on the phone");
    // The page that is still open can't write it back.
    bills.keepRunningBill(key(), sale);
    await bills.runningBillWritten();
    assert.deepEqual(stored(), []);
  }
  assert.deepEqual(databaseErrors, []);
}

if (step) {
  start().then(
    () => process.exit(0),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-bill-"));
  try {
    for (const phase of ["sell", "again", "damaged", "out"])
      execFileSync(process.execPath, [...process.execArgv, __filename, folder, phase], {
        stdio: "inherit",
      });
    console.log("running bill: kept over a restart, per account and kaata, gone after sign-out");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
