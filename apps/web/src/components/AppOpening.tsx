import { useI18n } from "../lib/i18n";
import { BrandLogo } from "./BrandLogo";

const opening = {
  en: "Opening Kaata…",
  fa: "کاتا باز می‌شود…",
  ps: "کاتا پرانیستل کېږي…",
};

// Keep the same footprint from the document handoff to the first book.
export function AppOpening() {
  const { lang } = useI18n();
  return (
    <div className="app-opening" role="status">
      <BrandLogo className="h-11 w-11" />
      <span className="sr-only">{opening[lang]}</span>
    </div>
  );
}
