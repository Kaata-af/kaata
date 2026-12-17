import { normalize } from "./search";

// Build once per active kaata snapshot. Names are hints only, so keep every
// matching customer. Phone keys must use the same full E.164 value as the
// write path, never a shared suffix or a partially typed name.
export function indexPersonMatches<T extends { name: string; phone: string | null }>(
  people: readonly T[],
) {
  const names = new Map<string, T[]>();
  const phones = new Map<string, T[]>();
  function add(index: Map<string, T[]>, key: string, person: T) {
    const group = index.get(key);
    if (group) group.push(person);
    else index.set(key, [person]);
  }
  for (const person of people) {
    const name = normalize(person.name);
    if (name) add(names, name, person);
    if (person.phone) add(phones, person.phone, person);
  }
  return (name: string, phoneE164: string | null) => {
    const byPhone = phoneE164 && phones.get(phoneE164);
    if (byPhone) return { kind: "phone", people: byPhone } as const;
    const byName = names.get(normalize(name));
    return byName ? ({ kind: "name", people: byName } as const) : null;
  };
}
