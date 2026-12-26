import { CalendarDays } from "lucide-react";
import { cloneElement, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityCalendar } from "react-activity-calendar";
import { useI18n } from "../../lib/i18n";
import { calendarBlocks, type ProfileActivityCalendarData } from "../../lib/web-profile-activity";
import { profileActivityCopy } from "./profile-activity-copy";
import "./ProfileActivityCalendar.css";

const SCALE = [0, 1, 2, 3, 4].map((level) => `var(--profile-activity-${level})`);
const THEME = { light: SCALE, dark: SCALE };

export function ProfileActivityCalendar({
  calendar,
  children,
}: {
  calendar?: ProfileActivityCalendarData | null;
  children?: ReactNode;
}) {
  return calendar ? <Calendar calendar={calendar}>{children}</Calendar> : null;
}

function Calendar({
  calendar,
  children,
}: {
  calendar: ProfileActivityCalendarData;
  children?: ReactNode;
}) {
  const { lang } = useI18n();
  const c = profileActivityCopy[lang];
  const locale = lang === "en" ? "en-US" : `${lang}-AF`;
  const formats = useMemo(() => {
    const opts = { calendar: "gregory", timeZone: "UTC" } as const;
    const month = new Intl.DateTimeFormat(locale, { ...opts, month: "short" });
    const weekday = new Intl.DateTimeFormat(locale, { ...opts, weekday: "short" });
    return {
      date: new Intl.DateTimeFormat(locale, { ...opts, dateStyle: "long" }),
      number: new Intl.NumberFormat(locale),
      months: Array.from({ length: 12 }, (_, i) => month.format(Date.UTC(2026, i, 1))),
      weekdays: Array.from({ length: 7 }, (_, i) => weekday.format(Date.UTC(2026, 0, 4 + i))),
    };
  }, [locale]);
  const data = useMemo(() => calendarBlocks(calendar), [calendar]);
  const positions = useMemo(() => new Map(data.map(({ date }, i) => [date, i])), [data]);
  const [selected, setSelected] = useState<string | null>(null);
  const chosen = positions.get(selected ?? calendar.end_date) ?? data.length - 1;
  const grid = useRef<HTMLElement>(null);
  const id = useId();
  useEffect(() => {
    const scroller = grid.current?.querySelector<HTMLElement>(
      ".react-activity-calendar__scroll-container",
    );
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  }, [calendar.end_date, lang]);

  const label = (day: (typeof data)[number]) =>
    `${formats.date.format(new Date(`${day.date}T00:00:00Z`))} · ${c.levels[day.level]}`;
  const count = calendar.days.length;
  const summary = (count === 1 ? c.day : c.days).replace("{count}", formats.number.format(count));
  if (chosen < 0) return null;
  return (
    <section className="settings-card profile-activity" aria-labelledby={`${id}-title`}>
      <div className="settings-card-body">
        <div className="profile-activity-heading">
          <span className="profile-activity-icon" aria-hidden="true">
            <CalendarDays size={19} />
          </span>
          <div>
            <h2 id={`${id}-title`}>{c.title}</h2>
            <p id={`${id}-summary`}>{summary}</p>
          </div>
        </div>
        <div
          className="profile-activity-grid"
          role="group"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-summary`}
        >
          <ActivityCalendar
            ref={grid}
            className="profile-activity-chart"
            data={data}
            blockSize={11}
            blockMargin={2}
            blockRadius={3}
            fontSize={11}
            weekStart={0}
            colorScheme="light"
            theme={THEME}
            showWeekdayLabels={["mon", "wed", "fri"]}
            showTotalCount={false}
            showColorLegend={false}
            labels={{ months: formats.months, weekdays: formats.weekdays }}
            renderBlock={(block, day) =>
              cloneElement(
                block,
                {
                  id: `${id}-${day.date}`,
                  role: "button",
                  tabIndex: day.date === data[chosen].date ? 0 : -1,
                  "aria-label": label(day),
                  "aria-pressed": day.date === data[chosen].date,
                  onClick: () => setSelected(day.date),
                  onFocus: () => setSelected(day.date),
                  onKeyDown: (event) => {
                    const key = event.key;
                    const offset = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[key];
                    if (key === "Enter" || key === " ") {
                      event.preventDefault();
                      setSelected(day.date);
                    } else if (offset !== undefined || key === "Home" || key === "End") {
                      event.preventDefault();
                      const index = positions.get(day.date) ?? chosen;
                      const next =
                        key === "Home"
                          ? 0
                          : key === "End"
                            ? data.length - 1
                            : index + (offset ?? 0);
                      const target = data[Math.max(0, Math.min(data.length - 1, next))];
                      document.getElementById(`${id}-${target.date}`)?.focus();
                    }
                  },
                },
                <title>{label(day)}</title>,
              )
            }
          />
          <div className="profile-activity-caption">
            <p className="profile-activity-date" role="status">
              {label(data[chosen])}
            </p>
            <div className="profile-activity-legend" aria-hidden="true">
              <span>{c.less}</span>
              <div className="profile-activity-swatches">
                {SCALE.map((color) => (
                  <span key={color} style={{ backgroundColor: color }} />
                ))}
              </div>
              <span>{c.more}</span>
            </div>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}
