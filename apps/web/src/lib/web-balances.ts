import type { WebEntry, WebPerson } from "./web-ledger";

export type PersonBalanceMap = Map<string, Map<string, bigint>>;

/** Money stays in major units on the wire; calculations use exact hundredths. */
export function minorUnits(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error("Invalid ledger amount");
  return (
    (BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"))) * (match[1] ? -1n : 1n)
  );
}

export function balanceMap(
  entries: readonly WebEntry[],
  people: readonly WebPerson[] = [],
): PersonBalanceMap {
  const balances: PersonBalanceMap = new Map();
  for (const entry of entries) {
    if (entry.is_deleted || entry.disputed_at != null) continue;
    const amount = minorUnits(String(entry.amount_afn)) * (entry.type === "debt" ? 1n : -1n);
    const currencies = balances.get(entry.relationship_id) ?? new Map<string, bigint>();
    // Keep zero rows when the person has history in that denomination.
    currencies.set(entry.currency, (currencies.get(entry.currency) ?? 0n) + amount);
    balances.set(entry.relationship_id, currencies);
  }
  for (const person of people) {
    if (person.shared) {
      balances.set(
        person.relationship_id,
        new Map(person.shared.balances.map((row) => [row.currency, minorUnits(row.recorded)])),
      );
    }
  }
  return balances;
}
