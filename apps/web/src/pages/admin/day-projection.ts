import type { DayComparisonResult } from "./api";
import { msUntilReportingMidnight, reportingDay } from "./dates";

const DAY = 24 * 60 * 60_000;
// Below these the estimate would jump with every single app that opens.
const MIN_DAYS = 3;
const MIN_COUNT = 10;
const MIN_SHARE = 0.25;

export type DayProjection = {
  /** Active app installs expected by Kabul midnight. */
  value: number;
  /** The finished days it is based on, newest first. */
  days: string[];
  /** Those days are all the same weekday as today. */
  sameWeekday: boolean;
};

type Day = NonNullable<DayComparisonResult["days"]>[number];

/** The days a report followed from midnight to midnight, today left out. */
function finishedDays(report: DayComparisonResult | null | undefined, today: string) {
  return (report?.days ?? []).filter(
    (day) => day.date < today && day.completed_hours === 24 && day.activity_available,
  );
}

/** Whether a report can carry an estimate on its own. */
export function enoughDays(report: DayComparisonResult | null | undefined, today: string) {
  const known = finishedDays(report, today).filter((day) => shareBy(day, 24) !== null);
  return known.length >= MIN_DAYS;
}

/** How much of one finished day's activity had already happened at this time. */
function shareBy(day: Day, passed: number): number | null {
  const at = (hour: number) => day.points.find((point) => point.hour === hour)?.active;
  const hour = Math.floor(passed);
  const [before, after, whole] = [at(hour), at(Math.min(24, hour + 1)), at(24)];
  if (before == null || after == null || whole == null || whole < MIN_COUNT) return null;
  return (before + (after - before) * (passed - hour)) / whole;
}

function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** Where today will end, from how far finished days were at the same Kabul time.
 * The first report with enough finished days wins, so give the one with the same
 * weekday first. Null when there is too little to go on. */
export function projectDay(
  soFar: number,
  at: string,
  reports: readonly (DayComparisonResult | null | undefined)[],
): DayProjection | null {
  const now = Date.parse(at);
  if (!Number.isFinite(now) || soFar < MIN_COUNT) return null;
  const today = reportingDay(now);
  const passed = 24 * (1 - msUntilReportingMidnight(now) / DAY);
  for (const report of reports) {
    const known = finishedDays(report, today).flatMap((day) => {
      const share = shareBy(day, passed);
      return share === null ? [] : [{ date: day.date, share }];
    });
    if (known.length < MIN_DAYS) continue;
    // The middle one, so that a holiday or an outage cannot pull the estimate along.
    const share = middle(known.map((day) => day.share));
    if (share < MIN_SHARE) return null;
    const exact = soFar / share;
    // Nobody can know the last digit of a large number in advance.
    const value = exact >= 200 ? Math.round(exact / 10) * 10 : Math.round(exact);
    if (value <= soFar) return null;
    const weekday = (date: string) => new Date(date).getUTCDay();
    return {
      value,
      days: known.map((day) => day.date),
      sameWeekday: known.every((day) => weekday(day.date) === weekday(today)),
    };
  }
  return null;
}
