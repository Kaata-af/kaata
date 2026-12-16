import { normalizeAmountInput, parseAmountInput, toMinorUnits } from "./money";
import { stockTotal, type Product, type StockLine, type InventoryRow } from "./inventory-model";
import { toAsciiDigits } from "./digits";

export function productSearch(products: readonly Product[], query: string) {
  const normalize = (raw: string) =>
    toAsciiDigits(raw)
      .toLowerCase()
      .replace(/[يى]/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/[\u064b-\u065f\u200c]/g, "");
  const terms = normalize(query).trim().split(/\s+/);
  return products.filter((item) => {
    const text = normalize([item.name, item.sku, item.category].join(" "));
    return terms.every((term) => text.includes(term));
  });
}

export function stockProblem(row: InventoryRow) {
  return row.status === "blocked" || row.status === "conflict";
}

export function stockLevel(item: Product) {
  if (item.archived) return "archived";
  if (item.on_hand_milli < 0) return "below";
  if (item.on_hand_milli === 0) return "out";
  if (item.on_hand_milli <= item.low_milli) return "low";
  return "onHand";
}

export function parsePrice(raw: string): number | null {
  const clean = normalizeAmountInput(raw);
  if (!clean || /^(?:0+(?:\.0{0,2})?|\.0{1,2})$/.test(clean)) return 0;
  const major = parseAmountInput(raw);
  return major === null ? null : toMinorUnits(major);
}

// An unpriced item must never result in a partial invoice being suggested.
export function suggestedAmount(stock: readonly StockLine[]): number | null {
  if (!stock.length || stock.some((item) => !item.unit_minor)) return null;
  const total = stockTotal(stock);
  return total > 0 && total <= 999999999999 ? total : null;
}

export function sameStock(left: readonly StockLine[], right: readonly StockLine[]) {
  return (
    left.length === right.length &&
    left.every(
      (line, index) =>
        line.product_id === right[index].product_id &&
        line.qty_milli === right[index].qty_milli &&
        line.unit_minor === right[index].unit_minor,
    )
  );
}

export type Direction = "in" | "out";
export type PreviousStock = { lines: readonly StockLine[]; direction: Direction };
// When editing, undo the existing movement in the preview before applying its
// replacement. Otherwise the current selection is counted twice.
export function projectedStock(
  product: Product,
  previous: PreviousStock | undefined,
  next: StockLine | undefined,
  direction: Direction,
) {
  const original = previous?.lines.find((line) => line.product_id === product.id);
  const before =
    product.on_hand_milli - (previous?.direction === "in" ? 1 : -1) * (original?.qty_milli ?? 0);
  return before + (direction === "in" ? 1 : -1) * (next?.qty_milli ?? 0);
}
