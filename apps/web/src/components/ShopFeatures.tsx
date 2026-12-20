import { useState } from "react";
import { useLocation } from "react-router-dom";
import team from "../assets/marketing/shop-team.webp";
import { useI18n } from "../lib/i18n";
import { AppScreen, type Screen } from "./Marketing";

const roles = [
  ["viewer", "feature.members.point3"],
  ["clerk", "feature.members.point2"],
  ["editor", "feature.members.point1"],
] as const;

export function TeamAccess() {
  const { t } = useI18n();
  const [selected, setSelected] = useState(1);
  return (
    <section id="how" className="market-section">
      <div id="members">
        <h2 className="market-title">{t("feature.members.title")}</h2>
        <p className="market-copy">{t("feature.members.body")}</p>
        <div className="market-toggle" role="group" aria-label={t("feature.members.eyebrow")}>
          {roles.map(([role], i) => (
            <button
              type="button"
              key={role}
              aria-pressed={selected === i}
              onClick={() => setSelected(i)}
            >
              {t(`vaultSettings.role.${role}`)}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="mt-5 min-h-20 text-base leading-relaxed">
          <p className="market-reveal" key={selected}>
            {t(roles[selected][1])}
          </p>
        </div>
      </div>
      <img src={team} alt="" width={1080} height={810} loading="lazy" />
    </section>
  );
}

const features = [
  ["shared", "shared"],
  ["bills", "bills"],
  ["reminders", "ping"],
  ["notifications", "notifications"],
  ["businesses", "businesses"],
  ["offline", "offline"],
  ["backup", "backup"],
] as const;

export function ShopFeatures() {
  const { t } = useI18n();
  const { hash } = useLocation();
  const [filter, setFilter] = useState<Screen>("home");
  const options = [
    ["home", t("feature.balances")],
    ["collect", t("home.tab.collect")],
    ["pay", t("home.tab.pay")],
  ] as const;
  return (
    <section id="product" className="border-y border-neutral-200 bg-neutral-50">
      <div className="market-section">
        <div className="min-w-0 md:order-last">
          <h2 className="market-title">{t("feature.title")}</h2>
          <p className="market-copy">{t("feature.summary")}</p>
          <div className="mt-7 divide-y divide-neutral-200 border-y border-neutral-200" key={hash}>
            {features.map(([id, key]) => (
              <details id={id} key={id} open={hash === `#${id}`}>
                <summary>{t(`feature.${key}.eyebrow`)}</summary>
                <p>{t(`feature.${key}.body`)}</p>
              </details>
            ))}
            <details id="more-features" open={hash === "#more-features"}>
              <summary>{t("extras.eyebrow")}</summary>
              <ul className="list-disc space-y-2 ps-5">
                {(["currencies", "search", "reminders", "lock"] as const).map((key) => (
                  <li key={key}>{t(`extras.${key}.body`)}</li>
                ))}
              </ul>
            </details>
          </div>
        </div>
        <div className="market-example">
          <div role="group" className="market-toggle" aria-label={t("feature.balances")}>
            {options.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <AppScreen screen={filter} />
          </div>
          <button
            type="button"
            className="market-account"
            onClick={() => setFilter(filter === "person" ? "home" : "person")}
          >
            {t(filter === "person" ? "feature.back" : "feature.open")}
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              className="size-4 rtl:-scale-x-100"
            >
              <path d={filter === "person" ? "M20 12H4m7 7-7-7 7-7" : "M4 12h16m-7 7 7-7-7-7"} />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
