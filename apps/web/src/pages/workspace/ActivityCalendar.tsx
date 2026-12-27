import {
  memo,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useI18n } from "../../lib/i18n";
import {
  activityWeeks,
  blankProfileActivity,
  type ActivityDay,
  type ActivityWeeks,
  type ProfileActivityCalendarData,
} from "../../lib/web-profile-activity";
import { profileActivityCopy } from "./profile-activity-copy";
import "./ActivityCalendar.css";

const STEPS: Record<string, number> = {
  ArrowLeft: -7,
  ArrowRight: 7,
  ArrowUp: -1,
  ArrowDown: 1,
};

type Pointed = { index: number; left: number; top: number; size: number; side: string };

// The squares never change while the pointer moves over them.
const Squares = memo(function Squares({
  weeks,
  months,
}: {
  weeks: ActivityWeeks;
  months: string[];
}) {
  return weeks.halves.map((half) => (
    <div
      key={half.from}
      className="activity-half"
      style={{ "--weeks": half.weeks } as CSSProperties}
    >
      {half.months.map(({ week, month }) => (
        <span
          key={week}
          className="activity-month"
          style={{ gridArea: `1 / ${week + 1} / 2 / span 3` }}
        >
          {months[month]}
        </span>
      ))}
      {half.days.map(({ index, week, weekday, level }) => (
        <i
          key={index}
          data-day={index}
          data-level={level}
          style={{ gridArea: `${weekday + 2} / ${week + 1}` }}
        />
      ))}
    </div>
  ));
});

/** A year of days as small squares: one row on a wide page, two on a phone.
 * Without a calendar the same squares stand empty behind `note`, so the page
 * below doesn't move when the days arrive. */
export function ActivityCalendar({
  calendar,
  note,
}: {
  calendar: ProfileActivityCalendarData | null;
  note?: ReactNode;
}) {
  const { lang, isRTL } = useI18n();
  const c = profileActivityCopy[lang];
  const id = useId();
  const locale = lang === "en" ? "en-US" : `${lang}-AF`;
  const formats = useMemo(() => {
    const options = { calendar: "gregory", timeZone: "UTC" } as const;
    const names = (month: "short" | "long") => {
      const format = new Intl.DateTimeFormat(locale, { ...options, month });
      return Array.from({ length: 12 }, (_, index) => format.format(Date.UTC(2026, index, 1)));
    };
    return {
      day: new Intl.DateTimeFormat(locale, {
        ...options,
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
      number: new Intl.NumberFormat(locale),
      short: names("short"),
      long: names("long"),
    };
  }, [locale]);
  const weeks = useMemo(() => activityWeeks(calendar ?? blankProfileActivity()), [calendar]);
  const chart = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  if (!weeks) return null;

  const { days } = weeks;
  const last = days.length - 1;
  const name = (day: ActivityDay) => formats.day.format(day.time) + " · " + c.levels[day.level];
  // The hidden count has the width of a real one, and breaks its line alike.
  const count = calendar ? calendar.days.length : days.length;
  const [before, after = ""] = (count === 1 ? c.day : c.days).split("{count}");

  const size = {
    "--half": Math.max(...weeks.halves.map((half) => half.weeks)),
  } as CSSProperties;

  function point(square: HTMLElement | null | undefined) {
    const box = chart.current?.getBoundingClientRect();
    if (!square?.dataset.day || !box) return;
    const at = square.getBoundingClientRect();
    const left = at.left - box.left;
    // Words beside the edge of the chart grow away from it.
    const side = left < box.width * 0.3 ? "start" : left > box.width * 0.7 ? "end" : "middle";
    setPointed({
      index: Number(square.dataset.day),
      left,
      top: at.top - box.top,
      size: at.width,
      side,
    });
  }
  const pointAt = (index: number) =>
    point(chart.current?.querySelector<HTMLElement>(`[data-day="${index}"]`));

  function onPointer(event: PointerEvent) {
    // A finger keeps the square it started on as its target.
    const under =
      event.pointerType === "mouse"
        ? (event.target as Element)
        : document.elementFromPoint(event.clientX, event.clientY);
    point(under?.closest<HTMLElement>("[data-day]"));
  }

  function onKeyDown(event: KeyboardEvent) {
    const now = pointed?.index ?? last;
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? last : now + (STEPS[event.key] ?? NaN);
    if (Number.isNaN(next)) return;
    event.preventDefault();
    pointAt(Math.max(0, Math.min(last, next)));
  }

  return (
    <div className="activity">
      <div className="activity-heading">
        <h2 id={`${id}-title`}>{c.title}</h2>
        <p id={`${id}-summary`} className={calendar ? undefined : "activity-held"}>
          {before}
          <strong>{formats.number.format(count)}</strong>
          {after}
        </p>
      </div>
      {!calendar && (
        <div className="activity-waiting">
          <div className="activity-chart" aria-hidden="true" style={size}>
            <Squares weeks={weeks} months={formats.short} />
          </div>
          <div className="activity-note">{note}</div>
        </div>
      )}
      {calendar && (
        <div
          ref={chart}
          className="activity-chart"
          role="slider"
          tabIndex={0}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-summary`}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={pointed?.index ?? last}
          aria-valuetext={name(days[pointed?.index ?? last])}
          style={size}
          onPointerDown={onPointer}
          onPointerMove={onPointer}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setPointed(null);
          }}
          onKeyDown={onKeyDown}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) pointAt(pointed?.index ?? last);
          }}
          onBlur={() => setPointed(null)}
        >
          <Squares weeks={weeks} months={formats.short} />
          {pointed && (
            <span
              className="activity-pointed"
              data-side={pointed.side}
              aria-hidden="true"
              style={
                {
                  "--left": `${pointed.left}px`,
                  "--top": `${pointed.top}px`,
                  "--size": `${pointed.size}px`,
                } as CSSProperties
              }
            >
              <span dir={isRTL ? "rtl" : "ltr"}>{name(days[pointed.index])}</span>
            </span>
          )}
        </div>
      )}
      <div className="activity-legend" aria-hidden="true">
        {c.less}
        <span>
          {[0, 1, 2, 3, 4].map((level) => (
            <i key={level} data-level={level} />
          ))}
        </span>
        {c.more}
      </div>
      {calendar && (
        <ul className="sr-only" aria-labelledby={`${id}-title`}>
          {weeks.months.map(({ key, month, active }) => (
            <li key={key}>
              {formats.long[month]}: {formats.number.format(active)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
