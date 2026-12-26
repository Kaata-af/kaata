import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, Navigate } from "react-router-dom";
import { AppOpening } from "../components/AppOpening";
import { GoldBars } from "../components/GoldIcon";
import { useI18n } from "../lib/i18n";
import { mobileGoldHandoff } from "../lib/mobile-gold-handoff";
import {
  getWebSession,
  identifyAppCheckout,
  signInFromAppCheckout,
  WebApiError,
  WEB_SESSION_EVENT,
} from "../lib/web-auth";
import { WEB_ROUTES, webAuthPath } from "../lib/web-routes";
import "./workspace/GoldPage.css";

const copy = {
  en: {
    title: "Continue to Kaata Gold",
    account: "Sign in on this browser with your Kaata account to continue to checkout.",
    continue: "Continue with this account",
    working: "Signing in…",
    expired: "This checkout link is unavailable. Reopen checkout in the app or sign in here.",
    verify: "Your account uses two-step verification. Sign in to continue to checkout.",
    other:
      "This browser is signed in to a different Kaata account. Sign out there, then reopen checkout in the app.",
    signIn: "Sign in to continue",
    workspace: "Open your workspace",
  },
  fa: {
    title: "ادامه به کاتا گولد",
    account: "برای ادامه به صفحهٔ پرداخت، در این مرورگر با حساب کاتای خود وارد شوید.",
    continue: "ادامه با این حساب",
    working: "در حال ورود…",
    expired:
      "این پیوند پرداخت در دسترس نیست. صفحهٔ پرداخت را دوباره از برنامه باز کنید یا اینجا وارد شوید.",
    verify: "حساب شما تأیید دومرحله‌ای دارد. برای ادامه به صفحهٔ پرداخت وارد شوید.",
    other:
      "در این مرورگر با حساب دیگری وارد شده‌اید. از آن حساب خارج شوید و دوباره صفحهٔ پرداخت را از برنامه باز کنید.",
    signIn: "ورود و ادامه",
    workspace: "باز کردن فضای کار",
  },
  ps: {
    title: "کاټه ګولډ ته دوام ورکړئ",
    account: "د ورکړې پاڼې ته د تلو لپاره په دې براوزر کې په خپل کاټه حساب ننوځئ.",
    continue: "په دې حساب دوام ورکړئ",
    working: "ننوځي…",
    expired: "د ورکړې دا لینک نور نشته. د ورکړې پاڼه له اپ څخه پرانیزئ یا دلته ننوځئ.",
    verify: "ستاسو حساب دوه پړاوه تایید لري. د ورکړې لپاره ننوځئ.",
    other:
      "په دې براوزر کې بل کاټه حساب خلاص دی. له هغه حسابه ووځئ او د ورکړې پاڼه بیا له اپ څخه پرانیزئ.",
    signIn: "ننوځئ او دوام ورکړئ",
    workspace: "خپل کاري ځای پرانیزئ",
  },
};

const currentAccount = () => getWebSession()?.account_id ?? null;
const noSession = () => null;
function subscribe(changed: () => void) {
  window.addEventListener(WEB_SESSION_EVENT, changed);
  return () => window.removeEventListener(WEB_SESSION_EVENT, changed);
}

export default function AppCheckout() {
  const { lang } = useI18n();
  const c = copy[lang];
  const accountID = useSyncExternalStore(subscribe, currentAccount, noSession);
  const code = mobileGoldHandoff?.code;
  const checkout = mobileGoldHandoff?.checkout ?? WEB_ROUTES.subscription;
  const [identity, setIdentity] = useState<Awaited<ReturnType<typeof identifyAppCheckout>>>();
  const [problem, setProblem] = useState<"expired" | "verify">();
  const [busy, setBusy] = useState(false);
  const redeeming = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    void identifyAppCheckout(code, controller.signal).then(
      (account) => {
        if (!controller.signal.aborted) setIdentity(account);
      },
      () => {
        if (!controller.signal.aborted) setProblem("expired");
      },
    );
    return () => controller.abort();
  }, [code]);
  useEffect(() => () => redeeming.current?.abort(), []);
  useEffect(() => {
    document.title = c.title;
  }, [c.title]);

  if (identity && identity.accountID === accountID) return <Navigate to={checkout} replace />;
  if (code && !identity && !problem) return <AppOpening />;

  const differentAccount = !!accountID && !!identity;
  const canConfirm = !!code && !!identity && !differentAccount && !problem;
  async function confirm() {
    if (!canConfirm || !identity || !code || redeeming.current) return;
    const controller = new AbortController();
    redeeming.current = controller;
    setBusy(true);
    try {
      await signInFromAppCheckout(code, identity.accountID, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        setProblem(
          error instanceof WebApiError && error.code === "mfa_required" ? "verify" : "expired",
        );
    } finally {
      redeeming.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <main className="gold-page">
      <div className="gold-main">
        <section className="gold-result" aria-labelledby="app-checkout-title">
          <span className="gold-result-mark">
            <GoldBars />
          </span>
          <h1 id="app-checkout-title">{c.title}</h1>
          <p>{differentAccount ? c.other : canConfirm ? c.account : c[problem ?? "expired"]}</p>
          {canConfirm && (
            <strong>
              <bdi>{identity.label}</bdi>
            </strong>
          )}
          <div className="gold-actions">
            {canConfirm ? (
              <button
                className="gold-button"
                type="button"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? c.working : c.continue}
              </button>
            ) : accountID ? (
              <Link className="gold-button" to={WEB_ROUTES.workspace} replace>
                {c.workspace}
              </Link>
            ) : (
              <Link className="gold-button" to={webAuthPath(WEB_ROUTES.signin, checkout)} replace>
                {c.signIn}
              </Link>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
