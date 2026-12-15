import { LineChart } from "@tremor/react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { BACKEND_URL } from "../../env";
import {
  useSponsorAnalytics,
  validSponsorUrl,
  type SponsorCounts,
  type SponsorPeriod,
  type SponsorReport,
} from "./api";
import { C, Card, ErrorCard, PageHeader, Skeleton, fmtDateTime, fmtInt } from "./ui";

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

export function SponsorAnalytics() {
  const [days, setDays] = useState<SponsorPeriod>(30);
  const query = useSponsorAnalytics(days);
  const report = query.data;
  const videoActivity = !!(report?.totals.video_plays || report?.totals.video_completions);
  const hasVideo = videoActivity || report?.ads.some((ad) => ad.video_url);
  const hasActivity =
    report && (report.totals.impressions > 0 || report.totals.clicks > 0 || videoActivity);
  return (
    <div className="min-w-0">
      <PageHeader
        title="Banner analytics"
        description="See how often people view Home banners, watch videos and open links. Only updated mobile apps report activity."
      />
      <div className="flex min-w-0 flex-col gap-4">
        <Card
          title="All banners"
          sub="Includes today so far · Kabul time"
          action={
            <div role="group" aria-label="Reporting period" className="flex flex-wrap gap-1.5">
              {([1, 7, 30, 90] as const).map((period) => (
                <Button
                  key={period}
                  size="sm"
                  variant={period === days ? "default" : "outline"}
                  aria-pressed={period === days}
                  onClick={() => setDays(period)}
                  className="min-h-10 px-2 sm:px-3"
                >
                  {period === 1 ? "Today" : `${period} days`}
                </Button>
              ))}
            </div>
          }
        >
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
              <dl className="grid min-w-0 grid-cols-2 items-end gap-4 sm:grid-cols-[1fr_0.8fr_1.2fr_1fr_1fr]">
                {metrics.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs font-medium text-brand-sub">{label}</dt>
                    <dd className="mt-1 text-2xl font-semibold tabular-nums text-brand-ink">
                      {value(report.totals)}
                    </dd>
                  </div>
                ))}
              </dl>
              {hasVideo && <VideoResults counts={report.totals} />}
              {!hasActivity && (
                <p className="mt-4 rounded-lg bg-brand-ivory p-3 text-sm text-brand-sub">
                  No impressions or clicks recorded for this period.
                </p>
              )}
              <p className="mt-4 text-xs leading-5 text-brand-sub">
                Unique counts estimate people by counting each anonymous app installation once
                across all banners in this period.
              </p>
              <details className="mt-1 text-xs leading-5 text-brand-sub">
                <summary className="cursor-pointer font-medium text-brand-ink">
                  How counting works
                </summary>
                <p className="mt-1 max-w-3xl">
                  An impression counts when at least half the banner is visible for one second or
                  someone opens it sooner. Each banner counts once per Home visit, even if it
                  rotates back into view. A play counts when the full video starts. Reaching the end
                  can include skipping ahead. Both count once per player session. Only opening the
                  advertiser’s link counts as a click, including repeat opens. Click-through rate
                  divides clicks by impressions and can exceed 100%. We can’t confirm page loads,
                  purchases or messages. A person who reinstalls or uses two devices may count
                  twice.
                </p>
              </details>
            </>
          )}
        </Card>
        {report && hasActivity && report.daily.length > 1 && <DailyActivity daily={report.daily} />}
        {report && <BannerResults ads={report.ads} />}
      </div>
    </div>
  );
}

function DailyActivity({ daily }: Pick<SponsorReport, "daily">) {
  const hasVideo = daily.some((day) => day.video_plays || day.video_completions);
  const columns = hasVideo ? [...metrics, ...videoMetrics] : metrics;
  const series = daily.map((day) => ({
    date: dayLabel.format(new Date(day.date)),
    Clicks: day.clicks,
    "Unique clickers": day.unique_clickers,
    Impressions: day.impressions,
    "Unique viewers": day.unique_viewers,
    "Video plays": day.video_plays ?? 0,
    "Reached the end": day.video_completions ?? 0,
  }));
  return (
    <Card
      title="Daily activity"
      sub={`${fmtDateTime(daily[0].date)} – ${fmtDateTime(daily[daily.length - 1].date)}`}
    >
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        {[
          ["Clicks", "Unique clickers"],
          ["Impressions", "Unique viewers"],
          ...(hasVideo ? [["Video plays", "Reached the end"]] : []),
        ].map((categories) => (
          <LineChart
            key={categories[0]}
            role="region"
            aria-label={`${categories.join(" and ")} by Kabul date`}
            className="h-48 min-w-0 max-w-full"
            data={series}
            index="date"
            categories={categories}
            colors={[C.blue, C.green]}
            valueFormatter={fmtInt}
            yAxisWidth={44}
            minValue={0}
            allowDecimals={false}
            curveType="linear"
            showAnimation={false}
            tickGap={20}
          />
        ))}
      </div>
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
    </Card>
  );
}

function BannerResults({ ads }: Pick<SponsorReport, "ads">) {
  const ranked = [...ads].sort(
    (a, b) =>
      b.unique_clickers - a.unique_clickers || b.clicks - a.clicks || b.impressions - a.impressions,
  );
  return (
    <Card
      title="By banner"
      sub="Ranked by unique clickers. Each combination of language, cover, video and destination has its own results. The same installation can appear in several rows."
    >
      {!ranked.length && (
        <p className="text-sm text-brand-sub">No banners to show for this period.</p>
      )}
      <ul className="divide-y divide-brand-border">
        {ranked.map((ad) => (
          <li
            key={ad.tracking_id}
            className="grid min-w-0 items-center gap-4 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(10rem,1fr)_3fr]"
          >
            <div className="min-w-0">
              <img
                src={`${BACKEND_URL}${ad.poster_url ?? ad.image_url}`}
                alt={`${languages[ad.locale]} banner`}
                loading="lazy"
                className="block aspect-[6] w-full rounded object-contain"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs font-medium text-brand-ink">
                {languages[ad.locale]}
                {ad.video_url ? (
                  <span className="text-brand-sub">Video</span>
                ) : (
                  ad.poster_url && <span className="text-brand-sub">Animated</span>
                )}
                <span className={ad.active ? "text-emerald-700" : "text-brand-muted"}>
                  {ad.active ? "Active" : "Inactive"}
                </span>
              </div>
              {validSponsorUrl(ad.destination_url) && (
                <a
                  href={ad.destination_url}
                  title={ad.destination_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 block truncate text-xs text-brand-sub underline underline-offset-2 hover:text-brand-ink"
                >
                  {ad.destination_url}
                </a>
              )}
            </div>
            <div className="min-w-0">
              <dl className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_0.8fr_1.2fr_1fr_1fr]">
                {metrics.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs text-brand-muted">{label}</dt>
                    <dd className="mt-1 font-semibold tabular-nums text-brand-ink">{value(ad)}</dd>
                  </div>
                ))}
              </dl>
              {ad.video_url && <VideoResults counts={ad} />}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
