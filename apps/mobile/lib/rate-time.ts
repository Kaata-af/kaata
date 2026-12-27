import { formatDate, formatTime } from "./format";
import { t } from "./i18n";
import { transactionDay } from "./transaction-date";

// When a price was written: only the clock for today's, so an old one stands out.
export function rateTime(at: number, now = Date.now()): string {
  const day = transactionDay(at);
  if (day === transactionDay(now)) return formatTime(at);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  return day === transactionDay(before.getTime())
    ? `${t("format.yesterday")} ${formatTime(at)}`
    : formatDate(at);
}
