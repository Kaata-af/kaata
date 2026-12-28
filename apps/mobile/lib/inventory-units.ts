import type { ProductInput, StockLine } from "./inventory-model";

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
  if (!Array.isArray(sizes) || sizes.length < 2 || sizes.length > 12) return false;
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

export const originalFactor = (p: Catalog) =>
  p.sizes?.find((s) => !s.retired && s.name === p.unit)?.factor ?? 1;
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
export function suggestPriceMinor(p: Priced, sizeId?: string, kind: "sale" | "purchase" = "sale") {
  const { size_factor = 1, size_id } = sizeFields(p, sizeId);
  const own = kind === "sale" ? p.sizes?.find((s) => s.id === size_id)?.price_minor : undefined;
  if (own !== undefined) return own;
  const denominator = BigInt(originalFactor(p));
  const n = BigInt(kind === "sale" ? p.price_minor : p.cost_minor) * BigInt(size_factor);
  const price = Number((n + denominator / 2n) / denominator);
  if (!validPrice(price)) throw new Error("Price out of range");
  return price;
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

export type UnitDevice = { account_id: string; platform: string; version: string };
export function inventoryDevices(value: unknown) {
  if (!Array.isArray(value)) throw new Error("Device check unavailable");
  return value.map((d: UnitDevice) => {
    if (
      !d ||
      typeof d.account_id !== "string" ||
      !idPattern.test(d.account_id) ||
      typeof d.platform !== "string" ||
      typeof d.version !== "string"
    )
      throw new Error("Invalid device");
    const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(d.version);
    const older = v
      ? Number(v[1]) < 3 ||
        (Number(v[1]) === 3 && (Number(v[2]) < 2 || (Number(v[2]) === 2 && Number(v[3]) === 0)))
      : null;
    return { ...d, older };
  });
}
