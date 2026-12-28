// Buying more of one product, and putting its stock right. Both show beside the fields what
// will be there afterwards, so nothing is asked about again.
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  convertMilli,
  isMetal,
  metalUnitLabel,
  originalFactor,
  suggestPriceMinor,
  type InventoryRecord,
  type Product,
} from "../../lib/mobile-domain";
import {
  activeSizes,
  balanceText,
  catalogCopy,
  commaText,
  correctionBasis,
  countsNow,
  prepareCorrection,
  prepareTrade,
  sameTradeProduct,
  say,
  signedText,
  stepQuantity,
  stockParts,
  stockText,
  type CorrectWay,
  type TradeDraft,
  type TradeKind,
} from "../../lib/mobile-stock";
import type { WebSession } from "../../lib/web-auth";
import { inventoryChange } from "../../lib/web-inventory";
import type { WebLedger } from "../../lib/web-ledger";
import { saveSales, saveStock } from "../../lib/web-record-saves";
import {
  transactionChange,
  validTransactionDate,
  type Transaction,
} from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { DateField } from "./DateField";
import { priceText } from "./inventory-list";
import { localDateValue, numberText } from "./model";
import { arrivedStock, arrivedTrade } from "./stock-sending";
import { stockWebCopy } from "./stock-web-copy";
import { Chips, StockLeft, StockMoney, Stepper, useStockWords } from "./StockParts";
import { TallyDialog, type FormLine } from "./TallyFields";
import { useTallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { unsentCopy } from "./unsent-copy";
import { useOneSave } from "./use-one-save";
import "./InventoryPOS.css";
import "./StockMove.css";

type MoveProps<Saved> = {
  product: Product;
  ledger: WebLedger;
  session: WebSession;
  photo: ReactNode;
  canWrite: boolean;
  onSaved: (saved: Saved, sent: boolean) => void;
  /** It arrived the first time, and somebody changed it since. */
  onBefore: () => void;
  onRefresh: () => void;
  onClose: () => void;
};
const REASON_LIMIT = 250;
const moveClass = ({ text }: FormLine) => `stock-move ${text ? "" : "stock-move-quiet"}`.trim();
const price = (product: Product, size: string | undefined, kind: TradeKind) => {
  const minor = suggestPriceMinor(product, size, kind);
  return minor ? priceText(minor) : "";
};

/** What was bought, or gold and silver that were sold at the price of the day. */
export function StockTrade({
  product: live,
  kind,
  ledger,
  session,
  photo,
  canWrite,
  transactions,
  onSaved,
  onBefore,
  onRefresh,
  onClose,
}: MoveProps<Transaction> & {
  kind: TradeKind;
  transactions?: ReadonlyMap<string, Transaction>;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const words = useTallyWords();
  const [start] = useState(() => {
    // Goods come in the way they were set up first: by the carton, not by the piece.
    const own = activeSizes(live).find((size) => size.factor === originalFactor(live))?.id;
    const draft: TradeDraft = {
      sizeId: own,
      quantity: "1",
      price: price(live, own, kind),
      date: localDateValue(),
      note: "",
    };
    return { product: live, draft };
  });
  const [draft, setDraft] = useState(start.draft);
  const sending = useOneSave({
    session,
    ledger,
    send: async (place, change: ReturnType<typeof transactionChange>) =>
      (await saveSales(place, [change]))[0],
    arrived: (change) => arrivedTrade(change, transactions),
    onSaved,
    onBefore,
    onRefresh,
  });
  const { busy, error, setError, again } = sending;
  // What was bought is in stock before this window is gone. The sums rest until then.
  const resting = useRef(live);
  if (!busy && !again) resting.current = live;
  const product = resting.current;

  const sizes = activeSizes(product);
  const unit = sizes.find(({ id }) => id === draft.sizeId)?.name ?? product.unit;
  const result = prepareTrade(product, kind, draft);
  const least = product.sizes ? 1000 : 0;
  // Its price and sizes must still be the ones that stand here.
  const changed = !busy && !again && !sameTradeProduct(start.product, live);
  const update = (fields: Partial<TradeDraft>) => {
    setError("");
    setDraft((old) => ({ ...old, ...fields }));
  };
  function submit() {
    if (again) return void sending.save(again);
    const { input } = result;
    const { name, currency } = product;
    if (!validTransactionDate(draft.date)) return setError(transactionsCopy[lang].invalidDate);
    if (!input) {
      const grouped = commaText(lang, draft.quantity);
      if (grouped) return setError(grouped);
      // Nothing written is no wrong number: say what to write, not how large it may be.
      if (!Number(draft.quantity)) return setError(say(lang, "writeQuantity", { name }));
      if (!Number(draft.price)) return setError(say(lang, "writePrice", { name }));
      return setError(
        catalogCopy[lang][result.error === "textLimit" ? "invalidLine" : result.error],
      );
    }
    if (![ledger.default_entry_currency, ...ledger.enabled_currencies].includes(currency))
      return setError(unsentCopy[lang].currencyOff);
    void sending.save(transactionChange(null, input));
  }
  // The refresh after a lost answer often fails too. That takes no right away.
  const line: FormLine = changed
    ? { text: words.edit("changedSince"), alert: true }
    : !canWrite && !again
      ? { text: w.forbidden, alert: true }
      : { text: error, alert: !!error };
  return (
    <TallyDialog
      className={moveClass(line)}
      title={kind === "sale" ? c.sell : c.buy}
      submit={busy ? w.saving : again ? w.retry : c.save}
      ready={!!again || (canWrite && !changed)}
      busy={busy}
      touched={!!again || JSON.stringify(draft) !== JSON.stringify(start.draft)}
      line={line}
      onBack={onClose}
      onSubmit={submit}
      onClose={onClose}
    >
      <Fields locked={!!again} product={product} photo={photo}>
        {sizes.length > 1 && (
          <Sizes
            sizes={sizes}
            value={draft.sizeId}
            onChange={(sizeId) => update({ sizeId, price: price(product, sizeId, kind) })}
          />
        )}
        <div className="stock-move-pair">
          <Count
            label={`${c.quantity} · ${unit}`}
            name={`${product.name}, ${unit}`}
            value={draft.quantity}
            least={least}
            invalid={
              result.error === "invalidQty" &&
              (!!product.sizes || !!commaText(lang, draft.quantity))
            }
            focus
            onChange={(quantity) => update({ quantity })}
          />
          <label>
            <span>
              {kind === "sale" ? c.sellingPrice : c.purchaseCost} ·{" "}
              <bdi>{say(lang, "per", { unit })}</bdi>
            </span>
            <span className="workspace-joined">
              <input
                dir="ltr"
                inputMode="decimal"
                autoComplete="off"
                maxLength={20}
                placeholder="0"
                value={draft.price}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => update({ price: numberText(event.currentTarget.value) })}
              />
              <span dir="ltr">{metalUnitLabel(product.currency, lang)}</span>
            </span>
          </label>
        </div>
        <div className="stock-move-pair">
          <DateField
            label={w.date}
            value={draft.date}
            required
            onChange={(date) => update({ date })}
          />
          <label>
            <span>{c.note}</span>
            <input
              dir="auto"
              autoComplete="off"
              maxLength={500}
              placeholder={c.ifYouLike}
              value={draft.note}
              onChange={(event) => update({ note: event.currentTarget.value })}
            />
          </label>
        </div>
      </Fields>
      <After product={product} after={result.after} label={c.total}>
        {result.total !== null && <StockMoney minor={result.total} currency={product.currency} />}
      </After>
      {kind === "sale" && isMetal(product.currency) && (
        <p className="tally-form-help">{stockWebCopy[lang].metalElsewhere}</p>
      )}
    </TallyDialog>
  );
}

const ways: readonly CorrectWay[] = ["count", "less", "more"];
const reasons = {
  less: ["broken", "spoiled", "lost", "ownUse"],
  more: ["found", "cameBack", "forgotten"],
} as const;

/** Most often somebody has counted and Kaata says something else, so that comes first. */
export function StockCorrect({
  product: live,
  ledger,
  session,
  photo,
  canWrite,
  records,
  onSaved,
  onBefore,
  onRefresh,
  onClose,
}: MoveProps<InventoryRecord> & { records?: ReadonlyMap<string, InventoryRecord> }) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const copy = catalogCopy[lang];
  const [today] = useState(localDateValue);
  const [way, setWay] = useState<CorrectWay>("count");
  // Until somebody writes, the count follows what Kaata has.
  const [counts, setCounts] = useState<Record<string, string>>();
  const [sizeId, setSizeId] = useState(() => activeSizes(live).at(-1)?.id);
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [own, setOwn] = useState(false);
  const [day, setDay] = useState(today);
  const sending = useOneSave({
    session,
    ledger,
    send: (place, change: ReturnType<typeof inventoryChange>) =>
      saveStock(place, change, undefined, live.name),
    arrived: (change) => arrivedStock(change, records),
    onSaved,
    onBefore,
    onRefresh,
  });
  const { busy, error, setError, again } = sending;
  // The stock changes before this window is gone. What it says rests until then.
  const resting = useRef(live);
  if (!busy && !again) resting.current = live;
  const product = resting.current;

  const basis = correctionBasis(product);
  const [begun, setBegun] = useState(basis);
  // Another device added, changed or retired a size while this is open. What was written
  // counted in the old ones, so it starts again.
  if (basis.sizes !== begun.sizes) {
    setBegun(basis);
    setCounts(undefined);
    setSizeId(activeSizes(product).at(-1)?.id);
    // One of another size is not what somebody was about to save.
    setQuantity(way === "count" ? "1" : "");
    setError(c.sizesChanged);
  }

  const sizes = activeSizes(product);
  const now = counts ?? countsNow(product);
  const chosen = sizes.some((size) => size.id === sizeId) ? sizeId : sizes.at(-1)?.id;
  const { after, change } = prepareCorrection(product, {
    way,
    counts: now,
    sizeId: chosen,
    quantity,
  });
  const least = product.sizes ? 1000 : 0;
  const same = way === "count" && after !== null && !change;
  const difference = change && convertMilli(change.delta_milli, change.size_factor ?? 1);
  const clean =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setError("");
      set(value);
    };
  function submit() {
    if (again) return void sending.save(again);
    if (!change) {
      const typed = way === "count" ? Object.values(now) : [quantity];
      return setError(
        commaText(lang, ...typed) ??
          (way !== "count" && !Number(quantity)
            ? say(lang, "writeQuantity", { name: product.name })
            : copy.invalidQty),
      );
    }
    // Something was sold or bought while somebody counted. The difference is another one
    // now, so it is shown before it is saved.
    if (way === "count" && begun.on_hand_milli !== product.on_hand_milli) {
      setBegun(basis);
      return setError(
        say(lang, "stockChanged", { count: balanceText(lang, product, product.on_hand_milli) }),
      );
    }
    if (!validTransactionDate(day)) return setError(transactionsCopy[lang].invalidDate);
    const note = way === "count" ? c.recount : reason.trim();
    if (!note) return setError(own ? copy.needReason : c.chooseReason);
    if (Array.from(note).length > REASON_LIMIT) return setError(copy.needReason);
    void sending.save(
      inventoryChange(
        { kind: "adjustment", product_id: product.id, ...change, note, date: day },
        crypto.randomUUID(),
        0,
      ),
    );
  }
  const allowed = canWrite && !live.archived;
  const line: FormLine =
    !allowed && !again
      ? { text: w.forbidden, alert: true }
      : error
        ? { text: error, alert: true }
        : { text: same ? c.sameCount : "" };
  return (
    <TallyDialog
      className={moveClass(line)}
      title={c.correct}
      submit={busy ? w.saving : again ? w.retry : c.save}
      ready={!!again || (allowed && !same)}
      busy={busy}
      touched={!!again || !!counts || quantity !== "1" || !!reason.trim() || day !== today}
      line={line}
      onBack={onClose}
      onSubmit={submit}
      onClose={onClose}
    >
      <Fields locked={!!again} product={product} photo={photo}>
        <div className="stock-move-way">
          <div className="workspace-segments" role="group" aria-label={c.correct}>
            {ways.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={way === value}
                onClick={() => {
                  setError("");
                  setWay(value);
                  // "Broken" is no reason for having more.
                  if (!own) setReason("");
                }}
              >
                {value === "count" ? c.iCounted : value === "less" ? c.gotLess : c.gotMore}
              </button>
            ))}
          </div>
          <p>{way === "count" ? c.countHint : way === "less" ? c.lessHint : c.moreHint}</p>
        </div>
        {way === "count" ? (
          <div className="stock-move-counts">
            {(product.sizes ? sizes : [{ id: "", name: product.unit }]).map(
              ({ id: size, name }, index) => (
                <Count
                  key={size}
                  row
                  label={name}
                  name={`${product.name}, ${name}`}
                  value={now[size] ?? ""}
                  least={0}
                  invalid={after === null}
                  focus={!index}
                  onChange={clean((value: string) => {
                    if (!counts) setBegun(basis);
                    setCounts({ ...now, [size]: value });
                  })}
                />
              ),
            )}
          </div>
        ) : (
          <>
            {sizes.length > 1 && <Sizes sizes={sizes} value={chosen} onChange={clean(setSizeId)} />}
            <Count
              key={way}
              row
              label={`${c.quantity} · ${sizes.find((size) => size.id === chosen)?.name ?? product.unit}`}
              name={product.name}
              value={quantity}
              least={least}
              invalid={after === null}
              focus
              onChange={clean(setQuantity)}
            />
            <Chips
              label={c.reason}
              options={reasons[way].map((key) => c[key])}
              value={own ? undefined : reason}
              other={c.otherReason}
              own={own}
              onChoose={(value) => {
                setError("");
                setOwn(value === null);
                setReason(value ?? "");
              }}
            >
              {own && (
                <input
                  autoFocus
                  dir="auto"
                  autoComplete="off"
                  aria-label={c.otherReason}
                  placeholder={c.otherReason}
                  maxLength={REASON_LIMIT}
                  value={reason}
                  onChange={(event) => clean(setReason)(event.currentTarget.value)}
                />
              )}
            </Chips>
          </>
        )}
        <div className="stock-move-pair">
          <DateField label={w.date} value={day} required onChange={clean(setDay)} />
        </div>
      </Fields>
      <After product={product} after={after} label={way === "count" ? c.difference : undefined}>
        {!!difference && (
          <bdi>{signedText(lang, difference > 0, stockText(lang, product, difference))}</bdi>
        )}
      </After>
    </TallyDialog>
  );
}

/** One product at the top, and below it what can be filled in. */
export function Fields({
  locked,
  product,
  photo,
  about = <StockLeft product={product} />,
  children,
}: {
  /** It may be saved already, so nothing of it can change any more. */
  locked: boolean;
  product: Product;
  photo: ReactNode;
  /** The line below its name. */
  about?: ReactNode;
  children: ReactNode;
}) {
  return (
    <fieldset className="stock-move-fields" disabled={locked}>
      <div className="stock-move-product">
        {photo}
        <div>
          <strong>
            <bdi>{product.name}</bdi>
          </strong>
          {about}
        </div>
      </div>
      {children}
    </fieldset>
  );
}

function Sizes({
  sizes,
  value,
  onChange,
}: {
  sizes: ReturnType<typeof activeSizes>;
  value?: string;
  onChange: (id: string) => void;
}) {
  const { c } = useStockWords();
  return (
    <div className="workspace-segments" role="group" aria-label={c.sizes}>
      {sizes.map(({ id, name }) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
          <bdi>{name}</bdi>
        </button>
      ))}
    </div>
  );
}

function Count({
  label,
  name,
  value,
  least,
  invalid,
  row,
  focus,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  /** In thousandths. */
  least: number;
  invalid: boolean;
  /** The words at the start and the field at the end of one line. */
  row?: boolean;
  /** At a real keyboard the number can be typed at once. */
  focus?: boolean;
  onChange: (value: string) => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus && window.matchMedia("(hover: hover)").matches)
      place.current?.querySelector("input")?.focus();
  }, []);
  return (
    <div ref={place} className="stock-move-count" data-row={row || undefined}>
      <span aria-hidden="true">
        <bdi>{label}</bdi>
      </span>
      <Stepper
        value={value}
        label={name}
        least={least}
        invalid={invalid}
        onStep={(by) => onChange(stepQuantity(value, by, least))}
        onType={onChange}
      />
    </div>
  );
}

/** Every size with what is there now and what will be. */
function After({
  product,
  after,
  label,
  children,
}: {
  product: Product;
  after: number | null;
  label?: string;
  children?: ReactNode;
}) {
  const { c, lang, rtl } = useStockWords();
  const now = product.on_hand_milli;
  const Arrow = rtl ? ArrowLeft : ArrowRight;
  const names = product.sizes ? activeSizes(product).map(({ name }) => name) : [product.unit];
  const counts = (milli: number) => {
    const parts = new Map(stockParts(lang, product, milli).map(({ name, count }) => [name, count]));
    return names.map((name) => parts.get(name) ?? "0");
  };
  const below = now < 0 || (after ?? 0) < 0;
  const [before, then] = below ? [[], []] : [counts(now), after === null ? [] : counts(after)];
  return (
    <aside className="stock-after" aria-label={c.afterSaving}>
      <h3>{c.afterSaving}</h3>
      {below ? (
        // Under nothing the sizes don't add up one by one, so it is one sentence.
        <p className="stock-after-below">
          <span>{balanceText(lang, product, now)}</span>
          <Arrow aria-hidden="true" />
          <strong>{after === null ? "—" : balanceText(lang, product, after)}</strong>
        </p>
      ) : (
        <ul role="list">
          {names.map((name, index) => (
            <li key={name}>
              <bdi>{name}</bdi>
              <bdi dir="ltr">{before[index]}</bdi>
              <Arrow aria-hidden="true" />
              <strong data-same={then[index] === before[index] || undefined}>
                <bdi dir="ltr">{then[index] ?? "—"}</bdi>
              </strong>
            </li>
          ))}
        </ul>
      )}
      {after !== null && after < 0 && <p className="stock-after-warning">{c.underZero}</p>}
      {label && (
        <div>
          <span>{label}</span>
          <strong>{children || "—"}</strong>
        </div>
      )}
      <span className="sr-only" role="status">
        {after !== null && `${c.afterSaving}: ${balanceText(lang, product, after)}`}
      </span>
    </aside>
  );
}
