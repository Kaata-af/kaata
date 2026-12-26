import { toAsciiDigits } from "./digits";
import type { Calendar } from "./jalali";
import { calendarDay, localDayStart, shiftLocalDay } from "./tally-date-filter";

// A date typed as numbers: 1403/09/12, 12-9-1403, ۱۴۰۳۰۹۱۲ or 2024.12.3.

/** The numbers of a day in one calendar, ready to be edited. */
export function typedDate(ms: number, calendar: Calendar): string {
  const { year, month, day } = calendarDay(ms, calendar);
  return [
    String(year).padStart(4, "0"),
    ...[month, day].map((n) => String(n).padStart(2, "0")),
  ].join("/");
}

/** Puts the slashes in while someone types. A slash only appears with the next
 *  digit, so deleting never gets stuck on one. */
export function maskTypedDate(text: string): string {
  const parts = toAsciiDigits(text).replace(/^\D+/, "").split(/\D+/).slice(0, 3);
  const limits = parts.length > 1 && parts[0].length <= 2 ? [2, 2, 4] : [4, 2, 2];
  const out: string[] = [];
  let extra = "";
  for (const [i, limit] of limits.entries()) {
    const part = extra + (parts[i] ?? "");
    if (!part && i >= parts.length) break;
    out.push(part.slice(0, limit));
    extra = part.slice(limit);
  }
  return out.join("/");
}

/** Nothing more can be typed after this. */
export function typedDateIsWhole(text: string): boolean {
  return text.replace(/\D/g, "").length === 8;
}

/** The start of the typed local day, or null when there is no such day. The
 *  year tells the calendar: nobody writes a debt in the year 2024 of the
 *  Afghan calendar or in the year 1403 after Christ. */
export function parseTypedDate(text: string, calendar: Calendar): number | null {
  const parts = toAsciiDigits(text).match(/\d+/g) ?? [];
  if (parts.length !== 3) return null;
  if (parts[0].length !== 4) parts.reverse();
  if (parts[0].length !== 4 || parts[1].length > 2 || parts[2].length > 2) return null;
  const [year, month, day] = parts.map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const used: Calendar =
    year >= 1700
      ? "gregorian"
      : calendar !== "gregorian"
        ? calendar
        : year < 1430
          ? "jalali"
          : "qamari";
  // Close to the day. The calendar itself then finds the exact one.
  const guess = new Date(2000, 0, 1);
  if (used === "gregorian") guess.setFullYear(year, month - 1, day);
  else if (used === "jalali") guess.setFullYear(year + 621, 2, 20 + (month - 1) * 30.5 + day);
  else guess.setFullYear(622, 6, 18 + (year - 1) * 354.367 + (month - 1) * 29.53 + day);
  const near = localDayStart(guess.getTime());
  if (!Number.isFinite(near)) return null;
  for (let step = 0; step <= 12; step++) {
    const ms = shiftLocalDay(near, step % 2 ? (step + 1) / 2 : -step / 2);
    const found = calendarDay(ms, used);
    if (
      found.calendar === used &&
      found.year === year &&
      found.month === month &&
      found.day === day
    )
      return ms;
  }
  return null;
}
