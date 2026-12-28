import { toAsciiDigits } from "./digits";
import {
  originalFactor,
  suggestPriceMinor,
  validFactor,
  validateSizes,
  type InventorySize,
} from "./inventory-units";
import type { InventoryRecord, Movement, Product } from "./inventory-model";
import type { TransactionRecord } from "./transaction-model";
import { parsePrice } from "./inventory-view";
import { fromMinorUnits } from "./money";

// What somebody fills in to set up sizes: the units from large to small, and how
// many of the next one each of them holds. Factors are only worked out here.
export type LadderUnit = {
  id: string;
  name: string;
  price: string;
  /** It was put between two others. `count` is how many of the unit below the one above
   *  it holds, so one of the two new numbers gives the other. `led` is the step that
   *  somebody wrote: the one above this unit or the one below it. */
  within?: { count: string; led?: "above" | "below" };
};
export type SizeLadder = {
  /** The unit the product began with. Its name and price belong to the product. */
  original: string;
  units: LadderUnit[];
  /** steps[i]: how many units[i + 1] are in one units[i]. */
  steps: string[];
  /** Sizes that are no longer sold but still explain old bills. */
  retired: InventorySize[];
};
type Goods = Pick<Product, "unit" | "sizes" | "price_minor" | "cost_minor">;

export function openLadder(product: Goods, newId: () => string): SizeLadder {
  const active = (product.sizes ?? []).filter((size) => !size.retired).reverse();
  if (!active.length) {
    const id = newId();
    return {
      original: id,
      units: [{ id, name: product.unit, price: "" }],
      steps: [],
      retired: [],
    };
  }
  return {
    original: active.find((size) => size.name === product.unit)!.id,
    units: active.map(({ id, name, price_minor }) => ({
      id,
      name,
      price: price_minor === undefined ? "" : String(fromMinorUnits(price_minor)),
    })),
    steps: active.slice(1).map((size, i) => String(active[i].factor / size.factor)),
    retired: (product.sizes ?? []).filter((size) => size.retired),
  };
}

/** Goods by weight come in sacks, not in cartons. */
const byWeight: Record<string, { end: "smaller" | "bigger"; name: string }> = {
  بوجی: { end: "smaller", name: "کیلو" },
  بوجۍ: { end: "smaller", name: "کیلو" },
  bag: { end: "smaller", name: "kg" },
  کیلو: { end: "bigger", name: "بوجی" },
  kg: { end: "bigger", name: "bag" },
};

/** The setup never opens empty. A carton asks for its pieces, and a piece, a bottle or
 *  any other unit for its carton, because that is what nearly everybody sells. `order`
 *  is large to small. */
export function startLadder(
  product: Goods,
  newId: () => string,
  order: readonly string[],
): SizeLadder {
  const ladder = openLadder(product, newId);
  if (ladder.units.length > 1) return ladder;
  const weight = byWeight[product.unit];
  if (weight) return growLadder(ladder, weight.end, { id: newId(), name: weight.name, price: "" });
  const at = order.indexOf(product.unit);
  const end = at < 0 || at === order.length - 1 ? "bigger" : "smaller";
  const name = end === "bigger" ? order[0] : order[order.length - 1];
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

/** The names to choose from, for goods by weight with their own two first. */
export function nameChoices(names: readonly string[], order: readonly string[]): string[] {
  const weights = names.flatMap((name) => byWeight[name]?.name ?? []);
  return [...new Set([...weights, ...order])].filter((name) => !names.includes(name));
}

/** The word somebody most likely means for a new unit. `above` is missing for one on top,
 *  `below` for one at the bottom. `order` is large to small: carton, tray, box, piece. */
export function likelyName(
  above: string | undefined,
  below: string | undefined,
  taken: readonly string[],
  order: readonly string[],
): string {
  const weight = byWeight[above ?? below ?? ""];
  if (weight || byWeight[below ?? ""]) {
    const fits = weight && !(above && below) && weight.end === (above ? "smaller" : "bigger");
    return fits && !taken.includes(weight.name) ? weight.name : "";
  }
  const from = above ? order.indexOf(above) : -1;
  const at = below ? order.indexOf(below) : -1;
  const to = at < 0 ? order.length : at;
  const free = order.filter((name, i) => i > from && i < to && !taken.includes(name));
  return (above && !below ? free.at(-1) : free[0]) ?? "";
}

const whole = (text: string) => {
  const typed = toAsciiDigits(text.trim());
  return /^\d{1,7}$/.test(typed) && Number(typed) > 0 ? Number(typed) : undefined;
};
const put = <T>(items: readonly T[], at: number, gone: number, ...added: T[]) => [
  ...items.slice(0, at),
  ...added,
  ...items.slice(at + gone),
];
/** This unit no longer stands between the same two. */
const apart = ({ within: _, ...unit }: LadderUnit): LadderUnit => unit;

/** Puts a new unit between units[step] and units[step + 1]. */
export function insertUnit(ladder: SizeLadder, step: number, unit: LadderUnit): SizeLadder {
  const count = ladder.steps[step];
  return {
    ...ladder,
    units: put(
      ladder.units,
      step,
      2,
      apart(ladder.units[step]),
      { ...unit, ...(whole(count) && { within: { count } }) },
      apart(ladder.units[step + 1]),
    ),
    steps: put(ladder.steps, step, 1, "", ""),
  };
}

/** Takes one unit away. Its neighbours then count in each other: a carton of 6 trays of
 *  30 becomes a carton of 180. A size that stands on old bills is kept as `retired`, so
 *  that they can still be read. */
export function removeUnit(ladder: SizeLadder, at: number, retired?: InventorySize): SizeLadder {
  const { units, steps } = ladder;
  const [above, below] = [whole(steps[at - 1] ?? ""), whole(steps[at] ?? "")];
  const joined = units[at].within?.count ?? (above && below ? String(above * below) : "");
  /** The neighbour now stands between a wider pair, or at an end. */
  const beside = (unit: LadderUnit, more?: number) => {
    const count = more && whole(unit.within?.count ?? "");
    return count
      ? { ...unit, within: { ...unit.within, count: String(count * more) } }
      : apart(unit);
  };
  const end = at === 0 || at === units.length - 1;
  return {
    ...ladder,
    units: units.flatMap((unit, i) =>
      i === at
        ? []
        : i === at - 1
          ? beside(unit, below)
          : i === at + 1
            ? beside(unit, above)
            : unit,
    ),
    steps: end ? put(steps, Math.max(0, at - 1), 1) : put(steps, at - 1, 2, joined),
    retired: retired ? [...ladder.retired, { ...retired, retired: true }] : ladder.retired,
  };
}

/** Writes how many units[step + 1] are in one units[step]. Next to a unit that was put
 *  between two others the second number follows from it, until somebody writes that one
 *  too. What stock was counted in stays, so there the second one always follows. */
export function writeStep(
  ladder: SizeLadder,
  held: ReadonlySet<string>,
  step: number,
  value: string,
): SizeLadder {
  const steps = put(ladder.steps, step, 1, value);
  const led = ladder.units[step + 1].within ? "above" : "below";
  const at = led === "above" ? step + 1 : step;
  const unit = ladder.units[at];
  if (!unit.within) return { ...ladder, steps };
  if (unit.within.led && unit.within.led !== led && !stepHeld(ladder, held, at - 1))
    return { ...ladder, units: put(ladder.units, at, 1, apart(unit)), steps };
  const other = whole(unit.within.count)! / (whole(value) ?? Infinity);
  steps[led === "above" ? at : at - 1] = Number.isInteger(other) && other > 1 ? String(other) : "";
  const next = { ...unit, within: { ...unit.within, led } as const };
  return { ...ladder, units: put(ladder.units, at, 1, next), steps };
}

/** The unit whose new number doesn't fit into what its neighbour already holds. */
export const misfit = (ladder: SizeLadder, held: ReadonlySet<string>) =>
  ladder.units.findIndex(
    ({ within }, i) =>
      !!within?.led &&
      stepHeld(ladder, held, i - 1) &&
      !!ladder.steps[within.led === "above" ? i - 1 : i].trim() &&
      !ladder.steps[within.led === "above" ? i : i - 1],
  );

/** The saved sizes that stock was counted in. How much they hold can't change any more.
 *  Without the Daybook nobody sees the sales, but what is there tells that there were some. */
export function heldSizes(
  product: Pick<Product, "id" | "unit" | "sizes" | "opening_milli" | "on_hand_milli">,
  movements: readonly Pick<Movement, "product_id" | "size_id">[],
): ReadonlySet<string> {
  const original = product.sizes?.find((size) => !size.retired && size.name === product.unit);
  if (!original) return new Set();
  const moved = movements.filter((movement) => movement.product_id === product.id);
  return new Set([
    ...(product.opening_milli || product.on_hand_milli || moved.length ? [original.id] : []),
    ...moved.map((movement) => movement.size_id ?? original.id),
  ]);
}

/** A saved size as it stays on the product when its unit is taken away, or nothing when it
 *  may simply go. The server also remembers what was sold in it and deleted since, and
 *  refuses to lose it. So only a size that never left this device goes without a trace. */
export function keptSize(
  product: Pick<Product, "sizes" | "status" | "revision" | "server">,
  held: ReadonlySet<string>,
  id: string,
): InventorySize | undefined {
  const size = product.sizes?.find((item) => item.id === id);
  if (!size || held.has(id)) return size;
  if (product.status === "saved") return product.revision > 0 ? size : undefined;
  const { server } = product;
  const sent = server?.kind === "product" && server.sizes?.some((item) => item.id === id);
  return sent ? size : undefined;
}

/** A change of this product in a size that it doesn't have. */
export function lostSizeLine(
  product: Pick<Product, "id" | "sizes">,
  changes: readonly (InventoryRecord | TransactionRecord)[],
) {
  for (const change of changes) {
    if (change.kind === "product") continue;
    const lines = change.kind === "adjustment" ? [change] : (change.stock ?? []);
    if (
      lines.some(
        ({ product_id, size_id }) =>
          product_id === product.id &&
          !!size_id &&
          !product.sizes?.some((size) => size.id === size_id),
      )
    )
      return { kind: change.kind, date: change.date };
  }
}

/** A step counts for every unit above it, so one of them holds it still. */
export const stepHeld = (ladder: SizeLadder, held: ReadonlySet<string>, step: number) =>
  ladder.units.slice(0, step + 1).some((unit) => held.has(unit.id));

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

/** Half a carton of 7 is no whole number of pieces. This finds a quantity that was
 *  written down before and doesn't come out even, or nothing. */
export function unevenMilli(
  ladder: SizeLadder,
  product: Pick<Product, "id" | "unit" | "opening_milli" | "on_hand_milli">,
  movements: readonly Pick<Movement, "product_id" | "size_id" | "source_milli" | "delta_milli">[],
): number | undefined {
  const sizes = ladderSizes(ladder, { unit: product.unit, opening_milli: 0 });
  if (!sizes) return;
  const factor = originalFactor({ unit: product.unit, sizes });
  return [
    product.opening_milli,
    ...movements
      .filter((movement) => movement.product_id === product.id && !movement.size_id)
      .map((movement) => Math.abs(movement.source_milli ?? movement.delta_milli)),
    // Without the Daybook the sales are missing here, but not in what is left.
    Math.abs(product.on_hand_milli),
  ].find((milli) => (milli * factor) % 1000 !== 0);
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
