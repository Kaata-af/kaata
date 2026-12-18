import { splitSearchQuery } from "./contacts-merge";
import { searchCustomerMatches } from "./search";

/** Match the ledger search, retaining the caller's order for equally relevant names. */
export function customerPickerMatches<
  T extends { id: string; name: string; phone?: string | null },
>(search: string, customers: T[]): T[] {
  const { people, relevanceById } = searchCustomerMatches(splitSearchQuery(search), customers);
  if (!relevanceById.size) return people;
  return people.slice().sort((a, b) => relevanceById.get(b.id)! - relevanceById.get(a.id)!);
}
