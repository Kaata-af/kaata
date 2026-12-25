import assert from "node:assert/strict";
import { test } from "node:test";
import { sortBalances, type Entry } from "./personal-example";

const entry = (who: Entry["who"], gave: boolean, text: string): Entry => ({
  id: who + text,
  who,
  note: "sewing",
  gave,
  text,
});

test("what people owe you and what you owe add up on their own sides", () => {
  const book = [
    entry("maryam", true, "2,000"),
    entry("shop", false, "760"),
    entry("nargis", true, "۵۰۰"),
  ];
  assert.deepEqual(sortBalances(book), {
    collect: [
      { who: "maryam", minor: 200000 },
      { who: "nargis", minor: 50000 },
    ],
    pay: [{ who: "shop", minor: 76000 }],
  });
  // A part comes back, and the rest stays on the same side.
  assert.equal(sortBalances([...book, entry("maryam", false, "1000")]).collect[0].minor, 100000);
});

test("a settled account leaves both sides, and one that turns around changes sides", () => {
  const lent = entry("maryam", true, "500");
  assert.deepEqual(sortBalances([lent, entry("maryam", false, "500")]), { collect: [], pay: [] });
  assert.deepEqual(sortBalances([lent, entry("maryam", false, "800.50")]), {
    collect: [],
    pay: [{ who: "maryam", minor: 30050 }],
  });
  // An empty or unfinished amount counts as nothing.
  assert.deepEqual(sortBalances([entry("shop", true, "")]), { collect: [], pay: [] });
});
