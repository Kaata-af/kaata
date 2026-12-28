import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { convertAtoms } from "../../../mobile/lib/rial-toman.ts";

for (const [i, c] of JSON.parse(readFileSync(new URL("../../../_shared/rial-toman-vectors.json", import.meta.url), "utf8")).entries()) {
  test("Rial/Toman " + i, () => {
    const p = convertAtoms(c.from, c.rows);
    assert.deepEqual(p.after.map(a => a.minor), c.minor);
    assert.deepEqual(p.blocks.map(b => b.reason), c.blocks);
    for (const [k, v] of Object.entries(c.totals ?? {})) assert.equal(p.beforeTotals[k], v);
    if (!p.blocks.length) assert.deepEqual(p.beforeTotals, p.afterTotals);
  });
}
