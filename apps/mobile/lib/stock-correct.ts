import {
  formatQuantity,
  parseQuantity,
  unreadableQuantity,
  type AdjustmentInput,
  type Product,
} from "./inventory-model";
import { convertMilli, sizeFields, splitQuantity, type SizeFields } from "./inventory-units";

/** "I counted", "it got less" or "it got more". */
export type CorrectWay = "count" | "less" | "more";
export type CorrectDraft = {
  way: CorrectWay;
  /** What was counted of each size, by its id. Without sizes the only key is "". */
  counts: Record<string, string>;
  sizeId?: string;
  quantity: string;
};
type Goods = Pick<Product, "unit" | "sizes">;

/** The sizes a shop can choose from, largest first. */
export const activeSizes = (product: Goods) =>
  product.sizes?.filter((size) => !size.retired).reverse() ?? [];

/** What Kaata believes is there, as the start of a count. */
export function countsNow(product: Product): Record<string, string> {
  const left = Math.max(0, product.on_hand_milli);
  if (!product.sizes) return { "": formatQuantity(left) };
  const parts = new Map(splitQuantity(product, left).map((part) => [part.name, part.qty_milli]));
  return Object.fromEntries(
    activeSizes(product).map(({ id, name }) => [id, formatQuantity(parts.get(name) ?? 0)]),
  );
}

/** What a correction was begun against: the sizes it is written in and what Kaata had.
 *  Another device can change both while somebody is still counting. */
export const correctionBasis = (product: Product) => ({
  sizes: JSON.stringify([
    product.unit,
    ...activeSizes(product).map(({ id, name, factor }) => [id, name, factor]),
  ]),
  on_hand_milli: product.on_hand_milli,
});

function countedMilli(product: Product, counts: Record<string, string>): number | null {
  const sizes = product.sizes ? activeSizes(product) : [{ id: "", factor: 1 }];
  let sum = 0;
  for (const { id, factor } of sizes) {
    // A field that was emptied says that nothing is there. A size that nobody was asked
    // about is not counted, and must never empty the stock.
    if (counts[id] === undefined) return null;
    const quantity = parseQuantity(counts[id].trim() || "0");
    if (quantity === null || (product.sizes && quantity % 1000)) return null;
    sum += convertMilli(quantity, factor);
  }
  return Number.isSafeInteger(sum) ? sum : null;
}

type Correction = {
  /** What is there afterwards, in the smallest size. */
  after: number | null;
  /** Nothing when the count is what Kaata has already. */
  change?: Pick<AdjustmentInput, "delta_milli"> & SizeFields;
};

export function prepareCorrection(product: Product, draft: CorrectDraft): Correction {
  const most = 999_999_999;
  if (draft.way === "count") {
    const after = countedMilli(product, draft.counts);
    if (after === null) return { after };
    const delta_milli = after - product.on_hand_milli;
    if (Math.abs(delta_milli) > most || (product.sizes && delta_milli % 1000))
      return { after: null };
    if (!delta_milli) return { after };
    // The difference is said in the smallest size: it need not be a whole carton.
    return { after, change: { delta_milli, ...sizeFields(product, product.sizes?.[0].id) } };
  }
  const quantity = parseQuantity(draft.quantity);
  if (!quantity || (product.sizes && quantity % 1000)) return { after: null };
  const size = sizeFields(product, draft.sizeId);
  const delta_milli = draft.way === "less" ? -quantity : quantity;
  return {
    after: product.on_hand_milli + convertMilli(delta_milli, size.size_factor ?? 1),
    change: { delta_milli, ...size },
  };
}

/** One more or one less in a number field, never under `least` (in thousandths). */
export function stepQuantity(value: string, by: 1 | -1, least = 0): string {
  if (unreadableQuantity(value)) return value;
  const next = formatQuantity(Math.max(least, (parseQuantity(value) ?? 0) + by * 1000));
  return parseQuantity(next) === null ? value : next;
}
