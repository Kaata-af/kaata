import { getEffectiveCalendar, type Calendar } from "./calendar";
import { getCurrentCurrencySymbol } from "./currency";
import { getLocale, t } from "./i18n";
import { faDigits, formatCalendarDate } from "./jalali";
import { formatMoneyAmount } from "./money";

// Plain numeric formatter — thousands separator, no currency, no sign.
// Pair with the chip/direction context to convey meaning.
export function formatAmount(amount: number): string {
  return formatMoneyAmount(amount);
}

// Numeric + current-currency-symbol suffix, unsigned. Used in callers that
// just want a one-shot formatted string (e.g., WhatsApp share message body).
export function formatAFN(amount: number): string {
  return `${formatAmount(amount)} ${getCurrentCurrencySymbol()}`;
}

// Absolute date in the user's chosen calendar and language.
//
// This used to hold its own English month table and render Gregorian dates to
// everyone, on the reasoning that Gregorian-with-English-months is a common
// Afghan commerce convention. That reasoning is now a CHOICE rather than a
// hardcode: it is exactly what the Gregorian + English setting produces, and
// it stays the default for English installs. Persian installs default (via
// 'auto') to Solar Hijri — the change this feature is for.
//
// Both tables live in lib/jalali.ts so the four month sets can't drift apart.
export function formatDate(ms: number): string {
  return formatCalendarDate(ms, getLocale(), getEffectiveCalendar());
}

// A local 12-hour clock with localized digits and an AM/PM marker.
export function formatTime(ms: number): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return "";
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const clock = `${hours12}:${String(date.getMinutes()).padStart(2, "0")}`;
  const marker = t(hours24 < 12 ? "format.am" : "format.pm");
  const localClock = getLocale() !== "en" ? faDigits(clock) : clock;
  return `${localClock} ${marker}`;
}

// Display only: the ledger's own date/calendar plus a 12-hour clock with an
// AM/PM marker (Matee: the way a shopkeeper reads a clock; seconds are noise).
// Persian gets ق.ظ / ب.ظ and Persian digits. The date and the clock are each
// wrapped in bidi isolates so their order survives mixed Dari/Latin text; the
// stored epoch never changes.
export function formatTimestamp(ms: number, calendar: Calendar = getEffectiveCalendar()): string {
  const clock = formatTime(ms);
  if (!clock) return "";
  const locale = getLocale();
  const date = formatCalendarDate(ms, locale, calendar);
  // Android's LTR activity sees no strong character outside two isolates.
  // Give the whole date + time an explicit reading order, even in a byline.
  return locale === "en"
    ? `\u2068${date}\u2069 · \u2068${clock}\u2069`
    : `\u2067${date}، \u2067${clock}\u2069\u2069`;
}

// Human-friendly "5 minutes ago" / "3 days ago". Used on list rows where
// exact dates would be visual noise — the long date form stays for entry
// detail. Strings flow through t() so Persian users see "همین حالا" /
// "۳ روز پیش" etc. on the same render as their language switch.
export function formatRelative(
  ms: number,
  now: number = Date.now(),
  options: { alwaysRelative?: boolean } = {},
): string {
  // A user-selected future business day is a date, not a just-recorded tally.
  if (ms > now) return formatDate(ms);
  // Compare the phone's local dates. A day with a clock change can be 23 or 25 hours.
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(new Date(now)) - day(new Date(ms))) / 86_400_000;
  if (days === 1) return t("format.yesterday");
  if (days > 1 && days < 7) return t("format.daysAgo", { n: days });
  if (days >= 7) {
    const weeks = Math.floor(days / 7);
    if (weeks < 5 || options.alwaysRelative) return t("format.weeksAgo", { n: weeks });
    return formatDate(ms);
  }
  const diff = Math.max(0, now - ms);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return t("format.justNow");
  if (minutes < 60) return t("format.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  return t("format.hoursAgo", { n: hours });
}
