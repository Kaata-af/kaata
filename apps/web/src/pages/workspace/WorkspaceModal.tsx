import { useContext, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import { useI18n } from "../../lib/i18n";
import { useCustomerNumber } from "./CustomerNumber";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { limitedWebBook } from "../../lib/web-visibility";
import {
  createWebEntry,
  createWebPerson,
  createWebVault,
  saveTallyStock,
  WebStockError,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { outboxEnabled, outboxStopped, waitsForLimit } from "../../lib/web-outbox";
import { CurrencyPicker, EnabledCurrencies } from "./CurrencySettings";
import { DateField } from "./DateField";
import { EntryCalculator } from "./EntryCalculator";
import { MetalWeight } from "./MetalWeight";
import { isFineMetal, metalOf, metalUnitLabel } from "../../lib/mobile-domain";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { canClassifyReceipt, receiptForTally, type ReceiptMethod } from "../../lib/mobile-domain";
import { MediaPicker, useMediaDrafts } from "./TallyMedia";
import { useStockPicker } from "./StockPicker";
import { inventoryCopy } from "./inventory-copy";
import { unsentCopy } from "./unsent-copy";
import { TallyProblem } from "./tally-problem";
import { AmountLabel, Icon } from "./WorkspaceUI";
import type { WorkspaceCopy } from "./copy";
import {
  amountInput,
  asciiDigits,
  defaultPersonEntryCurrency,
  entryTimestamp,
  localDateValue,
  localTimeValue,
} from "./model";

/** Something new. What is there already is changed where it stands. */
export type Modal =
  | { kind: "person" }
  | { kind: "entry"; person: WebPerson; direction: "debt" | "payment" }
  | { kind: "vault" };

export function WorkspaceModal({
  modal,
  ledger,
  c,
  onClose,
  onSaved,
}: {
  modal: Modal;
  ledger: WebLedger | null;
  c: WorkspaceCopy;
  onClose: () => void;
  onSaved: (result: {
    message: string;
    vaultID?: string;
    personID?: string;
    entryID?: string;
  }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const media = useMediaDrafts(ledger?.vault_id ?? "", "private");
  const [confirmedID, setConfirmedID] = useState("");
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<ReceiptMethod | null>(null);
  const [openedAt] = useState(Date.now);
  const [date, setDate] = useState(localDateValue(openedAt));
  const [time, setTime] = useState(localTimeValue(openedAt));
  const [code, setCode] = useState(
    modal.kind === "entry" && ledger
      ? defaultPersonEntryCurrency(ledger, modal.person)
      : modal.kind === "vault"
        ? "AFN"
        : ledger?.default_entry_currency || "AFN",
  );
  const [direction, setDirection] = useState(modal.kind === "entry" ? modal.direction : "debt");
  const [enabledCurrencies, setEnabledCurrencies] = useState([code]);
  const gold = useContext(WebProAccess) === "active";
  const { lang } = useI18n();
  const customerNumber = useCustomerNumber(modal.kind === "person" ? ledger : null);
  const labels = useWebEntryLabels(lang, c);
  const t = inventoryCopy[lang];
  const session = useRef(getWebSession()).current;
  const [stockError, setStockError] = useState<WebStockError | null>(null);
  const stock = useStockPicker({
    vaultID: modal.kind === "entry" && ledger && !limitedWebBook(ledger) ? ledger.vault_id : "",
    source: { kind: "private" },
    direction: direction === "debt" ? "out" : "in",
    currency: code,
    amount,
    setAmount,
    disabled: busy || !!confirmedID,
    autoSaleRate: modal.kind === "entry" && direction === "debt" && date === localDateValue(),
  });
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLInputElement>("input")?.focus();
    return () => element?.close();
  }, []);
  useLayoutEffect(() => {
    if (!busy && (error || confirmedID)) {
      dialog.current
        ?.querySelector(".workspace-form-error, .workspace-dialog-description[role=status]")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [busy, error, confirmedID]);
  const title =
    modal.kind === "vault"
      ? c.createKaata
      : modal.kind === "person"
        ? c.newPerson
        : direction === "debt"
          ? labels.outgoing
          : labels.incoming;

  function dismiss() {
    if (submitting.current) return;
    if (confirmedID) void onSaved({ message: c.saved, entryID: confirmedID });
    else onClose();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (customerNumber.invalid) return;
    if (submitting.current || busy || media.busy || media.needsPro) return;
    submitting.current = true;
    setError("");
    setBusy(true);
    try {
      if (confirmedID) {
        if (stockError?.retryable) {
          if (!session || !ledger) throw new Error(c.sessionEnded);
          await saveTallyStock(session, ledger.vault_id, stockError.change);
          setStockError(null);
        }
        if (!media.drafts.length || (await media.upload(confirmedID)))
          await onSaved({ message: c.saved, entryID: confirmedID });
      } else if (modal.kind === "vault") {
        if (!name.trim()) throw new Error(c.nameRequired);
        const id = await createWebVault({
          name: name.trim(),
          currency: code,
          enabled_currencies: enabledCurrencies,
        });
        await onSaved({ message: c.bookCreated, vaultID: id });
      } else if (!ledger) throw new Error(c.loadError);
      else if (modal.kind === "person") {
        if (!name.trim()) throw new Error(c.nameRequired);
        const normalized = asciiDigits(phone).replace(/[\s()-]/g, "");
        if (normalized && !/^\+[1-9]\d{6,14}$/.test(normalized)) throw new Error(c.phoneInvalid);
        const value = {
          name: name.trim(),
          phone_e164: normalized || null,
          ...customerNumber.forAdd,
        };
        const id = await createWebPerson(ledger, value);
        await onSaved({ message: c.personCreated, personID: id });
      } else {
        if (stock.invalid) return setError(t.invalid);
        const parsed = amountInput(amount);
        if (!parsed) throw new Error(c.amountInvalid);
        // The file itself stays with this page, so it cannot wait in the outbox.
        if (media.drafts.length && outboxEnabled() && (!navigator.onLine || outboxStopped()))
          return setError(unsentCopy[lang].media);
        const occurred = entryTimestamp(date, openedAt, undefined, time);
        if (occurred === null) throw new Error(c.dateInvalid);
        const inventory = stock.link(date, false);
        const value = {
          ...(inventory ? { inventory } : {}),
          type: direction as "debt" | "payment",
          amount: parsed,
          currency: code,
          note: note.trim() || null,
          receipt_method: receiptForTally(direction, code, !!stock.lines.length, method),
          occurred_at_ms: occurred,
        };
        const id = await createWebEntry(ledger, modal.person, value);
        if (media.drafts.length) {
          setConfirmedID(id);
          if (!(await media.upload(id))) return;
        }
        await onSaved({
          message: waitsForLimit(id) ? unsentCopy[lang].limitWaits : c.saved,
          entryID: id,
        });
      }
    } catch (cause) {
      if (cause instanceof WebStockError) {
        setConfirmedID(cause.change.id);
        setStockError(cause);
      } else setError(mutationError(cause, c));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const currencies = [...new Set([code, ...(ledger?.enabled_currencies ?? [])])];
  const chooseCurrency = currencies.length > 1;
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      data-editor={modal.kind}
      aria-labelledby="workspace-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) dismiss();
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <div className="workspace-dialog-heading">
          <div>
            <h2 id="workspace-modal-title">{title}</h2>
            {modal.kind === "entry" && (
              <p className="workspace-dialog-person">
                <bdi dir="auto">{modal.person.name}</bdi>
              </p>
            )}
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            onClick={dismiss}
            aria-label={c.close}
          >
            <Icon name="close" />
          </button>
        </div>
        <fieldset disabled={busy || !!confirmedID}>
          {(modal.kind === "vault" || modal.kind === "person") && (
            <label>
              {modal.kind === "vault" ? c.kaataName : c.name}
              <input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
                autoComplete="off"
              />
            </label>
          )}
          {modal.kind === "person" && (
            <label>
              {c.phone}
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={32}
                type="tel"
                dir="ltr"
                autoComplete="off"
                placeholder="+93"
              />
              <small>{c.phoneHintInput}</small>
            </label>
          )}
          {customerNumber.field}
          {modal.kind === "entry" && (
            <>
              <div className="workspace-direction-toggle">
                <button
                  type="button"
                  aria-pressed={direction === "payment"}
                  disabled={stock.locked}
                  className={direction === "payment" ? "received" : ""}
                  onClick={() => setDirection("payment")}
                >
                  <Icon name="down" /> {labels.incoming}
                </button>
                <button
                  type="button"
                  aria-pressed={direction === "debt"}
                  disabled={stock.locked}
                  className={direction === "debt" ? "gave" : ""}
                  onClick={() => setDirection("debt")}
                >
                  <Icon name="up" /> {labels.outgoing}
                </button>
              </div>
              <label className="workspace-entry-amount">
                <AmountLabel currency={!chooseCurrency ? metalUnitLabel(code) : undefined}>
                  {c.amount}
                  {chooseCurrency && metalOf(code) && (
                    <>
                      {" "}
                      · <bdi dir="ltr">{metalUnitLabel(code)}</bdi>
                    </>
                  )}
                </AmountLabel>
                <input
                  autoFocus
                  inputMode="decimal"
                  dir="ltr"
                  value={amount}
                  onChange={(event) => stock.manualAmount(event.target.value)}
                  placeholder="0.00"
                  maxLength={16}
                  required
                  autoComplete="off"
                />
              </label>
              <EntryCalculator
                amount={amount}
                onApply={stock.manualAmount}
                disabled={busy}
                currency={code}
              />
            </>
          )}
          {(modal.kind === "vault" || (modal.kind === "entry" && chooseCurrency)) && (
            <CurrencyPicker
              label={c.currency}
              value={code}
              codes={modal.kind === "vault" ? undefined : currencies}
              disabled={busy || stock.locked || !!confirmedID}
              onChange={(next) => {
                if (modal.kind === "vault") {
                  if (!enabledCurrencies.includes(next) && enabledCurrencies.length >= 64) return;
                  setEnabledCurrencies((current) =>
                    current.includes(next) ? current : [...current, next],
                  );
                }
                if (
                  modal.kind === "entry" &&
                  code !== next &&
                  (isFineMetal(code) || isFineMetal(next))
                ) {
                  stock.manualAmount("");
                }
                setCode(next);
              }}
            />
          )}
          {modal.kind === "vault" && (
            <EnabledCurrencies
              value={enabledCurrencies}
              defaultCurrency={code}
              onChange={setEnabledCurrencies}
              disabled={busy}
            />
          )}
          {modal.kind === "entry" && (
            <>
              {gold && (
                <MetalWeight
                  key={code}
                  code={code}
                  amount={amount}
                  disabled={busy || stock.checkingLink || !!confirmedID}
                  onApply={stock.manualAmount}
                />
              )}
              {!stock.checkingLink &&
                canClassifyReceipt(direction, code, !!stock.lines.length) && (
                  <ReceiptMethodPicker
                    value={method}
                    onChange={setMethod}
                    disabled={busy || !!confirmedID}
                  />
                )}
              {stock.picker}
              <div className="workspace-entry-date">
                <DateField
                  label={c.date}
                  required
                  disabled={stock.checkingLink}
                  min="1970-01-01"
                  max={localDateValue()}
                  value={date}
                  onChange={setDate}
                />
                <label>
                  {c.time}
                  <input
                    type="time"
                    value={time}
                    onChange={(event) => setTime(event.target.value)}
                    required
                    dir="ltr"
                  />
                </label>
              </div>
              <label>
                {c.note}
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  maxLength={500}
                />
              </label>
              <MediaPicker media={media} disabled={busy} retryOnly={!!confirmedID} />
            </>
          )}
        </fieldset>
        {confirmedID && !busy && (
          <p role="status" className="workspace-dialog-description">
            {stockError ? (stockError.retryable ? t.partial : t.failedLink) : media.c.savedPartial}
          </p>
        )}
        {error && (
          <p role="alert" className="workspace-form-error">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button" disabled={busy} onClick={dismiss}>
            {confirmedID ? c.close : c.cancel}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={
              busy ||
              media.busy ||
              media.needsPro ||
              customerNumber.invalid ||
              (!!stockError && !stockError.retryable && !media.drafts.length)
            }
          >
            {busy
              ? c.saving
              : confirmedID
                ? stockError?.retryable
                  ? c.retry
                  : media.c.retry
                : modal.kind === "vault"
                  ? c.create
                  : customerNumber.submit ?? c.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function mutationError(error: unknown, c: WorkspaceCopy): string {
  if (error instanceof TallyProblem) return error.message;
  const code =
    error && typeof error === "object"
      ? "code" in error
        ? String(error.code)
        : "reason" in error
          ? String(error.reason)
          : ""
      : "";
  if (/stale|conflict|(person|balance)_changed|person_shared/.test(code)) return c.stale;
  if (code === "pro_required") {
    refreshWebProDisplays();
    return c.goldRequired;
  }
  if (/credit/.test(code)) return c.credit;
  if (code === "book_changed") return c.bookChanged;
  if (/pending/.test(code)) return c.pending;
  if (/permission|insufficient_role/.test(code)) return c.forbidden;
  if (code === "close_other_tab") return c.closeOtherTab;
  if (/secure_storage|browser/.test(code)) return c.crypto;
  if (code === "duplicate_phone") return c.duplicatePhone;
  if (code === "self_phone") return c.selfPhone;
  if (code === "settled_date") return c.settledDate;
  if (code === "entry_read_only" || code === "person_read_only") return c.stale;
  if (code === "signing_key_missing" || code === "device_unverified") return c.sessionEnded;
  if (code === "invalid_amount") return c.amountInvalid;
  if (code === "invalid_phone") return c.phoneInvalid;
  if (error instanceof WebApiError) {
    if (error.status === 401) return c.sessionEnded;
    if (error.status === 403) return c.forbidden;
    return c.saveError;
  }
  if (error instanceof Error && Object.values(c).includes(error.message)) return error.message;
  return c.saveError;
}
