import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { isMetal, metalUnitLabel, transferCopy, transferRate } from "../../lib/mobile-domain";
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
  reviewWebTransfer,
  transferOverLimit,
  type WebTransferReview,
} from "../../lib/web-transfer";
import { workspaceCopy } from "./copy";
import { creditCopy } from "./CreditPanel";
import {
  amountInput,
  defaultPersonEntryCurrency,
  entryTimestamp,
  localDateValue,
  money,
  peopleInView,
} from "./model";
import { mutationError } from "./WorkspaceModal";
import { GoldLink, WebProAccess } from "./WebPro";
import { AmountLabel, Icon } from "./WorkspaceUI";
import "./TransferDialog.css";

type Side = "from" | "to";

export function TransferDialog({
  ledger,
  initialFrom,
  canWrite,
  onRefresh,
  onClose,
}: {
  ledger: WebLedger;
  initialFrom: WebPerson | null;
  canWrite: boolean;
  onRefresh: () => Promise<void>;
  onClose: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transferCopy[lang];
  const gold = useContext(WebProAccess) === "active";
  const currencies = ledger.enabled_currencies.filter((currency) => gold || !isMetal(currency));
  const defaultCurrency = currencies.includes(ledger.default_entry_currency)
    ? ledger.default_entry_currency
    : (currencies[0] ?? "");
  function currencyFor(person: WebPerson) {
    const preferred = defaultPersonEntryCurrency(ledger, person);
    return currencies.includes(preferred) ? preferred : defaultCurrency;
  }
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
  const [from, setFrom] = useState(() => ({
    id: initialFrom?.relationship_id ?? "",
    currency: initialFrom ? currencyFor(initialFrom) : defaultCurrency,
    amount: "",
  }));
  const [to, setTo] = useState(() => ({ id: "", currency: defaultCurrency, amount: "" }));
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
          )
        : [],
    [accounts, excluded, lang, picking, query],
  );
  const cross = from.currency !== to.currency;
  const fromAmount = Number(amountInput(from.amount));
  const toAmount = cross ? Number(amountInput(to.amount)) : fromAmount;
  const rate = cross && transferRate(fromAmount, toAmount);
  const disabled = busy || !canWrite || (!!review && credit === "loading");
  const currenciesAllowed = currencies.includes(from.currency) && currencies.includes(to.currency);
  const metalBlocked =
    !gold && (!currencies.length || isMetal(from.currency) || isMetal(to.currency));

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
    setFrom({ ...to, amount: cross ? to.amount : from.amount });
    setTo({ ...from, amount: cross ? from.amount : "" });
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || submitting.current || picking || !currenciesAllowed) return;
    setError("");
    if (!review) {
      const occurredAtMs = entryTimestamp(date, openedAt);
      if (!source || !destination) return setError(t.invalid);
      if (!occurredAtMs) return setError(c.dateInvalid);
      if (!fromAmount || !toAmount) return setError(c.amountInvalid);
      try {
        setCredit("loading");
        reviewedAt.current = event.timeStamp;
        setReview(
          reviewWebTransfer(ledger, {
            fromId: from.id,
            toId: to.id,
            fromCurrency: from.currency,
            toCurrency: to.currency,
            fromAmount,
            toAmount,
            occurredAtMs,
            note: note.trim(),
            locale: lang,
          }),
        );
      } catch {
        setError(t.invalid);
      }
      return;
    }
    // The second half of a double tap on Review must not also confirm.
    if (event.timeStamp - reviewedAt.current < 500) return;
    submitting.current = true;
    setBusy(true);
    try {
      await createWebTransfer(ledger, review);
      onClose(true);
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
          ? t.shared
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
            {person?.phone_e164 && <small dir="ltr">{person.phone_e164}</small>}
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
              options={currencies.map((code) => ({ value: code, label: code }))}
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
        <AmountLabel currency={value.currency ? metalUnitLabel(value.currency) : undefined}>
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
          {money(value)} {currency}
        </bdi>
      </span>
    );
  }

  const title = picking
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
      aria-labelledby="transfer-title"
      onCancel={(event) => {
        event.preventDefault();
        if (picking) setPicking(null);
        else if (!busy) onClose(false);
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2 id="transfer-title">{title}</h2>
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
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="transfer-customers">
              {matches.map((person) => (
                <button type="button" key={person.relationship_id} onClick={() => choose(person)}>
                  <bdi>{person.name}</bdi>
                  {person.phone_e164 && <small dir="ltr">{person.phone_e164}</small>}
                </button>
              ))}
              {!matches.length && <p role="status">{t.noMatches}</p>}
            </div>
          </>
        ) : review ? (
          <div className="transfer-review">
            <p>
              <bdi>{ledger.name}</bdi> · <bdi dir="ltr">{date}</bdi>
            </p>
            {(["from", "to"] as const).map((side) => {
              const { person, currency, amount, before, after } = review[side];
              return (
                <section key={side} className={"transfer-" + side}>
                  <strong>
                    {t[side]} · <bdi>{person.name}</bdi>{" "}
                    {person.phone_e164 && <bdi dir="ltr">{person.phone_e164}</bdi>}
                  </strong>
                  <div>
                    <span>
                      <Icon name={side === "from" ? "up" : "down"} />{" "}
                      {side === "from" ? t.gave : t.received}
                    </span>
                    <strong dir="ltr">
                      {money(amount)} {currency}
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
            <p className="workspace-dialog-description">{t.reverseHint}</p>
          </div>
        ) : accounts.length < 2 ? (
          <p className="workspace-dialog-description">
            {t.noAccounts} {t.privateOnly}
          </p>
        ) : (
          <fieldset disabled={disabled}>
            <p className="workspace-dialog-description">
              {t.intro} {t.privateOnly}
            </p>
            {accountField("from")}
            <button
              className="workspace-button transfer-swap"
              type="button"
              disabled={!source && !destination}
              onClick={swap}
            >
              <Icon name="transactions" /> {t.swap}
            </button>
            {accountField("to")}
            <div className="transfer-amounts">
              {amountField("from")}
              {cross && amountField("to")}
            </div>
            <label>
              {c.date}
              <input
                type="date"
                dir="ltr"
                max={localDateValue()}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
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
        {!picking && rate && (
          <p className="transfer-rate">
            {t.rate}{" "}
            <bdi dir="ltr">
              1 {from.currency} ≈ {rate} {to.currency}
            </bdi>
          </p>
        )}
        {!picking && (
          <p className="workspace-dialog-description transfer-disclaimer">{t.recordOnly}</p>
        )}
        {!!error && !picking && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        {metalBlocked && !picking && <GoldLink />}
        <div className="workspace-dialog-footer">
          <button
            type="button"
            className="workspace-button"
            disabled={busy}
            onClick={() => (picking ? setPicking(null) : review ? setReview(null) : onClose(false))}
          >
            {picking || review ? t.back : c.cancel}
          </button>
          {!picking && (review || accounts.length >= 2) && (
            <button
              type="submit"
              className="workspace-button primary"
              disabled={disabled || !currenciesAllowed}
            >
              {busy ? c.saving : review ? t.confirm : t.review}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
