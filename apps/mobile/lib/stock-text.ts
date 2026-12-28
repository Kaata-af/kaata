import { directed, ltrIsolate, nameInLine } from "./bidi";
import {
  formatQuantity,
  groupedQuantity,
  type Movement,
  type Product,
  type StockLine,
} from "./inventory-model";
import {
  baseUnit,
  convertMilli,
  originalFactor,
  splitQuantity,
  unitSuggestions,
  type InventorySize,
} from "./inventory-units";
import type { DateLocale as LocaleCode } from "./jalali";
import { stockCopy, type StockWord } from "./stock-copy";
import { formatTransactionAmount } from "./transaction-view";

// How the new Inventory says a quantity: «2 کارتن، 1 پتنوس، 5 دانه». Counts, prices and
// number fields have English digits in all three languages, so that no two kinds of
// digits ever stand side by side (Matee, 2026-12-28).

type Goods = Pick<Product, "unit" | "sizes">;

/** A count with its thousands apart: 1,250.5 */
export function countDigits(value: number | string): string {
  const [whole, fraction] = String(value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

const englishUnits = [...unitSuggestions.en, "bottle", "bag", "pack", "can", "jar", "roll"];
/** English is the only one of the three that writes "2 cartons". Any other name the
 *  shop typed itself is never changed. */
function unitWord(locale: LocaleCode, name: string, milli: number) {
  if (locale !== "en" || milli === 1000) return name;
  if (!englishUnits.includes(name.toLowerCase())) return name;
  return name + (name.toLowerCase() === "box" ? "es" : "s");
}

/** Text that reads like the language it stands in, also when it is a line of its own. */
const phrase = (locale: LocaleCode, text: string) => directed(text, locale !== "en");

export function countOf(locale: LocaleCode, name: string, milli: number): string {
  const count = countDigits(formatQuantity(Math.abs(milli)));
  // A line never breaks between the number and its unit.
  const text = `${count}\u00a0${unitWord(locale, name, Math.abs(milli))}`;
  // In English the number stands before every unit: "19 دانه", like "19 pieces".
  return locale === "en" ? phrase(locale, text) : nameInLine(text, true);
}

/** The parts of a quantity, largest size first, for a row and for big figures. */
export function stockParts(locale: LocaleCode, product: Goods, milli: number) {
  return splitQuantity(product, milli).map(({ name, qty_milli }) => ({
    name,
    count: countDigits(formatQuantity(Math.abs(qty_milli))),
    unit: unitWord(locale, name, Math.abs(qty_milli)),
    text: countOf(locale, name, qty_milli),
  }));
}

/** `milli` counts the smallest size, as Inventory's own totals do. */
export function stockText(locale: LocaleCode, product: Goods, milli: number): string {
  const parts = stockParts(locale, product, milli).map(({ text }) => text);
  return phrase(locale, parts.join(locale === "en" ? ", " : "، "));
}

/** The same where it can go below nothing: «زیر صفر 2 کارتن». */
export const balanceText = (locale: LocaleCode, product: Goods, milli: number) =>
  milli < 0
    ? phrase(locale, stockCopy[locale].belowZero + " " + stockText(locale, product, milli))
    : stockText(locale, product, milli);

/** What is there, said in the sizes that are being set up. Nothing when it doesn't come
 *  out even in them. */
export function stockInSizes(
  locale: LocaleCode,
  product: Pick<Product, "unit" | "sizes" | "on_hand_milli">,
  sizes: InventorySize[],
): string | undefined {
  const then = { unit: product.unit, sizes };
  try {
    const milli = convertMilli(
      product.on_hand_milli,
      originalFactor(then),
      originalFactor(product),
    );
    return balanceText(locale, then, milli);
  } catch {
    return undefined;
  }
}

/** "Low" in the unit it was written in. */
export const lowText = (locale: LocaleCode, product: Product) =>
  stockText(locale, product, convertMilli(product.low_milli, originalFactor(product)));

export const altogetherText = (locale: LocaleCode, product: Product) =>
  fill(stockCopy[locale].altogether, {
    count: countOf(locale, baseUnit(product), product.on_hand_milli),
  });

/** «1 کارتن = 6 پتنوس = 180 دانه», largest first. */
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

/** «در 1 کارتن چند دانه است؟» */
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
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, nameInLine(v, locale !== "en")])),
  );
}

/** How to write «1,250» so that nobody takes it for 1.25. Nothing for any other text. */
export function commaText(locale: LocaleCode, ...typed: string[]): string | undefined {
  const number = typed.map(groupedQuantity).find(Boolean);
  return number && say(locale, "withoutComma", { number });
}

/** «3» in Dari and Pashto, where the sentence says what is counted; "3 products". */
export const productsText = (locale: LocaleCode, count: number) =>
  countDigits(count) + (locale === "en" ? (count === 1 ? " product" : " products") : "");

/** One line of a bill or a tally in its own size: «2 کارتن». */
export const lineText = (
  locale: LocaleCode,
  product: Pick<Product, "unit"> | undefined,
  line: Pick<StockLine, "qty_milli" | "size">,
) => countOf(locale, line.size ?? product?.unit ?? "", line.qty_milli);

/** What one change moved, in the size it was written in: «2 کارتن». No sign. */
export const movementText = (locale: LocaleCode, product: Goods, movement: Movement) =>
  countOf(locale, movement.size ?? product.unit, movement.source_milli ?? movement.delta_milli);

/** «+ 2 کارتن»: the sign belongs to the count and is read before it. */
export const signedText = (locale: LocaleCode, up: boolean, count: string) =>
  phrase(locale, (up ? "+" : "−") + "\u00a0" + count);

/** What one change moved, with its sign. */
export const changeText = (locale: LocaleCode, product: Goods, movement: Movement) =>
  signedText(locale, movement.delta_milli > 0, movementText(locale, product, movement));

export const moneyText = (minor: number, currency?: string) =>
  ltrIsolate(formatTransactionAmount(minor) + (currency ? ` ${currency}` : ""));
