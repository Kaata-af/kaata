import assert from "node:assert/strict";
import { test } from "node:test";
import { amountText, balanceWith, correctionOf, thenText, typedMinor } from "./tally-form-model";

test("a correction records the difference, to the smallest unit and in both directions", () => {
  const gave = (minor: number) => ({ minor, side: "gave" as const });
  const received = (minor: number) => ({ minor, side: "received" as const });
  // 5,000 given that should have been 500.
  assert.deepEqual(correctionOf(gave(500_000), gave(50_000)), received(450_000));
  assert.deepEqual(correctionOf(received(500_000), received(50_000)), gave(450_000));
  assert.deepEqual(correctionOf(gave(50_000), gave(500_000)), gave(450_000));
  assert.deepEqual(correctionOf(gave(10_001), gave(10_000)), received(1));
  // Nothing at all happened.
  assert.deepEqual(correctionOf(gave(500_000), gave(0)), received(500_000));
  assert.deepEqual(correctionOf(received(1), received(0)), gave(1));
  // The side was wrong: both amounts together.
  assert.deepEqual(correctionOf(gave(500_000), received(500_000)), received(1_000_000));
  assert.deepEqual(correctionOf(received(500_000), gave(250_050)), gave(750_050));
  // The same amount and side leave nothing to record.
  assert.equal(correctionOf(gave(500_000), gave(500_000)), null);
  // A zero has no side.
  assert.equal(correctionOf(gave(0), received(0)), null);
});

test("an empty amount and 0 are zero only in a correction", () => {
  for (const text of ["", " ", "0", "00", "0.00", "۰"]) {
    assert.equal(typedMinor(text), null, JSON.stringify(text));
    assert.equal(typedMinor(text, true), 0, JSON.stringify(text));
  }
  assert.equal(typedMinor("4500"), 450_000);
  assert.equal(typedMinor("۵۰۰"), 50_000);
  assert.equal(typedMinor("12.5"), 1250);
  assert.equal(typedMinor(".05"), 5);
  for (const text of ["-1", "1.234", "abc", "1,000,000,0"]) {
    assert.equal(typedMinor(text), null, text);
    assert.equal(typedMinor(text, true), null, text);
  }
  assert.equal(amountText(450_000), "4500");
  assert.equal(amountText(1250), "12.50");
  assert.equal(amountText(5), "0.05");
  assert.equal(typedMinor(amountText(123_456_789)), 123_456_789);
});

test("the balance afterwards is the account without the old tally, plus the new one", () => {
  assert.equal(balanceWith(240_000, { minor: 550_000, side: "gave" }), 790_000);
  assert.equal(balanceWith(240_000, { minor: 550_000, side: "received" }), -310_000);
  assert.equal(balanceWith(null, { minor: 1, side: "gave" }), null);
  assert.equal(balanceWith(1, null), null);
  assert.equal(balanceWith(Number.MAX_SAFE_INTEGER, { minor: 1, side: "gave" }), null);
  assert.equal(thenText("Karim", 790_000, "AFN")?.key, "thenTheyOwe");
  assert.equal(thenText("Karim", -1, "AFN")?.key, "thenYouOwe");
  assert.equal(thenText("Karim", 0, "AFN")?.key, "thenEven");
  assert.equal(thenText("Karim", null, "AFN"), null);
});
