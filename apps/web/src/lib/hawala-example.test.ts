import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleHawala, sampleHawalas, sampleSlip } from "./hawala-example";

test("the day at the counter closes: the till holds the debt and the commission", () => {
  const sent = sampleHawala("sent", sampleHawalas.sent);
  const received = sampleHawala("received", sampleHawalas.received);
  assert.deepEqual(sent, { commission: 10000, cash: 2500000, account: -2490000 });
  assert.deepEqual(received, { commission: 5000, cash: -1000000, account: 1005000 });
  const cash = sent.cash! + received.cash!;
  const owed = -(sent.account! + received.account!);
  assert.equal(cash, 1500000);
  assert.equal(owed, 1485000);
  assert.equal(cash - owed, sent.commission! + received.commission!);
});

test("other amounts, also in local digits, close the same way", () => {
  assert.deepEqual(sampleHawala("sent", { pays: "۲۵۰۰۰", gets: "٢٤٬٩٥٠٫٥٠" }), {
    commission: 4950,
    cash: 2500000,
    account: -2495050,
  });
  assert.equal(sampleHawala("sent", { pays: "15,000", gets: "15000" }).commission, 0);
});

test("incomplete or impossible amounts say which one to correct", () => {
  const { sent } = sampleHawalas;
  for (const [change, error] of [
    [{ pays: "" }, "pays"],
    [{ pays: "10,00,00" }, "pays"],
    [{ gets: "-10" }, "gets"],
    [{ gets: "۲٫۹۹۹" }, "gets"],
    [{ gets: "25000.01" }, "excess"],
  ] as const) {
    assert.deepEqual(sampleHawala("sent", { ...sent, ...change }), { error });
  }
});

test("the customer slip leaves the commission out", () => {
  const slip = sampleSlip();
  assert.equal(slip.displayAmount, "24,900");
  assert.equal(slip.currency, "AFN");
  assert.equal(slip.number, "1042");
  assert.equal(slip.origin, "کابل");
  assert.equal(slip.destination, "هرات");
  assert.doesNotMatch(JSON.stringify(slip), /25,?000|\b100\b/);
});
