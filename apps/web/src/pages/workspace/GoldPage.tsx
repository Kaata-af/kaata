import {
  ArrowUpRight,
  Boxes,
  Camera,
  ChartNoAxesColumn,
  Check,
  LoaderCircle,
  MegaphoneOff,
  Mic,
  Send,
  ShieldCheck,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { GoldBars } from "../../components/GoldIcon";
import { WhatsAppGlyph, WhatsAppLink } from "../../components/WhatsApp";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { formatCalendarDate } from "../../lib/mobile-domain";
import { cameFromApp } from "../../lib/mobile-gold-handoff";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { WEB_ROUTES, WORKSPACE_PATHS } from "../../lib/web-routes";
import {
  DEFAULT_WEB_PRO_SALES_CONTACT,
  getWebProOrder,
  getWebProSalesContact,
  selectedWebProPlan,
  startWebProCheckout,
  WEB_PRO_TERMS,
  webProGiftUntil,
  webProLinkTerm,
  webProOrderState,
  webProPaidUntil,
  webProAccountCode,
  webProPaymentHelpDraft,
  webProPayStep,
  webProPrice,
  webProReturnOrder,
  webProReturnUnpaid,
  webProSalesDraft,
  webProSupportDraft,
  webProYearOffer,
  type WebProChatDraft,
  type WebProOrder,
  type WebProPlan,
  type WebProSalesContact,
  type WebProSelection,
  type WebProStatus,
  type WebProTerm,
} from "../../lib/web-pro";
import { goldCopy } from "./gold-copy";
import { goldSearch, goldView } from "./gold-view";
import { InventoryModuleVisible } from "./use-inventory";
import { refreshWebProDisplays, useWebProStatus } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import "./GoldPage.css";

type Copy = (typeof goldCopy)["en"];
const DAY = 86_400_000;

function goldDate(value: number | string, lang: Lang) {
  const time = typeof value === "string" ? Date.parse(value) : value;
  return formatCalendarDate(time, lang, lang === "en" ? "gregorian" : "jalali");
}
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
const orderPeriod = (order: WebProOrder, c: Copy) =>
  order.plan_id === "web_pro_monthly" ? c.month : c.year;

function useSalesContact() {
  const [contact, setContact] = useState(DEFAULT_WEB_PRO_SALES_CONTACT);
  useEffect(() => {
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void getWebProSalesContact(controller.signal).then(
        (settings) => {
          if (!controller.signal.aborted) setContact(settings);
        },
        () => {},
      );
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      request?.abort();
      window.removeEventListener("focus", load);
    };
  }, []);
  return contact;
}

function GoldChatLink({
  draft,
  children,
  ...props
}: { draft: WebProChatDraft } & Omit<ComponentProps<"a">, "href">) {
  if (draft.channel === "telegram")
    return (
      <a {...props} href={draft.href} target="_blank" rel="noopener noreferrer">
        <Send aria-hidden="true" /> {children}
      </a>
    );
  return (
    <WhatsAppLink {...props} phone={draft.phone} text={draft.text}>
      <WhatsAppGlyph /> {children}
    </WhatsAppLink>
  );
}

// HesabPay's answer reaches the server a moment after the customer is back.
// Ask often at first, then less, and again whenever the page is looked at.
const SLOW_AFTER = 8;
function wait(checks: number) {
  return checks < 10 ? 2000 : checks < 20 ? 4000 : checks < 28 ? 8000 : 0;
}
function useWebProOrder(
  session: WebSession,
  id: string | null,
  returned: boolean,
  refresh: () => Promise<WebProStatus | null>,
) {
  const [state, setState] = useState<{
    id: string;
    order: WebProOrder | null;
    problem?: "missing" | "unread";
    checks: number;
  } | null>(null);
  const [round, setRound] = useState(0);
  const check = useCallback(() => {
    setState((last) => last && { ...last, problem: undefined, checks: 0 });
    setRound((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checks = 0;
    const read = async () => {
      let order: WebProOrder | null = null;
      let problem: "missing" | "unread" | undefined;
      try {
        order = await getWebProOrder(session, id, controller.signal);
        // The last screen needs the new date, so read both before showing it.
        if (order.status === "paid" && !(await refresh())) {
          order = null;
          problem = "unread";
        }
      } catch (error) {
        const missing =
          error instanceof WebApiError && error.status === 404 && error.code === "order_not_found";
        problem = missing ? "missing" : "unread";
      }
      if (controller.signal.aborted) return;
      checks++;
      setState((last) => ({
        id,
        order: order ?? (last?.id === id && problem !== "missing" ? last.order : null),
        problem,
        checks,
      }));
      if (problem === "missing" || order?.status === "paid") return;
      if (!returned && order?.can_start_new_checkout) return;
      if (wait(checks)) timer = setTimeout(() => void read(), wait(checks));
    };
    void read();
    const again = (event: Event) => {
      if (event.type === "focus" || (event as PageTransitionEvent).persisted) check();
    };
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", again);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", again);
    };
  }, [session, id, returned, refresh, round, check]);
  const current = state?.id === id ? state : null;
  return {
    order: current?.order ?? null,
    missing: current?.problem === "missing",
    unread: current?.problem === "unread",
    slow: (current?.checks ?? 0) >= SLOW_AFTER,
    check,
  };
}

function HesabPayLink(props: ComponentProps<"a">) {
  // HesabPay checks which site a customer comes from. It gets the site's
  // address and nothing of the page.
  return <a {...props} referrerPolicy="origin" />;
}

function Steps({ at }: { at: 1 | 2 }) {
  const { lang } = useI18n();
  const c = goldCopy[lang];
  return (
    <ol className="gold-steps">
      {c.steps.map((step, index) => (
        <li
          key={step}
          data-done={index < at || undefined}
          aria-current={index === at ? "step" : undefined}
        >
          <span>{index < at ? <Check aria-hidden="true" /> : <NumberIn value={index + 1} />}</span>
          {step}
        </li>
      ))}
    </ol>
  );
}

function NumberIn({ value }: { value: number }) {
  const { lang } = useI18n();
  return <>{value.toLocaleString(lang === "en" ? "en" : "fa-AF")}</>;
}

function PlanCard({
  term,
  plan,
  plans,
  active,
}: {
  term: WebProTerm;
  plan: WebProPlan;
  plans: readonly WebProPlan[];
  active: boolean;
}) {
  const { lang } = useI18n();
  const c = goldCopy[lang];
  const { state } = useLocation();
  const year = term === "year" ? webProYearOffer(plans) : null;
  const label = active
    ? { month: c.renewMonth, year: c.renewYear }
    : { month: c.getMonth, year: c.getYear };
  return (
    <section className="gold-plan" data-term={term}>
      <h2>
        {c[term]}
        {year?.monthsPaid && (
          <span className="gold-tag">
            {fill(c.yearDeal, {
              count: year.monthsPaid.toLocaleString(lang === "en" ? "en" : "fa-AF"),
            })}
          </span>
        )}
      </h2>
      <strong>{webProPrice(plan.amount_minor, lang)}</strong>
      <p>
        {term === "month"
          ? c.monthNote
          : year && fill(c.yearNote, { amount: webProPrice(year.perMonth, lang) })}
      </p>
      <Link
        className="gold-button"
        data-look={term === "year" ? "outline" : undefined}
        to={{ search: `?plan=${term}` }}
        state={{ ...state, goldSteps: 1 }}
      >
        {label[term]}
      </Link>
    </section>
  );
}

const featureIcons = {
  stock: Boxes,
  charts: ChartNoAxesColumn,
  photos: Camera,
  voice: Mic,
  ad: MegaphoneOff,
};

function PlansView({
  status,
  active,
  locked,
  notice,
  title,
}: {
  status: WebProStatus | null;
  active: boolean;
  locked: boolean;
  notice: ReactNode;
  title: ReactNode;
}) {
  const { lang } = useI18n();
  const c = goldCopy[lang];
  const gift = webProGiftUntil(status);
  const plans = (["month", "year"] as const).flatMap((term) => {
    const plan = status?.plans.find((offer) => offer.duration_months === WEB_PRO_TERMS[term]);
    return plan ? [{ term, plan }] : [];
  });
  return (
    <>
      <div className="gold-intro">
        <GoldBars className="gold-mark" />
        {title}
        <p>
          {active && status?.subscription_expires_at
            ? fill(c.activeIntro, { date: goldDate(status.subscription_expires_at, lang) })
            : c.intro}
        </p>
        {locked && !active && <p className="gold-tag">{c.locked}</p>}
      </div>
      {notice}
      {gift && (
        <p className="gold-notice" role="status">
          {fill(c.gift, { date: goldDate(gift, lang) })}
        </p>
      )}
      {!status ? (
        <div className="gold-plans" role="status" aria-label={c.loading}>
          <div className="gold-plan" data-loading="" aria-hidden="true" />
          <div className="gold-plan" data-loading="" aria-hidden="true" />
        </div>
      ) : plans.length ? (
        <>
          <div className="gold-plans">
            {plans.map((offer) => (
              <PlanCard key={offer.term} {...offer} plans={status.plans} active={active} />
            ))}
          </div>
          <p className="gold-small">
            {c.once}
            {status.checkout_ready && <span>{c.ways}</span>}
          </p>
        </>
      ) : (
        <p className="gold-notice" role="status">
          {c.noOffers}
        </p>
      )}
      <section className="gold-features">
        <h2>{c.includes}</h2>
        <ul>
          {(Object.keys(featureIcons) as (keyof typeof featureIcons)[]).map((key) => {
            const FeatureIcon = featureIcons[key];
            const [name, body] = c.features[key];
            return (
              <li key={key}>
                <FeatureIcon aria-hidden="true" />
                <div>
                  <h3>{name}</h3>
                  <p>{body}</p>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="gold-small">
          {c.free} {c.after}
        </p>
      </section>
    </>
  );
}

function PayView({
  session,
  status,
  plan,
  active,
  salesContact,
  title,
  onBack,
  onChanged,
  refresh,
}: {
  session: WebSession;
  status: WebProStatus;
  plan: WebProPlan;
  active: boolean;
  salesContact: WebProSalesContact;
  title: ReactNode;
  onBack: () => void;
  onChanged: () => void;
  refresh: () => Promise<WebProStatus | null>;
}) {
  const { lang } = useI18n();
  const c = goldCopy[lang];
  // The price and the kind of purchase on the screen when the customer came
  // here. If either changes, this is no longer what they agreed to.
  const [agreed] = useState<WebProSelection>({ plan, renewal: active });
  const changed = !selectedWebProPlan(status.plans, agreed, active);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState<WebProOrder | null>(null);
  const [problem, setProblem] = useState<"error" | "errorPending" | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const anchor = useRef<HTMLAnchorElement>(null);
  const requestID = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const amount = webProPrice(plan.amount_minor, lang);
  const gift = webProGiftUntil(status);
  const paidUntil = webProPaidUntil(status, plan);
  const until = Math.max(paidUntil, gift ?? 0);
  const { name, email, username, phone: ownPhone } = session.user;
  const contact = email ?? username ?? ownPhone;
  const accountCode = webProAccountCode(session);
  const salesDraft = webProSalesDraft(salesContact, plan, active, lang, accountCode);

  useEffect(() => {
    if (changed) onChanged();
  }, [changed, onChanged]);
  useEffect(() => {
    if (link) anchor.current?.click();
  }, [link]);
  useEffect(() => {
    // The browser can bring this page back exactly as it was left.
    const shown = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setBusy(false);
      setLink(null);
      void refresh();
    };
    window.addEventListener("pageshow", shown);
    return () => {
      request.current?.abort();
      window.removeEventListener("pageshow", shown);
    };
  }, [refresh]);

  async function pay(notCharged = false) {
    if (busy || changed) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusy(true);
    setProblem(null);
    try {
      let current: WebProStatus | null = status;
      for (let round = 1; ; round++) {
        const pending: WebProOrder | null = current.pending_order_id
          ? await getWebProOrder(session, current.pending_order_id, signal)
          : null;
        const step = webProPayStep(pending, plan, current.checkout_hosts, notCharged);
        if (step.kind === "ask") {
          setQuestion(pending);
          setBusy(false);
          return;
        }
        if (step.kind === "open") {
          setLink(step.url);
          return;
        }
        try {
          // A lost answer is asked for again under the same ID, so it can
          // never become a second payment.
          requestID.current ??= crypto.randomUUID();
          const checkout = await startWebProCheckout(
            session,
            plan,
            requestID.current,
            current.checkout_hosts,
            step.replaces,
            signal,
          );
          requestID.current = null;
          setLink(checkout.checkout_url);
          return;
        } catch (error) {
          if (error instanceof WebApiError && error.status !== 0) requestID.current = null;
          // Another tab may have a payment open. Look once, then decide again.
          const pendingElsewhere =
            error instanceof WebApiError && error.code === "checkout_pending" && round === 1;
          const next = pendingElsewhere ? await refresh() : null;
          if (!next?.pending_order_id || next.pending_order_id === current.pending_order_id)
            throw error;
          const other = await getWebProOrder(session, next.pending_order_id, signal);
          if (webProOrderState(other, next.checkout_hosts) === "unopened") throw error;
          current = next;
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      const waiting = error instanceof WebApiError && error.code === "checkout_pending";
      setProblem(waiting ? "errorPending" : "error");
      setBusy(false);
      void refresh();
    }
  }

  return (
    <>
      <div className="gold-intro">{title}</div>
      <dl className="gold-summary">
        <div className="gold-summary-total">
          <dt>
            <GoldBars />
            <span>
              {c.name}
              <span>
                <b>{plan.duration_months === 1 ? c.month : c.year}</b>
                <button type="button" className="gold-link" onClick={onBack}>
                  {c.change}
                </button>
              </span>
            </span>
          </dt>
          <dd>{amount}</dd>
        </div>
        <div>
          <dt>{c.until}</dt>
          <dd>
            {goldDate(until, lang)}
            {lang !== "en" && <small>{formatCalendarDate(until, lang, "gregorian")}</small>}
          </dd>
        </div>
        {(name || contact) && (
          <div>
            <dt>{c.account}</dt>
            <dd>
              <bdi>{name ?? contact}</bdi>
              {name && contact && (
                <small>
                  <bdi dir="ltr">{contact}</bdi>
                </small>
              )}
            </dd>
          </div>
        )}
      </dl>
      {gift && gift >= paidUntil && (
        <p className="gold-notice" role="status">
          {fill(c.noExtra, { date: goldDate(gift, lang) })}
        </p>
      )}
      {status.checkout_ready ? (
        <section className="gold-way" aria-labelledby="gold-hesab">
          {question ? (
            <div role="alert">
              <h2 id="gold-hesab">{c.askTitle}</h2>
              <p>
                {fill(c.askBody, {
                  amount: webProPrice(question.amount_minor, lang),
                  date: goldDate(question.created_at, lang),
                })}
              </p>
              <button
                type="button"
                className="gold-button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void pay(true)}
              >
                {busy && <LoaderCircle className="gold-spin" aria-hidden="true" />}
                {busy ? c.opening : c.askNo}
              </button>
              <GoldChatLink
                className="gold-button"
                data-look="outline"
                draft={webProPaymentHelpDraft(salesContact, lang, accountCode, question)}
              >
                {c.askYes}
              </GoldChatLink>
            </div>
          ) : (
            <>
              <h2 id="gold-hesab">{c.hesab}</h2>
              <ol>
                {c.hesabSteps.map((step) => (
                  <li key={step}>{fill(step, { amount })}</li>
                ))}
              </ol>
              <button
                type="button"
                className="gold-button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void pay()}
              >
                {busy && <LoaderCircle className="gold-spin" aria-hidden="true" />}
                {busy ? c.opening : fill(c.pay, { amount })}
              </button>
            </>
          )}
          {link && (
            <HesabPayLink ref={anchor} className="gold-link" href={link}>
              {c.openHere}
              <ArrowUpRight aria-hidden="true" />
            </HesabPayLink>
          )}
          {problem && (
            <p className="gold-notice" data-look="error" role="alert">
              {c[problem]}
            </p>
          )}
          <p className="gold-safe">
            <ShieldCheck aria-hidden="true" />
            {c.pin}
          </p>
        </section>
      ) : (
        <p className="gold-notice" role="status">
          {c.closed}
        </p>
      )}
      <section className="gold-way" aria-labelledby="gold-other">
        <h2 id="gold-other">{status.checkout_ready ? c.noHesab : c.other}</h2>
        <p>
          {status.checkout_ready && `${c.otherWays} `}
          {c.otherNote}
        </p>
        <GoldChatLink
          className="gold-button"
          data-look={status.checkout_ready ? "outline" : undefined}
          draft={salesDraft}
        >
          {salesDraft.channel === "telegram" ? c.telegram : c.whatsapp}
        </GoldChatLink>
        <p className="gold-small">{c.otherReady}</p>
      </section>
    </>
  );
}

function ConfirmView({
  order,
  unpaid,
  unread,
  slow,
  hosts,
  help,
  title,
  onCheck,
  onPlans,
}: {
  order: WebProOrder | null;
  unpaid: boolean;
  unread: boolean;
  slow: boolean;
  hosts: readonly string[];
  help: WebProChatDraft;
  title: (text: string) => ReactNode;
  onCheck: () => void;
  onPlans: () => void;
}) {
  const { lang } = useI18n();
  const c = goldCopy[lang];
  const state = order && webProOrderState(order, hosts);
  const stopped = !!order && (unpaid || state === "failed");
  const kind = stopped
    ? "unpaid"
    : unread && !order
      ? "unread"
      : slow || state === "ended"
        ? "slow"
        : "checking";
  return (
    <>
      <Steps at={kind === "unpaid" ? 1 : 2} />
      <div className="gold-result" data-kind={kind} role="status">
        <span className="gold-result-mark">
          <GoldBars />
        </span>
        {title(c[kind])}
        <p>{c[`${kind}Body`]}</p>
        {order && (
          <p className="gold-small">
            {orderPeriod(order, c)} · {webProPrice(order.amount_minor, lang)}
          </p>
        )}
        {kind !== "checking" && (
          <div className="gold-actions">
            {kind !== "unpaid" ? (
              <button type="button" className="gold-button" onClick={onCheck}>
                {c.again}
              </button>
            ) : state === "open" ? (
              <HesabPayLink className="gold-button" href={order?.checkout_url}>
                {c.resume} <ArrowUpRight aria-hidden="true" />
              </HesabPayLink>
            ) : (
              <button type="button" className="gold-button" onClick={onPlans}>
                {c.otherPeriod}
              </button>
            )}
            {kind !== "unread" && (
              <GoldChatLink className="gold-button" data-look="outline" draft={help}>
                {c.charged}
              </GoldChatLink>
            )}
            {(kind === "slow" || state === "open") && (
              <button type="button" className="gold-link" onClick={onPlans}>
                {c.otherPeriod}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function GoldPage({ session, returnPath }: { session: WebSession; returnPath: string }) {
  const { lang, isRTL, setLang, t } = useI18n();
  const showInventory = useContext(InventoryModuleVisible);
  const c = goldCopy[lang];
  const navigate = useNavigate();
  const location = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const { status, failed, refresh, access } = useWebProStatus(session);
  const salesContact = useSalesContact();
  const active = access === "active";
  const returned = webProReturnOrder(location.search);
  const term = webProLinkTerm(location.search);
  const tracked = returned ?? status?.pending_order_id ?? null;
  const { order, missing, unread, slow, check } = useWebProOrder(
    session,
    tracked,
    !!returned,
    refresh,
  );
  const view = goldView({ status, failed, active, returned, missing, order, term });
  const plan = status?.plans.find((offer) => term && offer.duration_months === WEB_PRO_TERMS[term]);
  const paid = order?.status === "paid" ? order.order_id : null;
  const steps = Number(location.state?.goldSteps) || 0;
  const [fromApp] = useState(cameFromApp);

  useLayoutEffect(() => {
    const element = dialog.current;
    return element ? openWebRouteDialog(element) : undefined;
  }, []);
  // Each step starts at its own title.
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    dialog.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [view]);

  // HesabPay may add its own result to the address. It proves nothing, so only
  // Kaata's order stays.
  useEffect(() => {
    const search = goldSearch(location.search);
    if (search !== location.search || location.hash)
      navigate(
        { pathname: WEB_ROUTES.subscription, search },
        { replace: true, state: location.state },
      );
  }, [location, navigate]);
  // A payment can be confirmed while the customer is still choosing or paying.
  useEffect(() => {
    if (!paid) return;
    refreshWebProDisplays();
    if (!returned)
      navigate(
        { pathname: WEB_ROUTES.subscription, search: `?order=${paid}` },
        { replace: true, state: location.state },
      );
  }, [paid]);

  // The page underneath is still there, behind Gold's own steps.
  function leave(event: { preventDefault: () => void }) {
    event.preventDefault();
    if ((window.history.state?.idx ?? 0) > steps) navigate(-1 - steps);
    else navigate(returnPath, { replace: true });
  }
  const toPlans = useCallback(() => {
    if (steps && term) navigate(-1);
    else navigate(WEB_ROUTES.subscription, { replace: true, state: location.state });
  }, [navigate, steps, term, location.state]);

  const title = (text: string) => (
    <h1 id="gold-title" tabIndex={-1}>
      {text}
    </h1>
  );
  const accountCode = webProAccountCode(session);
  const help = webProPaymentHelpDraft(salesContact, lang, accountCode, order);
  const recent = !!order && Date.now() - Date.parse(order.created_at) < 3 * DAY;
  const orderState = order && status ? webProOrderState(order, status.checkout_hosts) : null;
  const notice =
    returned && missing ? (
      <p className="gold-notice" role="status">
        {c.otherAccount}
      </p>
    ) : !returned && order && orderState === "open" ? (
      <div className="gold-notice" role="status">
        <p>
          {fill(c.open, {
            period: orderPeriod(order, c),
            amount: webProPrice(order.amount_minor, lang),
          })}
        </p>
        <HesabPayLink className="gold-link" href={order.checkout_url}>
          {c.resume} <ArrowUpRight aria-hidden="true" />
        </HesabPayLink>
      </div>
    ) : !returned && order && orderState === "ended" && recent ? (
      <div className="gold-notice" role="status">
        <p>
          {fill(c.ended, {
            amount: webProPrice(order.amount_minor, lang),
            date: goldDate(order.created_at, lang),
          })}
        </p>
        <GoldChatLink className="gold-link" draft={help}>
          {c.charged}
        </GoldChatLink>
      </div>
    ) : null;

  return (
    <dialog
      ref={dialog}
      className="gold-page"
      data-page=""
      dir={isRTL ? "rtl" : "ltr"}
      aria-labelledby="gold-title"
      onCancel={leave}
    >
      <header className="gold-header">
        <Link to={returnPath} replace className="gold-brand" onClick={leave}>
          <BrandLogo className="h-8 w-8" />
          {t("brand.wordmark")}
        </Link>
        <Link className="gold-back" to={returnPath} replace onClick={leave}>
          <Icon name="back" />
          {c.back}
        </Link>
        <SelectField
          value={lang}
          onValueChange={(value) => setLang(value as Lang)}
          dir={isRTL ? "rtl" : "ltr"}
          aria-label={c.language}
          options={[
            { value: "en", label: "English" },
            { value: "fa", label: "دری" },
            { value: "ps", label: "پښتو" },
          ]}
        />
      </header>
      <main className="gold-main" data-view={view}>
        {view === "pay" && <Steps at={1} />}
        {view === "loading" || view === "plans" ? (
          <PlansView
            status={view === "plans" ? status : null}
            active={active}
            locked={location.state?.inventoryUpgrade === true}
            notice={notice}
            title={title(active ? c.activeHeadline : c.headline)}
          />
        ) : view === "pay" && status && plan ? (
          <PayView
            key={plan.id}
            session={session}
            status={status}
            plan={plan}
            active={active}
            salesContact={salesContact}
            title={title(c.payTitle)}
            onBack={toPlans}
            onChanged={toPlans}
            refresh={refresh}
          />
        ) : view === "confirm" ? (
          <ConfirmView
            order={order}
            unpaid={webProReturnUnpaid(location.search)}
            unread={unread}
            slow={slow}
            hosts={status?.checkout_hosts ?? []}
            help={help}
            title={title}
            onCheck={check}
            onPlans={toPlans}
          />
        ) : view === "paid" && status?.subscription_expires_at ? (
          <div className="gold-result" data-kind="paid" role="status">
            <span className="gold-result-mark">
              <GoldBars />
              <Check aria-hidden="true" />
            </span>
            {title(c.paid)}
            <p>{fill(c.paidBody, { date: goldDate(status.subscription_expires_at, lang) })}</p>
            <div className="gold-actions">
              {fromApp ? (
                <a className="gold-button" href="kaata://pro" referrerPolicy="no-referrer">
                  {c.app}
                </a>
              ) : (
                showInventory && (
                  <Link className="gold-button" to={WORKSPACE_PATHS.inventory} replace>
                    {c.next}
                  </Link>
                )
              )}
              <Link
                className="gold-button"
                data-look={fromApp || showInventory ? "outline" : undefined}
                to={returnPath}
                replace
                onClick={leave}
              >
                {c.back}
              </Link>
            </div>
          </div>
        ) : (
          <div
            className="gold-result"
            data-kind={view}
            role={view === "failed" ? "alert" : "status"}
          >
            <span className="gold-result-mark">
              <GoldBars />
            </span>
            {title(c.name)}
            <p>
              {view === "failed"
                ? c.failed
                : view === "store-pending"
                  ? c.storePending
                  : c.store}
            </p>
            {active && status?.subscription_expires_at && (
              <p className="gold-small">
                {c.until} {goldDate(status.subscription_expires_at, lang)}
              </p>
            )}
            <div className="gold-actions">
              {view === "store" ? (
                <a
                  className="gold-button"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={
                    status?.active_store === "app_store"
                      ? "https://apps.apple.com/account/subscriptions"
                      : "https://play.google.com/store/account/subscriptions"
                  }
                >
                  {c.manageMembership}
                  <ArrowUpRight aria-hidden="true" />
                </a>
              ) : (
                <button type="button" className="gold-button" onClick={() => void refresh()}>
                  {view === "failed" ? c.retry : c.again}
                </button>
              )}
              <GoldChatLink
                className="gold-button"
                data-look="outline"
                draft={webProSupportDraft(salesContact, lang, accountCode)}
              >
                {c.help}
              </GoldChatLink>
            </div>
          </div>
        )}
      </main>
    </dialog>
  );
}
