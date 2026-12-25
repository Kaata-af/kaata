import assert from "node:assert/strict";
import { test } from "node:test";
import { releasesSheet } from "./dialog-gestures";

test("a sheet closes after a long pull or a flick and springs back from anything less", () => {
  assert.equal(releasesSheet(150, 800, 0), true);
  assert.equal(releasesSheet(60, 200, 0), true, "a quarter of a short sheet is enough");
  assert.equal(releasesSheet(40, 800, 0.8), true);
  assert.equal(releasesSheet(100, 800, 0.1), false);
  assert.equal(releasesSheet(12, 800, 3), false, "a tap that slipped is not a flick");
  assert.equal(releasesSheet(0, 800, 0), false);
});
