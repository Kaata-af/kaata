import type { Lang } from "../../lib/i18n";
import { localDigits } from "../../lib/customer-dates";
import { WebApiError } from "../../lib/web-auth";
import { emailAuthCopy } from "./email-auth-copy";

// The codes of two-step verification and mailed ones, apart from the rest of the
// Security page: the sign-in page shows them too, and it has to stay small.
const en = {
  secondStep: "Enter your code",
  secondStepBody: "Two-step verification is on for this account.",
  appCode: "Code from your authenticator app",
  appCodeHelp: "Open the app and type the six digits it shows for Kaata.",
  recoveryCode: "Recovery code",
  recoveryCodeHelp: "Type one of the codes you saved. Each works once.",
  useRecovery: "Use a recovery code",
  useApp: "Use the authenticator app",
  wrongCode:
    "That code isn’t right, or it was already used. Try the next one. If the app’s codes never work, set the date and time on your phone to automatic.",
  startAgain: "This sign-in is no longer valid. Go back and sign in again.",
  newCodeIn: "Send a new code in {time}",

  tooMany: "Too many attempts. Try again in {time}.",
  codeWait: "We can send another code in {time}.",
  didNotWork: "That didn’t work. Check your connection and try again.",
  unavailable: "This isn’t available right now. Try again in a little while.",
  seconds: ["1 second", "{n} seconds"],
  minutes: ["1 minute", "{n} minutes"],
  hours: ["1 hour", "{n} hours"],
};

export const secondStepCopy: Record<Lang, typeof en> = {
  en,
  fa: {
    secondStep: "کودتان را بنویسید",
    secondStepBody: "تأیید دو مرحله‌ای برای این حساب روشن است.",
    appCode: "کود اپ تأیید هویت",
    appCodeHelp: "اپ را باز کنید و ۶ رقمی را که برای کاتا نشان می‌دهد بنویسید.",
    recoveryCode: "کود بازیابی",
    recoveryCodeHelp: "یکی از کودهایی را که نگه داشته‌اید بنویسید. هر کدام فقط یک بار کار می‌کند.",
    useRecovery: "کود بازیابی می‌نویسم",
    useApp: "کود اپ را می‌نویسم",
    wrongCode:
      "این کود درست نیست یا قبلاً استفاده شده است. کود بعدی را بنویسید. اگر هیچ کود اپ کار نمی‌کند، تاریخ و ساعت تلفون‌تان را روی خودکار بگذارید.",
    startAgain: "این ورود دیگر اعتبار ندارد. بازگردید و دوباره وارد شوید.",
    newCodeIn: "فرستادن کود نو پس از {time}",

    tooMany: "کوشش‌ها زیاد شده است. پس از {time} دوباره کوشش کنید.",
    codeWait: "پس از {time} کود دیگری فرستاده می‌توانیم.",
    didNotWork: "نشد. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
    unavailable: "این کار فعلاً ممکن نیست. کمی بعد دوباره کوشش کنید.",
    seconds: ["۱ ثانیه", "{n} ثانیه"],
    minutes: ["۱ دقیقه", "{n} دقیقه"],
    hours: ["۱ ساعت", "{n} ساعت"],
  },
  ps: {
    secondStep: "خپل کوډ ولیکئ",
    secondStepBody: "د دې حساب لپاره دوه پړاویز تایید چالان دی.",
    appCode: "د هویت د تایید د اپ کوډ",
    appCodeHelp: "اپ پرانیزئ او هغه شپږ رقمونه ولیکئ چې د کاټې لپاره یې ښیي.",
    recoveryCode: "د بیا رغونې کوډ",
    recoveryCodeHelp: "له هغو کوډونو یو ولیکئ چې ساتلي مو دي. هر یو یوازې یو ځل کار کوي.",
    useRecovery: "د بیا رغونې کوډ لیکم",
    useApp: "د اپ کوډ لیکم",
    wrongCode:
      "دا کوډ سم نه دی یا مخکې کارېدلی دی. راتلونکی کوډ ولیکئ. که د اپ هېڅ کوډ کار نه کوي، د خپل موبایل نېټه او وخت اتومات کړئ.",
    startAgain: "دا ننوتل نور اعتبار نه لري. بېرته ولاړ شئ او بیا ننوځئ.",
    newCodeIn: "له {time} وروسته نوی کوډ ولېږئ",

    tooMany: "هڅې ډېرې شوې. له {time} وروسته بیا هڅه وکړئ.",
    codeWait: "له {time} وروسته بل کوډ لېږلی شو.",
    didNotWork: "ونه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    unavailable: "دا کار اوس ممکن نه دی. لږ وروسته بیا هڅه وکړئ.",
    seconds: ["۱ ثانیې", "{n} ثانیو"],
    minutes: ["۱ دقیقې", "{n} دقیقو"],
    hours: ["۱ ساعت", "{n} ساعتونو"],
  },
};

/** “40 seconds”, “5 minutes” or “2 hours”, rounded up. */
export function waitTime(seconds: number, lang: Lang): string {
  const c = secondStepCopy[lang];
  const [unit, [one, many]] =
    seconds < 100 ? [1, c.seconds] : seconds < 5_400 ? [60, c.minutes] : [3_600, c.hours];
  const n = Math.max(1, Math.ceil(seconds / unit));
  return n === 1 ? one : many.replace("{n}", localDigits(n, lang));
}

/** What to tell someone whose code, or anything else, did not go through. */
export function codeError(cause: unknown, lang: Lang): string {
  const c = secondStepCopy[lang];
  const mail = emailAuthCopy[lang];
  if (!(cause instanceof WebApiError)) return c.didNotWork;
  if (cause.status === 429)
    return cause.retryAfterSeconds
      ? (cause.code === "too_many_requests" ? c.codeWait : c.tooMany).replace(
          "{time}",
          waitTime(cause.retryAfterSeconds, lang),
        )
      : mail.rateLimit;
  switch (cause.code) {
    case "invalid_code":
    case "invalid_code_format":
      return mail.invalidCode;
    case "mfa_invalid_code":
      return c.wrongCode;
    case "email_unavailable":
    case "unavailable":
    case "busy":
      return c.unavailable;
    default:
      return c.didNotWork;
  }
}
