// The parts that every form of a tally is made of, private or shared: the dialog
// with its line above Save, the amount, the two sides, the day and the note.
import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { isFineMetal, metalUnitLabel, type RecordEntry, type Side } from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { eventTime, localDateValue } from "./model";
import type { TallyWords } from "./tally-words";
import { useFocusKept } from "./use-focus-kept";
import { AmountLabel, Icon, type IconName } from "./WorkspaceUI";
import "./TallyFields.css";

/** What stands above Save. It is always there, so the buttons never move. */
export type FormLine = { text: string; alert?: boolean };

/**
 * The dialog around the form. `cover` takes the place of its content: the question
 * before deleting, or the list of customers. The form stays as it was typed and
 * comes back when the cover goes.
 */
export function TallyDialog({
  title,
  name,
  submit,
  ready,
  busy,
  touched,
  line,
  more,
  remove,
  cover,
  onSubmit,
  onBack,
  onClose,
  className = "",
  children,
}: {
  title: string;
  /** Whose tally it is, where the form has no line for it. */
  name?: string;
  submit: string;
  ready: boolean;
  busy: boolean;
  /** Something was typed, so a stray tap beside it doesn't throw it away. */
  touched: boolean;
  line: FormLine;
  /** A second thing to know before saving, for example about photos. */
  more?: string | null;
  /** The button at the start of the footer. */
  remove?: {
    label: string;
    /** The bin, unless it can come back. */
    icon?: IconName;
    /** Black, for what can come back. */
    quiet?: boolean;
    /** It asks first, in the place of the form. */
    asks?: boolean;
    onPress: () => void;
  } | null;
  cover?: (titleId: string) => ReactNode;
  onSubmit: () => void;
  /** Back on a phone, while something covers the form. */
  onBack: () => void;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const remover = useRef<HTMLButtonElement>(null);
  const covered = !!cover;
  const was = useRef(covered);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const amount = form.current?.querySelector<HTMLInputElement>(".workspace-entry-amount input");
    // Behind the last digit: 0 adds a zero, and Backspace takes one away.
    amount?.focus();
    amount?.setSelectionRange(amount.value.length, amount.value.length);
    return () => element?.close();
  }, []);
  useLayoutEffect(() => {
    if (was.current && !covered) remover.current?.focus({ preventScroll: true });
    was.current = covered;
  }, [covered]);
  useFocusKept(busy);
  const leave = () => {
    if (busy) return;
    if (covered) onBack();
    else onClose();
  };
  return (
    <dialog
      ref={dialog}
      className={`workspace-dialog tally-form ${className}`}
      data-editor="entry"
      data-keep={touched}
      aria-labelledby={covered ? `${id}-cover` : id}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      // A second Back or Escape in a row closes it without asking.
      onClose={() => {
        if (dialog.current?.open) return;
        if (busy) dialog.current?.showModal();
        else onClose();
      }}
    >
      <form
        ref={form}
        noValidate
        hidden={covered}
        aria-busy={busy}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (ready && !busy) onSubmit();
        }}
      >
        <div className="workspace-dialog-heading">
          <div>
            <h2 id={id}>{title}</h2>
            {name && (
              <p className="workspace-dialog-person">
                <bdi dir="auto">{name}</bdi>
              </p>
            )}
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={c.close}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <fieldset disabled={busy}>{children}</fieldset>
        <div className="workspace-dialog-footer tally-form-footer">
          <div className="tally-form-line" data-alert={line.alert || undefined}>
            {line.alert && <Icon name="info" />}
            <p role={line.alert ? "alert" : "status"}>
              {line.text || "\u00a0"}
              {more && <span>{more}</span>}
            </p>
          </div>
          {remove && (
            <button
              ref={remover}
              type="button"
              className="workspace-button footer-remove"
              data-quiet={remove.quiet || undefined}
              disabled={busy}
              aria-haspopup={remove.asks === false ? undefined : "dialog"}
              onClick={remove.onPress}
            >
              <Icon name={remove.icon ?? "trash"} />
              {remove.label}
            </button>
          )}
          <button
            type="button"
            className="workspace-button footer-close"
            disabled={busy}
            onClick={onClose}
          >
            {c.close}
          </button>
          <button type="submit" className="workspace-button primary" disabled={!ready || busy}>
            {busy && <span className="workspace-spinner" aria-hidden="true" />}
            {submit}
          </button>
        </div>
      </form>
      {cover?.(`${id}-cover`)}
    </dialog>
  );
}

/** The word of a field, and what stood there before. The line is always there, so
 *  nothing moves when the second part appears. */
export function FieldLabel({ children, was }: { children: ReactNode; was?: string | null }) {
  return (
    <span className="tally-form-label">
      <span>{children}</span>
      {was && <small>{was}</small>}
    </span>
  );
}

export function AmountField({
  label,
  currency,
  named,
  value,
  onChange,
  was,
  words,
}: {
  label: string;
  currency: string;
  /** The currency has its own field below. */
  named?: boolean;
  value: string;
  onChange: (value: string) => void;
  was?: number | null;
  words: TallyWords;
}) {
  const unit = metalUnitLabel(currency, words.lang);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="tally-form-amount">
      <label className="workspace-entry-amount">
        <FieldLabel
          was={was == null ? null : words.edit("was", { value: words.amount(was, currency) })}
        >
          <AmountLabel currency={named && !isFineMetal(currency) ? undefined : unit}>
            {label}
          </AmountLabel>
        </FieldLabel>
        <input
          ref={input}
          inputMode="decimal"
          dir="ltr"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="0.00"
          maxLength={16}
          autoComplete="off"
        />
      </label>
      {value && (
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={words.edit("clearAmount")}
          title={words.edit("clearAmount")}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

/** Received at the left and gave at the right, in every language. */
export function SideTiles({
  value,
  onChange,
  was,
  locked,
  words,
}: {
  value: Side;
  onChange: (side: Side) => void;
  /** The side it had, once another one is chosen. */
  was?: Side | null;
  locked?: boolean;
  words: TallyWords;
}) {
  const id = useId();
  return (
    <div className="tally-form-side" role="group" aria-labelledby={id}>
      <span id={id}>
        <FieldLabel was={was ? words.edit("was", { value: words.side(was) }) : null}>
          {words.edit("side")}
        </FieldLabel>
      </span>
      <div className="workspace-direction-toggle">
        {(["received", "gave"] as const).map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={value === side}
            disabled={locked}
            className={value === side ? side : ""}
            onClick={() => onChange(side)}
          >
            <Icon name={side === "gave" ? "up" : "down"} />
            {words.side(side)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function DayField({
  date,
  time,
  onDate,
  onTime,
  was,
  words,
  disabled,
}: {
  date: string;
  time: string;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
  /** When it was before, once another day or time is chosen. */
  was?: number | null;
  words: TallyWords;
  disabled?: boolean;
}) {
  const c = workspaceCopy[words.lang];
  return (
    <div className="workspace-entry-date tally-form-day" data-was={was != null || undefined}>
      <DateField
        label={c.date}
        required
        disabled={disabled}
        min="1970-01-01"
        max={localDateValue()}
        value={date}
        onChange={onDate}
      />
      <label>
        <span>{c.time}</span>
        <input
          type="time"
          dir="ltr"
          required
          disabled={disabled}
          value={time}
          onChange={(event) => onTime(event.target.value)}
        />
      </label>
      {was != null && (
        <small>
          {words.edit("was", {
            value: date === localDateValue(was) ? eventTime(was, words.lang) : words.date(was),
          })}
        </small>
      )}
    </div>
  );
}

export function NoteField({
  value,
  onChange,
  was,
  words,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The note before, once it differs. "" was no note. */
  was?: string | null;
  words: TallyWords;
}) {
  return (
    <label>
      <FieldLabel
        was={was == null ? null : words.edit("was", { value: was || words.edit("nothing") })}
      >
        {words.edit("note")}
      </FieldLabel>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        maxLength={500}
        dir="auto"
      />
    </label>
  );
}

/** Which amount and side a tally has, as the form counts it. */
export const termsOf = (entry: Pick<RecordEntry, "type">, minor: number) => ({
  minor,
  side: entry.type === "debt" ? ("gave" as const) : ("received" as const),
});
