import { useEffect, useState } from "react";
import { BrandLogo } from "../components/BrandLogo";
import {
  rememberCheckout,
  resolveCheckout,
  type Checkout,
  type Handoff,
  type MobilePayment,
} from "../lib/mobile-hesabpay";
import { WEB_ROUTES } from "../lib/web-routes";

const copy = {
  en: {
    checkout: "Pay for Kaata Gold",
    month: "One month",
    year: "One year",
    loading: "Checking your order…",
    failed: "We couldn’t verify this order. Try again or check your subscription on the web.",
    tryAgain: "Try again",
    review: "Check the recipient and the amount in AFN on HesabPay before you pay.",
    proceed: "Continue to HesabPay",
    return: "Check your payment",
    status: "Open Kaata to check your Gold status. Confirmation may take a few moments.",
    invalid: "This link is unavailable",
    retry: "Check your Gold subscription on the web or review your order in Kaata.",
    web: "Open Kaata Gold on the web",
    back: "Return to Kaata",
  },
  fa: {
    checkout: "پرداخت برای کاتا گولد",
    month: "یک ماه",
    year: "یک سال",
    loading: "در حال بررسی سفارش…",
    failed: "سفارش تأیید نشد. دوباره تلاش کنید یا اشتراک خود را در وب بررسی کنید.",
    tryAgain: "تلاش دوباره",
    review: "پیش از پرداخت، نام گیرنده و مبلغ را به افغانی در حساب‌پی بررسی کنید.",
    proceed: "ادامه در حساب‌پی",
    return: "بررسی وضعیت پرداخت",
    status: "برای بررسی وضعیت کاتا گولد، برنامه را باز کنید. تأیید پرداخت ممکن است کمی زمان بگیرد.",
    invalid: "این لینک قابل استفاده نیست",
    retry: "اشتراک گولد را در وب یا سفارش خود را در برنامهٔ کاتا بررسی کنید.",
    web: "باز کردن کاتا گولد در وب",
    back: "بازگشت به کاتا",
  },
  ps: {
    checkout: "د کاټه ګولډ لپاره پیسې ورکړئ",
    month: "یوه میاشت",
    year: "یو کال",
    loading: "فرمایش مو کتل کېږي…",
    failed: "فرمایش تایید نه شو. بیا هڅه وکړئ یا خپل ګډون په وېب کې وګورئ.",
    tryAgain: "بیا هڅه وکړئ",
    review: "له تادیې مخکې په حساب‌پی کې د ترلاسه کوونکي نوم او په افغانیو کې د پیسو اندازه وګورئ.",
    proceed: "په حساب‌پی کې دوام ورکړئ",
    return: "د تادیې حالت وګورئ",
    status: "د کاټه ګولډ د حالت کتلو لپاره اپلیکیشن پرانیزئ. د تادیې تایید ښايي لږ وخت ونیسي.",
    invalid: "دا لینک د کارولو وړ نه دی",
    retry: "خپل ګولډ ګډون په وېب کې یا خپل فرمایش په کاټه کې وګورئ.",
    web: "کاټه ګولډ په وېب کې پرانیزئ",
    back: "کاتا ته بېرته لاړ شئ",
  },
};

const action =
  "mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-[9px] bg-neutral-900 px-4 py-3 text-sm font-medium text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
const webSubscription = "https://kaata.af" + WEB_ROUTES.subscription;
const secondaryAction =
  "block py-3 text-sm font-medium text-neutral-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";
const summary =
  "mt-6 flex min-h-20 items-center justify-between gap-3 border-y border-neutral-200 py-4 text-start font-medium";
const description = "mt-5 text-sm leading-6 text-neutral-600";

export function CheckoutRecovery({
  lang,
  onRetry,
}: {
  lang: MobilePayment["lang"];
  onRetry?: () => void;
}) {
  const c = copy[lang];
  return (
    <>
      {onRetry && (
        <button className={action} type="button" onClick={onRetry}>
          {c.tryAgain}
        </button>
      )}
      <a
        className={onRetry ? `mt-4 ${secondaryAction}` : action}
        href={webSubscription}
        referrerPolicy="no-referrer"
      >
        {c.web}
      </a>
      <a className={`mt-2 ${secondaryAction}`} href="kaata://pro" referrerPolicy="no-referrer">
        {c.back}
      </a>
    </>
  );
}

export function VerifiedCheckout({ payment, checkout }: { payment: Handoff; checkout: Checkout }) {
  const c = copy[payment.lang];
  const amount = checkout.price.toLocaleString(payment.lang, {
    numberingSystem: payment.lang === "en" ? "latn" : "arabext",
  });
  return (
    <>
      <p className={summary}>
        <span>{c[checkout.period]}</span>
        <bdi className="text-xl font-semibold tabular-nums" dir="ltr">
          {amount} AFN
        </bdi>
      </p>
      <p className={description}>{c.review}</p>
      <a
        className={action}
        href={checkout.url}
        referrerPolicy="origin"
        onClick={() => rememberCheckout(window, payment.order, payment.lang)}
      >
        {c.proceed}
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="16"
          height="16"
          fill="none"
          className="shrink-0"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
        >
          <path d="M5 15 15 5M6 5h9v9" />
        </svg>
      </a>
    </>
  );
}

function ReviewOrder({ payment }: { payment: Handoff }) {
  const c = copy[payment.lang];
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Checkout | "loading" | "failed">("loading");
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let live = true;
    resolveCheckout(payment, controller.signal)
      .then((checkout) => {
        if (live) setResult(checkout);
      })
      .catch(() => {
        if (live) setResult("failed");
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      live = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [payment, attempt]);

  if (result === "loading")
    return (
      <>
        <div className={summary} aria-hidden="true">
          <span className="h-5 w-1/4 rounded bg-neutral-100" />
          <span className="h-6 w-1/3 rounded bg-neutral-100" />
        </div>
        <p className={description}>{c.review}</p>
        <p
          className="mt-6 flex min-h-12 items-center justify-center rounded-[9px] bg-neutral-100 px-4 py-3 text-sm text-neutral-700"
          role="status"
        >
          {c.loading}
        </p>
      </>
    );
  if (result === "failed")
    return (
      <>
        <p className={description} role="alert">
          {c.failed}
        </p>
        <CheckoutRecovery
          lang={payment.lang}
          onRetry={() => {
            setResult("loading");
            setAttempt((value) => value + 1);
          }}
        />
      </>
    );
  return <VerifiedCheckout payment={payment} checkout={result} />;
}

export function MobileHesabPay({ payment }: { payment: MobilePayment }) {
  const c = copy[payment.lang];
  return (
    <main className="min-h-dvh bg-white px-6 pb-10 pt-[18dvh] text-center text-neutral-900">
      <section className="mx-auto w-full max-w-sm">
        <BrandLogo className="h-11 w-11" />
        <h1 className="mt-5 text-balance text-2xl font-semibold ltr:tracking-tight">
          {c[payment.page]}
        </h1>
        {payment.page === "checkout" ? (
          <ReviewOrder payment={payment} />
        ) : (
          <>
            <p className={description}>{payment.page === "return" ? c.status : c.retry}</p>
            {payment.page === "invalid" ? (
              <CheckoutRecovery lang={payment.lang} />
            ) : (
              <a className={action} href="kaata://pro" referrerPolicy="no-referrer">
                {c.back}
              </a>
            )}
          </>
        )}
      </section>
    </main>
  );
}
