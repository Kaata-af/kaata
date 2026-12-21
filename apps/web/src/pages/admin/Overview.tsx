import { AreaChart, BarChart, Metric, ProgressBar, Text, type Color } from "@tremor/react";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SelectField } from "../../components/ui/select-field";
import { comparisonSelection } from "./DayComparison";
import {
  dayComparisonQuery,
  useActivityStats,
  useAdminToken,
  useGrowth,
  useStats,
  type ActivityStats,
  type Growth,
  type Stats,
} from "./api";
import { C, Card, ErrorCard, SkeletonCard, fmtInt, fmtPct } from "./ui";
import { DashboardHighlights } from "./DashboardHighlights";
import { WeeklyGrowthCard } from "./WeeklyGrowthCard";
import { ActivityInsights, RecentInstalls, type ActivityView } from "./ActivityInsights";
import { DeviceEstimateCard } from "./DeviceEstimateCard";
import { UserGoalCard } from "./UserGoalCard";
import { WebUsageSection } from "./WebUsageCard";
import { FeatureUsageSection } from "./FeatureUsageCard";
import { hasRecognizedDeviceCounts } from "./hourly-activity";

export { WebAccounts } from "./WebUsageCard";

const reports = [
  ["activity", "Activity"],
  ["summary", "Summary"],
  ["growth", "Growth"],
  ["devices", "Devices"],
  ["web", "Web usage"],
  ["features", "Features"],
] as const;
type Report = (typeof reports)[number][0];

export function overviewReport(hash: string): Report {
  const [section, params] = hash.replace(/^#\/?/, "").split("?");
  const report = section === "overview" && new URLSearchParams(params).get("report");
  return reports.find(([id]) => id === report)?.[0] ?? "activity";
}

function subscribeToHash(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function Overview() {
  const report = useSyncExternalStore(
    subscribeToHash,
    () => overviewReport(window.location.hash),
    () => "activity" as const,
  );
  return (
    <div className="min-w-0 max-w-full">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 sm:mb-0">
        <h1>Overview</h1>
        <SelectField
          className="h-10 w-36 sm:hidden"
          aria-label="Report"
          value={report}
          options={reports.map(([id, label]) => ({ value: id, label }))}
          onValueChange={(next) => {
            window.location.hash = next === "activity" ? "overview" : "overview?report=" + next;
          }}
        />
      </div>
      <nav className="mb-6 mt-4 hidden gap-6 border-b sm:flex" aria-label="Overview reports">
        {reports.map(([id, label]) => (
          <a
            key={id}
            href={id === "activity" ? "#overview" : `#overview?report=${id}`}
            aria-current={id === report ? "page" : undefined}
            className={`-mb-px flex min-h-10 items-center border-b-2 px-1 text-[13px] font-medium transition-colors focus-visible:outline-neutral-600 ${id === report ? "border-neutral-900 text-neutral-900" : "border-transparent text-neutral-600 hover:text-neutral-900"}`}
          >
            {label}
          </a>
        ))}
      </nav>
      {report === "activity" && <DashboardHighlights />}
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
    case "features":
      return <FeatureUsageSection />;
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
            activity_timezone_since={stats.data.activity_timezone_since}
          />
        ) : null
      }
    />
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
        <>
          <UserGoalCard stats={stats.data} />
          <KpiStrip stats={stats.data} />
        </>
      )}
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
    <div className="min-w-0">
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5">
        <Kpi
          label="Active app installs today"
          value={fmtInt(s.dau)}
          sub="DAU · since Kabul midnight"
          headline
        />
        <Kpi
          label="Active app installs · 7 days"
          value={fmtInt(s.wau)}
          sub="WAU · today + previous 6 days"
        />
        <Kpi
          label="Active app installs · 30 days"
          value={fmtInt(s.mau)}
          sub="MAU · today + previous 29 days"
        />
        <Kpi
          label="Daily share of MAU"
          value={fmtPct(s.dau, s.mau)}
          sub="Active today ÷ active in 30 days"
        />
        <Kpi label="Total entries" value={fmtInt(s.entries_sum)} sub="All-time reported entries" />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-brand-sub">
        Activity counts distinct app installs that checked in, including people who only opened the
        app. Each install counts once per period. Operator and test devices are left out.
      </p>
    </div>
  );
}

function Kpi(props: { label: string; value: string; sub: string; headline?: boolean }) {
  return (
    <Card className={`min-w-0 ${props.headline ? "col-span-2 lg:col-span-1" : ""}`}>
      <Text className="text-xs font-medium text-brand-sub">{props.label}</Text>
      <Metric className="mt-1.5 break-words text-2xl tabular-nums text-brand-ink [overflow-wrap:anywhere] sm:mt-2 sm:text-3xl">
        {props.value}
      </Metric>
      <p className="mt-1.5 text-xs leading-5 text-brand-sub sm:mt-2">{props.sub}</p>
    </Card>
  );
}

function dateLabel(iso: string): string {
  try {
    return format(parseISO(iso), "MMM d");
  } catch {
    return iso;
  }
}

const ActivityChart = memo(function ActivityChart(
  s: Pick<ActivityStats, "series" | "points" | "activity_timezone_since">,
) {
  const showRecognizedDevices = hasRecognizedDeviceCounts(s.series);
  const acquisition = showRecognizedDevices ? "First recognized devices" : "App setups";
  const hasData = s.series.some(
    (p) =>
      p.active > 0 || (showRecognizedDevices ? (p.first_recognized_devices ?? 0) : p.installs) > 0,
  );
  const data = s.series.map((p) => ({
    date: dateLabel(p.t),
    "Active app installs": p.active,
    [acquisition]: showRecognizedDevices ? (p.first_recognized_devices ?? null) : p.installs,
  }));
  return (
    <div className="min-w-0 max-w-full">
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
        <AreaChart
          className="h-56 min-w-0 max-w-full sm:h-64"
          data={data}
          index="date"
          categories={["Active app installs", acquisition]}
          colors={[C.blue, C.teal]}
          curveType="monotone"
          allowDecimals={false}
          valueFormatter={(v) => v.toLocaleString()}
          yAxisWidth={44}
          showAnimation={false}
        />
      )}
      <details className="mt-4 text-xs leading-relaxed text-brand-sub">
        <summary className="cursor-pointer py-1">
          Today is still in progress. How are installs counted?
        </summary>
        Each install counts once per day, even if it checks in multiple times.
        {showRecognizedDevices
          ? " First recognized devices count once, on the Kabul date their earliest identified setup reached the server."
          : " App setups include reinstalls and resets."}
        {s.activity_timezone_since
          ? ` Activity and app setups before ${s.activity_timezone_since} keep their UTC dates. Later dates use Kabul.`
          : " Earlier activity and app setup history may use UTC dates."}
      </details>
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
      title="Weekly activity"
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
          colors={[C.blue, C.green, C.teal, C.red]}
          stack
          autoMinValue
          allowDecimals={false}
          valueFormatter={(v) => Math.abs(v).toLocaleString()}
          yAxisWidth={44}
          showAnimation={false}
        />
      )}
      <p className="mt-3 text-xs leading-relaxed text-brand-sub">
        Retained: active in consecutive weeks. Reactivated: returned after a gap. Churned: active
        the week before, then absent. The current week is excluded.
      </p>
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
            color={C.blue}
          />
          <AdoptionRow
            label="Sent a share"
            n={a.with_shares}
            total={stats.installs_total}
            color={C.green}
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
            href="#users?view=onboarding"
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
