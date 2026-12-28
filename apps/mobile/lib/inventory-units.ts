import type { ProductInput, StockLine, InventoryRecord } from "./inventory-model";

export type InventorySize = {
  id: string;
  name: string;
  factor: number;
  price_minor?: number;
  retired?: boolean;
};
export type SizeFields = { size_id?: string; size?: string; size_factor?: number };
type Catalog = Pick<ProductInput, "unit" | "sizes">;
type Priced = Catalog & Pick<ProductInput, "price_minor" | "cost_minor">;

export const unitSuggestions = {
  fa: ["کارتن", "پتنوس", "قطی", "دانه"],
  ps: ["کارتن", "پتنوس", "قطۍ", "دانه"],
  en: ["carton", "tray", "box", "piece"],
} as const;
// Check regional Pashto shop usage with a native speaker before release.
export const unverifiedPashtoUnits = ["پتنوس", "قطۍ"] as const;

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const validName = (s: string) =>
  typeof s === "string" &&
  !!s &&
  s.trim() === s &&
  Array.from(s).length <= 20 &&
  !/[\u0000\uD800-\uDFFF]/u.test(s);
export const validFactor = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000;
const validPrice = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 999_999_999_999;
export function validateSizes(product: Catalog & { opening_milli?: number }): boolean {
  const { sizes, unit } = product;
  if (sizes === undefined) return true;
  if (!Array.isArray(sizes) || sizes.length < 1 || sizes.length > 12) return false;
  const ids = new Set<string>(),
    names = new Set<string>();
  let last = 0,
    retired = false,
    original = false;
  for (const s of sizes) {
    if (
      !s ||
      typeof s.id !== "string" ||
      !idPattern.test(s.id) ||
      ids.has(s.id) ||
      !validName(s.name) ||
      !validFactor(s.factor) ||
      (s.retired !== undefined && typeof s.retired !== "boolean") ||
      (s.price_minor !== undefined && !validPrice(s.price_minor)) ||
      Object.keys(s).some((k) => !["id", "name", "factor", "price_minor", "retired"].includes(k))
    )
      return false;
    ids.add(s.id);
    if (s.retired) {
      retired = true;
      continue;
    }
    const name = s.name.toLowerCase();
    if (
      retired ||
      names.has(name) ||
      (last === 0 ? s.factor !== 1 : s.factor <= last || s.factor % last !== 0)
    )
      return false;
    names.add(name);
    last = s.factor;
    if (s.name === unit) {
      if (s.price_minor !== undefined || ((product.opening_milli ?? 0) * s.factor) % 1000 !== 0)
        return false;
      original = true;
    }
  }
  return original;
}

export type SizeUse = { size_id?: string | null; milli: number };

// The phone checks its known history before queuing an edit. The server
// checks every revision under the book lock, including other devices.
export function validateSizeChange(
  before: ProductInput | undefined,
  after: ProductInput,
  uses: readonly SizeUse[],
) {
  if (!validateSizes(after)) return false;
  if (!after.sizes) return !before?.sizes;
  if (!before?.sizes && (!after.sizes[1] || after.sizes[1].retired)) return false;
  const original = after.sizes.find((s) => s.name === after.unit && !s.retired)!;
  if (before?.sizes && (before.opening_milli || uses.length)) {
    const prior = before.sizes.find((s) => s.name === before.unit && !s.retired);
    if (prior?.id !== original.id || prior.factor !== original.factor) return false;
  }
  return uses.every(({ size_id, milli }) => {
    if (!size_id) return (milli * original.factor) % 1000 === 0;
    const previous = before?.sizes?.find((s) => s.id === size_id);
    return !!previous && after.sizes!.some((s) => s.id === size_id && s.factor === previous.factor);
  });
}

export const originalFactor = (p: Catalog) =>
  p.sizes?.find((s) => !s.retired && s.name === p.unit)?.factor ?? 1;
/** The size that the product was counted in before it had sizes. */
export const originalSize = (p: Catalog) =>
  p.sizes?.find((s) => !s.retired && s.name === p.unit)?.id;
export const baseUnit = (p: Catalog) => p.sizes?.[0]?.name ?? p.unit;
export function convertMilli(milli: number, fromFactor: number, toFactor = 1): number {
  if (!Number.isSafeInteger(milli) || !validFactor(fromFactor) || !validFactor(toFactor))
    throw new Error("Invalid conversion");
  const n = BigInt(milli) * BigInt(fromFactor),
    d = BigInt(toFactor);
  const result = Number(n / d);
  if (n % d !== 0n || !Number.isSafeInteger(result)) throw new Error("Inexact quantity");
  return result;
}
export function splitQuantity(p: Catalog, baseMilli: number) {
  if (!Number.isSafeInteger(baseMilli)) throw new Error("Invalid quantity");
  let remaining = Math.abs(baseMilli);
  const parts: { name: string; qty_milli: number }[] = [];
  const sizes = p.sizes ?? [{ name: p.unit, factor: 1, retired: false }];
  for (const s of [...sizes].reverse()) {
    if (s.retired) continue;
    const qty = s.factor === 1 ? remaining : Math.floor(remaining / (s.factor * 1000)) * 1000;
    if (qty || (!parts.length && s.factor === 1))
      parts.push({ name: s.name, qty_milli: baseMilli < 0 ? -qty : qty });
    remaining -= qty * s.factor;
  }
  return parts;
}

export function readSizeFields(line: SizeFields, qty: number): SizeFields {
  const { size_id, size, size_factor } = line;
  if (size_id === undefined && size === undefined && size_factor === undefined) return {};
  if (
    typeof size_id !== "string" ||
    !idPattern.test(size_id) ||
    !size ||
    !validName(size) ||
    !size_factor ||
    !validFactor(size_factor) ||
    qty % 1000 !== 0
  )
    throw new Error("Invalid size snapshot");
  return { size_id, size, size_factor };
}
export function sizeFields(p: Catalog, sizeId?: string): SizeFields {
  if (!p.sizes && sizeId === undefined) return {};
  const s = p.sizes?.find(
    (s) => !s.retired && (sizeId === undefined ? s.name === p.unit : s.id === sizeId),
  );
  if (!s) throw new Error("Unavailable size");
  return { size_id: s.id, size: s.name, size_factor: s.factor };
}
/** One line per product and size. The size for one more line: the original unit, or
 *  else the largest that is left. No answer when every size has its line already. */
export function freeSize(
  p: Catalog,
  used: readonly (string | undefined)[],
): { sizeId?: string } | undefined {
  if (!p.sizes) return used.length ? undefined : {};
  const original = originalSize(p);
  const taken = new Set(used.map((id) => id ?? original));
  const free = p.sizes.filter((s) => !s.retired && !taken.has(s.id));
  const next = free.find((s) => s.id === original) ?? free.at(-1);
  return next && { sizeId: next.id };
}
export function suggestPriceMinor(p: Priced, sizeId?: string, kind: "sale" | "purchase" = "sale") {
  const { size_factor = 1, size_id } = sizeFields(p, sizeId);
  const own = kind === "sale" ? p.sizes?.find((s) => s.id === size_id)?.price_minor : undefined;
  if (own !== undefined) return own;
  const denominator = BigInt(originalFactor(p));
  const n = BigInt(kind === "sale" ? p.price_minor : p.cost_minor) * BigInt(size_factor);
  const price = Number((n + denominator / 2n) / denominator);
  // An oversized automatic quote is unpriced until the shop supplies one.
  return validPrice(price) ? price : 0;
}

export function stockLineForSize(
  p: Priced & { id: string },
  sizeId: string | undefined,
  qty_milli: number,
  kind: "sale" | "purchase" | "in" | "out",
  unit_minor = suggestPriceMinor(
    p,
    sizeId,
    kind === "in" || kind === "purchase" ? "purchase" : "sale",
  ),
  cost = p.cost_minor,
): StockLine {
  const fields = sizeFields(p, sizeId);
  if (
    !Number.isSafeInteger(qty_milli) ||
    qty_milli < 1 ||
    qty_milli > 999999999 ||
    (fields.size_id && qty_milli % 1000 !== 0) ||
    !validPrice(unit_minor) ||
    !validPrice(cost)
  )
    throw new Error("Invalid stock line");
  return {
    product_id: p.id,
    qty_milli,
    unit_minor,
    ...fields,
    ...(kind === "sale" &&
      cost > 0 && {
        unit_cost_minor: cost,
        ...(fields.size_id && { cost_factor: originalFactor(p) }),
      }),
  };
}
export const stockKey = (line: Pick<StockLine, "product_id" | "size_id">) =>
  line.product_id + (line.size_id ?? "");
export const lineMilli = (p: Catalog, line: SizeFields & { qty_milli: number }) =>
  convertMilli(line.qty_milli, line.size_factor ?? originalFactor(p));

// Never count accepted movements against a proposed conversion that lost a
// conflict. The editor still has the proposed sizes on the raw inventory row.
export function countedCatalog<T extends Catalog & { server?: InventoryRecord; status?: string }>(
  p: T,
) {
  const saved = p.server;
  if ((p.status === "conflict" || p.status === "blocked") && saved?.kind === "product") {
    return { ...p, sizes: saved.sizes };
  }
  return p;
}

/** What a line moves, in the unit its product is counted in now. A size that only this
 *  phone's own version knows goes back to the original unit by that version's numbers: the
 *  accepted count knows nothing about it. No answer when the size is gone altogether. */
export function countedMilli(
  p: Catalog,
  own: Catalog,
  line: SizeFields & { milli: number },
): number | undefined {
  const { size_id, size_factor = 0, milli } = line;
  if (!size_id) return convertMilli(milli, originalFactor(p));
  if (p.sizes?.some((s) => s.id === size_id)) return convertMilli(milli, size_factor);
  if (line.size === p.unit) return convertMilli(milli, originalFactor(p));
  if (!own.sizes?.some((s) => s.id === size_id)) return;
  // Two trays are no whole number of cartons.
  const parts = BigInt(Math.abs(milli)) * BigInt(size_factor) * BigInt(originalFactor(p));
  const whole = BigInt(originalFactor(own));
  const moved = Number((parts + whole / 2n) / whole);
  return milli < 0 ? -moved : moved;
}

// Stock-only seats cache net quantities. When the first size is added
// offline their last total is still in the original unit. A fresh snapshot
// identifies its basis explicitly, so retries cannot multiply it twice.
export function stockInCurrentUnits(
  products: Iterable<(ProductInput & { id: string }) | { kind: string }>,
  totals?: Record<string, number>,
  factors: Record<string, number> = {},
) {
  if (!totals) return;
  const result = { ...totals };
  for (const p of products) {
    if (!("unit" in p) || !result[p.id]) continue;
    result[p.id] = convertMilli(
      result[p.id],
      originalFactor(countedCatalog(p)),
      factors[p.id] ?? 1,
    );
  }
  return result;
}

export type UnitDevice = { account_id: string; platform: string; version: string };
/** `here` is the phone that asks. The server may not have heard from it yet, for example
 *  right after starting fresh, but the app itself knows its own version. */
export function inventoryDevices(value: unknown, here?: UnitDevice) {
  if (!Array.isArray(value)) throw new Error("Device check unavailable");
  const own = value.filter((d: UnitDevice | null) => here && d?.account_id === here.account_id);
  const unheard = own.some((d) => d.version === here?.version)
    ? undefined
    : own.find((d) => !d.version && (!d.platform || d.platform === here?.platform));
  return value.map((row: UnitDevice) => {
    const d = here && row && row === unheard ? here : row;
    if (
      !d ||
      typeof d.account_id !== "string" ||
      !idPattern.test(d.account_id) ||
      typeof d.platform !== "string" ||
      typeof d.version !== "string"
    )
      throw new Error("Invalid device");
    const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(d.version);
    // Sizes came with 3.3.0. 3.2.1 is only 3.2.0 with a repair.
    const older = v ? Number(v[1]) < 3 || (Number(v[1]) === 3 && Number(v[2]) < 3) : null;
    return { ...d, older };
  });
}
