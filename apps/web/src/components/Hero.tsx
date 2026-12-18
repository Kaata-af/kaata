import { useState } from "react";
import { Link } from "react-router-dom";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { PhoneMockupHome, useSampleRows } from "./PhoneMockups";
import { Button } from "./ui/button";
import { BrandLogo } from "./BrandLogo";

export function Hero() {
  const { t, isRTL } = useI18n();
  return (
    <section className="mx-auto max-w-6xl px-4 pb-16 pt-14 sm:px-6 md:pt-20">
      <div className="max-w-5xl mx-auto text-center">
        <Link
          to="/#pricing"
          className="mb-6 inline-flex rounded-full border items-center gap-2 border-neutral-200 bg-white px-3 py-1.5 shadow-sm text-xs font-medium leading-relaxed text-brand-primary underline-offset-4 hover:underline"
        >
          {t("hero.pricing")}
          <span aria-hidden="true">{isRTL ? "←" : "→"}</span>
        </Link>
        <h1 className="text-balance text-5xl font-semibold leading-[1.12] ltr:tracking-[-0.055em] md:text-6xl lg:text-7xl rtl:leading-snug text-brand-primary">
          {t("hero.title.line1")}
          {" "}
          {t("hero.title.line2")}
        </h1>

        <p className="mt-5 text-pretty text-base md:text-lg text-neutral-600 max-w-2xl mx-auto leading-relaxed">
          {t("hero.sub")}
        </p>

        <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center items-stretch sm:items-center">
          <Button asChild variant="brand" size="lg" className="min-h-11 rounded-full px-6">
            <Link to={campaignDownloadPath()}>{t("hero.cta")}</Link>
          </Button>
          <Button asChild variant="outline" size="lg" className="min-h-11 rounded-full px-6">
            <Link to="/#how">{t("hero.how")}</Link>
          </Button>
        </div>
      </div>

      <div className="mt-12 md:mt-16 md:rounded-[28px] md:border md:border-neutral-200 md:bg-neutral-50 md:p-2 lg:grid lg:grid-cols-[minmax(0,1fr)_284px] lg:items-center lg:gap-8 lg:px-8 lg:py-10">
        <div className="hidden min-w-0 md:block">
          <LedgerPreview />
        </div>
        <div className="flex min-w-0 justify-center md:hidden lg:flex">
          <PhoneMockupHome />
        </div>
      </div>
    </section>
  );
}

// Illustrate the web ledger using the same fictional accounts as the phone.
function LedgerPreview() {
  const { t } = useI18n();
  const rows = useSampleRows();
  const [filter, setFilter] = useState<"all" | "collect" | "pay">("all");
  const options = [
    ["all", t("mock.balance.title")],
    ["collect", t("home.tab.collect")],
    ["pay", t("home.tab.pay")],
  ] as const;

  return (
    <section
      aria-label={t("mock.preview.label")}
      className="overflow-hidden rounded-2xl border border-neutral-200 bg-white text-sm shadow-sm"
    >
      <div className="flex items-center justify-between gap-4 border-b px-7 py-5">
        <div className="flex items-center gap-3 text-base font-semibold">
          <BrandLogo className="size-8" />
          {t("mock.self.shop")}
        </div>
        <div className="flex gap-1 rounded-lg bg-neutral-100 p-1">
          {options.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className="rounded-md px-4 py-2 text-[13px] font-medium text-neutral-600 hover:text-black aria-pressed:bg-white aria-pressed:text-black aria-pressed:shadow-sm"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <ul className="min-h-[288px] divide-y divide-neutral-100 px-7" aria-live="polite">
        {rows.map(({ name, sub, balances }) => {
          const collect = balances[0].amount > 0;
          if (filter !== "all" && filter !== (collect ? "collect" : "pay")) return null;
          return (
            <li key={name} className="grid h-[72px] grid-cols-[2fr_1fr_1fr_1.5fr] items-center">
              <span className="flex items-center gap-3 font-medium">
                <span aria-hidden="true" className="grid size-9 place-items-center rounded-full border bg-neutral-50">
                  {name[0]}
                </span>
                {name}
              </span>
              <span className="text-neutral-500">{sub}</span>
              <span className="flex items-center gap-2 text-neutral-600">
                <span aria-hidden="true" className={collect ? "text-collect-strong" : "text-pay-strong"}>
                  {collect ? "↙" : "↗"}
                </span>
                {t(collect ? "home.tab.collect" : "home.tab.pay")}
              </span>
              <span className="grid text-end font-medium tabular-nums">
                {balances.map(({ amount, currency }) => (
                  <bdi key={currency} dir="ltr">
                    {Math.abs(amount).toLocaleString("en-US")} {currency}
                  </bdi>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
