import { inventoryRecord, type InventoryRecord, type InventoryRow } from "./inventory-model";

export type InventoryState = {
  confirmed: InventoryRecord | null;
  pending: InventoryRecord | null;
  sending: InventoryRecord | null;
  event_id: string | null;
  problem: "conflict" | "blocked" | null;
  account_id: string;
};
export type StoredInventory = Omit<InventoryState, "confirmed" | "pending" | "sending"> & {
  kind: InventoryRecord["kind"];
  id: string;
  confirmed: string | null;
  pending: string | null;
  sending: string | null;
};
export function inventoryBase(confirmed: InventoryRecord | null): InventoryState {
  return { confirmed, pending: null, sending: null, event_id: null, problem: null, account_id: "" };
}

export function decodeInventory(row: StoredInventory): InventoryState {
  const read = (raw: string | null, local: boolean) => {
    if (raw === null) return null;
    const parsed = inventoryRecord(JSON.parse(raw), local);
    if (parsed.kind !== row.kind || parsed.id !== row.id) throw new Error("Wrong inventory record");
    return parsed;
  };
  const confirmed = read(row.confirmed, false),
    pending = read(row.pending, true),
    sending = read(row.sending, true);
  if (
    (!pending && (!confirmed || sending || row.problem || row.event_id)) ||
    (sending && (row.problem || sending.revision !== (confirmed?.revision ?? 0))) ||
    (pending && !row.problem && pending.revision !== (confirmed?.revision ?? 0)) ||
    (row.problem !== null && row.problem !== "conflict" && row.problem !== "blocked")
  )
    throw new Error("Inconsistent inventory record");
  return {
    confirmed,
    pending,
    sending,
    problem: row.problem,
    account_id: row.account_id,
    event_id: row.event_id,
  };
}

export function visibleInventory(state: InventoryState, owner: string): InventoryRow | null {
  const { pending, confirmed, problem, account_id } = state;
  if (!pending || (account_id && account_id !== owner))
    return confirmed ? { ...confirmed, status: "saved" } : null;
  return {
    ...pending,
    status: problem ?? "pending",
    revision: confirmed?.revision ?? 0,
    ...(problem && confirmed ? { server: confirmed } : {}),
  };
}

export function mergeInventory(state: InventoryState, remote: InventoryRecord): InventoryState {
  const { confirmed, pending, sending } = state;
  if (confirmed && confirmed.revision >= remote.revision) {
    const addTime = confirmed.revision === remote.revision && confirmed.id === remote.id &&
      confirmed.mutation_id === remote.mutation_id && confirmed.recorded_at_us === undefined &&
      remote.recorded_at_us !== undefined;
    const timing = addTime ? { recorded_at_us: remote.recorded_at_us } : {};
    // Older clients kept the immutable adjustment but discarded this link.
    if (confirmed.kind === "adjustment" && remote.kind === "adjustment" &&
        confirmed.revision === remote.revision && confirmed.id === remote.id &&
        confirmed.mutation_id === remote.mutation_id && !confirmed.undoes_adjustment_id &&
        remote.undoes_adjustment_id && confirmed.product_id === remote.product_id &&
        confirmed.delta_milli === remote.delta_milli && confirmed.date === remote.date &&
        confirmed.note === remote.note) {
      return { ...state, confirmed: { ...confirmed, ...timing, undoes_adjustment_id: remote.undoes_adjustment_id } };
    }
    return addTime ? { ...state, confirmed: { ...confirmed, ...timing } } : state;
  }
  if (!pending || ("voided" in remote && remote.voided)) return inventoryBase(remote);
  const matches = (record: InventoryRecord) =>
    record.mutation_id === remote.mutation_id &&
    JSON.stringify({ ...record, revision: remote.revision }) === JSON.stringify({ ...remote, recorded_at_us: undefined });
  if (matches(pending)) return inventoryBase(remote);
  if (sending && matches(sending)) {
    return {
      ...state,
      confirmed: remote,
      sending: null,
      pending: { ...pending, revision: remote.revision },
    };
  }
  // Keep local work for review. Only an explicit edit may replace another
  // device's revision, never an automatic retry.
  return { ...state, confirmed: remote, sending: null, problem: "conflict" };
}

/** What was seen is not what is stored any more. The screens ask for the code. */
export class InventoryChangedError extends Error {
  readonly code = "changed";

  constructor() {
    super("Inventory changed");
  }
}

export function assertInventoryOriginal(
  state: InventoryState,
  owner: string,
  original?: InventoryRow,
) {
  if (state.account_id && state.account_id !== owner) throw new Error("Wrong account");
  const row = visibleInventory(state, owner);
  if (
    !original
      ? !!row
      : !row ||
        original.id !== row.id ||
        original.kind !== row.kind ||
        original.mutation_id !== row.mutation_id ||
        (original.revision !== row.revision &&
          !(original.status === "pending" && (row.status === "saved" || row.status === "pending")))
  )
    throw new InventoryChangedError();
}

// Join only on the originating book. In particular, two Kaata books on the
// same phone may both be parties to a shared tab. Never mirror stock to a peer.
export type InventorySource = StoredInventory & {
  removed: number;
  refused: number;
  held: number;
  waiting: number;
  fallback: string | null;
};
export const inventorySources = `SELECT i.*,
  (SELECT previous.value FROM json_each(i.prior) previous
    LEFT JOIN event_log old ON old.vault_id=i.vault_id AND old.event_id=json_extract(previous.value,'$.event_id')
    LEFT JOIN credit_admission_intents decision ON decision.vault_id=i.vault_id AND decision.event_id=old.event_id
    WHERE old.rejected_at IS NULL AND decision.status IS NULL ORDER BY previous.key DESC LIMIT 1) AS fallback,
  ((coalesce(e.is_deleted,0)=1 AND NOT EXISTS (SELECT 1 FROM app_meta d
     JOIN event_log deletion ON deletion.event_id=e.current_event_id
     WHERE d.key='deletion_undo_ref:'||e.current_event_id AND deletion.server_acked_at IS NULL))
   OR t.voided_by_entry_id IS NOT NULL) AS removed,
  (ev.rejected_at IS NOT NULL OR coalesce(c.status,'')='refused' OR
    (i.kind='shared' AND EXISTS (SELECT 1 FROM tab_failed_ops f WHERE f.vault_id=i.vault_id AND f.id=i.id AND f.op='append'))) AS refused,
  (coalesce(c.status,'')='pending' OR
    (i.kind='shared' AND t.id IS NULL AND EXISTS (SELECT 1 FROM tab_outbox o WHERE o.vault_id=i.vault_id AND o.id=i.id AND o.op='append'))) AS held,
  (ev.event_id IS NOT NULL AND ev.server_acked_at IS NULL OR coalesce(t.local_pending,0)=1) AS waiting
  FROM book_inventory i
  LEFT JOIN entries e ON i.kind='private' AND e.vault_id=i.vault_id AND e.id=i.id
  LEFT JOIN event_log ev ON ev.event_id=i.event_id AND ev.vault_id=i.vault_id
  LEFT JOIN credit_admission_intents c ON c.event_id=i.event_id AND c.vault_id=i.vault_id
  LEFT JOIN tab_entries t ON i.kind='shared' AND t.id=i.id AND EXISTS(
    SELECT 1 FROM tab_links l WHERE l.tab_id=t.tab_id AND l.vault_id=i.vault_id)
`;

// Two offline amendments may precede even the first stock upload. When the
// latest credit change is held or refused, use the previous admitted lines.
export function admittedInventory(row: InventorySource): InventoryState {
  const state = decodeInventory(row);
  if (!row.refused && !row.held) return state;
  if (!row.fallback || row.kind !== "private") return inventoryBase(state.confirmed);
  const previous = JSON.parse(row.fallback);
  const pending = inventoryRecord(previous.pending, true);
  if (pending.id !== row.id || pending.kind !== "private" || pending.voided)
    throw new Error("Invalid earlier stock link");
  if (pending.mutation_id === state.confirmed?.mutation_id) return inventoryBase(state.confirmed);
  return {
    ...state,
    pending: { ...pending, revision: state.confirmed?.revision ?? 0 },
    event_id: previous.event_id,
  };
}
