import type { EntryType } from "./types";

/** Unset means unclassified. Never guess cash from the direction of a tally. */
export const receiptMethods = ["cash", "bank", "other"] as const;
export type ReceiptMethod = (typeof receiptMethods)[number];

export const receiptMethodCopy = {
  en: {
    label: "Payment method (optional)",
    cash: "Cash",
    bank: "Bank",
    other: "Other",
    hint: "Only cash and bank payments count toward collections.",
  },
  fa: {
    label: "روش پرداخت (اختیاری)",
    cash: "نقدی",
    bank: "بانک",
    other: "سایر",
    hint: "فقط پرداخت‌های نقدی و بانکی در جمع دریافتی‌ها حساب می‌شوند.",
  },
  ps: {
    label: "د تادیې طریقه (اختیاري)",
    cash: "نغدې",
    bank: "بانک",
    other: "نور",
    hint: "یوازې نغدې او بانکي تادیې د ترلاسه شویو پیسو په ټولګه کې حسابېږي.",
  },
};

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
