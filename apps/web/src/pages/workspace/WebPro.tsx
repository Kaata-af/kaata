import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { WEB_ROUTES } from "../../lib/web-routes";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import {
  createWebProCheckout,
  getWebProOrder,
  getWebProStatus,
  WEB_PRO_OFFERS,
  webProAccess,
  webProCanStartCheckout,
  validateWebProCheckoutURL,
  webProReturnOrder,
  type WebProCheckout,
  type WebProOrder,
  type WebProPlan,
  type WebProStatus,
} from "../../lib/web-pro";
import "./WebPro.css";

const UPDATE_EVENT = "kaata:web-pro-updated";

// One workspace subscription read covers private and shared editors, including portals.
export const WebProAccess = createContext<ReturnType<typeof webProAccess>>("loading");

export function refreshWebProDisplays() {
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

const copies = {
  en: {
    name: "Kaata Pro",
    trial: "Web trial",
    active: "Pro active",
    back: "Back to your kaatas",
    language: "Language",
    intro: "One membership covers your Kaata account on your phone and the web.",
    open: "The web trial includes your everyday ledger. Adding photos and voice notes requires Pro.",
    manage: "Manage your subscription",
    storePending:
      "Waiting for confirmation of the payment you started on your phone. Check the status again in a few minutes.",
    store:
      "You subscribed through {store}. Manage renewal or cancellation there. Your Pro benefits already apply on the web.",
    monthly: "Monthly",
    yearly: "Yearly",
    month: "1 month",
    year: "12 months",
    coverage: "For your account on mobile and web",
    prepaid: "HesabPay plans are prepaid and renew manually.",
    features: [
      "Attach photos and voice notes to tallies",
      "Use Kaata on your phone without ads",
      "A gold Pro badge and higher placement among equally relevant account search results",
    ],
    choose: "Choose your plan",
    pay: "Subscribe with HesabPay",
    extend: "Add more Pro time",
    preparing: "Preparing checkout…",
    continue: "Continue to HesabPay",
    checkoutReady: "Your checkout is ready.",
    secure: "Complete payment on HesabPay’s secure checkout.",
    checkoutPeriod: "Your selected plan",
    notReady:
      "HesabPay payments are being set up. Your free trial remains open; check back here to subscribe.",
    loading: "Loading subscription…",
    error: "Subscription details could not load. Your web access is still available.",
    checkoutError: "Checkout could not be prepared. Try again or check your subscription status.",
    checkoutPending:
      "Your checkout is still being prepared. Check your subscription status before trying again.",
    refresh: "Check status",
    retry: "Try again",
    expires: "Pro is active until {date}.",
    paymentPending:
      "Payment confirmation is pending. Your trial remains open while we check with HesabPay.",
    paymentConfirmed: "Payment confirmed. Your Pro subscription is active.",
    paymentFailed:
      "This payment was not completed. Your trial remains open, and you can try again.",
    paymentExpired:
      "This checkout link has expired. A payment already started may still be confirmed. Check status before making another payment.",
    paymentUnknown:
      "We could not check this payment yet. Keep using your kaatas and check status again shortly.",
    paymentNotFound:
      "This payment link does not match a payment for your account. You can choose a plan below.",
    pendingOther:
      "Another payment for your account is still awaiting confirmation. Review it before starting another checkout.",
    reviewPending: "Review earlier payment",
    replaceWarning:
      "The earlier checkout has expired, but an already-started payment may still be confirmed. Check HesabPay before starting another payment.",
    replaceAcknowledge: "I checked HesabPay and want to start a new checkout.",
    phone:
      "Sign in with the same account on each device. Your existing attachments remain available after Pro ends.",
  },
  fa: {
    name: "کاتا پرو",
    trial: "دورۀ آزمایشی وب",
    active: "پرو فعال است",
    back: "بازگشت به کاتاهای شما",
    language: "زبان",
    intro: "با یک اشتراک، از کاتا پرو در تلفون و وب با همان حساب استفاده کنید.",
    open: "در دورۀ آزمایشی وب، حساب‌های روزمره‌تان را ثبت کنید. افزودن عکس و پیام صوتی به اشتراک پرو نیاز دارد.",
    manage: "مدیریت اشتراک",
    storePending:
      "منتظر تأیید پرداختی هستیم که در تلفون آغاز کردید. چند دقیقه بعد وضعیت را دوباره بررسی کنید.",
    store:
      "اشتراک شما از طریق {store} خریداری شده است. برای تمدید یا لغو، به همان فروشگاه بروید. پرو در وب نیز فعال است.",
    monthly: "ماهانه",
    yearly: "سالانه",
    month: "۱ ماه",
    year: "۱۲ ماه",
    coverage: "برای حساب شما در تلفون و وب",
    prepaid: "پرداخت از طریق حساب‌پی پیشاپیش است و تمدید خودکار ندارد.",
    features: [
      "افزودن عکس و پیام صوتی به ثبت‌ها",
      "استفاده از کاتا در تلفون بدون تبلیغات",
      "نشان طلایی پرو و جایگاه بالاتر بین نتایج مشابه جستجوی کاربران",
    ],
    choose: "اشتراک خود را انتخاب کنید",
    pay: "خرید اشتراک با حساب‌پی",
    extend: "افزودن مدت اشتراک پرو",
    preparing: "آماده‌سازی پرداخت…",
    continue: "ادامه در حساب‌پی",
    checkoutReady: "صفحۀ پرداخت شما آماده است.",
    secure: "پرداخت را در صفحۀ امن حساب‌پی تکمیل کنید.",
    checkoutPeriod: "اشتراک انتخاب‌شدۀ شما",
    notReady:
      "پرداخت با حساب‌پی در حال آماده‌سازی است. دورۀ آزمایشی شما باز می‌ماند؛ برای خرید اشتراک دوباره سر بزنید.",
    loading: "اشتراک بارگذاری می‌شود…",
    error: "جزئیات اشتراک بارگذاری نشد. دسترسی شما به وب همچنان باز است.",
    checkoutError: "صفحۀ پرداخت آماده نشد. دوباره کوشش کنید یا وضعیت اشتراک را بررسی کنید.",
    checkoutPending:
      "صفحۀ پرداخت هنوز آماده می‌شود. پیش از کوشش دوباره، وضعیت اشتراک را بررسی کنید.",
    refresh: "بررسی وضعیت",
    retry: "کوشش دوباره",
    expires: "اشتراک پرو تا {date} فعال است.",
    paymentPending:
      "تأیید پرداخت در انتظار است. تا بررسی با حساب‌پی، دورۀ آزمایشی شما باز می‌ماند.",
    paymentConfirmed: "پرداخت تأیید شد. اشتراک پرو شما فعال است.",
    paymentFailed: "این پرداخت تکمیل نشد. دورۀ آزمایشی شما باز است و می‌توانید دوباره کوشش کنید.",
    paymentExpired:
      "مهلت این پیوند پرداخت پایان یافته است. پرداختی که آغاز شده، ممکن است هنوز تأیید شود. پیش از پرداخت دوباره، وضعیت را بررسی کنید.",
    paymentUnknown:
      "هنوز نتوانستیم این پرداخت را بررسی کنیم. از کاتاهای‌تان استفاده کنید و کمی بعد وضعیت را دوباره بررسی کنید.",
    paymentNotFound:
      "این پیوند به پرداختی برای حساب شما مربوط نیست. می‌توانید اشتراک دلخواه را در پایین انتخاب کنید.",
    pendingOther:
      "پرداخت دیگری برای حساب شما هنوز در انتظار تأیید است. پیش از باز کردن صفحۀ پرداخت تازه، آن را بررسی کنید.",
    reviewPending: "بررسی پرداخت قبلی",
    replaceWarning:
      "مهلت صفحۀ پرداخت قبلی پایان یافته، اما پرداختی که آغاز شده ممکن است هنوز تأیید شود. پیش از پرداخت دوباره، حساب‌پی را بررسی کنید.",
    replaceAcknowledge: "حساب‌پی را بررسی کردم و می‌خواهم صفحۀ پرداخت تازه باز کنم.",
    phone:
      "در هر دستگاه با همان حساب وارد شوید. پس از پایان پرو هم به پیوست‌های قبلی دسترسی دارید.",
  },
  ps: {
    name: "کاټا پرو",
    trial: "د وېب ازمایښتي دوره",
    active: "پرو فعال دی",
    back: "بېرته خپلو کاتاګانو ته",
    language: "ژبه",
    intro: "په یوه ګډون سره کاټا پرو په موبایل او وېب کې په هماغه حساب وکاروئ.",
    open: "د وېب په ازمایښتي دوره کې خپل ورځني حسابونه ثبت کړئ. د انځورونو او غږیزو پیغامونو زیاتول پرو ته اړتیا لري.",
    manage: "د ګډون اداره",
    storePending:
      "موږ د هغې تادیې تایید ته په تمه یو چې تاسو په موبایل کې پیل کړې ده. څو دقیقې وروسته حالت بیا وګورئ.",
    store: "تاسو د {store} له لارې ګډون کړی دی. هلته یې نوی یا لغوه کړئ. پرو په وېب کې هم فعال دی.",
    monthly: "میاشتنی",
    yearly: "کلنی",
    month: "۱ میاشت",
    year: "۱۲ میاشتې",
    coverage: "په موبایل او وېب کې ستاسو د حساب لپاره",
    prepaid: "د حساب‌پی له لارې پیسې مخکې ورکوئ او ګډون په خپله نه نوي کېږي.",
    features: [
      "په راکړو ورکړو کې انځورونه او غږیز پیغامونه زیات کړئ",
      "کاټا په موبایل کې له اعلانونو پرته وکاروئ",
      "د پرو طلایي نښه او د کارنانو د لټون په ورته پایلو کې لوړ ځای",
    ],
    choose: "خپل ګډون وټاکئ",
    pay: "د حساب‌پی له لارې ګډون",
    extend: "د پرو موده زیاته کړئ",
    preparing: "د پیسو پاڼه چمتو کېږي…",
    continue: "په حساب‌پی کې دوام",
    checkoutReady: "ستاسو د پیسو پاڼه چمتو ده.",
    secure: "پیسې د حساب‌پی په خوندي پاڼه کې ورکړئ.",
    checkoutPeriod: "ستاسو ټاکل شوی ګډون",
    notReady:
      "د حساب‌پی تادیات چمتو کېږي. ستاسو وړیا ازمایښتي دوره پرانیستې ده؛ د ګډون لپاره وروسته بیا راشئ.",
    loading: "ګډون بارېږي…",
    error: "د ګډون معلومات بار نه شول. وېب ته ستاسو لاسرسی لا هم شته.",
    checkoutError: "د پیسو پاڼه چمتو نه شوه. بیا هڅه وکړئ یا د ګډون حالت وګورئ.",
    checkoutPending: "د پیسو پاڼه لا چمتو کېږي. تر بیا هڅې مخکې د ګډون حالت وګورئ.",
    refresh: "حالت وګورئ",
    retry: "بیا هڅه",
    expires: "پرو تر {date} پورې فعال دی.",
    paymentPending:
      "د پیسو تایید ته انتظار دی. له حساب‌پی سره د کتنې پر مهال ستاسو ازمایښتي دوره پرانیستې ده.",
    paymentConfirmed: "پیسې تایید شوې. ستاسو پرو ګډون فعال دی.",
    paymentFailed: "دا تادیه بشپړه نه شوه. ستاسو ازمایښتي دوره پرانیستې ده او بیا هڅه کولی شئ.",
    paymentExpired:
      "د دې تادیې د تړوني موده پای ته رسېدلې. پیل شوې تادیه لا هم تایید کېدای شي. تر بلې تادیې مخکې حالت وګورئ.",
    paymentUnknown: "دا تادیه مو لا ونه کتله. خپلې کاتاګانې وکاروئ او لږ وروسته حالت بیا وګورئ.",
    paymentNotFound: "دا تړونی ستاسو د حساب له تادیې سره سمون نه خوري. لاندې خپل ګډون ټاکلی شئ.",
    pendingOther:
      "ستاسو د حساب بله تادیه لا هم تایید ته په تمه ده. د نوې تادیې د پاڼې تر پرانیستلو مخکې هغه وګورئ.",
    reviewPending: "پخوانۍ تادیه وګورئ",
    replaceWarning:
      "د پخوانۍ تادیې د پاڼې موده پای ته رسېدلې، خو پیل شوې تادیه لا هم تایید کېدای شي. تر بلې تادیې مخکې حساب‌پی وګورئ.",
    replaceAcknowledge: "حساب‌پی مې وکوت او غواړم د تادیې نوې پاڼه پرانیزم.",
    phone:
      "په هره وسیله کې هماغه حساب ته ننوځئ. د پرو له پای وروسته هم پخوانیو ضمیمو ته لاسرسی لرئ.",
  },
};

function locale(lang: Lang) {
  return lang === "en" ? "en" : lang === "fa" ? "fa-AF" : "ps-AF";
}
function expiresAt(value: string, lang: Lang) {
  return new Intl.DateTimeFormat(locale(lang), { dateStyle: "medium", calendar: "gregory" }).format(
    new Date(value),
  );
}
export function useWebProStatus(session: WebSession) {
  const [status, setStatus] = useState<WebProStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const next = await getWebProStatus(session, controller.signal);
      if (!controller.signal.aborted) setStatus(next);
      return next;
    } catch {
      if (!controller.signal.aborted) setFailed(true);
      return null;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [session]);
  useEffect(() => {
    void refresh();
    const update = () => {
      void refresh();
    };
    window.addEventListener("focus", update);
    window.addEventListener(UPDATE_EVENT, update);
    return () => {
      request.current?.abort();
      window.removeEventListener("focus", update);
      window.removeEventListener(UPDATE_EVENT, update);
    };
  }, [refresh]);
  // An editor can stay open beyond expiry. Recheck then, even without a focus change.
  useEffect(() => {
    if (status?.status !== "active" || !status.subscription_expires_at) return;
    const remaining = Date.parse(status.subscription_expires_at) - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => void refresh(), Math.min(remaining + 100, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [status, refresh]);
  return { status, loading, failed, refresh, access: webProAccess(status, failed) } as const;
}

export function WebProPage({ session }: { session: WebSession }) {
  const { lang, setLang } = useI18n();
  const c = copies[lang];
  const navigate = useNavigate();
  const location = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const { status, loading, failed, refresh, access } = useWebProStatus(session);
  const [selected, setSelected] = useState<WebProPlan["id"]>("web_pro_monthly");
  const [checkout, setCheckout] = useState<WebProCheckout | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [returnOrder] = useState(() => webProReturnOrder(location.search));
  const [localOrderID, setLocalOrderID] = useState<string | null>(null);
  const [order, setOrder] = useState<WebProOrder | null>(null);
  const [failedOrderID, setFailedOrderID] = useState<string | null>(null);
  const [missingOrderID, setMissingOrderID] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  const [orderRetry, setOrderRetry] = useState(0);
  const requestID = useRef<string | null>(null);
  const checkoutRequest = useRef<AbortController | null>(null);
  const reflectedOrder = useRef<string | null>(null);
  const offers = status?.plans.length ? status.plans : WEB_PRO_OFFERS;
  const plan = offers.find((offer) => offer.id === selected) ?? offers[0];
  const active = access === "active";
  const store = status?.active_store;
  const storeManaged = !!store || status?.store_pending;
  const paidExpiry = status?.paid_expires_at;
  const hasPaidTime =
    paidExpiry === undefined ? active : !!paidExpiry && Date.parse(paidExpiry) > Date.now();
  const trackedOrderID = storeManaged
    ? null
    : (localOrderID ?? returnOrder ?? status?.pending_order_id);
  const currentOrder = order?.order_id === trackedOrderID ? order : null;
  const orderNotFound = !!trackedOrderID && missingOrderID === trackedOrderID;
  const orderFailed = !!trackedOrderID && failedOrderID === trackedOrderID;
  const hasDifferentPending =
    !storeManaged && !!status?.pending_order_id && status.pending_order_id !== trackedOrderID;
  const canStartCheckout =
    !!status &&
    !storeManaged &&
    !hasDifferentPending &&
    webProCanStartCheckout(
      !!trackedOrderID,
      currentOrder?.status ?? null,
      orderNotFound,
      currentOrder?.can_start_new_checkout,
      replacement === trackedOrderID,
    );
  let preparedCheckout: WebProCheckout | null = null;
  if (
    status &&
    !loading &&
    !failed &&
    !storeManaged &&
    !currentOrder?.can_start_new_checkout &&
    !["paid", "failed"].includes(currentOrder?.status ?? "")
  ) {
    if (checkout?.order_id === trackedOrderID) preparedCheckout = checkout;
    else if (trackedOrderID && currentOrder?.checkout_url && status) {
      try {
        preparedCheckout = {
          order_id: trackedOrderID,
          checkout_url: validateWebProCheckoutURL(currentOrder.checkout_url, status.checkout_hosts),
        };
      } catch {
        /* Leave an invalid provider link unavailable. */
      }
    }
  }
  const checkoutPlan = offers.find((offer) => offer.id === currentOrder?.plan_id) ?? plan;

  useEffect(() => {
    const element = dialog.current;
    const close = element ? openWebRouteDialog(element) : undefined;
    return () => {
      checkoutRequest.current?.abort();
      close?.();
    };
  }, []);
  useEffect(() => {
    // HesabPay may append result metadata. It is neither payment proof nor
    // content for our UI, and does not need to remain in browser history.
    if (location.search || location.hash) navigate(WEB_ROUTES.subscription, { replace: true });
  }, [location.search, location.hash, navigate]);
  useEffect(() => {
    if (!trackedOrderID) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const check = async () => {
      try {
        const next = await getWebProOrder(session, trackedOrderID, controller.signal);
        if (controller.signal.aborted) return;
        setOrder(next);
        setFailedOrderID(null);
        setMissingOrderID(null);
        if (reflectedOrder.current !== trackedOrderID) {
          reflectedOrder.current = trackedOrderID;
          setSelected(next.plan_id);
          setReplacement(null);
        }
        if (next.status === "paid") {
          await refresh();
          setLocalOrderID(null);
          refreshWebProDisplays();
        } else if (["creating", "pending"].includes(next.status) && ++attempts < 10) {
          timer = setTimeout(() => void check(), 3000);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const notFound =
            error instanceof WebApiError &&
            error.status === 404 &&
            error.code === "order_not_found";
          setMissingOrderID(notFound ? trackedOrderID : null);
          setFailedOrderID(notFound ? null : trackedOrderID);
        }
      }
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [session, trackedOrderID, orderRetry, refresh]);

  async function prepareCheckout() {
    if (!status?.checkout_ready || busy || !plan || !canStartCheckout) return;
    setBusy(true);
    setCheckoutError("");
    const controller = new AbortController();
    checkoutRequest.current = controller;
    requestID.current ??= crypto.randomUUID();
    try {
      const result = await createWebProCheckout(
        session,
        plan,
        requestID.current,
        status.checkout_hosts,
        controller.signal,
        replacement === trackedOrderID && currentOrder?.can_start_new_checkout
          ? (trackedOrderID ?? undefined)
          : undefined,
      );
      if (!controller.signal.aborted) {
        setCheckout(result);
        setLocalOrderID(result.order_id);
        setReplacement(null);
        void refresh();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setCheckoutError(
          error instanceof WebApiError && error.code === "checkout_pending"
            ? c.checkoutPending
            : c.checkoutError,
        );
        void refresh();
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function checkStatus() {
    refreshWebProDisplays();
    if (trackedOrderID) setOrderRetry((value) => value + 1);
  }
  return (
    <dialog
      ref={dialog}
      className="web-pro-page"
      dir={lang === "en" ? "ltr" : "rtl"}
      aria-labelledby="web-pro-title"
      onCancel={(event) => {
        event.preventDefault();
        navigate(WEB_ROUTES.workspace);
      }}
    >
      <header className="web-pro-header">
        <Link to={WEB_ROUTES.workspace} className="web-pro-brand">
          <BrandLogo className="h-8 w-8" />
          {lang === "en" ? "kaata." : "کاتا."}
        </Link>
        <label>
          <span className="sr-only">{c.language}</span>
          <SelectField
            value={lang}
            onValueChange={(value) => setLang(value as Lang)}
            dir={lang === "en" ? "ltr" : "rtl"}
            aria-label={c.language}
            options={[
              { value: "en", label: "English" },
              { value: "fa", label: "دری" },
              { value: "ps", label: "پښتو" },
            ]}
          />
        </label>
      </header>
      <main className="web-pro-content">
        <Link className="web-pro-back" to={WEB_ROUTES.workspace}>
          <span aria-hidden="true">{lang === "en" ? "←" : "→"}</span> {c.back}
        </Link>
        <div className="web-pro-layout">
          <div className="web-pro-summary">
            <div className="web-pro-intro">
              {status && <span className="web-pro-badge">{active ? c.active : c.trial}</span>}
              <h1 id="web-pro-title" tabIndex={-1}>
                {c.name}
              </h1>
              <p>{c.intro}</p>
            </div>
            <div className="web-pro-access" role="status">
              {!status
                ? loading
                  ? c.loading
                  : c.error
                : active && status.subscription_expires_at
                  ? c.expires.replace("{date}", expiresAt(status.subscription_expires_at, lang))
                  : c.open}
            </div>
            {trackedOrderID && (
              <div className={`web-pro-result ${orderFailed ? "is-warning" : ""}`} role="status">
                {orderNotFound
                  ? c.paymentNotFound
                  : orderFailed
                    ? c.paymentUnknown
                    : currentOrder?.status === "paid"
                      ? c.paymentConfirmed
                      : currentOrder?.status === "expired"
                        ? c.paymentExpired
                        : currentOrder?.status === "failed"
                          ? c.paymentFailed
                          : c.paymentPending}
              </div>
            )}
            {hasDifferentPending && (
              <div className="web-pro-payment-note" role="status">
                <p>{c.pendingOther}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLocalOrderID(status!.pending_order_id);
                    setCheckout(null);
                    setReplacement(null);
                  }}
                >
                  {c.reviewPending}
                </button>
              </div>
            )}
          </div>
          <section className="web-pro-plans" aria-labelledby="web-pro-plans-title">
            <h2 id="web-pro-plans-title">{!status || storeManaged ? c.manage : c.choose}</h2>
            {!status ? null : store ? (
              <>
                <p className="web-pro-payment-note" role="status">
                  {c.store.replace("{store}", store === "app_store" ? "App Store" : "Google Play")}
                </p>
                <a
                  className="web-pro-primary"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={
                    store === "app_store"
                      ? "https://apps.apple.com/account/subscriptions"
                      : "https://play.google.com/store/account/subscriptions"
                  }
                >
                  {store === "app_store" ? "App Store" : "Google Play"}{" "}
                  <span aria-hidden="true">↗</span>
                </a>
              </>
            ) : status.store_pending ? (
              <p className="web-pro-payment-note" role="status">
                {c.storePending}
              </p>
            ) : (
              <>
                <div className="web-pro-options" role="radiogroup" aria-label={c.choose}>
                  {offers.map((offer) => (
                    <label
                      key={offer.id}
                      className={`web-pro-plan ${plan.id === offer.id ? "is-selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="web-pro-plan"
                        value={offer.id}
                        checked={plan.id === offer.id}
                        disabled={busy || !canStartCheckout}
                        onChange={() => {
                          setSelected(offer.id);
                          requestID.current = null;
                          setCheckout(null);
                          setCheckoutError("");
                        }}
                      />
                      <span className="web-pro-plan-name">
                        {offer.duration_months === 1 ? c.monthly : c.yearly}
                      </span>
                      <strong>
                        <bdi>
                          {new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 2 }).format(
                            offer.amount_minor / 100,
                          )}{" "}
                          <small>AFN</small>
                        </bdi>
                      </strong>
                      <span>{offer.duration_months === 1 ? c.month : c.year}</span>
                    </label>
                  ))}
                </div>
                <p className="web-pro-coverage">{c.coverage}</p>
                <p className="web-pro-prepaid">{c.prepaid}</p>
                {!status.checkout_ready && !loading && !failed && (
                  <p className="web-pro-payment-note">{c.notReady}</p>
                )}
                {checkoutError && (
                  <p className="web-pro-payment-note is-warning" role="alert">
                    {checkoutError}
                  </p>
                )}
                {trackedOrderID &&
                  currentOrder?.can_start_new_checkout &&
                  !["paid", "failed"].includes(currentOrder.status) && (
                    <div className="web-pro-payment-note is-warning">
                      <p>{c.replaceWarning}</p>
                      <label className="web-pro-replace">
                        <input
                          type="checkbox"
                          checked={replacement === trackedOrderID}
                          onChange={(event) => {
                            setReplacement(event.target.checked ? trackedOrderID : null);
                            requestID.current = null;
                            setCheckout(null);
                          }}
                        />
                        {c.replaceAcknowledge}
                      </label>
                    </div>
                  )}
                {preparedCheckout ? (
                  <div className="web-pro-checkout" role="status">
                    <strong>{c.checkoutReady}</strong>
                    <p>
                      {c.checkoutPeriod}:{" "}
                      {checkoutPlan.duration_months === 1 ? c.monthly : c.yearly} ·{" "}
                      <bdi>
                        {new Intl.NumberFormat(locale(lang)).format(
                          checkoutPlan.amount_minor / 100,
                        )}{" "}
                        AFN
                      </bdi>
                    </p>
                    <a
                      className="web-pro-primary"
                      href={preparedCheckout.checkout_url}
                      referrerPolicy="origin"
                    >
                      {c.continue} <span aria-hidden="true">↗</span>
                    </a>
                    <p>{c.secure}</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="web-pro-primary"
                    disabled={
                      !status.checkout_ready || loading || busy || failed || !canStartCheckout
                    }
                    onClick={() => void prepareCheckout()}
                  >
                    {busy ? c.preparing : hasPaidTime ? c.extend : c.pay}
                  </button>
                )}
              </>
            )}
            {failed && status && (
              <p className="web-pro-payment-note" role="status">
                {c.error}
              </p>
            )}
            <button
              type="button"
              className="web-pro-refresh"
              disabled={loading}
              onClick={checkStatus}
            >
              {failed ? c.retry : c.refresh}
            </button>
          </section>
          <ul className="web-pro-features">
            {c.features.map((feature) => (
              <li key={feature}>
                <span aria-hidden="true">✓</span>
                {feature}
              </li>
            ))}
          </ul>
        </div>
        <p className="web-pro-phone">{c.phone}</p>
      </main>
    </dialog>
  );
}
