import type { Lang } from "../../lib/i18n";
import { baseUnit, originalFactor, formatQuantity, type Product } from "../../lib/mobile-domain";
import { asciiDigits, csvCell, csvNumber, localDateValue, money } from "./model";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { workspaceCopy } from "./copy";
export type Filter = "active" | "low" | "out" | "archived";
export function stockState(product: Product) {
  if (product.archived) return "archived";
  if (product.on_hand_milli < 0) return "negative";
  if (product.on_hand_milli === 0) return "out";
  return product.on_hand_milli <= product.low_milli * originalFactor(product) ? "low" : "inStock";
}

const normalize = (s: string) =>
  asciiDigits(s).toLowerCase().replace(/ي/g, "ی").replace(/ك/g, "ک").trim();
export function filterStock(products: readonly Product[], query: string, filter: Filter) {
  const q = normalize(query);
  return products.filter((product) => {
    if (filter === "archived" ? !product.archived : product.archived) return false;
    if (filter === "low" && stockState(product) !== "low") return false;
    if (filter === "out" && product.on_hand_milli > 0) return false;
    return (
      !q || [product.name, product.category, product.sku].some((s) => normalize(s).includes(q))
    );
  });
}

/** Move active pins first while keeping the order of each group. */
export function prioritizePinnedStock(products: readonly Product[], pins: ReadonlySet<string>) {
  if (!pins.size) return products;
  const pinned: Product[] = [];
  const other: Product[] = [];
  for (const product of products) {
    (!product.archived && pins.has(product.id) ? pinned : other).push(product);
  }
  return pinned.length ? [...pinned, ...other] : products;
}

export function priceText(minor: number) {
  return money(BigInt(minor)).replaceAll(",", "");
}
export function unitPrice(raw: string) {
  const value = asciiDigits(raw.trim()).replace(/[٫,]/g, ".");
  const groups = /^(?:(\d+)(?:\.(\d{0,2}))?|\.(\d{1,2}))$/.exec(value);
  if (!groups) return null;
  const minor =
    Number(groups[1] || 0) * 100 + Number((groups[2] || groups[3] || "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor <= 999999999999 ? minor : null;
}

/** Gives the browser these products as a file, in the order of the page. */
export function downloadInventory(products: readonly Product[], lang: Lang) {
  const url = URL.createObjectURL(
    new Blob([inventoryCSV(products, lang)], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `kaata-stock-${localDateValue()}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function inventoryCSV(products: readonly Product[], lang: Lang) {
  const t = inventoryCopy[lang];
  const sized = products.some((p) => p.sizes);
  const heads = [
    t.product,
    t.sku,
    transactionsCopy[lang].category,
    t.unit,
    t.opening,
    t.balance,
    t.lowAt,
    t.cost,
    t.price,
    workspaceCopy[lang].currency,
    t.archived,
    ...(sized ? [t.unit + " (" + t.cost + " / " + t.price + ")", t.unit + " (JSON)"] : []),
  ];
  const rows = products.map((p) => [
    ...[p.name, p.sku, p.category, baseUnit(p)].map(csvCell),
    ...[
      formatQuantity(p.opening_milli * originalFactor(p)),
      formatQuantity(p.on_hand_milli),
      formatQuantity(p.low_milli * originalFactor(p)),
      priceText(p.cost_minor),
      priceText(p.price_minor),
    ].map(csvNumber),
    ...[
      p.currency,
      p.archived ? t.archived : "",
      ...(sized ? [p.unit, JSON.stringify(p.sizes ?? [])] : []),
    ].map(csvCell),
  ]);
  return "\uFEFF" + [heads.map(csvCell), ...rows].map((row) => row.join(",")).join("\r\n");
}
