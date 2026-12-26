import { WebApiError, webSessionRequest, type WebSession } from "./web-auth";

type ActivityLevel = 1 | 2 | 3 | 4;
export type ProfileActivityCalendarData = {
  end_date: string;
  days: { date: string; level: ActivityLevel }[];
};

const DAY = 86_400_000;
const DAYS = 365;
const PATH = "/v1/account/activity-calendar";

function calendarDay(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date.getTime();
}

function activityLevel(value: unknown): value is ActivityLevel {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

export function parseProfileActivityCalendar(value: unknown): ProfileActivityCalendarData | null {
  if (!value || typeof value !== "object") return null;
  const { end_date: endDate, days } = value as Record<string, unknown>;
  const end = calendarDay(endDate);
  if (typeof endDate !== "string" || end === null || !Array.isArray(days) || days.length > DAYS)
    return null;
  const start = end - (DAYS - 1) * DAY;
  const seen = new Set<string>();
  const activity: ProfileActivityCalendarData["days"] = [];
  for (const entry of days) {
    if (!entry || typeof entry !== "object") return null;
    const { date, level } = entry as Record<string, unknown>;
    const timestamp = calendarDay(date);
    if (
      typeof date !== "string" ||
      timestamp === null ||
      timestamp < start ||
      timestamp > end ||
      !activityLevel(level) ||
      seen.has(date)
    )
      return null;
    seen.add(date);
    activity.push({ date, level });
  }
  return { end_date: endDate, days: activity };
}

export type ActivityDay = { index: number; time: number; level: ActivityLevel | 0 };
type ActivitySquare = ActivityDay & { week: number; weekday: number };
type MonthName = { week: number; month: number };
export type ActivityWeeks = {
  days: ActivityDay[];
  /** Weeks and month names count from the start of their own half. */
  halves: { from: number; weeks: number; days: ActivitySquare[]; months: MonthName[] }[];
  months: { key: string; month: number; active: number }[];
};

// A month needs this many weeks for its short name in any language.
const NAME_WEEKS = 3;

/** The year in columns of weeks, in two halves that a phone puts under each
 * other. The second half starts with a new month, so no name is cut in two. */
export function activityWeeks(calendar: ProfileActivityCalendarData): ActivityWeeks | null {
  const end = calendarDay(calendar.end_date);
  if (end === null) return null;
  const levels = new Map(calendar.days.map(({ date, level }) => [date, level]));
  const start = end - (DAYS - 1) * DAY;
  const offset = new Date(start).getUTCDay();
  const weeks = Math.ceil((offset + DAYS) / 7);
  const days: ActivitySquare[] = [];
  const months: ActivityWeeks["months"] = [];
  const starts: MonthName[] = [];
  for (let index = 0; index < DAYS; index++) {
    const time = start + index * DAY;
    const date = new Date(time);
    const day = date.toISOString().slice(0, 10);
    const week = Math.floor((offset + index) / 7);
    const month = date.getUTCMonth();
    const level = levels.get(day) ?? 0;
    days.push({ index, time, level, week, weekday: (offset + index) % 7 });
    if (!index || date.getUTCDate() === 1) {
      starts.push({ week, month });
      months.push({ key: day.slice(0, 7), month, active: 0 });
    }
    if (level) months[months.length - 1].active++;
  }
  const fromMiddle = (week: number) => Math.abs(week - weeks / 2);
  const split = starts
    .map(({ week }) => week)
    .reduce((best, week) => (fromMiddle(week) < fromMiddle(best) ? week : best));
  return {
    days,
    months,
    halves: [
      [0, split],
      [split, weeks],
    ].map(([from, to]) => ({
      from,
      weeks: to - from,
      days: days
        .filter(({ week }) => week >= from && week < to)
        .map((day) => ({ ...day, week: day.week - from })),
      months: starts
        .filter(
          ({ week }, index) =>
            week >= from &&
            week < to &&
            Math.min(starts[index + 1]?.week ?? weeks, to) - week >= NAME_WEEKS,
        )
        .map(({ week, month }) => ({ week: week - from, month })),
    })),
  };
}

export async function getOwnProfileActivity(
  session: WebSession,
  signal?: AbortSignal,
): Promise<ProfileActivityCalendarData> {
  const reply = await webSessionRequest<Record<string, unknown> | null>(session, PATH, { signal });
  const calendar = parseProfileActivityCalendar(reply?.activity_calendar);
  if (!calendar) throw new WebApiError("Activity could not be loaded.", 502, "invalid_response");
  return calendar;
}
