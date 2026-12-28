// The small pieces that every page of the new Inventory is made of.
import { Minus, Plus } from "lucide-react";
import { useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import {
  metalUnitLabel,
  parseQuantity,
  unreadableQuantity,
  type Product,
  type RecordQuestion,
} from "../../lib/mobile-domain";
import { balanceText, say, stockCopy, stockLevel, stockText } from "../../lib/mobile-stock";
import { fieldDigits, money, numberText } from "./model";
import { QuestionStep } from "./QuestionStep";
import { useTallyWords } from "./tally-words";
import { Icon } from "./WorkspaceUI";
import "./Inventory.css";
import "./Stock.css";

export function useStockWords() {
  const { lang, isRTL } = useI18n();
  return { c: stockCopy[lang], lang, rtl: isRTL };
}

/** An amount with its currency, from left to right in every language. */
export function StockMoney({ minor, currency }: { minor: number | bigint; currency?: string }) {
  const { lang } = useI18n();
  return (
    <bdi dir="ltr" className="stock-money">
      {money(BigInt(minor))}
      {currency && <small> {metalUnitLabel(currency, lang)}</small>}
    </bdi>
  );
}

/** «کم مانده», «تمام شده». Below zero says it in its count. */
export function StockMark({ product }: { product: Product }) {
  const { c } = useStockWords();
  const level = stockLevel(product);
  if (level !== "low" && level !== "out") return null;
  return (
    <em className="stock-mark" data-level={level}>
      {level === "low" ? c.low : c.out}
    </em>
  );
}

export function StockLeft({ product }: { product: Product }) {
  const { lang } = useStockWords();
  const level = stockLevel(product);
  return (
    <span className="stock-left" data-below={level === "below" || undefined}>
      {level !== "out" && balanceText(lang, product, product.on_hand_milli)}
      <StockMark product={product} />
    </span>
  );
}

/** Two products can have the same name. These names need more to tell them apart. */
export function sharedNames(products: readonly Product[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name } of products) (seen.has(name) ? shared : seen).add(name);
  return shared;
}
export const spokenName = ({ name, sku }: Product) => (sku ? `${name}, ${sku}` : name);
export function CodeLine({ product: { sku, category } }: { product: Product }) {
  if (!sku && !category) return null;
  return (
    <small className="stock-code">
      {sku && <bdi>{sku}</bdi>}
      {sku && category && " · "}
      {category && <bdi>{category}</bdi>}
    </small>
  );
}

export function PriceTag({ product }: { product: Product }) {
  const { c, lang } = useStockWords();
  if (!product.price_minor) return <small>{c.noPrice}</small>;
  return (
    <>
      <StockMoney minor={product.price_minor} currency={product.currency} />
      <small>{say(lang, "per", { unit: product.unit })}</small>
    </>
  );
}

/** A quantity that never goes below nothing, for a sentence or a cell. */
export function Quantity({ product, milli }: { product: Product; milli: number }) {
  const { lang } = useStockWords();
  return <span>{stockText(lang, product, milli)}</span>;
}

/** − 2 +, or a bin while only one is left on the bill. */
export function Stepper({
  value,
  label,
  invalid,
  least,
  onStep,
  onType,
}: {
  value: string;
  label: string;
  invalid?: boolean;
  /** In a form it stops here, in thousandths, and nothing is taken away. */
  least?: number;
  onStep: (by: 1 | -1) => void;
  onType: (value: string) => void;
}) {
  const { c } = useStockWords();
  const milli = parseQuantity(value);
  const form = least !== undefined;
  const last = !form && !unreadableQuantity(value) && (!milli || milli <= 1000);
  return (
    <div className="pos-stepper" role="group" aria-label={`${c.quantity} · ${label}`}>
      <button
        type="button"
        aria-label={`${last ? c.removeLine : c.fewer} · ${label}`}
        disabled={form && (milli ?? 0) <= least}
        onClick={() => onStep(-1)}
      >
        {last ? <Icon name="trash" /> : <Minus aria-hidden="true" />}
      </button>
      <input
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        maxLength={18}
        aria-label={`${c.quantity} · ${label}`}
        aria-invalid={invalid || (!form && !milli) || undefined}
        style={fieldDigits(value)}
        value={value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onType(numberText(event.currentTarget.value))}
      />
      <button type="button" aria-label={`${c.oneMore} · ${label}`} onClick={() => onStep(1)}>
        <Plus aria-hidden="true" />
      </button>
    </div>
  );
}

/** One of a few words, or an own one that is typed below them. */
export function Chips({
  label,
  options,
  value,
  other,
  own,
  onChoose,
  children,
}: {
  label: string;
  options: readonly string[];
  value?: string;
  /** The last chip, for a word that is not among them. */
  other?: string;
  own?: boolean;
  /** Nothing for an own word. */
  onChoose: (value: string | null) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="word-chips" role="radiogroup" aria-labelledby={id}>
      <span id={id}>{label}</span>
      <div>
        {options.map((option) => (
          <label
            key={option}
            className="workspace-chip"
            data-on={(!own && option === value) || undefined}
          >
            <input
              type="radio"
              name={id}
              checked={!own && option === value}
              onChange={() => onChoose(option)}
            />
            <bdi>{option}</bdi>
          </label>
        ))}
        {other && (
          <label className="workspace-chip" data-on={own || undefined}>
            <input type="radio" name={id} checked={!!own} onChange={() => onChoose(null)} />
            {other}
          </label>
        )}
      </div>
      {children}
    </div>
  );
}

/** A small window over the page. */
export function StockDialog({
  titleId,
  busy,
  onClose,
  children,
}: {
  titleId: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

/** One question over the page. What went wrong is said in it, and it stays open. */
export function StockQuestion({
  question,
  disabled,
  onAnswer,
  onClose,
}: {
  question: RecordQuestion;
  disabled?: boolean;
  /** Yes. Gives the reason when it could not be done. */
  onAnswer: () => Promise<string | undefined>;
  onClose: () => void;
}) {
  const words = useTallyWords();
  const id = useId();
  const here = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function answer() {
    if (busy) return;
    setBusy(true);
    setError("");
    const refused = await onAnswer();
    if (!here.current) return;
    if (refused === undefined) return onClose();
    setError(refused);
    setBusy(false);
  }
  return (
    <StockDialog titleId={id} busy={busy} onClose={onClose}>
      <QuestionStep
        titleId={id}
        question={question}
        words={words}
        busy={busy}
        disabled={disabled}
        error={error}
        onKeep={onClose}
        onConfirm={() => void answer()}
      />
    </StockDialog>
  );
}
