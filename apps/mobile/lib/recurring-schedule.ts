import { MAX_ENTRY_AMOUNT, toMinorUnits } from "./money";

export type RecurringPattern =
  | { frequency: "daily" | "weekly" | "yearly"; interval?: number }
  | { frequency: "monthly"; interval?: number; monthEnd?: boolean }
  | { frequency: "custom"; dates: readonly string[] };

export type DailyAccrualSchedule = {
  mode: "daily-accrual";
  amountMinor: number;
  startDate: string;
  monthEnd?: boolean;
};

export type RecurringSchedule =
  | { mode: "repeat"; amountMinor: number; startDate: string; pattern: RecurringPattern }
  | DailyAccrualSchedule;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const FIRST_DATE = "0001-01-01";
const LAST_DATE = "9999-12-31";
const MAX_AMOUNT_MINOR = toMinorUnits(MAX_ENTRY_AMOUNT);

// UTC is only an arithmetic tool here. Schedule dates are civil days and do
// not represent events at UTC midnight.
function dayNumber(date: string): number {
  return Date.parse(date + "T00:00:00.000Z") / DAY_MS;
}

const FIRST_DAY = dayNumber(FIRST_DATE);
const LAST_DAY = dayNumber(LAST_DATE);

function dayDate(day: number): string | null {
  return day >= FIRST_DAY && day <= LAST_DAY
    ? new Date(day * DAY_MS).toISOString().slice(0, 10)
    : null;
}

export function isRecurringDate(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE.test(value) && dayDate(dayNumber(value)) === value;
}

function formatDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function localRecurringDate(now = new Date()): string {
  return formatDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function monthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

function monthDate(index: number, anchorDay: number, monthEnd = false): string | null {
  const year = Math.floor(index / 12);
  if (year < 1 || year > 9999) return null;
  const month = (index % 12) + 1;
  const after = new Date(0);
  after.setUTCFullYear(year, month, 0);
  const last = after.getUTCDate();
  return formatDate(year, month, monthEnd ? last : Math.min(anchorDay, last));
}

function anchorDay(date: string): number {
  return Number(date.slice(8));
}

export function isRecurringMonthEnd(value: unknown): boolean {
  return isRecurringDate(value) && monthDate(monthIndex(value), 1, true) === value;
}

function readMonthEnd(value: unknown, startDate: string): boolean | undefined | null {
  if (value === undefined || value === false) return value;
  return value === true && isRecurringMonthEnd(startDate) ? true : null;
}

function parsePattern(value: unknown, startDate: string): RecurringPattern | null {
  if (!value || typeof value !== "object") return null;
  const { frequency, interval, monthEnd, dates } = value as Record<string, unknown>;
  if (frequency === "custom") {
    if (!Array.isArray(dates) || !Array.from(dates).every(isRecurringDate)) return null;
    const sorted = [...new Set<string>(dates)].sort();
    return sorted[0] === startDate ? { frequency, dates: sorted } : null;
  }
  if (
    interval !== undefined &&
    (typeof interval !== "number" || !Number.isSafeInteger(interval) || interval < 1)
  )
    return null;
  switch (frequency) {
    case "daily":
    case "weekly":
    case "yearly":
      return { frequency, interval };
    case "monthly": {
      const end = readMonthEnd(monthEnd, startDate);
      return end === null ? null : { frequency, interval, monthEnd: end };
    }
    default:
      return null;
  }
}

export function parseRecurringSchedule(value: unknown): RecurringSchedule | null {
  if (!value || typeof value !== "object") return null;
  const { mode, amountMinor, startDate, monthEnd, pattern } = value as Record<string, unknown>;
  if (
    typeof amountMinor !== "number" ||
    !Number.isSafeInteger(amountMinor) ||
    amountMinor < 1 ||
    amountMinor > MAX_AMOUNT_MINOR ||
    !isRecurringDate(startDate)
  )
    return null;
  if (mode === "daily-accrual") {
    const end = readMonthEnd(monthEnd, startDate);
    if (end === null || monthIndex(startDate) === monthIndex(FIRST_DATE)) return null;
    return { mode, amountMinor, startDate, monthEnd: end };
  }
  if (mode !== "repeat") return null;
  const repeat = parsePattern(pattern, startDate);
  return repeat ? { mode, amountMinor, startDate, pattern: repeat } : null;
}

function findCustomDate(dates: readonly string[], onOrAfter: string): string | null {
  let lower = 0;
  let upper = dates.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (dates[middle] < onOrAfter) lower = middle + 1;
    else upper = middle;
  }
  return dates[lower] ?? null;
}

function nextDate(schedule: RecurringSchedule, onOrAfter: string): string | null {
  const { startDate } = schedule;
  if (onOrAfter <= startDate) return startDate;
  const pattern =
    schedule.mode === "repeat"
      ? schedule.pattern
      : { frequency: "monthly" as const, interval: 1, monthEnd: schedule.monthEnd };
  if (pattern.frequency === "custom") return findCustomDate(pattern.dates, onOrAfter);

  const interval = pattern.interval ?? 1;
  if (pattern.frequency === "daily" || pattern.frequency === "weekly") {
    const step = interval * (pattern.frequency === "weekly" ? 7 : 1);
    const first = dayNumber(startDate);
    return dayDate(first + Math.ceil((dayNumber(onOrAfter) - first) / step) * step);
  }

  // Always calculate from the original anchor so a short month cannot shift
  // every following due date.
  const step = interval * (pattern.frequency === "yearly" ? 12 : 1);
  const first = monthIndex(startDate);
  const nearby = first + Math.floor((monthIndex(onOrAfter) - first) / step) * step;
  const end = pattern.frequency === "monthly" && pattern.monthEnd;
  const anchor = anchorDay(startDate);
  const date = monthDate(nearby, anchor, end);
  return date && date < onOrAfter ? monthDate(nearby + step, anchor, end) : date;
}

/** The first due date on or after a civil business date, including that day. */
export function nextRecurringDate(schedule: RecurringSchedule, onOrAfter: string): string | null {
  const valid = parseRecurringSchedule(schedule);
  return valid && isRecurringDate(onOrAfter) ? nextDate(valid, onOrAfter) : null;
}

/** Enumerate a bounded inclusive date range, jumping directly to its start. */
export function recurringOccurrences(
  schedule: RecurringSchedule,
  {
    from = schedule.startDate,
    through,
    limit = 60,
  }: { from?: string; through: string; limit?: number },
): { dates: string[]; hasMore: boolean } {
  const dates: string[] = [];
  const valid = parseRecurringSchedule(schedule);
  if (!valid || !isRecurringDate(from) || !isRecurringDate(through) || from > through)
    return { dates, hasMore: false };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000)
    throw new RangeError("Occurrence limit must be between 1 and 1000");

  for (let date = nextDate(valid, from); date && date <= through; ) {
    if (dates.length === limit) return { dates, hasMore: true };
    dates.push(date);
    const after = dayDate(dayNumber(date) + 1);
    date = after ? nextDate(valid, after) : null;
  }
  return { dates, hasMore: false };
}

/** On a due date, return the cycle that just finished. Else count only civil
 * days that have finished by the start of asOf. Each due date uses the full
 * amount even when the daily allocation cannot divide evenly into cents. */
export function recurringAccrual(
  schedule: DailyAccrualSchedule,
  asOf: string,
): {
  from: string;
  dueDate: string;
  elapsedDays: number;
  totalDays: number;
  accruedMinor: number;
} | null {
  const valid = parseRecurringSchedule(schedule);
  if (valid?.mode !== "daily-accrual" || !isRecurringDate(asOf)) return null;
  const dueDate = nextDate(valid, asOf);
  if (!dueDate) return null;
  const from = monthDate(monthIndex(dueDate) - 1, anchorDay(valid.startDate), valid.monthEnd);
  if (!from || asOf < from) return null;
  const elapsedDays = dayNumber(asOf) - dayNumber(from);
  const totalDays = dayNumber(dueDate) - dayNumber(from);
  const accruedMinor = Number(
    (BigInt(valid.amountMinor) * BigInt(elapsedDays)) / BigInt(totalDays),
  );
  return { from, dueDate, elapsedDays, totalDays, accruedMinor };
}
