import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BACKEND_URL } from "../../env";
import {
  sponsorAnalyticsQuery,
  useAdminToken,
  validSponsorUrl,
  type SponsorCounts,
  type SponsorPeriod,
  type SponsorReport,
} from "./api";
import { TimeChart } from "./kit/chart";
import { Head, Segments } from "./kit/parts";
import { ErrorCard, Skeleton, fmtDateTime, fmtInt } from "./ui";
import "./sponsor-design.css";

const dayLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const rate = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
const languages = { en: "English", fa: "Dari", ps: "Pashto" };

function clickRate({ clicks, impressions }: SponsorCounts) {
  if (!impressions) return "—";
  if (clicks > 0 && clicks / impressions < 0.0001) return "<0.01%";
  return rate.format(clicks / impressions);
}

const metrics = [
  { label: "Unique clickers", value: (row: SponsorCounts) => fmtInt(row.unique_clickers) },
  { label: "Clicks", value: (row: SponsorCounts) => fmtInt(row.clicks) },
  { label: "Click-through rate", value: clickRate },
  { label: "Unique viewers", value: (row: SponsorCounts) => fmtInt(row.unique_viewers) },
  { label: "Impressions", value: (row: SponsorCounts) => fmtInt(row.impressions) },
];

const videoMetrics = [
  { label: "Video plays", value: (row: SponsorCounts) => fmtInt(row.video_plays ?? 0) },
  {
    label: "Unique video viewers",
    value: (row: SponsorCounts) => fmtInt(row.unique_video_viewers ?? 0),
  },
  { label: "Reached the end", value: (row: SponsorCounts) => fmtInt(row.video_completions ?? 0) },
];

function VideoResults({ counts }: { counts: SponsorCounts }) {
  return (
    <dl className="mt-3 grid grid-cols-2 items-end gap-3 border-t border-brand-border pt-3 sm:grid-cols-3">
      {videoMetrics.map(({ label, value }) => (
        <div key={label}>
          <dt className="text-xs font-medium text-brand-sub">{label}</dt>
          <dd className="mt-1 font-semibold tabular-nums text-brand-ink">{value(counts)}</dd>
        </div>
      ))}
    </dl>
  );
}

const periods = ([1, 7, 30, 90] as const).map((value) => ({
  value,
  label: value === 1 ? "Today" : `${value} days`,
}));

export function SponsorAnalytics() {
  const token = useAdminToken();
  const [days, setDays] = useState<SponsorPeriod>(30);
  const query = useQuery({
    ...sponsorAnalyticsQuery(token, days),
    placeholderData: keepPreviousData,
  });
  const report = query.data;
  const videoActivity = !!(report?.totals.video_plays || report?.totals.video_completions);
  const hasVideo = videoActivity || report?.ads.some((ad) => ad.video_url);
  const hasActivity =
    report && (report.totals.impressions > 0 || report.totals.clicks > 0 || videoActivity);
  return (
    <div className="min-w-0 space-y-5">
      <Head title="Banner results">
        <a className="ka-btn" href="#sponsorships">
          Manage banners
        </a>
      </Head>
      <div className="ka-toolbar justify-between">
        <Segments label="Reporting period" value={days} options={periods} onChange={setDays} />
        <p className="ka-muted" role="status">
          {query.isPlaceholderData && report
            ? `Loading ${days === 1 ? "today" : `${days} days`} · showing ${report.days === 1 ? "today" : `${report.days} days`}`
            : "Includes today so far · Kabul time"}
        </p>
      </div>
      {query.isPending && (
        <div role="status" aria-label="Loading banner analytics">
          <Skeleton />
        </div>
      )}
      {query.isError && (
        <ErrorCard
          message={
            report
              ? "Couldn’t refresh banner analytics. Showing the last report."
              : "Couldn’t load banner analytics."
          }
          onRetry={() => void query.refetch()}
        />
      )}
      {report && (
        <>
          <section aria-label="All banners" aria-busy={query.isPlaceholderData}>
            <dl className="ka-metrics ka-banner-totals">
              {metrics.map(({ label, value }) => (
                <div key={label} className="ka-metric">
                  <dt className="ka-metric-label">{label}</dt>
                  <dd className="ka-metric-value">{value(report.totals)}</dd>
                </div>
              ))}
            </dl>
            {hasVideo && (
              <div className="ka-card mt-3 px-4 pb-3">
                <VideoResults counts={report.totals} />
              </div>
            )}
            {!hasActivity && (
              <p className="ka-notice mt-3" data-tone="plain">
                No impressions or clicks recorded for this period.
              </p>
            )}
            <details className="ka-promotion-details mt-2">
              <summary>How counting works</summary>
              <p className="mt-1 max-w-3xl text-xs leading-5 text-brand-sub">
                Only updated mobile apps report activity. Unique counts estimate people by counting
                each anonymous app installation once across all banners in this period. An
                impression counts when at least half the banner is visible for one second or someone
                opens it sooner. Each banner counts once per Home visit. A play counts when the full
                video starts. Reaching the end can include skipping ahead. Both count once per
                player session. Opening the advertiser’s link counts as a click, including repeat
                opens. The click-through rate divides clicks by impressions and can exceed 100%. The
                report measures opens, and a person who reinstalls or uses two devices may count
                twice.
              </p>
            </details>
          </section>
          {hasActivity && report.daily.length > 1 && <DailyActivity daily={report.daily} />}
          <BannerResults ads={report.ads} />
        </>
      )}
    </div>
  );
}

const trendOptions = [
  { value: "clicks", label: "Clicks" },
  { value: "reach", label: "Reach" },
  { value: "video", label: "Video" },
] as const;

const trendMetrics = {
  clicks: [
    { label: "Clicks", key: "clicks" },
    { label: "Unique clickers", key: "unique_clickers" },
  ],
  reach: [
    { label: "Impressions", key: "impressions" },
    { label: "Unique viewers", key: "unique_viewers" },
  ],
  video: [
    { label: "Video plays", key: "video_plays" },
    { label: "Reached the end", key: "video_completions" },
  ],
} as const;

function DailyActivity({ daily }: Pick<SponsorReport, "daily">) {
  const [view, setView] = useState<keyof typeof trendMetrics | null>(null);
  const hasVideo = daily.some((day) => day.video_plays || day.video_completions);
  const columns = hasVideo ? [...metrics, ...videoMetrics] : metrics;
  const firstView = daily.some((day) => day.clicks) ? "clicks" : hasVideo ? "video" : "reach";
  const activeView = view && (view !== "video" || hasVideo) ? view : firstView;
  const points = daily.map((day) => dayLabel.format(new Date(day.date)));
  const series = trendMetrics[activeView].map(({ label, key }, index) => ({
    label,
    values: daily.map((day) => day[key] ?? 0),
    tone: index === 0 ? ("ink" as const) : ("gray" as const),
    dashed: index > 0,
  }));
  return (
    <section className="ka-card p-4" aria-label="Daily activity">
      <div className="ka-toolbar mb-3 justify-between">
        <h2>Daily activity</h2>
        <Segments
          label="Activity metric"
          value={activeView}
          options={hasVideo ? trendOptions : trendOptions.slice(0, 2)}
          onChange={setView}
        />
      </div>
      <TimeChart
        label={`${series.map(({ label }) => label).join(" and ")} by Kabul date`}
        points={points}
        titles={daily.map((day) => fmtDateTime(day.date))}
        series={series}
        height={220}
        partial
        format={fmtInt}
      />
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer font-medium text-brand-ink">Daily breakdown</summary>
        <div className="mt-3 max-h-72 overflow-auto" tabIndex={0}>
          <table
            className={`w-full text-right text-xs tabular-nums text-brand-sub ${hasVideo ? "min-w-[900px]" : "min-w-[600px]"}`}
          >
            <thead className="sticky top-0 bg-white">
              <tr>
                <th scope="col" className="py-2 text-left">
                  Kabul date
                </th>
                {columns.map(({ label }) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...daily].reverse().map((day) => (
                <tr key={day.date} className="border-t border-brand-border">
                  <th scope="row" className="py-2 text-left font-medium">
                    {fmtDateTime(day.date)}
                  </th>
                  {columns.map(({ label, value }) => (
                    <td key={label}>{value(day)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

type Rank = "unique_clickers" | "impressions" | "clicks";
const rankLabels: Record<Rank, string> = {
  unique_clickers: "Unique clickers",
  impressions: "Impressions",
  clicks: "Clicks",
};

function BannerResults({ ads }: Pick<SponsorReport, "ads">) {
  const [rank, setRank] = useState<Rank>("unique_clickers");
  const [language, setLanguage] = useState<"" | keyof typeof languages>("");
  const ranked = ads
    .filter((ad) => !language || ad.locale === language)
    .sort(
      (a, b) =>
        b[rank] - a[rank] ||
        b.unique_clickers - a.unique_clickers ||
        b.clicks - a.clicks ||
        b.impressions - a.impressions,
    );
  return (
    <section className="ka-list" aria-label="Results by banner">
      <div className="border-b border-brand-border px-4 py-3">
        <div className="ka-toolbar justify-between">
          <h2>By banner</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Banner language"
              className="ka-btn"
              value={language}
              onChange={(event) => setLanguage(event.target.value as typeof language)}
            >
              <option value="">All languages</option>
              {Object.entries(languages).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Rank banners by"
              className="ka-btn"
              value={rank}
              onChange={(event) => setRank(event.target.value as Rank)}
            >
              {Object.entries(rankLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <details className="ka-promotion-details mt-1">
          <summary>How banners are grouped</summary>
          <p className="text-xs leading-5 text-brand-sub">
            Each combination of language, cover, video and destination has its own results. The same
            installation can appear in several rows.
          </p>
        </details>
      </div>
      {!ranked.length && (
        <div className="ka-empty">
          <strong>No banners to show for this period.</strong>
          {language && (
            <button type="button" className="ka-btn" onClick={() => setLanguage("")}>
              All languages
            </button>
          )}
        </div>
      )}
      <ul className="ka-rows ka-promotion-result">
        {ranked.map((ad) => (
          <li
            key={ad.tracking_id}
            className="grid min-w-0 items-center gap-4 px-4 py-3 md:grid-cols-[minmax(10rem,1fr)_3fr]"
          >
            <div className="min-w-0">
              <img
                src={`${BACKEND_URL}${ad.poster_url ?? ad.image_url}`}
                alt={`${languages[ad.locale]} banner`}
                loading="lazy"
                className="block aspect-[6] w-full rounded bg-brand-ivory object-contain"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-medium text-brand-ink">
                {languages[ad.locale]}
                {ad.video_url ? (
                  <span className="text-brand-sub">Video</span>
                ) : (
                  ad.poster_url && <span className="text-brand-sub">Animated</span>
                )}
                <span className="ka-pill" data-tone={ad.active ? "dark" : "line"}>
                  {ad.active ? "Active" : "Inactive"}
                </span>
              </div>
              {validSponsorUrl(ad.destination_url) && (
                <a
                  href={ad.destination_url}
                  title={ad.destination_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ka-link mt-1 block truncate text-xs"
                >
                  {ad.destination_url}
                </a>
              )}
            </div>
            <div className="min-w-0">
              <dl className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[1fr_0.8fr_1.2fr_1fr_1fr]">
                {metrics.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs text-brand-muted">{label}</dt>
                    <dd className="ka-metric-value mt-1">{value(ad)}</dd>
                  </div>
                ))}
              </dl>
              {ad.video_url && <VideoResults counts={ad} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
