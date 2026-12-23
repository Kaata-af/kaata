import { toAsciiDigits } from "./digits";
import { fromMinorUnits, MAX_ENTRY_AMOUNT, toMinorUnits } from "./money";

export type CatalogPrice = { currency: string; minor: number };

const maxMinor = BigInt(toMinorUnits(MAX_ENTRY_AMOUNT));

export function parseExchangeRate(raw: string) {
  const normalized = toAsciiDigits(raw).trim().replace(/[٫,]/g, ".");
  const match = /^(?:(\d{1,12})(?:\.(\d{0,12}))?|\.(\d{1,12}))$/.exec(normalized);
  if (!match) return null;
  const fraction = match[2] ?? match[3] ?? "";
  const numerator = BigInt((match[1] ?? "0") + fraction);
  return numerator > BigInt(0)
    ? { numerator, denominator: BigInt(10) ** BigInt(fraction.length) }
    : null;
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
