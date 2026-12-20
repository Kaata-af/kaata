import { Link } from "react-router-dom";
import { campaignDownloadPath } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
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

export function Pricing() {
  const { t } = useI18n();
  return (
    <section
      id="pricing"
      aria-labelledby="pricing-title"
      className="scroll-mt-16 border-t border-neutral-200 bg-white"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 md:py-24">
        <h2 id="pricing-title" className="market-title text-balance text-center">
          {t("pricing.title")}
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-balance text-center leading-relaxed text-neutral-600 md:text-lg">
          {t("pricing.body")}
        </p>

        <div className="mt-10 grid border-y border-neutral-200 md:grid-cols-2">
          <Plan tier="free" />
          <Plan tier="pro" />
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
    <article className="grid min-w-0 items-start py-8 last:border-t md:row-span-5 md:grid-rows-subgrid md:py-10 md:first:pe-8 md:last:border-s md:last:border-t-0 md:last:ps-8 lg:px-10">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-2xl font-semibold ltr:tracking-tight">{t(`pricing.${tier}.name`)}</h3>
        <span className="text-sm font-medium text-neutral-600">{t(`pricing.${tier}.badge`)}</span>
      </div>
      <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-neutral-600">
        {gold ? (
          WEB_PRO_OFFERS.map((offer, index) => (
            <span key={offer.id} className="inline-flex flex-wrap items-baseline gap-1.5">
              {index > 0 && <span className="me-1.5">{t("pricing.pro.or")}</span>}
              <strong className="text-xl font-semibold tabular-nums text-neutral-950 ltr:tracking-tight">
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
            {t("pricing.free.period")}
          </>
        )}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-neutral-600">{t(`pricing.${tier}.body`)}</p>
      <div className="my-6">
        <ul className="space-y-2.5 text-sm leading-relaxed text-neutral-800 sm:text-[15px]">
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
                className="mt-0.5 size-[18px] shrink-0"
              >
                <path d="m4 10 4 4 8-8" />
              </svg>
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-5 space-y-2 text-sm leading-relaxed text-neutral-600">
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
        className="min-h-11 w-full rounded-full shadow-none focus-visible:ring-2 focus-visible:ring-offset-2"
      >
        <Link reloadDocument={gold} to={gold ? WEB_ROUTES.subscription : campaignDownloadPath()}>
          {t(`pricing.${tier}.cta`)}
        </Link>
      </Button>
    </article>
  );
}
