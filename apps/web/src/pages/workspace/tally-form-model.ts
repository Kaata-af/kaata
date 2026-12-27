// What the form of a tally works out: the amounts, what a correction records and
// what the account comes to afterwards. Everything is in the smallest unit of the
// currency, so nothing is ever rounded.
import { balanceText, type RecordText, type Side } from "../../lib/mobile-domain";
import { amountInput, asciiDigits, minorUnits } from "./model";

/** An amount without a sign, in hundredths, and which way it went. */
export type Terms = { minor: number; side: Side };

const signed = ({ minor, side }: Terms) => (side === "gave" ? minor : -minor);

/** What is typed, in hundredths. null while it is no amount. Empty and 0 are zero
 *  only where there may have been nothing at all. */
export function typedMinor(text: string, zero = false): number | null {
  const amount = amountInput(text);
  if (amount) return Number(minorUnits(amount));
  return zero && /^0*[.,٫]?0{0,2}$/.test(asciiDigits(text).trim()) ? 0 : null;
}

/** An amount as the server takes it: "4500" or "12.5". */
export function amountText(minor: number): string {
  const cents = minor % 100;
  return `${Math.trunc(minor / 100)}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}

/**
 * The one tally that puts a wrong one right: what was written, minus what it
 * should have been. 5,000 given that should have been 500 gives "I received
 * 4,500", and a wrong side gives both amounts together. null: nothing to correct.
 */
export function correctionOf(written: Terms, should: Terms): Terms | null {
  const left = signed(should) - signed(written);
  if (!left) return null;
  return { minor: Math.abs(left), side: left > 0 ? "gave" : "received" };
}

/** `rest` is the account without this tally. null while either is not known. */
export function balanceWith(rest: number | null, terms: Terms | null): number | null {
  if (rest === null || !terms) return null;
  const sum = rest + signed(terms);
  return Number.isSafeInteger(sum) ? sum : null;
}

/** "Then Karim owes you 7,900 AFN", or null while it can't be said. */
export function thenText(name: string, minor: number | null, currency: string): RecordText | null {
  return minor === null ? null : balanceText(name, minor, currency);
}
