import { ChevronDown } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  AFGHAN_MONTHS,
  AFGHAN_MONTHS_LATIN,
  AFGHAN_MONTHS_PS,
  calendarMonthDays,
  hawalaCopy,
  toJalali,
  type HawalaCalendar,
} from "../../lib/mobile-domain";
import { localDateValue } from "./model";
import { validHawalaDay } from "./hawala-journal-model";

const dateParts = {
  en: ["Year", "Month", "Day"],
  fa: ["سال", "ماه", "روز"],
  ps: ["کال", "میاشت", "ورځ"],
};

// The 28th of March, April, …, February lands inside the corresponding
// Afghan month. The shared calendar supplies its real days, including leap
// years. Always return a local business date, never a UTC timestamp.
export function shamsiDays(year: number, month: number) {
  const anchor = new Date(year + 621, month + 1, 28, 12).getTime();
  const day = toJalali(anchor);
  if (day.jy !== year || day.jm !== month) throw new RangeError("Invalid Shamsi month");
  return calendarMonthDays(anchor, "jalali").map(localDateValue);
}

export function HawalaCalendarChoice({
  value,
  onChange,
}: {
  value: HawalaCalendar;
  onChange: (calendar: HawalaCalendar) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  return (
    <div className="hawala-calendar-choice">
      <span>{t.calendar}</span>
      <div className="workspace-segments" role="group" aria-label={t.calendar}>
        {(["shamsi", "miladi"] as const).map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={value === item}
            onClick={() => onChange(item)}
          >
            {t[item]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function HawalaDateField({
  label,
  calendar,
  value,
  onChange,
  today,
}: {
  label: string;
  calendar: HawalaCalendar;
  value: string;
  onChange: (value: string) => void;
  today: string;
}) {
  const { lang } = useI18n();
  const min = "1970-01-01";
  if (calendar === "miladi")
    return (
      <label>
        {label}
        <input
          dir="ltr"
          required
          type="date"
          min={min}
          max={today}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    );
  const parts = dateParts[lang];
  const months =
    lang === "fa" ? AFGHAN_MONTHS : lang === "ps" ? AFGHAN_MONTHS_PS : AFGHAN_MONTHS_LATIN;
  const asShamsi = (date: string) => toJalali(new Date(date + "T12:00:00").getTime());
  const start = asShamsi(min),
    end = asShamsi(today);
  const { jy, jm, jd } = asShamsi(validHawalaDay(value, today) ? value : today);
  const days = shamsiDays(jy, jm);
  const firstMonth = (year: number) => (year === start.jy ? start.jm : 1);
  const lastMonth = (year: number) => (year === end.jy ? end.jm : 12);
  function update(year: number, month: number) {
    const dates = shamsiDays(year, Math.min(lastMonth(year), Math.max(firstMonth(year), month)));
    const next = dates[Math.min(dates.length, jd) - 1];
    onChange(next > today ? today : next < min ? min : next);
  }
  return (
    <div role="group" className="hawala-date-field" aria-label={label}>
      <span>{label}</span>
      <div className="hawala-date-parts" dir="ltr">
        <div className="hawala-date-part">
          <select
            aria-label={label + " · " + parts[0]}
            value={jy}
            onChange={(e) => update(Number(e.target.value), jm)}
          >
            {Array.from({ length: end.jy - start.jy + 1 }, (_, i) => end.jy - i).map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </div>
        <div className="hawala-date-part" dir={lang === "en" ? "ltr" : "rtl"}>
          <select
            aria-label={label + " · " + parts[1]}
            value={jm}
            onChange={(e) => update(jy, Number(e.target.value))}
          >
            {months.map((name, i) => (
              <option
                key={name}
                value={i + 1}
                disabled={i + 1 < firstMonth(jy) || i + 1 > lastMonth(jy)}
              >
                {name}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </div>
        <div className="hawala-date-part">
          <select
            aria-label={label + " · " + parts[2]}
            value={jd}
            onChange={(e) => onChange(days[Number(e.target.value) - 1])}
          >
            {days.map((date, i) => (
              <option key={date} value={i + 1} disabled={date < min || date > today}>
                {i + 1}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
