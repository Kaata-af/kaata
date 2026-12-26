import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarBlocks, parseProfileActivityCalendar } from "./web-profile-activity";

test("the activity graph has 365 calendar days, including across a leap day", () => {
  const calendar = parseProfileActivityCalendar({
    end_date: "2024-03-01",
    days: [{ date: "2024-02-29", level: 4, count: 95, private_note: "hidden" }],
  });
  assert.deepEqual(calendar?.days, [{ date: "2024-02-29", level: 4 }]);
  assert.ok(calendar);
  const days = calendarBlocks(calendar);
  assert.equal(days.length, 365);
  assert.deepEqual(days[0], { date: "2023-03-03", count: 0, level: 0 });
  assert.deepEqual(days.at(-2), { date: "2024-02-29", count: 1, level: 4 });
  assert.deepEqual(days.at(-1), { date: "2024-03-01", count: 0, level: 0 });
});

test("an invalid graph cannot publish fictitious days or activity levels", () => {
  const valid = { date: "2026-12-26", level: 1 };
  for (const days of [
    null,
    [valid, valid],
    [{ ...valid, level: 8 }],
    [{ ...valid, date: "2026-02-31" }],
    [{ ...valid, date: "2025-12-26" }],
    [{ ...valid, date: "2026-12-27" }],
  ]) {
    assert.equal(parseProfileActivityCalendar({ end_date: "2026-12-26", days }), null);
  }
  assert.deepEqual(parseProfileActivityCalendar({ end_date: "2026-12-26", days: [] }), {
    end_date: "2026-12-26",
    days: [],
  });
});
