import assert from "node:assert/strict";
import { test } from "node:test";
import { between } from "./use-selection";

test("Shift picks every row between two clicks, in either direction", () => {
  const rows = ["a", "b", "c", "d", "e"];
  assert.deepEqual(between(rows, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(between(rows, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(between(rows, "c", "c"), ["c"]);
  assert.deepEqual(between(rows, null, "c"), ["c"], "nothing was clicked before");
  assert.deepEqual(between(rows, "gone", "c"), ["c"], "the first row left the list");
});
