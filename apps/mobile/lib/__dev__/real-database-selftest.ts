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
  async exportRefusableDeletion() {
    const { installId } = await startApp(file("portable-deletion-owner"));
    await signIn(ACCOUNT, installId);
    const db = lib("db"), tx = lib("db-tx");
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = tx.getActiveVaultIdSync();
    const { id: person } = await db.createPerson("Ali", null, null, undefined, { customerNumber: "۲۵" });
    assert.equal((await db.getPerson(person)).customer_number, "25");
    const id = await db.createEntry(person, "debt", 19.24, "before backup");
    database.prepare("UPDATE event_log SET server_acked_at=?").run(Date.now());
    const deletion = await lib("entry-corrections").deleteEntryWithUndo(id);
    assert.ok(deletion.ok);
    assert.equal((await db.getPerson(person)).balance, 0);
    const saved = await lib("personal-backup-db").createPersonalBackupSnapshot(false, {
      requireData: true, localOnly: true, expectedSession: await session(),
    });
    fs.writeFileSync(file("portable-deletion.db"), saved.file.bytesSync());
    fs.writeFileSync(file("portable-deletion.json"), JSON.stringify({ vault, person, id, event: deletion.token.deletionEventId }));
    saved.dispose();
  },

  async importRefusableDeletion() {
    const { installId } = await startApp(file("portable-deletion-recipient"));
    await signIn(ACCOUNT, installId);
    phone.server = (_method, url) => (url === "/v1/vaults" ? { vaults: [] } : undefined);
    await lib("personal-backup-db").stagePersonalBackupRestore(
      new Uint8Array(fs.readFileSync(file("portable-deletion.db"))), await session(),
    );
  },

  async refuseImportedDeletion() {
    const { vault, person, id, event } = JSON.parse(fs.readFileSync(file("portable-deletion.json"), "utf8"));
    phone.server = (_method, url) => (url === "/v1/vaults" ? { vaults: [] } : undefined);
    assert.equal((await startApp(file("portable-deletion-recipient"))).restored, true);
    const db = lib("db");
    assert.equal((await db.getPerson(person)).balance, 0);
    assert.equal((await db.getPerson(person)).customer_number, "25");
    assert.ok(!database.prepare("SELECT 1 FROM app_meta WHERE key=?").get(`deletion_undo_ref:${event}`));
    assert.ok(database.prepare("SELECT 1 FROM credit_mutation_baselines WHERE event_id=?").get(event));
    phone.server = (_method, url, request) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url !== "/v1/sync/push") return;
      assert.deepEqual(JSON.parse(String(request.body)).events.map(({ event_id }: { event_id: string }) => event_id), [event]);
      return { accepted: [], duplicates: [], vault_server_seq_high: 0,
        rejected: [{ event_id: event, reason: "shared_tally_required" }] };
    };
    await lib("sync/push").pushEvents(vault);
    assert.equal((await db.getPerson(person)).balance, 19.24);
    assert.equal((await db.getEntry(id)).note, "before backup");
    assert.ok(database.prepare("SELECT 1 FROM event_log WHERE event_id=? AND rejected_at IS NOT NULL AND applied_at IS NULL").get(event));
  },

  async leaveWaiting() {
    const { installId } = await startApp(file("leave-waiting"));
    await signIn(ACCOUNT, installId);
    const db = lib("db"), tx = lib("db-tx");
    await db.createSelfProfile("Member", "Shop", "+93700123456", "AFN", ["AFN"], "inventory");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = tx.getActiveVaultIdSync();
    const { id: person } = await db.createPerson("Ali", null, null);
    const id = await db.createEntry(person, "debt", 7.15, "");
    database.prepare("UPDATE event_log SET server_acked_at=?").run(Date.now());
    const deletion = await lib("entry-corrections").deleteEntryWithUndo(id);
    assert.ok(deletion.ok);
    database.prepare("UPDATE vaults SET vault_trust_anchor_pubkey=NULL WHERE id=?").run(vault);
    const leave = lib("vault-router").leaveVaultRouted;
    const calls: string[] = [];
    let allowPush = false;
    phone.server = (_method, url, request) => {
      if (url === "/v1/sync/capabilities") return { multi_currency: true };
      if (url === "/v1/sync/push") {
        calls.push("push");
        if (!allowPush) return;
        const { events } = JSON.parse(String(request.body));
        return { accepted: events.map(({ event_id }: { event_id: string }) => ({ event_id, server_seq: 1 })),
          duplicates: [], rejected: [], vault_server_seq_high: 1 };
      }
      if (url === `/v1/vaults/${vault}/leave`) {
        calls.push("leave");
        return {};
      }
    };
    assert.deepEqual(await leave(vault, ACCOUNT), { ok: false, error: { kind: "pending_entries", count: 1 } });
    assert.deepEqual(calls, ["push"]);
    allowPush = true;
    assert.deepEqual(await leave(vault, ACCOUNT), { ok: true, result: { kind: "server" } });
    assert.deepEqual(calls, ["push", "push", "leave"]);
  },

  async billFirstBind() {
    const { installId } = await startApp(file("bill-first-bind-phone"));
    const db = lib("db"), tx = lib("db-tx"), auth = lib("auth");
    const store = lib("transaction-store"), replacement = lib("bill-replacement");
    await db.createSelfProfile("Owner", "Shop", "+93700123456", "AFN", ["AFN"], "business");
    tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
    const vault = tx.getActiveVaultIdSync();
    const local = await auth.captureCurrentSession();
    assert.equal(local.accountId, null);
    const source = await store.writeTransaction(local, vault, {
      kind: "sale", date: today(), currency: "AFN", category: "", note: "", amount_minor: 1234,
      bill: { customer: "Ali", items: [{ name: "Flour", qty_milli: 1000, unit_minor: 1234 }],
        discount_minor: 0, paid_minor: 1234 },
    });
    const draft = await replacement.copyBillForReplacement(local, vault, source, { kind: "cash" });
    assert.ok(draft.ok, JSON.stringify(draft));
    assert.ok((await replacement.saveBillReplacement(local, draft.value)).ok);
    const before = await replacement.listBillReplacementNotes(local, vault);
    assert.ok(before.ok && before.value.length === 1);
    const localKey = `bill_replacement:${vault}:local:${source}`;
    const otherOwned = randomUUID();
    database.prepare(`INSERT INTO vaults
        (id,name,currency,legacy_currency,default_entry_currency,created_at,updated_at,vault_trust_anchor_pubkey)
        SELECT ?,'Other shop',currency,legacy_currency,default_entry_currency,created_at,updated_at,vault_trust_anchor_pubkey
        FROM vaults WHERE id=?`).run(otherOwned, vault);
    const otherKey = `bill_replacement:${otherOwned}:local:${source}`;
    const unrelatedKey = `bill_replacement:${randomUUID()}:local:${source}`;
    const copyNote = database.prepare("INSERT INTO app_meta SELECT ?,value FROM app_meta WHERE key=?");
    for (const key of [otherKey, unrelatedKey]) copyNote.run(key, localKey);
    const claim = Buffer.from(JSON.stringify({ account_id: ACCOUNT, install_id: installId, exp: 4102444800 }))
      .toString("base64url");
    phone.server = (method, path) => {
      if (path === "/v1/auth/email/signin") return {
        account_id: ACCOUNT, default_vault_id: vault, session_jwt: `e30.${claim}.x`,
        user: { name: "Owner", email: "owner@example.test" },
      };
      if (path === "/v1/vaults") {
        if (method === "POST") return { vault_id: otherOwned };
        return { vaults: [vault, otherOwned].map((id) => ({ vault_id: id, role: "owner" })) };
      }
    };
    await auth.emailSignIn("owner@example.test", "fixture");
    const signed = await auth.captureCurrentSession();
    const after = await replacement.listBillReplacementNotes(signed, vault);
    assert.ok(after.ok && after.value.length === 1, JSON.stringify(after));
    assert.equal(after.value[0].replacementId, draft.value.replacementId);
    const meta = database.prepare("SELECT value FROM app_meta WHERE key=?");
    assert.equal(meta.get(localKey), undefined);
    assert.ok(meta.get(otherKey), "only the first registered book was bound on sign-in");
    assert.ok(meta.get(unrelatedKey), "a different kaata was not bound");
    await lib("sync/reconcile").reconcileVaultRegistrations();
    assert.equal(meta.get(otherKey), undefined);
    assert.ok(meta.get(`bill_replacement:${otherOwned}:${ACCOUNT}:${source}`));
    assert.ok(meta.get(unrelatedKey), "registration only adopted the verified owner book");
    const pendingSource = await store.nextTransaction(signed, vault);
    assert.equal(pendingSource.id, source);
    await store.receiveTransactions(signed, vault, [{ ...pendingSource, revision: 3 }], null);
    const pendingCopy = await store.nextTransaction(signed, vault);
    assert.equal(pendingCopy.id, draft.value.replacementId);
    assert.deepEqual(pendingCopy.replacement, {
      source_id: source, source_revision: 3, source_mutation_id: pendingSource.mutation_id,
    });
  },

  async corrections() {
    const { exerciseEntryCorrections } = await import("./entry-corrections-selftest");
    await exerciseEntryCorrections(file("corrections-phone"));
  },

  async recurringCollision() {
    const { exerciseRecurringTallySync } = await import("./recurring-tally-sync-selftest");
    await exerciseRecurringTallySync(file("recurring-collision"));
  },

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
    const original = {
      ...sale("original sale", 12.34), id: randomUUID(), revision: 1, mutation_id: randomUUID(),
      deleted: false, bill: {
        number: "12", customer: "", paid_minor: 1234, discount_minor: 0,
        items: [{ name: "Tea", qty_milli: 1000, unit_minor: 1234 }],
      },
    };
    const replacement = {
      ...original, id: randomUUID(), revision: 2, mutation_id: randomUUID(), note: "copy of sale",
      bill: { ...original.bill, number: "13" },
      replaces_bill: { id: original.id, revision: original.revision, mutation_id: original.mutation_id },
    };
    // A second phone has only the authenticated transaction feed, no local reminder.
    phone.server = (_method, route) => route.endsWith("/transactions")
      ? { can_access_transactions: true, supports_bill_replacements: true, has_more: false,
          permissions: ["entry.create", "entry.amend", "entry.delete"], transactions: [original, replacement] }
      : undefined;
    await lib("transaction-sync").syncTransactions(vault);
    const replacements = lib("bill-replacement");
    const reminders = await replacements.listBillReplacementNotes(now, vault);
    assert.ok(reminders.ok);
    assert.deepEqual(reminders.value.map(({ originalId, replacementId, replacementStatus }: any) =>
      [originalId, replacementId, replacementStatus]), [[original.id, replacement.id, "saved"]]);
    assert.deepEqual(await replacements.copyBillForReplacement(now, vault, replacement.id, { kind: "cash" }), {
      ok: false, reason: "replacement_source_alive", sourceId: original.id,
    });
    phone.server = () => undefined;
    const id = await book.writeTransaction(now, vault, sale("tea", 90));
    const first = (await book.readTransactions(now, vault)).rows.find((row: any) => row.id === id);
    assert.equal(first?.note, "tea", String(id));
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
      ["copy of sale", 12_34, "saved"],
      ["original sale", 12_34, "saved"],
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
    fs.writeFileSync(file("state.json"), JSON.stringify({ vault, seen, originalId: original.id, replacementId: replacement.id }));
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
    const { vault, seen, originalId, replacementId } = saved();
    const now = await picture(vault);
    assert.deepEqual(now.people, { Karim: 500 + 60, Nadia: -60 });
    assert.deepEqual(
      now.sales,
      seen.sales.map(([note, amount, status]: string[]) => [note, amount, status === "saved" ? "saved" : "blocked"]),
    );
    assert.deepEqual(
      now.hawalas,
      seen.hawalas.map(([number, amount]: string[]) => [number, amount, "refused"]),
    );
    const replacements = lib("bill-replacement");
    const current = await session();
    const reminders = await replacements.listBillReplacementNotes(current, vault);
    assert.ok(reminders.ok);
    assert.deepEqual(reminders.value.map((note: any) => [note.originalId, note.replacementId, note.removal.ok]),
      [[originalId, replacementId, true]]);
    assert.deepEqual(await replacements.dismissBillReplacement(current, vault, originalId, replacementId), {
      ok: true, value: undefined,
    });
    assert.deepEqual(await replacements.listBillReplacementNotes(current, vault), { ok: true, value: [] });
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
