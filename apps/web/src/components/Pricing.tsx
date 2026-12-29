import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { cn } from "../lib/utils";
import { publicProPrice, WEB_PRO_OFFERS, webProYearOffer, type WebProPlan } from "../lib/web-pro";
import { WEB_ROUTES } from "../lib/web-routes";
import { GoldBars } from "./GoldIcon";
import { Start } from "./Landing";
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
    "pricing.pro.item3",
    "pricing.pro.item4",
    "pricing.pro.item1",
    "pricing.pro.item5",
    "pricing.pro.item2",
    "pricing.pro.item6",
  ],
} as const;

export const pricingQuestions = [
  ["pricing.faq.q1", "pricing.faq.a1"],
  ["pricing.faq.q2", "pricing.faq.a2"],
  ["pricing.faq.q5", "pricing.faq.a5"],
  ["pricing.faq.q4", "pricing.faq.a4"],
  ["pricing.faq.q6", "pricing.faq.a6"],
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
          {t(fromGoldBanner ? "pricing.banner.title" : "pricing.heading")}
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-balance text-center leading-relaxed text-neutral-600 md:text-lg">
          {t("pricing.body")}
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-2 md:gap-y-0">
          <Plan tier={fromGoldBanner ? "pro" : "free"} />
          <Plan tier={fromGoldBanner ? "free" : "pro"} />
        </div>
        <p className="mt-7 text-center">
          <Link
            to="/pricing"
            className="inline-flex min-h-11 items-center font-medium text-neutral-800 underline underline-offset-4 hover:text-neutral-500"
          >
            {t("pricing.more")}
          </Link>
        </p>
        <ProductComparison />

        <div className="mt-16 grid gap-6 md:mt-20 md:grid-cols-[1fr_2fr] md:gap-12">
          <h3 className="text-balance text-2xl font-semibold ltr:tracking-tight md:pt-4 md:text-3xl">
            {t("pricing.faq.title")}
          </h3>
          <div className="divide-y divide-neutral-200 border-y border-neutral-200">
            {pricingQuestions.map(([question, answer]) => (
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

/** `short` has one sentence and a line below the button, instead of the list. */
export function Plan({
  tier,
  short,
}: {
  tier: keyof typeof features;
  short?: { body: string; note: string };
}) {
  const { t, lang } = useI18n();
  const gold = tier === "pro";
  const Name = short ? "h2" : "h3";
  return (
    <article
      className={cn(
        "grid min-w-0 grid-cols-1 items-start rounded-2xl border px-[min(1.25rem,7vw)] py-5 text-start sm:p-7 md:row-span-5 md:grid-rows-subgrid md:p-6 lg:p-8",
        gold
          ? "border-[#695431] bg-[#1e1d1b] text-[#d8d2c5]"
          : "border-neutral-200 bg-white text-neutral-600",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className={cn("flex items-center", gold ? "text-[#ffdb89]" : "text-neutral-950")}>
          {gold && <GoldBars className="me-2 h-auto w-8 shrink-0" />}
          <Name className="font-[family-name:var(--heading)] text-2xl font-bold ltr:tracking-tight md:text-[1.75rem]">
            {t(`pricing.${tier}.name`)}
          </Name>
        </div>
        <span className="text-sm font-medium">{t(`pricing.${tier}.badge`)}</span>
      </div>
      {/* A margin and no gap, because older phones skip gap in a flex row. */}
      <p className="mt-3 flex flex-wrap items-baseline gap-y-1 text-sm">
        <strong
          className={cn(
            "me-3 text-3xl font-bold ltr:tracking-tight",
            gold ? "text-white" : "text-neutral-950",
          )}
        >
          {publicProPrice(gold ? WEB_PRO_OFFERS[0].amount_minor : 0, lang)}
        </strong>
        <span className="text-base">
          {gold ? `/ ${t("pricing.pro.month")}` : t("pricing.free.period")}
        </span>
      </p>
      <p className={cn("mt-2 leading-relaxed", short && "mb-5 md:mb-6")}>
        {short ? short.body : t(`pricing.${tier}.body`)}
      </p>
      {!short && <PlanDetails tier={tier} />}
      {gold ? (
        <GoldOffers saved={!!short} />
      ) : short ? (
        <div className="grid grid-cols-1 gap-2.5">
          <Start page="pricing" />
          {/* As tall as the two offers beside it. */}
          <a
            href={WEB_ROUTES.workspace}
            className="hidden min-h-[52px] items-center justify-center gap-2 rounded-xl border border-neutral-300 font-semibold text-neutral-900 hover:border-neutral-400 hover:bg-neutral-50 md:flex"
          >
            {t("nav.web")}
            <ArrowUpRight className="size-[1.1em] rtl:-scale-x-100" aria-hidden />
          </a>
        </div>
      ) : (
        <Button
          asChild
          variant="brand"
          size="lg"
          className="h-auto min-h-[52px] w-full whitespace-normal rounded-xl px-4 py-3 text-center text-base font-semibold shadow-none focus-visible:ring-2 focus-visible:ring-offset-2"
        >
          <Link to={campaignDownloadPath()}>{t("pricing.free.cta")}</Link>
        </Button>
      )}
      {short && <p className="mt-3.5 text-sm leading-relaxed">{short.note}</p>}
    </article>
  );
}

function PlanDetails({ tier }: { tier: keyof typeof features }) {
  const { t } = useI18n();
  const gold = tier === "pro";
  return (
    <div className={cn("my-6 border-t pt-6", gold ? "border-[#695431]" : "border-neutral-200")}>
      <ul
        className={cn(
          "space-y-2.5 text-sm leading-relaxed sm:text-[15px]",
          gold ? "text-[#fffaf0]" : "text-neutral-800",
        )}
      >
        {features[tier].map((key) => (
          <li key={key} className="flex items-start">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={cn("me-2.5 mt-0.5 size-[18px] shrink-0", gold && "text-[#ffdb89]")}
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
            <p>{t("pricing.pro.payment")}</p>
            <p>{t("pricing.pro.ways")}</p>
          </>
        ) : (
          <p>{t("pricing.free.note")}</p>
        )}
      </div>
    </div>
  );
}

/** The way to Gold. `saved` says what a year saves in money, not in months. */
export function GoldOffers({ saved }: { saved: boolean }) {
  return (
    <div className="gold-offers grid grid-cols-1 gap-2.5">
      {WEB_PRO_OFFERS.map((offer) => (
        <BuyGold key={offer.id} offer={offer} saved={saved} />
      ))}
    </div>
  );
}

// The period and its price are the button. It opens the payment for exactly that.
function BuyGold({ offer, saved }: { offer: WebProPlan; saved: boolean }) {
  const { t, lang } = useI18n();
  const year = offer.duration_months === 12;
  const deal = year ? webProYearOffer(WEB_PRO_OFFERS) : null;
  return (
    <a
      href={`${WEB_ROUTES.subscription}?plan=${year ? "year" : "month"}`}
      className={cn(
        "flex min-h-[52px] flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#ffdb89] px-[min(0.875rem,5vw)] py-2.5 font-semibold sm:px-4",
        year
          ? "text-[#ffdb89] hover:bg-[#2c2923]"
          : "bg-[#ffdb89] text-[#1e1d1b] hover:bg-[#ffe6ab]",
      )}
    >
      {/* The price goes below only when large text leaves no room beside it. */}
      <span className="grow basis-[4.75rem]">
        {t(year ? "pricing.pro.getYear" : "pricing.pro.getMonth")}
        {deal && (
          <small className="block text-[13px] font-medium leading-snug text-[#d8d2c5]">
            {saved
              ? t("pricing.pro.saved", { amount: publicProPrice(deal.saved, lang) })
              : deal.monthsPaid && t("pricing.pro.deal", { count: deal.monthsPaid })}
          </small>
        )}
      </span>
      <span className="flex flex-wrap items-center text-lg">
        <span className="me-2 whitespace-nowrap">{publicProPrice(offer.amount_minor, lang)}</span>
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-4 rtl:-scale-x-100"
        >
          <path d="M4 10h12m-5-5 5 5-5 5" />
        </svg>
      </span>
    </a>
  );
}
