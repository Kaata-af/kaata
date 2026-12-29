import { lineMilli, originalFactor, type InventorySize } from "./inventory-units";
import { normalizeAmountInput, parseAmountInput, toMinorUnits } from "./money";
import {
  stockTotal,
  type Product,
  type Movement,
  type StockLine,
  type InventoryRow,
} from "./inventory-model";
import { toAsciiDigits } from "./digits";
import { sameProductCode } from "./product-barcode";

function normalize(raw: string) {
  return toAsciiDigits(raw)
    .toLowerCase()
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u064b-\u065f\u200c]/g, "");
}

/** Compare names with the same spellings and digits accepted by inventory search. */
export const productNameKey = (name: string) => normalize(name).trim().replace(/\s+/g, " ");

export function productSearch(products: readonly Product[], query: string) {
  const terms = normalize(query).trim().split(/\s+/);
  return products.filter((item) => {
    const text = normalize([item.name, item.sku, item.category].join(" "));
    return terms.every(
      (term) =>
        text.includes(term) ||
        ((term.length === 12 || term.length === 13) && sameProductCode(term, item.sku)),
    );
  });
}

export function stockProblem(row: Pick<InventoryRow, "status">) {
  return row.status === "blocked" || row.status === "conflict";
}

const within = (some: readonly InventorySize[], all: readonly InventorySize[]) =>
  some.every((size) => all.some((other) => other.id === size.id && other.factor === size.factor));

/** What an edit of a refused change goes on with: this phone's version on top of the
 *  accepted one. The list counts such a product in the accepted sizes, so those are not
 *  the ones to save. Nothing when each side has sizes that the other lacks, because then
 *  neither can be saved. */
export function reviewedProduct(
  change: InventoryRow,
  products: readonly Product[],
): Product | undefined {
  if (change.kind !== "product") return;
  const known = products.find((product) => product.id === change.id);
  if (!known) return;
  const mine = change.sizes ?? [];
  const saved = change.server?.kind === "product" ? (change.server.sizes ?? []) : [];
  const sizes = within(saved, mine) ? change.sizes : within(mine, saved) ? saved : null;
  if (sizes === null) return;
  return { ...change, sizes, on_hand_milli: known.on_hand_milli };
}

// Reuse the shop's spelling and units without imposing a fixed vocabulary.
export function productSuggestions(
  products: readonly Product[],
  field: "category" | "unit",
  typed: string,
) {
  const prefix = normalize(typed.trim());
  const found = new Map<string, string>();
  for (const p of products) {
    if (p.archived || stockProblem(p)) continue;
    const value = p[field].trim();
    const key = normalize(value);
    if (key && key.startsWith(prefix) && key !== prefix && !found.has(key)) found.set(key, value);
    if (found.size === 4) break;
  }
  return [...found.values()];
}

export const catalogOrders = [
  "nameAsc",
  "nameDesc",
  "recent",
  "earliest",
  "stockDesc",
  "stockAsc",
] as const;
export type CatalogOrder = (typeof catalogOrders)[number];

export function orderCatalog(
  products: readonly Product[],
  movements: readonly Movement[],
  order: CatalogOrder,
  pins?: ReadonlySet<string>,
) {
  const dates = new Map<string, string>();
  if (order === "recent" || order === "earliest") {
    for (const m of movements) {
      if (m.date > (dates.get(m.product_id) ?? "")) dates.set(m.product_id, m.date);
    }
  }
  return [...products].sort((a, b) => {
    const aPinned = !a.archived && pins?.has(a.id) === true;
    const bPinned = !b.archived && pins?.has(b.id) === true;
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (order === "stockAsc" || order === "stockDesc") {
      const delta = a.on_hand_milli - b.on_hand_milli;
      if (delta) return order === "stockAsc" ? delta : -delta;
    }
    if (order === "recent" || order === "earliest") {
      const left = dates.get(a.id),
        right = dates.get(b.id);
      if (left && !right) return -1;
      if (right && !left) return 1;
      if (left && right && left !== right)
        return order === "recent" ? right.localeCompare(left) : left.localeCompare(right);
    }
    const byName = a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku);
    return order === "nameDesc" ? -byName : byName;
  });
}

// The book records business dates, not the order of edits within a date.
// Show one closing quantity per day instead of inventing an intraday sequence.
export function closingQuantities(product: Product, newestFirst: readonly Movement[]) {
  let quantity = product.on_hand_milli;
  return newestFirst.map((movement, index) => {
    const closing =
      movement.date && movement.date !== newestFirst[index - 1]?.date ? quantity : null;
    quantity -= movement.delta_milli;
    if (!Number.isSafeInteger(quantity)) throw new Error("Invalid stock history");
    return closing;
  });
}

export function stockLevel(item: Product) {
  if (item.archived) return "archived";
  if (item.on_hand_milli < 0) return "below";
  if (item.on_hand_milli === 0) return "out";
  if (item.on_hand_milli <= item.low_milli * originalFactor(item)) return "low";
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
        line.size_id === right[index].size_id &&
        line.size_factor === right[index].size_factor &&
        line.size === right[index].size &&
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
  next: StockLine | StockLine[] | undefined,
  direction: Direction,
) {
  const original = previous?.lines
    .filter((line) => line.product_id === product.id)
    .reduce((sum, line) => sum + lineMilli(product, line), 0);
  const before = product.on_hand_milli - (previous?.direction === "in" ? 1 : -1) * (original ?? 0);
  const selected = Array.isArray(next)
    ? next.filter((line) => line.product_id === product.id)
    : next
      ? [next]
      : [];
  return (
    before +
    (direction === "in" ? 1 : -1) * selected.reduce((n, line) => n + lineMilli(product, line), 0)
  );
}
