// First import: remove mobile checkout details before any other application code.
import { mobilePayment } from "./lib/mobile-hesabpay";
import { Component, StrictMode, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router-dom";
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
import { I18nProvider, useI18n } from "./lib/i18n";
import { pricingLinkLanguage } from "./lib/language";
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

window.addEventListener("vite:preloadError", (event) => {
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
  },
  fa: {
    title: "کاتا باز نشد",
    body: "در باز شدن این صفحه مشکلی پیش آمد. صفحه را تازه کنید.",
    refresh: "تازه کردن صفحه",
    home: "رفتن به صفحهٔ اصلی کاتا",
  },
  ps: {
    title: "کاتا پرانیستل نه شو",
    body: "د دې پاڼې په پرانیستلو کې ستونزه وشوه. پاڼه تازه کړئ.",
    refresh: "پاڼه تازه کړئ",
    home: "د کاتا کورپاڼې ته لاړ شئ",
  },
} as const;

function AppErrorFallback() {
  const { lang, isRTL } = useI18n();
  const copy = errorCopy[lang];

  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center bg-neutral-50 px-6 text-center text-neutral-900"
      dir={isRTL ? "rtl" : "ltr"}
      role="alert"
    >
      <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold">{copy.title}</h1>
        <p className="mt-3 text-sm leading-6 text-neutral-600">{copy.body}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
          <button
            className="min-h-11 rounded-full bg-neutral-900 px-5 text-sm font-medium text-white hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            onClick={() => window.location.reload()}
            type="button"
          >
            {copy.refresh}
          </button>
          <a className="text-sm font-medium underline underline-offset-4" href="/">
            {copy.home}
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

function RoutedApp() {
  const location = useLocation();
  const lang = pricingLinkLanguage(location);
  return (
    <I18nProvider
      pathname={location.pathname}
      visit={lang ? { lang, key: location.key } : undefined}
    >
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </I18nProvider>
  );
}

const root = createRoot(document.getElementById("root")!);
if (mobilePayment) {
  document.documentElement.lang = mobilePayment.lang;
  document.documentElement.dir = mobilePayment.lang === "en" ? "ltr" : "rtl";
  document.title = "Kaata Gold";
  root.render(<MobileHesabPay payment={mobilePayment} />);
} else {
  root.render(
    <StrictMode>
      <BrowserRouter>
        <RoutedApp />
      </BrowserRouter>
    </StrictMode>,
  );
}
