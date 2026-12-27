// The website's tallies in the shape that the shared rules read (`record-view.ts`
// from the phone app). Private ones come from the ledger, shared ones from their
// period. Nothing is worked out twice: what may be done with a shared tally is
// answered by `getTallyChangeCapabilities`, as on the phone.
import {
  isTransferUndoEntry,
  moneyOf,
  NO_FACTS,
  recordRights,
  transferUndoId,
  transferUndoStep,
  type EntryFacts,
  type PeerFact,
  type RecordAccount,
  type RecordEntry,
  type RecordRights,
  type StockFact,
  type TallyChange,
  type TransferUndoFact,
} from "../../lib/mobile-domain";
import { readTransferUndo } from "../../lib/web-entry-corrections";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import {
  getTallyChangeCapabilities,
  type WebTab,
  type WebTabEntry,
  type WebTabResponse,
} from "../../lib/web-tabs";
import { canActInWebBook } from "../../lib/web-visibility";
import { shortName } from "./tally-words";

// ─── One tally ──────────────────────────────────────────────────────────────

const privateRecords = new WeakMap<WebEntry, RecordEntry>();

/** A private tally. The same object for the same row, so a drawn row stays as it is. */
export function privateRecord(entry: WebEntry): RecordEntry {
  const known = privateRecords.get(entry);
  if (known) return known;
  const record: RecordEntry = {
    id: entry.id,
    relationship_id: entry.relationship_id,
    type: entry.type,
    amount_afn: Number(entry.amount_afn),
    currency: entry.currency,
    note: entry.note,
    created_at: entry.created_at,
    recorded_at_ms: entry.recorded_at_ms,
    updated_at: entry.updated_at,
    current_event_id: entry.current_event_id,
    receipt_method: entry.receipt_method ?? null,
    transfer_id: entry.transfer_id ?? null,
    transfer_side: entry.transfer_side ?? null,
    hawala_id: entry.hawala_id ?? null,
    ...(entry.bill_balance && { bill_balance: 1 }),
    deleted_at: entry.is_deleted ? entry.updated_at : null,
    proposed_by_user_id: null,
    accepted_at: null,
    disputed_at: entry.disputed_at ?? null,
    disputed_reason: null,
    settled_at: entry.settled_at,
  };
  privateRecords.set(entry, record);
  return record;
}

type SharedRow = { tab: WebTab; entry: WebTabEntry; unsent: boolean };
const sharedRecords = new WeakMap<WebTabEntry, SharedRow & { record: RecordEntry }>();
const sharedRows = new WeakMap<RecordEntry, SharedRow>();

/** A tally of a shared account, told from my side. `unsent`: it, or my answer to
 *  it, is still in this browser. */
export function sharedRecord(tab: WebTab, entry: WebTabEntry, unsent: boolean): RecordEntry {
  const known = sharedRecords.get(entry);
  if (known?.tab === tab && known.unsent === unsent) return known.record;
  const { you } = tab;
  const them = you === "a" ? "b" : "a";
  const other = tab.parties[them];
  const removal = entry.removal_state === "pending" && !!entry.removal_request_id;
  const { status, status_at_ms: at } = entry;
  const record: RecordEntry = {
    id: entry.id,
    relationship_id: "",
    type: (entry.direction === "a_to_b" ? "a" : "b") === you ? "debt" : "payment",
    amount_afn: Number(entry.amount),
    currency: tab.currency,
    note: entry.note,
    created_at: entry.occurred_at_ms,
    updated_at: at ?? entry.created_at_ms,
    receipt_method: entry.receipt_method ?? null,
    deleted_at: null,
    proposed_by_user_id: null,
    accepted_at: status === "accepted" ? at : null,
    disputed_at: status === "disputed" ? at : null,
    disputed_reason: status === "disputed" ? entry.dispute_reason : null,
    settled_at: null,
    tab: {
      tab_id: tab.id,
      recording_mode: tab.recording_mode,
      by: entry.created_by === you ? "me" : "them",
      created_by: entry.created_by,
      author_name: entry.author_name ?? "",
      reviewer_name: entry.reviewer_name ?? "",
      other_label: other.account_name || other.label,
      status,
      status_at: at,
      dispute_reason: entry.dispute_reason,
      kind: entry.kind,
      voided: entry.voided_by_entry_id != null,
      local_pending: unsent,
      ...(entry.dispatch_pending && { dispatch_pending: true }),
      recorded_at: entry.created_at_ms,
      // A new one gets its number here before the server has given it one.
      ...(entry.rev > 0 && { seq: entry.seq }),
      rev: entry.rev,
      proposal: entry.proposal ?? null,
      replaces_entry_id: entry.replaces_entry_id ?? null,
      replaced_by_entry_id: entry.replaced_by_entry_id ?? null,
      removal_request_id: entry.removal_request_id ?? null,
      removal_requested_by: entry.removal_requested_by ?? null,
      removal_state: entry.removal_state ?? null,
      ...(removal &&
        entry.removal_requested_by && {
          removal_request_by: entry.removal_requested_by === you ? "me" : "them",
        }),
      ...(entry.direct_change && { direct_change: entry.direct_change }),
      ...(entry.change_blocked && { change_blocked: entry.change_blocked }),
    },
  };
  sharedRecords.set(entry, { tab, entry, unsent, record });
  sharedRows.set(record, { tab, entry, unsent });
  return record;
}

/** What may be done with a shared tally. The rules are not repeated here. */
export function sharedChange(record: RecordEntry, facts: EntryFacts): TallyChange {
  const row = sharedRows.get(record);
  if (!row) return { edit: null, remove: null };
  return getTallyChangeCapabilities(row.tab, row.entry, {
    hasStock: facts.stock.length > 0,
    cash: facts.cash,
  });
}

/** The day a shared tally was settled, or null while it is open. */
export function settledOn(
  settlements: WebTabResponse["settlements"],
  entry: WebTabEntry,
): number | null {
  if (!entry.rev) return null;
  let first: { through_seq: number; settled_at_ms: number } | null = null;
  for (const item of settlements ?? [])
    if (item.through_seq >= entry.seq && (!first || item.through_seq < first.through_seq))
      first = item;
  return first?.settled_at_ms ?? null;
}

// ─── Whose tally it is, and what this person may do ─────────────────────────

/** What a row needs besides the tally and its facts. */
export type TallyPlace = { account: RecordAccount; rights: RecordRights };

/** The places of one customer. Make it once per ledger and customer (`useMemo`),
 *  so that every row gets the same objects again. */
export function tallyPlaces({
  ledger,
  person,
  owner = null,
  writable,
  books,
  hawalas = books,
  signedOut = false,
}: {
  ledger: WebLedger;
  person: WebPerson;
  /** The owner's name, or null when this browser does not know it. */
  owner?: string | null;
  /** A new tally can be recorded for this customer now. */
  writable: boolean;
  /** Bills and hawalas can be opened. */
  books: boolean;
  /** The pages of the hawalas can be opened. */
  hawalas?: boolean;
  signedOut?: boolean;
}) {
  // Only the other side writes in the account that is open now.
  const reader = person.shared?.tabs.some(
    (tab) =>
      tab.closed_at_ms == null && tab.recording_mode === "notify_one_way" && tab.role === "b",
  );
  const base = {
    name: shortName(person.name),
    owner,
    removed: person.archived_at != null,
    writable: writable && !reader,
    signedOut,
  };
  const can = {
    write: canActInWebBook(ledger, "entry.create"),
    amend: canActInWebBook(ledger, "entry.amend"),
    delete: canActInWebBook(ledger, "entry.delete"),
    books,
  };
  const own: TallyPlace = { account: { ...base, shared: null }, rights: recordRights(can) };
  // Locked by something this version does not know. It never offers what the
  // server would refuse.
  const locked: TallyPlace = {
    account: own.account,
    rights: recordRights({ ...can, amend: false, delete: false }),
  };
  const hawala: TallyPlace = {
    account: own.account,
    rights: recordRights({ ...can, books: books && hawalas }),
  };
  const before: TallyPlace = { account: { ...base, shared: "before" }, rights: own.rights };
  const shared = new Map<string, TallyPlace & { tab: WebTab }>();
  const sharedPrivate = new Set((ledger.shared_private_entries ?? []).map((entry) => entry.id));
  return {
    private(entry: WebEntry): TallyPlace {
      if (entry.hawala_id) return hawala;
      if (!entry.read_only) return own;
      const known =
        entry.bill_balance ||
        entry.transfer_id ||
        entry.settled_at != null ||
        base.removed;
      if (known) return own;
      return sharedPrivate.has(entry.id) ? before : locked;
    },
    shared(tab: WebTab): TallyPlace {
      const known = shared.get(tab.id);
      if (known?.tab === tab) return known;
      const { access } = tab;
      const place = {
        tab,
        account: {
          ...base,
          writable: writable && (tab.recording_mode !== "notify_one_way" || tab.you === "a"),
          shared: { ended: tab.closed_at_ms, change: sharedChange },
        },
        // Editing is decided by `sharedChange`. Answering has its own right.
        rights: recordRights({
          write: can.write,
          amend: access?.amend === true || access?.review === true,
          delete: access?.void === true,
          books,
        }),
      };
      shared.set(tab.id, place);
      return place;
    },
  };
}
export type TallyPlaces = ReturnType<typeof tallyPlaces>;

// ─── What hangs on a tally ──────────────────────────────────────────────────

/** Read together with the list, so that every row is right when it is first drawn. */
export type KnownFacts = {
  /** null while the number is not known. */
  photos?: (id: string) => number | null;
  stock?: (id: string) => readonly StockFact[] | undefined;
  cash?: (id: string) => boolean;
  source?: (id: string) => EntryFacts["source"];
  move?: (id: string) => EntryFacts["move"];
  draft?: (id: string) => EntryFacts["draft"];
  /** My last change of it that the account did not take. */
  refused?: (id: string) => Pick<EntryFacts, "refused" | "refusedDirect" | "refusedId"> | null;
};

/** An undo is looked up for the newest transfers. For older ones the button asks. */
const TRANSFERS = 24;

const known = (id: string, facts: KnownFacts): EntryFacts => ({
  ...NO_FACTS,
  stock: facts.stock?.(id) ?? NO_FACTS.stock,
  cash: facts.cash?.(id) ?? false,
  photos: facts.photos ? facts.photos(id) : null,
  source: facts.source?.(id) ?? null,
  move: facts.move?.(id) ?? null,
  draft: facts.draft?.(id) ?? null,
  ...facts.refused?.(id),
});

/** The facts of private tallies: the other side of a transfer and whether it can
 *  still be undone come from the ledger, the rest from `facts`. */
export function privateFacts(
  ledger: WebLedger,
  entries: readonly WebEntry[],
  facts: KnownFacts = {},
): ReadonlyMap<string, EntryFacts> {
  const transfers = entries.filter((entry) => entry.transfer_id && !entry.hawala_id);
  const undos = transferUndos(ledger, transfers);
  const peers = transferPeers(ledger, transfers);
  return new Map(
    entries.map((entry) => {
      const own = known(entry.id, facts);
      const kind = entry.hawala_id ? "hawala" : entry.bill_balance ? "bill" : null;
      return [
        entry.id,
        {
          ...own,
          source: own.source ?? (kind && { kind, id: entry.hawala_id ?? null, number: null }),
          peer: peers.get(entry.id) ?? null,
          undo: undos.get(entry.id) ?? null,
        },
      ];
    }),
  );
}

/** `personId` is the customer's `relationship_id` here, which is what opens them. */
function transferPeers(ledger: WebLedger, transfers: readonly WebEntry[]) {
  const peers = new Map<string, PeerFact>();
  if (!transfers.length) return peers;
  const sides = new Map<string, WebEntry>();
  for (const entry of ledger.entries)
    if (entry.transfer_id && !entry.is_deleted)
      sides.set(`${entry.transfer_id}:${entry.transfer_side}`, entry);
  const people = new Map(ledger.people.map((person) => [person.relationship_id, person]));
  for (const entry of transfers) {
    const peer = sides.get(
      `${entry.transfer_id}:${entry.transfer_side === "from" ? "to" : "from"}`,
    );
    const person = peer && people.get(peer.relationship_id);
    if (!peer || !person) continue;
    peers.set(entry.id, {
      ...moneyOf(privateRecord(peer)),
      personId: peer.relationship_id,
      name: person.name,
      same: peer.relationship_id === entry.relationship_id,
      ...(peer.balance_exchange && { first: peer.balance_exchange === "source" }),
    });
  }
  return peers;
}

/** Undone or not follows from the list itself. Only a transfer that still stands is
 *  asked about. */
function transferUndos(ledger: WebLedger, transfers: readonly WebEntry[]) {
  const undos = new Map<string, TransferUndoFact>();
  const undoing = new Map<string, WebEntry>();
  const open: WebEntry[] = [];
  for (const entry of transfers)
    if (isTransferUndoEntry(entry.transfer_id, entry.transfer_side, entry.id))
      undoing.set(entry.transfer_id!, entry);
    else open.push(entry);
  const standing: WebEntry[] = [];
  for (const entry of open) {
    const undo = undoing.get(transferUndoId(entry.transfer_id!) ?? "");
    if (!undo) {
      standing.push(entry);
      continue;
    }
    undos.set(entry.id, { step: "undone", at: undo.created_at });
    undos.set(undo.id, { step: "open", at: entry.created_at });
  }
  standing.sort((a, b) => b.created_at - a.created_at);
  for (const entry of standing.slice(0, TRANSFERS))
    undos.set(entry.id, { step: transferUndoStep(readTransferUndo(ledger, entry.id)), at: null });
  return undos;
}

/** The facts of the tallies in one shared period. */
export function sharedFacts(
  period: Pick<WebTabResponse, "tab" | "entries">,
  facts: KnownFacts = {},
): ReadonlyMap<string, EntryFacts> {
  const rows = new Map(period.entries.map((entry) => [entry.id, entry]));
  const money = (id: string | null | undefined) => {
    const other = id ? rows.get(id) : undefined;
    return other
      ? {
          ...moneyOf(sharedRecord(period.tab, other, false)),
          id: other.id,
          date: other.occurred_at_ms,
        }
      : null;
  };
  return new Map(
    period.entries.map((entry) => [
      entry.id,
      {
        ...known(entry.id, facts),
        newer: money(entry.replaced_by_entry_id),
        older: money(entry.replaces_entry_id),
      },
    ]),
  );
}
