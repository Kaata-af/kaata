import { normalizeAmountInput, parseAmountInput, toMinorUnits } from "../../../mobile/lib/money";

// The examples show grouped figures, so a visitor may edit or paste one.
export function ungroup(text: string) {
  const raw = normalizeAmountInput(text);
  return /^[1-9]\d{0,2}(?:[,٬]\d{3})+(?:\.\d{0,2})?$/.test(raw) ? raw.replace(/[,٬]/g, "") : raw;
}

/** A typed amount in minor units. An empty or unfinished one counts as nothing. */
export function typedMinor(text: string): number {
  const amount = parseAmountInput(ungroup(text));
  return amount === null ? 0 : toMinorUnits(amount);
}
