export type Plan = {
  id: "web_pro_monthly" | "web_pro_yearly";
  amount_minor: number;
  currency: "AFN";
  duration_months: 1 | 12;
};
export type ProStatus = {
  status: "active" | "trial";
  subscription_expires_at: string | null;
  paid_expires_at?: string | null;
  store_ready?: boolean;
  store_pending?: boolean;
  active_store?: "app_store" | "play_store";
  checkout_ready: boolean;
  checkout_hosts: string[];
  pending_order_id: string | null;
  plans: Plan[];
};
export const billingID = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const validHost = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 253 && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(v);
export function parseStatus(data: unknown): ProStatus {
  const p = data as ProStatus;
  if (
    !p ||
    !(p.status === "active" || p.status === "trial") ||
    (p.status === "active" &&
      !(
        typeof p.subscription_expires_at === "string" &&
        Number.isFinite(Date.parse(p.subscription_expires_at))
      )) ||
    (p.active_store != null && !["app_store", "play_store"].includes(p.active_store)) ||
    (p.paid_expires_at != null &&
      (typeof p.paid_expires_at !== "string" || !Number.isFinite(Date.parse(p.paid_expires_at)))) ||
    (p.store_ready != null && typeof p.store_ready !== "boolean") ||
    (p.store_pending != null && typeof p.store_pending !== "boolean") ||
    (p.pending_order_id != null && !billingID(p.pending_order_id)) ||
    typeof p.checkout_ready !== "boolean" ||
    !Array.isArray(p.checkout_hosts) ||
    !p.checkout_hosts.every(validHost) ||
    !Array.isArray(p.plans) ||
    (p.checkout_ready && (!p.plans.length || !p.checkout_hosts.length)) ||
    p.plans.length > 2 ||
    !p.plans.every(
      (v) =>
        v &&
        v.currency === "AFN" &&
        Number.isSafeInteger(v.amount_minor) &&
        v.amount_minor > 0 &&
        ((v.id === "web_pro_monthly" && v.duration_months === 1) ||
          (v.id === "web_pro_yearly" && v.duration_months === 12)),
    ) ||
    new Set(p.plans.map((v) => v.id)).size !== p.plans.length
  )
    throw Error("invalid_status");
  return p;
}
export function proExpiry(p: ProStatus) {
  return p.status === "active" && p.subscription_expires_at
    ? Date.parse(p.subscription_expires_at)
    : 0;
}
export function checkoutURL(raw: unknown, hosts: string[]) {
  if (typeof raw !== "string" || raw.length > 8192 || raw.trim() !== raw || !hosts.every(validHost))
    throw Error("invalid_checkout");
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !hosts.includes(url.hostname)
  )
    throw Error("invalid_checkout");
  return raw;
}
