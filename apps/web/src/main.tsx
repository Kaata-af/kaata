// Remove mobile checkout details before the rest of the site opens.
import { mobilePayment } from "./lib/mobile-hesabpay";
import "./lib/mobile-gold-handoff";
import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
// Self-hosted fonts (Fontsource) — bundled and served from kaata.af itself.
// The previous render-blocking fonts.googleapis.com stylesheet white-screened
// the page when Google was slow or unreachable, a real failure mode on
// Afghan networks. Vazirmatn carries the Persian UI (same face as mobile).
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/vazirmatn/400.css";
import "@fontsource/vazirmatn/500.css";
import "@fontsource/vazirmatn/600.css";
import "@fontsource/vazirmatn/700.css";
import { App } from "./App";
import { MobileHesabPay } from "./pages/MobileHesabPay";
import { openAddress, Site } from "./Site";
import { openNewestVersion, reloadNewest } from "./lib/app-worker";
import { showAppearance } from "./lib/appearance";
import { useI18n } from "./lib/i18n";
import { keepDigitsLatin } from "./lib/number-fields";
import { contactHref } from "./lib/whatsapp";
import "./globals.css";

// A deploy can replace a lazy route chunk while a tab still has the previous
// app shell open. Retry the document once when Vite reports that mismatch; if
// the fresh shell still cannot load a chunk, the error boundary below shows a
// useful recovery page instead of leaving React's root blank.
const CHUNK_RETRY_PARAM = "_kaata_chunk_retry";
const retryUrl = new URL(window.location.href);
const alreadyRetriedChunk = retryUrl.searchParams.get(CHUNK_RETRY_PARAM) === "1";
if (alreadyRetriedChunk) {
  retryUrl.searchParams.delete(CHUNK_RETRY_PARAM);
  window.history.replaceState(window.history.state, "", retryUrl.href);
}

// A reload would delete what somebody is writing in the workspace, and without
// internet it would close it. There LaterPart in AppUpdate.tsx offers it instead.
const FIELDS = ":is(input, textarea):not([type=search], [type=checkbox], [type=radio])";
function mustStayOpen() {
  if (!document.querySelector(".workspace")) return false;
  if (!navigator.onLine || document.querySelector("dialog[open]")) return true;
  const fields = document.querySelectorAll<HTMLInputElement>(`.workspace ${FIELDS}`);
  return [...fields].some((field) => field.value !== "");
}

window.addEventListener("vite:preloadError", (event) => {
  if (mustStayOpen()) return;
  event.preventDefault();
  if (alreadyRetriedChunk) return;

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set(CHUNK_RETRY_PARAM, "1");
  window.location.replace(nextUrl.href);
});

const errorCopy = {
  en: {
    title: "Kaata couldn't open",
    body: "Something interrupted this page. Refresh to try again.",
    refresh: "Refresh page",
    home: "Go to Kaata home",
    help: "Ask us on WhatsApp",
    helpText: "Hello, Kaata doesn’t open for me.",
  },
  fa: {
    title: "کاتا باز نشد",
    body: "در باز شدن این صفحه مشکلی پیش آمد. صفحه را تازه کنید.",
    refresh: "تازه کردن صفحه",
    home: "رفتن به صفحهٔ اصلی کاتا",
    help: "در واتساپ بپرسید",
    helpText: "سلام، کاتا برای من باز نمی‌شود.",
  },
  ps: {
    title: "کاټه پرانیستل نه شوه",
    body: "د دې پاڼې په پرانیستلو کې ستونزه وشوه. پاڼه تازه کړئ.",
    refresh: "پاڼه تازه کړئ",
    home: "د کاټې کورپاڼې ته لاړ شئ",
    help: "په واټساپ کې وپوښتئ",
    helpText: "سلام، کاټه راته نه پرانیستل کېږي.",
  },
} as const;

function AppErrorFallback() {
  const { lang, isRTL } = useI18n();
  const copy = errorCopy[lang];

  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center bg-[var(--neutral-50)] px-6 text-center text-foreground"
      dir={isRTL ? "rtl" : "ltr"}
      role="alert"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-8 shadow-sm">
        <h1 className="text-xl font-semibold">{copy.title}</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{copy.body}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
          <button
            className="min-h-11 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => void reloadNewest()}
            type="button"
          >
            {copy.refresh}
          </button>
          <a className="text-sm font-medium underline underline-offset-4" href="/">
            {copy.home}
          </a>
          <a
            className="text-sm font-medium underline underline-offset-4"
            href={contactHref(copy.helpText)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {copy.help}
          </a>
        </div>
      </div>
    </main>
  );
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Kaata web failed to render", error, info.componentStack);
  }

  render() {
    return this.state.hasError ? <AppErrorFallback /> : this.props.children;
  }
}

keepDigitsLatin();
const root = createRoot(document.getElementById("root")!);
if (mobilePayment) {
  // The phone app is light, and this page continues it.
  showAppearance(false);
  document.documentElement.lang = mobilePayment.lang;
  document.documentElement.dir = mobilePayment.lang === "en" ? "ltr" : "rtl";
  document.title = "Kaata Gold";
  root.render(<MobileHesabPay payment={mobilePayment} />);
} else {
  void openNewestVersion().then((open) => {
    if (!open || !openAddress()) return;
    root.render(
      <StrictMode>
        <Site>
          <AppErrorBoundary>
            <App />
          </AppErrorBoundary>
        </Site>
      </StrictMode>,
    );
  });
}
