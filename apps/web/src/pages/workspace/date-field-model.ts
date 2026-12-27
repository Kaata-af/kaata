import type { Lang } from "../../lib/language";
import type { WebCalendar } from "../../lib/web-calendar";
import {
  adjacentCalendarMonth,
  calendarDay,
  calendarMonthDays,
  formatCalendarDate,
  parseTypedDate,
  shiftLocalDay,
} from "../../lib/mobile-domain";
import { localDateValue } from "./model";

// Dates are written as "2026-12-27" everywhere in the web app. Only the field
// itself knows about calendars.
export type DateLimits = { min: string; max: string };
export type DateProblem = "invalid" | "early" | "late";

const noon = (value: string) => new Date(value + "T12:00:00").getTime();
export const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && localDateValue(noon(value)) === value;

export const dateText = (value: string, lang: Lang, calendar: WebCalendar) =>
  isDate(value) ? formatCalendarDate(noon(value), lang, calendar) : "";

/** The year tells the calendar: 1405 is Shamsi and 2026 is not, whichever of
 *  the two the field shows. */
export function readTypedDate(
  text: string,
  { min, max }: DateLimits,
): { value: string } | { problem: DateProblem } {
  const day = parseTypedDate(text, "jalali");
  if (day === null) return { problem: "invalid" };
  const value = localDateValue(day);
  if (value < min) return { problem: "early" };
  if (value > max) return { problem: "late" };
  return { value };
}

export const clampDate = (value: string, { min, max }: DateLimits) =>
  value < min ? min : value > max ? max : value;

/** The month around a day, in weeks that start on Saturday, or on Monday for
 *  the Gregorian months in English. */
export function dateMonth(value: string, lang: Lang, calendar: WebCalendar) {
  const days = calendarMonthDays(noon(value), calendar);
  const weekStart = lang !== "en" || calendar !== "gregorian" ? 6 : 1;
  const before = (new Date(days[0]).getDay() - weekStart + 7) % 7;
  const cells: ({ value: string; day: number } | null)[] = [
    ...Array.from({ length: before }, () => null),
    ...days.map((ms) => ({ value: localDateValue(ms), day: calendarDay(ms, calendar).day })),
  ];
  while (cells.length % 7) cells.push(null);
  return {
    first: localDateValue(days[0]),
    last: localDateValue(days[days.length - 1]),
    title: formatCalendarDate(days[0], lang, calendar).split(" ").slice(1).join(" "),
    weekdays: Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7),
    weeks: Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7)),
  };
}

export const shiftDate = (value: string, days: number) =>
  localDateValue(shiftLocalDay(noon(value), days));

/** The same day of the month before or after, or that month's last day. */
export function shiftMonth(value: string, direction: -1 | 1, calendar: WebCalendar): string {
  const { day } = calendarDay(noon(value), calendar);
  const month = calendarMonthDays(
    adjacentCalendarMonth(noon(value), direction, calendar),
    calendar,
  );
  return localDateValue(month[Math.min(day, month.length) - 1]);
}
