// Retention — do installs come back? Day-N headline pairs from /v1/admin/stats
// (raw retained/eligible so 0/0 renders "—", never a fake 0%) and the weekly
// cohort grid from /v1/admin/growth.

import { format, parseISO } from "date-fns";
import { ArrowRight } from "lucide-react";
import { useGrowth, useStats, type Growth, type Stats } from "./api";
import { Head } from "./kit/parts";
import { ReportFigures, ReportHelp } from "./report-ui";
import { Card, ErrorCard, SkeletonCard, fmtInt } from "./ui";
import { reportingWeekLabels } from "./weekly-growth";

export function Retention() {
  const stats = useStats();
  const growth = useGrowth();
  return (
    <div className="ka-stack">
      <Head title="Retention">
        <a href="#users?view=onboarding" className="ka-btn">
          Unfinished onboarding <ArrowRight aria-hidden />
        </a>
      </Head>
      {stats.isError && (
        <ErrorCard
          message={
            stats.data
              ? "Showing the last return rates. Refresh failed."
              : "Couldn't load retention."
          }
          onRetry={() => void stats.refetch()}
        />
      )}
      {stats.isPending ? (
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <SkeletonCard key={i} lines={2} />
          ))}
        </div>
      ) : (
        stats.data && <DayNCards stats={stats.data} />
      )}

      {growth.isError && (
        <ErrorCard
          message={
            growth.data
              ? "Showing the last weekly cohorts. Refresh failed."
              : "Couldn't load cohorts."
          }
          onRetry={() => void growth.refetch()}
        />
      )}
      {growth.isPending ? (
        <SkeletonCard lines={8} />
      ) : (
        growth.data !== undefined && <CohortGrid growth={growth.data} />
      )}
    </div>
  );
}

function DayNCards(props: { stats: Stats }) {
  const s = props.stats;
  const rows = [
    { label: "Day 1 return", ret: s.ret_d1_retained, elig: s.ret_d1_eligible },
    { label: "Day 7 return", ret: s.ret_d7_retained, elig: s.ret_d7_eligible },
    { label: "Day 30 return", ret: s.ret_d30_retained, elig: s.ret_d30_eligible },
  ];
  return (
    <div>
      <ReportFigures
        label="Return rates since first check-in"
        figures={rows.map(({ label, ret, elig }) => ({
          label,
          value: elig ? `${Math.round((ret / elig) * 100)}%` : "—",
          detail: elig
            ? `${fmtInt(ret)} of ${fmtInt(elig)} eligible installs`
            : "No eligible installs yet",
        }))}
      />
      <ReportHelp title="How return rates are counted">
        Day 1, 7 and 30 are measured from an install’s first check-in. Each rate uses installs old
        enough to have reached that day and counts only those that checked in on that day.
      </ReportHelp>
    </div>
  );
}

function weekLabel(iso: string): string {
  try {
    return format(parseISO(iso), "MMM d");
  } catch {
    return iso;
  }
}

// Hand-rolled cohort grid (deliberately not a chart-lib heatmap): rows =
// weekly cohorts, columns W0..W11, cell background scales white → brand ink
// with the retention fraction. Small fleet — the % is printed in the cell, no
// tooltips.
function CohortGrid(props: { growth: Growth | null }) {
  const cohorts = props.growth?.weekly_cohorts ?? [];
  const reporting = reportingWeekLabels(props.growth?.week_starts_on);
  if (props.growth === null || cohorts.length === 0 || !cohorts.some((c) => c.size > 0)) {
    return (
      <Card title="Weekly cohorts" sub="retention by install week">
        <p className="py-8 text-center text-sm text-brand-muted">
          {props.growth === null
            ? "Weekly retention is currently unavailable."
            : "No installs were recorded in the last 12 install weeks."}
        </p>
      </Card>
    );
  }
  const maxWeeks = 12;
  return (
    <Card
      title="Weekly cohorts"
      sub={`Share of each install cohort that checked in again in later weeks · ${reporting.range}`}
    >
      <p className="mb-2 text-xs text-brand-muted sm:hidden">Scroll across to see all weeks.</p>
      <div
        className="min-w-0 max-w-full overflow-x-auto overscroll-x-contain rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
        tabIndex={0}
        role="region"
        aria-label="Weekly retention table; scroll horizontally for later weeks"
      >
        <table
          className="w-full min-w-[680px] border-separate text-xs"
          style={{ borderSpacing: 3 }}
        >
          <thead>
            <tr className="text-brand-sub">
              <th
                scope="col"
                className="sticky left-0 z-10 bg-white py-2 pr-2 text-left font-medium"
              >
                Install week
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                Installs
              </th>
              {Array.from({ length: maxWeeks }).map((_, i) => (
                <th key={i} scope="col" className="w-11 py-1 text-center font-medium">
                  W{i}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {cohorts
              .slice()
              .reverse()
              .map((cRow) => (
                <tr key={cRow.week}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 whitespace-nowrap bg-white py-2 pr-2 text-left font-sans font-medium text-brand-ink"
                  >
                    {weekLabel(cRow.week)}
                  </th>
                  <td className="py-0.5 pr-3 text-right text-brand-ink">{fmtInt(cRow.size)}</td>
                  {Array.from({ length: maxWeeks }).map((_, i) => {
                    const retained = cRow.retained?.[i];
                    // Cells beyond the cohort's elapsed weeks are the future —
                    // blank, not 0% (a cohort can't have churned from a week
                    // that hasn't happened).
                    if (retained === undefined) return <td key={i} aria-label="Future week" />;
                    if (cRow.size === 0)
                      return (
                        <td
                          key={i}
                          className="text-center text-neutral-400"
                          title="No installs in this cohort"
                        >
                          —
                        </td>
                      );
                    const frac = retained / cRow.size;
                    const heat =
                      frac === 0
                        ? 50
                        : frac < 0.2
                          ? 150
                          : frac < 0.4
                            ? 250
                            : frac < 0.6
                              ? 400
                              : frac < 0.8
                                ? 600
                                : 900;
                    return (
                      <td
                        key={i}
                        className="rounded py-2 text-center"
                        title={`${retained} of ${cRow.size} installs checked in during week ${i}`}
                        style={{
                          background: `var(--neutral-${heat})`,
                          color: frac >= 0.6 ? "var(--neutral-0)" : "var(--neutral-900)",
                        }}
                      >
                        {Math.round(frac * 100)}%
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <ReportHelp title="How to read weekly cohorts">
        W0 is the install week; W1 is the following week. Weeks start {reporting.start} in the
        reporting calendar. The current week is incomplete. Blank cells are future weeks; a dash
        means no installs in that cohort.
      </ReportHelp>
    </Card>
  );
}
