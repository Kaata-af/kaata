import { useI18n } from "../lib/i18n";
import { AppScreen, DownloadLink } from "./Marketing";
import { GUIDE_URL } from "./DownloadDemo";

export function Hero() {
  const { t } = useI18n();
  return (
    <section className="market-hero">
      <div className="market-intro">
        <h1>{t("hero.title")}</h1>
        <p>{t("hero.sub")}</p>
        <div className="market-actions">
          <DownloadLink />
          <a
            className="market-guide"
            href={GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${t("hero.guide")} · ${t("download.demo.youtube")}`}
          >
            <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2.2" />
              <path d="M12.5 9.75 23 16l-10.5 6.25Z" fill="currentColor" />
            </svg>
            {t("hero.guide")}
          </a>
        </div>
      </div>
      <AppScreen hero />
    </section>
  );
}
