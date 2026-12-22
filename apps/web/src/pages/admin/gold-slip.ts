import { isRtlLanguage, type Lang } from "../../lib/language";
import { formatBillDate } from "../../lib/customer-dates";
import type { WebProPlan } from "../../lib/web-pro";
import type { BillingDocument } from "./admin-pro-invoices";
import { fmtDateTimeParts, reportingDay } from "./dates";

export type GoldDocument =
  | BillingDocument
  | { kind: "grant"; name: string; grantedAt: string; expiresAt: string };

const copy = {
  en: {
    invoice: "Kaata Gold invoice",
    receipt: "Kaata Gold payment receipt",
    grant: "Kaata Gold access",
    paid: "Paid",
    unpaid: "Unpaid",
    void: "Void",
    complimentary: "Complimentary",
    amountPaid: "Amount paid",
    amountDue: "Amount due",
    original: "Original amount",
    billTo: "Bill to",
    from: "Received from",
    customer: "Customer",
    issued: "Issued",
    due: "Due date",
    paidOn: "Payment date",
    voided: "Voided on",
    started: "Start date",
    through: "Access through",
    afterPayment: "Set after payment",
    plan: "Subscription",
    monthly: "Monthly",
    yearly: "Yearly",
    method: "Payment method",
    reference: "Payment reference",
    methods: { cash: "Cash", bank_transfer: "Bank transfer", other: "Other", hesabpay: "HesabPay" },
    currency: "AFN",
    activated: {
      monthly: "Your monthly Kaata Gold subscription is active ✅",
      yearly: "Your yearly Kaata Gold subscription is active ✅",
    },
    received: "We’ve received your Kaata Gold payment ✅",
    thanks: "Thank you for choosing Kaata! We’re glad we can make your work a little easier. 💛🙏",
    help: "Need help, have a suggestion, or just curious about a feature? Reply here anytime.",
    open: {
      monthly: "Here’s your invoice for the monthly Kaata Gold plan.",
      yearly: "Here’s your invoice for the yearly Kaata Gold plan.",
    },
    questions: "If you have any questions about payment, just reply here.",
    cancelled: "This Kaata Gold invoice has been cancelled. No payment is needed.",
    gift: (end: string) => `Your complimentary Kaata Gold access is active through ${end} ✅`,
  },
  fa: {
    invoice: "بل کاتا گولد",
    receipt: "رسید پرداخت کاتا گولد",
    grant: "دسترسی به کاتا گولد",
    paid: "پرداخت‌شده",
    unpaid: "پرداخت‌نشده",
    void: "لغوشده",
    complimentary: "رایگان",
    amountPaid: "مبلغ پرداخت‌شده",
    amountDue: "مبلغ قابل پرداخت",
    original: "مبلغ اصلی",
    billTo: "مشتری",
    from: "پرداخت‌کننده",
    customer: "مشتری",
    issued: "تاریخ صدور",
    due: "مهلت پرداخت",
    paidOn: "تاریخ پرداخت",
    voided: "تاریخ لغو",
    started: "تاریخ شروع",
    through: "اعتبار تا",
    afterPayment: "پس از پرداخت تعیین می‌شود",
    plan: "اشتراک",
    monthly: "ماهانه",
    yearly: "سالانه",
    method: "روش پرداخت",
    reference: "شمارهٔ پیگیری",
    methods: { cash: "نقدی", bank_transfer: "انتقال بانکی", other: "سایر", hesabpay: "حساب‌پی" },
    currency: "افغانی",
    activated: {
      monthly: "اشتراک ماهانهٔ کاتا گولد شما فعال شد ✅",
      yearly: "اشتراک سالانهٔ کاتا گولد شما فعال شد ✅",
    },
    received: "پرداخت شما برای کاتا گولد را دریافت کردیم ✅",
    thanks: "تشکر که کاتا را انتخاب کردید! خوشحالیم که کارتان را کمی آسان‌تر می‌کنیم. 💛🙏",
    help: "اگر به کمک نیاز دارید، پیشنهادی دارید یا می‌خواهید دربارهٔ امکانات کاتا بیشتر بدانید، هر وقت خواستید همین‌جا پیام بفرستید.",
    open: {
      monthly: "این بل اشتراک ماهانهٔ کاتا گولد شماست.",
      yearly: "این بل اشتراک سالانهٔ کاتا گولد شماست.",
    },
    questions: "اگر دربارهٔ پرداخت سوالی دارید، همین‌جا پیام بفرستید.",
    cancelled: "این بل کاتا گولد لغو شده است. نیازی به پرداخت آن نیست.",
    gift: (end: string) => `دسترسی رایگان شما به کاتا گولد تا ${end} فعال است ✅`,
  },
  ps: {
    invoice: "د کاټه ګولډ بېل",
    receipt: "د کاټه ګولډ د تادیې رسید",
    grant: "کاټه ګولډ ته لاسرسی",
    paid: "تادیه شوی",
    unpaid: "تادیه شوی نه دی",
    void: "لغوه شوی",
    complimentary: "وړیا",
    amountPaid: "ورکړل شوې پیسې",
    amountDue: "پاتې پیسې",
    original: "اصلي مبلغ",
    billTo: "پېرودونکی",
    from: "پیسې ورکوونکی",
    customer: "پېرودونکی",
    issued: "د صادرېدو نېټه",
    due: "د تادیې وروستۍ نېټه",
    paidOn: "د تادیې نېټه",
    voided: "د لغوه کېدو نېټه",
    started: "د پیل نېټه",
    through: "د لاسرسي وروستۍ نېټه",
    afterPayment: "له تادیې وروسته ټاکل کېږي",
    plan: "ګډون",
    monthly: "میاشتنی",
    yearly: "کلنی",
    method: "د تادیې طریقه",
    reference: "د تادیې شمېره",
    methods: { cash: "نغدي", bank_transfer: "بانکي لېږد", other: "نور", hesabpay: "حساب‌پي" },
    currency: "افغانۍ",
    activated: {
      monthly: "ستاسو د کاټه ګولډ میاشتنی ګډون فعال شو ✅",
      yearly: "ستاسو د کاټه ګولډ کلنی ګډون فعال شو ✅",
    },
    received: "د کاټه ګولډ لپاره مو ستاسو پیسې ترلاسه کړې ✅",
    thanks: "مننه چې کاټه مو غوره کړه! خوښ یو چې ورځنی کار مو لږ اسانوو. 💛🙏",
    help: "که مرستې ته اړتیا لرئ، وړاندیز لرئ یا د کاټې د کومې اسانتیا په اړه پوښتنه لرئ، هر وخت همدلته راته پیغام راولېږئ.",
    open: {
      monthly: "دا ستاسو د کاټه ګولډ د میاشتني ګډون بېل دی.",
      yearly: "دا ستاسو د کاټه ګولډ د کلني ګډون بېل دی.",
    },
    questions: "که د تادیې په اړه پوښتنه لرئ، همدلته راته پیغام راولېږئ.",
    cancelled: "د کاټه ګولډ دا بېل لغوه شوی دی. د دې بېل پیسو ورکولو ته اړتیا نشته.",
    gift: (end: string) => `کاټه ګولډ ته ستاسو وړیا لاسرسی تر ${end} پورې فعال دی ✅`,
  },
};

export const billingMethod = copy.en.methods;
const latinAmount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const localAmount = new Intl.NumberFormat("fa-AF", {
  maximumFractionDigits: 2,
  numberingSystem: "arabext",
});

export function billingDateLabel(date: string, lang: Lang = "en") {
  if (lang === "en") return fmtDateTimeParts(date).date;
  // formatBillDate reads local calendar fields. Give it the Kabul civil date
  // and Kaata's full month names even when the browser lacks Pashto ICU data.
  return formatBillDate(Date.parse(reportingDay(date) + "T12:00:00"), lang, "gregorian");
}

export function billingAmount(minor: number, lang: Lang = "en") {
  const number = (lang === "en" ? latinAmount : localAmount).format(minor / 100);
  return number + " " + copy[lang].currency;
}

export function billingPlan(id: WebProPlan["id"]) {
  return id === "web_pro_monthly" ? copy.en.monthly : copy.en.yearly;
}

type Detail = { label: string; value: string; code?: boolean };

export type GoldSlip = {
  lang: Lang;
  dir: "ltr" | "rtl";
  title: string;
  number: string;
  status: string;
  totalLabel: string;
  total: string;
  customerLabel: string;
  name: string;
  email: string;
  details: Detail[];
  message: string;
  messageExpiresAt?: number;
};

// Only customer-facing fields belong in the preview, printed copy or PNG.
export function goldSlip(
  data: GoldDocument,
  lang: Lang,
  paidExpiresAt?: string | null,
  now = Date.now(),
): GoldSlip {
  const t = copy[lang];
  const dir = isRtlLanguage(lang) ? "rtl" : "ltr";
  const date = (value: string) => billingDateLabel(value, lang);
  if (data.kind === "grant") {
    const end = date(data.expiresAt);
    return {
      lang,
      dir,
      title: t.grant,
      number: "",
      status: t.complimentary,
      totalLabel: t.through,
      total: end,
      customerLabel: t.customer,
      name: data.name,
      email: "",
      details: [{ label: t.started, value: date(data.grantedAt) }],
      message: [t.gift(end), t.help].join("\n\n"),
      messageExpiresAt: Date.parse(data.expiresAt),
    };
  }

  const invoice = data.kind === "invoice" ? data.invoice : null;
  const doc = data.kind === "invoice" ? data.invoice : data.receipt;
  const payment = data.kind === "receipt" ? data.receipt.payment : null;
  const line = data.kind === "invoice" ? data.invoice : data.receipt.payment;
  const plan = line.plan_id === "web_pro_monthly" ? "monthly" : "yearly";
  const status = invoice?.status ?? "paid";
  const paidAt = invoice?.paid_at ?? payment?.recorded_at;
  // The original paid term stays on reprints, even after another renewal.
  const through = line.subscription_expires_at ?? paidExpiresAt;
  const details: Detail[] = [{ label: t.plan, value: t[plan] }];
  if (status === "paid" && through) details.push({ label: t.through, value: date(through) });
  if (status === "unpaid") details.push({ label: t.through, value: t.afterPayment });
  details.push({ label: t.issued, value: date(doc.issued_at) });
  if (invoice?.due_on) details.push({ label: t.due, value: date(invoice.due_on) });
  if (paidAt) details.push({ label: t.paidOn, value: date(paidAt) });
  if (payment) details.push({ label: t.method, value: t.methods[payment.method] });
  if (payment?.reference)
    details.push({ label: t.reference, value: payment.reference, code: true });
  if (invoice?.voided_at) {
    details.push({ label: t.original, value: billingAmount(line.amount_minor, lang) });
    details.push({ label: t.voided, value: date(invoice.voided_at) });
  }

  const expires = paidExpiresAt === undefined ? line.subscription_expires_at : paidExpiresAt;
  const end = expires ? Date.parse(expires) : 0;
  const active = status === "paid" && end > now;
  let message: string;
  if (status === "void") message = t.cancelled;
  else if (status === "unpaid") message = [t.open[plan], t.questions].join("\n\n");
  else message = [active ? t.activated[plan] : t.received, t.thanks, t.help].join("\n\n");

  return {
    lang,
    dir,
    title: t[data.kind],
    number: data.kind === "invoice" ? data.invoice.invoice_number : data.receipt.receipt_number,
    status: t[status],
    totalLabel: status === "paid" ? t.amountPaid : t.amountDue,
    total: billingAmount(status === "void" ? 0 : line.amount_minor, lang),
    customerLabel: invoice ? t.billTo : t.from,
    name: doc.bill_to_name,
    email: doc.bill_to_email,
    details,
    message,
    messageExpiresAt: active ? end : undefined,
  };
}
