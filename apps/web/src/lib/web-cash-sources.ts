import { isMetal, type CashSource } from "./mobile-domain";
import { minorUnits } from "./web-balances";
import type { WebLedger } from "./web-ledger";
import type { OutboxItem } from "./web-outbox";
import { sharedMinor, type SharedOperation } from "./web-shared-work";

/**
 * The server lists the tallies that can move cash. This adds what this browser
 * did to them and has not sent yet. `ledger` already shows that work.
 */
export function withUnsentTallies(
  saved: CashSource[],
  ledger: WebLedger,
  items: readonly OutboxItem[],
): CashSource[] {
  let sources: Map<string, CashSource> | undefined;
  const key = (id: string) => `private:${id}`;
  const known = () =>
    (sources ??= new Map(saved.map((source) => [`${source.source}:${source.id}`, source])));
  const update = (id: string, listed: boolean) => {
    const source = listed ? tallySource(ledger, id) : undefined;
    if (source) known().set(key(id), source);
    else known().delete(key(id));
  };
  for (const { vault, state, deferred, op, result } of items) {
    if (vault !== ledger.vault_id || state === "refused" || (deferred && state !== "sent"))
      continue;
    // Goods are no cash, so a tally with products is on no list.
    if (op.action === "entry-create") update(result, !op.input.inventory?.stock.length);
    if (op.action === "entry-edit") {
      const { inventory } = op.input;
      update(op.entry.id, inventory ? !inventory.stock.length : known().has(key(op.entry.id)));
    }
    if (op.action === "entries-delete") for (const { id } of op.entries) update(id, false);
    if (op.action === "shared") {
      const shared = `shared:${op.change.entry.id}`;
      if (op.change.kind === "append") {
        const source = sharedSource(ledger, op);
        if (source) known().set(shared, source);
      } else if (op.change.kind === "accept") {
        const source = known().get(shared);
        if (source) known().set(shared, { ...source, pending: 0 });
      } else known().delete(shared);
    }
  }
  // Use the current ledger for restore actions, including unsent removals.
  // A shared tally is absent from ledger.entries, so use its exact relationship.
  const people = new Map(ledger.people.map((p) => [p.relationship_id, p]));
  return (sources ? [...sources.values()] : saved).map((source) => {
    const person = source.relationship_id && people.get(source.relationship_id);
    if (!person) return source;
    return {
      ...source,
      name: person.name,
      person_id: person.user_id,
      archived_at: person.archived_at,
    };
  });
}

function sharedSource(ledger: WebLedger, op: SharedOperation): CashSource | undefined {
  const { change, tab, person, stock } = op;
  if (change.kind !== "append" || stock?.stock.length || isMetal(tab.currency)) return;
  const known = ledger.people.find((row) => row.relationship_id === person.relationship_id);
  if (!known) return;
  const minor = Number(sharedMinor(op));
  return {
    source: "shared",
    id: change.entry.id,
    name: known.name,
    relationship_id: known.relationship_id,
    direction: minor > 0 ? "out" : "in",
    currency: tab.currency,
    amount_minor: Math.abs(minor),
    occurred_at_ms: change.entry.occurred_at_ms,
    method: change.entry.receipt_method ?? null,
    pending: tab.recording_mode === "review" ? 1 : 0,
  };
}

/** The same rules as readCashSources on the server. */
function tallySource(ledger: WebLedger, id: string): CashSource | undefined {
  const entry = [...ledger.entries, ...(ledger.shared_private_entries ?? [])].find(
    (row) => row.id === id,
  );
  const person = ledger.people.find((row) => row.relationship_id === entry?.relationship_id);
  if (!entry || !person || entry.is_deleted || entry.disputed_at != null) return;
  if (entry.bill_balance || entry.hawala_id || entry.transfer_id || entry.transfer_side) return;
  const currency = entry.currency || ledger.legacy_currency;
  const minor = Number(minorUnits(String(entry.amount_afn)));
  if (isMetal(currency) || minor <= 0) return;
  return {
    source: "private",
    id,
    name: person.name,
    relationship_id: person.relationship_id,
    direction: entry.type === "payment" ? "in" : "out",
    currency,
    amount_minor: minor,
    occurred_at_ms: entry.created_at,
    method: entry.receipt_method ?? null,
    pending: 0,
  };
}
