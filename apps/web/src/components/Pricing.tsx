import { Link } from "react-router-dom";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { WEB_PRO_OFFERS } from "../lib/web-pro";
import { WEB_ROUTES } from "../lib/web-routes";
import { ProductComparison } from "./ProductComparison";
import { Button } from "./ui/button";

const features = {
  free: [
    "pricing.free.item3",
    "pricing.free.item2",
    "pricing.free.item7",
    "pricing.free.item8",
    "pricing.free.item9",
    "pricing.free.item4",
    "pricing.free.item5",
    "pricing.free.item6",
    "pricing.free.item1",
  ],
  pro: [
    "pricing.pro.item4",
    "pricing.pro.item5",
    "pricing.pro.item3",
    "pricing.pro.item1",
    "pricing.pro.item2",
  ],
} as const;

const questions = [
  ["pricing.faq.q1", "pricing.faq.a1"],
  ["pricing.faq.q2", "pricing.faq.a2"],
  ["pricing.faq.q3", "pricing.faq.a3"],
  ["pricing.reassurance.title", "pricing.reassurance.body"],
] as const;

export function Pricing({ fromGoldBanner = false }: { fromGoldBanner?: boolean }) {
  const { t } = useI18n();
  return (
    <section
      id="pricing"
      aria-labelledby="pricing-title"
      className="scroll-mt-16 border-t border-neutral-200 bg-white"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 md:py-24">
        <h2 id="pricing-title" className="market-title text-balance text-center">
          {t(fromGoldBanner ? "pricing.banner.title" : "pricing.title")}
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-balance text-center leading-relaxed text-neutral-600 md:text-lg">
          {t("pricing.body")}
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-2 md:gap-y-0">
          <Plan tier={fromGoldBanner ? "pro" : "free"} />
          <Plan tier={fromGoldBanner ? "free" : "pro"} />
        </div>
        <ProductComparison />

        <div className="mt-16 grid gap-6 md:mt-20 md:grid-cols-[1fr_2fr] md:gap-12">
          <h3 className="text-balance text-2xl font-semibold ltr:tracking-tight md:pt-4 md:text-3xl">
            {t("pricing.faq.title")}
          </h3>
          <div className="divide-y divide-neutral-200 border-y border-neutral-200">
            {questions.map(([question, answer]) => (
              <details key={question} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-medium text-neutral-900 hover:text-neutral-600 focus-visible:outline-offset-4 [&::-webkit-details-marker]:hidden">
                  {t(question)}
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                    className="size-5 shrink-0"
                  >
                    <path d="M4 10h12" />
                    <path d="M10 4v12" className="group-open:hidden" />
                  </svg>
                </summary>
                <p className="max-w-prose pb-5 leading-relaxed text-neutral-600">{t(answer)}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Plan({ tier }: { tier: keyof typeof features }) {
  const { t, lang } = useI18n();
  const gold = tier === "pro";
  const prices = new Intl.NumberFormat(lang === "en" ? "en-US" : `${lang}-AF`, {
    numberingSystem: lang === "en" ? "latn" : "arabext",
  });
  return (
    <article
      className={cn(
        "grid min-w-0 items-start rounded-2xl border p-5 sm:p-7 md:row-span-5 md:grid-rows-subgrid md:p-6 lg:p-8",
        gold
          ? "border-[#695431] bg-[#1e1d1b] text-[#d8d2c5]"
          : "border-neutral-200 bg-white text-neutral-600",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div
          className={cn("flex items-center gap-2", gold ? "text-[#ffdb89]" : "text-neutral-950")}
        >
          {gold && (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
              aria-hidden="true"
              className="size-6 shrink-0"
            >
              <path d="M2 9 6 4h12l4 5-10 12L2 9Zm0 0h20M12 21 8 9l4-5 4 5-4 12" />
            </svg>
          )}
          <h3 className="font-[family-name:var(--heading)] text-2xl font-bold ltr:tracking-tight md:text-[1.75rem]">
            {t(`pricing.${tier}.name`)}
          </h3>
        </div>
        <span className="text-sm font-medium">{t(`pricing.${tier}.badge`)}</span>
      </div>
      <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        {gold ? (
          WEB_PRO_OFFERS.map((offer, index) => (
            <span key={offer.id} className="inline-flex flex-wrap items-baseline gap-1.5">
              {index > 0 && <span className="me-1.5">{t("pricing.pro.or")}</span>}
              <strong className="text-xl font-semibold tabular-nums text-white ltr:tracking-tight">
                <bdi>{prices.format(offer.amount_minor / 100)}</bdi> {t("pricing.free.currency")}
              </strong>
              <span>
                / {t(offer.duration_months === 1 ? "pricing.pro.month" : "pricing.pro.year")}
              </span>
            </span>
          ))
        ) : (
          <>
            <strong className="text-xl font-semibold tabular-nums text-neutral-950 ltr:tracking-tight">
              <bdi>{prices.format(0)}</bdi> {t("pricing.free.currency")}
            </strong>
            <span>{t("pricing.free.period")}</span>
          </>
        )}
      </p>
      <p className="mt-2 text-sm leading-relaxed">{t(`pricing.${tier}.body`)}</p>
      <div className={cn("my-6 border-t pt-6", gold ? "border-[#695431]" : "border-neutral-200")}>
        <ul
          className={cn(
            "space-y-2.5 text-sm leading-relaxed sm:text-[15px]",
            gold ? "text-[#fffaf0]" : "text-neutral-800",
          )}
        >
          {features[tier].map((key) => (
            <li key={key} className="flex items-start gap-2.5">
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={cn("mt-0.5 size-[18px] shrink-0", gold && "text-[#ffdb89]")}
              >
                <path d="m4 10 4 4 8-8" />
              </svg>
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-5 space-y-2 text-sm leading-relaxed">
          {gold ? (
            <>
              <p>{t("pricing.pro.viewing")}</p>
              <p>
                {t("pricing.pro.account")} {t("pricing.pro.payment")}
              </p>
            </>
          ) : (
            <p>{t("pricing.free.note")}</p>
          )}
        </div>
      </div>
      <Button
        asChild
        variant="brand"
        size="lg"
        className={cn(
          "h-auto min-h-11 w-full whitespace-normal rounded-full px-4 py-3 text-center font-semibold shadow-none focus-visible:ring-2 focus-visible:ring-offset-2",
          gold &&
            "border-[#ffdb89] bg-transparent text-[#ffdb89] hover:bg-[#ffdb89] hover:text-[#1e1d1b] focus-visible:ring-white focus-visible:ring-offset-[#1e1d1b]",
        )}
      >
        <Link reloadDocument={gold} to={gold ? WEB_ROUTES.subscription : campaignDownloadPath()}>
          {t(`pricing.${tier}.cta`)}
        </Link>
      </Button>
    </article>
  );
}
