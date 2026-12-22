import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateExample, exampleSlip, initialHawala, sampleNotice } from "./hawala-example";

test("the public example keeps the journal's fee out of the customer slip and copy", () => {
  const { amounts, row } = calculateExample(initialHawala);
  assert.ok(row);
  assert.deepEqual(amounts, { sender: 1500000, recipient: 1490000, commission: 10000 });
  const { slip, message } = exampleSlip(row);
  assert.equal(slip.displayAmount, "14,900");
  assert.equal(slip.currency, "AFN");
  assert.ok(message.startsWith(sampleNotice));
  assert.match(message, /DEMO-1042/);
  assert.match(message, /14900/);
  assert.doesNotMatch(message, /15000|\b100\b/);
});

test("the customer slip follows a reversed route, currency, names and localized decimals", () => {
  const { amounts, row } = calculateExample({
    ...initialHawala,
    reversed: true,
    currency: "USD",
    senderAmount: "۲۵۰۰۰",
    recipientAmount: "٢٤٬٩٥٠٫٥٠",
    sender: "احمد",
    recipient: "فرید",
  });
  assert.ok(row);
  assert.equal(amounts.commission, 4950);
  const { slip } = exampleSlip(row);
  assert.equal(slip.origin, "هرات");
  assert.equal(slip.destination, "کابل");
  assert.equal(slip.sender.name, "احمد");
  assert.equal(slip.recipient.name, "فرید");
  assert.equal(slip.displayAmount, "24,950.50");
  assert.equal(slip.currency, "USD");
});

test("zero commission is valid, incomplete or impossible examples cannot produce slips", () => {
  assert.equal(
    calculateExample({ ...initialHawala, recipientAmount: "15000" }).amounts?.commission,
    0,
  );
  for (const [key, text, error] of [
    ["senderAmount", "", "senderAmount"],
    ["senderAmount", "10,00,00", "senderAmount"],
    ["recipientAmount", "-10", "recipientAmount"],
    ["recipientAmount", "۲٫۹۹۹", "recipientAmount"],
    ["recipientAmount", "15000.01", "excess"],
    ["sender", "  ", "sender"],
    ["recipient", "a\u202eb", "recipient"],
  ]) {
    assert.deepEqual(calculateExample({ ...initialHawala, [key]: text }), { error });
  }
});
