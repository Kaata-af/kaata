import type { CashDay } from "./cash-book-model";
import { normalizeAmountInput, parseAmountInput, toMinorUnits } from "./money";

// Blank continues the previous day's balance (or leaves the count open).
// An explicit zero is a real observation, including an empty cash drawer.
export function parseCount(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  if (/^(?:0+(?:\.0{0,2})?|\.0{1,2})$/.test(normalizeAmountInput(raw))) return 0;
  const value = parseAmountInput(raw);
  return value == null ? undefined : toMinorUnits(value);
}

export function cashChange(day: CashDay) {
  return day.income + day.received + day.exchangeIn - day.spent - day.lent - day.exchangeOut;
}

export function previewCount(day: CashDay, opening: number | null, counted: number | null) {
  const net = cashChange(day);
  const start = opening !== null ? BigInt(opening) : day.noBaseline ? null : day.carry;
  const expected = start === null ? null : start + net;
  const actual = counted === null ? null : BigInt(counted);
  return {
    net,
    expected,
    difference: actual === null || expected === null ? null : actual - expected,
    inferred: actual === null || start !== null ? null : actual - net,
  };
}

// A refresh must never replace the figures under a half-entered cash count.
export function sameCountBasis(
  a: CashDay,
  b: CashDay,
  ...currencies: [] | [opened: string, shown: string]
) {
  // The store must also detect a fallback when two empty drawers look identical.
  return (
    a.currency === b.currency &&
    currencies[0] === currencies[1] &&
    a.date === b.date &&
    a.token === b.token &&
    a.opening === b.opening &&
    a.carry === b.carry &&
    a.noBaseline === b.noBaseline &&
    a.carriedFrom === b.carriedFrom &&
    a.income === b.income &&
    a.received === b.received &&
    a.spent === b.spent &&
    a.lent === b.lent &&
    a.exchangeIn === b.exchangeIn &&
    a.exchangeOut === b.exchangeOut &&
    a.unclassified === b.unclassified
  );
}
