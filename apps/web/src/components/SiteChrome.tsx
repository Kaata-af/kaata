import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  FACEBOOK_URL,
  INSTAGRAM_URL,
  LINKEDIN_URL,
  TIKTOK_URL,
  WHATSAPP_CONTACT_URL,
  YOUTUBE_URL,
} from "../env";
import { campaignDownloadPath, campaignStoreHref, fireStoreClick } from "../lib/analytics";
import { useI18n, type Lang } from "../lib/i18n";
import { currentPhonePlatform } from "../lib/web-phone";
import { WEB_ROUTES, WORKSPACE_PATHS } from "../lib/web-routes";
import { openWhatsAppContact } from "../lib/whatsapp";
import { BrandLogo } from "./BrandLogo";
import { Button } from "./ui/button";
import { SelectField } from "./ui/select-field";

export function SiteHeader({
  marketing = false,
  product,
}: {
  marketing?: boolean;
  product?: "hawala" | "inventory";
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    firstLink.current?.focus({ preventScroll: true });

    // A tap can blur a link with no relatedTarget before the click reaches
    // the next link or the close button. Only dismiss on a known outside target.
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !header.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
    };
  }, [menuOpen]);
  const scrolled = useScrolled(8);
  const { t, lang, setLang } = useI18n();
  const [device] = useState(currentPhonePlatform);
  const phone = product ? null : device;
  const store = phone === "ios" ? "appstore" : phone === "android" ? "play" : null;

  return (
    <header
      ref={header}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) setMenuOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}
      className={`sticky top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-200 border-b ${
        scrolled || menuOpen
          ? "bg-white/70 backdrop-blur-xl border-neutral-200/60"
          : "bg-transparent border-transparent"
      }`}
    >
      {/* Flex on mobile (logo + actions hug the edges), grid on desktop so
          the nav stays perfectly centered between the two. */}
      <div className="site-row max-w-6xl mx-auto px-3 sm:px-6 h-16 flex lg:grid lg:grid-cols-[1fr_auto_1fr] items-center justify-between">
        {/* Logo */}
        <Link
          to="/"
          className="site-brand flex items-center gap-1.5 sm:gap-2 md:justify-self-start"
        >
          <BrandLogo />
          {/* Persian wordmark (کاتا.) drops tracking-tight — negative
              letter-spacing breaks Arabic-script joining. */}
          <span
            className={`text-base sm:text-xl font-semibold text-brand-primary ${lang !== "en" ? "" : "tracking-tight"}`}
          >
            {t("brand.wordmark")}
          </span>
        </Link>

        <nav
          id="site-nav"
          className={`site-nav hidden lg:flex lg:justify-self-center items-center gap-7 text-[13px] ${menuOpen ? "is-open" : ""}`}
        >
          {(
            [
              [product ? `/${product}#journal` : "/#product", t("nav.product")],
              ["/hawala", t("nav.hawala")],
              ["/inventory", t("nav.inventory")],
              [product ? `/${product}#${product}-demo` : "/#how", t("nav.how")],
              ["/#pricing", t("nav.pricing")],
              [campaignDownloadPath(), t("nav.download")],
            ] as const
          ).map(([to, label], index) => (
            <Link
              ref={index === 0 ? firstLink : undefined}
              key={to}
              to={to}
              aria-current={product && to === `/${product}` ? "page" : undefined}
              className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors"
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className="site-actions flex items-center gap-1 sm:gap-2 md:justify-self-end">
          <label className="sr-only" htmlFor="site-language">
            {lang === "ps" ? "ژبه" : lang === "fa" ? "زبان" : "Language"}
          </label>
          <div className="flex items-center relative">
            {marketing && (
              <svg
                aria-hidden="true"
                className="site-globe"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <circle cx="12" cy="12" r="9.5" />
                <ellipse cx="12" cy="12" rx="4.5" ry="9.5" />
                <path d="M3 9h18M3 15h18" />
              </svg>
            )}
            <SelectField
              id="site-language"
              value={lang}
              onValueChange={(value) => setLang(value as Lang)}
              dir={lang === "en" ? "ltr" : "rtl"}
              className="w-[84px] px-2 text-xs sm:w-[100px] sm:px-3 sm:text-[13px] border-neutral-200 bg-white/60 text-muted-foreground"
              options={[
                { value: "en", label: <span lang="en">English</span> },
                { value: "fa", label: <span lang="fa">دری</span> },
                { value: "ps", label: <span lang="ps">پښتو</span> },
              ]}
            />
          </div>

          <Button
            asChild
            variant="brand"
            size="sm"
            className="site-action h-9 rounded-full px-3 text-xs sm:px-4 sm:text-[13px]"
          >
            {store ? (
              <a
                href={campaignStoreHref(store)}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                onClick={() => fireStoreClick(store)}
              >
                {t(marketing ? "nav.getApp" : "nav.downloadApp")}
              </a>
            ) : (
              <Link
                reloadDocument={!phone}
                to={
                  phone
                    ? campaignDownloadPath()
                    : product
                      ? WORKSPACE_PATHS[product]
                      : WEB_ROUTES.workspace
                }
              >
                {t(phone ? (marketing ? "nav.getApp" : "nav.downloadApp") : "nav.web")}
                {marketing && !phone && (
                  <svg
                    className="rtl:-scale-x-100"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M6 18 18 6M6 6h12v12" />
                  </svg>
                )}
              </Link>
            )}
          </Button>
          {marketing && (
            <button
              ref={menuButton}
              type="button"
              aria-label={t("nav.menu")}
              aria-controls="site-nav"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
              className="grid size-10 place-items-center rounded-full hover:bg-neutral-100 lg:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d={menuOpen ? "m5 5 14 14M5 19 19 5" : "M3 6h18M3 12h18M3 18h18"} />
              </svg>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

function useScrolled(threshold: number): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return scrolled;
}

export function SiteFooter() {
  const { t, lang } = useI18n();
  return (
    <footer className="border-t border-neutral-200 bg-white">
      <div className="max-w-6xl mx-auto px-6 py-16 grid md:grid-cols-3 gap-12 md:gap-6">
        <div>
          <Link to="/" className="flex items-center gap-2">
            <BrandLogo className="h-7 w-7" />
            <span
              className={`text-lg font-bold text-brand-primary ${lang !== "en" ? "" : "tracking-tight"}`}
            >
              {t("brand.wordmark")}
            </span>
          </Link>
          <p className="mt-4 text-sm text-neutral-500 max-w-xs leading-relaxed">
            {t("footer.tagline")}
          </p>

          {/* Social profiles. Icon-only links, so each carries an aria-label.
              Icons inherit currentColor and share the same neutral hover as the
              text links above. */}
          <div className="mt-6 flex items-center gap-2">
            {[
              { href: FACEBOOK_URL, label: t("footer.followFacebook"), icon: <FacebookIcon /> },
              { href: INSTAGRAM_URL, label: t("footer.followInstagram"), icon: <InstagramIcon /> },
              { href: TIKTOK_URL, label: t("footer.followTiktok"), icon: <TiktokIcon /> },
              { href: YOUTUBE_URL, label: t("footer.followYoutube"), icon: <YoutubeIcon /> },
              { href: LINKEDIN_URL, label: t("footer.followLinkedIn"), icon: <LinkedInIcon /> },
            ].map(({ href, label, icon }) => (
              <Button
                key={href}
                asChild
                variant="ghost"
                size="icon"
                className="rounded-lg text-neutral-500 hover:text-neutral-900"
              >
                <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>
                  {icon}
                </a>
              </Button>
            ))}
          </div>
        </div>

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-900">
            {t("footer.product")}
          </h3>
          <ul className="mt-4 space-y-2.5 text-sm text-neutral-500">
            <li>
              <Link to="/hawala" className="hover:text-neutral-900 transition-colors">
                {t("nav.hawala")}
              </Link>
            </li>
            <li>
              <Link to="/inventory" className="hover:text-neutral-900 transition-colors">
                {t("nav.inventory")}
              </Link>
            </li>
            <li>
              <Link to="/#pricing" className="hover:text-neutral-900 transition-colors">
                {t("nav.pricing")}
              </Link>
            </li>
            <li>
              <Link
                to={campaignDownloadPath()}
                className="hover:text-neutral-900 transition-colors"
              >
                {t("footer.download")}
              </Link>
            </li>
            <li>
              <Link to="/#how" className="hover:text-neutral-900 transition-colors">
                {t("footer.how")}
              </Link>
            </li>
            <li>
              <Link to="/#product" className="hover:text-neutral-900 transition-colors">
                {t("footer.inside")}
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-900">
            {t("footer.company")}
          </h3>
          <ul className="mt-4 space-y-2.5 text-sm text-neutral-500">
            <li>
              <a
                href={WHATSAPP_CONTACT_URL}
                onClick={openWhatsAppContact}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-neutral-900 transition-colors"
              >
                {t("footer.contact")}
              </a>
            </li>
            <li>
              <Link to="/privacy" className="hover:text-neutral-900 transition-colors">
                {t("footer.privacy")}
              </Link>
            </li>
            <li>
              <Link to="/terms" className="hover:text-neutral-900 transition-colors">
                {t("footer.terms")}
              </Link>
            </li>
            <li>
              <Link to="/delete-account" className="hover:text-neutral-900 transition-colors">
                {t("footer.deleteAccount")}
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-neutral-200">
        <div className="max-w-6xl mx-auto px-6 py-5 text-xs text-neutral-500">
          {t("footer.copyright")}
        </div>
      </div>
    </footer>
  );
}

// Feather-style monoline glyphs — consistent stroke weight with the minimal
// footer, and they draw with currentColor so hover states just work.
function FacebookIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

// TikTok's note glyph, drawn monoline to sit with the other two (the official
// mark is a filled multi-color logo — it would fight the neutral footer and
// couldn't inherit the hover color).
function TiktokIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
    </svg>
  );
}

function LinkedInIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="7.3" cy="7" r="1.35" />
      <path d="M6.1 10h2.4v8H6.1zM10.6 10h2.3v1.1a2.9 2.9 0 0 1 2.6-1.3c2.2 0 3.1 1.3 3.1 3.7V18h-2.4v-4.2c0-1.3-.4-1.9-1.4-1.9-1.2 0-1.8.8-1.8 2.1v4h-2.4z" />
    </svg>
  );
}

function YoutubeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z" />
      <polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02" />
    </svg>
  );
}
