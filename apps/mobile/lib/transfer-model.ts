import { addAmounts, parseAmountInput, toMinorUnits } from "./money";
import { isMetal } from "./receipt-method";
import { transferCopy } from "./transfer-copy";

export type TransferAccount = {
  id: string;
  name: string;
  phone?: string | null;
  customer_number?: string | null;
  currency?: string | null;
  balances: Record<string, number>;
};

export type TransferDraft = {
  fromId: string;
  toId: string;
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  toAmount: number;
  occurredAtMs: number;
  note: string;
  locale: "en" | "fa" | "ps";
  /** The leg that reduces the original balance in a same-account conversion. */
  exchangeSource?: "from" | "to";
};

export function validateTransfer(draft: TransferDraft, enabledCurrencies: readonly string[]): void {
  if (
    !draft.fromId.trim() ||
    !draft.toId.trim() ||
    (draft.fromId.trim() === draft.toId.trim()) !== !!draft.exchangeSource ||
    (draft.exchangeSource !== undefined &&
      ((draft.exchangeSource !== "from" && draft.exchangeSource !== "to") ||
        draft.fromCurrency === draft.toCurrency ||
        isMetal(draft.fromCurrency) ||
        isMetal(draft.toCurrency))) ||
    !enabledCurrencies.includes(draft.fromCurrency) ||
    !enabledCurrencies.includes(draft.toCurrency) ||
    !/^[A-Z]{3}$/.test(draft.fromCurrency) ||
    !/^[A-Z]{3}$/.test(draft.toCurrency) ||
    typeof draft.fromAmount !== "number" ||
    typeof draft.toAmount !== "number" ||
    parseAmountInput(String(draft.fromAmount)) !== draft.fromAmount ||
    parseAmountInput(String(draft.toAmount)) !== draft.toAmount ||
    (draft.fromCurrency === draft.toCurrency && draft.fromAmount !== draft.toAmount) ||
    !Number.isSafeInteger(draft.occurredAtMs) ||
    draft.occurredAtMs <= 0 ||
    draft.occurredAtMs > 8_640_000_000_000_000 ||
    typeof draft.note !== "string" ||
    draft.note.length > 420 ||
    /[\u0000\uD800-\uDFFF]/u.test(draft.note) ||
    !["en", "fa", "ps"].includes(draft.locale)
  )
    throw new Error("Invalid transfer");
}

// Convert only the outstanding amount. The source direction depends on
// whether this customer owes the shop or the shop owes the customer.
export function exchangeFits(draft: TransferDraft, fromBalance: number, toBalance: number) {
  if (draft.exchangeSource === "from") return fromBalance <= -draft.fromAmount;
  if (draft.exchangeSource === "to") return toBalance >= draft.toAmount;
  return true;
}

// The two entered amounts are authoritative. This rate is display-only.
export function transferRate(fromAmount: number, toAmount: number): string {
  if (!(fromAmount > 0 && toAmount > 0)) return "";
  const rate = toMinorUnits(toAmount) / toMinorUnits(fromAmount);
  const decimals = Math.min(20, Math.max(0, 9 - Math.floor(Math.log10(rate))));
  return rate.toFixed(decimals).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

// Positive is owed to the shop. Giving on the sender's behalf increases
// their debt. Receiving for the beneficiary increases their credit.
export function transferBalances(
  fromBalance: number,
  toBalance: number,
  fromAmount: number,
  toAmount: number,
) {
  return { from: addAmounts(fromBalance, fromAmount), to: addAmounts(toBalance, -toAmount) };
}

export function transferNote(
  id: string,
  side: "from" | "to",
  note: string | null,
  locale: TransferDraft["locale"],
  exchangeSource?: TransferDraft["exchangeSource"],
): string {
  const copy = transferCopy[locale];
  const label = exchangeSource
    ? side === exchangeSource
      ? copy.convertFrom
      : copy.convertTo
    : side === "from"
      ? copy.transferOut
      : copy.transferIn;
  const ref = id.replace(/-/g, "").slice(0, 12).toUpperCase();
  return [`${label} #${ref}`, note?.trim()].filter(Boolean).join(" · ");
}

const labels = Object.values(transferCopy).flatMap((copy) =>
  (["transferOut", "transferIn", "convertFrom", "convertTo"] as const).map((kind) => ({
    kind,
    words: copy[kind],
  })),
);

/** A saved transfer carries its own words and number in front of the note
 * (transferNote above). What the person wrote comes after. */
export function plainTransferNote(note: string | null | undefined): string {
  return readTransferNote(note).written;
}

function readTransferNote(note: string | null | undefined) {
  const text = note?.trim() ?? "";
  const label = labels.find(({ words }) => text.startsWith(`${words} #`));
  const rest =
    label && /^[0-9A-F]{12}(?: · ([\s\S]*))?$/.exec(text.slice(label.words.length + 2));
  return rest
    ? { kind: label.kind, written: (rest[1] ?? "").trim() }
    : { kind: null, written: text };
}

/** What a row shows instead of those words and that number: the other customer, for
 * somebody who may see them, in the language of the app. The saved note stays as it is. */
export function shownTransferNote(
  note: string | null,
  other: string | null,
  locale: keyof typeof transferCopy,
): string | null {
  const { kind, written } = readTransferNote(note);
  if (!kind) return note;
  const copy = transferCopy[locale];
  const conversion = kind === "convertFrom" || kind === "convertTo";
  return [conversion ? copy[kind] : copy.title, !conversion && other && `\u2068${other}\u2069`, written]
    .filter(Boolean)
    .join(" · ");
}
