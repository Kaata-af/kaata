import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import {
  hawalaCopy,
  hawalaMessage,
  hawalaNumber,
  isMetal,
  makeHawala,
  transferCopy,
  type HawalaInput,
  type HawalaDraft,
  type HawalaRecord,
  type HawalaParty,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { balanceMap } from "../../lib/web-balances";
import { effectiveWebCreditPolicy, loadWebCreditPolicies } from "../../lib/web-credit";
import {
  createWebHawala,
  hasPendingWebWrite,
  WebLedgerError,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { isTransferAccount } from "../../lib/web-transfer";
import { creditCopy } from "./CreditPanel";
import { entryTimestamp, localDateValue, money, peopleInView } from "./model";
import { Icon } from "./WorkspaceUI";
import { HawalaActions } from "./HawalaActions";

type Side = "sender" | "recipient";
const sides = ["sender", "recipient"] as const;
type Props = {
  ledger: WebLedger;
  rows: HawalaRecord[];
  existing: HawalaInput | null;
  initialDirection: HawalaInput["direction"];
  canWrite: boolean;
  onClose: () => void;
  onSettled: (saved: boolean) => void;
};

function Party({
  side,
  party,
  accounts,
  onChange,
}: {
  side: Side;
  party: HawalaParty;
  accounts: WebPerson[];
  onChange: (party: HawalaParty) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [query, setQuery] = useState("");
  const cash = party.relationship_id === undefined;
  const matches = useMemo(
    () =>
      !cash && !party.relationship_id
        ? peopleInView(accounts, new Map(), query, "all", lang).slice(0, 40)
        : [],
    [accounts, query, cash, party.relationship_id, lang],
  );
  return (
    <fieldset className="hawala-party">
      <legend>{t[side]}</legend>
      <div role="group" aria-label={t[side]} className="report-segments">
        <button
          type="button"
          aria-pressed={cash}
          onClick={() => onChange({ name: party.name, phone: party.phone })}
        >
          {t.cash}
        </button>
        <button
          type="button"
          aria-pressed={!cash}
          onClick={() => {
            if (cash) {
              setQuery(party.name);
              onChange({ name: "", phone: "", relationship_id: "" });
            }
          }}
        >
          {t.account}
        </button>
      </div>
      {cash ? (
        <label>
          {t.name}
          <input
            required
            dir="auto"
            maxLength={100}
            value={party.name}
            onChange={(e) => onChange({ ...party, name: e.target.value })}
          />
        </label>
      ) : party.relationship_id ? (
        <label>
          {t.account}
          <button
            type="button"
            className="workspace-button hawala-selected"
            onClick={() => {
              setQuery("");
              onChange({ name: "", phone: "", relationship_id: "" });
            }}
          >
            <bdi>{party.name}</bdi>
            <Icon name="edit" />
          </button>
        </label>
      ) : (
        <div>
          <label>
            {t.choose}
            <input
              type="search"
              dir="auto"
              autoFocus
              placeholder={transferCopy[lang].search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="hawala-matches">
            {matches.map((p) => (
              <button
                type="button"
                key={p.relationship_id}
                onClick={() =>
                  onChange({
                    name: p.name,
                    phone: p.phone_e164 ?? "",
                    relationship_id: p.relationship_id,
                  })
                }
              >
                <bdi>{p.name}</bdi>
                <bdi dir="ltr">{p.phone_e164}</bdi>
              </button>
            ))}
            {!matches.length && <small>{accounts.length ? t.noMatches : t.noAccounts}</small>}
          </div>
        </div>
      )}
      <label>
        {t.phone}
        <input
          type="tel"
          dir="ltr"
          maxLength={32}
          placeholder={t.optional}
          value={party.phone}
          onChange={(e) => onChange({ ...party, phone: e.target.value })}
        />
      </label>
    </fieldset>
  );
}

export function HawalaDialog({
  ledger,
  rows,
  existing,
  initialDirection,
  canWrite,
  onClose,
  onSettled,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const currencies = ledger.enabled_currencies.filter((c) => !isMetal(c));
  const accounts = useMemo(() => ledger.people.filter(isTransferAccount), [ledger.people]);
  const [draft, setDraft] = useState<HawalaDraft>(() => ({
    id: existing?.id ?? crypto.randomUUID(),
    direction: initialDirection,
    number: hawalaNumber(rows, initialDirection),
    currency: currencies.includes(ledger.default_entry_currency)
      ? ledger.default_entry_currency
      : (currencies[0] ?? ""),
    occurred_at_ms: Date.now(),
    origin: "",
    destination: "",
    district: "",
    amount: "",
    sender: { name: "", phone: "" },
    recipient: { name: "", phone: "" },
  }));
  const [date, setDate] = useState(() => localDateValue(draft.occurred_at_ms));
  const [review, setReview] = useState<{ input: HawalaInput; book: WebLedger } | null>(null);
  const [saved, setSaved] = useState(existing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [credit, setCredit] = useState<"ok" | "loading" | "over" | "unavailable">("ok");
  const details = saved ?? review?.input;
  const places = useMemo(
    () => [...new Set(rows.flatMap((row) => [row.origin, row.destination]).filter(Boolean))],
    [rows],
  );
  const balances = useMemo(
    () =>
      review
        ? balanceMap(review.book.entries, review.book.people)
        : new Map<string, Map<string, bigint>>(),
    [review],
  );
  const disabled = busy || !canWrite || credit === "loading";
  function change(values: Partial<HawalaDraft>) {
    setError("");
    setDraft((old) => ({ ...old, ...values }));
  }

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [review, saved]);
  useEffect(() => {
    if (!review || saved || !sides.some((side) => review.input[side].relationship_id)) return;
    const controller = new AbortController();
    const { input } = review;
    void loadWebCreditPolicies(review.book.vault_id, controller.signal)
      .then((policies) => {
        if (controller.signal.aborted) return;
        const over = sides.some((side) => {
          const id = input[side].relationship_id;
          if (!id) return false;
          const policy = effectiveWebCreditPolicy(policies, id, input.currency);
          const cap = side === "sender" ? policy?.max_collect_minor : policy?.max_pay_minor;
          const balance = balances.get(id)?.get(input.currency) ?? 0n;
          return (
            cap != null &&
            (side === "sender" ? balance : -balance) + BigInt(input.amount_minor) > BigInt(cap)
          );
        });
        setCredit(over ? "over" : "ok");
      })
      .catch(() => {
        if (!controller.signal.aborted) setCredit("unavailable");
      });
    return () => controller.abort();
  }, [review, balances, saved]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || submitting.current || saved) return;
    setError("");
    if (!review) {
      if (
        draft.sender.relationship_id &&
        draft.sender.relationship_id === draft.recipient.relationship_id
      )
        return setError(t.sameCustomer);
      try {
        const input = makeHawala(
          { ...draft, occurred_at_ms: entryTimestamp(date, draft.occurred_at_ms) ?? 0 },
          currencies,
        );
        if (rows.some((row) => row.direction === input.direction && row.number === input.number))
          return setError(t.duplicate);
        if (sides.some((side) => input[side].relationship_id)) setCredit("loading");
        setReview({ input, book: ledger });
      } catch {
        setError(t.invalid);
      }
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      await createWebHawala(review.book, review.input);
      setSaved(review.input);
      onSettled(true);
    } catch (cause) {
      onSettled(false);
      if (hasPendingWebWrite()) {
        onClose();
        return;
      }
      const code =
        cause instanceof WebApiError || cause instanceof WebLedgerError ? cause.code : "";
      setReview(null);
      setCredit("ok");
      setError(
        code === "hawala_number_taken"
          ? t.duplicate
          : code === "credit_limit_exceeded"
            ? t.credit
            : code === "stale_hawala" ||
                code === "person_read_only" ||
                code === "transfer_requires_private_accounts"
              ? t.changed
              : code === "transaction_forbidden" || code === "insufficient_role"
                ? t.access
                : code === "invalid_hawala"
                  ? t.invalid
                  : t.storage,
      );
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog hawala-dialog"
      aria-labelledby="hawala-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2 id="hawala-title">
            {existing ? t.title : saved ? t.saved : review ? t.review : t.new}
          </h2>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={t.close}
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {details ? (
          <>
            <div className="hawala-summary">
              <div>
                <strong>
                  <bdi>#{details.number}</bdi> · {t[details.direction]}
                </strong>
                <bdi dir="ltr">{localDateValue(details.occurred_at_ms)}</bdi>
              </div>
              <div>
                <bdi>
                  {[details.origin, details.destination, details.district]
                    .filter(Boolean)
                    .join(" · ")}
                </bdi>
                <strong dir="ltr">
                  {money(BigInt(details.amount_minor))} {details.currency}
                </strong>
              </div>
              {sides.map((side) => {
                const party = details[side];
                const id = party.relationship_id;
                const before = id ? (balances.get(id)?.get(details.currency) ?? 0n) : 0n;
                const after =
                  before + (side === "sender" ? 1n : -1n) * BigInt(details.amount_minor);
                const effect =
                  side === "sender" ? (id ? t.debit : t.cashIn) : id ? t.creditEntry : t.cashOut;
                return (
                  <div className="hawala-summary-party" key={side}>
                    <span>
                      <small>{t[side]}</small>
                      <bdi>{party.name}</bdi> <bdi dir="ltr">{party.phone}</bdi>
                    </span>
                    <span>
                      <small>{id ? t.account : t.cash}</small>
                      {effect}
                      {!saved && id && (
                        <small>
                          {transferCopy[lang].after} ·{" "}
                          {after > 0n
                            ? t.debt
                            : after < 0n
                              ? t.payment
                              : transferCopy[lang].settled}{" "}
                          <bdi dir="ltr">
                            {money(after)} {details.currency}
                          </bdi>
                        </small>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="hawala-message">
              <strong>{t.message}</strong>
              <p lang="fa" dir="rtl">
                {hawalaMessage(details)}
              </p>
              <small>{t.private}</small>
            </div>
            {saved ? (
              <HawalaActions row={saved} />
            ) : (
              <>
                {credit === "over" && (
                  <p className="workspace-form-error" role="alert">
                    {transferCopy[lang].creditWarning}
                  </p>
                )}
                {credit === "unavailable" && <p role="status">{creditCopy[lang].loadError}</p>}
                <p className="workspace-dialog-description">{t.recordOnly}</p>
              </>
            )}
          </>
        ) : (
          <fieldset>
            <div className="report-segments" role="group" aria-label={t.direction}>
              {(["sent", "received"] as const).map((direction) => (
                <button
                  key={direction}
                  type="button"
                  aria-pressed={draft.direction === direction}
                  onClick={() =>
                    change({
                      direction,
                      number:
                        draft.number === hawalaNumber(rows, draft.direction)
                          ? hawalaNumber(rows, direction)
                          : draft.number,
                    })
                  }
                >
                  <Icon name={direction === "sent" ? "up" : "down"} />
                  {t[direction]}
                </button>
              ))}
            </div>
            <div className="hawala-pair">
              <label>
                {t.number}
                <input
                  autoFocus
                  required
                  dir="auto"
                  maxLength={32}
                  value={draft.number}
                  onChange={(e) => change({ number: e.target.value })}
                />
              </label>
              <label>
                {t.date}
                <input
                  required
                  dir="ltr"
                  type="date"
                  value={date}
                  min="1900-01-01"
                  max={localDateValue()}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label>
                {t.amount}
                <input
                  required
                  dir="ltr"
                  placeholder="0.00"
                  inputMode="decimal"
                  maxLength={24}
                  value={draft.amount}
                  onChange={(e) => change({ amount: e.target.value })}
                />
              </label>
              <label>
                {t.currency}
                <SelectField
                  dir="ltr"
                  value={draft.currency}
                  options={currencies.map((value) => ({ value, label: value }))}
                  onValueChange={(currency) => change({ currency })}
                />
              </label>
            </div>
            <div className="hawala-pair">
              {sides.map((side) => (
                <Party
                  key={side}
                  side={side}
                  party={draft[side]}
                  accounts={accounts}
                  onChange={(party) => change({ [side]: party })}
                />
              ))}
            </div>
            <div className="hawala-places">
              {(["origin", "destination", "district"] as const).map((key) => (
                <label key={key}>
                  {t[key]}
                  <input
                    type="text"
                    dir="auto"
                    maxLength={80}
                    required={key === "destination"}
                    placeholder={key !== "destination" ? t.optional : ""}
                    list={key === "district" ? undefined : "hawala-places"}
                    value={draft[key]}
                    onChange={(e) => change({ [key]: e.target.value })}
                  />
                </label>
              ))}
              <datalist id="hawala-places">
                {places.map((place) => (
                  <option key={place} value={place} />
                ))}
              </datalist>
            </div>
          </fieldset>
        )}
        {error && (
          <p className="workspace-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          {saved ? (
            <button type="button" className="workspace-button primary" onClick={onClose}>
              {t.close}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="workspace-button"
                disabled={busy}
                onClick={() => {
                  if (!review) return onClose();
                  setReview(null);
                  setCredit("ok");
                }}
              >
                {review ? t.back : t.cancel}
              </button>
              <button type="submit" className="workspace-button primary" disabled={disabled}>
                {review ? t.confirm : t.review}
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
