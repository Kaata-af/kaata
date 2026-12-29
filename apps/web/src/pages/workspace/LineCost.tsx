import { useContext, useId } from "react";
import { billBookCopy, metalUnitLabel, typeCost, type BillDraft } from "../../lib/mobile-domain";
import { parsePrice } from "../../lib/mobile-stock";
import { inventorySeatAccess } from "../../lib/web-inventory-access";
import { fieldDigits, money, numberText } from "./model";
import { costProblem, typesOverCost } from "./stock-sale";
import { useStockWords } from "./StockParts";
import { InventoryBookSeat } from "./use-inventory";
import { WebProAccess } from "./WebPro";
import "./InventoryPOS.css";

type Line = BillDraft["items"][number];

/** What one unit of a typed item was bought for. It only counts for the profit and never
 *  reaches a customer, so it stands apart from the price, and only for people who may see
 *  what the stock cost. A product has its own purchase cost. */
export function LineCost({
  line,
  currency,
  unitCost,
  disabled,
  onChange,
}: {
  line: Line;
  /** Of the bill. A cost that was typed before the bill changed its currency keeps its own. */
  currency: string;
  /** The rounded unit cost used to calculate profit, in the bill currency. */
  unitCost?: number;
  disabled?: boolean;
  onChange: (patch: Partial<Line>) => void;
}) {
  const { c, lang } = useStockWords();
  const hint = useId();
  const seat = useContext(InventoryBookSeat);
  const gold = useContext(WebProAccess) === "active";
  if (line.productId || !inventorySeatAccess(seat, gold).read) return null;
  // Only an amount, for which nobody wrote what was sold.
  if (line.amountOnly && !line.cost) return null;
  const cost = line.cost ?? "";
  const wrong = parsePrice(cost) === null;
  return (
    <label className="pos-line-cost">
      <span>{c.purchaseCost}</span>
      <span className="workspace-joined" style={fieldDigits(cost)}>
        <input
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          maxLength={20}
          placeholder="0"
          aria-label={[c.purchaseCost, line.name].filter(Boolean).join(" · ")}
          aria-describedby={hint}
          aria-invalid={wrong || undefined}
          value={cost}
          disabled={disabled}
          onFocus={({ currentTarget: field }) =>
            typesOverCost(line, currency)
              ? field.select()
              : field.setSelectionRange(cost.length, cost.length)
          }
          onChange={(event) => onChange(typeCost(line, numberText(event.currentTarget.value)))}
        />
        <span dir="ltr">{metalUnitLabel(line.costCurrency ?? currency, lang)}</span>
      </span>
      <small id={hint} className={wrong ? "pos-short" : undefined}>
        {!!unitCost && line.costCurrency && line.costCurrency !== currency && (
          <bdi dir="ltr">≈ {money(BigInt(unitCost))} {currency} · </bdi>
        )}
        {wrong ? costProblem(lang, cost) : billBookCopy[lang].costHint}
      </small>
    </label>
  );
}
