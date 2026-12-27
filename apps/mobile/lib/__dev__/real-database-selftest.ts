// The app's own code on the database that a phone really has, without internet:
// a day of work, the app closed and opened again, and its backup on a new phone.
// On 27 December 2026 a trigger for transfers blocked every hawala between two
// customers. No other test saw it, because they make their own tables.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const [, , root, step] = process.argv;
const file = (name: string) => path.join(root, name);
const saved = () => JSON.parse(fs.readFileSync(file("state.json"), "utf8"));
const session = () => lib("auth").captureCurrentSession();
const today = () => lib("transaction-view").transactionDay(Date.now());

/** What the owner sees. */
async function picture(vault: string) {
  const now = await session();
  const people = await lib("db").listAllPeople(vault, "AFN");
  const sales = (await lib("transaction-store").readTransactions(now, vault)).rows;
  const { day } = await lib("cash-book-store").readCashBook(now, vault, "AFN", today());
  const { rows } = await lib("hawala-sync").readJournal(now, vault);
  return {
    people: Object.fromEntries(people.map((person: any) => [person.name, person.balance])),
    notes: database
      .prepare("SELECT note FROM entries WHERE is_deleted=0 ORDER BY note")
      .pluck()
      .all(),
    sales: sales.map((row: any) => [row.note, row.amount_minor, row.status]).sort(),
    cash: [day.expected, day.counted].map(String),
    hawalas: rows.map((row: any) => [row.number, row.amount_minor, row.unsent?.status]),
  };
}

const steps: Record<string, () => Promise<void>> = {
  async work() {
    const { installId } = await startApp(file("phone"));
    const db = lib("db");
    await signIn(ACCOUNT, installId);
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "business");
    lib("db-tx").setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = lib("db-tx").getActiveVaultIdSync();
    const now = await session();
    const person = async (name: string, number: string) => {
      assert.equal((await db.createPerson(name, null, number, "AF")).ok, true);
      const row = database
        .prepare(
          "SELECT u.id, r.id AS relationship FROM users u JOIN relationships r ON r.user_b_id=u.id WHERE u.display_name=?",
        )
        .get(name) as { id: string; relationship: string };
      return { ...row, name };
    };
    const karim = await person("Karim", "0700111222");
    const nadia = await person("Nadia", "0700111333");

    // Tallies: one corrected, one deleted, and a transfer.
    await db.updateEntry(await db.createEntry(karim.id, "debt", 400, "rice"), 500, "rice");
    await db.softDeleteEntry(await db.createEntry(karim.id, "debt", 7, "a mistake"));
    await lib("transfers").createTransfer(now, vault, {
      fromId: karim.id,
      toId: nadia.id,
      fromCurrency: "AFN",
      toCurrency: "AFN",
      fromAmount: 60,
      toAmount: 60,
      occurredAtMs: Date.now(),
      note: "moved",
      locale: "en",
    });

    // Hawalas: between two customers, for one of them, and only in cash.
    const account = ({ name, relationship }: typeof karim) => ({
      name,
      phone: "",
      relationship_id: relationship,
      settlement: "ledger",
    });
    const cash = (name: string) => ({ name, phone: "", settlement: "cash" });
    const hawala = async (number: string, sender: object, recipient: object, amount: number) => {
      const review = await lib("hawalas").reviewHawala(now, vault, {
        id: randomUUID(),
        number,
        direction: "sent",
        origin: "Kabul",
        destination: "Herat",
        district: "",
        sender,
        recipient,
        currency: "AFN",
        amount_minor: amount * 100,
        occurred_at_ms: Date.now(),
      });
      const [first] = Object.keys(review.drafts);
      if (first) review.notes = { [first]: "My own words" };
      return lib("hawala-sync").recordHawala(now, vault, review);
    };
    for (const row of [
      await hawala("1", account(karim), account(nadia), 250),
      await hawala("2", account(nadia), cash("Ahmad"), 30),
      await hawala("3", cash("Walk-in"), cash("Ahmad"), 75),
    ])
      assert.equal(row.unsent.status, "waiting");

    // Sales and the cash drawer.
    const sale = (note: string, amount: number, kind = "sale") => ({
      kind,
      amount_minor: amount * 100,
      currency: "AFN",
      date: today(),
      category: "",
      note,
      payment_method: "cash",
    });
    const book = lib("transaction-store");
    const id = await book.writeTransaction(now, vault, sale("tea", 90));
    const first = (await book.readTransactions(now, vault)).rows[0];
    assert.equal(first.note, "tea", String(id));
    await book.writeTransaction(now, vault, sale("tea and sugar", 95), first);
    await book.writeTransaction(now, vault, sale("rent", 30, "expense"));
    const { day } = await lib("cash-book-store").readCashBook(now, vault, "AFN", today());
    await lib("cash-book-store").changeCash(now, vault, "AFN", {
      day,
      opening: 1000_00,
      counted: 1200_00,
    });

    const seen = await picture(vault);
    assert.deepEqual(seen.people, { Karim: 500 + 60 + 250, Nadia: -60 - 250 + 30 });
    assert.equal(seen.notes.filter((note) => note === "My own words").length, 2);
    assert.deepEqual(seen.sales, [
      ["rent", 30_00, "pending"],
      ["tea and sugar", 95_00, "pending"],
    ]);
    assert.deepEqual(seen.hawalas.map(([number]: string[]) => number).sort(), ["1", "2", "3"]);

    // The rules in the database that guard saved money.
    const refuses = (change: string, words: RegExp) =>
      assert.throws(() => database.prepare(`UPDATE entries SET ${change}`).run(), words);
    refuses("note='x' WHERE transfer_id IS NOT NULL AND hawala_id IS NULL", /reversed together/);
    refuses("amount_afn=1 WHERE transfer_id IS NOT NULL AND hawala_id IS NULL", /reversed/);
    refuses("amount_afn=1 WHERE hawala_id IS NOT NULL", /./);
    refuses("note='x' WHERE hawala_id IS NOT NULL", /./);
    fs.writeFileSync(file("state.json"), JSON.stringify({ vault, seen }));
  },

  async reopened() {
    await startApp(file("phone"));
    const { vault, seen } = saved();
    assert.deepEqual(await picture(vault), seen);
    const copy = await lib("personal-backup-db").createPersonalBackupSnapshot(true, {
      requireData: true,
      localOnly: true,
      expectedSession: await session(),
    });
    fs.writeFileSync(file("backup.db"), copy.file.bytesSync());
    copy.dispose();
  },

  async restore() {
    const { installId } = await startApp(file("new-phone"));
    await signIn(ACCOUNT, installId);
    phone.server = (_method, url) => (url === "/v1/vaults" ? { vaults: [] } : undefined);
    const bytes = new Uint8Array(fs.readFileSync(file("backup.db")));
    await lib("personal-backup-db").stagePersonalBackupRestore(bytes, await session());
  },

  // Work that was not sent yet waits for the owner, because the copy may be old.
  async restored() {
    phone.server = (_method, url) => (url === "/v1/vaults" ? { vaults: [] } : undefined);
    assert.equal((await startApp(file("new-phone"))).restored, true);
    const { vault, seen } = saved();
    const now = await picture(vault);
    assert.deepEqual(now.people, { Karim: 500 + 60, Nadia: -60 });
    assert.deepEqual(
      now.sales,
      seen.sales.map(([note, amount]: string[]) => [note, amount, "blocked"]),
    );
    assert.deepEqual(
      now.hawalas,
      seen.hawalas.map(([number, amount]: string[]) => [number, amount, "refused"]),
    );
  },
};

if (step) {
  const words = console.warn;
  console.warn = (...args) => /^\[/.test(String(args[0])) || words(...args);
  steps[step]()
    .then(() => {
      assert.deepEqual(databaseErrors, []);
      process.exit(0);
    })
    .catch((error) => {
      console.error(error, databaseErrors);
      process.exit(1);
    });
} else {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-phone-"));
  try {
    for (const name of Object.keys(steps)) {
      const { status } = spawnSync(
        process.execPath,
        [...process.execArgv, __filename, folder, name],
        { stdio: "inherit" },
      );
      assert.equal(status, 0, `The phone failed at "${name}"`);
    }
    console.log("Real database selftest passed");
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
