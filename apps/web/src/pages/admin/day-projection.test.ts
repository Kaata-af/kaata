import assert from "node:assert/strict";
import { test } from "node:test";
import type { DayComparisonResult } from "./api.ts";
import { enoughDays, projectDay } from "./day-projection.ts";

// Monday 28 December 2026. 15:00 in Kabul is 10:30 UTC.
const AT = "2026-12-28T10:30:00Z";
const MONDAYS = ["2026-12-21", "2026-12-14", "2026-12-07", "2026-11-30"];
const WEEK = [27, 26, 25, 24, 23, 22, 21].map((day) => `2026-12-${day}`);

type Day = NonNullable<DayComparisonResult["days"]>[number];
// Activity grows evenly from 08:00 until midnight, so 15:00 is 7/16 of the day.
function finished(date: string, whole: number, change: Partial<Day> = {}): Day {
  return {
    date,
    completed_hours: 24,
    activity_available: true,
    points: Array.from({ length: 25 }, (_, hour) => ({
      hour,
      active: Math.max(0, Math.round((whole * (hour - 8)) / 16)),
    })),
    ...change,
  };
}
const today: Day = {
  ...finished("2026-12-28", 0),
  completed_hours: 15,
  points: Array.from({ length: 25 }, (_, hour) => ({ hour, active: hour <= 15 ? 999 : null })),
};
function report(...days: Day[]): DayComparisonResult {
  return {
    days: [today, ...days],
    day: today,
    compare_day: days[0] ?? today,
    generated_at: AT,
    tracking_since: "2026-10-01T00:00:00Z",
    min_date: "2026-10-01",
    max_date: "2026-12-28",
  };
}

test("today is measured against the same Kabul time on the last same weekdays", () => {
  const mondays = report(...MONDAYS.map((date, i) => finished(date, 1600 + i * 160)));
  assert.deepEqual(projectDay(700, AT, [mondays, report()]), {
    value: 1600,
    days: MONDAYS,
    sameWeekday: true,
  });
  // Half an hour later more of the day has passed, so the same number means less.
  const later = projectDay(700, "2026-12-28T11:00:00Z", [mondays]);
  assert.equal(later?.value, 1490);
  // Late in the evening the estimate meets the count and there is nothing to add.
  assert.equal(projectDay(700, "2026-12-28T19:29:59Z", [mondays]), null);
});

test("one strange day does not move the estimate", () => {
  const holiday = finished("2026-12-14", 1600, {
    points: Array.from({ length: 25 }, (_, hour) => ({ hour, active: hour < 23 ? 0 : 1600 })),
  });
  const days = [finished(MONDAYS[0], 1600), holiday, finished(MONDAYS[2], 1600)];
  assert.equal(projectDay(700, AT, [report(...days)])?.value, 1600);
});

test("the last seven days stand in when there are fewer than three usable weekdays", () => {
  const few = report(
    finished(MONDAYS[0], 1600),
    finished(MONDAYS[1], 1600),
    finished(MONDAYS[2], 1600, { activity_available: false }),
    finished(MONDAYS[3], 4),
  );
  assert.equal(projectDay(700, AT, [few]), null);
  const week = report(...WEEK.map((date) => finished(date, 3200)));
  assert.deepEqual(projectDay(700, AT, [few, week]), {
    value: 1600,
    days: WEEK,
    sameWeekday: false,
  });
});

test("new devices are measured against their own days and hours", () => {
  // They come earlier in the day than activity: half of them by 15:00.
  const withNew = (date: string, whole: number, change: Partial<Day> = {}) => {
    const day = finished(date, 1600, change);
    return {
      ...day,
      points: day.points.map((point) => ({
        ...point,
        first_recognized_devices: point.hour < 15 ? 0 : point.hour < 24 ? whole / 2 : whole,
      })),
    };
  };
  const days = report(...MONDAYS.map((date) => withNew(date, 80)));
  assert.equal(projectDay(36, AT, [days], "first_recognized_devices")?.value, 72);
  assert.equal(projectDay(700, AT, [days])?.value, 1600);
  // Too few today, and days that never had ten of them.
  assert.equal(projectDay(9, AT, [days], "first_recognized_devices"), null);
  const quiet = report(...MONDAYS.map((date) => withNew(date, 8)));
  assert.equal(projectDay(36, AT, [quiet], "first_recognized_devices"), null);
  // Their count is known for days on which activity was not followed yet.
  const early = report(...MONDAYS.map((date) => withNew(date, 80, { activity_available: false })));
  assert.equal(projectDay(700, AT, [early]), null);
  assert.equal(projectDay(36, AT, [early], "first_recognized_devices")?.value, 72);

  // The second report is only read when one of the two estimates needs it.
  assert.equal(enoughDays(days, "2026-12-28"), true);
  assert.equal(enoughDays(quiet, "2026-12-28"), false);
  assert.equal(enoughDays(early, "2026-12-28"), false);
  const older = report(...MONDAYS.map((date) => finished(date, 1600)));
  assert.equal(enoughDays(older, "2026-12-28"), true);
  assert.equal(projectDay(36, AT, [older], "first_recognized_devices"), null);
});

test("no estimate when there is too little to go on", () => {
  const days = report(...MONDAYS.map((date) => finished(date, 1600)));
  // 08:30 and 11:00 in Kabul: only a small part of the day has passed.
  assert.equal(projectDay(50, "2026-12-28T04:00:00Z", [days]), null);
  assert.equal(projectDay(300, "2026-12-28T06:30:00Z", [days]), null);
  assert.equal(projectDay(9, AT, [days]), null);
  // An old server, a failed report and a broken time.
  assert.equal(projectDay(700, AT, [null, undefined]), null);
  assert.equal(projectDay(700, AT, [{ ...days, days: undefined }]), null);
  assert.equal(projectDay(700, "", [days]), null);
  // Only days before today count, whatever the report calls today.
  assert.equal(projectDay(700, "2026-12-14T10:30:00Z", [days]), null);
});
