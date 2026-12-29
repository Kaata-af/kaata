import { BarChart, ProgressBar, type Color } from "@tremor/react";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useContext, useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { AdminNavigation } from "./admin-navigation";
import { readAdminURL } from "./admin-url";
import { comparisonSelection } from "./DayComparison";
import {
  dayComparisonQuery,
  useActivityStats,
  useAdminToken,
  useGrowth,
  usePastDays,
  useStats,
  type ActivityStats,
  type Growth,
  type Stats,
} from "./api";
import { reportingDay } from "./dates";
import { projectDay, type DayProjection } from "./day-projection";
import { Card, ErrorCard, SkeletonCard, fmtInt, fmtPct } from "./ui";
import { DashboardHighlights } from "./DashboardHighlights";
import { WeeklyGrowthCard } from "./WeeklyGrowthCard";
import { ActivityInsights, RecentInstalls, type ActivityView } from "./ActivityInsights";
import { DeviceEstimateCard } from "./DeviceEstimateCard";
import { UserGoalCard } from "./UserGoalCard";
import { LandingReport } from "./LandingReport";
import { WebUsageSection } from "./WebUsageCard";
import { FeatureUsageSection } from "./FeatureUsageCard";
import { hasRecognizedDeviceCounts } from "./hourly-activity";
import { TimeChart } from "./kit/chart";
import { Head } from "./kit/parts";
import { ReportFigures, ReportHelp, reportShade } from "./report-ui";

export { WebAccounts } from "./WebUsageCard";

const reports = [
  ["activity", "App activity"],
  ["landing", "Landing pages"],
  ["summary", "Summary"],
  ["growth", "Growth"],
  ["devices", "Devices"],
  ["web", "Web usage"],
  ["features", "Features"],
] as const;
type Report = (typeof reports)[number][0];

export function overviewReport(url: string): Report {
  const { section, query } = readAdminURL(url);
  const report = section === "overview" && query.get("report");
  return reports.find(([id]) => id === report)?.[0] ?? "activity";
}

export function Overview() {
  const report = overviewReport(useContext(AdminNavigation)?.url ?? "");
  return (
    <div className="ka-stack">
      <Head title="Activity" />
      <nav className="report-tabs" aria-label="Activity reports">
        {reports.map(([id, label]) => (
          <a
            key={id}
            href={id === "activity" ? "/overview" : `/overview?report=${id}`}
            aria-current={id === report ? "page" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <OverviewReport report={report} />
    </div>
  );
}

// Mount only the selected report. Inactive reports retain their query cache
// but do not poll or refresh on every live event.
export function OverviewReport({ report }: { report: Report }) {
  switch (report) {
    case "activity":
      return <ActivityReport />;
    case "landing":
      return <LandingReport />;
    case "features":
      return (
        <div className="ka-stack">
          <FeatureUsageSection />
          <a href="/product-usage" className="ka-btn w-fit">
            Find customers by product usage <ArrowRight aria-hidden />
          </a>
        </div>
      );
    case "growth":
      return <GrowthReport />;
    default:
      return <StatsReport report={report} />;
  }
}

const ActivityReport = memo(function ActivityReport() {
  const [days, setDays] = useState(30);
  const [hours, setHours] = useState(168);
  const [activityView, setActivityView] = useState<ActivityView>("day");
  const dailyStats = activityView === "day" || activityView === "compare";
  const stats = useActivityStats(
    dailyStats ? days : hours,
    dailyStats ? "day" : "hour",
    activityView !== "compare",
  );

  // Warm the operator's saved comparison once after the initial chart loads.
  // No hidden subscription, polling, or second request if Compare is already loading.
  const client = useQueryClient();
  const token = useAdminToken();
  const warmed = useRef(false);
  const ready = stats.isSuccess;
  useEffect(() => {
    if (!ready || !token || warmed.current) return;
    warmed.current = true;
    void client.prefetchQuery({
      ...dayComparisonQuery(token, comparisonSelection()),
      retry: false,
    });
  }, [client, token, ready]);

  return (
    <div className="ka-stack">
      {stats.data && activityView !== "compare" && (
        <ReportFigures
          label="Active app installs"
          figures={[
            { label: "Today", value: fmtInt(stats.data.dau), detail: "Since Kabul midnight" },
            { label: "Last 7 days", value: fmtInt(stats.data.wau), detail: "Including today" },
            { label: "Last 30 days", value: fmtInt(stats.data.mau), detail: "Including today" },
          ]}
        />
      )}
      <ActivityInsights
        stats={stats.data}
        view={activityView}
        range={dailyStats ? days : hours}
        pending={stats.isPending}
        error={stats.isError}
        fetching={stats.isFetching}
        onView={(view) => {
          if (view === "profile" && hours === 24) setHours(168);
          setActivityView(view);
        }}
        onRange={(points) => (dailyStats ? setDays(points) : setHours(points))}
        onRetry={() => void stats.refetch({ cancelRefetch: false })}
        dailyChart={
          stats.data ? (
            <ActivityChart
              series={stats.data.series}
              points={stats.data.points}
              generated_at={stats.data.generated_at}
              activity_timezone_since={stats.data.activity_timezone_since}
            />
          ) : null
        }
      />
    </div>
  );
});

function StatsReport({ report }: { report: "summary" | "devices" | "web" }) {
  const stats = useStats();
  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      {stats.isError && (
        <ErrorCard
          message={
            stats.data
              ? "Refresh failed. Showing the last successful totals."
              : report === "web"
                ? "Web account totals couldn't be loaded."
                : "This report couldn't be loaded."
          }
          onRetry={() => void stats.refetch({ cancelRefetch: false })}
        />
      )}
      {report === "web" ? (
        <WebUsageSection stats={stats.data} />
      ) : stats.isPending ? (
        <SkeletonCard lines={6} />
      ) : !stats.data ? null : report === "devices" ? (
        <>
          <DeviceEstimateCard
            estimate={stats.data.device_estimate}
            installations={stats.data.installs_total}
          />
          <RecentInstalls stats={stats.data} />
        </>
      ) : (
        <KpiStrip stats={stats.data} />
      )}
      {report === "summary" && <DashboardHighlights />}
      {report === "summary" && stats.data && <UserGoalCard stats={stats.data} />}
    </div>
  );
}

function GrowthReport() {
  const stats = useStats();
  const growth = useGrowth();
  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      {growth.isError && (
        <ErrorCard
          message={
            growth.data
              ? "Refresh failed. Showing the last successful weekly activity."
              : "Weekly activity couldn't be loaded."
          }
          onRetry={() => void growth.refetch({ cancelRefetch: false })}
        />
      )}
      {stats.isError && (
        <ErrorCard
          message={
            stats.data
              ? "Refresh failed. Showing the last successful install totals."
              : "Install totals couldn't be loaded."
          }
          onRetry={() => void stats.refetch({ cancelRefetch: false })}
        />
      )}
      {growth.isPending ? (
        <SkeletonCard lines={5} />
      ) : (
        growth.data !== undefined && (
          <>
            <WeeklyGrowthCard growth={growth.data} stats={stats.data} />
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-2">
              <GrowthAccountingCard growth={growth.data} />
              {stats.isPending ? (
                <SkeletonCard lines={6} />
              ) : (
                stats.data && <AdoptionCard growth={growth.data} stats={stats.data} />
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}

function KpiStrip({ stats: s }: { stats: Stats }) {
  return (
    <div>
      <ReportFigures
        label="Activity summary"
        figures={[
          { label: "Active today", value: fmtInt(s.dau), detail: "Since Kabul midnight" },
          { label: "Active · 7 days", value: fmtInt(s.wau), detail: "Including today" },
          { label: "Active · 30 days", value: fmtInt(s.mau), detail: "Including today" },
          { label: "Daily share of MAU", value: fmtPct(s.dau, s.mau), detail: "Today ÷ 30 days" },
          { label: "Entries", value: fmtInt(s.entries_sum), detail: "All-time reported" },
        ]}
      />
      <ReportHelp title="How activity is counted">
        Activity counts distinct app installs that checked in, including people who only opened the
        app. Each install counts once per period. Operator and test devices are left out.
      </ReportHelp>
    </div>
  );
}

function dateLabel(iso: string): string {
  try {
    return format(parseISO(iso), "MMM d");
  } catch {
    return iso;
  }
}

/** "about 910 active app installs and about 120 new users, based on …" */
function estimateSentences(
  today: string,
  active: DayProjection | null,
  newUsers: DayProjection | null,
) {
  const basis = ({ days, sameWeekday }: DayProjection) =>
    `based on the last ${days.length} ${
      sameWeekday ? format(parseISO(today), "EEEE") + "s" : "days"
    } at this time.`;
  const known = [
    active && {
      text: `about ${fmtInt(active.value)}${newUsers ? " active app installs" : ""}`,
      basis: basis(active),
    },
    newUsers && {
      text: `about ${fmtInt(newUsers.value)} new users (first recognized devices)`,
      basis: basis(newUsers),
    },
  ].filter((part) => part !== null);
  if (known.length === 2 && known[0].basis === known[1].basis)
    return `Estimate for today: ${known[0].text} and ${known[1].text}, ${known[0].basis}`;
  return known.map(({ text, basis }) => `Estimate for today: ${text}, ${basis}`).join(" ");
}

const ActivityChart = memo(function ActivityChart(
  s: Pick<ActivityStats, "series" | "points" | "generated_at" | "activity_timezone_since">,
) {
  const today = reportingDay(s.generated_at);
  const past = usePastDays(today);
  const last = s.series.at(-1);
  const showRecognizedDevices = hasRecognizedDeviceCounts(s.series);
  const known = last?.t.slice(0, 10) === today && past.data ? past.data : null;
  const projection = known && projectDay(last!.active, s.generated_at, known);
  const newProjection =
    known && showRecognizedDevices
      ? projectDay(
          last!.first_recognized_devices ?? 0,
          s.generated_at,
          known,
          "first_recognized_devices",
        )
      : null;
  const acquisition = showRecognizedDevices ? "First recognized devices" : "App setups";
  const hasData = s.series.some(
    (p) =>
      p.active > 0 || (showRecognizedDevices ? (p.first_recognized_devices ?? 0) : p.installs) > 0,
  );
  return (
    <div className="report-activity-chart min-w-0 max-w-full">
      {!hasData ? (
        <div className="flex min-h-44 flex-col items-center justify-center gap-2 py-5 text-center sm:min-h-64">
          <p className="text-sm font-medium text-brand-sub">No activity in these {s.points} days</p>
          <p className="text-xs text-brand-sub">
            {s.points < 90
              ? "Choose a longer range to look for earlier activity."
              : "Activity appears here when an install checks in."}
          </p>
        </div>
      ) : (
        <TimeChart
          label="Daily app activity"
          points={s.series.map((p) => dateLabel(p.t))}
          series={[
            {
              label: "Active app installs",
              values: s.series.map((p) => p.active),
              estimate: projection?.value,
            },
            {
              label: acquisition,
              values: s.series.map((p) =>
                showRecognizedDevices ? (p.first_recognized_devices ?? null) : p.installs,
              ),
              tone: "gray",
              dashed: true,
              estimate: newProjection?.value,
            },
          ]}
          partial
        />
      )}
      {(projection || newProjection) && (
        <p className="mt-2 text-xs text-brand-sub">
          {estimateSentences(today, projection, newProjection)}
        </p>
      )}
      <ReportHelp title="How app installs are counted">
        Today is still in progress. Each install counts once per day, even if it checks in multiple
        times. Each estimate appears once about a quarter of a usual day has happened.
        {showRecognizedDevices
          ? " First recognized devices count once, on the Kabul date their earliest identified setup reached the server."
          : " App setups include reinstalls and resets."}
        {s.activity_timezone_since
          ? ` Activity and app setups before ${s.activity_timezone_since} keep their UTC dates. Later dates use Kabul.`
          : " Earlier activity and app setup history may use UTC dates."}
      </ReportHelp>
    </div>
  );
});

function GrowthAccountingCard({ growth }: { growth: Growth | null }) {
  // Current-week churn is undecided; compare only completed reporting weeks.
  const weeks = growth?.growth_accounting.slice(0, -1) ?? [];
  const hasData = weeks.some((w) => w.new + w.retained + w.resurrected + w.churned > 0);
  const data = weeks.map((w) => ({
    week: dateLabel(w.week),
    Retained: w.retained,
    New: w.new,
    Reactivated: w.resurrected,
    Churned: -w.churned,
  }));
  return (
    <Card
      title="Weekly growth sources"
      sub={`New, returning, and inactive installs · ${weeks.length || 11} completed weeks`}
    >
      {!hasData ? (
        <div className="flex min-h-40 items-center justify-center px-2 py-5 text-center text-sm text-brand-sub sm:min-h-56 sm:px-5">
          {growth === null
            ? "Weekly activity is currently unavailable."
            : "Completed weekly activity will appear here as devices check in."}
        </div>
      ) : (
        <BarChart
          className="h-56 min-w-0 max-w-full"
          data={data}
          index="week"
          categories={["Retained", "New", "Reactivated", "Churned"]}
          colors={[reportShade.ink, reportShade.middle, reportShade.light, reportShade.dark]}
          stack
          autoMinValue
          allowDecimals={false}
          valueFormatter={(v) => Math.abs(v).toLocaleString()}
          yAxisWidth={44}
          showAnimation={false}
        />
      )}
      <ReportHelp title="How weekly growth is counted">
        Retained: active in consecutive weeks. Reactivated: returned after a gap. Churned: active
        the week before, then absent. The current week is excluded.
      </ReportHelp>
    </Card>
  );
}

function AdoptionCard({ growth, stats }: { growth: Growth | null; stats: Stats }) {
  const a = growth?.adoption;
  return (
    <Card title="App adoption" sub={`Reported across ${fmtInt(stats.installs_total)} installs`}>
      {!a ? (
        <p className="py-8 text-center text-sm text-brand-sub sm:py-12">
          App adoption is currently unavailable.
        </p>
      ) : (
        <div className="min-w-0 space-y-4 sm:space-y-5">
          <AdoptionRow
            label="Signed in"
            n={a.signed_in}
            total={stats.installs_total}
            color={reportShade.ink}
          />
          <AdoptionRow
            label="Sent a share"
            n={a.with_shares}
            total={stats.installs_total}
            color={reportShade.dark}
          />
          <div className="min-w-0 border-t border-brand-border pt-4">
            <div className="min-w-0">
              <p className="break-words text-2xl font-semibold tabular-nums text-brand-ink [overflow-wrap:anywhere]">
                {fmtInt(a.with_settlements)}
              </p>
              <p className="mt-1 text-xs leading-5 text-brand-sub">Kaatas using settle-up</p>
            </div>
          </div>
          <a
            href="/users?view=onboarding"
            className="inline-flex min-h-11 max-w-full items-center gap-2 text-xs font-medium text-brand-ink hover:underline"
          >
            Review unfinished onboarding <span aria-hidden="true">→</span>
          </a>
        </div>
      )}
    </Card>
  );
}

function AdoptionRow({
  label,
  n,
  total,
  color,
}: {
  label: string;
  n: number;
  total: number;
  color: string;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="min-w-0 text-brand-sub">{label}</span>
        <span className="min-w-0 break-words font-medium tabular-nums text-brand-ink [overflow-wrap:anywhere]">
          {fmtInt(n)}{" "}
          <span className="ml-1 text-xs font-normal text-brand-sub">
            installs · {fmtPct(n, total)}
          </span>
        </span>
      </div>
      <ProgressBar
        value={total > 0 ? Math.min(100, (n / total) * 100) : 0}
        color={color as Color}
      />
    </div>
  );
}
