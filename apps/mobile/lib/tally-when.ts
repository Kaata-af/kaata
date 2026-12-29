import { formatDate, formatTimestamp } from "./format";
import { transactionTime } from "./transaction-date";

/** When a tally was written, for every list that shows it. */
export function tallyWhen(entry: { created_at: number; bill_balance?: boolean | number | null }): string {
  if (!entry.bill_balance) return formatTimestamp(entry.created_at);
  // Bills are ordered by business day (noon UTC), including the running
  // balance. Their separate save time would imply a different order.
  const marker = new Date(entry.created_at);
  if (!Number.isFinite(marker.getTime())) return "";
  return formatDate(transactionTime(marker.toISOString().slice(0, 10)));
}
