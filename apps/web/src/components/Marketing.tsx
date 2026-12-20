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

// Device chrome is decorative. Keep its clock and indicators in the same
// positions when the ledger itself is in Dari or Pashto.
function PhoneStatusBar() {
  return (
    <svg
      viewBox="0 0 393 55"
      className="market-status"
      aria-hidden="true"
      direction="ltr"
      fill="currentColor"
      fontFamily="Inter, sans-serif"
      fontWeight="700"
    >
      <text x="35" y="33" fontSize="16.5" letterSpacing="-.5">
        9:41
      </text>
      <rect x="137.5" y="11" width="118" height="33" rx="16.5" fill="black" />
      <circle cx="239" cy="27.5" r="7" fill="#0c0c0e" />
      <circle cx="239" cy="27.5" r="4" fill="#15161b" />
      <circle cx="240.2" cy="26" r="1.35" fill="#444954" />
      <rect x="290" y="29" width="3.5" height="4" rx="1" />
      <rect x="295" y="26" width="3.5" height="7" rx="1" />
      <rect x="300" y="23" width="3.5" height="10" rx="1" />
      <rect x="305" y="20" width="3.5" height="13" rx="1" />
      <text x="314" y="33" fontSize="15" letterSpacing="-.55">
        5G
      </text>
      <rect
        x="340"
        y="20.5"
        width="25"
        height="12"
        rx="3.5"
        fill="none"
        stroke="currentColor"
        strokeOpacity=".45"
        strokeWidth="1.25"
      />
      <rect x="342" y="22.5" width="21" height="8" rx="2" />
      <path d="M367 24a2.7 2.7 0 0 1 0 5Z" opacity=".55" />
    </svg>
  );
}

export function AppScreen({ screen = "home", hero = false }: { screen?: Screen; hero?: boolean }) {
  const { t, lang } = useI18n();
  const label = screen === "person" ? t("feature.person") : t("hero.screen");
  return (
    <div className="market-device">
      <div className="market-display" dir="ltr">
        <PhoneStatusBar />
        <img
          dir={lang === "en" ? "ltr" : "rtl"}
          src={captures[`../assets/marketing/${screen}-${lang}.webp`]}
          width={1080}
          height={2280}
          alt={
            screen === "collect" || screen === "pay"
              ? `${label} · ${t(`home.tab.${screen}`)}`
              : label
          }
          fetchPriority={hero ? "high" : "auto"}
          loading={hero ? "eager" : "lazy"}
        />
      </div>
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
