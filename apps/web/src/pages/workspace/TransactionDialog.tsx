import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { isMetal, metalUnitLabel } from "../../lib/mobile-domain";
import { GoldLink, refreshWebProDisplays, WebProAccess } from "./WebPro";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import {
  confirmsTransaction,
  saveTransaction,
  transactionChange,
  transactionKinds,
  validTransactionDate,
  type Transaction,
  type TransactionChange,
  type TransactionKind,
} from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { amountInput, localDateValue, minorUnits, money } from "./model";
import { transactionsCopy } from "./transactions-copy";
import { incoming } from "./transactions-model";
import { AmountLabel, Icon } from "./WorkspaceUI";
import { useStockPicker } from "./StockPicker";
import { inventoryCopy } from "./inventory-copy";

export type TransactionEditor =
  | { action: "create"; row: null }
  | { action: "amend" | "delete"; row: Transaction };

export function TransactionDialog({
  editor,
  vaultID,
  session,
  canWrite,
  defaultCurrency,
  enabled,
  categories,
  records,
  onClose,
  onSaved,
  onRefresh,
}: {
  editor: TransactionEditor;
  vaultID: string;
  session: WebSession;
  canWrite: boolean;
  defaultCurrency: string;
  enabled: string[];
  categories: string[];
  records: ReadonlyMap<string, Transaction>;
  onClose: () => void;
  onSaved: (row: Transaction) => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef<AbortController | null>(null);
  const { row, action } = editor;
  const deleting = action === "delete";
  const [kind, setKind] = useState<TransactionKind>(row?.kind ?? "sale");
  const [currency, setCurrency] = useState(row?.currency ?? defaultCurrency);
  const [amount, setAmount] = useState(
    row ? money(BigInt(row.amount_minor)).replaceAll(",", "") : "",
  );
  const [date, setDate] = useState(() => row?.date ?? localDateValue());
  const [category, setCategory] = useState(row?.category ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<TransactionChange | null>(null);
  const [conflict, setConflict] = useState(false);
  const stale =
    conflict || !!(row && row.revision !== records.get(row.id)?.revision && !retry && !busy);
  const gold = useContext(WebProAccess) === "active";
  const currencies = [...new Set(row ? [row.currency, ...enabled] : enabled)].filter(
    (code) => gold || !isMetal(code) || code === currency,
  );
  const chooseCurrency =
    currencies.length > 1 || (currencies.length === 1 && currencies[0] !== currency);
  const needsGold =
    !gold &&
    (deleting ? !!row?.stock?.length : isMetal(currency) || (!!row && isMetal(row.currency)));
  const disabled = !canWrite || stale || busy;
  const locked = disabled || !!retry;
  const stock = useStockPicker({
    vaultID: deleting ? "" : vaultID,
    source: {
      kind: "transaction",
      original: row?.stock,
      previous: row?.kind === "purchase" ? "in" : "out",
    },
    direction: kind === "sale" ? "out" : kind === "purchase" ? "in" : null,
    currency,
    amount,
    setAmount,
    disabled: locked,
  });

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      sending.current?.abort();
      element.close();
    };
  }, []);

  // Another refresh may confirm a successful save whose response was lost.
  useEffect(() => {
    const saved = retry && records.get(retry.id);
    if (!busy && retry && saved && confirmsTransaction(saved, retry)) onSaved(saved);
  }, [retry, records, busy, onSaved]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || sending.current || needsGold) return;
    if (!deleting && !retry && stock.invalid) return setError(inventoryCopy[lang].invalid);
    const normalized = amountInput(amount);
    if (!normalized) return setError(c.amountInvalid);
    if (!validTransactionDate(date)) return setError(t.invalidDate);
    if (!retry && !currencies.includes(currency)) return setError(c.saveError);
    let change: TransactionChange;
    try {
      change =
        retry ??
        transactionChange(
          row,
          deleting
            ? null
            : {
                kind,
                amount_minor: Number(minorUnits(normalized)),
                currency,
                date,
                category: category.trim(),
                note: note.trim(),
                ...(stock.lines.length || row?.stock?.length ? { stock: stock.lines } : {}),
              },
        );
    } catch {
      setError(c.saveError);
      return;
    }
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const saved = await saveTransaction({ session, vaultID, signal: controller.signal }, change);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof WebApiError ? cause.status : 0;
      if (cause instanceof WebApiError && cause.code === "pro_required") {
        setError(c.goldRequired);
        refreshWebProDisplays();
      } else if (status === 409) {
        setConflict(true);
        onRefresh();
      } else if (status === 401 || status === 403) {
        setError(c.forbidden);
        onRefresh();
      } else if (status === 400 || status === 404 || status === 422) {
        setRetry(null);
        setError(c.saveError);
        onRefresh();
      } else {
        // Timeouts may still commit. Freeze the original IDs and payload on retry.
        setRetry(change);
        setError(t.uncertain);
        onRefresh();
      }
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog transactions-dialog"
      aria-labelledby="transaction-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2 id="transaction-title">{deleting ? t.deleteTitle : row ? t.edit : t.add}</h2>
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
        {deleting && row ? (
          <>
            <strong>
              {t[row.kind]} ·{" "}
              <bdi dir="ltr">
                {money(BigInt(row.amount_minor))} {row.currency}
              </bdi>{" "}
              · <bdi dir="ltr">{row.date}</bdi>
            </strong>
            {row.category && <p dir="auto">{row.category}</p>}
            {row.note && <p dir="auto">{row.note}</p>}
            <p className="workspace-dialog-description">{t.deleteHint}</p>
            {!!row.stock?.length && (
              <p className="workspace-dialog-description">{inventoryCopy[lang].deleteHint}</p>
            )}
          </>
        ) : (
          <fieldset disabled={locked}>
            <div className="transaction-kinds" role="group" aria-label={t.type}>
              {transactionKinds.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`workspace-button ${kind === value ? (incoming(value) ? "received" : "gave") : ""}`}
                  aria-pressed={kind === value}
                  disabled={stock.locked && kind !== value}
                  onClick={() => setKind(value)}
                >
                  <Icon name={incoming(value) ? "down" : "up"} />
                  {t[value]}
                </button>
              ))}
            </div>
            <div className="transaction-amount">
              <label htmlFor="transaction-amount">
                <AmountLabel currency={chooseCurrency ? undefined : metalUnitLabel(currency)}>
                  {c.amount}
                </AmountLabel>
              </label>
              <div className="workspace-joined">
                <input
                  id="transaction-amount"
                  autoFocus
                  required
                  dir="ltr"
                  type="text"
                  inputMode="decimal"
                  maxLength={24}
                  placeholder="0.00"
                  value={amount}
                  onChange={(event) => stock.manualAmount(event.target.value)}
                />
                {chooseCurrency && (
                  <SelectField
                    dir="ltr"
                    aria-label={c.currency}
                    disabled={locked || stock.locked}
                    value={currency}
                    onValueChange={setCurrency}
                    options={currencies.map((code) => ({ value: code, label: code }))}
                  />
                )}
              </div>
            </div>
            {stock.picker}
            <label>
              {c.date}
              <input
                required
                dir="ltr"
                type="date"
                min="1900-01-01"
                max="9999-12-31"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
              {lang !== "en" && <small>{c.dateHint}</small>}
            </label>
            <label>
              {t.optional}
              <input
                dir="auto"
                type="text"
                list="transaction-categories"
                maxLength={60}
                placeholder={t.categoryExample}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              />
            </label>
            <datalist id="transaction-categories">
              {categories.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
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
        )}
        {needsGold && <GoldLink />}
        {(stale || error || !canWrite) && (
          <p role="alert" className="workspace-form-error">
            {stale ? t.stale : error || c.saveError}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" onClick={onClose} disabled={busy} className="workspace-button">
            {stale ? c.close : c.cancel}
          </button>
          {!stale && (
            <button
              type="submit"
              className={`workspace-button ${deleting ? "danger" : "primary"}`}
              disabled={disabled || needsGold}
            >
              {busy ? c.saving : retry ? c.retry : deleting ? c.delete : c.save}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
