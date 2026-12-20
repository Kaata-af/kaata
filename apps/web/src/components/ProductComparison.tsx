import { useI18n } from "../lib/i18n";
import {
  COMPARISON_BRANDS,
  COMPARISON_REVIEWED_AT,
  COMPARISON_ROWS,
  type ComparisonStatus,
} from "./comparison-data";

const compactBrandNames: Record<string, readonly string[]> = {
  zoodhesab: ["Zood", "Hesab"],
  khatabook: ["Khata", "book"],
  digikhata: ["Digi", "Khata"],
};

function StatusIcon({ status }: { status: ComparisonStatus }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-[18px] shrink-0 sm:size-5 ${status === "yes" ? "text-neutral-950" : "text-neutral-500"}`}
    >
      <path
        d={
          status === "yes"
            ? "m5 12 4 4L19 6"
            : status === "no"
              ? "m6 6 12 12M6 18 18 6"
              : "M5 12h14"
        }
      />
    </svg>
  );
}

function FeatureCell({ status }: { status: ComparisonStatus }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-center">
      <StatusIcon status={status} />
      <span className="sr-only">{t(`comparison.status.${status}`)}</span>
    </div>
  );
}

export function ProductComparison() {
  const { t, lang } = useI18n();

  return (
    <details className="group">
      <summary
        id="compare"
        className="mx-auto flex w-fit scroll-mt-20 cursor-pointer list-none items-center justify-center gap-2 py-5 text-sm font-medium text-neutral-700 underline-offset-4 hover:text-black hover:underline focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden"
      >
        {t("comparison.eyebrow")}
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-4 shrink-0 group-open:rotate-180"
        >
          <path d="m5 7.5 5 5 5-5" />
        </svg>
      </summary>
      <table className="w-full table-fixed border-separate border-spacing-0 border-t border-neutral-200 text-center">
        <caption className="sr-only">{t("comparison.caption")}</caption>
        <colgroup>
          <col className="w-[32%] md:w-[28%] lg:w-1/4" />
          {COMPARISON_BRANDS.map((brand) => (
            <col key={brand.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              className="border-b border-neutral-200 pe-1 text-start text-xs font-medium text-neutral-600 sm:px-4 sm:text-sm"
            >
              {t("comparison.featureLabel")}
            </th>
            {COMPARISON_BRANDS.map((brand) => (
              <th
                key={brand.id}
                scope="col"
                className={`border-b border-neutral-200 align-middle text-[11px] font-semibold leading-tight text-neutral-900 min-[375px]:text-xs sm:text-sm lg:text-[15px] ${brand.id === "kaata" ? "bg-neutral-100" : ""}`}
              >
                <a
                  href={brand.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={brand.name}
                  className="flex min-h-14 items-center justify-center py-2 underline decoration-neutral-300 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-neutral-900 focus-visible:-outline-offset-2 sm:underline-offset-4"
                >
                  <bdi dir="ltr" className="inline-block md:hidden" aria-hidden="true">
                    {(compactBrandNames[brand.id] ?? [brand.name]).map((part) => (
                      <span key={part} className="block">
                        {part}
                      </span>
                    ))}
                  </bdi>
                  <bdi dir="ltr" className="hidden md:inline">
                    {brand.name}
                  </bdi>
                </a>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARISON_ROWS.map((row) => (
            <tr key={row.id}>
              <th
                scope="row"
                className="border-b border-neutral-200 py-3 pe-2 text-start text-xs font-medium leading-relaxed text-neutral-700 [overflow-wrap:anywhere] sm:px-4 sm:py-4 sm:text-sm"
              >
                {t(`comparison.feature.${row.id}`)}
              </th>
              {COMPARISON_BRANDS.map((brand) => (
                <td
                  key={brand.id}
                  className={`border-b border-neutral-200 align-middle ${brand.id === "kaata" ? "bg-neutral-100" : ""}`}
                >
                  <FeatureCell status={row.cells[brand.id].status} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 grid gap-3 text-sm leading-relaxed text-neutral-600 md:grid-cols-2 md:gap-12">
        <p data-comparison-csv-note>{t("comparison.csvNote")}</p>
        <p>
          {t("comparison.scopeNote")} {t("comparison.reviewed")}{" "}
          <time dateTime={COMPARISON_REVIEWED_AT}>
            {new Date(COMPARISON_REVIEWED_AT).toLocaleDateString(
              lang === "en" ? "en-US" : `${lang}-AF`,
              {
                dateStyle: "medium",
                timeZone: "UTC",
              },
            )}
          </time>
        </p>
      </div>
    </details>
  );
}
