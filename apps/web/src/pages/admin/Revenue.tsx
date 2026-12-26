import { ArrowDownRight, ArrowUpRight, ChevronDown, CreditCard } from "lucide-react";
import { useRef, useState } from "react";
import { afn, quantity, useRevenue } from "./admin-insights";
import { fmtDateTimeParts } from "./dates";
import { Head, Segments } from "./kit/parts";
import { ReportHelp } from "./report-ui";
import type { RevenueDays, RevenueMetric, RevenueModel, RevenuePoint } from "./revenue-model";
import { ErrorCard, Skeleton } from "./ui";
import "./insights.css";
import "./revenue.css";

const windows = [7, 30, 90, 365] as const;
const briefDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const date = (day: string) => briefDate.format(new Date(day));

function spanLabel(point: RevenuePoint) {
  if (point.from === point.through) return fmtDateTimeParts(point.from).date;
  const from =
    point.from.slice(0, 4) === point.through.slice(0, 4)
      ? date(point.from)
      : fmtDateTimeParts(point.from).date;
  return from + " – " + fmtDateTimeParts(point.through).date;
}

export default function Revenue() {
  const [days, setDays] = useState<RevenueDays>(30);
  const report = useRevenue(days);
  const [metric, setMetric] = useState<RevenueMetric>("amount_minor");
  const data = report.data;
  return (
    <div className="ai-report">
      <Head title="Revenue">
        <a href="#billing" className="ka-btn">
          <CreditCard aria-hidden /> Gold &amp; billing
        </a>
      </Head>
      {report.isError && (
        <ErrorCard
          onRetry={() => void report.refetch()}
          message={
            data
              ? "Revenue couldn’t be updated. Showing the last report for this period."
              : "Revenue is unavailable for this period."
          }
        />
      )}
      <section className="ar-overview" aria-label="Gold collections" aria-busy={report.isPending}>
        <div className="ar-toolbar">
          <div>
            <h2>Gold collections</h2>
            {data && <p>{spanLabel(data)} · Kabul time</p>}
          </div>
          <Segments
            label="Revenue period"
            value={days}
            options={windows.map((value) => ({ value, label: value + " days" }))}
            onChange={setDays}
          />
        </div>
        {report.isPending && (
          <div role="status" className="ar-graph space-y-4">
            <span className="sr-only">Loading revenue…</span>
            <Skeleton className="h-16" />
            <Skeleton className="h-64" />
          </div>
        )}
        {data && (
          <>
            <div className="ar-totals">
              <div>
                <h2>Gold revenue</h2>
                <strong>
                  <bdi>{afn(data.amount_minor)}</bdi>
                </strong>
                <Comparison data={data} />
              </div>
              <div>
                <h2>Payments</h2>
                <strong>{number.format(data.payments)}</strong>
                <span>
                  {data.payments
                    ? afn(Math.round(data.amount_minor / data.payments)) + " average"
                    : "No payments recorded"}
                </span>
              </div>
              <div>
                <h2>Previous {days} days</h2>
                <strong>
                  <bdi>{afn(data.previous_minor)}</bdi>
                </strong>
                <span>Through {fmtDateTimeParts(data.generated_at).time} Kabul time</span>
              </div>
            </div>
            <div className="ar-graph">
              <div className="ar-controls">
                <div>
                  <h2>
                    {days === 365 ? "Monthly" : days === 90 ? "Weekly" : "Daily"}{" "}
                    {metric === "payments" ? "payments" : "revenue"}
                  </h2>
                </div>
                <Segments
                  label="Chart metric"
                  value={metric}
                  options={[
                    { value: "amount_minor", label: "AFN" },
                    { value: "payments", label: "Payments" },
                  ]}
                  onChange={setMetric}
                />
              </div>
              {data.payments ? (
                <RevenueChart key={days} points={data.points} metric={metric} />
              ) : (
                <div className="ai-empty">
                  <CreditCard size={24} aria-hidden />
                  <h3>No payments in these {days} days</h3>
                  <p>
                    Choose a longer period or <a href="#billing">open Gold &amp; billing</a>.
                  </p>
                </div>
              )}
            </div>
          </>
        )}
      </section>
      {data && (
        <>
          {!!data.payments && (
            <div className="ar-details">
              <Breakdown title="Payment methods" items={data.methods} total={data.amount_minor} />
              <Breakdown title="Gold plans" items={data.plans} total={data.amount_minor} />
            </div>
          )}
          <ReportHelp title="What counts toward Gold revenue?">
            Gross Gold revenue includes recorded manual payments and paid HesabPay orders. Invoices,
            receipts and complimentary grants add no revenue. App store amounts are unavailable.
          </ReportHelp>
        </>
      )}
    </div>
  );
}

function Comparison({ data }: { data: RevenueModel }) {
  const change = data.amount_minor - data.previous_minor;
  if (!data.previous_minor) return <span>No revenue in the previous period</span>;
  if (!change) return <span>Unchanged from previous period</span>;
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
  const percent = (Math.abs(change) / data.previous_minor) * 100;
  return (
    <span>
      <b>
        <Icon size={16} aria-hidden />
        <span className="sr-only">{change > 0 ? "Up" : "Down"} </span>
        {percent < 0.01 ? "<0.01" : number.format(percent)}%
      </b>{" "}
      vs. previous period
    </span>
  );
}

function Breakdown({
  items,
  title,
  total,
}: {
  items: RevenueModel["plans"];
  title: string;
  total: number;
}) {
  return (
    <section>
      <h2>{title}</h2>
      <ul>
        {items.map((item) => (
          <li key={item.label}>
            <div>
              <span>{item.label}</span>
              <span>{quantity(item.payments, "payment")}</span>
              <strong>
                <bdi>{afn(item.amount_minor)}</bdi>
              </strong>
            </div>
            <div className="ar-track" aria-hidden>
              <i style={{ width: (item.amount_minor / total) * 100 + "%" }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function interval(peak: number, minimum: number) {
  const raw = peak / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  return Math.max(
    minimum,
    Math.ceil((([1, 2, 2.5, 5, 10].find((x) => x * base >= raw) ?? 10) * base) / minimum) * minimum,
  );
}

function RevenueChart({ points, metric }: { points: RevenuePoint[]; metric: RevenueMetric }) {
  const [active, setActive] = useState<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const [showData, setShowData] = useState(false);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const amount = metric === "amount_minor";
  const value = (p: RevenuePoint) => (amount ? p.amount_minor / 100 : p.payments);
  const step = interval(Math.max(...points.map(value)), amount ? 0.01 : 1);
  const item = active === null ? null : points[active];
  const label = (p: RevenuePoint, partial: boolean) =>
    spanLabel(p) +
    (partial ? " so far" : "") +
    ", " +
    afn(p.amount_minor) +
    ", " +
    quantity(p.payments, "payment");
  const from = points[0],
    middle = points[Math.floor(points.length / 2)],
    last = points[points.length - 1];
  return (
    <>
      <div
        className="ar-chart"
        onMouseLeave={() => setActive(null)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setActive(null);
        }}
      >
        <div
          className="ar-plot"
          role="group"
          aria-label="Chart values. Use left and right arrows to move between periods."
        >
          {[0, 1, 2, 3, 4].map((n) => (
            <div className="ar-line" key={n} style={{ bottom: n * 25 + "%" }} aria-hidden>
              <span>{step * n >= 10000 ? compact.format(step * n) : number.format(step * n)}</span>
            </div>
          ))}
          {points.map((point, i) => (
            <button
              type="button"
              key={point.from}
              ref={(el) => {
                buttons.current[i] = el;
              }}
              tabIndex={cursor === i ? 0 : -1}
              aria-label={label(point, point === last)}
              data-active={active === i}
              data-partial={point === last}
              onFocus={() => {
                setActive(i);
                setCursor(i);
              }}
              onMouseEnter={() => setActive(i)}
              onClick={() => {
                setActive(i);
                setCursor(i);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setActive(null);
                  return;
                }
                const next = (
                  {
                    ArrowRight: i + 1,
                    ArrowLeft: i - 1,
                    Home: 0,
                    End: points.length - 1,
                  } as Record<string, number>
                )[e.key];
                if (typeof next === "number") {
                  e.preventDefault();
                  buttons.current[Math.min(points.length - 1, Math.max(0, next))]?.focus({
                    preventScroll: true,
                  });
                }
              }}
            >
              {!!value(point) && <i style={{ height: (value(point) / step) * 25 + "%" }} />}
            </button>
          ))}
          {item && active !== null && (
            <div
              className="ar-tip"
              aria-hidden
              style={{ left: ((active + 0.5) / points.length) * 100 + "%" }}
              data-edge={
                active < points.length / 3
                  ? "first"
                  : active > (points.length * 2) / 3 - 1
                    ? "last"
                    : "middle"
              }
            >
              <span>
                {spanLabel(item)}
                {item === last ? " · so far" : ""}
              </span>
              <strong>{afn(item.amount_minor)}</strong>
              <span>{quantity(item.payments, "payment")}</span>
            </div>
          )}
        </div>
        <div className="ar-x" aria-hidden>
          <span>{date(from.from)}</span>
          <span>{date(middle.from)}</span>
          <span>{date(last.through)}</span>
        </div>
      </div>
      <details className="ar-data" onToggle={(event) => setShowData(event.currentTarget.open)}>
        <summary>
          <ChevronDown size={14} aria-hidden />
          View chart data
        </summary>
        {showData && (
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Payments</th>
                <th>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((point) => (
                <tr key={point.from}>
                  <th scope="row">{spanLabel(point)}</th>
                  <td>{number.format(point.payments)}</td>
                  <td>{afn(point.amount_minor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </>
  );
}
