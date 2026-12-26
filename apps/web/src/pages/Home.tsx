import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { AppOpening } from "../components/AppOpening";
import { useI18n } from "../lib/i18n";
import { pricingLinkLanguage } from "../lib/language";
import { getWebSession, WEB_SESSION_EVENT } from "../lib/web-auth";
import { readWorkspaceReturn } from "../lib/web-workspace-return";
import { HomeLanding } from "./HomeLanding";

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
  const { base } = useI18n();
  const signedIn = useSyncExternalStore(subscribeToSessionChange, hasWebSession, noServerSession);
  const pricingVisit = pricingLinkLanguage(useLocation());
  // kaata.af reopens the workspace. An address with a language asks for the page.
  const openWorkspace = signedIn && !pricingVisit && !base;
  const redirected = useRef(false);
  useEffect(() => {
    if (!openWorkspace || redirected.current) return;
    const session = getWebSession();
    if (!session) return;
    redirected.current = true;
    // Load the private app document's CSP, cache and referrer headers. A
    // client-only route change would retain the public landing page's CSP.
    window.location.replace(readWorkspaceReturn(session.account_id));
  }, [openWorkspace]);

  return openWorkspace ? <AppOpening /> : <HomeLanding fromGoldBanner={!!pricingVisit} />;
}
