import { fromMinorUnits } from "../../../mobile/lib/money";
import type { WebSession } from "./web-auth";
import type { TallyStock } from "./web-inventory";
import type { WebLedger, WebPerson } from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import { personRef } from "./web-operations";
import { changeWaitingShared, queueOperation, type OutboxItem } from "./web-outbox";
import { checkedKey, inWebStore, stored, tabKey, type StoreName } from "./web-store";
import {
  assertWebTabChange,
  sendWebTabChange,
  webSharedAmount,
  webSharedMinor,
  type WebTab,
  type WebTabChange,
  type WebTabEntry,
  type WebTabRef,
  type WebTabReplacement,
  type WebTabResponse,
} from "./web-tabs";

// Tallies of a shared account belong to two people, and the server decides.
// They are never signed. The server knows a repeat by the tally's id, so the
// same request can go again unchanged (docs/mutual-tab-design.md).

export type SharedOperation = {
  action: "shared";
  person: { relationship_id: string; user_id: string };
  tab: WebTabRef;
  change: WebTabChange;
  /** Products that the new tally handed over. */
  stock?: TallyStock;
};

export type SharedItem = Omit<OutboxItem, "op"> & { op: SharedOperation };
/** One period of a shared account in this browser's storage, as one seat may see it. */
export type TabCopy = { key: string; period: WebTabResponse; scope?: string };
/** How new each shared account in a ledger is. The ledger's own number does not say it. */
export type TabRevisions = Record<string, number>;

export const tabRevisions = (ledger: WebLedger): TabRevisions =>
  Object.fromEntries(
    ledger.people.flatMap((person) => person.shared?.tabs ?? []).map(({ id, rev }) => [id, rev]),
  );

/** The newest revision of it that any ledger in this browser had. */
export async function knownTabRevision(
  session: WebSession,
  vaultID: string,
  tabID: string,
): Promise<number> {
  const kept = await inWebStore(session, "copies", "readonly", (store) =>
    stored<{ tabs?: TabRevisions } | undefined>(store("copies").get(checkedKey(vaultID))),
  );
  return kept?.tabs?.[tabID] ?? 0;
}

/**
 * Every form saves shared tallies through this. With `keep` this browser stores
 * the change first, so that it also counts without internet. Otherwise the
 * server is asked, as always.
 */
export async function saveShared(
  {
    ledger,
    person,
    tab,
    keep,
    signal,
  }: { ledger: WebLedger; person: WebPerson; tab: WebTab; keep: boolean; signal: AbortSignal },
  change: WebTabChange,
  stock?: TallyStock,
): Promise<void> {
  assertWebTabChange(tab, change);
  if ((change.kind === "replace" || change.kind === "remove") && change.entry.rev === 0) {
    const changed = keep && await changeWaitingShared(
      { ledger, person, tab, keep, signal }, change.entry.id, change.request_id, change,
    );
    if (!changed) throw new WebLedgerError("This tally may have been sent.", "too_late");
    return;
  }
  if (!keep) {
    await sendWebTabChange(tab, change, signal);
    return;
  }
  const { id, you, recording_mode, group_id, currency } = tab;
  const op: SharedOperation = {
    action: "shared",
    person: personRef(person),
    tab: { id, you, recording_mode, group_id, currency },
    change,
    ...(stock ? { stock } : {}),
  };
  try {
    await queueOperation(ledger, JSON.parse(JSON.stringify(op)));
  } catch (error) {
    // This browser cannot keep it, and nothing was kept. The server still can.
    const storage = error instanceof WebLedgerError && error.code === "secure_storage";
    if (!storage || stock || !navigator.onLine) throw error;
    await sendWebTabChange(tab, change, signal);
  }
}

export type SharedChangeContext = Parameters<typeof saveShared>[0];

// Keep only the evidence the outbox needs. In particular, don't copy names,
// notes or another person's identity into a queued deletion.
function directEntry(row: WebTabEntry) {
  const { id, seq, rev, kind, direction, amount, created_by, status, voided_by_entry_id,
    dispatch_pending, direct_change, proposal, removal_state, receipt_method, change_blocked } = row;
  return { id, seq, rev, kind, direction, amount, created_by, status, voided_by_entry_id,
    dispatch_pending, direct_change, proposal, removal_state, receipt_method, change_blocked };
}

export function replaceTallyDirect(
  context: SharedChangeContext, entry: WebTabEntry, replacement: WebTabReplacement,
  requestId: string = crypto.randomUUID(),
): Promise<void> {
  return saveShared(context, { kind: "replace", entry: directEntry(entry), request_id: requestId, replacement });
}

export function removeTallyDirect(
  context: SharedChangeContext, entry: WebTabEntry, requestId: string = crypto.randomUUID(),
): Promise<void> {
  return saveShared(context, { kind: "remove", entry: directEntry(entry), request_id: requestId });
}

export async function withdrawDirectChange(
  context: SharedChangeContext, entryId: string, requestId: string,
): Promise<{ ok: true } | { ok: false; reason: "too_late" }> {
  const ok = await changeWaitingShared(context, entryId, requestId);
  return ok ? { ok } : { ok, reason: "too_late" };
}

/** The account that the change is for, as the ledger knows it. */
const bindingOf = (ledger: WebLedger, { person, tab }: SharedOperation) =>
  ledger.people
    .find((row) => row.relationship_id === person.relationship_id)
    ?.shared?.tabs.find((row) => row.id === tab.id);

export const sharedRevision = (ledger: WebLedger, op: SharedOperation) =>
  bindingOf(ledger, op)?.rev ?? 0;

/** A closed account takes no new tallies. What is in it can still be answered. */
export function assertSharedFits(ledger: WebLedger, op: SharedOperation) {
  const binding = bindingOf(ledger, op);
  const direct = op.change.kind === "replace" || op.change.kind === "remove";
  const takeBack = op.change.kind === "remove" && op.change.entry.status === "pending" &&
    op.change.entry.created_by === op.tab.you && op.tab.recording_mode === "review";
  if (!binding || (!takeBack && (direct || op.change.kind === "append") && binding.closed_at_ms != null))
    throw new WebLedgerError("This shared account is no longer open.", "tab_closed");
  if (direct && (binding.role !== op.tab.you || binding.currency !== op.tab.currency ||
      binding.recording_mode !== op.tab.recording_mode))
    throw new WebLedgerError("Refresh this shared account.", "stale_review");
  // The full tab reader checks for live rows, and the server repeats that
  // check under lock. A binding alone cannot tell us what an unused invite held.
  if (!takeBack && (op.change.kind === "replace" || op.change.kind === "remove") && op.change.entry.kind === "opening" &&
      ledger.people.find((row) => row.relationship_id === op.person.relationship_id)?.shared?.tabs.some(
        (row) => row.id !== binding.id && row.currency === binding.currency &&
          !(row.closed_at_ms != null && row.unjoined_invitation),
      ))
    throw new WebLedgerError("This opening carries earlier history.", "recorded_history_final");
}

/** What it adds to what this customer owes. */
export function sharedMinor({ tab, change }: SharedOperation): bigint {
  const minor = webSharedMinor(change.entry.amount);
  return (change.entry.direction === "a_to_b" ? "a" : "b") === tab.you ? minor : -minor;
}

/** The same for a strict credit limit, which also counts tallies under review. */
export function sharedExposure(op: SharedOperation): bigint {
  const { change } = op;
  if (change.kind === "append" || change.kind === "accept") return sharedMinor(op);
  // Taking back what they still review was never part of the balance.
  return change.kind === "void" && change.entry.status !== "pending" ? -sharedMinor(op) : 0n;
}

export function aboutShared(ledger: WebLedger, op: SharedOperation): OutboxItem["about"] {
  const person = ledger.people.find((row) => row.relationship_id === op.person.relationship_id);
  return {
    names: person ? [person.name] : [],
    amounts: [
      {
        type: sharedMinor(op) > 0n ? "debt" : "payment",
        amount: String(fromMinorUnits(Number(webSharedMinor(op.change.entry.amount)))),
        currency: op.tab.currency,
      },
    ],
  };
}

/** New work with the same content, for something the server said no to. */
export function sharedAgain(op: SharedOperation): SharedOperation {
  const { change } = op;
  if (change.kind !== "append") return op;
  return { ...op, change: { ...change, entry: { ...change.entry, id: crypto.randomUUID() } } };
}

/** A date from a clock that was ahead then, and that somebody corrected since. */
export function sharedOnTime(op: SharedOperation, now = Date.now()): SharedOperation {
  const { change } = op;
  if (change.kind !== "append" || change.entry.occurred_at_ms <= now + 86_400_000) return op;
  return { ...op, change: { ...change, entry: { ...change.entry, occurred_at_ms: now } } };
}

// ---- What the page shows ----------------------------------------------------

/** Moves the customer's balance, as the server will once it has the change. */
export function applySharedWork(
  ledger: WebLedger,
  { op, shared, state, before_rev }: SharedItem,
  /** Tallies that earlier work of this browser added. */
  added: ReadonlySet<string> = new Set(),
): WebLedger {
  const { change, tab } = op;
  const index = ledger.people.findIndex((row) => row.relationship_id === op.person.relationship_id);
  const person = ledger.people[index] as WebPerson | undefined;
  const binding = person?.shared?.tabs.find((row) => row.id === tab.id);
  if (!person?.shared || !binding) return ledger;
  // This ledger was downloaded after the server had answered.
  if (shared?.every((row) => row.rev <= binding.rev)) return ledger;
  // The answer is missing, and the account has moved on since it was sent. Most
  // likely by this change. The next answer comes soon and tells for certain.
  if (state === "uncertain" && binding.rev > (before_rev ?? Infinity)) return ledger;
  // The tally came with the history, and this ledger is older than the tally.
  const unknown =
    change.kind !== "append" && change.entry.rev > binding.rev && !added.has(change.entry.id);
  const minor = sharedMinor(op);
  const review = tab.recording_mode === "review";
  const under = change.kind === "append" ? review : change.entry.status === "pending";
  const move = { recorded: 0n, confirmed: 0n, pending: 0n, count: 0, mine: 0 };
  if (change.kind === "replace" || change.kind === "remove") {
    // No speculative movement. For a replay after another decision, a
    // missing base, or an unjoined private offset wait for the ledger pull.
    const original = shared?.find((row) => row.id === change.entry.id);
    if (!original?.voided_by_entry_id || original.rev <= binding.rev || unknown ||
        (original.kind === "opening" && binding.unjoined_invitation)) return ledger;
    let delta = -minor;
    if (change.kind === "replace") {
      const next = shared?.find((row) => row.id === original.replaced_by_entry_id);
      if (!next || next.rev !== original.rev || next.status !== original.status || next.voided_by_entry_id)
        return ledger;
      const amount = webSharedMinor(next.amount);
      delta += (next.direction === "a_to_b" ? "a" : "b") === tab.you ? amount : -amount;
    }
    if (under) Object.assign(move, { pending: delta, count: change.kind === "remove" ? -1 : 0 });
    else move.recorded = delta;
  } else if (change.kind === "append") {
    if (under) Object.assign(move, { pending: minor, count: 1 });
    else move.recorded = minor;
  } else if (unknown) {
    if (change.kind === "accept") Object.assign(move, { recorded: minor, confirmed: minor });
  } else if (under) {
    Object.assign(move, { pending: -minor, count: -1 });
    if (change.kind !== "void") move.mine = -1;
    if (change.kind === "accept") Object.assign(move, { recorded: minor, confirmed: minor });
  } else if (change.kind === "void") move.recorded = -minor;
  const { balances } = person.shared;
  type Balance = (typeof balances)[number];
  const listed = balances.some((row) => row.currency === tab.currency);
  const empty: Balance = {
    currency: tab.currency,
    recorded: "0",
    confirmed: "0",
    pending: "0",
    pending_count: 0,
  };
  const add = (value: string, more: bigint) => webSharedAmount(webSharedMinor(value) + more);
  const people = [...ledger.people];
  people[index] = {
    ...person,
    ...(change.kind === "append"
      ? {
          last_entry_at: Math.max(person.last_entry_at ?? 0, change.entry.occurred_at_ms),
          is_settled: false,
        }
      : {}),
    shared: {
      ...person.shared,
      pending_for_you: Math.max(0, person.shared.pending_for_you + move.mine),
      balances: (listed ? balances : [...balances, empty])
        .map((row) =>
          row.currency === tab.currency
            ? {
                ...row,
                recorded: add(row.recorded, move.recorded),
                confirmed: add(row.confirmed, move.confirmed),
                pending: add(row.pending, move.pending),
                // An older server does not count them.
                ...(row.pending_count === undefined
                  ? {}
                  : { pending_count: Math.max(0, row.pending_count + move.count) }),
              }
            : row,
        )
        .sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)),
    },
  };
  return { ...ledger, people };
}

/** Adds the newer versions of rows. The rest of the history stays as it is. */
function withRows(period: WebTabResponse, rows: readonly WebTabEntry[]): WebTabResponse {
  const known = new Map(period.entries.map((row) => [row.id, row]));
  const newer = rows.filter((row) => row.rev > (known.get(row.id)?.rev ?? -1));
  if (!newer.length) return period;
  for (const row of newer) known.set(row.id, row);
  return { ...period, entries: [...known.values()] };
}

/** Adds rows that the server confirmed to the saved copy, inside a transaction. */
export async function addToTabCopy(
  store: (name: StoreName) => IDBObjectStore,
  vaultID: string,
  tabID: string,
  rows: readonly WebTabEntry[],
) {
  const key = tabKey(vaultID, tabID);
  const kept = await stored<TabCopy | undefined>(store("copies").get(key));
  if (kept) store("copies").put({ ...kept, period: withRows(kept.period, rows) } satisfies TabCopy);
}

/**
 * A download beside what this browser knew before. The answer to a save is
 * newer than a download that began earlier, and only a download moves `rev`.
 */
export function mergeWebTab(
  known: WebTabResponse | undefined,
  next: WebTabResponse,
): WebTabResponse {
  if (!known) return next;
  if (known.tab.rev > next.tab.rev) return known;
  return withRows(
    next,
    known.entries.filter((row) => row.rev > next.tab.rev),
  );
}

export const mergeWebTabs = (known: readonly WebTabResponse[], next: readonly WebTabResponse[]) =>
  next.map((period) =>
    mergeWebTab(
      known.find(({ tab }) => tab.id === period.tab.id),
      period,
    ),
  );

/** The rows that the server gave back for work of this browser. */
export function withSharedAnswers(
  periods: WebTabResponse[],
  items: readonly OutboxItem[],
): WebTabResponse[] {
  const next = periods.map((period) =>
    items.reduce(
      (now, { op, shared }) =>
        shared && op.action === "shared" && op.tab.id === now.tab.id ? withRows(now, shared) : now,
      period,
    ),
  );
  return next.some((period, index) => period !== periods[index]) ? next : periods;
}

const live = (item: OutboxItem) => item.state === "waiting" || item.state === "uncertain";

/** The history as it will be once everything has arrived. */
export function withUnsentShared(
  periods: WebTabResponse[],
  items: readonly OutboxItem[],
  author?: string,
): WebTabResponse[] {
  let shown = withSharedAnswers(periods, items);
  for (const item of items) {
    if (item.op.action !== "shared" || !live(item) || item.deferred) continue;
    const { op, made_at_ms, id } = item as SharedItem;
    shown = shown.map((period) =>
      period.tab.id === op.tab.id ? withChange(period, op.change, made_at_ms, id, item, author) : period,
    );
  }
  return shown;
}

function withChange(
  period: WebTabResponse,
  change: WebTabChange,
  at: number,
  item: string,
  work: OutboxItem,
  author?: string,
): WebTabResponse {
  const { tab, entries } = period;
  if (change.kind === "append") {
    // The answer was lost, and a download has it already.
    if (entries.some((row) => row.id === change.entry.id)) return period;
    const row: WebTabEntry = {
      ...change.entry,
      seq: Math.max(0, ...entries.map((entry) => entry.seq)) + 1,
      rev: 0,
      ...(work.state !== "waiting" && { dispatch_pending: true }),
      ...(work.local_edit && { direct_change: { action: "replace" as const,
        request_id: work.local_edit.request_id, replacement: work.local_edit.replacement } }),
      created_by: tab.you,
      kind: "entry",
      created_at_ms: at,
      status: tab.recording_mode === "review" ? "pending" : "recorded",
      status_at_ms: null,
      dispute_reason: null,
      voids_entry_id: null,
      voided_by_entry_id: null,
      author_name: author,
    };
    return { ...period, entries: [...entries, row] };
  }
  const index = entries.findIndex((row) => row.id === change.entry.id);
  const before = entries[index] as WebTabEntry | undefined;
  if (!before || before.voided_by_entry_id != null) return period;
  if (change.kind === "replace" || change.kind === "remove") {
    if (before.rev !== change.entry.rev) return period;
    const next = [...entries];
    next[index] = { ...before, direct_change: { action: change.kind, request_id: change.request_id,
      replacement: change.kind === "replace" ? change.replacement : null } };
    return { ...period, entries: next };
  }
  if (change.kind !== "void" && before.status !== "pending") return period;
  const next = [...entries];
  next[index] =
    change.kind === "void"
      ? { ...before, voided_by_entry_id: item }
      : {
          ...before,
          status: change.kind === "accept" ? "accepted" : "disputed",
          status_at_ms: at,
          dispute_reason: change.kind === "dispute" ? change.reason.trim() || null : null,
        };
  return { ...period, entries: next };
}
