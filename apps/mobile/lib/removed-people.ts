import { listArchivedPeople,listLedgerCurrencies } from "./db";
import { customerScope, belongsToOpenKaata, currentAmounts, type CustomerScope } from "./home-scope";
import { onLedgerApplied } from "./ledger-events";
import {restoreCustomer} from "./customer-removal";

export type RemovedPerson = {
  id: string;
  name: string;
  archivedAt: number;
  entries: number;
  /** Only what is still open. */
  open: { currency: string; balance: number }[];
};

export type RemovedList = {
  scope: CustomerScope;
  generation: number;
  amounts: "current";
  people: RemovedPerson[];
};
type RememberedRemoved =
  | RemovedList
  | {
      scope: CustomerScope;
      amounts: "unknown";
      people: (Pick<RemovedPerson, "id" | "name"> & { lines: number })[];
    };
let latest: RemovedList | null = null;
let generation = 0;
// One cache slot for the open scope. The scope epoch also rejects reads from a prior visit.
// A sweep can publish a whole batch without an individual event type.
onLedgerApplied((vault, _, kind) => {
  if (
    latest?.scope.vaultId === vault &&
    (!kind || kind === "person_unarchived" || kind === "person_archived")
  ) {
    latest = null;
    generation++;
  }
});

export function currentRemovedList(list: RemovedList): boolean {
  return latest === list && currentAmounts(list.scope);
}
export function rememberedRemoved(vaultId: string | null): RememberedRemoved | null {
  if (!latest || latest.scope.vaultId !== vaultId || !belongsToOpenKaata(latest.scope)) return null;
  if (currentAmounts(latest.scope)) return latest;
  return {
    scope: latest.scope,
    amounts: "unknown",
    people: latest.people.map(({ id, name, open }) => ({ id, name, lines: open.length })),
  };
}
export async function readRemovedList(scope = customerScope()): Promise<RemovedList | null> {
  if (!scope || !currentAmounts(scope)) return null;
  const vaultId = scope.vaultId;
  const ticket = ++generation;
  const currencies = await listLedgerCurrencies(vaultId);
  const found = new Map<string, RemovedPerson>();
  for (const currency of currencies)
    for (const row of await listArchivedPeople(vaultId, currency)) {
      const person = found.get(row.id) ?? {
        id: row.id,
        name: row.name,
        archivedAt: row.archived_at,
        entries: 0,
        open: [],
      };
      person.entries += row.entry_count;
      if (Number.isFinite(row.balance) && row.balance)
        person.open.push({ currency, balance: row.balance });
      found.set(row.id, person);
    }
  // The list comes sorted, the last removed first, and it is the same in each currency.
  const people = [...found.values()];
  if (ticket !== generation || !currentAmounts(scope)) return null;
  return (latest = { scope, generation: ticket, amounts: "current", people });
}
export async function restoreRemovedPerson(list: RemovedList, id: string) {
  if (!currentRemovedList(list) || !list.people.some((person) => person.id === id))
    return { ok: false, reason: "scope_changed" } as const;
  generation++;
  const result = await restoreCustomer(list.scope, id);
  if (!result.ok) return result;
  if (latest === list) latest = null;
  const scope = belongsToOpenKaata(list.scope) ? customerScope(list.scope.vaultId) : null;
  const refreshed = scope ? await readRemovedList(scope).catch(() => null) : null;
  return { ok: true, phoneTaken: result.phoneTaken, list: refreshed } as const;
}
