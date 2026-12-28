import { originalFactor, splitQuantity, suggestPriceMinor } from "./inventory-units";
import { getCurrencyUnitForLocale } from "./currency-catalog";
import { inventoryCopy } from "./inventory-copy";
import { formatQuantity, type Movement, type Product } from "./inventory-model";
import { inventoryReportCopy } from "./inventory-report-copy";
import { balanceText, productsText, say } from "./stock-text";
import { productSearch, stockProblem } from "./inventory-view";
import { formatCalendarDate, type Calendar, type DateLocale as LocaleCode } from "./jalali";
import { addCatalogCost } from "./sale-cost";
import { formatDateRangeLabel, type TallyDateRange } from "./tally-date-filter";
import { transactionCopy } from "./transaction-copy";
import { formatTransactionAmount, transactionDay, transactionTime } from "./transaction-view";

export type InventoryReportKind = "value" | "prices" | "in" | "out";
export type InventoryReportDocument = {
  kind: InventoryReportKind;
  title: string;
  subtitle: string;
  columns: string[];
  rows: string[][];
  totals: string[];
};

type Total = { currency: string; known: bigint | null; incomplete: boolean };

// Keep each priced line's half-up rounding identical to the dashboard. A known
// subtotal can be useful even when a second product still needs its cost.
function addLine(
  totals: Map<string, Total>,
  currency: string,
  qty: number,
  rate?: number,
  factor = 1,
) {
  const total = totals.get(currency) ?? { currency, known: null, incomplete: false };
  const line = addCatalogCost(0n, qty, rate, factor);
  if (line === null) total.incomplete = true;
  else if (qty > 0) total.known = (total.known ?? 0n) + line;
  totals.set(currency, total);
  return line;
}

function grouped(totals: Map<string, Total>) {
  return [...totals.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map(({ currency, known, incomplete }) => ({
      currency,
      value: known === null && !incomplete ? 0n : known,
      incomplete,
    }));
}

export function inventoryValues(products: readonly Product[]) {
  const totals = new Map<string, Total>();
  for (const p of products) {
    if (!p.archived) addLine(totals, p.currency, p.on_hand_milli, p.cost_minor, originalFactor(p));
  }
  return grouped(totals).map(({ currency, value, incomplete }) => {
    // The catalog API uses numbers. Never round an overflowing balance to fit it.
    const valueMinor =
      value !== null && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
    return { currency, valueMinor, incomplete: incomplete || valueMinor === null };
  });
}

/** Nobody wrote what they cost. */
export const lacksCost = (p: Product) => p.on_hand_milli > 0 && !p.cost_minor;
/** More was sold than was ever written down. */
export const isBelowZero = (p: Product) => p.on_hand_milli < 0;
/** What one product's stock cost, rounded as in the totals. */
export const stockCost = (p: Product) =>
  addCatalogCost(0n, p.on_hand_milli, p.cost_minor, originalFactor(p));

const name = (p: Product) => (p.sku ? p.name + " / " + p.sku : p.name);
const units = (qty: number, p: Product) =>
  splitQuantity(p, qty)
    .map((part) => formatQuantity(part.qty_milli) + " " + part.name.trim().replace(/\s+/g, " "))
    .join(" + ");
const compare = (a: Product, b: Product) =>
  a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku);

// The displayed and exported rows come from exactly the same filtered snapshot.
// The customer-facing price list is intentionally built from an allowlist.
export function buildInventoryReport({
  kind,
  products,
  movements,
  query,
  locale,
  calendar,
  range,
}: {
  kind: InventoryReportKind;
  products: readonly Product[];
  movements: readonly Movement[];
  query: string;
  locale: LocaleCode;
  calendar: Calendar;
  range: TallyDateRange | null;
}): InventoryReportDocument {
  const c = inventoryReportCopy[locale],
    stock = inventoryCopy[locale],
    tx = transactionCopy[locale];
  const unit = (currency: string) => getCurrencyUnitForLocale(currency, locale);
  const money = (minor: number | bigint | null, currency: string) =>
    minor === null ? "—" : formatTransactionAmount(minor) + " " + unit(currency);
  const title = c[kind];
  const moving = kind === "in" || kind === "out";
  const selected = productSearch(products, query).filter((p) => moving || !p.archived);
  const suffix = query.trim() ? " / " + c.filtered : "";
  if (kind === "prices") {
    // Never give customers a rejected price. Local pending changes are still
    // valid offline. Only the shop sees the review notice for excluded rows.
    return {
      kind,
      title,
      subtitle: c.selling + suffix,
      columns: [c.product, c.code, stock.unit, stock.salePrice],
      rows: selected
        .filter((p) => !stockProblem(p))
        .sort(compare)
        .flatMap((p) =>
          p.sizes
            ? p.sizes
                .filter((s) => !s.retired)
                .map((s) => [
                  p.name,
                  p.sku,
                  s.name,
                  money(suggestPriceMinor(p, s.id) || null, p.currency),
                ])
            : [[p.name, p.sku, p.unit, money(p.price_minor || null, p.currency)]],
        ),
      totals: [],
    };
  }

  const sums = new Map<string, Total>();
  const rows: string[][] = [];
  const totals: string[] = [];
  const notes: string[] = [];
  let columns: string[];
  let missingRate = false;
  if (kind === "value") {
    columns = [c.product, stock.qty, stock.costPrice, c.value];
    notes.push(c.active + suffix);
    for (const p of selected.sort(compare)) {
      const value = addLine(sums, p.currency, p.on_hand_milli, p.cost_minor, originalFactor(p));
      rows.push([
        name(p),
        // «زیر صفر 6 دانه», as everywhere else. A minus changes its side with the language.
        isBelowZero(p) ? balanceText(locale, p, p.on_hand_milli) : units(p.on_hand_milli, p),
        money(p.cost_minor || null, p.currency) + (p.sizes && p.cost_minor ? " / " + p.unit : ""),
        money(value, p.currency),
      ]);
    }
    // Say how many are missing from the sum and why, not only that some are.
    for (const [key, missing] of [
      ["valueWithout", selected.filter(lacksCost)],
      ["valueBelow", selected.filter(isBelowZero)],
    ] as const)
      if (missing.length)
        notes.push(say(locale, key, { count: productsText(locale, missing.length) }));
    const ids = new Set(selected.map((p) => p.id));
    if (
      selected.some(stockProblem) ||
      movements.some((m) => ids.has(m.product_id) && stockProblem(m))
    )
      notes.push(c.review);
  } else {
    columns = [c.product, tx.date, c.type, stock.qty, stock.price, c.amount];
    const scope = products.length === 1 ? name(products[0]) + " / " : "";
    notes.push(
      scope + (range ? formatDateRangeLabel(range, locale, calendar) : c.allDates) + suffix,
    );
    const catalog = new Map(selected.map((p) => [p.id, p]));
    const from = range && transactionDay(range.start),
      to = range && transactionDay(range.end - 1);
    const matches = movements.filter(
      (m) =>
        m.kind !== "opening" &&
        m.date &&
        catalog.has(m.product_id) &&
        (kind === "in" ? m.delta_milli > 0 : m.delta_milli < 0) &&
        (!from || m.date >= from) &&
        (!to || m.date <= to),
    );
    matches.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        compare(catalog.get(a.product_id)!, catalog.get(b.product_id)!),
    );
    let quantity = 0;
    for (const m of matches) {
      const p = catalog.get(m.product_id)!;
      const qty = Math.abs(m.delta_milli);
      if (selected.length === 1) quantity += qty;
      // Today's catalog prices and currency cannot price a historic adjustment.
      const sourceQty = Math.abs(m.source_milli ?? m.delta_milli);
      const value = m.currency ? addLine(sums, m.currency, sourceQty, m.unit_minor) : null;
      if (value === null) missingRate = true;
      const source = m.kind === "sale" || m.kind === "purchase" ? tx[m.kind] : stock[m.kind];
      rows.push([
        name(p),
        formatCalendarDate(transactionTime(m.date), locale, calendar),
        source,
        m.source_milli !== undefined
          ? formatQuantity(sourceQty) + " " + (m.size ?? p.unit)
          : units(qty, p),
        m.currency ? money(m.unit_minor || null, m.currency) : "—",
        m.currency ? money(value, m.currency) : "—",
      ]);
    }
    // An individual product has one fixed unit, even across price changes.
    if (selected.length === 1 && quantity > 0 && Number.isSafeInteger(quantity)) {
      totals.push(stock.qty + "   " + units(quantity, selected[0]));
    }
    if (sums.size) notes.push(c.rates);
    if (missingRate) notes.push(c.unpriced);
    if (matches.some((m) => stockProblem(m) || stockProblem(catalog.get(m.product_id)!)))
      notes.push(c.review);
  }
  for (const { currency, value, incomplete } of grouped(sums)) {
    // A currency in which nothing is known has no sum. A dash would explain nothing.
    if (kind === "value" && value === null) continue;
    const label = kind !== "value" && (incomplete || missingRate) ? c.subtotal : c.total;
    totals.push(label + "   " + (value === null ? "— " + unit(currency) : money(value, currency)));
  }
  return { kind, title, subtitle: notes.join("\n"), columns, rows, totals };
}
