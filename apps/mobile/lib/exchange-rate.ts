import { toAsciiDigits } from "./digits";
import { fromMinorUnits, MAX_ENTRY_AMOUNT, toMinorUnits } from "./money";

export type CatalogPrice = { currency: string; minor: number };

const maxMinor = BigInt(toMinorUnits(MAX_ENTRY_AMOUNT));

export function parseExchangeRate(raw: string) {
  const normalized = toAsciiDigits(raw).trim().replace(/[٫,]/g, ".");
  // "1/65" is the same quote seen from the other currency, and stays exact.
  const match = /^(1\/)?(?:(\d{1,12})(?:\.(\d{0,12}))?|\.(\d{1,12}))$/.exec(normalized);
  if (!match) return null;
  const fraction = match[3] ?? match[4] ?? "";
  const quoted = BigInt((match[2] ?? "0") + fraction);
  const scale = BigInt(10) ** BigInt(fraction.length);
  if (quoted <= BigInt(0)) return null;
  return match[1]
    ? { numerator: scale, denominator: quoted }
    : { numerator: quoted, denominator: scale };
}

export function catalogPriceText(
  catalog: CatalogPrice | undefined,
  currency: string,
  rate?: string,
) {
  const amount = catalogPriceMinor(catalog, currency, rate);
  return amount ? String(fromMinorUnits(amount)) : "";
}

export function catalogPriceMinor(catalog: CatalogPrice | undefined, currency: string, rate?: string) {
  if (!catalog?.minor) return undefined;
  if (catalog.currency === currency) return catalog.minor;
  const quote = rate && parseExchangeRate(rate);
  if (!quote) return undefined;
  // Quote source units per one entry unit. Round the unit price half up,
  // then calculate the extended line with the existing inventory rounding.
  const amount =
    (BigInt(catalog.minor) * quote.denominator * BigInt(2) + quote.numerator) /
    (quote.numerator * BigInt(2));
  return amount <= maxMinor ? Number(amount) : undefined;
}
