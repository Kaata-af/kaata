import {
  getWebSession,
  isSameWebSession,
  webPublicRequest,
  webRequest,
  WebApiError,
  type WebSession,
} from "./web-auth";
import type { Lang } from "./i18n";

export type WebProPlan = {
  id: "web_pro_monthly" | "web_pro_yearly";
  amount_minor: number;
  currency: "AFN";
  duration_months: 1 | 12;
};
export type WebProStatus = {
  // These legacy API values mean the ledger is free. Gold requires an active subscription.
  status: "trial" | "active";
  access: "trial_open";
  subscription_expires_at: string | null;
  paid_expires_at?: string | null;
  active_store?: "app_store" | "play_store";
  store_pending?: boolean;
  checkout_ready: boolean;
  checkout_hosts: string[];
  pending_order_id: string | null;
  plans: WebProPlan[];
};
export type WebProCheckout = { checkout_url: string; order_id: string };

export function webProAccess(status: WebProStatus | null, failed: boolean, now = Date.now()) {
  if (!status) return failed ? "unavailable" : "loading";
  return status.status === "active" &&
    status.subscription_expires_at &&
    Date.parse(status.subscription_expires_at) > now
    ? "active"
    : "free";
}

export type WebProOrder = {
  order_id: string;
  plan_id: WebProPlan["id"];
  status: "creating" | "pending" | "paid" | "failed" | "expired";
  amount_minor: number;
  currency: "AFN";
  created_at: string;
  checkout_expires_at: string | null;
  checkout_url?: string;
  can_start_new_checkout: boolean;
};

// Display-only offers while the billing service loads. The server owns the
// actual amount and period used to create every checkout.
export const WEB_PRO_OFFERS: readonly WebProPlan[] = [
  { id: "web_pro_monthly", amount_minor: 20_000, currency: "AFN", duration_months: 1 },
  { id: "web_pro_yearly", amount_minor: 200_000, currency: "AFN", duration_months: 12 },
];

function invalid(): never {
  throw new WebApiError(
    "Subscription details could not be read. Try again.",
    502,
    "invalid_response",
  );
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function checkoutHost(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 253 &&
    /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value) &&
    value.includes(".") &&
    !value.includes("..") &&
    !value.endsWith(".")
  );
}
export function parseWebProStatus(input: unknown): WebProStatus {
  const value = record(input);
  if (
    (value.status !== "trial" && value.status !== "active") ||
    (value.store_pending !== undefined && typeof value.store_pending !== "boolean") ||
    (value.active_store !== undefined &&
      (value.status !== "active" ||
        (value.active_store !== "app_store" && value.active_store !== "play_store"))) ||
    value.access !== "trial_open" ||
    typeof value.checkout_ready !== "boolean" ||
    !Array.isArray(value.checkout_hosts) ||
    value.checkout_hosts.length > 16 ||
    !value.checkout_hosts.every(checkoutHost) ||
    new Set(value.checkout_hosts).size !== value.checkout_hosts.length ||
    !Array.isArray(value.plans) ||
    value.plans.length > 2
  )
    invalid();
  if (
    value.subscription_expires_at !== null &&
    (typeof value.subscription_expires_at !== "string" ||
      !/^\d{4}-\d\d-\d\dT/.test(value.subscription_expires_at) ||
      !Number.isFinite(Date.parse(value.subscription_expires_at)))
  )
    invalid();
  if (value.status === "active" && value.subscription_expires_at === null) invalid();
  if (
    value.paid_expires_at != null &&
    (typeof value.paid_expires_at !== "string" ||
      !/^\d{4}-\d\d-\d\dT/.test(value.paid_expires_at) ||
      !Number.isFinite(Date.parse(value.paid_expires_at)))
  )
    invalid();
  if (
    value.pending_order_id !== null &&
    value.pending_order_id !== undefined &&
    (typeof value.pending_order_id !== "string" ||
      webProReturnOrder(`?order=${encodeURIComponent(value.pending_order_id)}`) !==
        value.pending_order_id)
  )
    invalid();
  const plans = value.plans.map((item) => {
    const plan = record(item);
    if (
      !["web_pro_monthly", "web_pro_yearly"].includes(String(plan.id)) ||
      !Number.isSafeInteger(plan.amount_minor) ||
      (plan.amount_minor as number) <= 0 ||
      (plan.amount_minor as number) > 999_999_999 ||
      plan.currency !== "AFN" ||
      plan.duration_months !== (plan.id === "web_pro_monthly" ? 1 : 12)
    )
      invalid();
    return plan as WebProPlan;
  });
  if (new Set(plans.map((plan) => plan.id)).size !== plans.length) invalid();
  if (value.checkout_ready && (!plans.length || !value.checkout_hosts.length)) invalid();
  return { ...value, plans, pending_order_id: value.pending_order_id ?? null } as WebProStatus;
}

/** Keep the provider's signed URL byte-for-byte after validating its destination. */
export function validateWebProCheckoutURL(value: unknown, allowedHosts: readonly string[]): string {
  if (typeof value !== "string" || value.length > 8192 || value.trim() !== value) invalid();
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !allowedHosts.includes(url.hostname) ||
      !allowedHosts.every(checkoutHost)
    )
      invalid();
    return value;
  } catch {
    invalid();
  }
}

function currentSession(session: WebSession) {
  if (!isSameWebSession(getWebSession(), session))
    throw new WebApiError(
      "Your session has changed. Open subscriptions again.",
      401,
      "session_expired",
    );
}

export async function getWebProStatus(
  session: WebSession,
  signal?: AbortSignal,
): Promise<WebProStatus> {
  currentSession(session);
  const result = await webRequest<unknown>("/v1/web-pro", { signal });
  currentSession(session);
  return parseWebProStatus(result);
}

export type WebProSelection = { plan: WebProPlan; renewal: boolean };

// An order read or a refreshed price must never select a new purchase on the customer's behalf.
export function selectedWebProPlan(
  offers: readonly WebProPlan[],
  selected: WebProSelection | undefined,
  active: boolean,
  canStartCheckout: boolean,
) {
  if (!canStartCheckout || !selected || selected.renewal !== active) return;
  return offers.find(
    (offer) => offer.id === selected.plan.id && offer.amount_minor === selected.plan.amount_minor,
  );
}

export function webProAmount(minor: number, lang: Lang) {
  return new Intl.NumberFormat(lang === "en" ? "en" : lang === "fa" ? "fa-AF" : "ps-AF", {
    numberingSystem: lang === "en" ? "latn" : "arabext",
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

export async function getWebProSalesPhone(signal?: AbortSignal): Promise<string> {
  const contact = record(await webPublicRequest<unknown>("/v1/pro/sales-contact", { signal }));
  if (
    typeof contact.whatsapp_e164 !== "string" ||
    !/^\+[1-9][0-9]{7,14}$/.test(contact.whatsapp_e164)
  )
    invalid();
  // The legacy admin message has no plan or language context. Only cache the recipient.
  return contact.whatsapp_e164;
}

export function webProSalesLink(phone: string, plan: WebProPlan, active: boolean, lang: Lang) {
  const amount = webProAmount(plan.amount_minor, lang);
  const yearly = plan.duration_months === 12;
  let text: string;
  if (lang === "fa") {
    const term = yearly ? "۱۲ ماه" : "۱ ماه";
    text = `سلام، می‌خواهم کاتا گولد را برای ${term} به قیمت ${amount} افغانی ${active ? "تمدید کنم" : "بخرم"}. لطفاً حسابم را بررسی کنید و فاکتور بفرستید.`;
  } else if (lang === "ps") {
    const term = yearly ? "۱۲ میاشتو" : "۱ میاشتې";
    text = `سلام، غواړم کاټه ګولډ د ${term} لپاره په ${amount} افغانیو ${active ? "نوی کړم" : "واخلم"}. مهرباني وکړئ زما حساب وګورئ او بل راولېږئ.`;
  } else {
    const term = yearly ? "12 months" : "1 month";
    text = `Hi, I’d like to ${active ? "renew" : "buy"} Kaata Gold for ${term} at ${amount} AFN. Please check my account and send an invoice.`;
  }
  const query = new URLSearchParams({ phone: phone.slice(1), text });
  return "https://api.whatsapp.com/send/?" + query.toString().replace(/\+/g, "%20");
}

export async function createWebProCheckout(
  session: WebSession,
  plan: WebProPlan,
  requestID: string,
  allowedHosts: readonly string[],
  signal?: AbortSignal,
  replaceOrderID?: string,
): Promise<WebProCheckout> {
  currentSession(session);
  if (
    !WEB_PRO_OFFERS.some((offer) => offer.id === plan.id) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestID) ||
    !allowedHosts.length ||
    !allowedHosts.every(checkoutHost)
  )
    invalid();
  if (
    replaceOrderID &&
    webProReturnOrder(`?order=${encodeURIComponent(replaceOrderID)}`) !== replaceOrderID
  )
    invalid();
  const result = record(
    await webRequest<unknown>("/v1/web-pro/checkout", {
      method: "POST",
      signal,
      body: JSON.stringify({
        plan_id: plan.id,
        request_id: requestID,
        ...(replaceOrderID ? { replace_order_id: replaceOrderID } : {}),
      }),
    }),
  );
  currentSession(session);
  if (
    typeof result.order_id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.order_id)
  )
    invalid();
  return {
    order_id: result.order_id,
    checkout_url: validateWebProCheckoutURL(result.checkout_url, allowedHosts),
  };
}

export function webProReturnOrder(search: string): string | null {
  const order = new URLSearchParams(search).get("order");
  return order && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order)
    ? order
    : null;
}

export function webProCanStartCheckout(
  hasReturnOrder: boolean,
  orderStatus: WebProOrder["status"] | null,
  orderNotFound = false,
  replacementAllowed = false,
  replacementAcknowledged = false,
): boolean {
  return (
    !hasReturnOrder ||
    orderNotFound ||
    orderStatus === "paid" ||
    orderStatus === "failed" ||
    (replacementAllowed && replacementAcknowledged)
  );
}

export async function getWebProOrder(
  session: WebSession,
  orderID: string,
  signal?: AbortSignal,
): Promise<WebProOrder> {
  currentSession(session);
  if (webProReturnOrder(`?order=${encodeURIComponent(orderID)}`) !== orderID) invalid();
  const value = record(await webRequest<unknown>(`/v1/web-pro/orders/${orderID}`, { signal }));
  currentSession(session);
  if (
    value.order_id !== orderID ||
    !["web_pro_monthly", "web_pro_yearly"].includes(String(value.plan_id)) ||
    !["creating", "pending", "paid", "failed", "expired"].includes(String(value.status)) ||
    !Number.isSafeInteger(value.amount_minor) ||
    (value.amount_minor as number) <= 0 ||
    value.currency !== "AFN" ||
    !(
      value.can_start_new_checkout === undefined ||
      typeof value.can_start_new_checkout === "boolean"
    ) ||
    !(value.checkout_url === undefined || typeof value.checkout_url === "string") ||
    typeof value.created_at !== "string" ||
    !Number.isFinite(Date.parse(value.created_at)) ||
    !(
      value.checkout_expires_at === null ||
      (typeof value.checkout_expires_at === "string" &&
        Number.isFinite(Date.parse(value.checkout_expires_at)))
    )
  )
    invalid();
  return { ...value, can_start_new_checkout: value.can_start_new_checkout === true } as WebProOrder;
}
