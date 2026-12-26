import { SunMoon } from "lucide-react";
import { APPEARANCES, saveAppearance, useAppearance } from "../../lib/appearance";
import { useI18n } from "../../lib/i18n";
import "./AppearanceChoice.css";

const copy = {
  en: {
    label: "Appearance",
    light: "Light",
    dark: "Dark",
    system: "Auto",
    hint: "Dark is easier on the eyes at night. Auto follows your phone or computer.",
  },
  fa: {
    label: "رنگ صفحه",
    light: "روشن",
    dark: "تاریک",
    system: "خودکار",
    hint: "رنگ تاریک در شب برای چشم راحت‌تر است. «خودکار» مثل تلفون یا کمپیوتر شما تغییر می‌کند.",
  },
  ps: {
    label: "د پاڼې رنګ",
    light: "روښانه",
    dark: "تیاره",
    system: "اتومات",
    hint: "تیاره رنګ د شپې سترګو ته اسانه دی. «اتومات» ستاسو د موبایل یا کمپیوټر سره سم بدلېږي.",
  },
} as const;

/** The short row in the account menu. */
export function AppearanceRow() {
  const { lang } = useI18n();
  const c = copy[lang];
  const chosen = useAppearance();
  return (
    <div className="nav-choice" role="group" aria-label={c.label}>
      <span>
        <SunMoon />
        {c.label}
      </span>
      <div>
        {APPEARANCES.map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={value === chosen}
            onClick={() => saveAppearance(value)}
          >
            {c[value]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The same choice in the preferences, with a small picture of each look. */
export function AppearanceCards() {
  const { lang } = useI18n();
  const c = copy[lang];
  const chosen = useAppearance();
  return (
    <section>
      <h2>{c.label}</h2>
      <p className="web-profile-hint">{c.hint}</p>
      <div className="appearance-cards" role="group" aria-label={c.label}>
        {APPEARANCES.map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={value === chosen}
            onClick={() => saveAppearance(value)}
          >
            <span className="appearance-picture" aria-hidden="true">
              {value !== "dark" && <span className="light" />}
              {value !== "light" && <span className="dark" />}
            </span>
            {c[value]}
          </button>
        ))}
      </div>
    </section>
  );
}
