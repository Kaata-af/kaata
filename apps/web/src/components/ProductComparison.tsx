import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { BrandLogo } from "./BrandLogo";
import {
  COMPARISON_BRANDS,
  COMPARISON_REVIEWED_AT,
  COMPARISON_ROWS,
  COMPARISON_SOURCES,
  type ComparisonBrandId,
  type ComparisonStatus,
} from "./comparison-data";

const competitors = COMPARISON_BRANDS.filter((brand) => brand.id !== "kaata");
const references = [
  ...new Set(
    COMPARISON_ROWS.flatMap(({ cells }) => Object.values(cells).flatMap(({ sources }) => sources)),
  ),
];

function StatusIcon({
  status,
  featured = false,
}: {
  status: ComparisonStatus;
  featured?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={
        featured && status === "yes"
          ? "size-[22px] rounded-full bg-neutral-900 p-[2px] text-white"
          : status === "yes"
            ? "size-5 text-neutral-900"
            : "size-[18px] text-neutral-500"
      }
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

function Chevron() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-4 shrink-0"
    >
      <path d="m5 7.5 5 5 5-5" />
    </svg>
  );
}

export function ProductComparison() {
  const { t, lang } = useI18n();
  const [selected, setSelected] = useState<(typeof competitors)[number]>(competitors[0]);
  // Keep a single accessible table. Narrow screens show one competitor at a time.
  function columnClass(id: ComparisonBrandId) {
    if (id === "kaata") return "bg-neutral-100";
    return id === selected.id ? "" : "hidden md:table-cell";
  }

  return (
    <details className="ledger-compare mt-7">
      <summary
        id="compare"
        className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center justify-center gap-2 rounded-full border border-neutral-300 bg-white px-5 py-2 text-sm font-semibold text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50 [&::-webkit-details-marker]:hidden"
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="round"
          aria-hidden="true"
          className="size-[18px] shrink-0"
        >
          <rect x="2" y="3" width="16" height="14" rx="2.5" />
          <path d="M2 8h16M8 3v14m5-9v9" />
        </svg>
        {t("comparison.eyebrow")}
        <Chevron />
      </summary>

      <div className="mt-7">
        <label className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm font-medium md:hidden">
          {t("comparison.with")}
          <span className="relative">
            <select
              value={selected.id}
              onChange={(event) => setSelected(competitors[event.currentTarget.selectedIndex])}
              className="min-h-11 appearance-none rounded-xl border border-neutral-300 bg-white py-2 pe-9 ps-3 text-base font-semibold text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {competitors.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2">
              <Chevron />
            </span>
          </span>
        </label>
        <table className="w-full table-fixed border-separate border-spacing-0 text-center text-[13px] sm:text-sm lg:text-[15px]">
          <caption className="sr-only">
            <span className="hidden md:inline">{t("comparison.caption")}</span>
            <span className="md:hidden">
              {t("comparison.with")} <bdi>{selected.name}</bdi>
            </span>
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="w-[40%] border-b border-neutral-200 pe-2 text-start font-medium text-neutral-600 md:w-[28%]"
              >
                {t("comparison.featureLabel")}
              </th>
              {COMPARISON_BRANDS.map((brand) => (
                <th
                  key={brand.id}
                  scope="col"
                  className={`border-b border-neutral-200 font-semibold ${columnClass(brand.id)} ${brand.id === "kaata" ? "w-[24%] rounded-t-xl md:w-[15%]" : ""}`}
                >
                  <a
                    href={brand.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-14 items-center justify-center gap-1.5 underline-offset-4 hover:underline md:min-h-16"
                  >
                    {brand.id === "kaata" && <BrandLogo className="hidden size-5 sm:inline-flex" />}
                    <bdi dir="ltr">{brand.name}</bdi>
                  </a>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARISON_ROWS.map((row) => (
              <tr key={row.id} className="group">
                <th
                  scope="row"
                  className="border-b border-neutral-200 py-4 pe-2 text-start font-medium leading-relaxed text-neutral-800 group-hover:bg-neutral-50 md:py-5"
                >
                  {t(`comparison.feature.${row.id}`)}
                </th>
                {COMPARISON_BRANDS.map(({ id }) => {
                  const { status } = row.cells[id];
                  return (
                    <td
                      key={id}
                      className={`border-b border-neutral-200 align-middle ${columnClass(id)} ${id === "kaata" ? "group-hover:bg-neutral-200" : "group-hover:bg-neutral-50"}`}
                    >
                      <span className="flex justify-center">
                        <StatusIcon status={status} featured={id === "kaata"} />
                        <span className="sr-only">{t(`comparison.status.${status}`)}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-xs text-neutral-600 sm:text-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {(["yes", "no"] as const).map((status) => (
              <span key={status} className="flex items-center gap-1.5">
                <StatusIcon status={status} /> {t(`comparison.status.${status}`)}
              </span>
            ))}
          </div>
          <span>
            {t("comparison.reviewed")}{" "}
            <time dateTime={COMPARISON_REVIEWED_AT}>
              {new Date(COMPARISON_REVIEWED_AT).toLocaleDateString(
                lang === "en" ? "en-US" : `${lang}-AF`,
                { dateStyle: "medium", timeZone: "UTC" },
              )}
            </time>
          </span>
        </div>
        <details className="mt-2 text-sm text-neutral-600">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 font-medium text-neutral-800 underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
            {t("comparison.sources")} <Chevron />
          </summary>
          <div className="grid gap-4 leading-relaxed md:grid-cols-2 md:gap-12">
            <div className="space-y-2">
              <p>{t("comparison.sharedNote")}</p>
              <p data-comparison-csv-note>{t("comparison.csvNote")}</p>
            </div>
            <div>
              <p>
                {t("comparison.reviewNote")} {t("comparison.scopeNote")}
              </p>
              <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {references.map((id) => {
                  const { brand, kind, url } = COMPARISON_SOURCES[id];
                  const name = COMPARISON_BRANDS.find((b) => b.id === brand)!.name;
                  return (
                    <li key={id}>
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline decoration-neutral-300 underline-offset-4 hover:decoration-neutral-900"
                      >
                        <bdi>{name}</bdi> · {t(`comparison.sourceKind.${kind}`)}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </details>
      </div>
    </details>
  );
}
