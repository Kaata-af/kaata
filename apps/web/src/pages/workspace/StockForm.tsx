// Adding a product and changing one. A name and a price are enough, so everything else
// stands below them and can stay empty.
import { Camera } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import {
  formatQuantity,
  metalUnitLabel,
  parseQuantity,
  type InventoryRecord,
  type Product,
} from "../../lib/mobile-domain";
import {
  catalogCopy,
  commaText,
  parsePrice,
  productSuggestions,
  say,
  unitSuggestions,
} from "../../lib/mobile-stock";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { inventoryChange, type InventoryChange } from "../../lib/web-inventory";
import type { WebLedger } from "../../lib/web-ledger";
import { saveInventoryWithPhoto, type ProductPhotoChange } from "../../lib/web-product-photo";
import { preparePhoto, type MediaRow } from "../../lib/web-tally-media";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { priceText } from "./inventory-list";
import { ProductPhoto } from "./ProductPhoto";
import { keptSizes, sameCode } from "./stock-draft";
import { asciiDigits, numberText } from "./model";
import { Chips, useStockWords } from "./StockParts";
import { PhotoNotSaved } from "./stock-save";
import { arrivedStock, productForPhoto } from "./stock-sending";
import { TallyDialog, type FormLine } from "./TallyFields";
import { tallyMediaCopy } from "./tally-media-copy";
import { useTallyWords } from "./tally-words";
import { unsentCopy } from "./unsent-copy";
import { useOneSave } from "./use-one-save";
import { refreshWebProDisplays } from "./WebPro";
import "./StockMove.css";
import "./StockForm.css";

const PHOTO_TYPES = "image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif";
type Field = "name" | "price" | "unit" | "opening" | "cost" | "sku" | "low" | "category";
const priceOf = (minor = 0) => (minor ? priceText(minor) : "");
const amountOf = (milli = 0) => (milli ? formatQuantity(milli) : "");
const longer = (value: string, most: number) => Array.from(value.trim()).length > most;

export function StockForm({
  product: live,
  products,
  seed,
  offerSizes,
  ledger,
  session,
  online,
  canWrite,
  photoRow,
  records,
  onSaved,
  onBefore,
  onRefresh,
  onClose,
}: {
  /** Nothing for a new one. */
  product?: Product;
  products: readonly Product[];
  /** What was looked for and not found. */
  seed?: { name?: string; sku?: string };
  /** The sizes can follow right after saving. */
  offerSizes?: boolean;
  ledger: WebLedger;
  session: WebSession;
  online: boolean;
  canWrite: boolean;
  photoRow?: MediaRow;
  records?: ReadonlyMap<string, InventoryRecord>;
  onSaved: (saved: InventoryRecord, sent: boolean, sizes: boolean) => void;
  /** It arrived the first time, and somebody changed it since. */
  onBefore: () => void;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const copy = catalogCopy[lang];
  const words = useTallyWords();
  // Saved against the product as it was opened. A change from elsewhere is said, never
  // written over.
  const [base] = useState(live);
  const [id] = useState(() => live?.id ?? crypto.randomUUID());
  const enabled = [ledger.default_entry_currency, ...ledger.enabled_currencies];
  const [first] = useState(() => ({
    name: base?.name ?? seed?.name ?? "",
    price: priceOf(base?.price_minor),
    unit: base?.unit ?? unitSuggestions[lang].at(-1)!,
    currency: base?.currency ?? enabled[0],
    opening: "",
    cost: priceOf(base?.derivedCost ? 0 : base?.cost_minor),
    sku: base?.sku ?? seed?.sku ?? "",
    low: amountOf(base?.low_milli),
    category: base?.category ?? "",
    sizes: false,
  }));
  const [form, setForm] = useState(first);
  const [wrong, setWrong] = useState<Field>();
  const [photo, setPhoto] = useState<ProductPhotoChange | null>(null);
  const [reading, setReading] = useState(false);
  // The server takes a photo only for a product that it has, so the product goes first.
  const [kept, setKept] = useState<InventoryRecord>();
  const body = useRef<HTMLFieldSetElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const { busy, error, setError, again, save } = useOneSave({
    session,
    ledger,
    base: live?.mutation_id,
    async send(place, change: InventoryChange) {
      const confirmed = productForPhoto(kept, records?.get(`product:${id}`));
      const result = await saveInventoryWithPhoto(
        place,
        { change, photo, confirmed },
        live,
        form.name.trim(),
      );
      if (!("photoError" in result)) return result.record;
      const cause = result.photoError;
      setKept(result.record);
      if (cause instanceof WebApiError && cause.code === "pro_required") refreshWebProDisplays();
      throw new PhotoNotSaved(cause);
    },
    arrived: (change) => (photo ? undefined : arrivedStock(change, records)),
    onSaved: (saved, sent) => onSaved(saved, sent, form.sizes),
    onBefore,
    onRefresh,
  });
  const changed =
    !!base && !busy && !again && !kept && (!live || live.mutation_id !== base.mutation_id);
  const dirty = !!photo || JSON.stringify(form) !== JSON.stringify(first);
  const duplicate =
    !!form.sku.trim() &&
    products.some((product) => product.id !== id && sameCode(product.sku, form.sku));

  useEffect(() => {
    // At a real keyboard the first empty field can be written in at once.
    if (!window.matchMedia("(hover: hover)").matches) return;
    body.current
      ?.querySelector<HTMLInputElement>(`[data-field="${first.name && !base ? "price" : "name"}"]`)
      ?.focus();
  }, []);

  function write<Key extends keyof typeof form>(key: Key, value: (typeof form)[Key]) {
    setError("");
    setWrong(undefined);
    setForm((old) => ({ ...old, [key]: value }));
  }
  const text = (key: Field, most: number) => ({
    "data-field": key,
    dir: "auto",
    autoComplete: "off",
    maxLength: most,
    value: form[key],
    "aria-invalid": wrong === key || undefined,
    onChange: (event: { currentTarget: HTMLInputElement }) => write(key, event.currentTarget.value),
  });
  const number = (key: Field) => ({
    ...text(key, 18),
    dir: "ltr",
    inputMode: "decimal" as const,
    placeholder: "0",
    onFocus: (event: { currentTarget: HTMLInputElement }) => event.currentTarget.select(),
    onChange: (event: { currentTarget: HTMLInputElement }) =>
      write(key, numberText(event.currentTarget.value)),
  });

  // Nothing is ever converted. A price that was saved in the old currency goes, and comes
  // back with it. A price somebody just typed is what they mean.
  function switchCurrency(currency: string) {
    setError("");
    setForm((old) => {
      const price = (key: "price" | "cost") =>
        currency === first.currency
          ? old[key] || first[key]
          : old[key] === first[key]
            ? ""
            : old[key];
      return { ...old, currency, price: price("price"), cost: price("cost") };
    });
  }
  async function choose(file: File) {
    if (reading) return;
    setReading(true);
    setError("");
    try {
      setPhoto({ previousId: existing?.id ?? null, draft: await preparePhoto(file) });
    } catch {
      setError(tallyMediaCopy[lang].fileError);
    }
    setReading(false);
  }

  function submit() {
    if (again) return void save(again);
    const price_minor = parsePrice(form.price);
    const cost_minor = parsePrice(form.cost);
    const opening = parseQuantity(form.opening.trim() || "0");
    const low_milli = parseQuantity(form.low.trim() || "0");
    const problems: [Field, boolean, string][] = [
      ["name", longer(form.name, 100), copy.invalidProduct],
      ["price", price_minor === null, copy.invalidPrice],
      ["unit", longer(form.unit, 20), copy.invalidProduct],
      ["opening", opening === null, commaText(lang, form.opening) ?? copy.invalidQty],
      ["cost", cost_minor === null, copy.invalidPrice],
      ["sku", longer(form.sku, 50), copy.invalidProduct],
      ["category", longer(form.category, 60), copy.invalidProduct],
      ["low", low_milli === null, commaText(lang, form.low) ?? copy.invalidQty],
    ];
    const problem = problems.find(([, is]) => is);
    if (problem) {
      setWrong(problem[0]);
      setError(problem[2]);
      body.current?.querySelector<HTMLInputElement>(`[data-field="${problem[0]}"]`)?.focus();
      return;
    }
    if (photo && !online) return setError(unsentCopy[lang].media);
    let change: InventoryChange;
    try {
      change = inventoryChange(
        {
          kind: "product",
          name: form.name.trim(),
          unit: form.unit.trim(),
          category: form.category.trim(),
          sku: form.sku.trim(),
          currency: form.currency,
          // The first count stays as it was. Later ones are corrections.
          opening_milli: base ? base.opening_milli : opening!,
          low_milli: low_milli!,
          price_minor: price_minor!,
          cost_minor: cost_minor!,
          archived: base?.archived ?? false,
          ...keptSizes(base, form.currency),
        },
        id,
        live?.revision ?? 0,
      );
    } catch {
      return setError(copy.invalidProduct);
    }
    void save(change);
  }

  // They keep their places while one is chosen.
  const [units] = useState(() =>
    [
      ...new Set([
        first.unit,
        ...productSuggestions(products, "unit", ""),
        ...[...unitSuggestions[lang]].reverse(),
      ]),
    ].slice(0, 6),
  );
  const [ownUnit, setOwnUnit] = useState(false);
  const categories = useMemo(
    () => [...new Set(products.map(({ category }) => category.trim()).filter(Boolean))],
    [products],
  );
  const unit = form.unit.trim();
  const per = (label: string) => (unit ? `${label} · ${say(lang, "per", { unit })}` : label);
  const counted = (label: string) => (unit ? `${label} · ${unit}` : label);
  const currencies = [...new Set([...enabled, first.currency])];
  const existing = photoRow?.items[0];
  const canChangePhoto = online && canWrite && (!base || !!photoRow?.writable) && !reading;
  const picture = photo ? !!photo.draft : !!existing;

  // Its photo was changed by somebody else, so there is nothing left to send again.
  const photoLeft = !!kept && !again;
  const line: FormLine =
    !canWrite && !kept && !again
      ? { text: w.forbidden, alert: true }
      : changed
        ? { text: words.edit("changedSince"), alert: true }
        : error
          ? { text: error, alert: true }
          : duplicate
            ? { text: copy.duplicate, alert: true }
            : { text: form.currency !== first.currency && !form.price ? copy.currencyHint : "" };
  const leave = () =>
    kept ? onSaved(kept, kept.revision > (base?.revision ?? 0), false) : onClose();
  return (
    <TallyDialog
      className={`stock-move stock-form ${line.text ? "" : "stock-move-quiet"}`}
      title={base ? t.edit : c.addProduct}
      submit={busy ? w.saving : again ? w.retry : form.sizes ? c.saveAndGoOn : c.save}
      ready={
        !!again ||
        (canWrite &&
          !changed &&
          !photoLeft &&
          !duplicate &&
          !reading &&
          !!form.name.trim() &&
          !!unit &&
          (!base || dirty))
      }
      busy={busy}
      touched={!!again || dirty}
      line={line}
      onBack={leave}
      onSubmit={submit}
      onClose={leave}
    >
      <fieldset ref={body} className="stock-move-fields" disabled={!!again || photoLeft}>
        <div className="stock-form-first">
          <div className="stock-form-photo">
            <input
              ref={picker}
              type="file"
              accept={PHOTO_TYPES}
              hidden
              aria-label={t.photo}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void choose(file);
              }}
            />
            <button
              type="button"
              aria-label={picture ? `${t.photo}: ${t.replacePhoto}` : t.addPhoto}
              aria-busy={reading}
              data-picture={picture || undefined}
              disabled={!canChangePhoto}
              onClick={() => picker.current?.click()}
            >
              {picture ? (
                <ProductPhoto
                  thumbnail
                  vaultID={ledger.vault_id}
                  session={session}
                  item={photo ? undefined : existing}
                  draft={photo?.draft ?? undefined}
                />
              ) : (
                <>
                  {reading ? <span className="workspace-spinner" /> : <Camera aria-hidden="true" />}
                  <span>{c.photo}</span>
                </>
              )}
            </button>
            {photo ? (
              <button
                type="button"
                className="workspace-button ghost small"
                onClick={() => {
                  setError("");
                  setPhoto(null);
                }}
              >
                {existing ? t.undoPhoto : tallyMediaCopy[lang].remove}
              </button>
            ) : (
              existing?.can_delete &&
              canChangePhoto && (
                <button
                  type="button"
                  className="workspace-button ghost small"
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
          <label>
            <span>{c.name}</span>
            <input {...text("name", 100)} />
          </label>
          <label>
            <span>{per(c.sellingPrice)}</span>
            <span className="workspace-joined">
              <input {...number("price")} />
              {currencies.length > 1 ? (
                <SelectField
                  dir="ltr"
                  aria-label={w.currency}
                  value={form.currency}
                  onValueChange={switchCurrency}
                  options={currencies.map((value) => ({
                    value,
                    label: metalUnitLabel(value, lang),
                  }))}
                />
              ) : (
                <span dir="ltr">{metalUnitLabel(form.currency, lang)}</span>
              )}
            </span>
          </label>
          {!base && (
            <Chips
              label={t.unit}
              options={units}
              value={form.unit}
              other={c.otherUnit}
              own={ownUnit}
              onChoose={(value) => {
                setOwnUnit(value === null);
                write("unit", value ?? "");
              }}
            >
              {ownUnit && (
                <input
                  {...text("unit", 20)}
                  autoFocus
                  aria-label={c.otherUnit}
                  placeholder={copy.unitHint}
                />
              )}
            </Chips>
          )}
        </div>
        <h3>{c.ifYouLike}</h3>
        <div className="stock-form-more">
          {!base && (
            <label>
              <span>{counted(c.stockNow)}</span>
              <input {...number("opening")} />
            </label>
          )}
          <label>
            <span>{per(c.purchaseCost)}</span>
            <span className="workspace-joined">
              <input
                {...number("cost")}
                placeholder={live?.derivedCost && live.currency === form.currency ? priceOf(live.cost_minor) : "0"}
              />
              <span dir="ltr">{metalUnitLabel(form.currency, lang)}</span>
            </span>
          </label>
          <label>
            <span>{c.barcode}</span>
            <input
              {...text("sku", 50)}
              dir="ltr"
              onChange={(event) => write("sku", asciiDigits(event.currentTarget.value))}
              aria-invalid={duplicate || wrong === "sku" || undefined}
              onKeyDown={(event) => {
                // A scanner presses Enter after the code. That is not "Save".
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          </label>
          <label>
            <span>{c.category}</span>
            <input {...text("category", 60)} list={`${id}-categories`} />
            <datalist id={`${id}-categories`}>
              {categories.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
          <label>
            <span>{counted(c.warnLow)}</span>
            <input {...number("low")} />
          </label>
        </div>
        {!base && offerSizes && (
          <label className="stock-form-sizes">
            <input
              type="checkbox"
              checked={form.sizes}
              onChange={(event) => write("sizes", event.currentTarget.checked)}
            />
            <span>
              {c.cartonPiece}
              <small>{c.sizesNext}</small>
            </span>
          </label>
        )}
      </fieldset>
    </TallyDialog>
  );
}
