// Run separately with node --import tsx lib/__dev__/home-signed-out-selftest.ts.
// 3.2.0 showed "Loading…" for ever on Home after a sign-out. The owner of a kaata
// that is in Kaata Cloud got no scope, so no customer was read. Real sign-out,
// real database; only native services and the network are replaced.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, signIn, startApp } from "./headless-phone";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-signed-out-"));
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

async function main() {
  const { installId } = await startApp(dir);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const scopes = lib("home-scope") as typeof import("../home-scope");
  const roles = lib("vault-custom-role-policy") as typeof import("../vault-custom-role-policy");
  await db.createSelfProfile("Owner", "Shop", null, "AFN", ["AFN"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const vault = tx.getActiveVaultIdSync();
  const added = await db.createPerson("Customer", null, null);
  assert.ok(added.ok);

  const run = (sql: string, ...args: unknown[]) => database.prepare(sql).run(...args);
  const seat = (role: string | null, account = ACCOUNT, revoked: number | null = null) => {
    run("DELETE FROM vault_members_mirror WHERE vault_id=?", vault);
    if (role)
      run(
        "INSERT INTO vault_members_mirror(vault_id,account_id,role,accepted_at,revoked_at) VALUES(?,?,?,1,?)",
        vault,
        account,
        role,
        revoked,
      );
    tx.setSessionEndedSync(!tx.isSessionEnded());
    tx.setSessionEndedSync(!tx.isSessionEnded());
  };
  /** What Home may show, and whether it may change it. */
  const home = () => {
    const scope = scopes.customerScope();
    return scope ? (scope.canEditPerson ? "edit" : "read") : "nothing";
  };

  // The way a sign-in leaves a kaata that is in Kaata Cloud.
  await signIn(ACCOUNT, installId);
  run("UPDATE vaults SET account_id=?, registered_with_server_at=1 WHERE id=?", ACCOUNT, vault);
  seat("owner");
  assert.equal(home(), "edit", "signed in");
  const before = scopes.customerScope();

  // Without internet, like most sign-outs that nobody asked for.
  await (lib("auth") as typeof import("../auth")).signOut();
  assert.equal(tx.isSessionEnded(), true);
  assert.equal(tx.getSessionAccountIdSync(), null);
  assert.ok(!scopes.belongsToOpenKaata(before), "the picture from before the sign-out is let go");
  assert.equal(home(), "edit", "the owner still sees the customers right after signing out");
  const people = await db.listAllPeopleForSearch(vault, "AFN", { allCurrencies: true });
  assert.deepEqual(people.map((person) => person.name), ["Customer"]);

  // The next start reads the account again and knows it is signed out.
  await tx.refreshAccountIdCache();
  assert.equal(tx.getAccountIdSync(), ACCOUNT);
  assert.equal(tx.getSessionAccountIdSync(), null);
  assert.equal(home(), "edit", "and after a restart");

  // Everything Home offers keeps working, as before 3.2.0.
  const edit = lib("edit-customer-first") as typeof import("../edit-customer-first");
  const api = lib("customer-removal") as typeof import("../customer-removal");
  const seen = edit.readCustomerForEdit(vault, added.id)!;
  const saved = await db.updatePerson(added.id, {
    scope: seen.scope,
    relationshipId: seen.relationshipId,
    note: { seen: seen.note, value: "Friday" },
  });
  assert.ok(saved.ok);
  assert.ok((await db.createPerson("Second", null, null)).ok);
  const reviewed = await api.prepareRemoval([added.id], scopes.customerScope()!);
  assert.ok(reviewed.ok);
  const removed = await api.confirmRemoval(reviewed.review);
  assert.ok(removed.ok);
  assert.equal((await api.undoRemoval(removed.token)).status, "done");

  for (const signedOut of [true, false]) {
    const when = signedOut ? "signed out" : "signed in";
    tx.setSessionEndedSync(signedOut);
    seat("owner", ACCOUNT, 5);
    assert.equal(home(), "nothing", `${when}: somebody who was removed stays out`);
    seat("viewer");
    assert.equal(home(), "read", `${when}: a viewer reads`);
    // A role that may only see some customers never shows the whole list.
    await db.setAppMeta(roles.customRoleCacheKey(vault, ACCOUNT), "{");
    seat("viewer");
    assert.equal(home(), "nothing", `${when}: a role that can't be read shows nothing`);
    await db.setAppMeta(roles.customRoleCacheKey(vault, ACCOUNT), "null");
    // Nobody's seat was saved yet. The list is on the phone and is theirs.
    seat(null);
    assert.equal(home(), "read", `${when}: the owner without a saved seat reads`);
    run("UPDATE vaults SET account_id=? WHERE id=?", OTHER, vault);
    seat(null);
    assert.equal(home(), "nothing", `${when}: somebody else's kaata stays closed`);
    seat("owner", OTHER);
    assert.equal(home(), "nothing", `${when}: also with their seat`);
    run("UPDATE vaults SET account_id=? WHERE id=?", ACCOUNT, vault);
    seat("owner");
    assert.equal(home(), "edit");
  }
  assert.deepEqual(databaseErrors, []);
  console.log("PASS a signed-out owner keeps Home, a removed member doesn't get it back");
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit();
  });
