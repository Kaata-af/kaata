import { QRCodeSVG } from "qrcode.react";
import { useHref } from "react-router-dom";
import { DownloadDemo } from "../components/DownloadDemo";
import { AppScreen } from "../components/Marketing";
import { SiteFooter, SiteHeader } from "../components/SiteChrome";
import { AppStoreBadge, PlayStoreBadge } from "../components/StoreButtons";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { currentPhonePlatform } from "../lib/web-phone";
import { WEB_ROUTES } from "../lib/web-routes";

export function Download() {
  const { t, lang, isRTL } = useI18n();
  const ios = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);
  const platforms = ios ? ["ios", "android"] : ["android", "ios"];
  const phone = currentPhonePlatform();
  // The phone opens this page in the language of the computer.
  const scan = useHref(campaignDownloadPath());

  return (
    <div className="marketing" lang={lang} dir={isRTL ? "rtl" : "ltr"}>
      <SiteHeader marketing />
      <main>
        <section data-download-hero className="market-hero install">
          <div className="market-intro">
            <h1>{t("download.title")}</h1>
            <p>{t("download.sub")}</p>
            <div className="install-stores">
              {platforms.map((platform) => (
                <div key={platform} data-download-platform={platform}>
                  {platform === "ios" ? <AppStoreBadge /> : <PlayStoreBadge />}
                </div>
              ))}
            </div>
            <p className="install-note">{t("download.assurance")}</p>
          </div>
          {!phone && (
            <figure className="install-qr">
              <QRCodeSVG
                value={`https://kaata.af${scan}`}
                size={180}
                level="M"
                marginSize={4}
                title={t("download.scan")}
              />
              <figcaption>{t("download.scan")}</figcaption>
            </figure>
          )}
          <div className={phone ? "install-mobile" : "install-mobile md:hidden"}>
            <AppScreen />
          </div>
        </section>
        <DownloadDemo />
        <div className="market-close">
          <h2 className="market-title">{t("download.web")}</h2>
          <p className="mb-7 mt-4 text-neutral-600">{t("download.webBody")}</p>
          <a className="market-download" href={WEB_ROUTES.workspace}>
            {t("nav.web")}
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="rtl:-scale-x-100"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 18 18 6M6 6h12v12" />
            </svg>
          </a>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
