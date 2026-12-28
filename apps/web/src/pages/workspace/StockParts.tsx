// The small pieces that every page of the new Inventory is made of.
import { useLayoutEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel, type Product, type RecordQuestion } from "../../lib/mobile-domain";
import { balanceText, say, stockCopy, stockLevel, stockText } from "../../lib/mobile-stock";
import { money } from "./model";
import { QuestionStep } from "./QuestionStep";
import { useTallyWords } from "./tally-words";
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function answer() {
    if (busy) return;
    setBusy(true);
    setError("");
    const refused = await onAnswer();
    if (!dialog.current) return;
    if (refused === undefined) return onClose();
    setError(refused);
    setBusy(false);
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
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
    </dialog>
  );
}
