import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { localDigits } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { maskTypedDate, typedDate, typedDateIsWhole } from "../../lib/mobile-domain";
import { saveCalendar, useCalendar } from "../../lib/web-calendar";
import {
  clampDate,
  dateMonth,
  dateText,
  isDate,
  readTypedDate,
  shiftDate,
  shiftMonth,
  type DateLimits,
  type DateProblem,
} from "./date-field-model";
import { MenuSheet, usePanel } from "./MenuSheet";
import { workspaceCopy } from "./copy";
import { localDateValue } from "./model";
import "./DateField.css";

export const dateFieldCopy = {
  en: {
    open: "Choose from the calendar",
    calendar: "Calendar",
    jalali: "Shamsi",
    gregorian: "Gregorian",
    previous: "Previous month",
    next: "Next month",
    today: "Today",
    example: (date: string) => `For example ${date}`,
    invalid: (date: string) => `There is no such date. Write it like ${date}.`,
    early: (date: string) => `The earliest date here is ${date}.`,
    late: (date: string) => `The latest date here is ${date}.`,
    weekdays: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
  },
  fa: {
    open: "انتخاب از تقویم",
    calendar: "تقویم",
    jalali: "شمسی",
    gregorian: "میلادی",
    previous: "ماه گذشته",
    next: "ماه آینده",
    today: "امروز",
    example: (date: string) => `مثلاً ${date}`,
    invalid: (date: string) => `چنین تاریخی نیست. این‌طور بنویسید: ${date}`,
    early: (date: string) => `اولین تاریخ ممکن در اینجا ${date} است.`,
    late: (date: string) => `آخرین تاریخ ممکن در اینجا ${date} است.`,
    weekdays: ["ی", "د", "س", "چ", "پ", "ج", "ش"],
  },
  ps: {
    open: "له کلیز څخه ټاکل",
    calendar: "کلیز",
    jalali: "لمریز",
    gregorian: "میلادي",
    previous: "تېره میاشت",
    next: "راتلونکې میاشت",
    today: "نن",
    example: (date: string) => `د بېلګې په توګه ${date}`,
    invalid: (date: string) => `داسې نېټه نشته. داسې یې ولیکئ: ${date}`,
    early: (date: string) => `دلته تر ټولو لومړۍ نېټه ${date} ده.`,
    late: (date: string) => `دلته تر ټولو وروستۍ نېټه ${date} ده.`,
    weekdays: ["ی", "د", "س", "چ", "پ", "ج", "ش"],
  },
};

// A date in numbers keeps its order inside Dari and Pashto text.
const isolated = (text: string) => `\u2066${text}\u2069`;

type DateFieldProps = {
  label: string;
  /** "2026-12-27", or nothing while there is no date. */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  /** Otherwise the field may be emptied. */
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
};

const limitsOf = ({ min = "1900-01-01", max = "9999-12-31" }: DateFieldProps) => ({ min, max });

// The date in numbers, like 1405/10/06. Below it is the same day in the other
// calendar, because the lists of the web app are Gregorian. While the text is
// not a date, the form gets an empty one, as from a browser's own field.
function TypedDate({ children, ...props }: DateFieldProps & { children?: ReactNode }) {
  const { label, value, onChange, required, disabled, autoFocus } = props;
  const { lang } = useI18n();
  const c = dateFieldCopy[lang];
  const calendar = useCalendar(lang);
  const limits = limitsOf(props);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const clicked = useRef(false);
  const last = useRef(value);
  const sent = useRef<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<DateProblem | null>(null);
  const numbers = (day: string) =>
    localDigits(typedDate(new Date(day + "T12:00:00").getTime(), calendar), lang);
  const shown = typed === null ? (isDate(value) ? numbers(value) : "") : localDigits(typed, lang);
  const example = isolated(numbers(localDateValue()));

  useEffect(() => {
    if (!value) return;
    last.current = value;
    // 1405/9/1 is a date already, but the next key may make it 1405/9/12.
    if (value === sent.current) return;
    setTyped(null);
    setProblem(null);
  }, [value, calendar]);
  useEffect(() => {
    // Native forms wait for a real date too.
    input.current?.setCustomValidity(typed && !value ? c.invalid(example) : "");
  }, [typed, value, c, example]);
  useLayoutEffect(() => {
    // Slashes come and go while someone corrects a digit in the middle.
    const digits = caret.current;
    caret.current = null;
    if (digits === null || document.activeElement !== input.current) return;
    let at = 0;
    for (let seen = 0; at < shown.length && seen < digits; at++) if (shown[at] !== "/") seen++;
    input.current?.setSelectionRange(at, at);
  });

  function choose(text: string): boolean {
    const read = readTypedDate(text, limits);
    if ("problem" in read) {
      setProblem(read.problem);
      return false;
    }
    setTyped(null);
    setProblem(null);
    if (read.value !== value) onChange(read.value);
    return true;
  }
  const limit = problem === "early" ? limits.min : limits.max;
  const message =
    problem === "invalid"
      ? c.invalid(example)
      : problem
        ? c[problem](isolated(numbers(limit)))
        : null;
  return (
    <div className="date-field">
      <div className="date-field-box">
        <label>
          {label}
          <input
            ref={input}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            maxLength={10}
            required={required}
            disabled={disabled}
            autoFocus={autoFocus}
            aria-invalid={problem ? true : undefined}
            aria-describedby={id}
            value={shown}
            onFocus={(event) => {
              clicked.current = true;
              event.currentTarget.select();
            }}
            onClick={(event) => {
              // The first click would put the caret in the middle instead.
              const field = event.currentTarget;
              if (clicked.current && field.selectionStart === field.selectionEnd) field.select();
              clicked.current = false;
            }}
            onChange={(event) => {
              const field = event.currentTarget;
              const text = maskTypedDate(field.value);
              const at = field.selectionStart ?? field.value.length;
              if (at < field.value.length)
                caret.current = field.value.slice(0, at).replace(/[^\d۰-۹٠-٩]/g, "").length;
              setTyped(text);
              setProblem(null);
              if (typedDateIsWhole(text) && choose(text)) return;
              const read = readTypedDate(text, limits);
              const next = "value" in read ? read.value : "";
              // The calendar may still pick the last day this text named.
              sent.current = next || null;
              if (next !== value) onChange(next);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && typed && !choose(typed)) event.preventDefault();
            }}
            onBlur={() => {
              if (typed) choose(typed);
              else if (typed === "") {
                setTyped(null);
                if (required && last.current !== value) onChange(last.current);
              }
            }}
          />
        </label>
        {children}
      </div>
      <small
        id={id}
        className={message ? "date-field-problem" : undefined}
        role={message ? "alert" : undefined}
      >
        {message ??
          (dateText(value, lang, calendar === "jalali" ? "gregorian" : "jalali") ||
            c.example(example))}
      </small>
    </div>
  );
}

const KEYS: Record<string, number> = { ArrowUp: -7, ArrowDown: 7 };

function DateMonth({
  value,
  limits,
  onPick,
}: {
  value: string;
  limits: DateLimits;
  onPick: (value: string) => void;
}) {
  const { lang, isRTL } = useI18n();
  const c = dateFieldCopy[lang];
  const calendar = useCalendar(lang);
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const today = localDateValue();
  // The day the arrow keys are on. Its month is the one shown.
  const [day, setDay] = useState(() => clampDate(isDate(value) ? value : today, limits));
  useEffect(() => {
    if (isDate(value)) setDay(value);
  }, [value]);
  useLayoutEffect(() => {
    if (moved.current) grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
    moved.current = false;
  }, [day]);
  const month = dateMonth(day, lang, calendar);
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const beside = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const days = beside ? (isRTL ? -beside : beside) : KEYS[event.key];
    const months = { PageUp: -1, PageDown: 1 }[event.key] as -1 | 1 | undefined;
    if (!days && !months) return;
    event.preventDefault();
    // Otherwise the menu around it steps through its buttons.
    event.stopPropagation();
    const next = clampDate(
      months ? shiftMonth(day, months, calendar) : shiftDate(day, days!),
      limits,
    );
    moved.current = next !== day;
    setDay(next);
  }
  const turn = (direction: -1 | 1) =>
    setDay(clampDate(shiftMonth(day, direction, calendar), limits));
  return (
    <div className="date-month">
      <div className="date-month-heading">
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={c.previous}
          title={c.previous}
          disabled={month.first <= limits.min}
          onClick={() => turn(-1)}
        >
          <ChevronLeft />
        </button>
        <strong aria-live="polite">{month.title}</strong>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={c.next}
          title={c.next}
          disabled={month.last >= limits.max}
          onClick={() => turn(1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div ref={grid} className="date-grid" role="group" aria-label={month.title} onKeyDown={move}>
        {month.weekdays.map((weekday) => (
          <span key={weekday} aria-hidden="true">
            {c.weekdays[weekday]}
          </span>
        ))}
        {month.weeks.flat().map((cell, index) =>
          cell ? (
            <button
              type="button"
              key={cell.value}
              tabIndex={cell.value === day ? 0 : -1}
              disabled={cell.value < limits.min || cell.value > limits.max}
              aria-label={dateText(cell.value, lang, calendar)}
              aria-pressed={cell.value === value}
              aria-current={cell.value === today ? "date" : undefined}
              onClick={() => onPick(cell.value)}
            >
              {localDigits(cell.day, lang)}
            </button>
          ) : (
            <i key={index} aria-hidden="true" />
          ),
        )}
      </div>
      <div className="date-month-foot">
        <div className="workspace-segments" role="group" aria-label={c.calendar}>
          {(["jalali", "gregorian"] as const).map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={item === calendar}
              onClick={() => saveCalendar(item)}
            >
              {c[item]}
            </button>
          ))}
        </div>
        {today >= limits.min && today <= limits.max && (
          <button type="button" className="workspace-button" onClick={() => onPick(today)}>
            {c.today}
          </button>
        )}
      </div>
    </div>
  );
}

// On a phone the month covers the lower half, so the numbers stay in the form.
const startAtDay = (event: Event) => {
  const day = (event.target as HTMLElement).querySelector<HTMLElement>(".date-grid [tabindex='0']");
  if (!day) return;
  event.preventDefault();
  day.focus();
};

/** A date in the user's calendar, to type or to pick from a month. */
export function DateField(props: DateFieldProps) {
  const { lang, isRTL } = useI18n();
  const c = dateFieldCopy[lang];
  const panel = usePanel();
  return (
    <TypedDate {...props}>
      <MenuSheet
        label={c.open}
        panel={panel}
        className="date-panel"
        // The button is at the right end of the numbers in every language.
        align={isRTL ? "start" : "end"}
        onOpenAutoFocus={startAtDay}
        trigger={
          <Popover.Trigger asChild>
            <button
              type="button"
              ref={panel.button}
              className="date-field-open"
              disabled={props.disabled}
              aria-label={`${props.label} · ${c.open}`}
              title={c.open}
            >
              <CalendarDays />
            </button>
          </Popover.Trigger>
        }
      >
        <DateMonth
          value={props.value}
          limits={limitsOf(props)}
          onPick={(value) => {
            props.onChange(value);
            panel.dismiss();
          }}
        />
      </MenuSheet>
    </TypedDate>
  );
}

/** A date and a time beside it, as one "2026-12-27T14:30". */
export function DateTimeField({ value, onChange, ...props }: Omit<DateFieldProps, "label">) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const [date = "", time = ""] = value.split("T");
  return (
    <div className="workspace-entry-date">
      <DateField
        {...props}
        label={c.date}
        value={date}
        onChange={(next) => onChange(`${next}T${time}`)}
      />
      <label>
        {c.time}
        <input
          type="time"
          dir="ltr"
          required={props.required}
          disabled={props.disabled}
          value={time}
          onChange={(event) => onChange(`${date}T${event.target.value}`)}
        />
      </label>
    </div>
  );
}

/** A button that names the open day, with the same field and month inside. */
export function DateButton({ text, ...props }: DateFieldProps & { text: ReactNode }) {
  const panel = usePanel();
  return (
    <MenuSheet
      label={props.label}
      panel={panel}
      className="date-panel"
      align="start"
      onOpenAutoFocus={startAtDay}
      trigger={
        <Popover.Trigger asChild>
          <button
            type="button"
            ref={panel.button}
            className="workspace-button date-button"
            disabled={props.disabled}
          >
            <CalendarDays aria-hidden="true" />
            <span>{text}</span>
          </button>
        </Popover.Trigger>
      }
    >
      <TypedDate {...props} />
      <DateMonth
        value={props.value}
        limits={limitsOf(props)}
        onPick={(value) => {
          props.onChange(value);
          panel.dismiss();
        }}
      />
    </MenuSheet>
  );
}
