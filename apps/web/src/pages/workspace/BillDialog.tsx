// The form of a saved bill: its lines, the discount, what was paid, the day, the
// payment method and the notes. Its number, customer and currency stay. A bill with
// money still open changes the customer's account in the same save.
import { Lock, Minus, Plus } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import {
  addBillProduct,
  BILL_ITEM_LIMIT,
  billBookCopy,
  billNumber,
  blankLine,
  formatQuantity,
  nextBillNumber,
  parseQuantity,
  unreadableQuantity,
  readBillLine,
  stockTotal,
  type BillDraft,
  type BillRow,
} from "../../lib/mobile-domain";
import { commaText } from "../../lib/mobile-stock";
import {
  prepareWebBillEdit,
  savePreparedWebBillEdit,
  type PreparedWebBillEdit,
  type WebBillEditReason,
} from "../../lib/web-bill-edit";
import { correctWebTransaction } from "../../lib/web-book-corrections";
import { saveSales } from "../../lib/web-record-saves";
import { isTransferAccount } from "../../lib/web-transfer";
import { posSaleChange } from "./inventory-pos-model";
import { wrongCost } from "./stock-sale";
import { WebApiError } from "../../lib/web-auth";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { saleRefusal, savedBefore } from "./sale-refusal";
import { stockWebCopy } from "./stock-web-copy";
import { notKept } from "./unsent-copy";
import { useToast } from "../../components/Toast";
import { confirmsTransaction, type Transaction, type TransactionChange } from "../../lib/web-transactions";
import {
  accountEffect,
  linesFixed,
  mayOwe,
  newBillInput,
  openBillForm,
  readBillForm,
  type BillForm,
} from "./bill-form";
import { openMoney } from "./book-questions";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { posCopy } from "./inventory-pos-copy";
import { inventoryCopy } from "./inventory-copy";
import { LineCost } from "./LineCost";
import { filterStock } from "./inventory-list";
import { asciiDigits, fieldDigits, money } from "./model";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { TallyDialog } from "./TallyFields";
import { useTallyWords } from "./tally-words";
import {
  CategoryAndNote,
  GoldNote,
  useDeleteStep,
  type TransactionFormProps,
} from "./TransactionDialog";
import { transactionsCopy } from "./transactions-copy";
import { useOnline } from "./use-feed";
import { InventoryModuleVisible, useInventory } from "./use-inventory";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import "./InventoryPOS.css";
import "./BillDialog.css";

type Line = BillDraft["items"][number];

export function BillDialog({ row, ...place }: TransactionFormProps & { row: Transaction & BillRow }) {
  const { ledger, session, canWrite, canDelete, categories, records } = place;
  const { onClose, onSaved, onRefresh } = place;
  const { lang } = useI18n();
  const words = useTallyWords();
  const toast = useToast();
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const p = posCopy[lang];
  const b = billBookCopy[lang];
  const again = row.deleted;
  const [first] = useState(() => openBillForm(row));
  const [newRetry, setNewRetry] = useState<TransactionChange | null>(null);
  const [form, setForm] = useState<BillForm>(first);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [retry, setRetry] = useState<PreparedWebBillEdit | null>(null);
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  const removal = useDeleteStep(row, place);
  const gold = useContext(WebProAccess) === "active";
  const { bill, currency } = row;
  const { draft } = form;
  const number = useMemo(() => again
    ? newRetry?.bill?.number ?? nextBillNumber([...records.values(), row])
    : billNumber(row.id, bill), [again, bill, newRetry, records, row]);
  const fixed = linesFixed(row);
  // Changing products moves stock, and that belongs to Gold.
  const noStock = !gold && !!row.stock?.length;
  const part = !again && !!bill.checkout_id;
  const current = records.get(row.id);
  // The same version gets a revision once the server has it.
  const stale =
    conflict || (!again && row.mutation_id !== current?.mutation_id && !retry && !busy && !removal.busy);
  const waiting = !again && current?.revision === 0;
  const disabled = !canWrite || stale || waiting || busy;
  const locked = disabled || !!retry || !!newRetry;
  const changed = useMemo(() => JSON.stringify(form) !== JSON.stringify(first), [form, first]);
  const read = readBillForm(form);
  const mode = draft.paid === null ? "full" : draft.paid === "0" ? "unpaid" : "partial";

  const change = (patch: Partial<BillForm>) => {
    setForm((old) => ({ ...old, ...patch }));
    setError("");
  };
  const edit = (patch: Partial<BillDraft>) => change({ draft: { ...draft, ...patch } });
  const revise = (key: number, patch: Partial<Line>) =>
    edit({ items: draft.items.map((line) => (line.key === key ? { ...line, ...patch } : line)) });

  // Another refresh may confirm a save whose answer was lost.
  useEffect(() => {
    const change = newRetry ?? retry?.change;
    const saved = change && records.get(change.id);
    if (!busy && change && saved && confirmsTransaction(saved, change)) onSaved(saved, true);
  }, [retry, newRetry, records, busy, onSaved]);

  const grouped = commaText(lang, ...draft.items.map((line) => line.quantity));
  const reasons: Record<WebBillEditReason, string> = {
    changed: words.edit("changedSince"),
    not_bill: words.edit("failed"),
    invalid: b.invalidTotal,
    checkout_payment_locked: p.splitFullPayment,
    private_customer_required: b.customerUnavailable,
    forbidden: c.forbidden,
    pro_required: c.goldRequired,
    credit_limit_exceeded: b.creditLimit,
    product_missing: p.unavailable,
    pending: t.uncertain,
    unavailable: bill.entry_id ? b.balanceLocked : words.edit("failed"),
  };

  async function submit() {
    if (disabled || sending.current) return;
    // The row as it was opened, or its newer answer to the same change.
    const base = current ?? row;
    const notes = { category: form.category.trim(), note: form.note.trim() };
    let ready = retry;
    if (!again && !ready && !fixed) {
      if (!read.input) return;
      const prepared = prepareWebBillEdit({ ...base, ...notes }, read.input);
      if (!prepared.ok) return setError(reasons[prepared.reason]);
      ready = prepared.edit;
    }
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    const target = { session, ledger, signal: controller.signal };
    try {
      if (again) {
        let change = newRetry;
        if (!change) {
          const customer = ledger.people.find((person) =>
            person.user_id === draft.customerId && person.relationship_id === bill.relationship_id &&
            isTransferAccount(person));
          const prepared = newBillInput(row, form, customer);
          if ("error" in prepared) return setError(grouped ?? b[prepared.error]);
          change = posSaleChange(prepared.input, [...records.values(), row]);
        }
        try {
          const [saved] = await saveSales(target, [change]);
          if (!controller.signal.aborted) onSaved(saved, saved.revision > 0);
        } catch (cause) {
          if (controller.signal.aborted) return;
          if (savedBefore(cause)) {
            // It arrived the first time, and somebody changed it since.
            toast.push(stockWebCopy[lang].savedBefore, "success");
            onRefresh();
            return onClose();
          }
          const unkept = notKept(cause, lang);
          // A refusal of the second try says nothing about the first one, unless the server
          // looked for it.
          const refused = newRetry && saleRefusal(cause, true, lang);
          if (refused?.clear) {
            setNewRetry(null);
            setError(refused.message);
          } else if (newRetry) setError(t.uncertain);
          else if (unkept || cause instanceof WebLedgerError ||
            (cause instanceof WebApiError && cause.status >= 400 && cause.status < 500)) {
            setNewRetry(null);
            setError(unkept ?? c.saveError);
          } else {
            setNewRetry(change);
            setError(t.uncertain);
          }
          onRefresh();
        }
        return;
      }
      const result = ready
        ? await savePreparedWebBillEdit(target, ready)
        : await correctWebTransaction(
            target,
            row,
            {
              ...base,
              ...notes,
              date: draft.date,
              payment_method: form.method ?? base.payment_method,
            },
            base,
          );
      if (controller.signal.aborted) return;
      if (result.ok)
        return onSaved("bill" in result ? result.bill : result.row, result.state === "saved");
      setError(reasons[result.reason]);
      setRetry(result.reason === "pending" ? ready : null);
      if (result.reason === "changed") setConflict(true);
      if (result.reason === "pro_required") refreshWebProDisplays();
      onRefresh();
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const effect = again ? (read.due ? "willPost" : null) : accountEffect(row, read);
  const problem =
    changed && !fixed && read.problem
      ? read.problem === "date"
        ? t.invalidDate
        : read.problem === "cost"
          ? (wrongCost(draft, lang)?.text ?? "")
          : (read.problem === "invalidItem" && grouped) || b[read.problem]
      : "";
  const said = waiting ? b.pending : stale ? words.edit("changedSince") : error || (canWrite ? "" : c.forbidden);
  const amount = (minor: number) => <bdi dir="ltr">{words.amount(minor, currency)}</bdi>;
  const { total, due } = read;

  return (
    <TallyDialog
      title={`${again ? b.create : b.edit} ${number}`}
      submit={retry || newRetry ? c.retry : again ? b.save : words.edit("save")}
      ready={!disabled && (!!retry || !!newRetry || ((changed || again) && (fixed || !!read.input)))}
      busy={busy}
      touched={changed}
      line={
        said
          ? { text: said, alert: true }
          : { text: problem || (effect ? b[effect] : changed || again ? "" : words.edit("unchanged")) }
      }
      remove={!again && canDelete && !locked ? { label: words.edit("delete"), onPress: removal.ask } : null}
      cover={removal.cover ?? undefined}
      onBack={removal.back}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <div className="tally-form-person">
        <span className="tally-form-label">{words.edit("customer")}</span>
        <div>
          <strong>
            <bdi dir="auto">{bill.customer || b.walkIn}</bdi>
          </strong>
          <Lock className="tally-form-lock" aria-hidden="true" />
        </div>
        {!again && openMoney(row) > 0 && <p className="tally-form-help">{words.edit("billCustomer")}</p>}
      </div>
      {part && <p className="tally-form-help">{t.billedPart.replace("{currency}", currency)}</p>}
      <div className="bill-lines">
        {fixed && <p className="tally-form-help">{b.unmatchedStock}</p>}
        {noStock && !fixed && <GoldNote />}
        <ul className="pos-lines">
          {draft.items.map((line) => (
            <BillLine
              key={line.key}
              line={line}
              currency={currency}
              only={draft.items.length === 1}
              locked={locked || fixed || (noStock && !!line.productId)}
              onChange={(patch) => revise(line.key, patch)}
              onRemove={() => edit({ items: draft.items.filter(({ key }) => key !== line.key) })}
            />
          ))}
        </ul>
        {!fixed && draft.items.length < BILL_ITEM_LIMIT && (
          <AddLine
            vaultID={ledger.vault_id}
            draft={draft}
            open={picking}
            disabled={locked}
            onOpen={setPicking}
            onAdd={(items) => {
              edit({ items });
              setPicking(false);
            }}
          />
        )}
      </div>
      {!fixed && (
        <label>
          {b.discount}
          <span className="workspace-joined">
            <input
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              placeholder="0"
              value={draft.discount}
              disabled={locked}
              aria-invalid={read.problem === "invalidDiscount" || undefined}
              onChange={(event) => edit({ discount: asciiDigits(event.target.value) })}
            />
            <SelectField
              dir="ltr"
              aria-label={`${b.discount} · ${c.currency}`}
              value={draft.percent ? "percent" : "amount"}
              disabled={locked}
              onValueChange={(value) => edit({ percent: value === "percent" })}
              options={[
                { value: "amount", label: currency },
                { value: "percent", label: "%" },
              ]}
            />
          </span>
        </label>
      )}
      {!fixed && mayOwe(row) && (
        <div className="pos-choice" role="group" aria-label={b.payment}>
          <span>{b.payment}</span>
          <div className="workspace-segments">
            {(["full", "partial", "unpaid"] as const).map((choice) => (
              <button
                key={choice}
                type="button"
                aria-pressed={mode === choice}
                disabled={locked}
                onClick={() =>
                  change({
                    draft: {
                      ...draft,
                      paid: choice === "full" ? null : choice === "unpaid" ? "0" : "",
                    },
                    // Money that came in for the first time is cash until somebody says so.
                    method: form.method ?? (choice === "unpaid" ? null : "cash"),
                  })
                }
              >
                {choice === "partial" ? p.partial : b[choice]}
              </button>
            ))}
          </div>
        </div>
      )}
      {!fixed && mode === "partial" && (
        <label>
          {b.advance}
          <span className="workspace-joined">
            <input
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              placeholder="0.00"
              value={draft.paid ?? ""}
              disabled={locked}
              aria-invalid={read.problem === "invalidPaid" || undefined}
              onChange={(event) => edit({ paid: asciiDigits(event.target.value) })}
            />
            <span dir="ltr">{currency}</span>
          </span>
        </label>
      )}
      {!fixed && (
        <dl className="bill-sum">
          <div>
            <dt>{b.total}</dt>
            <dd>{total === null ? "—" : amount(total)}</dd>
          </div>
          <div data-due={!!due || undefined}>
            <dt>{b.due}</dt>
            <dd>{due === null ? "—" : amount(due)}</dd>
          </div>
        </dl>
      )}
      {mode !== "unpaid" && (
        <ReceiptMethodPicker
          label={p.method}
          hint={t.methodHint}
          value={form.method}
          disabled={locked}
          onChange={(next) => change({ method: next ?? form.method })}
        />
      )}
      <DateField
        label={c.date}
        required
        value={draft.date}
        // An old bill with separate products keeps the day of its open money.
        disabled={locked || (fixed && !!bill.entry_id)}
        onChange={(date) => edit({ date })}
      />
      <CategoryAndNote
        category={form.category}
        note={form.note}
        categories={categories}
        disabled={locked}
        onCategory={(category) => change({ category })}
        onNote={(note) => change({ note })}
      />
    </TallyDialog>
  );
}

function BillLine({
  line,
  currency,
  only,
  locked,
  onChange,
  onRemove,
}: {
  line: Line;
  currency: string;
  /** A bill keeps at least one line. */
  only: boolean;
  locked: boolean;
  onChange: (patch: Partial<Line>) => void;
  onRemove: () => void;
}) {
  const { lang } = useI18n();
  const b = billBookCopy[lang];
  const p = posCopy[lang];
  const words = useTallyWords();
  const quantity = parseQuantity(line.quantity);
  const name = [line.name || b.item, line.size && `(${line.size})`].filter(Boolean).join(" ");
  const { qty_milli, unit_minor } = readBillLine(line);
  const value =
    qty_milli && unit_minor ? stockTotal([{ product_id: "", qty_milli, unit_minor }]) : 0;
  const step = (by: number) => {
    if (unreadableQuantity(line.quantity)) return;
    const next = (quantity ?? 0) + by * 1000;
    if (next > 0 && parseQuantity(formatQuantity(next))) onChange({ quantity: formatQuantity(next) });
  };
  return (
    <li>
      <div className="pos-line-name">
        {line.productId ? (
          <strong>
            <bdi>{name}</bdi>
          </strong>
        ) : (
          <input
            className="bill-line-name"
            dir="auto"
            maxLength={100}
            aria-label={b.item}
            placeholder={b.item}
            value={line.name}
            disabled={locked}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        )}
        <span>{value && Number.isSafeInteger(value) ? <bdi dir="ltr">{words.amount(value, currency)}</bdi> : "—"}</span>
        <button
          type="button"
          className="workspace-icon-button bill-line-remove"
          aria-label={`${b.remove} · ${name}`}
          title={b.remove}
          disabled={locked || only}
          onClick={onRemove}
        >
          <Icon name="trash" />
        </button>
      </div>
      <div className="pos-line-fields">
        <div className="pos-stepper" role="group" aria-label={`${b.quantity} · ${name}`}>
          <button
            type="button"
            aria-label={`${p.less} · ${name}`}
            disabled={locked || !quantity || quantity <= 1000}
            onClick={() => step(-1)}
          >
            <Minus />
          </button>
          <input
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            maxLength={18}
            aria-label={`${b.quantity} · ${name}`}
            style={fieldDigits(line.quantity)}
            value={line.quantity}
            aria-invalid={!quantity || (!!line.size_id && quantity % 1000 !== 0)}
            disabled={locked}
            onChange={(event) => onChange({ quantity: asciiDigits(event.target.value) })}
          />
          <button
            type="button"
            aria-label={`${p.more} · ${name}`}
            disabled={locked}
            onClick={() => step(1)}
          >
            <Plus />
          </button>
        </div>
        {!line.productId && (
          <span className="pos-line-word" aria-hidden="true">
            {b.price}
          </span>
        )}
        <span className="workspace-joined">
          <input
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            maxLength={20}
            placeholder="0.00"
            aria-label={`${b.price} · ${name}`}
            value={line.price}
            disabled={locked}
            onChange={(event) => onChange({ price: asciiDigits(event.target.value) })}
          />
          <span dir="ltr">{currency}</span>
        </span>
      </div>
      <LineCost line={line} currency={currency} disabled={locked} onChange={onChange} />
    </li>
  );
}

/** Another product from the stock, or a line that is typed. */
function AddLine({
  vaultID,
  draft,
  open,
  disabled,
  onOpen,
  onAdd,
}: {
  vaultID: string;
  draft: BillDraft;
  open: boolean;
  disabled: boolean;
  onOpen: (open: boolean) => void;
  onAdd: (items: Line[]) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const b = billBookCopy[lang];
  const [query, setQuery] = useState("");
  const online = useOnline();
  const shown = useContext(InventoryModuleVisible);
  const inventory = useInventory(vaultID, open, online);
  const next = Math.max(-1, ...draft.items.map(({ key }) => key)) + 1;
  const used = new Set(draft.items.map(({ productId }) => productId));
  const choices = open
    ? filterStock(inventory.view?.products ?? [], query, "active")
        .filter(({ id }) => !used.has(id))
        .sort((x, y) => x.name.localeCompare(y.name, lang))
        .slice(0, 60)
    : [];
  return (
    <div className="stock-picker bill-add">
      <div className="bill-add-buttons">
        {shown && inventory.access.use && (
          <button
            type="button"
            className="workspace-button"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => {
              setQuery("");
              onOpen(!open);
            }}
          >
            <Icon name={open ? "close" : "inventory"} />
            {open ? c.close : b.addStock}
          </button>
        )}
        <button
          type="button"
          className="workspace-button"
          disabled={disabled}
          onClick={() => onAdd([...draft.items, blankLine(next)])}
        >
          <Icon name="plus" />
          {b.manual}
        </button>
      </div>
      {open && (
        <div className="stock-options">
          <input
            type="search"
            dir="auto"
            className="inventory-search"
            placeholder={t.search}
            aria-label={t.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {inventory.view ? (
            <ul>
              {choices.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onAdd(addBillProduct(draft, product, next))}
                  >
                    <span>
                      <bdi>{product.name}</bdi>
                    </span>
                    <span>
                      <bdi dir="ltr">
                        {money(BigInt(product.price_minor))} {product.currency}
                      </bdi>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <small role="status">{inventory.failed ? t.error : t.loading}</small>
          )}
          {inventory.view && !choices.length && <small>{query ? t.noResults : t.noChoices}</small>}
        </div>
      )}
    </div>
  );
}
