import type { WebProPlan } from "../../lib/web-pro";
import type { AdminProStatus } from "./admin-pro";
import type { AdminProGrant } from "./admin-pro-grants";
import { reportingDay } from "./dates";

const KABUL_OFFSET = 4.5 * 60 * 60 * 1000;
const MONTH_WINDOW = 31 * 86_400_000;

// Match billing's calendar in Kabul, including short months and leap days.
export function activationEnd(grantedAt: string, months: number): string {
  const local = new Date(Date.parse(grantedAt) + KABUL_OFFSET);
  const month = local.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), month + 1, 0)).getUTCDate();
  local.setUTCMonth(month, Math.min(local.getUTCDate(), lastDay));
  return new Date(local.getTime() - KABUL_OFFSET).toISOString();
}

// A late payment can still settle the most recent activation after it expired
// or was revoked. Never select an earlier grant if the latest is ineligible.
export function eligibleActivation(
  status: AdminProStatus,
  plan: WebProPlan,
  now = Date.now(),
): AdminProGrant | null {
  const grant = status.grant_history.reduce(
    (latest, item) =>
      !latest || Date.parse(item.granted_at) > Date.parse(latest.granted_at) ? item : latest,
    status.manual_grant,
  );
  if (!status.grants_available || !grant) return null;
  const start = Date.parse(grant.granted_at);
  if (
    start > now ||
    (status.paid_expires_at && Date.parse(status.paid_expires_at) > start) ||
    status.payments.some((payment) => payment.activation_grant_id === grant.id) ||
    Date.parse(activationEnd(grant.granted_at, plan.duration_months)) <= now
  )
    return null;
  return grant;
}

export function defaultActivation(
  status: AdminProStatus,
  plan: WebProPlan,
  now = Date.now(),
): AdminProGrant | null {
  const grant = eligibleActivation(status, plan, now);
  if (
    !grant ||
    status.status !== "active" ||
    grant.id !== status.manual_grant?.id ||
    grant.revoked_at ||
    Date.parse(grant.expires_at) <= now
  )
    return null;

  // Keep unrelated gifts separate. A +30 day shortcut can span a short February.
  const recentThrough = reportingDay(Date.parse(grant.granted_at) + MONTH_WINDOW);
  const limit =
    plan.duration_months === 1 ? recentThrough : reportingDay(activationEnd(grant.granted_at, 12));
  return reportingDay(now) <= recentThrough && reportingDay(grant.expires_at) <= limit
    ? grant
    : null;
}
