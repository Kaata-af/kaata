import { isRtlLanguage, type Lang } from "../../lib/language";
import { formatBillDate } from "../../lib/customer-dates";
import type { WebProPlan } from "../../lib/web-pro";
import { isKaataPaymentReference, type AdminProStatus } from "./admin-pro";
import type { BillingDocument } from "./admin-pro-invoices";
import { fmtDateTimeParts, reportingDay } from "./dates";
import { activationEnd } from "./gold-activation";
import { messageAmount, messageDay, messageNumber, mobileCreditPrice, WAYS_TO_PAY } from "./messages";

export type GoldDocument =
  | BillingDocument
  | { kind: "grant"; name: string; grantedAt: string; expiresAt: string };

type Recipient = NonNullable<AdminProStatus["gold_transfer_recipient"]>;

const copy = {
  en: {
    invoice: "Kaata Gold invoice",
    receipt: "Kaata Gold payment receipt",
    grant: "Kaata Gold access",
    paid: "Paid",
    unpaid: "Not paid yet",
    void: "Cancelled",
    complimentary: "Complimentary",
    amountPaid: "Amount paid",
    amountDue: "Amount due",
    original: "Original amount",
    billTo: "Bill to",
    from: "Received from",
    customer: "Customer",
    due: "Due date",
    paidOn: "Payment date",
    voided: "Cancelled on",
    started: "Start date",
    through: "Access through",
    currentAccess: "Gold active until",
    plan: "Subscription",
    monthly: "Monthly",
    yearly: "Yearly",
    method: "Payment method",
    invoiceNumber: "Invoice number",
    receiptNumber: "Receipt number",
    reference: "Payment reference",
    methods: {
      cash: "Cash",
      bank_transfer: "Bank transfer",
      other: "Other",
      hesabpay: "HesabPay",
      hesabpay_transfer: "HesabPay transfer",
      atoma_pay: "Atoma Pay",
      me2u: "Me2U",
    },
    currency: "AFN",
    planLabel: "Plan",
    price: "Price",
    starts: "From",
    ends: "Until",
    how: "How to pay",
    methodsOffered: WAYS_TO_PAY.en,
    sendTo: "Send to",
    recipient: "Recipient",
    credit: "Mobile credit",
    sameNumber: "You can send mobile credit to the same number.",
    received: "We’ve received your Kaata Gold payment ✅",
    thanks: "Thank you for choosing Kaata! We’re glad we can make your work a little easier. 💛🙏",
    help: "Need help, have a suggestion, or just curious about a feature? Reply here anytime.",
    live: "We’ve activated Kaata Gold for you ✅",
    offer: { monthly: "Monthly Kaata Gold", yearly: "Yearly Kaata Gold" },
    termEnd: "Plan ends",
    followUp:
      "Check the recipient’s name before confirming, then send your receipt here. For a hawala, also send the exchange shop’s name and number and the hawala number. Thank you! 💛",
    contact: "Reply here for payment details or send your receipt if you’ve already paid.",
    cancelled: "This Kaata Gold invoice has been cancelled. No payment is needed.",
    gift: "Your complimentary Kaata Gold access is active ✅",
  },
  fa: {
    invoice: "بل کاتا گولد",
    receipt: "رسید پرداخت کاتا گولد",
    grant: "دسترسی به کاتا گولد",
    paid: "پرداخت‌شده",
    unpaid: "هنوز پرداخت نشده",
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
    receiptNumber: "شمارهٔ رسید",
    reference: "شمارهٔ پیگیری",
    methods: {
      cash: "نقدی",
      bank_transfer: "انتقال بانکی",
      other: "سایر",
      hesabpay: "حساب‌پی",
      hesabpay_transfer: "انتقال با حساب‌پی",
      atoma_pay: "اتوما پی",
      me2u: "Me2U",
    },
    currency: "افغانی",
    planLabel: "بسته",
    price: "قیمت",
    starts: "از",
    ends: "تا",
    how: "روش پرداخت",
    methodsOffered: WAYS_TO_PAY.fa,
    sendTo: "شمارهٔ گیرنده",
    recipient: "نام گیرنده",
    credit: "کریدیت موبایل",
    sameNumber: "کریدیت را هم می‌توانید به همین شماره بفرستید.",
    received: "پرداخت شما برای کاتا گولد را دریافت کردیم ✅",
    thanks: "تشکر که کاتا را انتخاب کردید! خوشحالیم که کارتان را کمی آسان‌تر می‌کنیم. 💛🙏",
    help: "اگر به کمک نیاز دارید، پیشنهادی دارید یا می‌خواهید دربارهٔ امکانات کاتا بیشتر بدانید، هر وقت خواستید همین‌جا پیام بفرستید.",
    live: "کاتا گولد را برای‌تان فعال کردیم ✅",
    offer: { monthly: "کاتا گولد (ماهانه)", yearly: "کاتا گولد (سالانه)" },
    termEnd: "پایان دورهٔ اشتراک",
    followUp:
      "پیش از تأیید، نام گیرنده را بررسی کنید و پس از پرداخت، رسید را همین‌جا بفرستید. برای حواله، نام و شمارهٔ صرافی و نمبر حواله را هم بفرستید. تشکر 💛",
    contact: "برای جزئیات پرداخت همین‌جا پیام بدهید. اگر پرداخت کرده‌اید، لطفاً رسید را بفرستید.",
    cancelled: "این بل کاتا گولد لغو شده است. نیازی به پرداخت آن نیست.",
    gift: "دسترسی رایگان شما به کاتا گولد فعال است ✅",
  },
  ps: {
    invoice: "د کاټه ګولډ بېل",
    receipt: "د کاټه ګولډ د تادیې رسید",
    grant: "کاټه ګولډ ته لاسرسی",
    paid: "تادیه شوی",
    unpaid: "لا تادیه شوی نه دی",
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
    receiptNumber: "د رسید شمېره",
    reference: "د تادیې شمېره",
    methods: {
      cash: "نغدي",
      bank_transfer: "بانکي لېږد",
      other: "نور",
      hesabpay: "حساب‌پي",
      hesabpay_transfer: "د حساب‌پي له لارې لېږد",
      atoma_pay: "اټوما پي",
      me2u: "Me2U",
    },
    currency: "افغانۍ",
    planLabel: "ګډون",
    price: "بیه",
    starts: "پیل",
    ends: "پای",
    how: "د پیسو ورکولو لارې",
    methodsOffered: WAYS_TO_PAY.ps,
    sendTo: "د ترلاسه کوونکي شمېره",
    recipient: "د ترلاسه کوونکي نوم",
    credit: "د موبایل کریډیټ",
    sameNumber: "د موبایل کریډیټ هم همدې شمېرې ته رالېږلی شئ.",
    received: "د کاټه ګولډ لپاره مو ستاسو پیسې ترلاسه کړې ✅",
    thanks: "مننه چې کاټه مو غوره کړه! خوښ یو چې ورځنی کار مو لږ اسانوو. 💛🙏",
    help: "که مرستې ته اړتیا لرئ، وړاندیز لرئ یا د کاټې د کومې اسانتیا په اړه پوښتنه لرئ، هر وخت همدلته راته پیغام راولېږئ.",
    live: "کاټه ګولډ مو درته فعال کړ ✅",
    offer: { monthly: "کاټه ګولډ (میاشتنی)", yearly: "کاټه ګولډ (کلنی)" },
    termEnd: "د ګډون پای",
    followUp:
      "له تایید مخکې د ترلاسه کوونکي نوم وګورئ او له تادیې وروسته رسید همدلته راولېږئ. د حوالې لپاره د صرافۍ نوم، شمېره او د حوالې نمبر هم راولېږئ. مننه 💛",
    contact: "د تادیې د معلوماتو لپاره همدلته پیغام راولېږئ. که مو پیسې ورکړې وي، رسید یې راولېږئ.",
    cancelled: "د کاټه ګولډ دا بېل لغوه شوی دی. د دې بېل پیسو ورکولو ته اړتیا نشته.",
    gift: "کاټه ګولډ ته ستاسو وړیا لاسرسی فعال دی ✅",
  },
};

export const billingMethod = copy.en.methods;
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

// The payment status in one glance: green paid, amber not paid yet, gray
// cancelled. The sheet, its picture and the invoice list all read them here.
export const SLIP_TONES = {
  paid: { surface: "#f0fdf4", border: "#b9f8cf", mark: "#00a63e", text: "#016630" },
  unpaid: { surface: "#fffbeb", border: "#fde68a", mark: "#d97706", text: "#92400e" },
  void: { surface: "#f5f5f5", border: "#e5e5e5", mark: "#a3a3a3", text: "#525252" },
};

export function billingDateLabel(date: string, lang: Lang = "en") {
  if (lang === "en") return fmtDateTimeParts(date).date;
  // formatBillDate reads local calendar fields. Give it the Kabul civil date
  // and Kaata's full month names even when the browser lacks Pashto ICU data.
  return formatBillDate(Date.parse(reportingDay(date) + "T12:00:00"), lang, "gregorian");
}

// Amounts keep English digits in every language, as everywhere in Kaata.
export function billingAmount(minor: number, lang: Lang = "en") {
  return amount.format(minor / 100) + " " + copy[lang].currency;
}

export function billingPlan(id: WebProPlan["id"]) {
  return id === "web_pro_monthly" ? copy.en.monthly : copy.en.yearly;
}

type Detail = { label: string; value: string; code?: boolean; ltr?: boolean };

export type GoldSlip = {
  lang: Lang;
  dir: "ltr" | "rtl";
  title: string;
  number: string;
  numberLabel: string;
  status: string;
  tone: keyof typeof SLIP_TONES;
  totalLabel: string;
  total: string;
  customerLabel: string;
  name: string;
  email: string;
  details: Detail[];
  // Only on an invoice that still has to be paid.
  pay?: { title: string; methods: string; rows: Detail[] };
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
  // The attached accounting document keeps its original Gregorian dates.
  const chatDate = (value: string) => messageDay(Date.parse(value), lang);
  const field = (label: string, value: string) => label + ": " + value;
  if (data.kind === "grant") {
    const end = date(data.expiresAt);
    return {
      lang,
      dir,
      title: t.grant,
      number: "",
      numberLabel: "",
      status: t.complimentary,
      tone: "paid",
      totalLabel: t.through,
      total: end,
      customerLabel: t.customer,
      name: data.name,
      email: "",
      details: [{ label: t.started, value: date(data.grantedAt) }],
      message: [
        t.gift,
        [field(t.starts, chatDate(data.grantedAt)), field(t.ends, chatDate(data.expiresAt))].join("\n"),
        t.help,
      ].join("\n\n"),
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
      ? { start: activatedAt, end: planEnd }
      : null;
  const due = status === "unpaid" && invoice?.due_on ? date(invoice.due_on) : null;
  const total = billingAmount(status === "void" ? 0 : line.amount_minor, lang);
  const details: Detail[] = [{ label: t.plan, value: t.offer[plan] }];
  if (status === "paid" && through) details.push({ label: t.through, value: date(through) });
  if (period) {
    details.push({ label: t.termEnd, value: date(period.end) });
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
  const planLine = field(t.planLabel, t.offer[plan]);
  const price = messageAmount(line.amount_minor, lang);
  let message: string;
  if (status === "void") {
    message = [
      t.cancelled,
      planLine,
      invoice?.voided_at && field(t.voided, chatDate(invoice.voided_at)),
    ].filter(Boolean).join("\n");
  } else if (status === "unpaid") {
    const summary = [
      planLine,
      field(t.price, price),
      period && field(t.starts, chatDate(period.start)),
      period && field(t.ends, chatDate(period.end)),
      !period && currentAccess && currentAccessUntil &&
        field(t.currentAccess, chatDate(currentAccessUntil)) + " ✅",
      invoice?.due_on && field(t.due, chatDate(invoice.due_on)),
    ].filter(Boolean).join("\n");
    const paymentDetails = recipient
      ? [
          t.how,
          t.methodsOffered,
          field(t.sendTo, messageNumber(recipient.phone, lang)),
          field(t.recipient, recipient.name),
        ].join("\n")
      : [t.how, t.contact].join("\n");
    message = [
      period && t.live,
      summary,
      paymentDetails,
      recipient && [field(t.credit, mobileCreditPrice(plan, lang)), t.sameNumber].join("\n"),
      recipient && t.followUp,
    ].filter(Boolean).join("\n\n");
  } else {
    const summary = [
      planLine,
      field(t.amountPaid, price),
      paidAt && field(t.paidOn, chatDate(paidAt)),
      payment && field(t.method, t.methods[payment.method]),
      active && through && field(t.currentAccess, chatDate(through)),
    ].filter(Boolean).join("\n");
    message = [t.received, summary, t.thanks, t.help].join("\n\n");
  }

  return {
    lang,
    dir,
    title: t[data.kind],
    number: data.kind === "invoice" ? data.invoice.invoice_number : data.receipt.receipt_number,
    numberLabel: data.kind === "invoice" ? t.invoiceNumber : t.receiptNumber,
    status: t[status],
    tone: status,
    totalLabel: status === "paid" ? t.amountPaid : t.amountDue,
    total,
    customerLabel: invoice ? t.billTo : t.from,
    name: doc.bill_to_name,
    email: doc.bill_to_email,
    details,
    ...(status === "unpaid" && recipient
      ? {
          pay: {
            title: t.how,
            methods: t.methodsOffered,
            rows: [
              { label: t.sendTo, value: recipient.phone, ltr: true },
              { label: t.recipient, value: recipient.name },
            ],
          },
        }
      : {}),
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
