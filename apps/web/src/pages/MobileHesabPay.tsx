import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "../components/BrandLogo";
import { GoldBars } from "../components/GoldIcon";
import {
  rememberCheckout,
  resolveCheckout,
  type Checkout,
  type Handoff,
  type MobilePayment,
} from "../lib/mobile-hesabpay";
import { WEB_ROUTES } from "../lib/web-routes";

// The page a phone opens to pay for Gold. It looks like the Gold page on the
// web, but needs no sign-in: the app sends the order and its proof.
const copy = {
  en: {
    brand: "kaata.",
    gold: "Kaata Gold",
    checkout: "Pay for Kaata Gold",
    month: "1 month",
    year: "1 year",
    steps: [
      "Press the button. HesabPay’s page opens.",
      "Pay {amount} there.",
      "Then open Kaata on your phone. Gold becomes active there.",
    ],
    pay: "Pay {amount} with HesabPay",
    pin: "Kaata never asks for your HesabPay PIN or code. Give them to no one.",
    loading: "Getting your payment ready…",
    failed:
      "Your payment page could not be opened. Check your internet and try again, or go back to Kaata.",
    tryAgain: "Try again",
    return: "Now open Kaata",
    returnBody: "Kaata checks your payment there. Gold becomes active when HesabPay confirms it.",
    unpaid: "The payment was not completed",
    unpaidBody: "If no money left your account, open Kaata and try again.",
    invalid: "This payment page has closed",
    invalidBody: "Open Kaata and start the payment again.",
    web: "Open Kaata Gold on the web",
    app: "Open Kaata",
  },
  fa: {
    brand: "کاتا.",
    gold: "کاتا گولد",
    checkout: "پرداخت کاتا گولد",
    month: "۱ ماه",
    year: "۱ سال",
    steps: [
      "دکمه را بزنید. صفحهٔ حساب‌پی باز می‌شود.",
      "در آنجا {amount} بپردازید.",
      "بعد کاتا را در تلفون باز کنید. گولد در آنجا فعال می‌شود.",
    ],
    pay: "پرداخت {amount} با حساب‌پی",
    pin: "کاتا هرگز پین یا کد حساب‌پی شما را نمی‌پرسد. آن را به هیچ‌کس ندهید.",
    loading: "پرداخت شما آماده می‌شود…",
    failed:
      "صفحهٔ پرداخت شما باز نشد. انترنت خود را ببینید و دوباره کوشش کنید، یا به کاتا برگردید.",
    tryAgain: "کوشش دوباره",
    return: "حالا کاتا را باز کنید",
    returnBody:
      "کاتا پرداخت شما را در آنجا بررسی می‌کند. همین که حساب‌پی تأیید کند، گولد فعال می‌شود.",
    unpaid: "پرداخت تکمیل نشد",
    unpaidBody: "اگر پول از حساب‌تان کم نشده است، کاتا را باز کنید و دوباره کوشش کنید.",
    invalid: "این صفحهٔ پرداخت بسته شده است",
    invalidBody: "کاتا را باز کنید و پرداخت را دوباره شروع کنید.",
    web: "کاتا گولد در وب",
    app: "باز کردن کاتا",
  },
  ps: {
    brand: "کاټه.",
    gold: "کاټه ګولډ",
    checkout: "د کاټه ګولډ پیسې ورکړئ",
    month: "۱ میاشت",
    year: "۱ کال",
    steps: [
      "تڼۍ کېکاږئ. د حساب‌پی پاڼه پرانیستل کېږي.",
      "هلته {amount} ورکړئ.",
      "بیا په خپل موبایل کې کاټه پرانیزئ. ګولډ هلته فعالېږي.",
    ],
    pay: "په حساب‌پی {amount} ورکړئ",
    pin: "کاټه هېڅکله ستاسو د حساب‌پی پین یا کوډ نه پوښتي. هېچا ته یې مه ورکوئ.",
    loading: "ستاسو تادیه چمتو کېږي…",
    failed:
      "ستاسو د پیسو پاڼه پرانیستل نه شوه. خپل انټرنېټ وګورئ او بیا هڅه وکړئ، یا کاټې ته راستانه شئ.",
    tryAgain: "بیا هڅه وکړئ",
    return: "اوس کاټه پرانیزئ",
    returnBody: "کاټه ستاسو تادیه هلته ګوري. څنګه چې حساب‌پی تایید کړي، ګولډ فعالېږي.",
    unpaid: "تادیه بشپړه نه شوه",
    unpaidBody: "که پیسې مو له حسابه نه وي کمې شوې، کاټه پرانیزئ او بیا هڅه وکړئ.",
    invalid: "د پیسو دا پاڼه تړل شوې ده",
    invalidBody: "کاټه پرانیزئ او تادیه له سره پیل کړئ.",
    web: "کاټه ګولډ په وېب کې",
    app: "کاټه پرانیزئ",
  },
};

const focus =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-900";
const action = `flex min-h-[52px] w-full items-center justify-center rounded-xl bg-neutral-900 px-4 py-3 text-center text-base font-semibold text-white hover:bg-neutral-700 ${focus}`;
const quiet = `flex min-h-11 items-center justify-center px-2 text-[15px] font-medium text-neutral-700 underline decoration-neutral-400 underline-offset-[5px] ${focus}`;
const webSubscription = "https://kaata.af" + WEB_ROUTES.subscription;
const appSubscription = "kaata://pro";

const number = (value: number, lang: MobilePayment["lang"]) =>
  value.toLocaleString(lang === "en" ? "en" : "fa-AF", {
    numberingSystem: lang === "en" ? "latn" : "arabext",
  });
const price = (minor: number, lang: MobilePayment["lang"]) =>
  `${number(minor / 100, lang)} ${{ en: "AFN", fa: "افغانی", ps: "افغانۍ" }[lang]}`;

function OpenKaata({ lang, main }: { lang: MobilePayment["lang"]; main?: boolean }) {
  return (
    <a className={main ? action : quiet} href={appSubscription} referrerPolicy="no-referrer">
      {copy[lang].app}
    </a>
  );
}
function OpenWeb({ lang }: { lang: MobilePayment["lang"] }) {
  return (
    <a className={quiet} href={webSubscription} referrerPolicy="no-referrer">
      {copy[lang].web}
    </a>
  );
}

export function CheckoutFailed({
  lang,
  onRetry,
}: {
  lang: MobilePayment["lang"];
  onRetry: () => void;
}) {
  const c = copy[lang];
  return (
    <>
      <p className="mt-3 text-center leading-7 text-neutral-600" role="alert">
        {c.failed}
      </p>
      <div className="mt-6 grid gap-2">
        <button className={action} type="button" onClick={onRetry}>
          {c.tryAgain}
        </button>
        <OpenKaata lang={lang} />
        <OpenWeb lang={lang} />
      </div>
    </>
  );
}

export function VerifiedCheckout({ payment, checkout }: { payment: Handoff; checkout: Checkout }) {
  const { lang } = payment;
  const c = copy[lang];
  const amount = price(checkout.amountMinor, lang);
  return (
    <>
      <div className="mt-6 flex items-center gap-3 rounded-2xl bg-neutral-100 px-4 py-4">
        <GoldBars className="h-auto w-10 shrink-0" />
        <p className="leading-6">
          {c.gold}
          <b className="block font-semibold">{c[checkout.period]}</b>
        </p>
        <b className="ms-auto whitespace-nowrap text-2xl font-bold">{amount}</b>
      </div>
      <ol className="mb-6 mt-6 grid gap-2.5">
        {c.steps.map((step, index) => (
          <li key={step} className="flex gap-3 leading-7">
            <span
              aria-hidden="true"
              className="mt-0.5 grid h-[25px] w-[25px] shrink-0 place-items-center rounded-full bg-neutral-100 text-[13px] font-bold leading-none"
            >
              {number(index + 1, lang)}
            </span>
            {step.replace("{amount}", amount)}
          </li>
        ))}
      </ol>
      <a
        className={action}
        href={checkout.url}
        referrerPolicy="origin"
        onClick={() => rememberCheckout(window, payment.order, lang)}
      >
        {c.pay.replace("{amount}", amount)}
      </a>
      <p className="mt-4 text-sm leading-6 text-neutral-600">{c.pin}</p>
      <div className="mt-3">
        <OpenKaata lang={lang} />
      </div>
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
      <div role="status">
        <div className="mt-6 h-[84px] rounded-2xl bg-neutral-100" aria-hidden="true" />
        <p className="mt-6 text-center text-neutral-600">{c.loading}</p>
      </div>
    );
  if (result === "failed")
    return (
      <CheckoutFailed
        lang={payment.lang}
        onRetry={() => {
          setResult("loading");
          setAttempt((value) => value + 1);
        }}
      />
    );
  return <VerifiedCheckout payment={payment} checkout={result} />;
}

function Page({
  lang,
  title,
  children,
}: {
  lang: MobilePayment["lang"];
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-white text-base text-neutral-900">
      <header className="flex min-h-[58px] items-center gap-2 border-b border-neutral-200 px-5">
        <BrandLogo className="h-8 w-8" />
        <span className="text-[21px] font-bold ltr:tracking-tight">{copy[lang].brand}</span>
      </header>
      <main className="mx-auto w-full max-w-md px-5 pb-10 pt-7">
        <h1 className="text-balance text-center text-[26px] font-bold leading-9 ltr:tracking-tight">
          {title}
        </h1>
        {children}
      </main>
    </div>
  );
}

export function MobileHesabPay({ payment }: { payment: MobilePayment }) {
  const { lang, page } = payment;
  const c = copy[lang];
  return (
    <Page lang={lang} title={c[page]}>
      {payment.page === "checkout" ? (
        <ReviewOrder payment={payment} />
      ) : (
        <>
          <GoldBars className="mx-auto mt-6 h-auto w-16" />
          <p className="mt-6 text-center leading-7 text-neutral-600">{c[`${payment.page}Body`]}</p>
          <div className="mt-7 grid gap-2">
            <OpenKaata lang={lang} main />
            {payment.page === "invalid" && <OpenWeb lang={lang} />}
          </div>
        </>
      )}
    </Page>
  );
}
