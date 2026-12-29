import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import "./kit.css";

// One chart for the whole admin, drawn here so that no page has to load a
// chart library. Black is the subject, blue a second subject, gray what it is
// compared with. Red and green stay reserved for money that comes and goes.
export type ChartTone = "ink" | "blue" | "gray" | "light";
const TONES: Record<ChartTone, string> = {
  ink: "var(--neutral-900)",
  blue: "#2a78d6",
  gray: "var(--neutral-400)",
  light: "var(--neutral-250)",
};
export type ChartSeries = {
  label: string;
  values: readonly (number | null)[];
  tone?: ChartTone;
  dashed?: boolean;
  /** Where the line is expected to end once its last point is complete. */
  estimate?: number;
};
export type ChartMark = {
  /** Its place in time: 0 is where the first point begins, 1 where the second does. */
  at: number;
  /** A short number or letter, explained below the chart. */
  label?: string;
  strong?: boolean;
};

export function ticksFor(max: number) {
  const target = Math.max(max, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(target));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((n) => n * power).find((n) => n >= target) ?? 10 * power,
  );
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}

function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, entry.contentRect.width)),
    );
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return [box, width] as const;
}

// A line breaks where a value is missing instead of pretending it was zero.
function linePath(points: ([number, number] | null)[]) {
  let pen = "M";
  let path = "";
  for (const point of points) {
    if (!point) {
      pen = "M";
      continue;
    }
    path += `${pen}${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
    pen = "L";
  }
  return path;
}

export function TimeChart({
  label,
  points,
  titles = points,
  series,
  kind = "line",
  format = (value) => value.toLocaleString("en-US"),
  axis = (value) => (value >= 10_000 ? `${value / 1000}K` : value.toLocaleString("en-US")),
  height = 240,
  partial = false,
  estimateLabel = "Whole day, estimated",
  marks = [],
  slots = false,
  gutter = 0,
}: {
  /** What the chart shows, for somebody who cannot see it. */
  label: string;
  /** One short name per point, for the axis. */
  points: readonly string[];
  /** One full name per point, for the card that follows the pointer. */
  titles?: readonly string[];
  series: readonly ChartSeries[];
  /** Bars stand on each other when there is more than one series. */
  kind?: "line" | "bars";
  format?: (value: number) => string;
  axis?: (value: number) => string;
  height?: number;
  /** The last point is still being counted, so it is drawn as unfinished. */
  partial?: boolean;
  /** What the estimates of the series are. */
  estimateLabel?: string;
  /** Moments between the points, such as a change of a page. */
  marks?: readonly ChartMark[];
  /** Lines keep to the middle of each point's time, like bars do, so that two
   * charts below each other share their days. Give both the same gutter. */
  slots?: boolean;
  /** The least room for the numbers of the axis. */
  gutter?: number;
}) {
  const [box, width] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const shade = useId();
  const n = points.length;
  const totals = points.map((_, i) =>
    kind === "bars"
      ? series.reduce((sum, { values }) => sum + (values[i] ?? 0), 0)
      : Math.max(0, ...series.map(({ values }) => values[i] ?? 0)),
  );
  const estimates = series.flatMap(({ estimate, values, tone = "ink" }) =>
    estimate == null
      ? []
      : [{ value: estimate, tone, before: values[n - 2], counted: values[n - 1] }],
  );
  const expected = (value: number) => "≈ " + format(value);
  const ticks = ticksFor(Math.max(0, ...estimates.map(({ value }) => value), ...totals));
  const top = ticks.at(-1)!;
  const left = Math.max(gutter, Math.max(...ticks.map((tick) => axis(tick).length)) * 7 + 12);
  // An estimate is written beside its ring, where no line can cross it.
  const right = Math.max(6, ...estimates.map(({ value }) => expected(value).length * 7 + 14));
  const plot = Math.max(1, width - left - right);
  const base = height - 26;
  const head = marks.some((mark) => mark.label) ? 26 : 8;
  const y = (value: number) => base - (value / top) * (base - head);
  const band = plot / Math.max(1, n);
  const inSlots = slots || kind === "bars";
  const x = (i: number) =>
    inSlots ? left + band * (i + 0.5) : left + (n > 1 ? (plot * i) / (n - 1) : plot / 2);
  const labels = spreadLabels(
    estimates.flatMap(({ value, counted }) => [
      { y: y(value), text: expected(value), expected: true },
      ...(counted == null ? [] : [{ y: y(counted), text: format(counted), expected: false }]),
    ]),
    base,
  );
  const placed = nearMarks(marks, (at) => left + band * at);
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plot / 76))));
  const shown = at !== null && at < n ? at : null;

  const follow = (clientX: number, target: Element) => {
    const inside = clientX - target.getBoundingClientRect().left - left;
    const index = inSlots ? Math.floor(inside / band) : Math.round((inside / plot) * (n - 1));
    setAt(Math.min(n - 1, Math.max(0, index)));
  };
  const step = (event: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[event.key];
    if (event.key === "Escape") setAt(null);
    if (!move) return;
    event.preventDefault();
    setAt((now) => Math.min(n - 1, Math.max(0, (now ?? n - (move > 0 ? 2 : 0)) + move)));
  };

  return (
    <div className="ka-chart" ref={box}>
      <svg
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={`${label}. Use the arrow keys to read each point.`}
        tabIndex={0}
        onPointerMove={(event) => follow(event.clientX, event.currentTarget)}
        onPointerDown={(event) => follow(event.clientX, event.currentTarget)}
        onPointerLeave={(event) => event.pointerType === "mouse" && setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={step}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={left}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
              stroke={tick ? "var(--neutral-150)" : "var(--neutral-250)"}
            />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end">
              {axis(tick)}
            </text>
          </g>
        ))}
        {points.map((point, i) =>
          (n - 1 - i) % every ? null : (
            <text
              key={i}
              // A name in the middle of a narrow bar stays inside the chart.
              x={Math.min(x(i), inSlots ? width - point.length * 3.4 : width - right)}
              y={height - 6}
              textAnchor={inSlots ? "middle" : i === n - 1 ? "end" : i === 0 ? "start" : "middle"}
            >
              {point}
            </text>
          ),
        )}
        {placed.map((mark) => (
          <g key={mark.x} pointerEvents="none">
            {!mark.strong && (
              <line
                x1={mark.x}
                x2={mark.x}
                y1={mark.label ? 20 : head}
                y2={base}
                stroke="var(--neutral-400)"
                strokeDasharray="2 3"
              />
            )}
            {mark.label && (
              <>
                <rect
                  x={mark.x - 5 - mark.label.length * 3.5}
                  y={2}
                  width={10 + mark.label.length * 7}
                  height={18}
                  rx={9}
                  fill="var(--neutral-0)"
                  stroke="var(--neutral-400)"
                />
                <text x={mark.x} y={15} textAnchor="middle">
                  {mark.label}
                </text>
              </>
            )}
          </g>
        ))}
        {kind === "bars"
          ? points.map((_, i) => {
              let from = 0;
              const wide = Math.max(1, Math.min(24, band - Math.min(4, band * 0.25)));
              const tall = series.reduce((last, s, j) => (s.values[i] ? j : last), -1);
              return (
                <g key={i} opacity={shown !== null && shown !== i ? 0.45 : 1}>
                  {series.map(({ values, tone = "ink" }, j) => {
                    const value = values[i] ?? 0;
                    if (!value) return null;
                    const bottom = y(from) - (from ? 2 : 0);
                    from += value;
                    const high = Math.max(1, bottom - y(from));
                    const round = j === tall ? Math.min(4, wide / 2, high) : 0;
                    const start = x(i) - wide / 2;
                    return (
                      <path
                        key={j}
                        fill={TONES[tone]}
                        fillOpacity={partial && i === n - 1 ? 0.45 : 1}
                        d={`M${start} ${bottom}v${round - high}q0 ${-round} ${round} ${-round}h${wide - 2 * round}q${round} 0 ${round} ${round}v${high - round}z`}
                      />
                    );
                  })}
                </g>
              );
            })
          : series
              .map(({ values, tone = "ink", dashed }, j) => {
                const spots = values.map((value, i): [number, number] | null =>
                  value === null ? null : [x(i), y(value)],
                );
                const open = partial && n > 1;
                const line = {
                  fill: "none",
                  stroke: TONES[tone],
                  strokeWidth: dashed ? 1.5 : 2,
                  strokeLinejoin: "round",
                  strokeLinecap: "round",
                } as const;
                return (
                  <g key={j}>
                    {j === 0 && !spots.includes(null) && n > 1 && (
                      <>
                        <linearGradient id={shade} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0" stopColor={TONES[tone]} stopOpacity="0.1" />
                          <stop offset="1" stopColor={TONES[tone]} stopOpacity="0" />
                        </linearGradient>
                        <path
                          fill={`url(#${shade})`}
                          d={`${linePath(spots)}L${x(n - 1)} ${base}L${x(0)} ${base}z`}
                        />
                      </>
                    )}
                    <path
                      {...line}
                      strokeDasharray={dashed ? "5 4" : undefined}
                      d={linePath(open ? spots.slice(0, -1) : spots)}
                    />
                    {open && <path {...line} strokeDasharray="1 5" d={linePath(spots.slice(-2))} />}
                  </g>
                );
              })
              .reverse()}
        {/* In front of the bars, with an edge so that a black bar cannot hide it. */}
        {placed.map(
          ({ x, strong }) =>
            strong && (
              <g key={x} pointerEvents="none">
                <path d={`M${x} ${head}V${base}`} stroke="var(--neutral-0)" strokeWidth={4.5} />
                <path d={`M${x} ${head}V${base}`} stroke="var(--neutral-900)" strokeWidth={1.5} />
              </g>
            ),
        )}
        {n > 1 &&
          estimates.map(({ value, tone, before, counted }, i) => (
            <g key={i} pointerEvents="none" stroke={TONES[tone]} strokeWidth={2}>
              {before != null && (
                <path
                  fill="none"
                  strokeDasharray="3 3"
                  d={linePath([
                    [x(n - 2), y(before)],
                    [x(n - 1), y(value)],
                  ])}
                />
              )}
              {/* Filled is counted, hollow is expected. */}
              {counted != null && <circle cx={x(n - 1)} cy={y(counted)} r={2} fill={TONES[tone]} />}
              <circle cx={x(n - 1)} cy={y(value)} r={4} fill="var(--neutral-0)" />
            </g>
          ))}
        {n > 1 &&
          labels.map((label) => (
            <text
              key={`${label.y} ${label.text}`}
              className={label.expected ? "ka-estimate" : undefined}
              pointerEvents="none"
              x={x(n - 1) + 10}
              y={label.y + 4}
            >
              {label.text}
            </text>
          ))}
        {shown !== null && kind === "line" && (
          <g pointerEvents="none">
            <line x1={x(shown)} x2={x(shown)} y1={8} y2={base} stroke="var(--neutral-300)" />
            {series.map(({ values, tone = "ink" }, j) =>
              values[shown] == null ? null : (
                <circle
                  key={j}
                  cx={x(shown)}
                  cy={y(values[shown]!)}
                  r={4}
                  fill={TONES[tone]}
                  stroke="var(--neutral-0)"
                  strokeWidth={2}
                />
              ),
            )}
          </g>
        )}
      </svg>
      {shown !== null && (
        <div
          className="ka-tip"
          role="status"
          style={
            x(shown) > width / 2
              ? { insetInlineEnd: width - x(shown) + 12 }
              : { insetInlineStart: x(shown) + 12 }
          }
        >
          <p>
            {titles[shown]}
            {partial && shown === n - 1 && " · so far"}
          </p>
          {series.map(({ label: name, values, tone = "ink", dashed, estimate }) => (
            <Fragment key={name}>
              <div className="ka-tip-row">
                <ChartKey tone={tone} dashed={dashed} bar={kind === "bars"} />
                {name}
                <strong>{values[shown] == null ? "—" : format(values[shown]!)}</strong>
              </div>
              {estimate != null && shown === n - 1 && (
                <div className="ka-tip-row">
                  <ChartKey tone={tone} ring />
                  {estimateLabel}
                  <strong>{expected(estimate)}</strong>
                </div>
              )}
            </Fragment>
          ))}
        </div>
      )}
      {(series.length > 1 || estimates.length > 0) && (
        <div className="ka-legend">
          {series.map(({ label: name, tone = "ink", dashed }) => (
            <span key={name}>
              <ChartKey tone={tone} dashed={dashed} bar={kind === "bars"} />
              {name}
            </span>
          ))}
          {estimates.length > 0 && (
            <span>
              {estimates.map(({ tone }) => (
                <ChartKey key={tone} tone={tone} ring />
              ))}
              {estimateLabel}
            </span>
          )}
        </div>
      )}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              {series.map(({ label: name }) => (
                <th scope="col" key={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {titles.map((title, i) => (
              <tr key={i}>
                <th scope="row">{title}</th>
                {series.map(({ label: name, values }) => (
                  <td key={name}>{values[i] == null ? "—" : format(values[i]!)}</td>
                ))}
              </tr>
            ))}
            {estimates.length > 0 && (
              <tr>
                <th scope="row">
                  {titles[n - 1]}, {estimateLabel}
                </th>
                {series.map(({ label: name, estimate }) => (
                  <td key={name}>{estimate == null ? "—" : expected(estimate)}</td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The numbers beside the last point, from the top down. They make room for each
 * other, and none of them goes below the chart. */
export function spreadLabels<T extends { y: number }>(labels: readonly T[], base: number) {
  const placed = [...labels].sort((a, b) => a.y - b.y).map((label) => ({ ...label }));
  for (let i = 1; i < placed.length; i++) placed[i].y = Math.max(placed[i].y, placed[i - 1].y + 15);
  for (let i = placed.length - 1; i >= 0; i--)
    placed[i].y = Math.min(placed[i].y, i === placed.length - 1 ? base : placed[i + 1].y - 15);
  return placed;
}

/** Marks that would cover each other share one label: "1–3". */
function nearMarks(marks: readonly ChartMark[], x: (at: number) => number) {
  const placed: { x: number; label?: string; strong?: boolean; first?: string }[] = [];
  for (const mark of [...marks].sort((a, b) => a.at - b.at)) {
    const near = placed.at(-1);
    if (near?.label && mark.label && !near.strong && !mark.strong && x(mark.at) - near.x < 26)
      near.label = `${near.first}–${mark.label}`;
    else placed.push({ ...mark, x: x(mark.at), first: mark.label });
  }
  return placed;
}

function ChartKey({
  tone,
  dashed,
  bar,
  ring,
}: {
  tone: ChartTone;
  dashed?: boolean;
  bar?: boolean;
  ring?: boolean;
}) {
  return (
    <span
      className="ka-key"
      data-dashed={dashed || undefined}
      data-bar={bar || undefined}
      data-ring={ring || undefined}
      style={{ "--tone": TONES[tone] } as CSSProperties}
    />
  );
}

/** A trend without numbers, beside the number it belongs to. */
export function Spark({ values, partial }: { values: readonly number[]; partial?: boolean }) {
  if (values.length < 2) return null;
  const top = Math.max(1, ...values);
  const spots = values.map((value, i): [number, number] => [
    (100 * i) / (values.length - 1),
    26 - (value / top) * 24,
  ]);
  const line = {
    fill: "none",
    stroke: "var(--neutral-400)",
    strokeWidth: 1.5,
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
  } as const;
  return (
    <svg className="ka-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <path {...line} d={linePath(partial ? spots.slice(0, -1) : spots)} />
      {partial && <path {...line} strokeDasharray="1 3" d={linePath(spots.slice(-2))} />}
    </svg>
  );
}

/** Small columns, one per week, for a row in a list. */
export function WeekBars({ values, label }: { values: readonly number[]; label: string }) {
  const top = Math.max(1, ...values);
  return (
    <svg width={values.length * 7 - 2} height={22} role="img" aria-label={label}>
      <title>{label}</title>
      {values.map((value, i) => {
        const high = value ? Math.max(3, (value / top) * 22) : 1.5;
        return (
          <rect
            key={i}
            x={i * 7}
            y={22 - high}
            width={5}
            height={high}
            rx={1.5}
            fill={value ? "var(--neutral-600)" : "var(--neutral-250)"}
          />
        );
      })}
    </svg>
  );
}
