import { ltrIsolate } from "./direction";
import { editText } from "./edit-text";
import { normalize } from "./search";

type Labelled = { id: string; phone?: string | null; customer_number?: string | null };

/** "#25", the number this kaata gave a customer. It is private to the kaata: never put
 * it, or anything below, into what is sent, shared, printed, exported or saved to the
 * phone's contacts. */
export function customerNumberLabel(number: string | null | undefined): string {
  return number ? ltrIsolate("#" + number) : "";
}

/** Only Home and transfers need a code, and only for indistinguishable namesakes. */
export function namesakeCodes(people: readonly (Labelled & { name: string })[]) {
  const first = new Map<string, string>();
  const ids = new Set<string>();
  for (const person of people) {
    if (person.phone || person.customer_number) continue;
    const name = normalize(person.name);
    const other = first.get(name);
    if (other && other !== person.id) {
      ids.add(other);
      ids.add(person.id);
    } else first.set(name, person.id);
  }
  return ids;
}

export function customerReference(person: Labelled, codes?: ReadonlySet<string>) {
  if (person.phone) return ltrIsolate(person.phone);
  if (person.customer_number) return customerNumberLabel(person.customer_number);
  const words = editText("noPhoneInList");
  return codes?.has(person.id) ? words + " · " + ltrIsolate(person.id.slice(-8).toUpperCase()) : words;
}

/** The same for a list that is searched by number and by phone: both are there. */
export function customerDetails(person: Labelled, codes?: ReadonlySet<string>) {
  return [person.phone ? customerNumberLabel(person.customer_number) : "", customerReference(person, codes)]
    .filter(Boolean)
    .join(" · ");
}

/** Searched for "25" and found nobody: the number of the customer to add. A longer
 * text of digits, or one with a zero in front, is the beginning of a phone number. */
export function numberFromSearch(ascii: string): string | undefined {
  return /^[1-9]\d{0,3}$/.test(ascii) ? ascii : undefined;
}
