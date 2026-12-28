import assert from "node:assert/strict";
import { test } from "node:test";
import { revenueModel } from "./revenue-model.ts";

const week = {
  generated_at: "2026-12-20T19:30:00.000001Z", // Midnight on December 21 in Kabul.
  days: 7,
  from: "2026-12-15",
  through: "2026-12-21",
  currency: "AFN",
  previous_minor: 20_000,
  records: [],
};

const monthly = {
  day: week.from,
  method: "cash",
  plan_id: "web_pro_monthly",
  amount_minor: 40_001,
  payments: 2,
};

test("daily Gold revenue reconciles sparse, unordered rows, both plans and all payment methods", () => {
  const result = revenueModel(
    {
      ...week,
      records: [
        { ...monthly, day: week.through, method: "bank_transfer" },
        { ...monthly, method: "hesabpay", amount_minor: 60_000, payments: 3 },
        { ...monthly, plan_id: "web_pro_yearly", amount_minor: 200_000, payments: 1 },
        monthly,
      ],
    },
    7,
  );
  assert.equal(result.amount_minor, 340_002);
  assert.equal(result.payments, 8);
  assert.equal(result.previous_minor, 20_000);
  assert.deepEqual(
    result.points.map((p) => p.amount_minor),
    [300_001, 0, 0, 0, 0, 0, 40_001],
  );
  assert.deepEqual(
    result.points.map((p) => p.payments),
    [6, 0, 0, 0, 0, 0, 2],
  );
  assert.ok(result.points.every((p) => p.from === p.through));
  assert.deepEqual(result.methods, [
    { label: "Cash", amount_minor: 240_001, payments: 3 },
    { label: "HesabPay checkout", amount_minor: 60_000, payments: 3 },
    { label: "Bank transfer", amount_minor: 40_001, payments: 2 },
    { label: "HesabPay transfer", amount_minor: 0, payments: 0 },
    { label: "Atoma Pay", amount_minor: 0, payments: 0 },
    { label: "Me2U", amount_minor: 0, payments: 0 },
    { label: "Other", amount_minor: 0, payments: 0 },
  ]);
  assert.deepEqual(result.plans, [
    { label: "Yearly", amount_minor: 200_000, payments: 1 },
    { label: "Monthly", amount_minor: 140_002, payments: 7 },
  ]);
});

test("revenue distinguishes direct transfers from automated checkout", () => {
  const records = ["hesabpay", "hesabpay_transfer", "atoma_pay", "me2u"].map((method) => ({
    ...monthly,
    method,
  }));
  const result = revenueModel({ ...week, records }, 7);
  assert.deepEqual(
    result.methods.filter((item) => item.payments > 0).map((item) => item.label),
    ["HesabPay checkout", "HesabPay transfer", "Atoma Pay", "Me2U"],
  );
  assert.equal(result.payments, 8);
  assert.equal(result.amount_minor, monthly.amount_minor * 4);
});

test("a completed empty response has 30 zero-value days even across New Year", () => {
  const result = revenueModel(
    {
      ...week,
      generated_at: "2027-01-01T06:00:00+04:30",
      days: 30,
      from: "2026-12-03",
      through: "2027-01-01",
    },
    30,
  );
  assert.equal(result.points.length, 30);
  assert.equal(result.points[29].from, "2027-01-01");
  assert.equal(result.amount_minor, 0);
  assert.equal(result.payments, 0);
  assert.ok(result.points.every((p) => !p.amount_minor && !p.payments));
});

test("90 days ends with a full rolling week, keeping the shorter first week", () => {
  const result = revenueModel(
    {
      ...week,
      generated_at: "2026-12-31T12:00:00Z",
      days: 90,
      from: "2026-10-03",
      through: "2026-12-31",
      records: ["2026-10-08", "2026-10-09", "2026-12-25", "2026-12-31"].map((day) => ({
        ...monthly,
        day,
      })),
    },
    90,
  );
  assert.equal(result.points.length, 13);
  assert.deepEqual(result.points[0], {
    from: "2026-10-03",
    through: "2026-10-08",
    amount_minor: 40_001,
    payments: 2,
  });
  assert.equal(result.points[1].payments, 2);
  assert.deepEqual(result.points[12], {
    from: "2026-12-25",
    through: "2026-12-31",
    amount_minor: 80_002,
    payments: 4,
  });
});

test("365 days uses calendar months with two distinct March fragments and a leap day", () => {
  const result = revenueModel(
    {
      ...week,
      generated_at: "2024-03-15T02:10:00Z",
      days: 365,
      from: "2023-03-17",
      through: "2024-03-15",
      records: [{ ...monthly, day: "2024-02-29", method: "other" }],
    },
    365,
  );
  assert.equal(result.points.length, 13);
  assert.equal(result.points[0].through, "2023-03-31");
  assert.deepEqual(result.points[11], {
    from: "2024-02-01",
    through: "2024-02-29",
    amount_minor: 40_001,
    payments: 2,
  });
  assert.equal(result.points[12].from, "2024-03-01");
  assert.equal(result.points[12].through, "2024-03-15");
});

test("malformed snapshots and mismatched Kabul windows cannot masquerade as zero sales", () => {
  assert.throws(() => revenueModel(week, 30), /incomplete/);
  for (const data of [
    null,
    { ...week, currency: "USD" },
    { ...week, generated_at: "2026-12-20T19:29:59Z" },
    { ...week, generated_at: "2026-12-21T00:00:00" },
    { ...week, from: "2026-12-14" },
    { ...week, through: "2026-12-20" },
    { ...week, previous_minor: -1 },
    { ...week, previous_minor: 1.2 },
    { ...week, records: null },
    { ...week, records: [monthly, monthly] },
    {
      ...week,
      records: [monthly, { ...monthly, day: week.through, amount_minor: Number.MAX_SAFE_INTEGER }],
    },
  ])
    assert.throws(() => revenueModel(data, 7), /incomplete/);
});

test("reject invalid transaction groups without dropping them from the total", () => {
  for (const changes of [
    { day: "2026-12-14" },
    { day: "2026-12-22" },
    { day: "2026-12-15T10:42:00Z" },
    { method: "manual" },
    { method: "toString" },
    { plan_id: "web_pro_trial" },
    { payments: 0 },
    { payments: 1.5 },
    { payments: "2" },
    { amount_minor: 1 },
    { amount_minor: -5 },
    { amount_minor: 40.05 },
    { amount_minor: Number.MAX_SAFE_INTEGER + 1 },
  ])
    assert.throws(
      () => revenueModel({ ...week, records: [{ ...monthly, ...changes }] }, 7),
      /incomplete/,
    );
});
