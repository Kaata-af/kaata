import { ltrIsolate } from "./direction";

type Labelled = { id: string; phone?: string | null; customer_number?: string | null };

/** "#25", the number this kaata gave a customer. It is private to the kaata: never put
 * it, or anything below, into what is sent, shared, printed, exported or saved to the
 * phone's contacts. */
export function customerNumberLabel(number: string | null | undefined): string {
  return number ? ltrIsolate("#" + number) : "";
}

/** What tells two customers with the same name apart: phone, number, then a code. */
export function customerReference(person: Labelled) {
  return person.phone
    ? ltrIsolate(person.phone)
    : customerNumberLabel(person.customer_number) ||
        ltrIsolate("#" + person.id.slice(-8).toUpperCase());
}

/** The same for a list that is searched by number and by phone: both are there. */
export function customerDetails(person: Labelled) {
  return [person.phone ? customerNumberLabel(person.customer_number) : "", customerReference(person)]
    .filter(Boolean)
    .join(" · ");
}

/** Searched for "25" and found nobody: the number of the customer to add. A longer
 * text of digits, or one with a zero in front, is the beginning of a phone number. */
export function numberFromSearch(ascii: string): string | undefined {
  return /^[1-9]\d{0,3}$/.test(ascii) ? ascii : undefined;
}
