import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FACEBOOK_URL, INSTAGRAM_URL, TIKTOK_URL, WHATSAPP_CONTACT_URL, YOUTUBE_URL } from "../env";
import { campaignDownloadPath, campaignStoreHref, fireStoreClick } from "../lib/analytics";
import { useI18n, type Lang } from "../lib/i18n";
import { currentPhonePlatform } from "../lib/web-phone";
import { BrandLogo } from "./BrandLogo";
import { Button } from "./ui/button";
import { SelectField } from "./ui/select-field";

// Header mirrors dub.co's chassis: logo at the start, nav links centered,
// primary CTA at the end (start/end flip with the document direction for
// Persian). Border and backdrop blur are absent at the top of the page and
// fade in once the user starts scrolling.
export function SiteHeader() {
  const scrolled = useScrolled(8);
  const { t, lang, setLang } = useI18n();
  const [phone] = useState(currentPhonePlatform);
  const store = phone === "ios" ? "appstore" : phone === "android" ? "play" : null;

  return (
    <header
      className={`sticky top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-200 border-b ${
        scrolled
          ? "bg-white/70 backdrop-blur-xl border-neutral-200/60"
          : "bg-transparent border-transparent"
      }`}
    >
      {/* Flex on mobile (logo + actions hug the edges), grid on desktop so
          the nav stays perfectly centered between the two. */}
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-16 flex lg:grid lg:grid-cols-[1fr_auto_1fr] items-center justify-between">
        {/* Logo */}
        <Link to="/" className="flex items-center gap-1.5 sm:gap-2 md:justify-self-start">
          <BrandLogo />
          {/* Persian wordmark (کاتا.) drops tracking-tight — negative
              letter-spacing breaks Arabic-script joining. */}
          <span
            className={`text-base sm:text-xl font-semibold text-brand-primary ${lang !== "en" ? "" : "tracking-tight"}`}
          >
            {t("brand.wordmark")}
          </span>
        </Link>

        {/* Center nav (desktop only) */}
        <nav className="hidden lg:flex lg:justify-self-center items-center gap-7 text-[13px]">
          <Link
            to="/#product"
            className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors"
          >
            {t("nav.product")}
          </Link>
          <Link
            to="/#how"
            className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors"
          >
            {t("nav.how")}
          </Link>
          <Link
            to="/#pricing"
            className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors"
          >
            {t("nav.pricing")}
          </Link>
          <Link
            to={campaignDownloadPath()}
            className="text-neutral-600 hover:text-neutral-900 font-medium transition-colors"
          >
            {t("nav.download")}
          </Link>
        </nav>

        <div className="flex items-center gap-1 sm:gap-2 md:justify-self-end">
          <label className="sr-only" htmlFor="site-language">
            {lang === "ps" ? "ژبه" : lang === "fa" ? "زبان" : "Language"}
          </label>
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

          <Button asChild variant="brand" size="sm" className="h-9 rounded-full px-3 text-xs sm:px-4 sm:text-[13px]">
            {store ? (
              <a
                href={campaignStoreHref(store)}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                onClick={() => fireStoreClick(store)}
              >
                {t("nav.downloadApp")}
              </a>
            ) : (
              <Link reloadDocument={!phone} to={phone ? campaignDownloadPath() : "/app"}>
                {t(phone ? "nav.downloadApp" : "nav.web")}
              </Link>
            )}
          </Button>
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
