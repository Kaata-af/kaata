import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { type FeatureUsage, type FeatureUsageWindow, useFeatureUsage } from "./feature-usage";
import { Card, ErrorCard, fmtDateTime, fmtInt } from "./ui";

export function FeatureUsageSection() {
  const [days, setDays] = useState<FeatureUsageWindow>(7);
  const usage = useFeatureUsage(days);
  return (
    <FeatureUsageCard
      usage={usage.data}
      days={days}
      onDays={setDays}
      status={
        usage.isError ? (
          <ErrorCard
            message="Feature usage couldn’t be refreshed."
            onRetry={() => void usage.refetch()}
          />
        ) : usage.isPending ? (
          <p role="status" className="py-6 text-sm text-brand-sub">
            Loading feature usage…
          </p>
        ) : usage.data === null ? (
          <p className="py-6 text-sm text-brand-sub">
            Feature usage is currently unavailable. Counts will appear when this report is supported
            by the server.
          </p>
        ) : null
      }
    />
  );
}

function Feature({
  title,
  accounts,
  scope,
  children,
}: {
  title: string;
  accounts: number;
  scope: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-brand-border p-4">
      <h3 className="text-sm font-semibold text-brand-ink">{title}</h3>
      <p className="mt-3 text-3xl font-semibold tabular-nums tracking-tight text-brand-ink">
        {fmtInt(accounts)}
      </p>
      <p className="mt-1 text-xs leading-5 text-brand-sub">Signed-in accounts · {scope}</p>
      <dl className="mt-4 space-y-2 border-t border-brand-border pt-3 text-xs leading-5">
        {children}
      </dl>
    </section>
  );
}

function Detail({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
      <dt className="min-w-0 text-brand-sub">{label}</dt>
      <dd className="font-medium tabular-nums text-brand-ink">{fmtInt(count)}</dd>
    </div>
  );
}

export function FeatureUsageCard({
  usage,
  days,
  onDays,
  status,
}: {
  usage?: FeatureUsage | null;
  days: FeatureUsageWindow;
  onDays?: (days: FeatureUsageWindow) => void;
  status?: ReactNode;
}) {
  // Never label a cached 7-day snapshot as a requested 30-day report.
  const report = usage?.window_days === days ? usage : null;
  return (
    <Card
      title="Friends & collaboration"
      sub="See how many accounts connect with friends, share tallies and kaatas, and add tally notes."
      action={
        <div role="group" aria-label="Recent feature activity period" className="flex gap-1">
          {([7, 30] as const).map((window) => (
            <Button
              key={window}
              variant={days === window ? "secondary" : "ghost"}
              size="sm"
              className="min-h-11"
              aria-pressed={days === window}
              onClick={() => onDays?.(window)}
            >
              {window} days
            </Button>
          ))}
        </div>
      }
    >
      {status}
      {report ? (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            <Feature title="Friends" accounts={report.friends.accounts} scope="connected now">
              <Detail label="Accepted connections" count={report.friends.connections} />
              <Detail label="Pending requests" count={report.friends.pending_requests} />
              <Detail
                label={`Accepted in last ${days} days · still connected`}
                count={report.friends.new_connections}
              />
            </Feature>
            <Feature
              title="Shared tallies"
              accounts={report.shared_tallies.accounts}
              scope="connected now"
            >
              <Detail label="Open joined tallies" count={report.shared_tallies.tallies} />
              <Detail label="Awaiting join" count={report.shared_tallies.pending_invites} />
              <Detail
                label={`Accounts recording · last ${days} days`}
                count={report.shared_tallies.recording_accounts}
              />
              <Detail
                label={`Entries added · last ${days} days`}
                count={report.shared_tallies.entries}
              />
            </Feature>
            <Feature
              title="Shared kaatas"
              accounts={report.shared_kaatas.accounts}
              scope="members now"
            >
              <Detail label="Kaatas with 2+ members" count={report.shared_kaatas.kaatas} />
              <Detail
                label="Pending invitations · all kaatas"
                count={report.shared_kaatas.pending_invites}
              />
            </Feature>
            <Feature
              title="Tally notes"
              accounts={report.tally_notes.accounts}
              scope={`added notes in last ${days} days`}
            >
              <Detail label="Notes added" count={report.tally_notes.notes} />
              <Detail label="Kaatas with new notes" count={report.tally_notes.kaatas} />
            </Feature>
          </div>
          <div className="mt-4 space-y-1.5 text-xs leading-5 text-brand-muted">
            <p>
              Across {fmtInt(report.eligible_accounts)} eligible signed-in accounts. Each account
              counts once per feature and can appear in several features. Operator and test data are
              excluded.
            </p>
            <p>
              Connections and membership show their current state. Recent activity covers today and
              the previous {days - 1} Kabul days, through {fmtDateTime(report.generated_at)} Kabul
              time. A multi-currency shared tally counts once.
            </p>
            <p>
              These counts measure saved connections and records, including closed tallies with
              recent entries. Removed friendships and redacted notes do not form a complete lifetime
              history. Recent entries and notes require a known eligible author. Screen views and
              time spent are not measured.
            </p>
          </div>
        </>
      ) : !status ? (
        <p className="py-6 text-sm text-brand-sub">Feature usage is currently unavailable.</p>
      ) : null}
    </Card>
  );
}
