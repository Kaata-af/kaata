import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import { inventoryChange } from "../../lib/web-inventory";
import type { WebLedger } from "../../lib/web-ledger";
import { preparePhoto, type MediaRow } from "../../lib/web-tally-media";
import {
  saveInventoryWithPhoto,
  type InventorySubmission,
  type ProductPhotoChange,
} from "../../lib/web-product-photo";
import {
  formatQuantity,
  metalUnitLabel,
  originalFactor,
  parseQuantity,
  type InventoryRecord,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import { commaText } from "../../lib/mobile-stock";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { priceText, unitPrice } from "./inventory-list";
import { asciiDigits, localDateValue } from "./model";
import { AmountLabel, Icon } from "./WorkspaceUI";
import { ProductPhoto } from "./ProductPhoto";
import { tallyMediaCopy } from "./tally-media-copy";
import { notKept, unsentCopy } from "./unsent-copy";
import { correction, keptSizes } from "./stock-draft";
import { changeText, countText, StockCount } from "./StockCount";
import { StockHistory, type StockLinks } from "./StockHistory";
import { undoInventoryAdjustment } from "../../lib/web-inventory-undo";
import { removeProductQuestion, undoAdjustQuestion } from "./book-questions";
import { QuestionStep } from "./QuestionStep";
import { useTallyWords } from "./tally-words";
import { refreshWebProDisplays } from "./WebPro";

export type ProductEditor =
  | { action: "create"; product: null }
  | { action: "edit" | "history" | "adjust"; product: Product };
export function InventoryDialog({
  editor,
  current,
  ledger,
  session,
  photoRow,
  photosFailed,
  retryPhotos,
  online,
  canWrite,
  enabled,
  movements,
  onSaved,
  onClose,
  onRefresh,
  ...links
}: StockLinks & {
  editor: ProductEditor;
  current?: Product;
  ledger: WebLedger;
  session: WebSession;
  photoRow?: MediaRow;
  photosFailed: boolean;
  retryPhotos: () => void;
  online: boolean;
  canWrite: boolean;
  enabled: string[];
  movements: Movement[];
  onSaved: (record: InventoryRecord, photoPending?: boolean, sent?: boolean) => void;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang],
    tc = transactionsCopy[lang];
  const { product, action } = editor;
  const vaultID = ledger.vault_id;
  const history = action === "history",
    adjust = action === "adjust";
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef<AbortController | null>(null);
  const [name, setName] = useState(product?.name ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [unit, setUnit] = useState(product?.unit ?? { en: "piece", fa: "عدد", ps: "دانه" }[lang]);
  const [currency, setCurrency] = useState(product?.currency ?? enabled[0]);
  const [cost, setCost] = useState(product?.derivedCost ? "" : priceText(product?.cost_minor ?? 0));
  const [price, setPrice] = useState(priceText(product?.price_minor ?? 0));
  const [opening, setOpening] = useState(formatQuantity(product?.opening_milli ?? 0));
  const [low, setLow] = useState(formatQuantity(product?.low_milli ?? 0));
  const words = useTallyWords();
  const [removing, setRemoving] = useState(false);
  const [undo, setUndo] = useState<{ m: Movement; revision: number; after: number }>();
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set());
  const archived = product?.archived ?? false;
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(localDateValue());
  const [direction, setDirection] = useState<"receive" | "remove">("receive");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<InventorySubmission | null>(null);
  const [photo, setPhoto] = useState<ProductPhotoChange | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const existing = photoRow?.items[0];
  const canChangePhoto = online && canWrite && (!product || !!photoRow?.writable);
  const [photoConflict, setPhotoConflict] = useState(false);
  const pendingPhoto = !!retry?.confirmed;
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(50);
  // The same version gets a revision once the server has it.
  const stale = !!product && current?.mutation_id !== product.mutation_id && !retry;
  const qty = parseQuantity(amount);
  const delta = (qty ?? 0) * (direction === "receive" ? 1 : -1);
  // A correction counts in the unit of the product, its stock in the smallest size.
  const after = (current?.on_hand_milli ?? 0) + delta * (current ? originalFactor(current) : 1);
  const whole = !product?.sizes || !qty || qty % 1000 === 0;
  const currencies = [...new Set([...enabled, currency])];
  const chooseCurrency = currencies.length > 1;
  const disabled = busy || !canWrite || stale || photoConflict;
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
  async function choosePhoto(file: File) {
    if (locked || !canChangePhoto || sending.current) return;
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const draft = await preparePhoto(file);
      if (!controller.signal.aborted) setPhoto({ previousId: existing?.id ?? null, draft });
    } catch {
      if (!controller.signal.aborted) setError(tallyMediaCopy[lang].fileError);
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function build() {
    if (adjust && product)
      return inventoryChange(
        correction(product, delta, date, reason.trim()),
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
        cost_minor: cost.trim() ? unitPrice(cost) ?? -1 : 0,
        opening_milli: parseQuantity(opening) ?? -1,
        low_milli: parseQuantity(low) ?? -1,
        archived,
        ...keptSizes(current, currency),
      },
      product?.id ?? crypto.randomUUID(),
      current?.revision ?? 0,
    );
  }
  async function reverse() {
    if (!undo || !current || disabled || sending.current || !links.stock || !links.permissions) return;
    if (current.on_hand_milli - undo.m.delta_milli !== undo.after)
      return setError(words.edit("changedSince"));
    if (!online) return setError(words.edit("needsInternet"));
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await undoInventoryAdjustment(session, vaultID, undo.m.id, undo.revision, {
        signal: controller.signal,
        snapshot: { rows: links.stock.values(), permissions: links.permissions,
          supportsAdjustmentUndo: !!links.supportsUndo },
      });
      if (controller.signal.aborted || !isSameWebSession(getWebSession(), session)) return;
      if (result.ok || result.reason === "already_undone") {
        setUndone((ids) => new Set(ids).add(undo.m.id));
        setUndo(undefined);
      } else {
        setError(result.reason === "negative_stock" ? words.edit("undoAdjustShort")
          : result.reason === "pending" ? words.edit("undoAdjustLater")
          : result.reason === "forbidden" ? c.forbidden
          : result.reason === "pro_required" ? c.goldRequired
          : result.reason === "changed" ? words.edit("changedSince") : words.edit("failed"));
      }
      onRefresh();
    } finally {
      sending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function keep() {
    if (busy) return;
    if (retry) return onClose();
    setRemoving(false);
    setUndo(undefined);
    setError("");
  }
  async function submit(event?: FormEvent, listOnly = false) {
    event?.preventDefault();
    if (disabled || sending.current || history) return;
    if (adjust && !whole) return setError(t.wholeOnly);
    let submission: InventorySubmission;
    try {
      submission = retry ?? (listOnly && current
        ? { change: inventoryChange({ ...current, archived: !current.archived }, current.id, current.revision), photo: null }
        : { change: build(), photo });
    } catch {
      setError(commaText(lang, ...(adjust ? [amount] : [opening, low])) ?? t.invalid);
      return;
    }
    if (submission.photo && !online) return setError(unsentCopy[lang].media);
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await saveInventoryWithPhoto(
        { session, ledger, signal: controller.signal },
        submission,
        adjust ? undefined : current,
        product?.name,
      );
      if (controller.signal.aborted || !isSameWebSession(getWebSession(), session)) return;
      if ("photoError" in result) {
        setRetry({ ...submission, confirmed: result.record });
        const failure = result.photoError;
        if (failure instanceof WebApiError && failure.code === "pro_required")
          refreshWebProDisplays();
        const changed = failure instanceof WebApiError && failure.code === "product_photo_changed";
        setPhotoConflict(changed);
        setError(changed ? t.photoChanged : t.photoPartial);
        onSaved(result.record, true);
      } else onSaved(result.record, false, result.record.revision > submission.change.base_revision);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const unkept = notKept(cause, lang);
      if (unkept) setError(unkept);
      else if (
        cause instanceof WebApiError &&
        [400, 401, 403, 404, 409, 422].includes(cause.status)
      ) {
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
        setRetry(submission);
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
      aria-labelledby={removing || undo ? "inventory-question" : "inventory-title"}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) removing || undo ? keep() : onClose();
      }}
    >
      {(removing || undo) && product && (
        <QuestionStep
          titleId="inventory-question"
          words={words}
          question={undo ? undoAdjustQuestion(
            product.sizes ? changeText(product, undo.m, lang)
              : formatQuantity(undo.m.delta_milli) + " " + product.unit,
            countText(product, undo.after, lang), undo.m.date, undo.m.note,
          ) : removeProductQuestion(product)}
          error={stale ? t.conflict : !canWrite ? c.forbidden : error}
          disabled={disabled}
          busy={busy}
          onKeep={keep}
          onConfirm={() => undo ? void reverse() : void submit(undefined, true)}
        />
      )}
      <form hidden={!!undo || removing} onSubmit={submit}>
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
            {(history || adjust) && existing && (
              <ProductPhoto vaultID={vaultID} session={session} item={existing} />
            )}
            <strong>
              <bdi>{current.name}</bdi>
            </strong>
            <span>
              {t.balance} <StockCount product={current} milli={current.on_hand_milli} />
            </span>
          </div>
        )}
        {product && photosFailed && (
          <div className="inventory-photo-error" role="alert">
            {t.photoUnavailable}
            <button
              className="workspace-button"
              type="button"
              disabled={busy}
              onClick={retryPhotos}
            >
              {c.retry}
            </button>
          </div>
        )}
        {history ? (
          <>
            <p className="workspace-dialog-description">{t.historyHint}</p>
            {current && (
              <StockHistory ledger={ledger} session={session} product={current} links={links}
                movements={movements.slice(0, limit)} canWrite={canWrite} undone={undone}
                onAsk={(m, revision) => {
                  setError("");
                  setUndo({ m, revision, after: current.on_hand_milli - m.delta_milli });
                }} />
            )}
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
                <div className="workspace-segments">
                  {(["receive", "remove"] as const).map((key) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={direction === key}
                      onClick={() => setDirection(key)}
                    >
                      {key === "receive" ? (
                        <Plus aria-hidden="true" />
                      ) : (
                        <Minus aria-hidden="true" />
                      )}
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
                      onChange={(e) => setAmount(asciiDigits(e.target.value))}
                    />
                  </label>
                  <DateField
                    label={c.date}
                    required
                    max={localDateValue()}
                    value={date}
                    onChange={setDate}
                  />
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
                {!!qty && whole && (
                  <div className="inventory-result" data-negative={after < 0} aria-live="polite">
                    {t.after}{" "}
                    <strong>
                      {current && <StockCount product={current} milli={after} />}
                    </strong>
                    {after < 0 && <p>{t.negativeHint}</p>}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="inventory-photo-field">
                  <ProductPhoto
                    vaultID={vaultID}
                    session={session}
                    item={photo ? undefined : existing}
                    draft={photo?.draft ?? undefined}
                  />
                  <div>
                    <strong>{t.photo}</strong>
                    {canChangePhoto && (
                      <div className="inventory-photo-actions">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                          hidden
                          ref={photoInput}
                          aria-label={t.photo}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void choosePhoto(file);
                          }}
                        />
                        <button
                          type="button"
                          className="workspace-button"
                          onClick={() => photoInput.current?.click()}
                        >
                          {(photo ? photo.draft : existing) ? t.replacePhoto : t.addPhoto}
                        </button>
                        {photo ? (
                          <button
                            type="button"
                            className="workspace-button"
                            onClick={() => {
                              setError("");
                              setPhoto(null);
                            }}
                          >
                            {t.undoPhoto}
                          </button>
                        ) : (
                          existing?.can_delete && (
                            <button
                              type="button"
                              className="workspace-button"
                              onClick={() => {
                                setError("");
                                setPhoto({ previousId: existing.id, draft: null });
                              }}
                            >
                              {tallyMediaCopy[lang].remove}
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </div>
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
                  <label className={chooseCurrency ? undefined : "col-span-full"}>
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
                  {chooseCurrency && (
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
                        options={currencies.map((value) => ({
                          value,
                          label: metalUnitLabel(value, lang),
                        }))}
                      />
                    </label>
                  )}
                  <label>
                    <AmountLabel
                      currency={chooseCurrency ? undefined : metalUnitLabel(currency, lang)}
                    >
                      {t.price}
                    </AmountLabel>
                    <input
                      required
                      inputMode="decimal"
                      maxLength={18}
                      dir="ltr"
                      value={price}
                      onChange={(e) => setPrice(asciiDigits(e.target.value))}
                    />
                  </label>
                  <label>
                    <AmountLabel
                      currency={chooseCurrency ? undefined : metalUnitLabel(currency, lang)}
                    >
                      {t.cost}
                    </AmountLabel>
                    <input
                      inputMode="decimal"
                      maxLength={18}
                      dir="ltr"
                      placeholder={current?.derivedCost && current.currency === currency ? priceText(current.cost_minor) : "0"}
                      value={cost}
                      onChange={(e) => setCost(asciiDigits(e.target.value))}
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
                      onChange={(e) => setOpening(asciiDigits(e.target.value))}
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
                      onChange={(e) => setLow(asciiDigits(e.target.value))}
                    />
                  </label>
                </div>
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
          {action === "edit" && product && (
            <button type="button" className="workspace-button" disabled={locked}
              onClick={() => {
                setError("");
                if (archived) void submit(undefined, true);
                else setRemoving(true);
              }}>
              <Icon name={archived ? "undo" : "trash"} />
              {words.edit(archived ? "bringBack" : "removeFromList")}
            </button>
          )}
          <button type="button" className="workspace-button" onClick={onClose} disabled={busy}>
            {history || stale || pendingPhoto ? c.close : c.cancel}
          </button>
          {!history && !photoConflict && (
            <button type="submit" className="workspace-button primary" disabled={disabled}>
              {busy ? c.saving : retry ? c.retry : c.save}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
