import { BrandLogo } from "../components/BrandLogo";
import type { MobilePayment } from "../lib/mobile-hesabpay";
import { WEB_ROUTES } from "../lib/web-routes";

const copy = {
  en: {
    title: "Kaata Gold",
    choose: "Sign in to choose a Gold plan and request an invoice on WhatsApp.",
    return: "Check your payment",
    status: "Open Kaata to check your Gold status. Confirmation may take a few moments.",
    web: "Choose a Gold plan on the web",
    webStatus: "Open Kaata Gold on the web",
    app: "Check Gold status in Kaata",
  },
  fa: {
    title: "کاتا گولد",
    choose: "وارد حساب‌تان شوید، یک بستهٔ گولد انتخاب کنید و در واتساپ فاکتور بخواهید.",
    return: "بررسی وضعیت پرداخت",
    status: "برای بررسی وضعیت کاتا گولد، برنامه را باز کنید. تأیید پرداخت ممکن است کمی زمان بگیرد.",
    web: "انتخاب بستهٔ گولد در وب",
    webStatus: "باز کردن کاتا گولد در وب",
    app: "بررسی وضعیت گولد در کاتا",
  },
  ps: {
    title: "کاټه ګولډ",
    choose: "خپل حساب ته ننوځئ، د ګولډ پلان وټاکئ او په واټس‌اپ کې بل وغواړئ.",
    return: "د تادیې حالت وګورئ",
    status: "د کاټه ګولډ د حالت کتلو لپاره اپلیکیشن پرانیزئ. د تادیې تایید ښايي لږ وخت ونیسي.",
    web: "په وېب کې د ګولډ پلان وټاکئ",
    webStatus: "کاټه ګولډ په وېب کې پرانیزئ",
    app: "په کاټه کې د ګولډ حالت وګورئ",
  },
};

const action =
  "mt-6 flex min-h-12 w-full items-center justify-center rounded-[9px] bg-neutral-900 px-4 py-3 text-sm font-medium text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4";
const secondaryAction =
  "mt-2 block py-3 text-sm font-medium text-neutral-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";
const webSubscription = "https://kaata.af" + WEB_ROUTES.subscription;
const appSubscription = "kaata://pro";

export function MobileHesabPay({ payment }: { payment: MobilePayment }) {
  const c = copy[payment.lang];
  const returning = payment.page === "return";
  return (
    <main className="min-h-dvh bg-white px-6 pb-10 pt-[18dvh] text-center text-neutral-900">
      <section className="mx-auto w-full max-w-sm">
        <BrandLogo className="h-11 w-11" />
        <h1 className="mt-5 text-balance text-2xl font-semibold ltr:tracking-tight">
          {returning ? c.return : c.title}
        </h1>
        <p className="mt-5 text-sm leading-6 text-neutral-600">{returning ? c.status : c.choose}</p>
        <a
          className={action}
          href={returning ? appSubscription : webSubscription}
          referrerPolicy="no-referrer"
        >
          {returning ? c.app : c.web}
        </a>
        <a
          className={secondaryAction}
          href={returning ? webSubscription : appSubscription}
          referrerPolicy="no-referrer"
        >
          {returning ? c.webStatus : c.app}
        </a>
      </section>
    </main>
  );
}
