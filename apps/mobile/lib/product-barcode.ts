import { toAsciiDigits } from "./digits";

// iOS reports UPC-A as EAN-13 with one extra zero. Only treat these
// representations as aliases for a valid retail code. Keep the original SKU.
export function sameProductCode(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left === right) return true;
  const [short, long] = left.length < right.length ? [left, right] : [right, left];
  if (!/^\d{12}$/.test(short) || long !== "0" + short) return false;
  let sum = 0;
  for (let i = 0; i < short.length; i++) sum += Number(short[i]) * (i % 2 ? 1 : 3);
  return sum % 10 === 0;
}

/** What somebody looked for in vain, as the start of a new product. */
export function soughtProduct(text: string, scanned?: string): { name?: string; sku?: string } {
  const sought = text.trim();
  if (!sought) return {};
  if (sought === scanned) return { sku: sought };
  const digits = toAsciiDigits(sought);
  return /^\d{6,}$/.test(digits) ? { sku: digits } : { name: sought };
}

export function scannedProductCode(type: string, data: string): string | null {
  const code = data.trim();
  switch (type) {
    case "ean8":
    case "upc_e":
      return /^\d{8}$/.test(code) ? code : null;
    case "ean13":
      return /^\d{13}$/.test(code) ? code : null;
    case "upc_a":
      return /^\d{12}$/.test(code) ? code : null;
    case "code128":
      return /^[\x20-\x7e]{1,50}$/.test(code) ? code : null;
    default:
      return null;
  }
}
