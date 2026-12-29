import {
  getWebSession,
  isSameWebSession,
  webPublicRequest,
  webRequest,
  WebApiError,
  type WebSession,
} from "./web-auth";
import type { Lang } from "./i18n";
import { WHATSAPP_CONTACT_URL } from "../env";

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
  // The server decides when a payment page can no longer be used.
  can_start_new_checkout: boolean;
};
export type WebProCheckout = WebProOrder & { checkout_url: string };

// Display-only offers. Confirm the current plan and price with the API before a payment.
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
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const orderID = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const orderStatuses = ["creating", "pending", "paid", "failed", "expired"];
function timestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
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
  if (value.subscription_expires_at !== null && !timestamp(value.subscription_expires_at))
    invalid();
  if (value.status === "active" && value.subscription_expires_at === null) invalid();
  if (value.paid_expires_at != null && !timestamp(value.paid_expires_at)) invalid();
  if (value.pending_order_id != null && !orderID(value.pending_order_id)) invalid();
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

function parseWebProOrder(input: unknown): WebProOrder {
  const value = record(input);
  if (
    !orderID(value.order_id) ||
    !["web_pro_monthly", "web_pro_yearly"].includes(String(value.plan_id)) ||
    !orderStatuses.includes(String(value.status)) ||
    !Number.isSafeInteger(value.amount_minor) ||
    (value.amount_minor as number) <= 0 ||
    value.currency !== "AFN" ||
    !["undefined", "boolean"].includes(typeof value.can_start_new_checkout) ||
    !["undefined", "string"].includes(typeof value.checkout_url) ||
    !timestamp(value.created_at) ||
    !(value.checkout_expires_at === null || timestamp(value.checkout_expires_at))
  )
    invalid();
  return {
    order_id: value.order_id,
    plan_id: value.plan_id as WebProOrder["plan_id"],
    status: value.status as WebProOrder["status"],
    amount_minor: value.amount_minor as number,
    currency: value.currency,
    created_at: value.created_at,
    checkout_expires_at: value.checkout_expires_at,
    checkout_url: value.checkout_url as string | undefined,
    can_start_new_checkout: value.can_start_new_checkout === true,
  };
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

// The customer agreed to one price, as a purchase or as a renewal. Neither may
// change under them: a payment confirmed elsewhere or a new price ends the choice.
export function selectedWebProPlan(
  offers: readonly WebProPlan[],
  selected: WebProSelection | undefined,
  active: boolean,
) {
  if (!selected || selected.renewal !== active) return;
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

const currencyName = { en: "AFN", fa: "افغانی", ps: "افغانۍ" };
export function webProPrice(minor: number, lang: Lang) {
  return `${webProAmount(minor, lang)} ${currencyName[lang]}`;
}
/** The same price on a public page. Those have English digits in every language. */
export function publicProPrice(minor: number, lang: Lang) {
  return `${webProAmount(minor, "en")} ${currencyName[lang]}`;
}

// What a year costs next to twelve single months. Whole months are easier to
// picture than a sum: "12 months for the price of 10".
export function webProYearOffer(plans: readonly WebProPlan[]) {
  const month = plans.find((plan) => plan.duration_months === 1);
  const year = plans.find((plan) => plan.duration_months === 12);
  if (!month || !year || year.amount_minor >= month.amount_minor * 12) return null;
  return {
    perMonth: Math.round(year.amount_minor / 1200) * 100,
    saved: month.amount_minor * 12 - year.amount_minor,
    monthsPaid:
      year.amount_minor % month.amount_minor ? null : year.amount_minor / month.amount_minor,
  };
}

// The same calendar rule as the server: paid time is added to paid time, and a
// long month is cut short. A gift runs out beside it.
export function webProPaidUntil(status: WebProStatus, plan: WebProPlan, now = Date.now()): number {
  const paid = Date.parse(status.paid_expires_at ?? "");
  const start = new Date(paid > now ? paid : now);
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() + plan.duration_months);
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(day, last));
  return start.getTime();
}

// Gold that was given, not paid for. A payment counts from today, so its days
// overlap the gift.
export function webProGiftUntil(status: WebProStatus | null, now = Date.now()): number | null {
  const until = Date.parse(status?.subscription_expires_at ?? "");
  const paid = Date.parse(status?.paid_expires_at ?? "");
  if (!status || status.paid_expires_at === undefined || status.active_store) return null;
  return until > now && !(paid >= until) ? until : null;
}

// Kaata's own number answers when the sales contact cannot be read.
const contactPhone = "+" + (WHATSAPP_CONTACT_URL.match(/\d{7,15}/)?.[0] ?? "93781696644");
export const WEB_PRO_CONTACT = contactPhone;

export type WebProSalesContact = {
  destination: "website" | "whatsapp" | "telegram";
  whatsapp_e164: string;
  telegram_username: string;
  message: string;
  monthly_message: string;
  yearly_message: string;
  help_message: string;
};
export type WebProChatDraft =
  | { channel: "whatsapp"; phone: string; text: string }
  | { channel: "telegram"; href: string; text: string };

export const DEFAULT_WEB_PRO_SALES_CONTACT: WebProSalesContact = {
  destination: "website",
  whatsapp_e164: WEB_PRO_CONTACT,
  telegram_username: "",
  message: "",
  monthly_message: "",
  yearly_message: "",
  help_message: "",
};

function salesContactMessage(value: unknown) {
  if (value === undefined) return "";
  if (
    typeof value !== "string" ||
    Array.from(value).length > 500 ||
    /[\p{Surrogate}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/u.test(value)
  )
    invalid();
  return value.trim();
}

export async function getWebProSalesContact(signal?: AbortSignal): Promise<WebProSalesContact> {
  const contact = record(await webPublicRequest<unknown>("/v1/pro/sales-contact", { signal }));
  const destination = contact.destination === undefined ? "website" : contact.destination;
  const telegram = contact.telegram_username === undefined ? "" : contact.telegram_username;
  if (
    typeof contact.whatsapp_e164 !== "string" ||
    !/^\+[1-9][0-9]{7,14}$/.test(contact.whatsapp_e164) ||
    (destination !== "website" && destination !== "whatsapp" && destination !== "telegram") ||
    typeof telegram !== "string" ||
    ((telegram || destination === "telegram") && !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(telegram))
  )
    invalid();
  return {
    destination,
    whatsapp_e164: contact.whatsapp_e164,
    telegram_username: telegram,
    message: salesContactMessage(contact.message),
    monthly_message: salesContactMessage(contact.monthly_message),
    yearly_message: salesContactMessage(contact.yearly_message),
    help_message: salesContactMessage(contact.help_message),
  };
}

function webProChatDraft(contact: WebProSalesContact, text: string): WebProChatDraft {
  if (contact.destination === "telegram")
    return {
      channel: "telegram",
      href: `https://t.me/${contact.telegram_username}?text=${encodeURIComponent(text)}`,
      text,
    };
  return { channel: "whatsapp", phone: contact.whatsapp_e164, text };
}

// The account ID from the settings, or the first part of the internal one until
// the profile has been read. The admin search finds the account by either, so
// nobody has to ask for an email address first. It opens nothing by itself.
export function webProAccountCode({ account_id, user }: Pick<WebSession, "account_id" | "user">) {
  return user.number ?? account_id.slice(0, 8);
}
const accountLine = {
  en: "My account ID: ",
  fa: "کد حساب من: ",
  ps: "زما د حساب کوډ: ",
};
export const webProAccountLine = (code: string, lang: Lang) => accountLine[lang] + code;

export function webProSalesDraft(
  contact: WebProSalesContact,
  plan: WebProPlan,
  active: boolean,
  lang: Lang,
  code: string,
): WebProChatDraft {
  const amount = webProAmount(plan.amount_minor, lang);
  const yearly = plan.duration_months === 12;
  const message = (yearly ? contact.yearly_message : contact.monthly_message) || contact.message;
  let greeting: string;
  let details: string;
  if (lang === "fa") {
    const term = yearly ? "۱ سال" : "۱ ماه";
    greeting = `سلام، می‌خواهم کاتا گولد را برای ${term} به قیمت ${amount} افغانی ${active ? "تمدید کنم" : "بگیرم"}. لطفاً بگویید چطور پرداخت کنم.`;
    details = `${active ? "تمدید" : "خرید"} کاتا گولد · ${term} · ${amount} افغانی`;
  } else if (lang === "ps") {
    const term = yearly ? "۱ کال" : "۱ میاشتې";
    greeting = `سلام، غواړم کاټه ګولډ د ${term} لپاره په ${amount} افغانیو ${active ? "نوی کړم" : "واخلم"}. مهرباني وکړئ ووایاست چې پیسې څنګه ورکړم.`;
    details = `د کاټه ګولډ ${active ? "نوی کول" : "پېرود"} · ${term} · ${amount} افغانۍ`;
  } else {
    const term = yearly ? "1 year" : "1 month";
    greeting = `Hi, I’d like to ${active ? "renew" : "get"} Kaata Gold for ${term} at ${amount} AFN. Please tell me how to pay.`;
    details = `Kaata Gold ${active ? "renewal" : "purchase"} · ${term} · ${amount} AFN`;
  }
  return webProChatDraft(
    contact,
    [message ? `${message}\n${details}` : greeting, webProAccountLine(code, lang)].join("\n"),
  );
}

export function webProPaymentHelpDraft(
  contact: WebProSalesContact,
  lang: Lang,
  code: string,
  order?: Pick<WebProOrder, "order_id" | "amount_minor"> | null,
): WebProChatDraft {
  const amount = order ? ` (${webProPrice(order.amount_minor, lang)})` : "";
  const greeting = {
    en: `Hi, I paid for Kaata Gold${amount}, but it is not active yet. Please check my payment.`,
    fa: `سلام، پول کاتا گولد${amount} را پرداخت کردم، اما هنوز فعال نشده است. لطفاً پرداخت مرا بررسی کنید.`,
    ps: `سلام، د کاټه ګولډ پیسې${amount} مې ورکړې، خو لا فعال شوی نه دی. مهرباني وکړئ زما تادیه وګورئ.`,
  }[lang];
  const lines = [contact.help_message || greeting, webProAccountLine(code, lang)];
  if (order && orderID(order.order_id)) lines.push(order.order_id);
  return webProChatDraft(contact, lines.join("\n"));
}

export function webProSupportDraft(contact: WebProSalesContact, lang: Lang, code: string) {
  const greeting = {
    en: "Hi, I need help with Kaata Gold.",
    fa: "سلام، دربارهٔ کاتا گولد به راهنمایی نیاز دارم.",
    ps: "سلام، د کاټه ګولډ په اړه مرستې ته اړتیا لرم.",
  }[lang];
  return webProChatDraft(
    contact,
    [contact.help_message || greeting, webProAccountLine(code, lang)].join("\n"),
  );
}

export function webProReturnOrder(search: string): string | null {
  const order = new URLSearchParams(search).get("order");
  return orderID(order) ? order : null;
}

// HesabPay sends a cancelled payment back with this mark. It only chooses the
// first words on the page. The server alone knows whether an order was paid.
export function webProReturnUnpaid(search: string): boolean {
  return new URLSearchParams(search).get("unpaid") === "1";
}

// A period can be sent as a link: /app/subscription?plan=month
export type WebProTerm = "month" | "year";
export const WEB_PRO_TERMS = { month: 1, year: 12 } as const;
export function webProLinkTerm(search: string): WebProTerm | null {
  const terms = new URLSearchParams(search).getAll("plan");
  return terms.length === 1 && (terms[0] === "month" || terms[0] === "year") ? terms[0] : null;
}

// open: its payment page still works. unopened: HesabPay never gave a page, so
// nothing was paid. ended: the page has closed, but a payment that was made
// there can still arrive.
export function webProOrderState(
  order: WebProOrder,
  allowedHosts: readonly string[],
): "paid" | "failed" | "open" | "unopened" | "ended" {
  if (order.status === "paid" || order.status === "failed") return order.status;
  if (order.can_start_new_checkout || order.status === "expired" || !allowedHosts.length)
    return "ended";
  try {
    validateWebProCheckoutURL(order.checkout_url, allowedHosts);
    return "open";
  } catch {
    return "unopened";
  }
}

// What the pay button does while an earlier order is unsettled. Nobody is sent
// to a second payment without saying that the first one took no money.
export type WebProPayStep =
  | { kind: "new"; replaces?: string }
  | { kind: "open"; url: string }
  | { kind: "ask" };
export function webProPayStep(
  pending: WebProOrder | null,
  plan: WebProPlan,
  allowedHosts: readonly string[],
  notCharged: boolean,
): WebProPayStep {
  if (!pending) return { kind: "new" };
  const state = webProOrderState(pending, allowedHosts);
  if (state === "paid" || state === "failed") return { kind: "new" };
  if (state === "open" && pending.plan_id === plan.id && pending.amount_minor === plan.amount_minor)
    return { kind: "open", url: pending.checkout_url! };
  if (state === "ended" && !notCharged) return { kind: "ask" };
  return { kind: "new", replaces: pending.order_id };
}

export async function getWebProOrder(
  session: WebSession,
  id: string,
  signal?: AbortSignal,
): Promise<WebProOrder> {
  currentSession(session);
  if (!orderID(id)) invalid();
  const order = parseWebProOrder(await webRequest<unknown>(`/v1/web-pro/orders/${id}`, { signal }));
  currentSession(session);
  if (order.order_id !== id) invalid();
  return order;
}

// The page asks for one period at one price. A payment page for anything else
// must not open.
export async function startWebProCheckout(
  session: WebSession,
  plan: WebProPlan,
  requestID: string,
  allowedHosts: readonly string[],
  replaces?: string,
  signal?: AbortSignal,
): Promise<WebProCheckout> {
  currentSession(session);
  if (!orderID(requestID) || (replaces !== undefined && !orderID(replaces))) invalid();
  const order = parseWebProOrder(
    await webRequest<unknown>("/v1/web-pro/checkout", {
      method: "POST",
      signal,
      body: JSON.stringify({
        plan_id: plan.id,
        request_id: requestID,
        ...(replaces ? { replace_order_id: replaces } : {}),
      }),
    }),
  );
  currentSession(session);
  if (
    order.status !== "pending" ||
    order.plan_id !== plan.id ||
    order.amount_minor !== plan.amount_minor
  )
    invalid();
  return { ...order, checkout_url: validateWebProCheckoutURL(order.checkout_url, allowedHosts) };
}
