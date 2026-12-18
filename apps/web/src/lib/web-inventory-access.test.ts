import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryGrantsForRole, inventorySeatAccess } from "./web-inventory-access";

test("retained read access follows the book grant while stock changes need personal Gold", () => {
  for (const seat of ["view", "use", "manage"] as const) {
    assert.deepEqual(inventorySeatAccess(seat, false), { read: true, use: false, manage: false });
  }
  assert.deepEqual(inventorySeatAccess("view", true), { read: true, use: false, manage: false });
  assert.deepEqual(inventorySeatAccess("use", true), { read: true, use: true, manage: false });
  assert.deepEqual(inventorySeatAccess("manage", true), { read: true, use: true, manage: true });
  assert.deepEqual(inventorySeatAccess("hidden", true), { read: false, use: false, manage: false });
  assert.equal(inventorySeatAccess(undefined, true).read, true);
  assert.equal(inventorySeatAccess(undefined, false).read, false);
  assert.equal(inventorySeatAccess("legacy", false).read, false);
});

test("inventory grant choices stop at the member’s role", () => {
  assert.deepEqual(inventoryGrantsForRole("viewer"), ["hidden", "view"]);
  assert.deepEqual(inventoryGrantsForRole("clerk"), ["hidden", "view", "use"]);
  assert.deepEqual(inventoryGrantsForRole("editor"), ["hidden", "view", "use", "manage"]);
});
