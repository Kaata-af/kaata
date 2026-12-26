import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  billBookCopy,
  cashCopy,
  isMetal,
  metalUnitLabel,
  type ReceiptMethod,
} from "../../lib/mobile-domain";
import { GoldLink, refreshWebProDisplays, WebProAccess } from "./WebPro";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { saveSales } from "../../lib/web-record-saves";
import {
  confirmsTransaction,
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
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { SaleSummary } from "./SaleSummary";
import { useStockPicker } from "./StockPicker";
import { inventoryCopy } from "./inventory-copy";
import { notKept } from "./unsent-copy";
import { posCopy } from "./inventory-pos-copy";

export type TransactionEditor =
  | {
      action: "create";
      row: null;
      // The Cash book starts an entry on the day and in the drawer it shows.
      preset?: { kind: TransactionKind; date: string; currency: string };
    }
  | { action: "amend" | "delete"; row: Transaction };

export function TransactionDialog({
  editor,
  ledger,
  session,
  canWrite,
  defaultCurrency,
  enabled,
  categories,
  records,
  onClose,
  onSaved,
  onRefresh,
  onDelete,
}: {
  editor: TransactionEditor;
  ledger: WebLedger;
  session: WebSession;
  canWrite: boolean;
  defaultCurrency: string;
  enabled: string[];
  categories: string[];
  records: ReadonlyMap<string, Transaction>;
  onClose: () => void;
  onSaved: (row: Transaction) => void;
  onRefresh: () => void;
  onDelete?: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef<AbortController | null>(null);
  const { row, action } = editor;
  const preset = editor.action === "create" ? editor.preset : undefined;
  const deleting = action === "delete";
  // A bill fixes what was sold and for how much. A balance left on a
  // customer's account also fixes the day, because its tally carries it.
  const billed = !!row?.bill;
  const linked = !!row?.bill?.entry_id;
  const checkoutID = row?.bill?.checkout_id;
  const relatedSales = useMemo(
    () =>
      checkoutID && !deleting
        ? [...records.values()].filter(
            (part) => !part.deleted && part.bill?.checkout_id === checkoutID,
          )
        : undefined,
    [checkoutID, deleting, records],
  );
  const [kind, setKind] = useState<TransactionKind>(row?.kind ?? preset?.kind ?? "sale");
  const [currency, setCurrency] = useState(row?.currency ?? preset?.currency ?? defaultCurrency);
  const [method, setMethod] = useState<ReceiptMethod | null>(
    row ? (row.payment_method ?? null) : "cash",
  );
  const [amount, setAmount] = useState(
    row ? money(BigInt(row.amount_minor)).replaceAll(",", "") : "",
  );
  const [date, setDate] = useState(() => row?.date ?? preset?.date ?? localDateValue());
  const [category, setCategory] = useState(row?.category ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<TransactionChange | null>(null);
  const [conflict, setConflict] = useState(false);
  const current = row && records.get(row.id);
  // The same version gets a revision once the server has it.
  const stale = conflict || !!(row && row.mutation_id !== current?.mutation_id && !retry && !busy);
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
    vaultID: deleting || billed ? "" : ledger.vault_id,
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
    autoSaleRate: action === "create" && kind === "sale" && date === localDateValue(),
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
    if (!deleting && !billed && !retry && stock.invalid)
      return setError(inventoryCopy[lang].invalid);
    const normalized = amountInput(amount);
    if (!normalized) return setError(c.amountInvalid);
    if (!validTransactionDate(date)) return setError(t.invalidDate);
    if (!retry && !currencies.includes(currency)) return setError(c.saveError);
    let change: TransactionChange;
    try {
      change =
        retry ??
        transactionChange(
          current ?? row,
          deleting
            ? null
            : {
                kind,
                amount_minor: Number(minorUnits(normalized)),
                currency,
                date,
                category: category.trim(),
                note: note.trim(),
                ...(method && !isMetal(currency) ? { payment_method: method } : {}),
                // Left out, the server keeps the products the bill names.
                ...(!billed && (stock.lines.length || row?.stock?.length)
                  ? { stock: stock.lines }
                  : {}),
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
      const place = { session, ledger, signal: controller.signal };
      const [saved] = await saveSales(place, [change], current ?? row);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof WebApiError ? cause.status : 0;
      const unkept = notKept(cause, lang);
      if (unkept) {
        setError(unkept);
      } else if (cause instanceof WebLedgerError || (linked && deleting && status === 422)) {
        // The customer's own tally refused, for example after settling up.
        setRetry(null);
        setError(billBookCopy[lang].balanceLocked);
        onRefresh();
      } else if (cause instanceof WebApiError && cause.code === "pro_required") {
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
          <h2 id="transaction-title">
            {deleting
              ? checkoutID
                ? t.deleteBillPartTitle
                : t.deleteTitle
              : row
                ? t.edit
                : preset
                  ? cashCopy[lang][incoming(preset.kind) ? "cashIn" : "cashOut"]
                  : t.add}
          </h2>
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
            {billed ? (
              <SaleSummary sale={row} currencyOnly />
            ) : (
              <strong>
                {t[row.kind]} ·{" "}
                <bdi dir="ltr">
                  {money(BigInt(row.amount_minor))} {row.currency}
                </bdi>{" "}
                · <bdi dir="ltr">{row.date}</bdi>
              </strong>
            )}
            {row.category && <p dir="auto">{row.category}</p>}
            {row.note && <p dir="auto">{row.note}</p>}
            <p className="workspace-dialog-description">
              {checkoutID ? t.deleteBillPartHint : t.deleteHint}
            </p>
            {!!row.stock?.length && (
              <p className="workspace-dialog-description">{inventoryCopy[lang].deleteHint}</p>
            )}
            {linked && (
              <p className="workspace-dialog-description">{billBookCopy[lang].removeDebt}</p>
            )}
          </>
        ) : (
          <fieldset disabled={locked}>
            {billed && row && (
              <>
                <SaleSummary
                  sale={checkoutID && current ? current : row}
                  relatedSales={relatedSales}
                />
                <small>
                  {checkoutID ? t.billedPart.replace("{currency}", row.currency) : t.billed}
                </small>
              </>
            )}
            {!billed && (
              <>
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
              </>
            )}
            {!isMetal(currency) && (!row?.bill || row.bill.paid_minor > 0) && (
              <ReceiptMethodPicker
                label={posCopy[lang].method}
                hint={t.methodHint}
                value={method}
                disabled={locked}
                onChange={(next) => setMethod(next ?? method)}
              />
            )}
            {!linked && (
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
            )}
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
          {onDelete && !locked && (
            <button
              type="button"
              className="workspace-button collapsible footer-remove"
              title={c.delete}
              onClick={onDelete}
            >
              <Icon name="trash" />
              <span className="workspace-button-text">{c.delete}</span>
            </button>
          )}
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
