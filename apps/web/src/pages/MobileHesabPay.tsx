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
  "mt-7 flex min-h-14 w-full items-center justify-center rounded-2xl bg-black px-4 py-3 font-semibold text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
const webSubscription = "https://kaata.af" + WEB_ROUTES.subscription;
const secondaryAction = "block py-2 underline";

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
      <p className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-neutral-50 p-4 font-semibold">
        <span>{c[checkout.period]}</span>
        <bdi dir="ltr">{amount} AFN</bdi>
      </p>
      <p className="mt-3 leading-7 text-neutral-600">{c.review}</p>
      <a
        className={action}
        href={checkout.url}
        referrerPolicy="origin"
        onClick={() => rememberCheckout(window, payment.order, payment.lang)}
      >
        {c.proceed}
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
      <p className="mt-5 text-neutral-600" role="status">
        {c.loading}
      </p>
    );
  if (result === "failed")
    return (
      <>
        <p className="mt-3 leading-7 text-neutral-600" role="alert">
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
    <main className="flex min-h-dvh items-center justify-center bg-neutral-50 px-5 py-10 text-center">
      <section className="w-full max-w-sm rounded-3xl border border-neutral-200 bg-white p-7 shadow-sm">
        <BrandLogo className="h-12 w-12" />
        <h1 className="mt-5 text-2xl font-bold">{c[payment.page]}</h1>
        {payment.page === "checkout" ? (
          <ReviewOrder payment={payment} />
        ) : (
          <>
            <p className="mt-3 leading-7 text-neutral-600">
              {payment.page === "return" ? c.status : c.retry}
            </p>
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
