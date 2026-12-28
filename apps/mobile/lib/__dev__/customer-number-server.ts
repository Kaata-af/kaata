// Run from TestCustomerNumbersPhone. The server test owns the temporary directory.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { databaseErrors, lib, phone, signIn, startApp } from "./headless-phone";

const [, , root, account, step] = process.argv;
const file = (name: string) => path.join(root, name);
const write = (name: string, data: unknown) => fs.writeFileSync(file(name), JSON.stringify(data));
const load = (name: string) => JSON.parse(fs.readFileSync(file(name), "utf8"));
let vault = "", batch = "", install = "";
let anchor = "";
const db = lib("db"), tx = lib("db-tx"), auth = lib("auth");

phone.server = (method, url, request) => {
  const input = () => JSON.parse(String(request.body));
  if (url === "/v1/auth/email/signin") {
    const claims = Buffer.from(JSON.stringify({ account_id: account, install_id: install, exp: 4102444800 })).toString("base64url");
    return { account_id: account, default_vault_id: anchor ? vault : null, session_jwt: `e30.${claims}.x`,
      user: { name: "Owner", email: "owner@example.test" } };
  }
  if (url === "/v1/vaults" && method === "POST") {
    const row = input();
    anchor = row.vault_trust_anchor_pubkey;
    write("vault.json", row);
    return { vault_id: vault };
  }
  if (url === "/v1/vaults") return { vaults: anchor ?
    [{ vault_id: vault, role: "owner", vault_trust_anchor_pubkey: anchor }] : [] };
  if (url === "/v1/devices/register-key") {
    write(install + ".key", input().ed25519_pubkey);
    return {};
  }
  if (url === "/v1/sync/capabilities") return { multi_currency: true };
  if (url === "/v1/sync/push" && batch) {
    const body = input();
    write(batch + ".json", body);
    return { accepted: body.events.map((e: any, i: number) => ({ event_id: e.event_id, server_seq: i + 1 })),
      duplicates: [], rejected: [], vault_server_seq_high: body.events.length };
  }
};

async function author(prefix: string) {
  const numbers = lib("customer-numbers");
  await numbers.setAutoCustomerNumbers(vault, true);
  const create = async (name: string, customerNumber: string) => {
    const person = await db.createPerson(prefix + name, null, null, undefined, { customerNumber });
    assert.equal(person.customerNumber, customerNumber);
    return db.getActiveRelationshipIdForPerson(person.id);
  };
  await create(" add", "25");
  await numbers.setCustomerNumber(vault, await create(" edit", "26"), "42");
  await numbers.setCustomerNumber(vault, await create(" clear", "27"), null);
}

async function capture(name: string) {
  batch = name;
  await lib("sync/push").pushEvents(vault);
  batch = "";
  assert.ok(fs.existsSync(file(name + ".json")), "no upload for " + name);
}

async function backup() {
  const saved = await lib("personal-backup-db").createPersonalBackupSnapshot(false, {
    requireData: true, localOnly: true, expectedSession: await auth.captureCurrentSession(),
  });
  fs.writeFileSync(file("portable.db"), saved.file.bytesSync());
  saved.dispose();
}

async function main() {
  if (["stage", "restored", "reader"].includes(step)) {
    const v = load("vault.json");
    vault = v.vault_id;
    anchor = v.vault_trust_anchor_pubkey;
  }
  const boot = await startApp(file(step === "stage" ? "restored" : step === "move" ? "owner" : step));
  install = boot.installId;
  if (step === "owner" || step === "seed") {
    if (!boot.restored) {
      await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
      tx.setLocalSelfUserIdCache((await db.getLocalSelf()).user_id);
      vault = tx.getActiveVaultIdSync();
      await author("guest");
      if (step === "seed") return backup();
    }
    vault = tx.getActiveVaultIdSync();
    await auth.emailSignIn("owner@example.test", "fixture");
    await lib("sync/reconcile").reconcileVaultRegistrations();
    assert.ok(anchor);
    await capture("guest");
    await auth.signOut();
    assert.equal(tx.getSessionAccountIdSync(), null);
    await author("return");
    await auth.emailSignIn("owner@example.test", "fixture");
    await capture("return");
    await author("backup");
    await backup();
  } else if (step === "stage" || step === "move") {
    if (step === "stage") await signIn(account, install);
    await lib("personal-backup-db").stagePersonalBackupRestore(
      new Uint8Array(fs.readFileSync(file("portable.db"))), await auth.captureCurrentSession(),
    );
  } else if (step === "restored") {
    assert.equal(boot.restored, true);
    assert.notEqual(lib("mesh/device-key").getDevicePubkey(), anchor);
    await auth.emailSignIn("owner@example.test", "fixture");
    await capture("backup");
    await author("new key");
    await capture("new key");
  } else {
    await signIn(account, install);
    await db.createSelfProfile("Owner", "New phone", null, "AFN", ["AFN"]);
    const self = (await db.getLocalSelf()).user_id;
    tx.setLocalSelfUserIdCache(self);
    await lib("restore").restoreFromSnapshot(load("snapshot.json"), { localSelfId: self });
    const people = await db.listAllPeopleForSearch(vault);
    assert.equal(people.length, 12);
    for (const row of people)
      assert.equal(row.customer_number, row.name.endsWith(" add") ? "25" : row.name.endsWith(" edit") ? "42" : null, row.name);
    assert.equal(await lib("customer-numbers").nextCustomerNumber(vault), "43");
  }
  assert.deepEqual(databaseErrors, []);
}
main().then(() => process.exit(0)).catch((error) => {
  console.error(error, databaseErrors);
  process.exit(1);
});
