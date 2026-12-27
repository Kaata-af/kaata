import { QuestionStep } from "./QuestionStep";
import { deleteCountQuestion, deleteExchangeQuestion } from "./book-questions";
import { useTallyWords } from "./tally-words";
import { ArrowUpDown, Check } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import {
  cashCopy,
  cashDayId,
  previewCount,
  sameCountBasis,
  transactionTime,
  transferCopy,
  type CashDay,
  type CashRecord,
} from "../../lib/mobile-domain";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { cashChange } from "../../lib/web-cashbook";
import type { WebLedger } from "../../lib/web-ledger";
import { saveCash } from "../../lib/web-record-saves";
import { validTransactionDate } from "../../lib/web-transactions";
import { webCashCopy } from "./cashbook-copy";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { amountInput, asciiDigits, minorUnits, money, quoteRate } from "./model";
import { AmountRate } from "./RateSuggestion";
import { transactionsCopy } from "./transactions-copy";
import { notKept } from "./unsent-copy";
import { Icon } from "./WorkspaceUI";

type Exchange = Extract<CashRecord, { kind: "exchange" }>;
type Count = Extract<CashRecord, { kind: "day" }>;
export type CashbookAction =
  | { kind: "exchange"; previous?: Exchange; void?: boolean; canVoid?: boolean }
  | { kind: "count"; previous?: Count; field: "opening" | "counted" };

function inputText(minor: number | null | undefined) {
  return minor == null ? "" : String(minor / 100);
}

function positive(value: string) {
  const text = amountInput(value);
  return text ? Number(minorUnits(text)) : null;
}

// Blank means "not counted". A typed zero is a real count of an empty drawer.
function countValue(value: string) {
  if (!value.trim()) return null;
  if (/^(?:0+(?:[.,٫]0{0,2})?|[.,٫]0{1,2})$/.test(asciiDigits(value.trim()))) return 0;
  return positive(value) ?? undefined;
}

export function CashbookEditor({
  action,
  day: latest,
  currency: shown,
  current,
  canWrite = true,
  enabled,
  session,
  ledger,
  onClose,
  onSaved,
  onConflict,
  onDenied,
}: {
  action: CashbookAction;
  day: CashDay;
  current?: CashRecord | null;
  canWrite?: boolean;
  currency: string;
  enabled: readonly string[];
  session: WebSession;
  ledger: WebLedger;
  onClose: () => void;
  onSaved: (saved: CashRecord, sent: boolean, removed: boolean) => void;
  onConflict: () => void;
  onDenied: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const words = useTallyWords();
  const [day] = useState(latest);
  const [currency] = useState(shown);
  const cash = cashCopy[lang];
  const t = webCashCopy[lang];
  const exchange = action.kind === "exchange" ? action.previous : undefined;
  const [voiding, setVoiding] = useState(action.kind === "exchange" && !!action.void);
  const count = action.kind === "count" ? action.previous : undefined;
  const [first] = useState(() => {
    const from = enabled.includes(currency) ? currency : (enabled[0] ?? "");
    return {
      from: { currency: exchange?.from_currency ?? from, amount: inputText(exchange?.from_minor) },
      to: {
        currency: exchange?.to_currency ?? enabled.find((code) => code !== from) ?? "",
        amount: inputText(exchange?.to_minor),
      },
    };
  });
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const [date, setDate] = useState(exchange?.date ?? day.date);
  const [note, setNote] = useState(exchange?.note ?? "");
  const [opening, setOpening] = useState(inputText(count?.opening_minor));
  const [counted, setCounted] = useState(inputText(count?.counted_minor));
  const [error, setError] = useState("");
  const [conflict, setStale] = useState(false);
  const changed = (
    (current !== undefined && current?.mutation_id !== action.previous?.mutation_id) ||
    (action.kind === "count" && (shown !== currency || !sameCountBasis(day, latest)))
  );
  // A lost answer may still have been saved. Send exactly the same record again.
  const [retry, setRetry] = useState<CashRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const titleID = useId();
  const stale = conflict || (!retry && changed);
  const editable = canWrite && !busy && !retry && !stale;
  const question = exchange ? deleteExchangeQuestion(exchange)
    : count?.counted_minor != null ? deleteCountQuestion(count.counted_minor, currency, day.date) : null;
  const canDelete = action.kind === "exchange" ? action.canVoid : count?.counted_minor != null;
  const permitted = canWrite && (!voiding || !!canDelete);
  function keep() {
    if (busy) return;
    if (retry || (action.kind === "exchange" && action.void)) return onClose();
    setVoiding(false);
    setError("");
  }
  const choices = [...new Set([first.from.currency, first.to.currency, ...enabled])].filter(
    Boolean,
  );
  const sent = Number(amountInput(from.amount));
  const received = Number(amountInput(to.amount));
  const rate = quoteRate(from.currency, sent, to.currency, received);
  const openingMinor = countValue(opening);
  const countedMinor = countValue(counted);
  const preview = previewCount(day, openingMinor ?? null, countedMinor ?? null);
  const dayLabel = (value: string) => formatBillDate(transactionTime(value), lang, "gregorian");
  const amount = (value: bigint, code = currency) => (
    <bdi dir="ltr">
      {value < 0n && "−"}
      {money(value)} {code}
    </bdi>
  );
  const title =
    action.kind === "count"
      ? cash.count
        : exchange
          ? t.editExchange
          : cash.exchange;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      request.current?.abort();
      node.close();
    };
  }, []);

  function draft(): CashRecord | string {
    if (voiding && exchange) return cashChange({ ...exchange, voided: true }, exchange.id, current?.revision ?? exchange.revision);
    if (action.kind === "count") {
      if (openingMinor === undefined || (!voiding && countedMinor === undefined)) return cash.invalid;
      return cashChange(
        { kind: "day", opening_minor: openingMinor, counted_minor: voiding ? null : countedMinor ?? null },
        cashDayId(currency, day.date),
        current?.revision ?? count?.revision,
      );
    }
    if (!validTransactionDate(date)) return transactionsCopy[lang].invalidDate;
    if (from.currency === to.currency) return t.sameCurrency;
    const from_minor = positive(from.amount);
    const to_minor = positive(to.amount);
    if (from_minor === null || to_minor === null) return cash.exchangeInvalid;
    const record = cashChange(
      {
        kind: "exchange",
        date,
        from_currency: from.currency,
        to_currency: to.currency,
        from_minor,
        to_minor,
        note: note.trim(),
        voided: false,
      },
      exchange?.id,
      current?.revision ?? exchange?.revision,
    );
    // The server reads at most 2 KB. Persian text takes two bytes a letter.
    return new TextEncoder().encode(JSON.stringify(record)).length > 1900 ? t.shortenNote : record;
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (request.current || stale || !permitted) return;
    if (!voiding && !retry && count?.counted_minor != null && countedMinor === null) {
      setVoiding(true);
      return;
    }
    setError("");
    let change;
    try {
      change = retry ?? draft();
    } catch {
      return setError(cash.invalid);
    }
    if (typeof change === "string") return setError(change);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const place = { session, ledger, signal: controller.signal };
      const saved = await saveCash(place, change, action.previous);
      if (!controller.signal.aborted) onSaved(saved, saved.revision > change.revision, voiding);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof WebApiError ? cause.status : 0;
      const unkept = notKept(cause, lang);
      if (unkept) setError(unkept);
      else if (status === 409) {
        setRetry(null);
        setStale(true);
        setError(t.conflict);
        onConflict();
      } else if (status >= 400 && status < 500) {
        setRetry(null);
        setError(t.failed);
        if (status === 401 || status === 403) onDenied();
      } else {
        setRetry(change);
        setError(t.retry);
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function exchangeField(
    label: string,
    value: typeof from,
    other: typeof from,
    change: (next: typeof from) => void,
    focus = false,
  ) {
    return (
      <label>
        {label}
        <div className="workspace-joined">
          <input
            autoFocus={focus}
            required
            dir="ltr"
            inputMode="decimal"
            maxLength={24}
            placeholder="0.00"
            value={value.amount}
            onChange={(event) => change({ ...value, amount: asciiDigits(event.target.value) })}
          />
          <SelectField
            dir="ltr"
            aria-label={label + " · " + c.currency}
            disabled={!editable}
            value={value.currency}
            onValueChange={(code) => {
              if (code !== value.currency) change({ currency: code, amount: "" });
            }}
            options={choices
              .filter((code) => code !== other.currency)
              .map((code) => ({ value: code, label: code }))}
          />
        </div>
      </label>
    );
  }

  function countField(
    label: string,
    hint: string,
    value: string,
    change: (value: string) => void,
    focus: boolean,
  ) {
    return (
      <label>
        {label}
        <input
          autoFocus={focus}
          dir="ltr"
          inputMode="decimal"
          maxLength={24}
          placeholder="0.00"
          value={value}
          aria-invalid={countValue(value) === undefined}
          onChange={(event) => change(asciiDigits(event.target.value))}
        />
        <small>{hint}</small>
      </label>
    );
  }

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog cash-dialog"
      aria-labelledby={titleID}
      onCancel={(event) => {
        event.preventDefault();
        if (!request.current) voiding ? keep() : onClose();
      }}
    >
      {voiding && question ? (
        <QuestionStep
          question={question}
          words={words}
          titleId={titleID}
          busy={busy}
          error={stale ? t.conflict : !permitted ? c.forbidden : error}
          onKeep={keep}
          onConfirm={() => void submit()}
          disabled={stale || !permitted || (!!count && openingMinor === undefined)}
        />
      ) : (
      <form onSubmit={(event) => void submit(event)}>
        <div className="workspace-dialog-heading">
          <div>
            <h2 id={titleID}>{title}</h2>
            {action.kind === "count" && (
              <p className="workspace-dialog-person">
                <bdi>{dayLabel(day.date)}</bdi> · <bdi dir="ltr">{currency}</bdi>
              </p>
            )}
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={c.close}
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {action.kind === "exchange" ? (
          <fieldset disabled={!editable}>
            <p className="workspace-dialog-description">{cash.exchangeHelp}</p>
            {exchangeField(cash.exchangeGiven, from, to, setFrom, !exchange)}
            <button
              type="button"
              className="workspace-button cash-exchange-swap"
              onClick={() => {
                setFrom(to);
                setTo(from);
              }}
            >
              <ArrowUpDown aria-hidden="true" />
              {cash.exchangeSwap}
            </button>
            {exchangeField(cash.exchangeReceived, to, from, setTo)}
            <AmountRate
              from={{ currency: from.currency, minor: Math.round(sent * 100) }}
              to={{ currency: to.currency, minor: Math.round(received * 100) }}
              onChange={(side, amount) =>
                side === "from" ? setFrom({ ...from, amount }) : setTo({ ...to, amount })
              }
            />
            {rate && (
              <p className="cash-exchange-rate" role="status">
                {transferCopy[lang].rate} <bdi dir="ltr">{rate}</bdi>
              </p>
            )}
            <DateField label={c.date} required value={date} onChange={setDate} />
            <label>
              {c.note}
              <textarea
                dir="auto"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </fieldset>
        ) : (
          <fieldset disabled={!editable}>
            {countField(
              cash.opening,
              day.carry !== null && day.carriedFrom
                ? t.carried
                    .replace("{amount}", money(day.carry) + " " + currency)
                    .replace("{date}", dayLabel(day.carriedFrom))
                : cash.noOpening,
              opening,
              setOpening,
              action.kind === "count" && action.field === "opening",
            )}
            {countField(
              cash.counted,
              cash.countedHint,
              counted,
              setCounted,
              action.kind === "count" && action.field === "counted",
            )}
            <dl className="cash-preview" aria-live="polite">
              {preview.expected !== null && (
                <div>
                  <dt>{cash.expected}</dt>
                  <dd>{amount(preview.expected)}</dd>
                </div>
              )}
              {preview.difference !== null && (
                <div data-difference={preview.difference !== 0n || undefined}>
                  <dt>
                    {preview.difference === 0n
                      ? cash.exact
                      : preview.difference < 0n
                        ? cash.short
                        : cash.over}
                  </dt>
                  <dd>
                    {preview.difference === 0n ? (
                      <Check aria-hidden="true" />
                    ) : (
                      amount(preview.difference < 0n ? -preview.difference : preview.difference)
                    )}
                  </dd>
                </div>
              )}
              {preview.inferred !== null && preview.inferred >= 0n && (
                <div>
                  <dt>{cash.reverse}</dt>
                  <dd>
                    {amount(preview.inferred)}
                    <button
                      type="button"
                      className="workspace-button small"
                      onClick={() => setOpening(money(preview.inferred!).replaceAll(",", ""))}
                    >
                      {cash.useOpening}
                    </button>
                  </dd>
                </div>
              )}
            </dl>
          </fieldset>
        )}
        {(stale || !canWrite || error) && (
          <p className="workspace-form-error" role="alert">
            {stale ? t.conflict : !canWrite ? c.forbidden : error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          {canDelete && (
            <button
              type="button"
              className="workspace-button footer-remove"
              disabled={!editable || (!!count && openingMinor === undefined)}
              onClick={() => { setError(""); setVoiding(true); }}
            >
              <Icon name="trash" />{words.edit("delete")}
            </button>
          )}
          <button
            key="cancel"
            type="button"
            className="workspace-button"
            disabled={busy}
            onClick={onClose}
          >
            {stale ? c.close : c.cancel}
          </button>
          {!stale && (
            <button
              type="submit"
              className="workspace-button primary"
              disabled={busy || !canWrite}
            >
              {busy ? c.saving : retry ? c.retry : c.save}
            </button>
          )}
        </div>
      </form>
      )}
    </dialog>
  );
}
