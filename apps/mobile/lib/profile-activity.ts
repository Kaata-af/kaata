const DAY_MS = 86_400_000;
const DAYS = 365;
const KABUL_MS = 4.5 * 3_600_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type ActivityLevel = 1 | 2 | 3 | 4;
export type ActivityCalendar = {
  end_date: string;
  days: { date: string; level: ActivityLevel }[];
};

export function activityDate(value: unknown): number | null {
  if (typeof value !== "string" || !DATE.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

export function readActivityCalendar(value: unknown): ActivityCalendar | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { end_date, days } = value as { end_date?: unknown; days?: unknown };
  const end = activityDate(end_date);
  if (end === null || typeof end_date !== "string" || !Array.isArray(days) || days.length > DAYS)
    return undefined;
  const parsed: ActivityCalendar["days"] = [];
  let previous = end - DAYS * DAY_MS;
  for (const row of days) {
    if (!row || typeof row !== "object") return undefined;
    const { date, level } = row as { date?: unknown; level?: unknown };
    const ms = activityDate(date);
    if (
      ms === null ||
      typeof date !== "string" ||
      ms <= previous ||
      ms > end ||
      (level !== 1 && level !== 2 && level !== 3 && level !== 4)
    )
      return undefined;
    parsed.push({ date, level });
    previous = ms;
  }
  return { end_date, days: parsed };
}

export function sameActivity(a: ActivityCalendar, b: ActivityCalendar): boolean {
  return (
    a === b ||
    (a.end_date === b.end_date &&
      a.days.length === b.days.length &&
      a.days.every(({ date, level }, index) => {
        const other = b.days[index];
        return date === other.date && level === other.level;
      }))
  );
}

/** The empty squares shown before the first answer. The server ends the year
 *  on today in Kabul, so the answer fills them without moving any. */
export function blankActivity(now = Date.now()): ActivityCalendar {
  return { end_date: new Date(now + KABUL_MS).toISOString().slice(0, 10), days: [] };
}

/** Keep observations on their original dates when opening an older copy. */
export function activityThrough(calendar: ActivityCalendar, today: string): ActivityCalendar {
  if (calendar.end_date === today) return calendar;
  const start = new Date(activityDate(today)! - (DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  return { end_date: today, days: calendar.days.filter(({date}) => date >= start && date <= today) };
}

export function untilKabulMidnight(now = Date.now()): number {
  return DAY_MS - (now + KABUL_MS) % DAY_MS;
}

/** Sunday-first columns. Empty cells at the edges fall outside the displayed year. */
export function activityGrid(calendar: ActivityCalendar) {
  const end = activityDate(calendar.end_date)!;
  const start = end - (DAYS - 1) * DAY_MS;
  const offset = new Date(start).getUTCDay();
  const levels = new Map(calendar.days.map(({ date, level }) => [date, level]));
  const cells = Array.from({ length: DAYS }, (_, index) => {
    const ms = start + index * DAY_MS;
    const date = new Date(ms).toISOString().slice(0, 10);
    const cell = offset + index;
    const level = levels.get(date) ?? (0 as const);
    return { date, ms, level, column: Math.floor(cell / 7), row: cell % 7 };
  });
  return { cells, columns: Math.ceil((offset + DAYS) / 7) };
}
