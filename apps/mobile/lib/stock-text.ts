import { ltrIsolate, sentenceValue } from "./bidi";
import type { LocaleCode } from "./i18n";
import { formatQuantity, type Product } from "./inventory-model";
import {
  baseUnit,
  convertMilli,
  originalFactor,
  splitQuantity,
  unitSuggestions,
  type InventorySize,
} from "./inventory-units";
import { stockCopy, type StockWord } from "./stock-copy";
import { formatTransactionAmount } from "./transaction-view";

// How the new Inventory says a quantity: «۲ کارتن، ۱ پتنوس، ۵ دانه». It is a
// sentence, so it has the reader's own digits. Money and number fields never do.

type Goods = Pick<Product, "unit" | "sizes">;
const own = "۰۱۲۳۴۵۶۷۸۹";

/** Digits for a count in a sentence. */
export function countDigits(locale: LocaleCode, value: number | string): string {
  const [whole, fraction] = String(value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const text = fraction ? `${grouped}.${fraction}` : grouped;
  if (locale === "en") return text;
  return text.replace(/[\d.,]/g, (c) => (c === "." ? "٫" : c === "," ? "٬" : own[Number(c)]));
}

const englishUnits = [...unitSuggestions.en, "bottle", "bag", "pack", "can", "jar", "roll"];
/** English is the only one of the three that writes "2 cartons". Any other name the
 *  shop typed itself is never changed. */
function unitWord(locale: LocaleCode, name: string, milli: number) {
  if (locale !== "en" || milli === 1000) return name;
  if (!englishUnits.includes(name.toLowerCase())) return name;
  return name + (name.toLowerCase() === "box" ? "es" : "s");
}

export function countOf(locale: LocaleCode, name: string, milli: number): string {
  const count = countDigits(locale, formatQuantity(Math.abs(milli)));
  // A line never breaks between the number and its unit.
  return sentenceValue(`${count}\u00a0${unitWord(locale, name, Math.abs(milli))}`);
}

/** Several counts in a row have no strong letter of their own, because each one is
 *  isolated. Inside a sentence they would otherwise run from left to right. */
const phrase = (locale: LocaleCode, text: string) =>
  locale === "en" ? ltrIsolate(text) : `\u2067${text}\u2069`;

/** The parts of a quantity, largest size first, for a row and for big figures. */
export function stockParts(locale: LocaleCode, product: Goods, milli: number) {
  return splitQuantity(product, milli).map(({ name, qty_milli }) => ({
    name,
    count: countDigits(locale, formatQuantity(Math.abs(qty_milli))),
    unit: unitWord(locale, name, Math.abs(qty_milli)),
    text: countOf(locale, name, qty_milli),
  }));
}

/** `milli` counts the smallest size, as Inventory's own totals do. */
export function stockText(locale: LocaleCode, product: Goods, milli: number): string {
  const parts = stockParts(locale, product, milli).map(({ text }) => text);
  return phrase(locale, parts.join(locale === "en" ? ", " : "، "));
}

/** "Low" in the unit it was written in. */
export const lowText = (locale: LocaleCode, product: Product) =>
  stockText(locale, product, convertMilli(product.low_milli, originalFactor(product)));

export const altogetherText = (locale: LocaleCode, product: Product) =>
  fill(stockCopy[locale].altogether, {
    count: countOf(locale, baseUnit(product), product.on_hand_milli),
  });

/** «۱ کارتن = ۶ پتنوس = ۱۸۰ دانه», largest first. */
export function sizeSentence(locale: LocaleCode, sizes: readonly InventorySize[]): string {
  const active = sizes.filter((size) => !size.retired).reverse();
  const [largest] = active;
  if (!largest) return "";
  const parts = active.map((size) =>
    countOf(locale, size.name, convertMilli(1000, largest.factor, size.factor)),
  );
  // A new line starts with "=", it never ends with one.
  return phrase(locale, parts.join(" =\u00a0"));
}

/** «در ۱ کارتن چند دانه است؟» */
export const howManyText = (locale: LocaleCode, big: string, small: string) =>
  say(locale, "howManyIn", {
    big: countOf(locale, big, 1000),
    small: unitWord(locale, small, 2000),
  });

export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (hole, key: string) => values[key] ?? hole);
}

/** Words with names or counts in them. */
export function say(locale: LocaleCode, key: StockWord, values: Record<string, string>): string {
  return fill(
    stockCopy[locale][key],
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, sentenceValue(v)])),
  );
}

export const moneyText = (minor: number, currency?: string) =>
  ltrIsolate(formatTransactionAmount(minor) + (currency ? ` ${currency}` : ""));
