import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, useLocation } from "react-router-dom";
import { IS_ADMIN_HOST } from "./App";
import { browserLanguages, I18nProvider, savedLanguage, saveLanguage } from "./lib/i18n";
import {
  detectLanguage,
  inLanguage,
  isEnglishPath,
  isSitePath,
  LANGUAGE_BASES,
  pricingLinkLanguage,
  siteAddress,
  visitorLanguage,
  type Lang,
} from "./lib/language";
import { getWebSession } from "./lib/web-auth";
import { mobileGoldHandoff } from "./lib/mobile-gold-handoff";

/** Puts the address in its one form. False when another document has to load. */
export function openAddress(): boolean {
  if (IS_ADMIN_HOST) return true;
  const { location, history } = window;
  const { href, lang, elsewhere } = siteAddress(location);
  if (elsewhere) {
    location.replace(href);
    return false;
  }
  // The app behind these pages opens in the language someone first read here,
  // until they pick another. People who already work in Kaata keep what they had.
  if (!savedLanguage() && (lang || !isEnglishPath(location.pathname)))
    saveLanguage(
      lang ??
        mobileGoldHandoff?.lang ??
        pricingLinkLanguage(location) ??
        (getWebSession() ? detectLanguage : visitorLanguage)(null, browserLanguages()),
    );
  if (href !== location.pathname + location.search + location.hash)
    history.replaceState(history.state, "", href);
  return true;
}

const addressBase = () => (IS_ADMIN_HOST ? "" : siteAddress(window.location).base);

// A public page has its language in its address: kaata.af/ps/hawala. For React
// Router that part is the base, so every link on the page stays in the language.
export function Site({ children }: { children: ReactNode }) {
  const [base, setBase] = useState(addressBase);
  const picked = useRef(false);
  useEffect(() => {
    // Back can lead to a page that was read in another language.
    const moved = () => setBase(addressBase());
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  useEffect(() => {
    // The page was built again around the picker that someone just used.
    if (picked.current) document.getElementById("site-language")?.focus({ preventScroll: true });
    picked.current = false;
  }, [base]);
  const pick = useCallback((lang: Lang) => {
    picked.current = true;
    setBase(LANGUAGE_BASES[lang]);
  }, []);
  return (
    <BrowserRouter key={base} basename={base || "/"}>
      <SiteLanguage base={base} onPick={pick}>
        {children}
      </SiteLanguage>
    </BrowserRouter>
  );
}

function SiteLanguage({
  base,
  onPick,
  children,
}: {
  base: string;
  onPick: (lang: Lang) => void;
  children: ReactNode;
}) {
  const location = useLocation();
  const { pathname } = location;
  const [initial] = useState(
    () =>
      // The admin is written in English only, menus and messages included.
      (IS_ADMIN_HOST ? "en" : siteAddress(window.location).lang) ??
      visitorLanguage(savedLanguage(), browserLanguages()),
  );
  const pageLanguage = base ? undefined : ownLanguage(location);
  const choose = useCallback(
    (lang: Lang) => {
      if (!isSitePath(pathname)) return;
      // The address follows the choice, so a copied link opens the same page.
      const { history, location } = window;
      const { search, hash } = location;
      history.replaceState(
        { ...history.state, usr: { sameSpot: true } },
        "",
        inLanguage(lang, { pathname, search, hash }),
      );
      onPick(lang);
    },
    [pathname, onPick],
  );
  return (
    <I18nProvider
      pathname={pathname}
      base={base}
      initial={initial}
      visit={pageLanguage && { lang: pageLanguage, key: location.key }}
      onChoose={choose}
    >
      {children}
    </I18nProvider>
  );
}

// A Gold link in a message names the language for that one visit. The legal pages
// are written in English, so there the browser decides until someone has chosen.
function ownLanguage(location: ReturnType<typeof useLocation>): Lang | undefined {
  if (isEnglishPath(location.pathname) && !savedLanguage())
    return detectLanguage(null, browserLanguages());
  return pricingLinkLanguage(location);
}
