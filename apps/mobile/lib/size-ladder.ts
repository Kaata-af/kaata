import { toAsciiDigits } from "./digits";
import {
  suggestPriceMinor,
  validFactor,
  validateSizes,
  type InventorySize,
} from "./inventory-units";
import type { Product } from "./inventory-model";
import { parsePrice } from "./inventory-view";
import { fromMinorUnits } from "./money";

// What somebody fills in to set up sizes: the units from large to small, and how
// many of the next one each of them holds. Factors are only worked out here.
export type LadderUnit = { id: string; name: string; price: string };
export type SizeLadder = {
  units: LadderUnit[];
  /** steps[i]: how many units[i + 1] are in one units[i]. */
  steps: string[];
  /** Sizes that are no longer sold but still explain old bills. */
  retired: InventorySize[];
};
type Goods = Pick<Product, "unit" | "sizes" | "price_minor" | "cost_minor">;

export function openLadder(product: Goods, newId: () => string): SizeLadder {
  const active = (product.sizes ?? []).filter((size) => !size.retired).reverse();
  if (!active.length)
    return { units: [{ id: newId(), name: product.unit, price: "" }], steps: [], retired: [] };
  return {
    units: active.map(({ id, name, price_minor }) => ({
      id,
      name,
      price: price_minor === undefined ? "" : String(fromMinorUnits(price_minor)),
    })),
    steps: active.slice(1).map((size, i) => String(active[i].factor / size.factor)),
    retired: (product.sizes ?? []).filter((size) => size.retired),
  };
}

/** The setup never opens empty. A carton asks for its pieces and a piece for its carton,
 *  because that is what nearly everybody sells. `order` is large to small. */
export function startLadder(
  product: Goods,
  newId: () => string,
  order: readonly string[],
): SizeLadder {
  const ladder = openLadder(product, newId);
  if (ladder.units.length > 1) return ladder;
  const at = order.indexOf(product.unit);
  const end = at === order.length - 1 ? "bigger" : "smaller";
  const name = at < 0 ? "" : end === "bigger" ? order[0] : order[order.length - 1];
  return growLadder(ladder, end, { id: newId(), name, price: "" });
}

/** Puts a new unit below the smallest or above the largest one. */
export function growLadder(
  ladder: SizeLadder,
  end: "smaller" | "bigger",
  unit: LadderUnit,
): SizeLadder {
  return end === "smaller"
    ? { ...ladder, units: [...ladder.units, unit], steps: [...ladder.steps, ""] }
    : { ...ladder, units: [unit, ...ladder.units], steps: ["", ...ladder.steps] };
}

/** Only the ends can go: a unit in the middle is what its neighbours count in. */
export function shrinkLadder(ladder: SizeLadder, end: "smaller" | "bigger"): SizeLadder {
  const cut = <T>(items: T[]) => (end === "smaller" ? items.slice(0, -1) : items.slice(1));
  return { ...ladder, units: cut(ladder.units), steps: cut(ladder.steps) };
}

/** The sizes to save, or null while something is missing or not allowed. */
export function ladderSizes(
  ladder: SizeLadder,
  product: Pick<Product, "unit" | "opening_milli">,
): InventorySize[] | null {
  const sizes: InventorySize[] = [];
  let factor = 1;
  for (let i = ladder.units.length - 1; i >= 0; i--) {
    const { id, price } = ladder.units[i];
    const name = ladder.units[i].name.trim();
    if (i < ladder.steps.length) {
      const typed = toAsciiDigits(ladder.steps[i].trim());
      if (!/^\d{1,7}$/.test(typed) || Number(typed) < 2) return null;
      factor *= Number(typed);
      if (!validFactor(factor)) return null;
    }
    const own = name !== product.unit && price.trim() ? parsePrice(price) : undefined;
    if (own === null) return null;
    sizes.push({ id, name, factor, ...(own !== undefined && { price_minor: own }) });
  }
  const all = [...sizes, ...ladder.retired];
  return validateSizes({ unit: product.unit, opening_milli: product.opening_milli, sizes: all })
    ? all
    : null;
}

/** What a size costs when its price field stays empty. */
export const suggestedSizePrice = (product: Goods, sizes: InventorySize[], id: string) =>
  suggestPriceMinor(
    {
      ...product,
      sizes: sizes.map(({ price_minor, ...size }) =>
        size.id === id ? size : { ...size, price_minor },
      ),
    },
    id,
  );
