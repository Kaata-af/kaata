import assert from "node:assert/strict";
import { test } from "node:test";
import { activityWeeks, parseProfileActivityCalendar } from "./web-profile-activity";

test("the activity graph has 365 calendar days, including across a leap day", () => {
  const calendar = parseProfileActivityCalendar({
    end_date: "2024-03-01",
    days: [{ date: "2024-02-29", level: 4, count: 95, private_note: "hidden" }],
  });
  assert.deepEqual(calendar?.days, [{ date: "2024-02-29", level: 4 }]);
  assert.ok(calendar);
  const weeks = activityWeeks(calendar);
  assert.ok(weeks);
  assert.equal(weeks.days.length, 365);
  const day = (at: number) => {
    const { time, level } = weeks.days.at(at)!;
    return [new Date(time).toISOString().slice(0, 10), level];
  };
  assert.deepEqual(day(0), ["2023-03-03", 0]);
  assert.deepEqual(day(-2), ["2024-02-29", 4]);
  assert.deepEqual(day(-1), ["2024-03-01", 0]);
});

test("the year stays whole in two halves, with a name for every full month", () => {
  // Any day can be the last one: the shape of the year changes with it.
  for (let ago = 0; ago < 366; ago++) {
    const end = new Date(Date.UTC(2026, 11, 26 - ago)).toISOString().slice(0, 10);
    const weeks = activityWeeks({ end_date: end, days: [{ date: end, level: 2 }] });
    assert.ok(weeks);
    assert.equal(weeks.halves.length, 2);
    const shown = weeks.halves.flatMap((half) => half.days);
    assert.deepEqual(
      shown.map(({ index }) => index),
      weeks.days.map(({ index }) => index),
    );
    for (const { weeks: wide, days, months } of weeks.halves) {
      assert.ok(wide >= 22 && wide <= 31, `${end}: ${wide}`);
      const places = new Set(days.map(({ week, weekday }) => week * 7 + weekday));
      assert.equal(places.size, days.length, "No two days share a square");
      assert.ok(days.every(({ week, weekday }) => week >= 0 && week < wide && weekday < 7));
      assert.equal(days[0].week, 0);
      assert.equal(days.at(-1)!.week, wide - 1);
      // Each name has room before the next one, or before the end of its half.
      const at = [...months.map(({ week }) => week), wide];
      assert.ok(months.every((_, index) => at[index + 1] - at[index] >= 3));
    }
    const names = weeks.halves.flatMap(({ months }) => months);
    assert.ok(names.length >= 11 && names.length <= 13, `${end}: ${names.length}`);
    assert.equal(
      weeks.months.reduce((sum, { active }) => sum + active, 0),
      1,
    );
  }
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
