import {
  countedCatalog,
  countedMilli,
  originalFactor,
  readSizeFields,
  stockKey,
  validateSizes,
  validFactor,
  type InventorySize,
  type SizeFields,
} from "./inventory-units";
import type { TransactionRecord } from "./transaction-model";

// Quantities are integer thousandths, prices are hundredths of a major unit.
// A line snapshots the price used on that day, independent of future price edits.
export type StockLine = SizeFields & {
  cost_factor?: number;
  product_id: string;
  qty_milli: number;
  unit_minor: number;
  /** Cost at the time of sale, in the transaction's currency. */
  unit_cost_minor?: number;
};
export type ProductInput = {
  sizes?: InventorySize[];
  name: string;
  sku: string;
  unit: string;
  category: string;
  currency: string;
  price_minor: number;
  cost_minor: number;
  opening_milli: number;
  low_milli: number;
  archived: boolean;
};
export type AdjustmentInput = SizeFields & {
  product_id: string;
  delta_milli: number;
  note: string;
  date: string;
};
export type LinkInput = {
  direction: "in" | "out";
  stock: StockLine[];
  date: string;
  voided: boolean;
};
export type InventoryInput =
  | ({ kind: "product" } & ProductInput)
  | ({ kind: "adjustment" } & AdjustmentInput)
  | ({ kind: "private" | "shared" } & LinkInput);
export type InventoryRecord = (
  | Exclude<InventoryInput, { kind: "adjustment" }>
  | (Extract<InventoryInput, { kind: "adjustment" }> & { undoes_adjustment_id?: string })
) & {
  recorded_at_us?: number;
  id: string;
  revision: number;
  mutation_id: string;
};
export type InventoryRow = InventoryRecord & {
  status: "saved" | "pending" | "blocked" | "conflict";
  server?: InventoryRecord;
};
type CatalogProduct = Extract<InventoryRecord, { kind: "product" }> & { derivedCost?: true };
export type Product = CatalogProduct & Pick<InventoryRow, "status" | "server"> & {
  on_hand_milli: number;
};
export type Movement = SizeFields & {
  recorded_at_us?: number;
  /** Latest accepted revision within this source's own feed. New offline rows have zero. */
  revision?: number;
  source_milli?: number;
  kind: "opening" | "adjustment" | "sale" | "purchase" | "private" | "shared";
  id: string;
  product_id: string;
  date: string;
  delta_milli: number;
  note: string;
  status: InventoryRow["status"];
  /** The sale's existing transaction ID also opens its itemized receipt. */
  bill?: true;
  billNumber?: string;
  undoesAdjustmentId?: string;
  undoneByAdjustmentId?: string;
  /** Original quoted rate, independent of later catalog edits. Not a payment total. */
  unit_minor?: number;
  currency?: string;
};

const uuid = (s: unknown) =>
  typeof s === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const quantity = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 999999999;
const money = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 999999999999;
const field = (s: string, n: number, required = false) =>
  typeof s === "string" &&
  (!required || !!s.trim()) &&
  Array.from(s).length <= n &&
  !/[\u0000\uD800-\uDFFF]/u.test(s);
const validDate = (s: string) =>
  typeof s === "string" &&
  /^(19|[2-9]\d)\d\d-\d\d-\d\d$/.test(s) &&
  new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

const quantityText = (raw: string) =>
  raw
    .trim()
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 15))
    .replace(/٫/g, ".");

/** «1,250» is how Kaata itself writes a thousand, so it is never read as 1.25. As with
 *  money nothing is guessed: this is the number without its commas, for the field to ask
 *  for. «1,5», «0,250» and «1250,500» are decimals. */
export function groupedQuantity(raw: string): string | undefined {
  const s = quantityText(raw);
  return /^(?!0+,)\d{1,3}(?:[,٬،]\d{3})+(?:\.\d*)?$/.test(s) ? s.replace(/[,٬،]/g, "") : undefined;
}

export function parseQuantity(raw: string): number | null {
  if (groupedQuantity(raw)) return null;
  const s = quantityText(raw).replace(/,/g, ".");
  const m = /^(?:(\d+)(?:\.(\d{0,3}))?|\.(\d{1,3}))$/.exec(s);
  if (!m) return null;
  const value = Number(m[1] || 0) * 1000 + Number((m[2] || m[3] || "").padEnd(3, "0"));
  return quantity(value) ? value : null;
}
/** Something is written that is no quantity. One more or one less can't start from it. */
export const unreadableQuantity = (raw: string) => !!raw.trim() && parseQuantity(raw) === null;

export function formatQuantity(milli: number) {
  if (!Number.isSafeInteger(milli)) throw new Error("Invalid quantity");
  const digits = String(Math.abs(milli)).padStart(4, "0");
  const fraction = digits.slice(-3).replace(/0+$/, "");
  return (milli < 0 ? "-" : "") + digits.slice(0, -3) + (fraction ? "." + fraction : "");
}
export function stockLines(value: unknown, includeCost = false): StockLine[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid stock lines");
  const seen = new Set<string>();
  return value.map((line) => {
    if (
      !line ||
      !uuid(line.product_id) ||
      seen.has(stockKey(line)) ||
      !quantity(line.qty_milli) ||
      !line.qty_milli ||
      !money(line.unit_minor) ||
      (includeCost &&
        ((line.unit_cost_minor !== undefined && !money(line.unit_cost_minor)) ||
          (line.cost_factor !== undefined &&
            (!line.size_id ||
              line.unit_cost_minor === undefined ||
              !validFactor(line.cost_factor))) ||
          (line.size_id && line.unit_cost_minor !== undefined && !line.cost_factor)))
    )
      throw new Error("Invalid stock line");
    seen.add(stockKey(line));
    return {
      product_id: line.product_id,
      qty_milli: line.qty_milli,
      unit_minor: line.unit_minor,
      ...readSizeFields(line, line.qty_milli),
      ...(includeCost && line.cost_factor !== undefined && { cost_factor: line.cost_factor }),
      ...(includeCost &&
        line.unit_cost_minor !== undefined && { unit_cost_minor: line.unit_cost_minor }),
    };
  });
}

export function extendedStockMinor(quantityMilli: number, unitMinor: number): bigint {
  return (BigInt(quantityMilli) * BigInt(unitMinor) + BigInt(500)) / BigInt(1000);
}

export function stockTotal(lines: readonly StockLine[]): number {
  // Round each line half up before summing. Leave out-of-range totals to the
  // amount control so a large sale can still be entered at a negotiated price.
  let total = BigInt(0);
  for (const line of lines) total += extendedStockMinor(line.qty_milli, line.unit_minor);
  return total > BigInt(Number.MAX_SAFE_INTEGER) ? Infinity : Number(total);
}

export function inventoryRecord(value: unknown, allowLocal = false): InventoryRecord {
  const r = value as InventoryRecord;
  if (
    !r ||
    !uuid(r.id) ||
    !uuid(r.mutation_id) ||
    !Number.isSafeInteger(r.revision) ||
    r.revision < (allowLocal ? 0 : 1)
  )
    throw new Error("Invalid inventory record");
  const key = {
    id: r.id, revision: r.revision, mutation_id: r.mutation_id,
    ...(!allowLocal && r.kind !== "product" && Number.isSafeInteger(r.recorded_at_us) &&
      { recorded_at_us: r.recorded_at_us }),
  };
  if (r.kind === "product") {
    const {
      name,
      sku,
      unit,
      category,
      currency,
      price_minor,
      cost_minor,
      opening_milli,
      low_milli,
      archived,
    } = r;
    if (
      !validateSizes(r) ||
      !field(name, 100, true) ||
      !field(sku, 50) ||
      sku.trim() !== sku ||
      !field(unit, 20, true) ||
      !field(category, 60) ||
      typeof currency !== "string" ||
      !/^[A-Z]{3}$/.test(currency) ||
      !money(price_minor) ||
      !money(cost_minor) ||
      !quantity(opening_milli) ||
      !quantity(low_milli) ||
      typeof archived !== "boolean"
    )
      throw new Error("Invalid product");
    return {
      ...key,
      kind: r.kind,
      ...(r.sizes && {
        sizes: r.sizes.map(({ id, name, factor, price_minor, retired }) => ({
          id,
          name,
          factor,
          ...(price_minor !== undefined && { price_minor }),
          ...(retired && { retired }),
        })),
      }),
      name,
      sku,
      unit,
      category,
      currency,
      price_minor,
      // Archive and size edits can spread a view product into a local save.
      // A Daybook hint must never become part of the shared product record.
      cost_minor: allowLocal && "derivedCost" in r && r.derivedCost ? 0 : cost_minor,
      opening_milli,
      low_milli,
      archived,
    };
  }
  if (r.kind === "adjustment") {
    const { product_id, delta_milli, note, date, undoes_adjustment_id } = r;
    if (
      !uuid(product_id) ||
      !quantity(Math.abs(delta_milli)) ||
      !Number.isSafeInteger(delta_milli) ||
      !delta_milli ||
      !field(note, 250, true) ||
      !validDate(date) ||
      (undoes_adjustment_id !== undefined &&
        (allowLocal || !uuid(undoes_adjustment_id) || undoes_adjustment_id === r.id))
    )
      throw new Error("Invalid adjustment");
    return {
      ...key,
      kind: r.kind,
      product_id,
      delta_milli,
      note,
      date,
      ...readSizeFields(r, delta_milli),
      ...(undoes_adjustment_id && { undoes_adjustment_id }),
    };
  }
  if (
    (r.kind !== "private" && r.kind !== "shared") ||
    !validDate(r.date) ||
    !["in", "out"].includes(r.direction) ||
    typeof r.voided !== "boolean"
  )
    throw new Error("Invalid stock link");
  return {
    ...key,
    kind: r.kind,
    direction: r.direction,
    stock: stockLines(r.stock),
    date: r.date,
    voided: r.voided,
  };
}

// For seats without access to income and expenses the server supplies just
// the net quantity per product, with no transaction rows or prices.
export function parseTransactionStock(value: unknown): Record<string, number> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.entries(value).some(([id, qty]) => !uuid(id) || !Number.isSafeInteger(qty))
  )
    throw new Error("Invalid transaction stock");
  return value as Record<string, number>;
}

type StockTransaction = TransactionRecord & {
  status?: InventoryRow["status"];
  server?: TransactionRecord;
};

// A failed or deferred sale or purchase hasn't replaced its accepted movement. The editor
// uses the same baseline when previewing a correction to avoid a double return.
export function stockSource(row: StockTransaction): TransactionRecord | undefined {
  return row.status === "conflict" || row.status === "blocked" || row.posting?.deferred
    ? row.server
    : row;
}

// Product records have no purchase history. Keep the hint in the reader's
// own catalog only. Date then ID is stable across edits, sync and restores.
function purchaseCosts<T extends CatalogProduct>(
  catalog: Map<string, T>,
  own: ReadonlyMap<string, CatalogProduct> = catalog,
) {
  const first = new Map<string, TransactionRecord>();
  return (purchase: TransactionRecord) => {
    for (const line of purchase.stock ?? []) {
      const product = catalog.get(line.product_id);
      if (!product || (product.cost_minor && !product.derivedCost) ||
          product.currency !== purchase.currency || !line.unit_minor) continue;
      if (line.size_id && countedMilli(product, own.get(product.id) ?? product, {
        ...line, milli: line.qty_milli,
      }) === undefined) continue;
      const earlier = first.get(product.id);
      if (earlier && (earlier.date < purchase.date ||
          (earlier.date === purchase.date && earlier.id <= purchase.id))) continue;
      let cost = line.unit_minor;
      if (line.size_factor) {
        const size = BigInt(line.size_factor);
        cost = Number((BigInt(cost) * BigInt(originalFactor(product)) + size / 2n) / size);
      }
      if (!cost || !money(cost)) continue;
      first.set(product.id, purchase);
      catalog.set(product.id, { ...product, cost_minor: cost, derivedCost: true });
    }
  };
}

/** Profit on older sales uses the same prices without building a movement list. */
export function catalogCosts(rows: Iterable<InventoryRecord>, transactions: Iterable<StockTransaction>) {
  const catalog = new Map<string, CatalogProduct>();
  for (const row of rows) if (row.kind === "product") catalog.set(row.id, row);
  const consider = purchaseCosts(catalog);
  for (const row of transactions) {
    const source = stockSource(row);
    if (source?.kind === "purchase" && !source.deleted) consider(source);
  }
  return catalog;
}

// Derive on-hand from the latest version of each source, never increment a
// mutable counter on delivery. Replaying the same record cannot sell it twice.
export function inventoryView(
  rows: readonly InventoryRow[],
  transactions: readonly StockTransaction[],
  transactionStockMilli?: Record<string, number>,
): { products: Product[]; movements: Movement[] } {
  const catalog = new Map<string, Product>();
  /** This phone's version of each product, with sizes the server has not taken. */
  const own = new Map<string, Extract<InventoryRow, { kind: "product" }>>();
  const movements: Movement[] = [];
  const reversals = new Map<string, string>();
  for (const row of rows)
    if (row.kind === "adjustment" && row.undoes_adjustment_id)
      reversals.set(row.undoes_adjustment_id, row.id);
  function add(m: Movement) {
    const product = catalog.get(m.product_id);
    if (!product) return;
    if (product.sizes || m.size_id) {
      const counted = countedMilli(product, own.get(m.product_id) ?? product, {
        ...m,
        milli: m.delta_milli,
      });
      // A size that was discarded. The line waits on the review page and counts nowhere.
      if (counted === undefined) return;
      m.source_milli = m.delta_milli;
      m.delta_milli = counted;
    }
    const next = product.on_hand_milli + m.delta_milli;
    if (!Number.isSafeInteger(next))
      throw new Error("Inventory quantity exceeds safe integer range");
    product.on_hand_milli = next;
    movements.push(m);
  }
  for (const r of rows)
    if (r.kind === "product") {
      own.set(r.id, r);
      catalog.set(r.id, {
        ...countedCatalog(r),
        on_hand_milli: transactionStockMilli?.[r.id] ?? 0,
      });
      if (r.opening_milli)
        add({
          kind: "opening",
          id: r.id,
          product_id: r.id,
          date: "",
          delta_milli: r.opening_milli,
          note: "",
          status: r.status,
        });
    }
  for (const r of rows) {
    if (r.kind === "product") continue;
    if (r.kind === "adjustment") {
      add({
        kind: r.kind,
        id: r.id,
        product_id: r.product_id,
        date: r.date,
        revision: r.revision,
        ...(r.recorded_at_us !== undefined && { recorded_at_us: r.recorded_at_us }),
        delta_milli: r.delta_milli,
        ...readSizeFields(r, r.delta_milli),
        note: r.note,
        status: r.status,
        ...(r.undoes_adjustment_id && { undoesAdjustmentId: r.undoes_adjustment_id }),
        ...(reversals.has(r.id) && { undoneByAdjustmentId: reversals.get(r.id) }),
      });
    } else if (!r.voided) {
      for (const line of r.stock)
        add({
          kind: r.kind,
          id: r.id,
          product_id: line.product_id,
          date: r.date,
          revision: r.revision,
          ...(r.recorded_at_us !== undefined && { recorded_at_us: r.recorded_at_us }),
          ...readSizeFields(line, line.qty_milli),
          delta_milli: r.direction === "out" ? -line.qty_milli : line.qty_milli,
          note: "",
          status: r.status,
        });
    }
  }
  const consider = purchaseCosts(catalog, own);
  for (const row of transactionStockMilli ? [] : transactions) {
    const t = stockSource(row);
    if (!t || t.deleted || (t.kind !== "sale" && t.kind !== "purchase")) continue;
    if (t.kind === "purchase") consider(t);
    for (const line of t.stock ?? []) {
      const movement: Movement = {
        kind: t.kind,
        id: t.id,
        product_id: line.product_id,
        date: t.date,
        revision: t.revision,
        ...(t.recorded_at_us !== undefined && { recorded_at_us: t.recorded_at_us }),
        ...readSizeFields(line, line.qty_milli),
        delta_milli: t.kind === "sale" ? -line.qty_milli : line.qty_milli,
        note: t.note,
        status: row.status ?? "saved",
      };
      if (line.unit_minor > 0) {
        movement.unit_minor = line.unit_minor;
        movement.currency = t.currency;
      }
      if (t.kind === "sale" && t.bill) {
        movement.bill = true;
        if (t.bill.number) movement.billNumber = t.bill.number;
      }
      add(movement);
    }
  }
  // Daybook and Inventory have independent clocks. Keep the existing
  // grouping on a tie, then show the latest change in each feed first.
  // Unsynced additions keep the phone's newest-first order above saved rows.
  const daybook = (m: Movement) => m.kind === "sale" || m.kind === "purchase";
  movements.sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (daybook(a) !== daybook(b)) return daybook(a) ? 1 : -1;
    if (!a.revision || !b.revision) return a.revision ? 1 : b.revision ? -1 : 0;
    return b.revision - a.revision;
  });
  // Only move dated, server-timed rows within their own day. Comparing pairs
  // by revision whenever either time is absent would be non-transitive.
  for (let start = 0; start < movements.length;) {
    let end = start;
    const timed: Movement[] = [];
    while (end < movements.length && movements[end].date === movements[start].date) {
      const m = movements[end++];
      if (m.recorded_at_us !== undefined) timed.push(m);
    }
    timed.sort((a, b) => b.recorded_at_us! - a.recorded_at_us!);
    let next = 0;
    for (let i = start; i < end; i++)
      if (movements[i].recorded_at_us !== undefined) movements[i] = timed[next++];
    start = end;
  }
  return { products: [...catalog.values()], movements };
}
