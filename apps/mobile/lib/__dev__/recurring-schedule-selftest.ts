import assert from "node:assert/strict";
import {
  isRecurringDate,
  isRecurringMonthEnd,
  nextRecurringDate,
  parseRecurringSchedule,
  recurringAccrual,
  recurringOccurrences,
  type RecurringPattern,
  type RecurringSchedule,
} from "../recurring-schedule";

function repeat(startDate: string, pattern: RecurringPattern): RecurringSchedule {
  return { mode: "repeat", amountMinor: 300_000, startDate, pattern };
}

function occurrences(startDate: string, pattern: RecurringPattern, through: string) {
  return recurringOccurrences(repeat(startDate, pattern), { through });
}

assert.equal(isRecurringDate("0001-01-01"), true);
assert.equal(isRecurringDate("0000-01-01"), false);
assert.equal(isRecurringDate("2000-02-29"), true);
assert.equal(isRecurringDate("1900-02-29"), false);
assert.equal(isRecurringDate("2026-02-30"), false);
assert.equal(isRecurringDate("2026-1-01"), false);
assert.equal(isRecurringDate("2026-12-31T00:00:00.000Z"), false);
assert.equal(isRecurringMonthEnd("2024-02-29"), true);
assert.equal(isRecurringMonthEnd("2024-02-28"), false);

assert.deepEqual(occurrences("2026-03-07", { frequency: "daily", interval: 2 }, "2026-03-12"), {
  dates: ["2026-03-07", "2026-03-09", "2026-03-11"],
  hasMore: false,
});
assert.deepEqual(occurrences("2026-12-21", { frequency: "weekly", interval: 2 }, "2027-01-06"), {
  dates: ["2026-12-21", "2027-01-04"],
  hasMore: false,
});
assert.deepEqual(occurrences("2024-01-31", { frequency: "monthly" }, "2024-04-30"), {
  dates: ["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30"],
  hasMore: false,
});
assert.deepEqual(
  occurrences("2026-02-28", { frequency: "monthly", interval: 2, monthEnd: true }, "2026-06-30"),
  { dates: ["2026-02-28", "2026-04-30", "2026-06-30"], hasMore: false },
);
assert.deepEqual(occurrences("2026-02-28", { frequency: "monthly" }, "2026-03-31"), {
  dates: ["2026-02-28", "2026-03-28"],
  hasMore: false,
});
assert.deepEqual(occurrences("2024-02-29", { frequency: "yearly" }, "2028-02-29"), {
  dates: ["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"],
  hasMore: false,
});

const custom = repeat("2026-12-20", {
  frequency: "custom",
  dates: ["2027-01-14", "2026-12-20", "2027-01-14", "2026-12-22"],
});
assert.deepEqual(parseRecurringSchedule(custom), {
  ...custom,
  pattern: { frequency: "custom", dates: ["2026-12-20", "2026-12-22", "2027-01-14"] },
});
assert.equal(nextRecurringDate(custom, "2026-12-21"), "2026-12-22");
assert.equal(nextRecurringDate(custom, "2027-01-15"), null);
assert.deepEqual(
  recurringOccurrences(custom, { from: "2026-12-22", through: "2027-01-20", limit: 1 }),
  {
    dates: ["2026-12-22"],
    hasMore: true,
  },
);

assert.equal(
  parseRecurringSchedule(repeat("2026-12-20", { frequency: "daily", interval: 0 })),
  null,
);
assert.equal(
  parseRecurringSchedule(repeat("2026-12-20", { frequency: "monthly", monthEnd: true })),
  null,
);
assert.equal(
  parseRecurringSchedule(repeat("2026-12-20", { frequency: "custom", dates: ["2026-12-21"] })),
  null,
);
assert.equal(parseRecurringSchedule({ ...custom, amountMinor: 1.5 }), null);
assert.equal(parseRecurringSchedule({ ...custom, amountMinor: 1_000_000_000_000 }), null);
assert.equal(nextRecurringDate(repeat("9999-12-30", { frequency: "weekly" }), "9999-12-31"), null);
assert.deepEqual(
  recurringOccurrences(repeat("0001-01-01", { frequency: "daily" }), {
    from: "9999-12-30",
    through: "9999-12-31",
  }),
  { dates: ["9999-12-30", "9999-12-31"], hasMore: false },
);
assert.deepEqual(
  recurringOccurrences(repeat("1900-01-01", { frequency: "daily" }), {
    through: "9999-12-31",
    limit: 2,
  }),
  { dates: ["1900-01-01", "1900-01-02"], hasMore: true },
);

const rent = { mode: "daily-accrual", amountMinor: 300_000, startDate: "2026-02-01" } as const;
assert.equal(recurringAccrual(rent, "2026-02-01", "2025-12-31"), null);
assert.equal(recurringAccrual(rent, "2026-02-01", "2026-01-01")?.accruedMinor, 0);
assert.deepEqual(recurringAccrual(rent, "2026-02-01", "2026-01-11"), {
  from: "2026-01-01",
  dueDate: "2026-02-01",
  elapsedDays: 10,
  totalDays: 31,
  accruedMinor: 96_774,
});
assert.equal(recurringAccrual(rent, "2026-02-01", "2026-02-01")?.accruedMinor, 300_000);
assert.equal(recurringAccrual(rent, "2026-03-01", "2026-02-02")?.accruedMinor, 10_714);
assert.equal(recurringAccrual(rent, "2026-05-01", "2026-04-08")?.accruedMinor, 70_000);
assert.equal(recurringAccrual(rent, "2026-05-02", "2026-04-08"), null);

const decemberRent = { ...rent, startDate: "2026-12-21" };
assert.deepEqual(
  ["2026-11-22", "2026-11-23", "2026-11-24"].map(
    (date) => recurringAccrual(decemberRent, decemberRent.startDate, date)?.accruedMinor,
  ),
  [10_000, 20_000, 30_000],
);
assert.equal(recurringAccrual(decemberRent, "2026-12-21", "2027-01-23")?.accruedMinor, 300_000);
assert.equal(recurringAccrual(decemberRent, "2027-01-21", "2026-12-21")?.accruedMinor, 0);
assert.equal(recurringAccrual(decemberRent, "2027-01-21", "2026-12-22")?.accruedMinor, 9_677);

const monthEndRent = { ...rent, startDate: "2024-01-31", monthEnd: true };
assert.equal(recurringAccrual(monthEndRent, "2024-02-29", "2024-02-29")?.from, "2024-01-31");
assert.equal(recurringAccrual(monthEndRent, "2024-02-29", "2024-02-29")?.accruedMinor, 300_000);
assert.equal(recurringAccrual(monthEndRent, "2024-03-31", "2024-02-29")?.accruedMinor, 0);
assert.deepEqual(recurringOccurrences(monthEndRent, { through: "2024-03-31" }), {
  dates: ["2024-01-31", "2024-02-29", "2024-03-31"],
  hasMore: false,
});

console.log("PASS recurring dates, bounded schedules, and exact daily accrual");
