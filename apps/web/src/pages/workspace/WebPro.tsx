import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
  getWebProSalesPhone,
  getWebProStatus,
  selectedWebProPlan,
  webProAccess,
  webProAmount,
  webProCanStartCheckout,
  webProSalesLink,
  validateWebProCheckoutURL,
  webProReturnOrder,
  type WebProCheckout,
  type WebProOrder,
  type WebProPlan,
  type WebProSelection,
  type WebProStatus,
} from "../../lib/web-pro";
import { Icon } from "./WorkspaceUI";
import "./WebPro.css";

const UPDATE_EVENT = "kaata:web-pro-updated";

// One workspace subscription read covers private and shared editors, including portals.
export const WebProAccess = createContext<ReturnType<typeof webProAccess>>("loading");

export function GoldLink() {
  const { t } = useI18n();
  return (
    <Link className="workspace-inline-link" to={WEB_ROUTES.subscription} aria-haspopup="dialog">
      {t("pricing.pro.name")} <ExternalArrow />
    </Link>
  );
}

export function refreshWebProDisplays() {
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

const copies = {
  en: {
    name: "Kaata Gold",
    back: "Back to your kaatas",
    language: "Language",
    intro: "Use Gold on your phone and on the web. Each Kaata’s owner controls team access.",
    manage: "Manage your subscription",
    storePending:
      "Waiting for confirmation of the payment you started on your phone. Check the status again in a few minutes.",
    store:
      "You subscribed through {store}. Manage renewal or cancellation there. Your Gold benefits already apply on the web.",
    monthly: "Monthly",
    yearly: "Yearly",
    month: "1 month",
    year: "12 months",
    save: "Save {amount}",
    total: "Total",
    currentPlan: "Current plan",
    prepaid: "Pay once for the period you choose. Renew only when you want to.",
    choose: "Choose your plan",
    pay: "Subscribe with HesabPay",
    extend: "Extend with HesabPay",
    buyWhatsApp: "Request an invoice on WhatsApp",
    renewWhatsApp: "Request a renewal invoice on WhatsApp",
    salesHint:
      "Review and send the draft in WhatsApp. We’ll check your Kaata account and send an invoice before you pay.",
    salesLoading: "Loading WhatsApp contact…",
    salesUnavailable: "Couldn’t load the Gold sales contact.",
    salesRetry: "Retry WhatsApp contact",
    preparing: "Preparing checkout…",
    continue: "Continue to HesabPay",
    checkoutReady: "Your checkout is ready.",
    secure: "Complete payment on HesabPay’s secure checkout.",
    checkoutPeriod: "Your selected plan",
    notReady: "HesabPay is currently unavailable.",
    noOffers: "No plans are available right now. Please check again later.",
    loading: "Loading subscription…",
    error: "Subscription details could not load. Your web access is still available.",
    checkoutError: "Checkout could not be prepared. Try again or check your subscription status.",
    checkoutPending:
      "Your checkout is still being prepared. Check your subscription status before trying again.",
    refresh: "Check status",
    retry: "Try again",
    expires: "Gold is active until {date}.",
    paymentPending: "Waiting for HesabPay to confirm your payment.",
    paymentConfirmed: "Payment confirmed. Your Gold subscription is active.",
    paymentFailed: "This payment was not completed. You can try again.",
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
    replaceAcknowledge: "I checked HesabPay and wasn’t charged.",
    phone:
      "When Gold ends, you can still view saved inventory and attachments where your Kaata permissions allow it.",
  },
  fa: {
    name: "کاتا گولد",
    back: "بازگشت به کاتاهای شما",
    language: "زبان",
    intro:
      "گولد به حساب شما در تلفون و وب مربوط است. مالک هر کاتا دسترسی اعضای تیم را تعیین می‌کند.",
    manage: "مدیریت اشتراک",
    storePending:
      "منتظر تأیید پرداختی هستیم که در تلفون آغاز کردید. چند دقیقه بعد وضعیت را دوباره بررسی کنید.",
    store:
      "اشتراک شما از طریق {store} خریداری شده است. برای تمدید یا لغو، به همان فروشگاه بروید. گولد در وب نیز فعال است.",
    monthly: "ماهانه",
    yearly: "سالانه",
    month: "۱ ماه",
    year: "۱۲ ماه",
    save: "{amount} صرفه‌جویی",
    total: "مجموع",
    currentPlan: "اشتراک فعلی",
    prepaid: "هزینۀ بستۀ انتخابی را یک‌بار می‌پردازید. تمدید خودکار ندارد.",
    choose: "اشتراک خود را انتخاب کنید",
    pay: "خرید اشتراک با حساب‌پی",
    extend: "تمدید از طریق حساب‌پی",
    buyWhatsApp: "درخواست فاکتور در واتساپ",
    renewWhatsApp: "درخواست فاکتور تمدید در واتساپ",
    salesHint:
      "پیام آماده را در واتساپ بخوانید و بفرستید. پیش از پرداخت، حساب کاتای شما را بررسی می‌کنیم و فاکتور می‌فرستیم.",
    salesLoading: "در حال دریافت شمارۀ واتساپ…",
    salesUnavailable: "شمارۀ فروش گولد دریافت نشد.",
    salesRetry: "دریافت دوبارۀ شمارۀ واتساپ",
    preparing: "آماده‌سازی پرداخت…",
    continue: "ادامه در حساب‌پی",
    checkoutReady: "صفحۀ پرداخت شما آماده است.",
    secure: "پرداخت را در صفحۀ امن حساب‌پی تکمیل کنید.",
    checkoutPeriod: "اشتراک انتخاب‌شدۀ شما",
    notReady: "پرداخت با حساب‌پی فعلاً در دسترس نیست.",
    noOffers: "فعلاً بسته‌ای در دسترس نیست. لطفاً بعداً دوباره بررسی کنید.",
    loading: "اشتراک بارگذاری می‌شود…",
    error: "جزئیات اشتراک بارگذاری نشد. دسترسی شما به وب همچنان باز است.",
    checkoutError: "صفحۀ پرداخت آماده نشد. دوباره کوشش کنید یا وضعیت اشتراک را بررسی کنید.",
    checkoutPending:
      "صفحۀ پرداخت هنوز آماده می‌شود. پیش از کوشش دوباره، وضعیت اشتراک را بررسی کنید.",
    refresh: "بررسی وضعیت",
    retry: "کوشش دوباره",
    expires: "اشتراک گولد تا {date} فعال است.",
    paymentPending: "منتظر تأیید پرداخت شما از طرف حساب‌پی هستیم.",
    paymentConfirmed: "پرداخت تأیید شد. اشتراک گولد شما فعال است.",
    paymentFailed: "این پرداخت تکمیل نشد. می‌توانید دوباره کوشش کنید.",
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
    replaceAcknowledge: "حساب‌پی را بررسی کردم و پولی از حسابم کم نشده است.",
    phone:
      "پس از پایان گولد، اگر صلاحیت آن را در کاتا دارید، همچنان می‌توانید موجودی و پیوست‌های ذخیره‌شده را ببینید.",
  },
  ps: {
    name: "کاټه ګولډ",
    back: "بېرته خپلو کاتاګانو ته",
    language: "ژبه",
    intro: "ګولډ په موبایل او وېب کې ستاسو له حساب سره تړلی دی. د هرې کاټې مالک د ټیم لاسرسی ټاکي.",
    manage: "د ګډون اداره",
    storePending:
      "موږ د هغې تادیې تایید ته په تمه یو چې تاسو په موبایل کې پیل کړې ده. څو دقیقې وروسته حالت بیا وګورئ.",
    store:
      "تاسو د {store} له لارې ګډون کړی دی. هلته یې نوی یا لغوه کړئ. ګولډ په وېب کې هم فعال دی.",
    monthly: "میاشتنی",
    yearly: "کلنی",
    month: "۱ میاشت",
    year: "۱۲ میاشتې",
    save: "{amount} سپما",
    total: "ټولټال",
    currentPlan: "اوسنی ګډون",
    prepaid: "د ټاکلې مودې لپاره یو ځل پیسې ورکوئ. ګډون په خپله نه نوي کېږي.",
    choose: "خپل ګډون وټاکئ",
    pay: "د حساب‌پی له لارې ګډون",
    extend: "د حساب‌پی له لارې تمدید",
    buyWhatsApp: "په واټس‌اپ کې بل وغواړئ",
    renewWhatsApp: "په واټس‌اپ کې د تمدید بل وغواړئ",
    salesHint:
      "چمتو شوی پیغام په واټس‌اپ کې ولولئ او واستوئ. له تادیې مخکې به ستاسو د کاټې حساب وګورو او بل به درولېږو.",
    salesLoading: "د واټس‌اپ شمېره رااخیستل کېږي…",
    salesUnavailable: "د ګولډ د پلور شمېره ترلاسه نه شوه.",
    salesRetry: "د واټس‌اپ شمېرې لپاره بیا هڅه وکړئ",
    preparing: "د پیسو پاڼه چمتو کېږي…",
    continue: "په حساب‌پی کې دوام",
    checkoutReady: "ستاسو د پیسو پاڼه چمتو ده.",
    secure: "پیسې د حساب‌پی په خوندي پاڼه کې ورکړئ.",
    checkoutPeriod: "ستاسو ټاکل شوی ګډون",
    notReady: "اوس د حساب‌پی له لارې تادیه نشته.",
    noOffers: "اوس کوم پلان نشته. مهرباني وکړئ وروسته بیا وګورئ.",
    loading: "ګډون بارېږي…",
    error: "د ګډون معلومات بار نه شول. وېب ته ستاسو لاسرسی لا هم شته.",
    checkoutError: "د پیسو پاڼه چمتو نه شوه. بیا هڅه وکړئ یا د ګډون حالت وګورئ.",
    checkoutPending: "د پیسو پاڼه لا چمتو کېږي. تر بیا هڅې مخکې د ګډون حالت وګورئ.",
    refresh: "حالت وګورئ",
    retry: "بیا هڅه",
    expires: "ګولډ تر {date} پورې فعال دی.",
    paymentPending: "د حساب‌پی له خوا ستاسو د تادیې تایید ته په تمه یو.",
    paymentConfirmed: "پیسې تایید شوې. ستاسو ګولډ ګډون فعال دی.",
    paymentFailed: "دا تادیه بشپړه نه شوه. بیا هڅه کولی شئ.",
    paymentExpired:
      "د دې تادیې د تړوني موده پای ته رسېدلې. پیل شوې تادیه لا هم تایید کېدای شي. تر بلې تادیې مخکې حالت وګورئ.",
    paymentUnknown: "دا تادیه مو لا ونه کتله. خپلې کاتاګانې وکاروئ او لږ وروسته حالت بیا وګورئ.",
    paymentNotFound: "دا تړونی ستاسو د حساب له تادیې سره سمون نه خوري. لاندې خپل ګډون ټاکلی شئ.",
    pendingOther:
      "ستاسو د حساب بله تادیه لا هم تایید ته په تمه ده. د نوې تادیې د پاڼې تر پرانیستلو مخکې هغه وګورئ.",
    reviewPending: "پخوانۍ تادیه وګورئ",
    replaceWarning:
      "د پخوانۍ تادیې د پاڼې موده پای ته رسېدلې، خو پیل شوې تادیه لا هم تایید کېدای شي. تر بلې تادیې مخکې حساب‌پی وګورئ.",
    replaceAcknowledge: "حساب‌پی مې وکوت او پیسې رانه نه دي ګرځېدلې.",
    phone: "د ګولډ له پای وروسته، که په کاټه کې یې اجازه لرئ، خوندي شوې زېرمه او ضمیمې لیدلی شئ.",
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

function formatPrice(minor: number, lang: Lang) {
  return `${webProAmount(minor, lang)} AFN`;
}

function ExternalArrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      className="inline-block shrink-0"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.5"
    >
      <path d="M5 15 15 5M6 5h9v9" />
    </svg>
  );
}

function PlanOptions({
  offers,
  plan,
  disabled,
  onSelect,
}: {
  offers: readonly WebProPlan[];
  plan?: WebProPlan;
  disabled: boolean;
  onSelect: (plan: WebProPlan) => void;
}) {
  const { lang } = useI18n();
  const c = copies[lang];
  const monthly = offers.find((offer) => offer.duration_months === 1);
  return (
    <div className="web-pro-options" role="radiogroup" aria-label={c.choose}>
      {offers.map((offer) => {
        const yearly = offer.duration_months === 12;
        const savings = yearly && monthly ? monthly.amount_minor * 12 - offer.amount_minor : 0;
        return (
          <label
            key={offer.id}
            className={`web-pro-plan ${plan?.id === offer.id ? "is-selected" : ""}`}
          >
            <input
              type="radio"
              name="web-pro-plan"
              value={offer.id}
              checked={plan?.id === offer.id}
              disabled={disabled}
              onChange={() => onSelect(offer)}
            />
            <span className="web-pro-plan-name">
              {yearly ? c.yearly : c.monthly}
              {savings > 0 && (
                <small>
                  {c.save.replace("{amount}", `\u2066${formatPrice(savings, lang)}\u2069`)}
                </small>
              )}
            </span>
            <bdi dir="ltr">{formatPrice(offer.amount_minor, lang)}</bdi>
          </label>
        );
      })}
    </div>
  );
}

function PlanLoading({ label }: { label: string }) {
  return (
    <div className="web-pro-loading" role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="web-pro-options">
        <div className="web-pro-plan" />
        <div className="web-pro-plan" />
      </div>
      <div aria-hidden="true" className="web-pro-total" />
      <div aria-hidden="true" className="web-pro-primary" />
      <div aria-hidden="true" className="web-pro-primary" />
    </div>
  );
}

function WebProSalesAction({
  plan,
  active,
  disabled,
}: {
  plan: WebProPlan;
  active: boolean;
  disabled: boolean;
}) {
  const { lang } = useI18n();
  const copy = copies[lang];
  const [attempt, setAttempt] = useState(0);
  const [contact, setContact] = useState<{ attempt: number; phone: string | null }>();

  useEffect(() => {
    const controller = new AbortController();
    void getWebProSalesPhone(controller.signal).then(
      (phone) => {
        if (!controller.signal.aborted) setContact({ attempt, phone });
      },
      () => {
        if (!controller.signal.aborted) setContact({ attempt, phone: null });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const label = active ? copy.renewWhatsApp : copy.buyWhatsApp;
  if (contact?.attempt !== attempt)
    return (
      <button type="button" className="web-pro-primary" disabled aria-busy="true">
        <span className="sr-only">{copy.salesLoading}</span>
        <span aria-hidden="true">{label}</span>
        <ExternalArrow />
      </button>
    );
  if (!contact.phone)
    return (
      <div>
        <p className="web-pro-payment-note" role="status">
          {copy.salesUnavailable}
        </p>
        <button
          type="button"
          className="web-pro-primary"
          disabled={disabled}
          onClick={() => setAttempt((value) => value + 1)}
        >
          {copy.salesRetry}
        </button>
      </div>
    );
  return (
    <>
      {disabled ? (
        <button type="button" className="web-pro-primary" disabled>
          {label} <ExternalArrow />
        </button>
      ) : (
        <a
          className="web-pro-primary"
          href={webProSalesLink(contact.phone, plan, active, lang)}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby="web-pro-sales-hint"
        >
          {label} <ExternalArrow />
        </a>
      )}
      <p id="web-pro-sales-hint" className="web-pro-prepaid">
        {copy.salesHint}
      </p>
    </>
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

export function WebProPage({ session, returnPath }: { session: WebSession; returnPath: string }) {
  const { lang, setLang, t } = useI18n();
  const c = copies[lang];
  const navigate = useNavigate();
  const location = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const { status, loading, failed, refresh, access } = useWebProStatus(session);
  const [selected, setSelected] = useState<WebProSelection>();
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
  const offers = status?.plans ?? [];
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
  const orderMissing = !!trackedOrderID && missingOrderID === trackedOrderID;
  const orderFailed =
    !!trackedOrderID &&
    (failedOrderID === trackedOrderID ||
      (orderMissing &&
        (localOrderID === trackedOrderID || status?.pending_order_id === trackedOrderID)));
  const orderNotFound = orderMissing && !orderFailed;
  const hasDifferentPending =
    !storeManaged && !!status?.pending_order_id && status.pending_order_id !== trackedOrderID;
  const canStartCheckout =
    !!status &&
    !storeManaged &&
    !orderFailed &&
    !hasDifferentPending &&
    webProCanStartCheckout(
      !!trackedOrderID,
      currentOrder?.status ?? null,
      orderNotFound,
      currentOrder?.can_start_new_checkout,
      replacement === trackedOrderID,
    );
  const plan = selectedWebProPlan(offers, selected, active, canStartCheckout);
  // Drop the old choice even if a pending order disappears before its lookup
  // finishes, or a previously withdrawn price becomes available again.
  useLayoutEffect(() => {
    if (selected && !plan) {
      setSelected(undefined);
      requestID.current = null;
      setCheckoutError("");
    }
  }, [selected, plan]);
  let preparedCheckout: WebProCheckout | null = null;
  if (
    status &&
    !storeManaged &&
    !orderFailed &&
    !orderNotFound &&
    !hasDifferentPending &&
    !currentOrder?.can_start_new_checkout &&
    !["paid", "failed", "expired"].includes(currentOrder?.status ?? "")
  ) {
    const checkoutURL = currentOrder?.checkout_url;
    if (trackedOrderID && checkoutURL) {
      try {
        preparedCheckout = {
          order_id: trackedOrderID,
          checkout_url: validateWebProCheckoutURL(checkoutURL, status.checkout_hosts),
        };
      } catch {
        /* Leave an invalid provider link unavailable. */
      }
    }
  }
  // An existing order may predate a price change or the withdrawal of an offer.
  // Never show today's default price for a checkout that already has a total.
  const orderPlan = currentOrder
    ? { id: currentOrder.plan_id, amount_minor: currentOrder.amount_minor }
    : null;
  const review = !canStartCheckout && !!trackedOrderID;
  const replaceable =
    !orderFailed &&
    !hasDifferentPending &&
    currentOrder?.can_start_new_checkout &&
    !["paid", "failed"].includes(currentOrder.status);
  const waitingForOrder = review && !orderPlan && !orderFailed && !hasDifferentPending;
  const total = review ? orderPlan : plan;
  const offerWhatsApp = canStartCheckout && !preparedCheckout;

  useLayoutEffect(() => {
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
    if (!status?.checkout_ready || loading || failed || busy || !plan || !canStartCheckout) return;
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
        // Creation returns a URL but no price. Wait for the order read so the
        // term, total and link always come from the same confirmed order.
        requestID.current = null;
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
        navigate(returnPath, { replace: true });
      }}
    >
      <header className="web-pro-header">
        <Link to={returnPath} replace className="web-pro-brand">
          <BrandLogo className="h-8 w-8" />
          {t("brand.wordmark")}
        </Link>
        <Link className="web-pro-back" to={returnPath} replace>
          <Icon name="back" />
          {c.back}
        </Link>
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
      </header>
      <main className="web-pro-content">
        <div className="web-pro-intro">
          <h1 id="web-pro-title" tabIndex={-1}>
            <svg
              viewBox="0 0 24 24"
              fill="#ffdb89"
              stroke="#1e1d1b"
              strokeWidth="1.4"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 9 6 4h12l4 5-10 12L2 9Zm0 0h20M12 21 8 9l4-5 4 5-4 12" />
            </svg>
            {c.name}
          </h1>
          <p>{c.intro}</p>
        </div>
        <section className="web-pro-plans" aria-labelledby="web-pro-plans-title">
          <h2 id="web-pro-plans-title">
            {storeManaged || (failed && !status) || hasDifferentPending
              ? c.manage
              : review
                ? c.checkoutPeriod
                : c.choose}
          </h2>
          {!failed && (!status || waitingForOrder) ? (
            <PlanLoading label={c.loading} />
          ) : (
            status && (
              <>
                {trackedOrderID && !replaceable && (
                  <div className="web-pro-payment-note" role="status">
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
                              : preparedCheckout && trackedOrderID !== returnOrder
                                ? c.checkoutReady
                                : c.paymentPending}
                  </div>
                )}
                {hasDifferentPending && (
                  <div className="web-pro-payment-note" role="status">
                    <p>{c.pendingOther}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalOrderID(status.pending_order_id);
                        setReplacement(null);
                      }}
                    >
                      {c.reviewPending}
                    </button>
                  </div>
                )}
                {store ? (
                  <>
                    <p className="web-pro-payment-note" role="status">
                      {c.store.replace(
                        "{store}",
                        store === "app_store" ? "App Store" : "Google Play",
                      )}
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
                      {store === "app_store" ? "App Store" : "Google Play"} <ExternalArrow />
                    </a>
                  </>
                ) : status.store_pending ? (
                  <p className="web-pro-payment-note" role="status">
                    {c.storePending}
                  </p>
                ) : (
                  <>
                    {trackedOrderID && replaceable && (
                      <div className="web-pro-payment-note">
                        <p>{c.replaceWarning}</p>
                        <label className="web-pro-replace">
                          <input
                            type="checkbox"
                            checked={replacement === trackedOrderID}
                            onChange={(event) => {
                              setReplacement(event.target.checked ? trackedOrderID : null);
                              requestID.current = null;
                            }}
                          />
                          {c.replaceAcknowledge}
                        </label>
                      </div>
                    )}
                    {!review && offers.length > 0 && (
                      <PlanOptions
                        offers={offers}
                        plan={plan}
                        disabled={busy || loading || failed || !canStartCheckout}
                        onSelect={(offer) => {
                          setSelected({ plan: offer, renewal: active });
                          requestID.current = null;
                          setCheckoutError("");
                        }}
                      />
                    )}
                    {total && (
                      <div className="web-pro-total" aria-live="polite" aria-atomic="true">
                        <span>
                          {c.total}{" "}
                          <span>· {total.id === "web_pro_monthly" ? c.month : c.year}</span>
                        </span>
                        <bdi dir="ltr">{formatPrice(total.amount_minor, lang)}</bdi>
                      </div>
                    )}
                    {!review && !failed && !offers.length && (
                      <p className="web-pro-payment-note" role="status">
                        {c.noOffers}
                      </p>
                    )}
                    {plan && !status.checkout_ready && !failed && !review && (
                      <p className="web-pro-payment-note">{c.notReady}</p>
                    )}
                    {checkoutError && (
                      <p className="web-pro-payment-note" role="alert">
                        {checkoutError}
                      </p>
                    )}
                    {offerWhatsApp && plan && (
                      <WebProSalesAction
                        plan={plan}
                        active={active}
                        disabled={loading || busy || failed}
                      />
                    )}
                    {preparedCheckout ? (
                      <>
                        {loading || failed ? (
                          <button
                            type="button"
                            className="web-pro-primary"
                            disabled
                            aria-busy={loading}
                          >
                            {c.continue} <ExternalArrow />
                          </button>
                        ) : (
                          <a
                            className="web-pro-primary"
                            href={preparedCheckout.checkout_url}
                            referrerPolicy="origin"
                          >
                            {c.continue} <ExternalArrow />
                          </a>
                        )}
                        <p className="web-pro-prepaid">{c.secure}</p>
                      </>
                    ) : (
                      !review &&
                      offers.length > 0 && (
                        <>
                          {plan && status.checkout_ready && (
                            <button
                              type="button"
                              className={
                                offerWhatsApp
                                  ? "web-pro-primary web-pro-secondary"
                                  : "web-pro-primary"
                              }
                              disabled={loading || busy || failed || !canStartCheckout}
                              onClick={() => void prepareCheckout()}
                            >
                              <Icon name="subscription" />
                              {busy ? c.preparing : hasPaidTime ? c.extend : c.pay}
                            </button>
                          )}
                          <p className="web-pro-prepaid">
                            {!plan && status.checkout_ready ? t("pricing.pro.account") : c.prepaid}
                          </p>
                        </>
                      )
                    )}
                  </>
                )}
              </>
            )
          )}
          {failed && (
            <p className="web-pro-payment-note" role="alert">
              {c.error}
            </p>
          )}
          <div className="web-pro-account">
            <div role="status">
              {status &&
                (active && status.subscription_expires_at ? (
                  c.expires.replace("{date}", expiresAt(status.subscription_expires_at, lang))
                ) : (
                  <>
                    {c.currentPlan} <strong>{t("pricing.free.name")}</strong>
                  </>
                ))}
            </div>
            <button
              type="button"
              className="web-pro-refresh"
              disabled={loading}
              aria-busy={loading}
              onClick={checkStatus}
            >
              <Icon name="refresh" />
              {failed ? c.retry : c.refresh}
            </button>
          </div>
        </section>
        <div className="web-pro-features">
          <ul>
            {(
              [
                "pricing.pro.item4",
                "pricing.pro.item5",
                "pricing.pro.item3",
                "pricing.pro.item1",
                "pricing.pro.item2",
              ] as const
            ).map((key) => (
              <li key={key}>
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m4 10 4 4 8-9" />
                </svg>
                {t(key)}
              </li>
            ))}
          </ul>
          <p>{c.phone}</p>
        </div>
      </main>
    </dialog>
  );
}
