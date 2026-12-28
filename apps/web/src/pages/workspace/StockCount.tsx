import { sentenceValue } from "../../../../mobile/lib/bidi";
import type { Lang } from "../../lib/i18n";
import { useI18n } from "../../lib/i18n";
import {
  formatQuantity,
  splitQuantity,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import { inventoryCopy } from "./inventory-copy";

type Goods = Pick<Product, "unit" | "sizes">;

// A line never breaks between a number and its unit, and each pair keeps its
// own direction, so that two of them can't swap their numbers.
const pair = (milli: number, unit: string) =>
  sentenceValue(`${formatQuantity(Math.abs(milli))}\u00a0${unit}`);

/** Reads like its language wherever it stands. */
const line = (text: string, lang: Lang) =>
  lang === "en" ? `\u2066${text}\u2069` : `\u2067${text}\u2069`;

/** "2 carton, 1 tray" for a product with sizes. `milli` counts the smallest one. */
export function countText(product: Goods, milli: number, lang: Lang): string {
  if (!product.sizes) return `${formatQuantity(milli)} ${product.unit}`;
  const parts = splitQuantity(product, milli)
    .map(({ name, qty_milli }) => pair(qty_milli, name))
    .join(lang === "en" ? ", " : "، ");
  return line(milli < 0 ? `${inventoryCopy[lang].belowZero} ${parts}` : parts, lang);
}

/** What one change moved, in the size it was written in: "+ 2 tray". */
export function changeText(product: Goods, movement: Movement, lang: Lang): string {
  const { delta_milli, source_milli = delta_milli, size = product.unit } = movement;
  if (!product.sizes) return (delta_milli > 0 ? "+" : "") + formatQuantity(delta_milli);
  // The sign is a part of the count: alone it could end up on the other side.
  return line(`${delta_milli > 0 ? "+" : "−"}\u00a0${pair(source_milli, size)}`, lang);
}

export function StockCount({ product, milli }: { product: Goods; milli: number }) {
  const { lang } = useI18n();
  if (product.sizes) return <span>{countText(product, milli, lang)}</span>;
  return (
    <>
      <bdi dir="ltr">{formatQuantity(milli)}</bdi> <bdi>{product.unit}</bdi>
    </>
  );
}
