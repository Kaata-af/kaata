import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerContact } from "./CustomerNumber";
import { isMetal, metalUnitLabel, transactionTime, transferCopy, transferSides } from "../../lib/mobile-domain";
import { balanceMap } from "../../lib/web-balances";
import { loadWebCreditPolicies } from "../../lib/web-credit";
import {
  createWebTransfer,
  hasPendingWebWrite,
  WebLedgerError,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import {
  isTransferAccount,
  reviewWebBalanceExchange,
  reviewWebTransfer,
  transferOverLimit,
  type WebTransferReview,
} from "../../lib/web-transfer";
import { waitsForLimit } from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import { creditCopy } from "./CreditPanel";
import { DateField } from "./DateField";
import {
  amountInput,
  defaultPersonEntryCurrency,
  entryTimestamp,
  localDateValue,
  money,
  peopleInView,
  quoteRate,
} from "./model";
import type { TransferStart } from "./use-private-tallies";
import { mutationError } from "./WorkspaceModal";
import { AmountRate } from "./RateSuggestion";
import { AmountLabel, Icon } from "./WorkspaceUI";
import "./TransferDialog.css";

type Side = "from" | "to";

export function TransferDialog({
  ledger,
  initialFrom,
  start,
  conversion = false,
  canWrite,
  onRefresh,
  onClose,
}: {
  ledger: WebLedger;
  initialFrom: WebPerson | null;
  /** The same transfer once more, or its way back. Nothing is saved until it is confirmed. */
  start?: TransferStart;
  conversion?: boolean;
  canWrite: boolean;
  onRefresh: () => Promise<void>;
  /** `waits`: a strict credit limit has to be checked first. */
  onClose: (saved: boolean, waits?: boolean) => void;
}) {
  const { lang } = useI18n();
  const showNumbers = webCustomerNumbersAvailable(ledger);
  const c = workspaceCopy[lang];
  const t = transferCopy[lang];
  const currencies = conversion
    ? ledger.enabled_currencies.filter((currency) => !isMetal(currency))
    : ledger.enabled_currencies;
  const defaultCurrency = currencies.includes(ledger.default_entry_currency)
    ? ledger.default_entry_currency
    : (currencies[0] ?? "");
  function currencyFor(person: WebPerson) {
    const preferred = defaultPersonEntryCurrency(ledger, person);
    return currencies.includes(preferred) ? preferred : defaultCurrency;
  }
  const originalBalances = useMemo(
    () =>
      conversion && initialFrom
        ? balanceMap(ledger.entries, ledger.people).get(initialFrom.relationship_id)
        : undefined,
    [conversion, initialFrom, ledger.entries, ledger.people],
  );
  const preferredCurrency = initialFrom ? currencyFor(initialFrom) : defaultCurrency;
  const originalCurrency =
    conversion && !originalBalances?.get(preferredCurrency)
      ? (currencies.find((code) => originalBalances?.get(code)) ?? preferredCurrency)
      : preferredCurrency;
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const reviewedAt = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [openedAt] = useState(Date.now);
  const [date, setDate] = useState(() => localDateValue(openedAt));
  const [note, setNote] = useState("");
  const [review, setReview] = useState<WebTransferReview | null>(null);
  const [credit, setCredit] = useState<"loading" | "ok" | "over" | "unavailable">("loading");
  const [picking, setPicking] = useState<Side | null>(null);
  const [query, setQuery] = useState("");
  // A currency that is off now, or an account that is shared now, has to be chosen again.
  const again = (side: "from" | "to") => {
    const { id, currency, amount } = start![side];
    return currencies.includes(currency)
      ? { id, currency, amount: side === "to" && start!.from.currency === currency ? "" : amount }
      : { id, currency: defaultCurrency, amount: "" };
  };
  const [from, setFrom] = useState(() => start ? again("from") : ({
    id: initialFrom?.relationship_id ?? "",
    currency: originalCurrency,
    amount: "",
  }));
  const [to, setTo] = useState(() => start ? again("to") : ({
    id: conversion ? (initialFrom?.relationship_id ?? "") : "",
    currency: conversion
      ? (currencies.find((code) => code !== originalCurrency) ?? "")
      : defaultCurrency,
    amount: "",
  }));
  const accounts = useMemo(() => ledger.people.filter(isTransferAccount), [ledger.people]);
  const source = accounts.find((row) => row.relationship_id === from.id);
  const destination = accounts.find((row) => row.relationship_id === to.id);
  const excluded = picking === "from" ? destination : source;
  const matches = useMemo(
    () =>
      picking
        ? peopleInView(
            accounts.filter((row) => row.user_id !== excluded?.user_id),
            new Map(),
            query,
            "all",
            lang,
            { showNumbers },
          )
        : [],
    [accounts, excluded, lang, picking, query, showNumbers],
  );
  const canChoose = conversion ? !!source && currencies.length >= 2 : accounts.length >= 2;
  const cross = from.currency !== to.currency;
  const fromAmount = Number(amountInput(from.amount));
  const toAmount = cross ? Number(amountInput(to.amount)) : fromAmount;
  const rate = cross && quoteRate(from.currency, fromAmount, to.currency, toAmount);
  const disabled = busy || !canWrite || (!!review && credit === "loading");
  const currenciesAllowed = currencies.includes(from.currency) && currencies.includes(to.currency);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [review, picking]);

  useEffect(() => {
    if (!review) return;
    const controller = new AbortController();
    void loadWebCreditPolicies(review.vaultID, controller.signal)
      .then((policies) => {
        if (!controller.signal.aborted)
          setCredit(transferOverLimit(review, policies) ? "over" : "ok");
      })
      .catch(() => {
        if (!controller.signal.aborted) setCredit("unavailable");
      });
    return () => controller.abort();
  }, [review]);

  function swap() {
    setFrom({ ...to, amount: conversion ? "" : cross ? to.amount : from.amount });
    setTo({ ...from, amount: conversion || !cross ? "" : from.amount });
    setError("");
  }

  function choose(person: WebPerson) {
    const currency = currencyFor(person);
    const id = person.relationship_id;
    if (picking === "from") {
      setFrom({ id, currency, amount: currency === from.currency ? from.amount : "" });
      if (!to.id || currency === to.currency) setTo({ ...to, currency, amount: "" });
    } else {
      setTo({ id, currency, amount: currency === to.currency ? to.amount : "" });
    }
    setPicking(null);
    setError("");
  }

  function stepBack() {
    if (picking) setPicking(null);
    else if (review) setReview(null);
    else onClose(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || submitting.current || picking || !canChoose || !currenciesAllowed) return;
    setError("");
    if (!review) {
      const occurredAtMs = entryTimestamp(date, openedAt);
      if (!source || !destination) return setError(t.invalid);
      if (!occurredAtMs) return setError(c.dateInvalid);
      if (!fromAmount || !toAmount) return setError(c.amountInvalid);
      try {
        setCredit("loading");
        reviewedAt.current = event.timeStamp;
        const draft = {
          fromId: from.id,
          fromCurrency: from.currency,
          toCurrency: to.currency,
          fromAmount,
          toAmount,
          occurredAtMs,
          note: note.trim(),
          locale: lang,
        };
        setReview(
          conversion
            ? reviewWebBalanceExchange(ledger, draft)
            : reviewWebTransfer(ledger, { ...draft, toId: to.id }),
        );
      } catch {
        setError(conversion ? t.convertAmount : t.invalid);
      }
      return;
    }
    // The second half of a double tap on Review must not also confirm.
    if (event.timeStamp - reviewedAt.current < 500) return;
    submitting.current = true;
    setBusy(true);
    try {
      const id = await createWebTransfer(ledger, review);
      onClose(true, waitsForLimit(id));
    } catch (cause) {
      if (hasPendingWebWrite()) {
        // The workspace retry banner resends the exact pair after an uncertain response.
        onClose(false);
        return;
      }
      const code = cause instanceof WebLedgerError ? cause.code : "";
      setReview(null);
      setError(
        code === "transfer_requires_private_accounts"
          ? conversion
            ? t.convertUnavailable
            : t.shared
          : code === "invalid_balance_exchange"
            ? t.convertAmount
            : code === "stale_transfer" || code === "transfer_conflict"
              ? t.changed
              : code === "invalid_transfer"
                ? t.invalid
                : code === "credit_limit_exceeded"
                  ? t.credit
                  : mutationError(cause, c),
      );
      await onRefresh();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  // One customer, so each side is only an amount in a currency.
  function conversionField(side: Side) {
    const [value, setValue, other] = side === "from" ? [from, setFrom, to] : [to, setTo, from];
    const label = side === "from" ? t.convertFrom : t.convertTo;
    const outstanding = originalBalances?.get(value.currency) ?? 0n;
    return (
      <div className="transfer-conversion">
        <label>
          {label}
          <span className="workspace-joined">
            <input
              dir="ltr"
              inputMode="decimal"
              aria-label={label + " · " + t.amount}
              placeholder="0.00"
              maxLength={24}
              value={value.amount}
              onChange={(event) => setValue({ ...value, amount: event.target.value })}
            />
            <SelectField
              dir="ltr"
              aria-label={label + " · " + t.currency}
              value={value.currency}
              onValueChange={(currency) => {
                if (currency !== value.currency) setValue({ ...value, currency, amount: "" });
              }}
              disabled={disabled}
              options={currencies
                .filter((code) => code !== other.currency)
                .map((code) => ({ value: code, label: metalUnitLabel(code, lang) }))}
            />
          </span>
        </label>
        {side === "from" && (
          <small>
            {balance(outstanding, value.currency)}
            {outstanding !== 0n && (
              <button
                type="button"
                className="workspace-inline-link"
                onClick={() =>
                  setValue({ ...value, amount: money(outstanding).replaceAll(",", "") })
                }
              >
                {t.convertAll}
              </button>
            )}
          </small>
        )}
      </div>
    );
  }

  function accountField(side: Side) {
    const [value, setValue, person] =
      side === "from" ? [from, setFrom, source] : [to, setTo, destination];
    const label = side === "from" ? t.chooseFrom : t.chooseTo;
    const chooseCurrency =
      currencies.length > 1 || (currencies.length === 1 && value.currency !== currencies[0]);
    return (
      <div className="transfer-account">
        <div>
          <span>{t[side]}</span>
          <button
            type="button"
            className="workspace-button"
            aria-label={person ? label + " · " + person.name : label}
            onClick={() => {
              setQuery("");
              setPicking(side);
            }}
          >
            <bdi>{person?.name ?? label}</bdi>
            {person && customerContact(person, showNumbers) && (
              <small dir="ltr">{customerContact(person, showNumbers)}</small>
            )}
            <Icon name="chevron" />
          </button>
        </div>
        {chooseCurrency && (
          <label>
            {t.currency}
            <SelectField
              aria-label={t[side] + " · " + t.currency}
              value={value.currency}
              onValueChange={(currency) => {
                if (currency === value.currency) return;
                setValue({ ...value, currency, amount: "" });
                if (side === "from" && currency === to.currency) setTo({ ...to, amount: "" });
              }}
              disabled={disabled}
              options={currencies.map((code) => ({
                value: code,
                label: metalUnitLabel(code, lang),
              }))}
            />
          </label>
        )}
      </div>
    );
  }

  function amountField(side: Side) {
    const [value, setValue] = side === "from" ? [from, setFrom] : [to, setTo];
    return (
      <label>
        <AmountLabel currency={value.currency ? metalUnitLabel(value.currency, lang) : undefined}>
          {!cross ? t.amount : side === "from" ? t.sourceAmount : t.destinationAmount}
        </AmountLabel>
        <input
          dir="ltr"
          inputMode="decimal"
          placeholder="0.00"
          maxLength={24}
          value={value.amount}
          onChange={(event) => setValue({ ...value, amount: event.target.value })}
        />
      </label>
    );
  }

  function balance(value: bigint, currency: string) {
    return (
      <span>
        {value > 0n ? t.theyOwe : value < 0n ? t.weOwe : t.settled}{" "}
        <bdi dir="ltr">
          {money(value)} {metalUnitLabel(currency, lang)}
        </bdi>
      </span>
    );
  }

  const rateLine = (
    <p className="transfer-rate">
      {t.rate} <bdi dir="ltr">{rate}</bdi>
    </p>
  );
  const todaysRate = (
    <AmountRate
      from={{ currency: from.currency, minor: Math.round(fromAmount * 100) }}
      to={{ currency: to.currency, minor: Math.round(toAmount * 100) }}
      onChange={(side, amount) =>
        side === "from" ? setFrom({ ...from, amount }) : setTo({ ...to, amount })
      }
    />
  );
  const reviewSides = transferSides(review?.draft.exchangeSource);
  const title = conversion
    ? review
      ? t.convertReview
      : t.convert
    : picking
      ? picking === "from"
        ? t.chooseFrom
        : t.chooseTo
      : review
        ? t.review
        : t.title;
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog transfer-dialog"
      data-steps={picking || review ? 2 : undefined}
      data-peek={picking || review ? "" : undefined}
      aria-labelledby="transfer-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) stepBack();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <div>
            <h2 id="transfer-title">{title}</h2>
            {conversion && source && (
              <p className="workspace-dialog-person">
                <bdi>{source.name}</bdi>
              </p>
            )}
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={c.close}
            onClick={() => onClose(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        {picking ? (
          <>
            <label>
              {t.search}
              <input
                autoFocus
                type="search"
                dir="auto"
                value={query}
                data-latin-digits={showNumbers || undefined}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="transfer-customers">
              {matches.map((person) => (
                <button type="button" key={person.relationship_id} onClick={() => choose(person)}>
                  <bdi>{person.name}</bdi>
                  {customerContact(person, showNumbers) && (
                    <small dir="ltr">{customerContact(person, showNumbers)}</small>
                  )}
                </button>
              ))}
              {!matches.length && <p role="status">{t.noMatches}</p>}
            </div>
          </>
        ) : review ? (
          <div className="transfer-review">
            <p>
              <bdi>{ledger.name}</bdi> ·{" "}
              <bdi>{formatBillDate(transactionTime(date), lang, "gregorian")}</bdi>
            </p>
            {reviewSides.map((side) => {
              const { person, currency, amount, before, after } = review[side];
              return (
                <section key={side} className={conversion ? "transfer-even" : "transfer-" + side}>
                  {!conversion && (
                    <strong>
                      {t[side]} · <bdi>{person.name}</bdi>{" "}
                      {person.phone_e164 && <bdi dir="ltr">{person.phone_e164}</bdi>}
                    </strong>
                  )}
                  <div>
                    <span>
                      {conversion ? (
                        side === review.draft.exchangeSource ? (
                          t.convertFrom
                        ) : (
                          t.convertTo
                        )
                      ) : (
                        <>
                          <Icon name={side === "from" ? "up" : "down"} />{" "}
                          {side === "from" ? t.gave : t.received}
                        </>
                      )}
                    </span>
                    <strong dir="ltr">
                      {money(amount)} {metalUnitLabel(currency, lang)}
                    </strong>
                  </div>
                  <div>
                    {t.before} {balance(before, currency)}
                  </div>
                  <div>
                    {t.after} {balance(after, currency)}
                  </div>
                </section>
              );
            })}
            {review.draft.note && <p dir="auto">{review.draft.note}</p>}
            {credit === "loading" && <p role="status">{creditCopy[lang].loading}</p>}
            {credit === "over" && (
              <p role="alert" className="workspace-form-error">
                {t.creditWarning}
              </p>
            )}
            {credit === "unavailable" && <p role="status">{creditCopy[lang].loadError}</p>}
            {!conversion && <p className="workspace-dialog-description">{t.reverseHint}</p>}
          </div>
        ) : !canChoose ? (
          <p className="workspace-dialog-description">
            {conversion ? t.convertUnavailable : `${t.noAccounts} ${t.privateOnly}`}
          </p>
        ) : (
          <fieldset disabled={disabled}>
            <p className="workspace-dialog-description">
              {conversion ? t.convertHint : `${t.intro} ${t.privateOnly}`}
            </p>
            {conversion ? conversionField("from") : accountField("from")}
            <button
              className="workspace-button transfer-swap"
              type="button"
              disabled={!source && !destination}
              onClick={swap}
            >
              <Icon name="transactions" /> {conversion ? t.swapCurrencies : t.swap}
            </button>
            {conversion ? (
              <>
                {conversionField("to")}
                {todaysRate}
                {rate && rateLine}
              </>
            ) : (
              <>
                {accountField("to")}
                <div className="transfer-amounts">
                  {amountField("from")}
                  {cross && amountField("to")}
                </div>
                {todaysRate}
              </>
            )}
            <DateField
              label={c.date}
              required
              min="1970-01-01"
              max={localDateValue()}
              value={date}
              onChange={setDate}
            />
            <label>
              {c.note}
              <textarea
                dir="auto"
                rows={2}
                maxLength={420}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </fieldset>
        )}
        {!picking && rate && (!conversion || review) && rateLine}
        {!picking && (
          <p className="workspace-dialog-description transfer-disclaimer">
            {conversion ? t.convertRecordOnly : t.recordOnly}
          </p>
        )}
        {!!error && !picking && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button" disabled={busy} onClick={stepBack}>
            {picking || review ? t.back : c.cancel}
          </button>
          {!picking && (review || canChoose) && (
            <button
              type="submit"
              className="workspace-button primary"
              disabled={disabled || !currenciesAllowed}
            >
              {busy
                ? c.saving
                : review
                  ? conversion
                    ? t.convertConfirm
                    : t.confirm
                  : conversion
                    ? t.convertCheck
                    : t.review}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
