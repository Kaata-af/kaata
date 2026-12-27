// Run separately with node --import tsx lib/__dev__/home-local-shop-selftest.ts.
// This phone has never signed in. No session or account fixture is installed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, databaseErrors, lib, startApp } from "./headless-phone";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaata-home-local-"));
async function main() {
  await startApp(dir);
  const db = lib("db") as typeof import("../db");
  const tx = lib("db-tx") as typeof import("../db-tx");
  const scopes = lib("home-scope") as typeof import("../home-scope");
  const api = lib("customer-removal") as typeof import("../customer-removal");
  await db.createSelfProfile("Local owner", "Local shop", null, "AFN", ["AFN"]);
  tx.setLocalSelfUserIdCache((await db.getLocalSelf())!.user_id);
  const scope = scopes.customerScope();
  assert.ok(scope && scope.accountId === null && scope.canEditPerson);
  const added = await db.createPerson("Customer", null, null);
  assert.ok(added.ok);
  const edit = lib("edit-customer-first") as typeof import("../edit-customer-first");
  const seen = edit.readCustomerForEdit(scope.vaultId, added.id)!;
  assert.ok(
    (
      await db.updatePerson(added.id, {
        scope: seen.scope,
        relationshipId: seen.relationshipId,
        note: { seen: seen.note, value: "Friday" },
      })
    ).ok,
  );
  const reviewed = await api.prepareRemoval([added.id], scope);
  assert.ok(reviewed.ok && reviewed.review.needsConfirmation);
  const removed = await api.confirmRemoval(reviewed.review);
  assert.ok(removed.ok);
  assert.equal((await api.undoRemoval(removed.token)).status, "done");
  assert.equal(edit.readCustomerForEdit(scope.vaultId, added.id)?.note, "Friday");
  assert.deepEqual(databaseErrors, []);
  console.log("PASS local shop without an account can read, edit, remove and undo");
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
