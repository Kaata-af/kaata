import { isRtlLanguage, type Lang } from "../../lib/language";
import { formatBillDate } from "../../lib/customer-dates";
import type { WebProPlan } from "../../lib/web-pro";
import { isKaataPaymentReference, type AdminProStatus } from "./admin-pro";
import type { BillingDocument } from "./admin-pro-invoices";
import { fmtDateTimeParts, reportingDay } from "./dates";
import { activationEnd } from "./gold-activation";

export type GoldDocument =
  | BillingDocument
  | { kind: "grant"; name: string; grantedAt: string; expiresAt: string };

type Recipient = NonNullable<AdminProStatus["gold_transfer_recipient"]>;

// Phone credit has its own price: 220 AFN for a month and 2,400 for a year.
const MOBILE_CREDIT_MINOR = { monthly: 22000, yearly: 240000 };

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
    due: "Due date",
    paidOn: "Payment date",
    voided: "Voided on",
    started: "Start date",
    through: "Access through",
    currentAccess: "Gold active until",
    plan: "Subscription",
    monthly: "Monthly",
    yearly: "Yearly",
    method: "Payment method",
    invoiceNumber: "Invoice number",
    reference: "Payment reference",
    methods: {
      cash: "Cash",
      bank_transfer: "Bank transfer",
      other: "Other",
      hesabpay: "HesabPay",
      hesabpay_transfer: "HesabPay transfer",
      atoma_pay: "Atoma Pay",
    },
    currency: "AFN",
    activated: {
      monthly: (end: string) =>
        `Payment received ✅ Your monthly Kaata Gold plan is active until ${end}.`,
      yearly: (end: string) =>
        `Payment received ✅ Your yearly Kaata Gold plan is active until ${end}.`,
    },
    received: "We’ve received your Kaata Gold payment ✅",
    thanks: "Thank you for choosing Kaata! We’re glad we can make your work a little easier. 💛🙏",
    help: "Need help, have a suggestion, or just curious about a feature? Reply here anytime.",
    access: (end: string) => `Kaata Gold is active on your account until ${end} ✅`,
    live: "We’ve activated Kaata Gold for you ✅",
    offer: { monthly: "Monthly Kaata Gold", yearly: "Yearly Kaata Gold" },
    period: (start: string, end: string) => `Your plan runs from ${start} to ${end}.`,
    termEnd: "Plan ends",
    instructions: "Please send the payment via HesabPay, Atoma Pay or Etisalat M-Hawala to",
    mobileCredit: (amount: string) =>
      `Paying with mobile credit instead? That is ${amount}, and you can send it to the same number too.`,
    followUp:
      "Check the recipient’s name before confirming, then send your receipt here. Thank you! 💛",
    contact: "Reply here for payment details or send your receipt if you’ve already paid.",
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
    due: "مهلت پرداخت",
    paidOn: "تاریخ پرداخت",
    voided: "تاریخ لغو",
    started: "تاریخ شروع",
    through: "اعتبار تا",
    currentAccess: "اعتبار گولد تا",
    plan: "اشتراک",
    monthly: "ماهانه",
    yearly: "سالانه",
    method: "روش پرداخت",
    invoiceNumber: "شمارهٔ بل",
    reference: "شمارهٔ پیگیری",
    methods: {
      cash: "نقدی",
      bank_transfer: "انتقال بانکی",
      other: "سایر",
      hesabpay: "حساب‌پی",
      hesabpay_transfer: "انتقال با حساب‌پی",
      atoma_pay: "اتوما پی",
    },
    currency: "افغانی",
    activated: {
      monthly: (end: string) =>
        `پرداخت شما را دریافت کردیم ✅ بستهٔ ماهانهٔ کاتا گولد شما تا ${end} فعال است.`,
      yearly: (end: string) =>
        `پرداخت شما را دریافت کردیم ✅ بستهٔ سالانهٔ کاتا گولد شما تا ${end} فعال است.`,
    },
    received: "پرداخت شما برای کاتا گولد را دریافت کردیم ✅",
    thanks: "تشکر که کاتا را انتخاب کردید! خوشحالیم که کارتان را کمی آسان‌تر می‌کنیم. 💛🙏",
    help: "اگر به کمک نیاز دارید، پیشنهادی دارید یا می‌خواهید دربارهٔ امکانات کاتا بیشتر بدانید، هر وقت خواستید همین‌جا پیام بفرستید.",
    access: (end: string) => `کاتا گولد تا ${end} برای شما فعال است ✅`,
    live: "کاتا گولد را برای‌تان فعال کردیم ✅",
    offer: { monthly: "بستهٔ ماهانهٔ کاتا گولد", yearly: "بستهٔ سالانهٔ کاتا گولد" },
    period: (start: string, end: string) => `دورهٔ اشتراک شما از ${start} تا ${end} است.`,
    termEnd: "پایان دورهٔ اشتراک",
    instructions:
      "لطفاً مبلغ بل را از طریق حساب‌پی، اتوما پی یا ام‌حوالهٔ اتصالات به این شماره بفرستید.",
    mobileCredit: (amount: string) =>
      `اگر با کریدیت موبایل پرداخت می‌کنید، ${amount} میشود. آنرا هم میتوانید به همین شماره بفرستین.`,
    followUp:
      "پیش از تأیید، نام گیرنده را بررسی کنید و پس از پرداخت، رسید را همین‌جا بفرستید. تشکر 💛",
    contact: "برای جزئیات پرداخت همین‌جا پیام بدهید. اگر پرداخت کرده‌اید، لطفاً رسید را بفرستید.",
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
    due: "د تادیې وروستۍ نېټه",
    paidOn: "د تادیې نېټه",
    voided: "د لغوه کېدو نېټه",
    started: "د پیل نېټه",
    through: "د لاسرسي وروستۍ نېټه",
    currentAccess: "ګولډ تر دې نېټې فعال دی",
    plan: "ګډون",
    monthly: "میاشتنی",
    yearly: "کلنی",
    method: "د تادیې طریقه",
    invoiceNumber: "د بېل شمېره",
    reference: "د تادیې شمېره",
    methods: {
      cash: "نغدي",
      bank_transfer: "بانکي لېږد",
      other: "نور",
      hesabpay: "حساب‌پي",
      hesabpay_transfer: "د حساب‌پي له لارې لېږد",
      atoma_pay: "اټوما پي",
    },
    currency: "افغانۍ",
    activated: {
      monthly: (end: string) =>
        `ستاسو پیسې مو ترلاسه کړې ✅ د کاټه ګولډ میاشتنی ګډون مو تر ${end} پورې فعال دی.`,
      yearly: (end: string) =>
        `ستاسو پیسې مو ترلاسه کړې ✅ د کاټه ګولډ کلنی ګډون مو تر ${end} پورې فعال دی.`,
    },
    received: "د کاټه ګولډ لپاره مو ستاسو پیسې ترلاسه کړې ✅",
    thanks: "مننه چې کاټه مو غوره کړه! خوښ یو چې ورځنی کار مو لږ اسانوو. 💛🙏",
    help: "که مرستې ته اړتیا لرئ، وړاندیز لرئ یا د کاټې د کومې اسانتیا په اړه پوښتنه لرئ، هر وخت همدلته راته پیغام راولېږئ.",
    access: (end: string) => `کاټه ګولډ ستاسو لپاره تر ${end} پورې فعال دی ✅`,
    live: "کاټه ګولډ مو درته فعال کړ ✅",
    offer: { monthly: "د کاټه ګولډ میاشتنی ګډون", yearly: "د کاټه ګولډ کلنی ګډون" },
    period: (start: string, end: string) => `ستاسو د ګډون موده له ${start} څخه تر ${end} پورې ده.`,
    termEnd: "د ګډون پای",
    instructions:
      "مهرباني وکړئ د بېل پیسې د حساب‌پي، اټوما پي یا د اتصالات ام‌حوالې له لارې دې شمېرې ته راولېږئ.",
    mobileCredit: (amount: string) =>
      `که د موبایل کریډیټ له لارې یې ورکوئ، ${amount} کېږي. هغه هم همدې شمېرې ته رالېږلی شئ.`,
    followUp:
      "له تایید مخکې د ترلاسه کوونکي نوم وګورئ او له تادیې وروسته رسید همدلته راولېږئ. مننه 💛",
    contact: "د تادیې د معلوماتو لپاره همدلته پیغام راولېږئ. که مو پیسې ورکړې وي، رسید یې راولېږئ.",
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

export type SlipContext = {
  // Paid documents describe one specific payment. An unpaid invoice can
  // independently show the account's current access, including a grant.
  paidExpiresAt?: string | null;
  currentAccessUntil?: string | null;
  activatedAt?: string;
  recipient?: Recipient;
  now?: number;
};

// Only customer-facing fields belong in the preview, printed copy or PNG.
export function goldSlip(
  data: GoldDocument,
  lang: Lang,
  { paidExpiresAt, currentAccessUntil, activatedAt, recipient, now = Date.now() }: SlipContext = {},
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
  const currentEnd = currentAccessUntil ? Date.parse(currentAccessUntil) : 0;
  const currentAccess =
    status === "unpaid" && currentAccessUntil && currentEnd > now ? date(currentAccessUntil) : null;
  // A short access grant and the period being invoiced can end on different
  // dates. Quote the same calendar term used when recording the transfer.
  const planEnd =
    currentAccess && activatedAt ? activationEnd(activatedAt, plan === "monthly" ? 1 : 12) : null;
  const period =
    planEnd && activatedAt && Date.parse(planEnd) > now
      ? { start: date(activatedAt), end: date(planEnd) }
      : null;
  const due = invoice?.due_on ? date(invoice.due_on) : null;
  const total = billingAmount(status === "void" ? 0 : line.amount_minor, lang);
  const details: Detail[] = [{ label: t.plan, value: t[plan] }];
  if (status === "paid" && through) details.push({ label: t.through, value: date(through) });
  if (period) {
    details.push({ label: t.termEnd, value: period.end });
  } else if (currentAccess) details.push({ label: t.currentAccess, value: currentAccess });
  if (due) details.push({ label: t.due, value: due });
  if (paidAt) details.push({ label: t.paidOn, value: date(paidAt) });
  if (payment) details.push({ label: t.method, value: t.methods[payment.method] });
  const linkedInvoice = data.kind === "receipt" ? data.receipt.linked_invoice_number : undefined;
  if (linkedInvoice) details.push({ label: t.invoiceNumber, value: linkedInvoice, code: true });
  if (
    payment?.reference &&
    payment.reference !== linkedInvoice &&
    !isKaataPaymentReference(payment.reference)
  )
    details.push({ label: t.reference, value: payment.reference, code: true });
  if (invoice?.voided_at) {
    details.push({ label: t.original, value: billingAmount(line.amount_minor, lang) });
    details.push({ label: t.voided, value: date(invoice.voided_at) });
  }

  const end = through ? Date.parse(through) : 0;
  const active = status === "paid" && paidExpiresAt !== null && end > now;
  let message: string;
  if (status === "void") message = t.cancelled;
  else if (status === "unpaid") {
    const summary = [`${t.offer[plan]} · ${total}`, due && `${t.due} · ${due}`]
      .filter(Boolean)
      .join("\n");
    message = [
      period
        ? [t.live, t.period(period.start, period.end)].join("\n")
        : currentAccess && t.access(currentAccess),
      summary,
      recipient
        ? [t.instructions, (dir === "rtl" ? "\u200e" : "") + recipient.phone, recipient.name].join(
            "\n",
          )
        : t.contact,
      recipient && t.mobileCredit(billingAmount(MOBILE_CREDIT_MINOR[plan], lang)),
      recipient && t.followUp,
    ]
      .filter(Boolean)
      .join("\n\n");
  } else
    message = [
      active && through ? t.activated[plan](date(through)) : t.received,
      t.thanks,
      t.help,
    ].join("\n\n");

  return {
    lang,
    dir,
    title: t[data.kind],
    number: data.kind === "invoice" ? data.invoice.invoice_number : data.receipt.receipt_number,
    status: t[status],
    totalLabel: status === "paid" ? t.amountPaid : t.amountDue,
    total,
    customerLabel: invoice ? t.billTo : t.from,
    name: doc.bill_to_name,
    email: doc.bill_to_email,
    details,
    message,
    messageExpiresAt:
      period && planEnd
        ? Math.min(currentEnd, Date.parse(planEnd))
        : currentAccess
          ? currentEnd
          : active
            ? end
            : undefined,
  };
}
