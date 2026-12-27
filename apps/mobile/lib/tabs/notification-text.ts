import { getCurrencyUnitForLocale } from "../currency-catalog";
import { getLocale } from "../i18n";
import { minorToWire } from "./wire";
import { sourceOf } from "./direction";
import type { TabEntryRow, TabLink } from "./types";

/** Display only. A notification's signed amount is from its RECIPIENT's
 * balance perspective, even for rejected/voided tallies (never computed as 0). */
export function notificationVars(link: TabLink, entry: TabEntryRow, fallback: string) {
  const label = (
    entry.created_by !== link.role && (entry.status === "pending" || entry.status === "recorded")
      ? entry.author_name || ""
      : ""
  )
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  const name = Array.from(label).slice(0, 60).join("") || fallback;
  const sign = sourceOf(entry.direction) === link.role ? "+" : "−";
  return {
    name: `\u2068${name}${Array.from(label).length > 60 ? "…" : ""}\u2069`,
    amount: `\u2066${sign}${minorToWire(entry.amount_minor)} ${getCurrencyUnitForLocale(link.currency, getLocale())}\u2069`,
  };
}

/** Completed ledger milestones have their own copy, including after unlinking. */
export function tabLifecycleNotificationKey(
  kind: string,
): "tab.notify.settled" | "tab.notify.unlinked" | null {
  if (kind === "settled") return "tab.notify.settled";
  if (kind === "unlinked") return "tab.notify.unlinked";
  return null;
}
