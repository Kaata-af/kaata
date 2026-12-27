import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { cashCopy, isMetal, metalUnitLabel, type ReceiptMethod } from "../../lib/mobile-domain";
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
import { deleteTransactionQuestion } from "./book-questions";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { amountInput, asciiDigits, localDateValue, minorUnits, money } from "./model";
import { transactionsCopy } from "./transactions-copy";
import { incoming } from "./transactions-model";
import { AmountLabel, Icon } from "./WorkspaceUI";
import { QuestionFrame } from "./QuestionStep";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { useStockPicker } from "./StockPicker";
import { inventoryCopy } from "./inventory-copy";
import { TallyDialog } from "./TallyFields";
import { useTallyWords, type QuestionWords } from "./tally-words";
import { notKept } from "./unsent-copy";
import { useTransactionRemoval, wasSaved } from "./use-transaction-removal";
import { posCopy } from "./inventory-pos-copy";

export type TransactionEditor =
  | {
      action: "create";
      row: null;
      // The Cash book starts an entry on the day and in the drawer it shows.
      preset?: { kind: TransactionKind; date: string; currency: string };
    }
  | { action: "amend"; row: Transaction };

/** What a form of a transaction or a bill needs. */
export type TransactionFormProps = {
  ledger: WebLedger;
  session: WebSession;
  canWrite: boolean;
  /** The form has a Delete as well. */
  canDelete: boolean;
  categories: string[];
  records: ReadonlyMap<string, Transaction>;
  onClose: () => void;
  /** `saved`: the server has it. Otherwise it waits in this browser. */
  onSaved: (row: Transaction, saved: boolean) => void;
  onDeleted: (row: Transaction, saved: boolean) => void;
  onRefresh: () => void;
};

/** The question in the place of the form, and what deleting came to. */
export function useDeleteStep(
  row: Transaction | null,
  {
    session,
    ledger,
    records,
    canDelete,
    onRefresh,
    onDeleted,
  }: Pick<TransactionFormProps, "session" | "ledger" | "records" | "canDelete" | "onRefresh" | "onDeleted">,
) {
  const words = useTallyWords();
  const gold = useContext(WebProAccess) === "active";
  const remove = useTransactionRemoval({ session, ledger, words, onRefresh });
  const [asked, setAsked] = useState<QuestionWords | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Its products go back into the stock, and only Gold may change that.
  const needsGold = !gold && !!row?.stock?.length;
  const back = () => {
    if (busy) return;
    setError("");
    setAsked(null);
  };
  async function confirm() {
    if (!row || busy || needsGold || !canDelete) return;
    setBusy(true);
    setError("");
    try {
      const result = await remove(row, records.get(row.id));
      onDeleted(result.row, result.saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : words.edit("failed"));
      setBusy(false);
    }
  }
  return {
    busy,
    back,
    ask: () => row && setAsked(deleteTransactionQuestion(row, words)),
    cover:
      asked &&
      ((titleId: string) => (
        <QuestionFrame
          {...asked}
          titleId={titleId}
          busy={busy}
          error={canDelete ? error : workspaceCopy[words.lang].forbidden}
          note={needsGold && <GoldNote />}
          disabled={needsGold || !canDelete}
          onKeep={back}
          onConfirm={() => void confirm()}
        />
      )),
  };
}

/** Why its products can't be put back here. */
export function GoldNote() {
  const { lang } = useI18n();
  return (
    <p className="workspace-dialog-description">
      {workspaceCopy[lang].goldRequired} <GoldLink />
    </p>
  );
}

/** An income, an expense, a sale or a purchase. A sale with a bill has BillDialog. */
export function TransactionDialog({
  editor,
  defaultCurrency,
  enabled,
  ...place
}: TransactionFormProps & {
  editor: TransactionEditor;
  defaultCurrency: string;
  enabled: string[];
}) {
  const { ledger, session, canWrite, canDelete, categories, records } = place;
  const { onClose, onSaved, onRefresh } = place;
  const { lang } = useI18n();
  const words = useTallyWords();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const sending = useRef<AbortController | null>(null);
  const { row, action } = editor;
  const preset = editor.action === "create" ? editor.preset : undefined;
  const [first] = useState(() => ({
    kind: row?.kind ?? preset?.kind ?? ("sale" as TransactionKind),
    currency: row?.currency ?? preset?.currency ?? defaultCurrency,
    method: row ? (row.payment_method ?? null) : ("cash" as ReceiptMethod | null),
    amount: row ? money(BigInt(row.amount_minor)).replaceAll(",", "") : "",
    date: row?.date ?? preset?.date ?? localDateValue(),
    category: row?.category ?? "",
    note: row?.note ?? "",
  }));
  const [kind, setKind] = useState<TransactionKind>(first.kind);
  const [currency, setCurrency] = useState(first.currency);
  const [method, setMethod] = useState<ReceiptMethod | null>(first.method);
  const [amount, setAmount] = useState(first.amount);
  const [date, setDate] = useState(first.date);
  const [category, setCategory] = useState(first.category);
  const [note, setNote] = useState(first.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<TransactionChange | null>(null);
  const [conflict, setConflict] = useState(false);
  const removal = useDeleteStep(row, place);
  const current = row && records.get(row.id);
  // The same version gets a revision once the server has it.
  const stale =
    conflict ||
    !!(row && row.mutation_id !== current?.mutation_id && !retry && !busy && !removal.busy);
  const currencies = [...new Set(row ? [row.currency, ...enabled] : enabled)];
  const chooseCurrency =
    currencies.length > 1 || (currencies.length === 1 && currencies[0] !== currency);
  const disabled = !canWrite || stale || busy;
  const locked = disabled || !!retry;
  const stock = useStockPicker({
    vaultID: ledger.vault_id,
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
  const changed =
    stock.changed ||
    JSON.stringify({ kind, currency, method, amount, date, category, note }) !==
      JSON.stringify(first);

  useEffect(() => () => sending.current?.abort(), []);

  // Another refresh may confirm a successful save whose response was lost.
  useEffect(() => {
    const saved = retry && records.get(retry.id);
    if (!busy && retry && saved && confirmsTransaction(saved, retry)) onSaved(saved, true);
  }, [retry, records, busy, onSaved]);

  async function submit() {
    if (disabled || sending.current) return;
    if (!retry && stock.invalid) return setError(inventoryCopy[lang].invalid);
    const normalized = amountInput(amount);
    if (!normalized) return setError(c.amountInvalid);
    if (!validTransactionDate(date)) return setError(t.invalidDate);
    if (!retry && !currencies.includes(currency)) return setError(c.saveError);
    let change: TransactionChange;
    try {
      change =
        retry ??
        transactionChange(current ?? row, {
          kind,
          amount_minor: Number(minorUnits(normalized)),
          currency,
          date,
          category: category.trim(),
          note: note.trim(),
          ...(method && !isMetal(currency) ? { payment_method: method } : {}),
          ...(stock.lines.length || row?.stock?.length ? { stock: stock.lines } : {}),
        });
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
      if (!controller.signal.aborted) onSaved(saved, wasSaved(saved, change.base_revision));
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof WebApiError ? cause.status : 0;
      const unkept = notKept(cause, lang);
      if (unkept) setError(unkept);
      else if (cause instanceof WebLedgerError) {
        setRetry(null);
        setError(words.edit("failed"));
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

  const said = stale ? t.stale : error || (canWrite ? "" : c.saveError);
  return (
    <TallyDialog
      title={
        row
          ? t.edit
          : preset
            ? cashCopy[lang][incoming(preset.kind) ? "cashIn" : "cashOut"]
            : t.add
      }
      submit={retry ? c.retry : words.edit(row ? "save" : "saveNew")}
      ready={!disabled && (!row || changed || !!retry)}
      busy={busy}
      touched={changed}
      line={
        said
          ? { text: said, alert: true }
          : { text: row && !changed ? words.edit("unchanged") : "" }
      }
      remove={
        canDelete && row && !locked ? { label: words.edit("delete"), onPress: removal.ask } : null
      }
      cover={removal.cover ?? undefined}
      onBack={removal.back}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <div className="transaction-kinds" role="group" aria-label={t.type}>
        {transactionKinds.map((value) => (
          <button
            key={value}
            type="button"
            className={`workspace-button ${kind === value ? (incoming(value) ? "received" : "gave") : ""}`}
            aria-pressed={kind === value}
            disabled={locked || (stock.locked && kind !== value)}
            onClick={() => setKind(value)}
          >
            <Icon name={incoming(value) ? "down" : "up"} />
            {t[value]}
          </button>
        ))}
      </div>
      <div className="transaction-amount workspace-entry-amount">
        <label htmlFor="transaction-amount">
          <AmountLabel currency={chooseCurrency ? undefined : metalUnitLabel(currency, lang)}>
            {c.amount}
          </AmountLabel>
        </label>
        <div className="workspace-joined">
          <input
            id="transaction-amount"
            required
            dir="ltr"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            maxLength={24}
            placeholder="0.00"
            value={amount}
            disabled={locked}
            onChange={(event) => stock.manualAmount(asciiDigits(event.target.value))}
          />
          {chooseCurrency && (
            <SelectField
              dir="ltr"
              aria-label={c.currency}
              disabled={locked || stock.locked}
              value={currency}
              onValueChange={setCurrency}
              options={currencies.map((code) => ({
                value: code,
                label: metalUnitLabel(code, lang),
              }))}
            />
          )}
        </div>
      </div>
      {stock.picker}
      {!isMetal(currency) && (
        <ReceiptMethodPicker
          label={posCopy[lang].method}
          hint={t.methodHint}
          value={method}
          disabled={locked}
          onChange={(next) => setMethod(next ?? method)}
        />
      )}
      <DateField label={c.date} required disabled={locked} value={date} onChange={setDate} />
      <CategoryAndNote
        category={category}
        note={note}
        categories={categories}
        disabled={locked}
        onCategory={setCategory}
        onNote={setNote}
      />
    </TallyDialog>
  );
}

export function CategoryAndNote({
  category,
  note,
  categories,
  disabled,
  onCategory,
  onNote,
}: {
  category: string;
  note: string;
  categories: string[];
  disabled: boolean;
  onCategory: (value: string) => void;
  onNote: (value: string) => void;
}) {
  const { lang } = useI18n();
  const t = transactionsCopy[lang];
  const options = useMemo(
    () => categories.map((value) => <option key={value} value={value} />),
    [categories],
  );
  return (
    <>
      <label>
        {t.optional}
        <input
          dir="auto"
          type="text"
          list="transaction-categories"
          maxLength={60}
          placeholder={t.categoryExample}
          value={category}
          disabled={disabled}
          onChange={(event) => onCategory(event.target.value)}
        />
      </label>
      <datalist id="transaction-categories">{options}</datalist>
      <label>
        {workspaceCopy[lang].note}
        <textarea
          dir="auto"
          rows={2}
          maxLength={500}
          value={note}
          disabled={disabled}
          onChange={(event) => onNote(event.target.value)}
        />
      </label>
    </>
  );
}
