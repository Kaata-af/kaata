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

/** Counts supplied to the component represent active days, not event totals. */
export function calendarBlocks(calendar: ProfileActivityCalendarData) {
  const end = calendarDay(calendar.end_date);
  if (end === null) return [];
  const levels = new Map(calendar.days.map(({ date, level }) => [date, level]));
  const start = end - (DAYS - 1) * DAY;
  return Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(start + index * DAY).toISOString().slice(0, 10);
    const level = levels.get(date) ?? 0;
    return { date, level, count: level ? 1 : 0 };
  });
}

export type OwnProfileActivity = {
  enabled: boolean;
  activity_calendar: ProfileActivityCalendarData;
};

async function ownProfileActivity(
  session: WebSession,
  init: RequestInit,
): Promise<OwnProfileActivity> {
  const reply = await webSessionRequest<Record<string, unknown> | null>(session, PATH, init);
  const calendar = parseProfileActivityCalendar(reply?.activity_calendar);
  if (typeof reply?.enabled !== "boolean" || !calendar)
    throw new WebApiError("Activity could not be confirmed.", 502, "invalid_response");
  return { enabled: reply.enabled, activity_calendar: calendar };
}

export function getOwnProfileActivity(session: WebSession, signal?: AbortSignal) {
  return ownProfileActivity(session, { signal });
}

export async function setOwnProfileActivity(
  session: WebSession,
  enabled: boolean,
  signal?: AbortSignal,
) {
  const result = await ownProfileActivity(session, {
    method: "PUT",
    body: JSON.stringify({ enabled }),
    signal,
  });
  if (result.enabled !== enabled)
    throw new WebApiError("Activity sharing could not be confirmed.", 502, "invalid_response");
  return result;
}
