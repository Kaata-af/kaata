import { useEffect, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { inventoryChange, saveInventory, type InventoryChange } from "../../lib/web-inventory";
import {
  formatQuantity,
  parseQuantity,
  type InventoryRecord,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { priceText, unitPrice } from "./inventory-list";
import { localDateValue } from "./model";
import { Icon } from "./WorkspaceUI";

export type ProductEditor =
  | { action: "create"; product: null }
  | { action: "edit" | "history" | "adjust"; product: Product };
export function InventoryDialog({
  editor,
  current,
  vaultID,
  session,
  canWrite,
  enabled,
  movements,
  onSaved,
  onClose,
  onRefresh,
}: {
  editor: ProductEditor;
  current?: Product;
  vaultID: string;
  session: WebSession;
  canWrite: boolean;
  enabled: string[];
  movements: Movement[];
  onSaved: (record: InventoryRecord) => void;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang],
    tc = transactionsCopy[lang];
  const { product, action } = editor;
  const history = action === "history",
    adjust = action === "adjust";
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef<AbortController | null>(null);
  const [name, setName] = useState(product?.name ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [unit, setUnit] = useState(product?.unit ?? { en: "piece", fa: "عدد", ps: "دانه" }[lang]);
  const [currency, setCurrency] = useState(product?.currency ?? enabled[0]);
  const [cost, setCost] = useState(priceText(product?.cost_minor ?? 0));
  const [price, setPrice] = useState(priceText(product?.price_minor ?? 0));
  const [opening, setOpening] = useState(formatQuantity(product?.opening_milli ?? 0));
  const [low, setLow] = useState(formatQuantity(product?.low_milli ?? 0));
  const [archived, setArchived] = useState(product?.archived ?? false);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(localDateValue());
  const [direction, setDirection] = useState<"receive" | "remove">("receive");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<InventoryChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(50);
  const stale = !!product && current?.revision !== product.revision && !retry;
  const qty = parseQuantity(amount);
  const delta = (qty ?? 0) * (direction === "receive" ? 1 : -1);
  const after = (current?.on_hand_milli ?? 0) + delta;
  const currencies = [...new Set([...enabled, currency])];
  const disabled = busy || !canWrite || stale;
  const locked = disabled || !!retry;
  const title = history ? t.history : adjust ? t.adjust : product ? t.edit : t.add;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      sending.current?.abort();
      element.close();
    };
  }, []);
  function build() {
    if (adjust && product)
      return inventoryChange(
        {
          kind: "adjustment",
          product_id: product.id,
          delta_milli: delta,
          date,
          note: reason.trim(),
        },
        crypto.randomUUID(),
        0,
      );
    return inventoryChange(
      {
        kind: "product",
        name: name.trim(),
        sku: sku.trim(),
        unit: unit.trim(),
        category: category.trim(),
        currency,
        price_minor: unitPrice(price) ?? -1,
        cost_minor: unitPrice(cost) ?? -1,
        opening_milli: parseQuantity(opening) ?? -1,
        low_milli: parseQuantity(low) ?? -1,
        archived,
      },
      product?.id ?? crypto.randomUUID(),
      product?.revision ?? 0,
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || sending.current || history) return;
    let change: InventoryChange;
    try {
      change = retry ?? build();
    } catch {
      setError(t.invalid);
      return;
    }
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const saved = await saveInventory({ session, vaultID, signal: controller.signal }, change);
      if (!controller.signal.aborted) onSaved(saved);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof WebApiError && [400, 401, 403, 404, 409, 422].includes(cause.status)) {
        setRetry(null);
        setError(
          cause.code === "sku_in_use"
            ? t.duplicate
            : cause.status === 409
              ? t.conflict
              : cause.status === 403
                ? c.forbidden
                : c.saveError,
        );
      } else {
        setRetry(change);
        setError(tc.uncertain);
      }
      onRefresh();
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog inventory-dialog"
      aria-labelledby="inventory-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2 id="inventory-title">{title}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={c.close}
            onClick={onClose}
            disabled={busy}
          >
            <Icon name="close" />
          </button>
        </div>
        {current && (
          <div className="inventory-current">
            <strong>
              <bdi>{current.name}</bdi>
            </strong>
            <span>
              {t.balance} <bdi dir="ltr">{formatQuantity(current.on_hand_milli)}</bdi>{" "}
              <bdi>{current.unit}</bdi>
            </span>
          </div>
        )}
        {history ? (
          <>
            <p className="workspace-dialog-description">{t.historyHint}</p>
            <ul className="inventory-history">
              {movements.slice(0, limit).map((m) => (
                <li key={m.kind + ":" + m.id}>
                  <div>
                    <strong>
                      {m.kind === "sale" || m.kind === "purchase" ? tc[m.kind] : t[m.kind]}
                    </strong>
                    {m.date && <time dir="ltr">{m.date}</time>}
                    {m.note && <p dir="auto">{m.note}</p>}
                  </div>
                  <strong data-in={m.delta_milli > 0} dir="ltr">
                    {m.delta_milli > 0 ? "+" : ""}
                    {formatQuantity(m.delta_milli)}
                  </strong>
                </li>
              ))}
            </ul>
            {!movements.length && <p>{t.noMovements}</p>}
            {movements.length > limit && (
              <button
                type="button"
                className="workspace-button inventory-more"
                onClick={() => setLimit((value) => value + 50)}
              >
                {tc.more}
              </button>
            )}
          </>
        ) : (
          <fieldset disabled={locked}>
            {adjust ? (
              <>
                <div className="workspace-direction-toggle">
                  {(["receive", "remove"] as const).map((key) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={direction === key}
                      className={direction === key ? (key === "receive" ? "received" : "gave") : ""}
                      onClick={() => setDirection(key)}
                    >
                      {t[key]}
                    </button>
                  ))}
                </div>
                <div className="inventory-pair">
                  <label>
                    {t.qty} · {product?.unit}
                    <input
                      required
                      autoFocus
                      inputMode="decimal"
                      maxLength={16}
                      dir="ltr"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    {c.date}
                    <input
                      required
                      type="date"
                      min="1900-01-01"
                      max={localDateValue()}
                      dir="ltr"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  {t.reason}
                  <input
                    required
                    dir="auto"
                    maxLength={250}
                    value={reason}
                    placeholder={t.reasonHint}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                {!!qty && (
                  <div className="inventory-result" data-negative={after < 0} aria-live="polite">
                    {t.after}{" "}
                    <strong>
                      <bdi dir="ltr">{formatQuantity(after)}</bdi> <bdi>{product?.unit}</bdi>
                    </strong>
                    {after < 0 && <p>{t.negativeHint}</p>}
                  </div>
                )}
              </>
            ) : (
              <>
                <label>
                  {t.product}
                  <input
                    required
                    autoFocus
                    dir="auto"
                    value={name}
                    maxLength={100}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <div className="inventory-pair">
                  <label>
                    {t.sku}
                    <input
                      dir="auto"
                      maxLength={50}
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                    />
                  </label>
                  <label>
                    {tc.category}
                    <input
                      dir="auto"
                      maxLength={60}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    />
                  </label>
                  <label>
                    {t.unit}
                    <input
                      required
                      dir="auto"
                      disabled={!!product}
                      placeholder={t.unitHint}
                      maxLength={20}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                    />
                  </label>
                  <label>
                    {c.currency}
                    <SelectField
                      value={currency}
                      disabled={locked}
                      dir="ltr"
                      onValueChange={(next) => {
                        if (next !== currency) {
                          setCurrency(next);
                          setPrice("");
                          setCost("");
                        }
                      }}
                      options={currencies.map((value) => ({ value, label: value }))}
                    />
                  </label>
                  <label>
                    {t.price}
                    <input
                      required
                      inputMode="decimal"
                      maxLength={18}
                      dir="ltr"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                    />
                  </label>
                  <label>
                    {t.cost}
                    <input
                      required
                      inputMode="decimal"
                      maxLength={18}
                      dir="ltr"
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                    />
                  </label>
                  <label>
                    {t.opening}
                    <input
                      required
                      disabled={!!product}
                      inputMode="decimal"
                      maxLength={16}
                      dir="ltr"
                      value={opening}
                      onChange={(e) => setOpening(e.target.value)}
                    />
                  </label>
                  <label>
                    {t.lowAt}
                    <input
                      required
                      inputMode="decimal"
                      maxLength={16}
                      dir="ltr"
                      value={low}
                      onChange={(e) => setLow(e.target.value)}
                    />
                  </label>
                </div>
                {product && (
                  <div className="inventory-archive">
                    <label className="inventory-check">
                      <input
                        type="checkbox"
                        checked={archived !== product.archived}
                        onChange={(e) =>
                          setArchived(e.target.checked ? !product.archived : product.archived)
                        }
                      />
                      {product.archived ? t.restore : t.archive}
                    </label>
                    {!product.archived && <small>{t.archiveHint}</small>}
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}
        {!history && (error || stale || !canWrite) && (
          <p role="alert" className="workspace-form-error">
            {stale ? t.conflict : error || c.forbidden}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button" onClick={onClose} disabled={busy}>
            {history || stale ? c.close : c.cancel}
          </button>
          {!history && (
            <button type="submit" className="workspace-button primary" disabled={disabled}>
              {busy ? c.saving : retry ? c.retry : c.save}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
