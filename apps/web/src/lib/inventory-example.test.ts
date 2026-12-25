import assert from "node:assert/strict";
import { test } from "node:test";
import { products, sampleBill, splitBill } from "./inventory-example";

test("a bill uses the inventory calculation for bags, half metres and lots", () => {
  assert.deepEqual(sampleBill("rice", 2), { total: 330000, remaining: 16 });
  assert.deepEqual(sampleBill("cloth", 3.5), { total: 84000, remaining: 36.5 });
  assert.deepEqual(sampleBill("bricks", 1000), { total: 600000, remaining: 11000 });
});

test("each example can sell its last unit and cannot sell past its shelf", () => {
  for (const item of ["rice", "cloth", "bricks"] as const) {
    const { opening, step } = products[item];
    assert.equal(sampleBill(item, opening).remaining, 0);
    for (const qty of [0, -step, step / 2, NaN, opening + step]) {
      assert.throws(() => sampleBill(item, qty), RangeError);
    }
  }
});

test("cash and what is left always make up the total", () => {
  assert.deepEqual(splitBill(330000, "cash", "2,000"), { cash: 200000, left: 130000 });
  assert.deepEqual(splitBill(330000, "left", "1300"), { cash: 200000, left: 130000 });
  assert.deepEqual(splitBill(330000, "cash", "۲٬۰۰۰٫۵۰"), { cash: 200050, left: 129950 });
  // Nobody pays more than the bill, and an unfinished amount counts as nothing.
  assert.deepEqual(splitBill(330000, "cash", "5000"), { cash: 330000, left: 0 });
  assert.deepEqual(splitBill(330000, "left", "99,999"), { cash: 0, left: 330000 });
  for (const text of ["", "0", ",", "12,34,5", "-20", "abc"]) {
    assert.deepEqual(splitBill(330000, "cash", text), { cash: 0, left: 330000 }, text);
  }
});
