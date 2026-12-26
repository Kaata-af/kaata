import { reportingDay, REPORTING_TIME_ZONE } from "./dates";

// Days are written for Kabul everywhere in the admin: "12 Dec", and with the
// year when it is not this one.
const day = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "numeric",
  month: "short",
});
const dayAndYear = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});
const weekdayAndDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});

const moment = (value: string | number) =>
  typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
    ? Date.parse(value + "T00:00:00+04:30")
    : new Date(value).getTime();

export function shortDay(value: string | number, now = Date.now()) {
  const at = moment(value);
  if (!value || Number.isNaN(at)) return "—";
  const thisYear = reportingDay(at).slice(0, 4) === reportingDay(now).slice(0, 4);
  return (thisYear ? day : dayAndYear).format(at);
}
export function weekDay(value: string | number) {
  const at = moment(value);
  return !value || Number.isNaN(at) ? "—" : weekdayAndDay.format(at).replace(",", "");
}

/** The date in Kabul, this many days from today, as YYYY-MM-DD. */
export const dayFromNow = (days: number, now = Date.now()) =>
  reportingDay(moment(reportingDay(now)) + days * 86_400_000 + 43_200_000);

/** Whole days in Kabul from one day to another. */
export function daysBetween(from: string | number, to: string | number) {
  const [a, b] = [from, to].map((value) => moment(reportingDay(moment(value))));
  return Math.round((b - a) / 86_400_000);
}

/** "today", "tomorrow", "in 5 days", "yesterday", "5 days ago" */
export function dayWords(value: string | number, now = Date.now()) {
  if (!value || Number.isNaN(moment(value))) return "";
  const days = daysBetween(now, value);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** "just now", "12 min ago", "3 h ago", then days, then the date */
export function ago(value: string | number, now = Date.now()) {
  const at = moment(value);
  if (!value || Number.isNaN(at)) return "never";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = daysBetween(at, now);
  return days < 30 ? `${days} ${days === 1 ? "day" : "days"} ago` : shortDay(at, now);
}

export const count = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("en-US");
export const compact = (value: number) =>
  value >= 10_000
    ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
        value,
      )
    : value.toLocaleString("en-US");
export const plural = (value: number, one: string, many = one + "s") =>
  `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;
/** AFN are kept in hundredths. */
export const afghani = (minor: number) =>
  (minor / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " AFN";
