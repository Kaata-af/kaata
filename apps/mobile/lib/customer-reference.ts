import { ltrIsolate } from "./direction";

export function customerReference(person: { id: string; phone?: string | null }) {
  return ltrIsolate(person.phone || "#" + person.id.slice(-8).toUpperCase());
}
