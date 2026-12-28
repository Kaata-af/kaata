import type { WebLedger, WebPerson } from "./web-ledger";
import { asciiWebDigits, WebLedgerError } from "./web-ledger-protocol";
import { limitedWebBook } from "./web-visibility";

export function normalizeWebCustomerNumber(input: string): string | null {
  const digits = asciiWebDigits(input.trim());
  return /^\d{1,6}$/.test(digits) ? digits.replace(/^0+/, "") || null : null;
}

export function webCustomerNumbersAvailable(ledger: WebLedger): boolean {
  return ledger.customer_numbers_supported === true && !limitedWebBook(ledger);
}

export function webCustomerNumberMatches(ledger: WebLedger, input: string, exceptRelationship?: string): WebPerson[] {
  const number = normalizeWebCustomerNumber(input);
  if (!number || !webCustomerNumbersAvailable(ledger)) return [];
  return ledger.people.filter((row) =>
    row.relationship_id !== exceptRelationship && row.customer_number === number);
}

export function highestCustomerNumber(people: WebPerson[]): number {
  return people.reduce((max, person) => Math.max(max, Number(person.customer_number ?? 0)), 0);
}

/** Include archived rows. Undefined means off, null means exhausted. */
export function nextWebCustomerNumber(ledger: WebLedger): string | null | undefined {
  if (!webCustomerNumbersAvailable(ledger) || !ledger.auto_customer_numbers) return undefined;
  const highest = Math.max(ledger.max_customer_number ?? 0, highestCustomerNumber(ledger.people));
  return highest < 999999 ? String(highest + 1) : null;
}

export function requireWebCustomerNumbers(ledger: WebLedger) {
  if (limitedWebBook(ledger)) throw new WebLedgerError("Full access required.", "permission_denied");
  // Outbox holds upgrade errors and retries them against a fresh ledger.
  if (!webCustomerNumbersAvailable(ledger))
    throw new WebLedgerError("Waiting for customer number support.", "lifecycle_upgrade_required");
}
