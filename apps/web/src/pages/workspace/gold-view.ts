import {
  WEB_PRO_TERMS,
  webProLinkTerm,
  webProReturnOrder,
  webProReturnUnpaid,
  type WebProOrder,
  type WebProStatus,
  type WebProTerm,
} from "../../lib/web-pro";

export type GoldView =
  | "loading"
  | "failed"
  | "store"
  | "store-pending"
  | "plans"
  | "pay"
  | "confirm"
  | "paid";

// Which step the customer is on. The address says what they did last. Only the
// server's order and membership say that Gold is paid.
export function goldView({
  status,
  failed,
  active,
  returned,
  missing,
  order,
  term,
}: {
  status: WebProStatus | null;
  failed: boolean;
  active: boolean;
  returned: string | null;
  missing: boolean;
  order: WebProOrder | null;
  term: WebProTerm | null;
}): GoldView {
  const waiting = !!returned && !missing;
  if (!status) return waiting ? "confirm" : failed ? "failed" : "loading";
  if (status.active_store) return "store";
  if (status.store_pending) return "store-pending";
  if (waiting && order?.status !== "paid") return "confirm";
  if (waiting && active) return "paid";
  return term && status.plans.some((plan) => plan.duration_months === WEB_PRO_TERMS[term])
    ? "pay"
    : "plans";
}

// The parts of the address that belong to Kaata, in one fixed form.
export function goldSearch(search: string): string {
  const order = webProReturnOrder(search);
  if (order) return `?order=${order}${webProReturnUnpaid(search) ? "&unpaid=1" : ""}`;
  const term = webProLinkTerm(search);
  return term ? `?plan=${term}` : "";
}
