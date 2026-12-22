import assert from "node:assert/strict";
import { test } from "node:test";
import { products, sampleSale } from "./inventory-example";

test("a credit sale moves goods once and the later cash payment only clears the debt", () => {
  assert.deepEqual(sampleSale("rice", 2, "ready"), {
    total: 330000,
    remaining: 18,
    due: 0,
    cash: 0,
  });
  assert.deepEqual(sampleSale("rice", 2, "sold"), {
    total: 330000,
    remaining: 16,
    due: 330000,
    cash: 0,
  });
  assert.deepEqual(sampleSale("rice", 2, "paid"), {
    total: 330000,
    remaining: 16,
    due: 0,
    cash: 330000,
  });
});

test("fabric by the half-metre and bricks by the lot use the same inventory calculation", () => {
  assert.deepEqual(sampleSale("cloth", 3.5, "sold"), {
    total: 84000,
    remaining: 36.5,
    due: 84000,
    cash: 0,
  });
  assert.deepEqual(sampleSale("bricks", 1000, "paid"), {
    total: 600000,
    remaining: 11000,
    due: 0,
    cash: 600000,
  });
});

test("each example can sell its last unit and cannot sell past its shelf", () => {
  for (const item of ["rice", "cloth", "bricks"] as const) {
    const { opening, step } = products[item];
    assert.equal(sampleSale(item, opening, "sold").remaining, 0);
    for (const qty of [0, -step, step / 2, NaN, opening + step]) {
      assert.throws(() => sampleSale(item, qty, "sold"), RangeError);
    }
  }
});
