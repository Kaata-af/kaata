import type { EntryType } from "./types";

/** Unset means unclassified. Never guess cash from the direction of a tally. */
export type ReceiptMethod = "cash" | "bank" | "other";

export function isReceiptMethod(value: unknown): value is ReceiptMethod {
  return value === "cash" || value === "bank" || value === "other";
}

export function isMetal(currency: string): boolean {
  return ["XAU", "XAG", "AUM", "AGM"].includes(currency);
}

export function canClassifyReceipt(
  type: EntryType,
  currency: string,
  hasProducts: boolean,
): boolean {
  return type === "payment" && !hasProducts && !isMetal(currency);
}

// Products coming back into stock and metals are explicitly non-cash. This
// classification travels with the tally even if inventory arrives later.
export function receiptForTally(
  type: EntryType,
  currency: string,
  hasProducts: boolean,
  method?: ReceiptMethod | null,
): ReceiptMethod | null {
  if (type !== "payment") return null;
  if (!canClassifyReceipt(type, currency, hasProducts)) return "other";
  if (method != null && !isReceiptMethod(method)) throw new Error("Invalid receipt method");
  return method ?? null;
}
