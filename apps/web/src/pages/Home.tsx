import { useEffect, useRef, useSyncExternalStore } from "react";
import { Hero } from "../components/Hero";
import { ShopFeatures, TeamAccess } from "../components/ShopFeatures";
import { DownloadLink } from "../components/Marketing";
import { Pricing } from "../components/Pricing";
import { SiteFooter, SiteHeader } from "../components/SiteChrome";
import { useI18n } from "../lib/i18n";
import { getWebSession, WEB_SESSION_EVENT } from "../lib/web-auth";
import { WEB_ROUTES } from "../lib/web-routes";

function subscribeToSessionChange(changed: () => void) {
  window.addEventListener(WEB_SESSION_EVENT, changed);
  window.addEventListener("focus", changed);
  window.addEventListener("pageshow", changed);
  return () => {
    window.removeEventListener(WEB_SESSION_EVENT, changed);
    window.removeEventListener("focus", changed);
    window.removeEventListener("pageshow", changed);
  };
}

const hasWebSession = () => !!getWebSession();
const noServerSession = () => false;

export function Home() {
  const { t, lang, isRTL } = useI18n();
  const signedIn = useSyncExternalStore(subscribeToSessionChange, hasWebSession, noServerSession);
  const redirected = useRef(false);
  useEffect(() => {
    if (!signedIn || redirected.current) return;
    redirected.current = true;
    // Load the private app document's CSP, cache and referrer headers. A
    // client-only route change would retain the public landing page's CSP.
    window.location.replace(WEB_ROUTES.workspace);
  }, [signedIn]);

  if (signedIn)
    return (
      <main
        className="flex min-h-dvh items-center justify-center bg-neutral-50 text-sm text-neutral-500"
        role="status"
      >
        {lang === "fa"
          ? "کاتا باز می‌شود…"
          : lang === "ps"
            ? "کاتا پرانیستل کېږي…"
            : "Opening Kaata…"}
      </main>
    );

  return (
    <div className="marketing" lang={lang} dir={isRTL ? "rtl" : "ltr"}>
      <SiteHeader marketing />
      <main>
        <Hero />
        <TeamAccess />
        <ShopFeatures />
        <Pricing />
        <section className="market-close">
          <h2 className="market-title">{t("cta.title")}</h2>
          <p className="mb-7 mt-4 text-neutral-600">{t("cta.sub")}</p>
          <DownloadLink />
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
