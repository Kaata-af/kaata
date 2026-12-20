import { Link } from "react-router-dom";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import "./Marketing.css";

// Kaata 3.0.1 Android release, isolated offline shop with fictional balances.
// Vite resolves the filenames at build time. Only the selected image is requested.
const captures = import.meta.glob<string>("../assets/marketing/*-??.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

export type Screen = "home" | "collect" | "pay" | "person";

export function AppScreen({ screen = "home", hero = false }: { screen?: Screen; hero?: boolean }) {
  const { t, lang } = useI18n();
  const label = screen === "person" ? t("feature.person") : t("hero.screen");
  return (
    <div className="market-device">
      <img
        src={captures[`../assets/marketing/${screen}-${lang}.webp`]}
        width={1080}
        height={2280}
        alt={
          screen === "collect" || screen === "pay" ? `${label} · ${t(`home.tab.${screen}`)}` : label
        }
        fetchPriority={hero ? "high" : "auto"}
        loading={hero ? "eager" : "lazy"}
      />
    </div>
  );
}

export function DownloadLink() {
  const { t } = useI18n();
  return (
    <Link to={campaignDownloadPath()} className="market-download">
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3v13m-5-5 5 5 5-5M2.5 16v5h19v-5" />
      </svg>
      {t("hero.cta")}
    </Link>
  );
}
