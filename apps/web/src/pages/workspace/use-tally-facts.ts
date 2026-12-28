// What hangs on the tallies of one page: products, files, the bill they came from, and
// my own work on them that is still on its way or was refused. It is read together
// with the list and never when a row opens.
import { useContext, useMemo } from "react";
import {
  billNumber,
  type InventoryRecord,
  type MoveFact,
  type StockFact,
} from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import type { OutboxItem } from "../../lib/web-outbox";
import { inventorySeatAccess } from "../../lib/web-inventory-access";
import type { WebTab, WebTabEntry } from "../../lib/web-tabs";
import { limitedWebBook } from "../../lib/web-visibility";
import { LedgerRefresh } from "./ledger-refresh";
import type { KnownFacts } from "./tally-entry";
import { useFeed, useOnline } from "./use-feed";
import {
  InventoryBookSeat,
  InventoryModuleVisible,
  InventoryTransactionAccess,
} from "./use-inventory";
import { WebProAccess } from "./WebPro";

const NOTHING: readonly StockFact[] = [];

/** The products of each tally, from the stock book. */
export function stockByTally(
  rows: Iterable<InventoryRecord>,
): ReadonlyMap<string, readonly StockFact[]> {
  const all = [...rows];
  const products = new Map(
    all.flatMap((row) => (row.kind === "product" ? [[row.id, row] as const] : [])),
  );
  const linked = new Map<string, readonly StockFact[]>();
  for (const row of all) {
    if ((row.kind !== "private" && row.kind !== "shared") || row.voided || !row.stock.length)
      continue;
    linked.set(
      `${row.kind}:${row.id}`,
      row.stock.map(({ product_id, qty_milli, size }) => ({
        name: products.get(product_id)?.name ?? "",
        unit: size ?? products.get(product_id)?.unit ?? "",
        qty_milli,
      })),
    );
  }
  return linked;
}

const waits = (item: OutboxItem) => item.state === "waiting" || item.state === "uncertain";

/** My own work on private tallies: where one is moving to, or that a move, a change or
 *  a deletion was refused. */
export function workOnTallies(
  items: readonly OutboxItem[],
  ledger: Pick<WebLedger, "vault_id" | "people">,
  online: boolean,
) {
  const moves = new Map<string, MoveFact>();
  const refused = new Map<string, "changeNotSent" | "deleteNotSent">();
  const limited = new Set<string>();
  for (const item of items) {
    if (item.vault !== ledger.vault_id) continue;
    const { op } = item;
    if (op.action === "entry-move") {
      const { id } = op.entry;
      if (item.state === "sent") {
        moves.delete(id);
        continue;
      }
      moves.set(id, {
        name:
          ledger.people.find((row) => row.relationship_id === op.person.relationship_id)?.name ??
          item.about.names.at(-1) ??
          "",
        personId: op.person.relationship_id,
        state: item.state === "refused" ? "failed" : online && !item.deferred ? "going" : "later",
        code: item.state === "refused" ? (item.reason ?? "refused") : null,
      });
      if (item.deferred && waits(item)) limited.add(id);
    } else if (op.action === "entries-delete" || op.action === "entry-edit") {
      const deletes = op.action === "entries-delete";
      for (const { id } of deletes ? op.entries : [op.entry]) {
        if (item.state === "refused") refused.set(id, deletes ? "deleteNotSent" : "changeNotSent");
        // A newer one is on its way, or it went through.
        else refused.delete(id);
        if (item.deferred && waits(item)) limited.add(id);
      }
    } else if (op.action === "entry-create" && item.deferred && waits(item)) {
      limited.add(item.result);
    }
  }
  return { moves, refused, limited };
}

/** My direct changes of shared tallies that the account did not take. */
export function refusedShared(items: readonly OutboxItem[], vault: string) {
  const refused = new Map<
    string,
    { refused: string; refusedDirect: "replace" | "remove"; refusedId: string }
  >();
  for (const item of items) {
    if (item.vault !== vault || item.op.action !== "shared") continue;
    const { change } = item.op;
    if (change.kind !== "replace" && change.kind !== "remove") continue;
    if (item.state === "refused")
      refused.set(change.entry.id, {
        refused: item.reason ?? "refused",
        refusedDirect: change.kind,
        refusedId: item.id,
      });
    else refused.delete(change.entry.id);
  }
  return refused;
}

/** New tallies of mine that the shared account did not take, as they would stand in it.
 *  One that may have been saved is not here, because nobody can say that it does not
 *  count. The key is the work that was refused. */
export function lostShared(
  items: readonly OutboxItem[],
  vault: string,
  person: string,
  tab: Pick<WebTab, "you" | "currency">,
): ReadonlyMap<string, { reason: string | null; entry: WebTabEntry }> {
  const lost = new Map<string, { reason: string | null; entry: WebTabEntry }>();
  for (const { id, vault: book, state, reason, op, made_at_ms } of items) {
    if (book !== vault || state !== "refused" || op.action !== "shared") continue;
    if (op.person.relationship_id !== person || reason === "maybe_saved") continue;
    if (op.change.kind !== "append" || op.tab.currency !== tab.currency) continue;
    lost.set(id, {
      reason: reason ?? null,
      entry: {
        ...op.change.entry,
        seq: 0,
        rev: 0,
        created_by: tab.you,
        kind: "entry",
        created_at_ms: made_at_ms,
        status: "pending",
        status_at_ms: null,
        dispute_reason: null,
        voids_entry_id: null,
        voided_by_entry_id: null,
      },
    });
  }
  return lost;
}

/** `bills`: one of the tallies came from a bill, so its number has to be known. */
export function useKnownFacts({
  ledger,
  kind,
  count,
  photos,
  bills,
}: {
  ledger: WebLedger;
  kind: "private" | "shared";
  /** How many tallies there are. Without any, nothing is asked. */
  count: number;
  photos: (id: string) => number | null;
  bills: boolean;
}): KnownFacts {
  const plan = useContext(WebProAccess);
  const seat = useContext(InventoryBookSeat);
  const shown = useContext(InventoryModuleVisible);
  const role = useContext(InventoryTransactionAccess);
  const refreshVersion = useContext(LedgerRefresh);
  const online = useOnline();
  const place = {
    vaultID: ledger.vault_id,
    online,
    isOwner: role === "owner",
    refreshVersion,
  };
  const full = !limitedWebBook(ledger) && count > 0;
  const stock = useFeed("stock", {
    ...place,
    active: full && shown && inventorySeatAccess(seat, plan === "active").read,
  });
  const sales = useFeed("sales", { ...place, active: full && bills && role !== null });
  const products = useMemo(
    () => (stock.rows ? stockByTally(stock.rows.values()) : null),
    [stock.rows],
  );
  const billOf = useMemo(() => {
    const known = new Map<string, { id: string; number: string }>();
    for (const row of sales.rows?.values() ?? [])
      if (row.bill?.entry_id && !row.deleted)
        known.set(row.bill.entry_id, { id: row.id, number: billNumber(row.id, row.bill) });
    return known;
  }, [sales.rows]);
  return useMemo(
    () => ({
      photos,
      stock: (id) => products?.get(`${kind}:${id}`) ?? NOTHING,
      source: (id) => {
        const bill = billOf.get(id);
        return bill ? { kind: "bill", id: bill.id, number: bill.number } : null;
      },
    }),
    [photos, products, billOf, kind],
  );
}
