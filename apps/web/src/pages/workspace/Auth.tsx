import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { ContactHelp } from "../../components/WhatsApp";
import { Button } from "../../components/ui/button";
import { AppOpening } from "../../components/AppOpening";
import { emailAuthCopy } from "./email-auth-copy";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useDark } from "../../lib/appearance";
import { useI18n, type Lang } from "../../lib/i18n";
import {
  signInWithGoogle,
  loadWebAuthProviders,
  cancelPendingWebSignIn,
  WebApiError,
  WebSecondStep,
  type WebSession,
} from "../../lib/web-auth";
import { currentEmbeddedBrowser } from "../../lib/web-embedded";
import { mountGoogleButton } from "../../lib/web-google";
import { WEB_ROUTES, getWebAuthReturn, isGoldReturn, webAuthPath } from "../../lib/web-routes";
import { clearWebEmailAuthPending, EmailAuth } from "./EmailAuth";
import { MobileAppPrompt } from "./MobileAppPrompt";
import { OpenInBrowser } from "./OpenInBrowser";
import { ProviderLogo } from "./ProviderLogo";
import { SecondStep } from "./SecondStep";
import {
  dismissWebAppleCallback,
  startWebAppleSignIn,
  type WebAppleCallback,
} from "../../lib/web-apple";
import "./Auth.css";
import "./EmailAuth.css";

const en = {
  pitch: "Your ledger, on a bigger screen.",
  pitchBody: "Check balances and record payments here. Your changes sync with Kaata on your phone.",
  language: "Language",
  newHere: "New to Kaata?",
  or: "or",
  heading: "Sign in to Kaata",
  apple: "Continue with Apple",
  email: "Sign in with email",
  recoveryProviders: "If you joined with one of these, use it to sign in.",
  providersLoading: "Loading sign-in options…",
  providersError: "Apple and Google sign-in are unavailable right now. You can sign in with email.",
  retry: "Try again",
  wait: "Signing you in…",
  appleError: "Apple sign-in could not finish. Please try again.",
  appleStorage: "Allow this site to use browser storage, then try Apple sign-in again.",
  googleError: "Google sign-in could not load. Please try again.",
  providerHelp: "Use the same account and sign-in method you use on your phone.",
  goldHelp: "Gold belongs to your account. Sign in with the one you use on your phone.",
  privacy: "Privacy",
  terms: "Terms",
  session: "On a shared computer? Sign out when you’re done.",
  accountHelp: "About your account",
  help: "Can’t sign in? Ask us on WhatsApp",
  helpText: "Hello, I can’t sign in to Kaata web.",
  network: "Cannot reach Kaata. Check your connection and try again.",
  rate: "Too many attempts. Please wait before trying again.",
  unavailable: "Sign-in is temporarily unavailable. Please try again shortly.",
  disabled: "This account is not available. Contact Kaata support for help.",
  deletionHint:
    "If you requested account deletion, signing in during the recovery period cancels it.",
  deletionCancelled: "Your account has been restored and its scheduled deletion cancelled.",
};
type Copy = { [K in keyof typeof en]: string };
const fa: Copy = {
  pitch: "کاتای شما، در صفحۀ بزرگ‌تر.",
  pitchBody:
    "مشتری‌ها، بیلانس‌ها و تاریخچۀ ثبت‌ها را یک‌جا ببینید. تغییرات با کاتا در تلفون‌تان همگام می‌شود.",
  language: "زبان",
  newHere: "در کاتا تازه هستید؟",
  or: "یا",
  heading: "ورود به کاتا",
  apple: "ادامه با اپل",
  email: "ورود با ایمیل",
  recoveryProviders: "اگر با یکی از این روش‌ها حساب ساخته‌اید، با همان روش وارد شوید.",
  providersLoading: "گزینه‌های ورود بارگذاری می‌شوند…",
  providersError: "ورود با اپل و گوگل فعلاً ممکن نیست. می‌توانید با ایمیل وارد شوید.",
  retry: "کوشش دوباره",
  wait: "در حال ورود…",
  appleError: "ورود با اپل تکمیل نشد. دوباره کوشش کنید.",
  appleStorage: "به این سایت اجازۀ ذخیره‌سازی در مرورگر بدهید، سپس دوباره با اپل وارد شوید.",
  googleError: "ورود با گوگل بارگذاری نشد. دوباره کوشش کنید.",
  providerHelp: "در تلفون کاتا دارید؟ از همان روش ورود و حساب استفاده کنید.",
  goldHelp: "گولد به حساب شما وصل می‌شود. با همان حسابی وارد شوید که در تلفون دارید.",
  privacy: "حریم خصوصی",
  terms: "شرایط استفاده",
  session: "در کمپیوتر مشترک، پس از کار از حساب خارج شوید.",
  accountHelp: "دربارۀ حساب شما",
  help: "وارد شده نمی‌توانید؟ در واتساپ بپرسید",
  helpText: "سلام، در کاتای وب وارد شده نمی‌توانم.",
  network: "اتصال به کاتا ممکن نشد. انترنت را بررسی کنید و دوباره کوشش کنید.",
  rate: "تلاش‌ها زیاد شده است. کمی صبر کنید و دوباره کوشش کنید.",
  unavailable: "ورود فعلاً ممکن نیست. کمی بعد دوباره کوشش کنید.",
  disabled: "این حساب در دسترس نیست. با پشتیبانی کاتا تماس بگیرید.",
  deletionHint: "اگر درخواست حذف حساب داده‌اید، ورود در مهلت بازیابی آن درخواست را لغو می‌کند.",
  deletionCancelled: "حساب شما بازیابی شد و درخواست حذف آن لغو گردید.",
};
const ps: Copy = {
  pitch: "ستاسو کاټه، پر لویه پرده.",
  pitchBody:
    "پېرودونکي، بیلانسونه او پخواني ثبتونه په یو ځای کې وګورئ. بدلونونه مو د ټیلیفون له کاټې سره همغږي کېږي.",
  language: "ژبه",
  newHere: "کاټې ته نوي یاست؟",
  or: "یا",
  heading: "کاټې ته ننوتل",
  apple: "له اپل سره دوام ورکړئ",
  email: "له برېښنالیک سره ننوتل",
  recoveryProviders: "که مو له دغو لارو په یوې حساب جوړ کړی وي، په هماغې لارې ننوځئ.",
  providersLoading: "د ننوتلو لارې بارېږي…",
  providersError: "له اپل او ګوګل سره ننوتل اوس ممکن نه دي. له برېښنالیک سره ننوځئ.",
  retry: "بیا هڅه وکړئ",
  wait: "د ننوتلو په حال کې…",
  appleError: "له اپل سره ننوتل بشپړ نه شول. بیا هڅه وکړئ.",
  appleStorage: "دې سایټ ته په براوزر کې د ساتلو اجازه ورکړئ، بیا له اپل سره د ننوتلو هڅه وکړئ.",
  googleError: "د ګوګل ننوتل بار نه شول. بیا هڅه وکړئ.",
  providerHelp: "په ټیلیفون کې کاټه لرئ؟ د ننوتلو هماغه لاره او حساب وکاروئ.",
  goldHelp: "ګولډ ستاسو له حساب سره نښلول کېږي. په هماغه حساب ننوځئ چې په موبایل کې یې لرئ.",
  privacy: "محرمیت",
  terms: "شرطونه",
  session: "پر ګډ کمپیوټر د کار له پای وروسته ووځئ.",
  accountHelp: "ستاسو د حساب په اړه",
  help: "ننوتلی نه شئ؟ په واټساپ کې وپوښتئ",
  helpText: "سلام، کاټه وېب ته ننوتلی نه شم.",
  network: "له کاټې سره اړیکه ټینګه نه شوه. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  rate: "هڅې ډېرې شوې. لږ انتظار وکړئ او بیا هڅه وکړئ.",
  unavailable: "ننوتل اوس ممکن نه دي. لږ وروسته بیا هڅه وکړئ.",
  disabled: "دا حساب د لاسرسي وړ نه دی. د کاټې له ملاتړ سره اړیکه ونیسئ.",
  deletionHint:
    "که مو د حساب د ړنګولو غوښتنه کړې وي، د بېرته راګرځولو په موده کې ننوتل دا غوښتنه لغوه کوي.",
  deletionCancelled: "ستاسو حساب بېرته راګرځول شوی او د ړنګولو غوښتنه یې لغوه شوې ده.",
};
const copies: Record<Lang, Copy> = { en, fa, ps };

function errorText(error: unknown, copy: Copy): string {
  if (!(error instanceof WebApiError)) return copy.unavailable;
  switch (error.code) {
    case "network":
      return copy.network;
    case "account_disabled":
    case "account_deletion_expired":
      return copy.disabled;
    case "rate_limited":
    case "too_many_requests":
    case "too_many_attempts":
      return copy.rate;
    default:
      return error.status === 429 ? copy.rate : copy.unavailable;
  }
}

export function WorkspaceAuth({
  appleReturn,
  onAppleReturnHandled,
  onSignedIn,
  emailMode = false,
}: {
  appleReturn: WebAppleCallback;
  onAppleReturnHandled: () => void;
  onSignedIn: (session: WebSession) => void;
  emailMode?: boolean;
}) {
  const { lang, setLang, t } = useI18n();
  const { search } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const copy = copies[lang];
  const [pending, setPending] = useState<"provider" | "email" | null>(
    appleReturn.status === "ready" ? "provider" : null,
  );
  const pendingRef = useRef(pending);
  // The sign-in was right, and the account also wants a code.
  const [second, setSecond] = useState<WebSecondStep | null>(null);
  const appleLeaving = useRef(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = pending !== null;
  // Someone on the way to pay should not be sent to the app instead.
  const forGold = isGoldReturn(getWebAuthReturn(search));

  function changePending(value: typeof pending) {
    pendingRef.current = value;
    setPending(value);
  }

  const completeSignIn = (session: WebSession) => {
    if (session.deletion_cancelled) toast.push(copy.deletionCancelled, "info");
    onSignedIn(session);
  };
  const latest = useRef({ completeSignIn, copy, onAppleReturnHandled });
  latest.current = { completeSignIn, copy, onAppleReturnHandled };

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [second]);

  useEffect(() => {
    const resumed = (event: PageTransitionEvent) => {
      if (event.persisted && appleLeaving.current) {
        appleLeaving.current = false;
        changePending(null);
      }
    };
    window.addEventListener("pageshow", resumed);
    return () => window.removeEventListener("pageshow", resumed);
  }, []);

  useEffect(() => {
    if (appleReturn.status === "error") {
      setError(latest.current.copy.appleError);
      dismissWebAppleCallback();
      latest.current.onAppleReturnHandled();
      return;
    }
    if (appleReturn.status === "cancelled") {
      dismissWebAppleCallback();
      latest.current.onAppleReturnHandled();
    }
    if (appleReturn.status !== "ready") return;
    let active = true;
    void appleReturn
      .complete()
      .then((session) => {
        clearWebEmailAuthPending();
        if (active) latest.current.completeSignIn(session);
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof WebSecondStep) setSecond(reason);
        else setError(errorText(reason, latest.current.copy));
      })
      .finally(() => {
        if (active) {
          changePending(null);
          latest.current.onAppleReturnHandled();
        }
      });
    return () => {
      active = false;
    };
  }, [appleReturn]);

  /** False when Google's button has to be used again. */
  async function googleSignIn(credential: string, nonce: string): Promise<boolean> {
    if (pendingRef.current) return false;
    changePending("provider");
    setError("");
    try {
      const session = await signInWithGoogle(credential, nonce);
      clearWebEmailAuthPending();
      latest.current.completeSignIn(session);
      return true;
    } catch (reason) {
      if (reason instanceof WebSecondStep) {
        setSecond(reason);
        return true;
      }
      setError(errorText(reason, latest.current.copy));
      return false;
    } finally {
      changePending(null);
    }
  }

  function appleSignIn(startUrl: string) {
    if (pendingRef.current) return;
    changePending("provider");
    setError("");
    try {
      appleLeaving.current = true;
      startWebAppleSignIn(startUrl);
    } catch (reason) {
      appleLeaving.current = false;
      setError(
        reason instanceof WebApiError && reason.code === "apple_storage_unavailable"
          ? copy.appleStorage
          : copy.appleError,
      );
      changePending(null);
    }
  }

  function leaveSignIn(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    cancelPendingWebSignIn();
    dismissWebAppleCallback();
  }

  if (appleReturn.status === "ready") return <AppOpening />;

  function openEmail(signup = false) {
    if (pendingRef.current) return;
    cancelPendingWebSignIn();
    dismissWebAppleCallback();
    navigate(webAuthPath(WEB_ROUTES.emailSignin, getWebAuthReturn(search)), { state: { signup } });
  }

  const providerOptions = (
    <ProviderOptions
      lang={lang}
      copy={copy}
      busy={busy}
      recovery={emailMode}
      onGoogleSignIn={googleSignIn}
      onAppleSignIn={appleSignIn}
    >
      {!emailMode && (
        <Button
          type="button"
          variant="brand"
          className="web-auth-provider-button web-auth-email w-full rounded-full"
          disabled={busy}
          onClick={() => openEmail()}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="m4 7 8 6 8-6" />
          </svg>
          {copy.email}
        </Button>
      )}
    </ProviderOptions>
  );

  const waiting = (
    <p role="status" className="web-auth-wait">
      <span className="web-auth-spinner" aria-hidden="true" />
      {copy.wait}
    </p>
  );

  return (
    <div className="web-auth" dir={lang === "en" ? "ltr" : "rtl"}>
      <header className="web-auth-header">
        <Link to="/" onClick={leaveSignIn} className="web-auth-brand" aria-label="Kaata">
          <BrandLogo className="h-9 w-9" />
          <span>{t("brand.wordmark")}</span>
        </Link>
        <div className="web-auth-language">
          <AuthSymbol kind="globe" />
          <SelectField
            value={lang}
            onValueChange={(value) => setLang(value as Lang)}
            dir={lang === "en" ? "ltr" : "rtl"}
            aria-label={copy.language}
            options={[
              { value: "en", label: "English" },
              { value: "fa", label: "دری" },
              { value: "ps", label: "پښتو" },
            ]}
          />
        </div>
      </header>
      <main className="web-auth-main">
        <div className="web-auth-content">
          <section className="web-auth-form" aria-labelledby="web-auth-heading" aria-busy={busy}>
            {second ? (
              <SecondStep
                step={second}
                onSignedIn={(session) => {
                  clearWebEmailAuthPending();
                  completeSignIn(session);
                }}
                onBack={() => {
                  cancelPendingWebSignIn();
                  setSecond(null);
                }}
              />
            ) : emailMode ? (
              <EmailAuth
                onSignedIn={completeSignIn}
                onSecondStep={setSecond}
                isSignInBusy={() => pendingRef.current !== null}
                providerPending={pending === "provider"}
                recoveryProviders={providerOptions}
                onBusyChange={(value) => {
                  if (value) setError("");
                  changePending(value ? "email" : null);
                }}
              />
            ) : (
              <>
                <h1 ref={heading} tabIndex={-1} id="web-auth-heading">
                  {copy.heading}
                </h1>
                <p className="web-auth-subtitle">{forGold ? copy.goldHelp : copy.providerHelp}</p>
                {providerOptions}
                <p className="web-auth-signup">
                  {copy.newHere}{" "}
                  <button type="button" disabled={busy} onClick={() => openEmail(true)}>
                    {emailAuthCopy[lang].noAccount}
                  </button>
                </p>
              </>
            )}
            {pending === "provider" && waiting}
            {error && (
              <p role="alert" className="web-auth-error">
                {error}
              </p>
            )}
          </section>
          <ContactHelp text={copy.helpText}>{copy.help}</ContactHelp>
          {!emailMode && !forGold && !second && <MobileAppPrompt />}
        </div>
      </main>
      <aside className="web-auth-story" aria-labelledby="web-auth-pitch">
        <div>
          <h2 id="web-auth-pitch">{copy.pitch}</h2>
          <p>{copy.pitchBody}</p>
        </div>
      </aside>
      <footer className="web-auth-footer">
        <details className="web-auth-account-help">
          <summary>
            {copy.accountHelp}
            <AuthSymbol kind="chevron" />
          </summary>
          <p>{copy.session}</p>
          <p>{copy.deletionHint}</p>
        </details>
        <nav aria-label={copy.accountHelp}>
          <Link to="/privacy" onClick={leaveSignIn} className="hover:underline">
            {copy.privacy}
          </Link>
          <Link to="/terms" onClick={leaveSignIn} className="hover:underline">
            {copy.terms}
          </Link>
        </nav>
      </footer>
    </div>
  );
}

function ProviderOptions({
  lang,
  copy,
  busy,
  recovery,
  children,
  onGoogleSignIn,
  onAppleSignIn,
}: {
  lang: Lang;
  copy: Copy;
  busy: boolean;
  recovery: boolean;
  children?: ReactNode;
  onGoogleSignIn: (credential: string, nonce: string) => Promise<boolean>;
  onAppleSignIn: (startUrl: string) => void;
}) {
  const [providers, setProviders] = useState<Awaited<
    ReturnType<typeof loadWebAuthProviders>
  > | null>(null);
  const [providersError, setProvidersError] = useState(false);
  const [googleError, setGoogleError] = useState(false);
  const [providerAttempt, setProviderAttempt] = useState(0);
  const [googleAttempt, setGoogleAttempt] = useState(0);
  const googleContainer = useRef<HTMLDivElement>(null);
  const [embedded] = useState(currentEmbeddedBrowser);
  const dark = useDark();
  const latest = useRef(onGoogleSignIn);
  latest.current = onGoogleSignIn;
  const apple = providers?.apple;

  useEffect(() => {
    const controller = new AbortController();
    setProviders(null);
    setProvidersError(false);
    void loadWebAuthProviders(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setProviders(value);
        setProvidersError(!value.apple && !value.google);
      })
      .catch(() => {
        if (!controller.signal.aborted) setProvidersError(true);
      });
    return () => controller.abort();
  }, [providerAttempt]);

  useEffect(() => {
    if (!providers?.google || !googleContainer.current) return;
    const controller = new AbortController();
    setGoogleError(false);
    void mountGoogleButton(
      googleContainer.current,
      lang,
      providers.google.client_id,
      (credential, nonce) => {
        void latest.current(credential, nonce).then((signedIn) => {
          if (!signedIn && !controller.signal.aborted) setGoogleAttempt((value) => value + 1);
        });
      },
      controller.signal,
      dark,
    ).catch(() => {
      if (!controller.signal.aborted) setGoogleError(true);
    });
    return () => controller.abort();
  }, [lang, providers?.google?.client_id, googleAttempt, dark]);

  return (
    <div
      className={recovery ? "web-auth-providers web-auth-recovery-providers" : "web-auth-providers"}
    >
      {recovery && <p className="web-email-hint">{copy.recoveryProviders}</p>}
      {!providers && !providersError && (
        <div role="status" className="web-auth-provider-loading">
          <span className="sr-only">{copy.providersLoading}</span>
          <div aria-hidden="true" />
          <div aria-hidden="true" />
        </div>
      )}
      {providersError && (
        <div role="status" className="web-auth-provider-error">
          <p>{copy.providersError}</p>
          <Button
            type="button"
            disabled={busy}
            variant="brand"
            className="mt-3 rounded-full"
            onClick={() => setProviderAttempt((value) => value + 1)}
          >
            {copy.retry}
          </Button>
        </div>
      )}
      {providers?.google && embedded && <OpenInBrowser browser={embedded} lang={lang} />}
      {providers?.google && !embedded && (
        <div className="web-auth-google">
          <div
            ref={googleContainer}
            className={`web-auth-google-control ${busy ? "is-busy" : ""}`}
            hidden={googleError}
            inert={busy}
          />
          {googleError && (
            <div role="status" className="web-auth-provider-error">
              <p>{copy.googleError}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                className="mt-2 rounded-full"
                onClick={() => {
                  setGoogleError(false);
                  setGoogleAttempt((value) => value + 1);
                }}
              >
                {copy.retry}
              </Button>
            </div>
          )}
        </div>
      )}
      {apple && (
        <Button
          type="button"
          onClick={() => onAppleSignIn(apple.start_url)}
          disabled={busy}
          variant="outline"
          className="web-auth-provider-button web-auth-apple w-full rounded-full"
        >
          <ProviderLogo provider="apple" />
          {copy.apple}
        </Button>
      )}
      {!recovery && (apple || providers?.google || (!providersError && !providers)) && (
        <span className="web-auth-or">{copy.or}</span>
      )}
      {children}
    </div>
  );
}

function AuthSymbol({ kind }: { kind: "globe" | "chevron" }) {
  const paths = {
    chevron: "m6 9 6 6 6-6",
    globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[kind]} />
    </svg>
  );
}
