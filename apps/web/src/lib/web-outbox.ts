import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "./web-auth";
import { fromMinorUnits } from "../../../mobile/lib/money";
import { minorUnits } from "./web-balances";
import { effectiveWebCreditPolicy, type WebCreditPolicy } from "./web-credit";
import {
  findWebHawala,
  getWebLedger,
  prepareWebSigning,
  pushWebOperation,
  signWebOperation,
  WebLedgerRejection,
  WebDeletionRejection,
  WebStockError,
  type SignedPushEvent,
  type WebEntry,
  type WebEntryInput,
  type WebLedger,
} from "./web-ledger";
import { addToFeedCopy, feedKey, feedRefused, refreshFeedCopy, type FeedRow } from "./web-feeds";
import type { TallyStock } from "./web-inventory";
import { canonicalWebJSON, WebLedgerError } from "./web-ledger-protocol";
import {
  buildContext,
  buildOperation,
  needsLatestLedger,
  operationPeople,
  operationPermission,
  staleHawala,
  type BuiltOperation,
  type EventDraft,
  type WebOperation,
} from "./web-operations";
import { applyLedgerChanges, type LedgerChange } from "./web-projection";
import type { Transaction } from "./web-transactions";
import { nextWebCustomerNumber, webCustomerNumbersAvailable } from "./web-customer-numbers";
import {
  canonicalGroupIds,
  hawalaRecord,
  sameHawalaInput,
  uuidv5,
  type HawalaInput,
  type HawalaRecord,
} from "./mobile-domain";
import { offlineSwitch, setOfflineSwitch } from "./web-offline";
import {
  aboutRecords,
  creditSale,
  onSavedBase,
  pushRecords,
  recordedAgain,
  recordsNeeded,
  recordsProvided,
  type RecordFeed,
  type RecordsOperation,
} from "./web-records";
import {
  aboutShared,
  addToTabCopy,
  applySharedWork,
  knownTabRevision,
  sharedAgain,
  sharedExposure,
  sharedOnTime,
  sharedRevision,
  type SharedChangeContext,
  type SharedItem,
  type SharedOperation,
} from "./web-shared-work";
import { canStoreOffline, inWebStore, limitsKey, stored, onWebStoreUpgrade, WebStoreUpgradeBlocked, type StoreName } from "./web-store";
import { checkUnanswered, fetchWebTab, sendWebTabChange, type WebTabAppend, type WebTabChange, type WebTabEntry, type WebTabReplacement } from "./web-tabs";
import { closedThrough } from "./web-transfer";
import { canActInWebBook, limitedWebBook } from "./web-visibility";

// Work goes into the browser's storage first and to the server when it can.
// docs/offline.md has the rules, and what went wrong without them.

export type WorkAmount = Pick<WebEntryInput, "type" | "currency"> & { amount: string };

export type OutboxItem = {
  rial_version?: number;
  /** The order in which it was done. */
  n: number;
  id: string;
  vault: string;
  /** Still readable after the kaata left the list. */
  vault_name: string;
  made_at_ms: number;
  op: WebOperation;
  /** What the "Not sent" list says about it, also when the kaata is not open. */
  about: { names: string[]; amounts: WorkAmount[] };
  /** What the form got back, for example the new tally's id. */
  result: string;
  /** Ids that exist only once this item is saved. */
  provides: string[];
  /** Earlier items that must be saved first. */
  needs: string[];
  /** - waiting: never sent
   *  - uncertain: sent, and the answer is missing
   *  - sent: saved, and not yet in the downloaded ledger
   *  - refused: the server said no. It no longer counts. */
  state: "waiting" | "uncertain" | "sent" | "refused";
  /** The signed events, exactly as they were sent. They are never signed again. */
  events?: SignedPushEvent[];
  /** The hawala as it was sent with them. */
  hawala?: HawalaInput;
  /** The hawala as the server saved it. */
  record?: HawalaRecord;
  /** The sales, stock or cash records as the server saved them. */
  records?: FeedRow<RecordFeed>[];
  /** The rows of the shared account as the server saved them. */
  shared?: WebTabEntry[];
  /** Local only. The network receives just the final append. */
  local_edit?: { request_id: string; previous: WebTabAppend; replacement: WebTabReplacement };
  /** The shared account's last known revision before this was sent for the first time. */
  before_rev?: number;
  /** How often it was built again after the kaata had moved on. */
  attempt?: number;
  /** A strict credit limit covers it, so it counts only once the server agrees. */
  deferred?: boolean;
  /** A private deletion is visible on this device while its Undo is open. */
  undo_until?: number;
  deletion_group?: string;
  deletion_count?: number;
  reason?: string;
};

const ANSWER_WAIT_MS = 4_000;
const PAUSES_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
const MAX_ATTEMPTS = 3;
const NEW_ROW = /^(entry_created|person_added|group_created)$/;

/** Decides only whether new work goes into the outbox. What is there is always sent. */
export function outboxEnabled(): boolean {
  return offlineSwitch() && canStoreOffline();
}

export function enableOutbox(on: boolean) {
  setOfflineSwitch(on);
  publish();
}

// ---- What the page shows --------------------------------------------------

let owner = "";
// A read that began before the last start may not bring old rows back.
let starts = 0;
let items: readonly OutboxItem[] = [];
// Another tab can drop an item once its own ledger has it. This tab keeps
// showing the item until it has downloaded that ledger too.
let leaving: readonly OutboxItem[] = [];
let shown: readonly OutboxItem[] = [];
let problem: string | undefined;
/** What the last round could not send, with the server's reason. */
let held: ReadonlyMap<string, string> = new Map();
let channel: BroadcastChannel | undefined;
const listeners = new Set<() => void>();
const failures = new Map<string, unknown>();

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const outboxItems = () => shown;

/**
 * Why nothing can be sent: "network", "reload", "storage", or a code that needs
 * the person. "clock" is about single items, and the others go on.
 */
export const outboxProblem = () => problem;

export const outboxStopped = () => !!problem && problem !== "clock";

/** Why this one waits although others are sent. The server did not take it. */
export function heldReason({ id, state }: OutboxItem): string | undefined {
  if (state === "waiting") return held.get(id);
  // An earlier request may have arrived, so here only the server's own word counts.
  return state === "uncertain" ? held.get(id) || undefined : undefined;
}

function publish() {
  shown = [...leaving, ...items].sort((a, b) => a.n - b.n);
  for (const listener of listeners) listener();
}

function announce(removed: string[] = []) {
  channel?.postMessage({ removed });
}

const readAll = (session: WebSession) =>
  inWebStore(session, "outbox", "readonly", (store) =>
    stored<OutboxItem[]>(store("outbox").getAll()),
  );

async function reload(session: WebSession, removed: readonly string[] = []) {
  const start = starts;
  const next = await readAll(session);
  if (start !== starts || owner !== session.account_id) return;
  const kept = new Set(next.map((item) => item.id));
  const gone = items.filter(
    (item) => !kept.has(item.id) && item.state !== "refused" && !removed.includes(item.id),
  );
  leaving = [...leaving.filter((item) => !removed.includes(item.id)), ...gone];
  items = next;
  publish();
}

/** Items that a ledger download starting now is certain to include. */
export function sentOutboxItems(vaultID: string): string[] {
  return shown
    .filter((item) => item.vault === vaultID && (item.state === "sent" || leaving.includes(item)))
    .map((item) => item.id);
}

/** Call this after that download is on the screen and saved. */
export async function dropOutboxItems(
  session: WebSession,
  ids: readonly string[],
  ledger?: WebLedger,
) {
  // The cash book and the stock move with tallies, and have copies of their own.
  const tallies = items.filter(
    (item) => ids.includes(item.id) && item.state === "sent" && MOVES_LISTS.has(item.op.action),
  );
  if (ledger && tallies.length && !(await refreshLists(session, ledger))) {
    const late = new Set(tallies.map((item) => item.id));
    ids = ids.filter((id) => !late.has(id));
  }
  // A request without an answer can arrive after this page gave up on it.
  const late = (item: OutboxItem) =>
    item.state === "refused" && item.vault === ledger?.vault_id && hasArrived(ledger, item);
  await remove(
    session,
    items.filter((item) => (ids.includes(item.id) && item.state === "sent") || late(item)),
  );
  leaving = leaving.filter((item) => !ids.includes(item.id));
  publish();
}

const MOVES_LISTS = new Set(["entry-create", "entry-edit", "entry-move", "entries-delete", "shared"]);

/** False when a copy could not be renewed, and would miss work that is dropped now. */
async function refreshLists(session: WebSession, { vault_id, role }: WebLedger) {
  const answers = await Promise.all(
    (["cash", "stock"] as const).map((feed) =>
      refreshFeedCopy(session, vault_id, feed, role === "owner", { atOnce: true }).then(
        () => true,
        // Without the right to read it there is no copy either.
        feedRefused,
      ),
    ),
  );
  return answers.every(Boolean);
}

async function remove(session: WebSession, chosen: readonly OutboxItem[]) {
  if (!chosen.length) return;
  const gone: OutboxItem[] = [];
  await inWebStore(session, ["outbox", "copies"], "readwrite", async (store) => {
    for (const item of chosen) {
      // Another tab may have sent it, or recorded it again, in the meantime.
      const row = await stored<OutboxItem | undefined>(store("outbox").get(item.n));
      if (row && (row.id !== item.id || row.state !== item.state)) continue;
      if (item.state === "sent" && item.op.action === "entry-move") {
        store("copies").put({ key: entryMoveReceiptKey(item.op.moveId) });
      }
      if (item.deletion_group && item.undo_until && (item.state === "sent" || item.state === "refused")) {
        store("copies").put({
          key: deletionReceiptKey(item.vault, item.deletion_group, item.result),
          state: item.state, reason: item.reason,
        });
      }
      store("outbox").delete(item.n);
      gone.push(item);
    }
  });
  const ids = gone.map((item) => item.id);
  items = items.filter((item) => !ids.includes(item.id));
  // Other tabs keep a saved item until they have the ledger themselves.
  announce(gone.filter((item) => item.state !== "sent").map((item) => item.id));
}

/** Answers with false if one of them was removed or replaced in the meantime. */
async function put(
  session: WebSession,
  changed: readonly OutboxItem[],
  /** What has to be kept in the same step. */
  also?: (store: (name: StoreName) => IDBObjectStore) => Promise<void>,
): Promise<boolean> {
  const gone = new Set<string>();
  const stores: StoreName[] = also ? ["outbox", "copies", "rows"] : ["outbox"];
  await inWebStore(session, stores, "readwrite", async (store) => {
    for (const item of changed) {
      const row = await stored<OutboxItem | undefined>(store("outbox").get(item.n));
      if (row?.id === item.id) store("outbox").put(item);
      else gone.add(item.id);
    }
    await also?.(store);
  });
  const next = new Map(changed.map((item) => [item.id, item]));
  items = items.filter((item) => !gone.has(item.id)).map((item) => next.get(item.id) ?? item);
  publish();
  announce();
  return !gone.size;
}

const live = (item: OutboxItem) => item.state === "waiting" || item.state === "uncertain";

/** How much work of this account would be lost with this browser. */
export const unsentWork = () => shown.filter((item) => item.state !== "sent").length;

export const unsentForPerson = (vaultID: string, relationshipID: string) =>
  shown.some(
    (item) =>
      live(item) &&
      item.vault === vaultID &&
      [...operationPeople(item.op), ...item.provides].includes(relationshipID),
  );

/**
 * The ledger as it will be once everything has arrived. `unsent` has the ids of
 * new and changed rows, and of their customers.
 */
export function projectOutbox(
  ledger: WebLedger,
  all: readonly OutboxItem[],
): { ledger: WebLedger; unsent: ReadonlySet<string> } {
  const unsent = new Set<string>();
  const added = new Set<string>();
  for (const item of all) {
    if (item.vault !== ledger.vault_id || item.state === "refused" ||
        (item.rial_version ?? 0) !== (ledger.rial_version ?? 0)) continue;
    if (item.deferred && live(item)) {
      for (const id of operationPeople(item.op)) unsent.add(id);
      continue;
    }
    if (item.op.action === "shared") {
      const previous = ledger;
      ledger = applySharedWork(ledger, item as SharedItem, added);
      if (item.op.change.kind === "append") added.add(item.result);
      if (item.op.change.kind === "replace" && previous !== ledger) {
        // A second edit may already refer to the acknowledged replacement
        // while the ledger download is still at the original revision.
        const originalID = item.op.change.entry.id;
        const next = item.shared?.find((row) => row.id === originalID)?.replaced_by_entry_id;
        if (next) added.add(next);
      }
      if (live(item)) unsent.add(item.result).add(item.op.person.relationship_id);
      continue;
    }
    if (item.op.action === "records" && live(item))
      for (const { record } of item.op.changes) unsent.add(record.id);
    const changes = itemChanges(ledger, item);
    if (!changes) continue;
    ledger = applyLedgerChanges(ledger, changes, "outbox");
    if (!live(item)) continue;
    if (item.op.action === "person-number") unsent.add(item.op.person.relationship_id);
    for (const { target, relationship } of changes) {
      unsent.add(target);
      if (relationship) unsent.add(relationship);
    }
  }
  return { ledger, unsent };
}

function itemChanges(ledger: WebLedger, item: OutboxItem): LedgerChange[] | undefined {
  const hawala = item.op.action === "hawala" ? (item.hawala ?? item.op.input) : undefined;
  const saved = item.events?.map((event) => ({ ...eventChange(event), hawala }));
  // New rows are recognised by their id. A change to an older row counts only
  // while that row is still what the person changed.
  if (saved?.every((change) => NEW_ROW.test(change.type))) return saved;
  try {
    const context = buildContext(item.id, item.made_at_ms, true);
    const { drafts } = buildOperation(ledger, item.op, context);
    return (
      saved ??
      drafts.map((draft, index) => ({
        ...draft,
        event_id: eventID(item, draft),
        hlc: { pms: item.made_at_ms, l: index, did: "" },
        hawala,
      }))
    );
  } catch {
    return undefined;
  }
}

function eventChange(event: SignedPushEvent): LedgerChange {
  const { physical_ms: pms, logical: l, device_id: did } = event.hlc;
  return {
    event_id: event.event_id,
    type: event.event_type,
    target: event.target_id,
    relationship: event.relationship_id,
    payload: event.payload,
    hlc: { pms, l, did },
  };
}

// The server keeps a refused id refused for good, so a rebuilt event is new.
function eventID(
  { id, attempt = 0 }: Pick<OutboxItem, "id" | "attempt">,
  { type, target, eventID: own }: Pick<EventDraft, "type" | "target" | "eventID">,
): string {
  return own ?? uuidv5(id, `event:${attempt}:${type}:${target}`);
}

// ---- Saving ---------------------------------------------------------------

/** The rows this operation relies on, by id. */
function references(op: WebOperation): string[] {
  const ids = operationPeople(op);
  if (op.action === "entry-edit" || op.action === "entry-move") ids.push(op.entry.id, op.entry.current_event_id);
  if (op.action === "entries-delete")
    for (const entry of op.entries) ids.push(entry.id, entry.current_event_id);
  if (op.action === "person-note" && op.person.note_event_id) ids.push(op.person.note_event_id);
  if ((op.action === "person-number" || op.action === "auto-customer-numbers") && op.previous)
    ids.push(op.previous);
  if (op.action === "person-groups") ids.push(...op.previous, ...op.groups);
  if ((op.action === "group-save" || op.action === "group-archive") && op.original)
    ids.push(op.original.id);
  if (op.action === "records") ids.push(...recordsNeeded(op));
  if (op.action === "shared" && op.change.kind !== "append") ids.push(op.change.entry.id);
  return ids;
}

function aboutOperation(ledger: WebLedger, op: WebOperation): OutboxItem["about"] {
  if (op.action === "records") return aboutRecords(op);
  if (op.action === "shared") return aboutShared(ledger, op);
  const people = operationPeople(op);
  const names =
    "name" in op
      ? [op.name]
      : "original" in op
        ? [op.original?.name ?? ""]
        : ledger.people
            .filter((row) => people.includes(row.relationship_id))
            .map((row) => row.name);
  if (op.action === "entry-create" || op.action === "entry-edit" || op.action === "entry-move")
    return { names, amounts: [op.input] };
  if (op.action === "transfer") {
    const { fromAmount, fromCurrency } = op.draft;
    return {
      names,
      amounts: [{ type: "payment", amount: String(fromAmount), currency: fromCurrency }],
    };
  }
  if (op.action === "hawala") {
    const { sender, recipient, amount_minor, currency } = op.input;
    return {
      names: [sender.name, recipient.name],
      amounts: [{ type: "payment", amount: String(fromMinorUnits(amount_minor)), currency }],
    };
  }
  if (op.action !== "entries-delete") return { names, amounts: [] };
  const gone = op.entries.map((entry) => entry.id);
  return {
    names,
    amounts: [...ledger.entries, ...(ledger.shared_private_entries ?? [])]
      .filter((row) => gone.includes(row.id))
      .map(({ type, amount_afn, currency }) => ({ type, amount: String(amount_afn), currency })),
  };
}

/** Checks what the person did against the ledger they see, and plans its ids. */
async function planItem(
  session: WebSession | null,
  ledger: WebLedger,
  op: WebOperation,
  saved = false,
  /** Work that is saved in the same step. */
  before: readonly Omit<OutboxItem, "n">[] = [],
): Promise<{ result: string; item?: Omit<OutboxItem, "n"> }> {
  if (!session || owner !== session.account_id)
    throw new WebLedgerError("Your session has ended. Sign in again.", "session_expired");
  // The server checks the rights to stock, the cash book and shared accounts.
  // They are no part of the ledger, and the page has checked what it knows.
  const signs = op.action === "records" ? !!creditSale(op) : op.action !== "shared";
  if (limitedWebBook(ledger) || (signs && !canActInWebBook(ledger, operationPermission(op))))
    throw new WebLedgerError(
      "You do not have permission to make this change.",
      "permission_denied",
    );
  // Work that cannot be signed later must not be accepted now.
  if (signs) await prepareWebSigning(session, ledger);
  const id = crypto.randomUUID();
  const { drafts, result, hawala } = buildOperation(ledger, op, buildContext(id, undefined, saved));
  const unsigned = op.action === "records" || op.action === "shared";
  if (!drafts.length && !hawala && !unsigned) return { result };
  const wanted = references(op);
  const deferred = await underStrictLimit(session, ledger, op, drafts);
  const item: Omit<OutboxItem, "n"> = {
    id,
    vault: ledger.vault_id,
    rial_version: ledger.rial_version,
    vault_name: ledger.name,
    made_at_ms: Date.now(),
    op,
    about: aboutOperation(ledger, op),
    result,
    provides: [
      ...drafts.flatMap((draft) =>
        NEW_ROW.test(draft.type)
          ? [
              draft.type === "person_added" ? draft.relationship! : draft.target,
              eventID({ id }, draft),
            ]
          : [eventID({ id }, draft)],
      ),
      ...(op.action === "records" ? recordsProvided(op) : []),
      ...(op.action === "shared" && op.change.kind === "append" ? [result] : []),
    ],
    needs: [...items.filter(live), ...before]
      .filter((earlier) => earlier.provides.some((made) => wanted.includes(made)))
      .map((earlier) => earlier.id),
    state: "waiting",
    ...(deferred ? { deferred } : {}),
    ...(op.action === "shared" ? { before_rev: sharedRevision(ledger, op) } : {}),
  };
  return { result, item };
}

// The server stops a clerk, and sometimes an editor, at a strict limit. Nobody
// here knows what other devices recorded, so such an amount waits for its answer.
async function underStrictLimit(
  session: WebSession,
  ledger: WebLedger,
  op: WebOperation,
  drafts: readonly EventDraft[],
): Promise<boolean> {
  if (ledger.role !== "clerk" && ledger.role !== "editor") return false;
  const rows = new Map(
    [...ledger.entries, ...(ledger.shared_private_entries ?? [])].map((row) => [row.id, row]),
  );
  const moved: { person: string; currency: string; minor: bigint }[] = [];
  const count = (
    person: string,
    row: Pick<WebEntry, "type" | "currency" | "amount_afn">,
    by = 1n,
  ) =>
    moved.push({
      person,
      currency: row.currency,
      minor: minorUnits(String(row.amount_afn)) * (row.type === "debt" ? by : -by),
    });
  for (const { type, target, relationship, payload } of drafts) {
    const before = rows.get(target);
    if (type === "entry_created") count(relationship!, payload as WebEntry);
    else if (before && type === "entry_deleted") count(relationship!, before, -1n);
    else if (before && type === "entry_amended") {
      count(relationship!, before, -1n);
      count(relationship!, { ...before, ...(payload as { changes: object }).changes });
    }
  }
  if (op.action === "shared")
    moved.push({
      person: op.person.relationship_id,
      currency: op.tab.currency,
      minor: sharedExposure(op),
    });
  if (!moved.length) return false;
  const known = await inWebStore(session, "copies", "readonly", (store) =>
    stored<{ policies: WebCreditPolicy[] } | undefined>(
      store("copies").get(limitsKey(ledger.vault_id)),
    ),
  ).catch(() => undefined);
  return moved.some(({ person, currency }) => {
    const policy = effectiveWebCreditPolicy(known?.policies ?? [], person, currency);
    if (policy?.mode !== "clerk_block") return false;
    if (ledger.role === "editor" && !policy.restrict_editors) return false;
    const change = moved
      .filter((row) => row.person === person && row.currency === currency)
      .reduce((sum, row) => sum + row.minor, 0n);
    return (
      (change > 0n && policy.max_collect_minor !== null) ||
      (change < 0n && policy.max_pay_minor !== null)
    );
  });
}

// Plan each deletion against its own credit exposure. The rows share one
// deadline and are committed together, but can be admitted independently.
async function planSelection(session: WebSession | null, ledger: WebLedger, op: WebOperation) {
  if (op.action !== "entries-delete") {
    const { result, item } = await planItem(session, ledger, op);
    return { result, planned: item ? [item] : [] };
  }
  const planned: Omit<OutboxItem, "n">[] = [];
  for (const entry of op.entries) {
    const { item } = await planItem(session, ledger, { ...op, entries: [entry] });
    if (!item) throw new WebLedgerError("The entry changed.", "stale_entry");
    planned.push({ ...item, deletion_group: planned[0]?.id ?? item.id, deletion_count: op.entries.length });
  }
  return { result: planned.length === 1 ? planned[0].result : ledger.vault_id, planned };
}

const notStored = () =>
  new WebLedgerError("Browser storage is unavailable. Enable it before saving.", "secure_storage");

/** The products of a tally. They are a record of their own, and need the tally. */
function tallyStock(tally: string, stock: TallyStock): RecordsOperation {
  const { base_revision, base_mutation = null, ...link } = stock;
  const record = {
    ...link,
    id: tally,
    revision: base_revision,
    mutation_id: crypto.randomUUID(),
  };
  return { action: "records", feed: "stock", changes: [{ record, base: base_mutation }] };
}

/**
 * Keeps what the person did, and shows it. While there is internet it waits a
 * moment for the answer, so a refusal still appears in the form. An item that
 * was never saved can be replaced in the same step.
 */
export async function queueOperation(
  ledger: WebLedger,
  op: WebOperation,
  replaces?: string,
): Promise<string> {
  const session = getWebSession();
  const { result, planned } = await planSelection(session, ledger, op);
  const first = planned[0];
  const stock =
    op.action === "entry-create" || op.action === "entry-edit"
      ? op.input.inventory
      : op.action === "shared"
        ? op.stock
        : undefined;
  if (stock) {
    const link = tallyStock(result, stock);
    const { item } = await planItem(session, ledger, link, false, planned);
    planned.push({
      ...item!,
      about: first?.about ?? aboutOperation(ledger, op),
      // Also after an edit, which makes no id that the products could name.
      needs: [...new Set([...item!.needs, ...(first ? [first.id] : [])])],
    });
  }
  if (!planned.length) return result;
  const old = items.find((row) => row.id === replaces);
  const added: OutboxItem[] = [];
  try {
    await inWebStore(session!, "outbox", "readwrite", async (store) => {
      if (replaces) {
        const row = old && (await stored<OutboxItem | undefined>(store("outbox").get(old.n)));
        // It may have been sent while the form was open.
        if (row?.id !== replaces || !/^(waiting|refused)$/.test(row.state)) throw staleHawala();
        store("outbox").delete(row.n);
      }
      for (const item of planned) {
        const work = item.op;
        // Two tabs can save against the same stale page. Allocate under the
        // IndexedDB write lock, then keep this choice even on a later retry.
        if ((work.action === "person-create" || work.action === "person-discovered") &&
            work.customer_number === undefined && webCustomerNumbersAvailable(ledger)) {
          const rows = await stored<OutboxItem[]>(store("outbox").getAll());
          const current = projectOutbox(ledger, rows).ledger;
          item.op = { ...work, customer_number: nextWebCustomerNumber(current) ?? null };
        }
        added.push({ ...item, n: Number(await stored(store("outbox").add(item))) });
      }
    });
  } catch (error) {
    if (error instanceof WebStoreUpgradeBlocked) throw error;
    throw error instanceof WebLedgerError ? error : notStored();
  }
  items = [...items.filter((row) => row.id !== replaces), ...added];
  publish();
  announce(replaces ? [replaces] : []);
  const refused = await sentAtOnce(added);
  if (refused.length) {
    if (op.action === "entries-delete" && added.length > 1) {
      // Keep each refused row on Not sent, and preserve successful overlays.
      throw new WebDeletionRejection(added.map((row) => {
        const answer = refused.find((failed) => failed.id === row.id) ?? items.find((item) => item.id === row.id);
        return {
          entryId: row.result, eventId: answer?.events?.[0]?.event_id ?? row.provides[0],
          status: answer?.state === "refused" ? "refused" : answer?.state === "sent" ? "recorded" : "pending",
          reason: answer?.reason,
        };
      }));
    }
    // The form is still open and says why. Only what was on the list before
    // the form opened stays there.
    if (!replaces) await remove(session!, refused);
    publish();
    const cause = refusal(refused[0]);
    // The tally itself was saved, and nobody should record it again.
    if (stock && first && refused[0].id !== first.id)
      throw new WebStockError({ ...stock, id: result, mutation_id: "" }, false);
    throw cause;
  }
  return result;
}

/** Replace a waiting append in place or retract a waiting direct change.
 * A new outbox id invalidates any stale sender's put. The tally id, order
 * and dependencies on earlier work survive. A claimed row is immutable. */
export async function changeWaitingShared(
  { ledger, tab, person, signal }: SharedChangeContext, entryId: string, requestId: string,
  change?: Extract<WebTabChange, { kind: "remove" | "replace" }>,
): Promise<boolean> {
  const session = getWebSession();
  if (!session || owner !== session.account_id || signal.aborted) return false;
  const old = items.find((row): row is SharedItem => row.state === "waiting" &&
    row.vault === ledger.vault_id && row.op.action === "shared" &&
    row.op.person.relationship_id === person.relationship_id && row.op.tab.id === tab.id &&
    row.op.tab.you === tab.you && row.op.tab.currency === tab.currency &&
    row.op.tab.group_id === tab.group_id && row.op.tab.recording_mode === tab.recording_mode &&
    row.op.change.entry.id === entryId &&
    (row.op.change.kind === "append" ? change ? !row.local_edit : row.local_edit?.request_id === requestId :
      !change && (row.op.change.kind === "replace" || row.op.change.kind === "remove") &&
        row.op.change.request_id === requestId));
  if (!old) return false;
  let updated: OutboxItem | undefined;
  if (old.op.change.kind === "append") {
    if (old.op.stock) throw new WebLedgerError("This tally has stock.", "correction_stock");
    const previous = old.op.change.entry;
    if (change?.kind === "replace" && previous.receipt_method)
      throw new WebLedgerError("This tally has a cash mark.", "correction_cash");
    if (change?.kind !== "remove") {
      const { amount, direction, occurred_at_ms, note } = change?.replacement ?? old.local_edit!.previous;
      const entry = { ...previous, amount, direction, occurred_at_ms, note };
      const op: SharedOperation = { ...old.op, change: { kind: "append", entry } };
      const { item } = await planItem(session, ledger, op);
      if (!item) return false;
      updated = { ...item, n: old.n, made_at_ms: old.made_at_ms, needs: old.needs,
        ...(change && { local_edit: { previous, request_id: requestId, replacement: change.replacement } }) };
    }
  }
  const ok = await inWebStore(session, "outbox", "readwrite", async (store) => {
    const all = await stored<OutboxItem[]>(store("outbox").getAll());
    if (signal.aborted || !isSameWebSession(getWebSession(), session) ||
        !all.some((row) => row.n === old.n && row.id === old.id && row.state === "waiting") ||
        all.some((row) => row.needs.includes(old.id))) return false;
    if (updated) store("outbox").put(updated);
    else store("outbox").delete(old.n);
    return true;
  });
  if (!ok) return false;
  if (isSameWebSession(getWebSession(), session)) {
    items = items.filter((item) => item.id !== old.id);
    if (updated) items = [...items, updated].sort((a, b) => a.n - b.n);
    publish();
    announce([old.id]);
    if (updated) {
      const refused = await sentAtOnce([updated]);
      if (refused.length) throw refusal(refused[0]);
    }
  }
  return true;
}

type CorrectionOperation = Extract<WebOperation, { action: "entry-move" | "entries-delete" | "transfer" }>;

/** These changes always use durable storage, including when normal writes are online-only. */
export async function queueEntryCorrection(ledger: WebLedger, op: CorrectionOperation, windowMs = 0): Promise<OutboxItem> {
  const session = getWebSession();
  if (!session || !canStoreOffline()) throw notStored();
  const { planned } = await planSelection(session, ledger, op);
  if (!planned.length) throw new WebLedgerError("The entry changed.", "stale_entry");
  const added = await inWebStore(session, "outbox", "readwrite", async (store) => {
    const all = await stored<OutboxItem[]>(store("outbox").getAll());
    const original = op.action === "entry-move" ? [op.entry.id]
      : op.action === "entries-delete" ? op.entries.map((entry) => entry.id) : [];
    for (const earlier of all.filter((row) => row.vault === ledger.vault_id)) {
      const work = earlier.op;
      if (op.action === "transfer" && op.undo && work.action === "transfer") {
        if (work.undo === op.undo && earlier.state !== "refused") return [earlier];
        if (earlier.result === op.undo) {
          if (earlier.state === "refused") throw new WebLedgerError("Original refused.", "stale_transfer");
          if (live(earlier)) planned[0].needs.push(earlier.id);
        }
      }
      if (!live(earlier)) continue;
      if ((work.action === "entry-move" && original.includes(work.entry.id)) ||
        (work.action === "entries-delete" && work.entries.some((entry) => original.includes(entry.id))))
        throw new WebLedgerError("This tally already has a pending correction.", "pending_write");
    }
    const undoUntil = windowMs ? Date.now() + windowMs : undefined;
    const rows: OutboxItem[] = [];
    for (const draft of planned) {
      const row = undoUntil ? { ...draft, undo_until: undoUntil } : draft;
      rows.push({ ...row, n: Number(await stored(store("outbox").add(row))) });
    }
    return rows;
  });
  items = [...items, ...added.filter((row) => !items.some(({ id }) => id === row.id))];
  publish();
  announce();
  void sendOutbox();
  return { ...added[0], deferred: added.some((row) => row.deferred) };
}

export const readEntryCorrectionItems = (session: WebSession) => readAll(session);

const entryMoveReceiptKey = (id: string) => `entry-move-saved:${id}`;
export const wasEntryMoveSaved = (session: WebSession, id: string) =>
  inWebStore(session, "copies", "readonly", (store) => stored<{ key: string } | undefined>(store("copies").get(entryMoveReceiptKey(id))));

const deletionReceiptKey = (vault: string, group: string, entry: string) =>
  `deletion-result:${vault}:${group}:${entry}`;

export function readDeletionGroup(session: WebSession, vault: string, group: string, ids: readonly string[]) {
  return inWebStore(session, ["outbox", "copies"], "readonly", async (store) => {
    const all = await stored<OutboxItem[]>(store("outbox").getAll());
    const rows = all.filter((row) => row.vault === vault && (row.deletion_group ?? row.id) === group);
    const withdrawn = !!(await stored(store("copies").get(`undone-entry:${vault}:${group}`)));
    const results = await Promise.all(ids.map(async (id) => {
      const current = rows.find((row) => row.result === id);
      if (current) return current;
      return stored<Pick<OutboxItem, "state" | "reason" | "deferred" | "undo_until"> | undefined>(
        store("copies").get(deletionReceiptKey(vault, group, id)),
      );
    }));
    return { withdrawn, results };
  });
}

export async function withdrawEntryDeletion(session: WebSession, vault: string, id: string): Promise<"undone" | "already_undone" | "too_late"> {
  const gone = new Set<string>();
  const result = await inWebStore(session, ["outbox", "copies"], "readwrite", async (store) => {
    const key = `undone-entry:${vault}:${id}`;
    const all = await stored<OutboxItem[]>(store("outbox").getAll());
    const rows = all.filter((item) => (item.deletion_group ?? item.id) === id && item.vault === vault && item.op.action === "entries-delete");
    if (!rows.length || rows.length !== (rows[0].deletion_count ?? 1) ||
        rows.some((row) => row.state !== "waiting" || !row.undo_until || Date.now() >= row.undo_until))
      return await stored(store("copies").get(key)) ? "already_undone" : "too_late";
    for (const row of rows) {
      gone.add(row.id);
      store("outbox").delete(row.n);
    }
    store("copies").put({ key });
    return "undone";
  });
  if (result === "undone") {
    items = items.filter((item) => !gone.has(item.id));
    leaving = leaving.filter((item) => !gone.has(item.id));
    publish();
    announce([...gone]);
    void sendOutbox();
  }
  return result;
}

/** The sales, stock or cash records of saved work, once the server has them. */
export const savedRecords = (mutation: string) =>
  items.find(
    ({ op }) =>
      op.action === "records" && op.changes.some(({ record }) => record.mutation_id === mutation),
  )?.records;

/** Whether a saved amount does not count yet, because of a strict credit limit. */
export const waitsForLimit = (result: string) =>
  items.some((item) => item.result === result && item.deferred && live(item));

function refusal(item: OutboxItem): unknown {
  const cause = failures.get(item.id);
  failures.delete(item.id);
  return cause ?? new WebLedgerRejection("Kaata refused this change.", item.reason ?? "");
}

// Forms that still wait for the server. Whoever takes the id out decides: the
// form closes, or the sender refuses the work and the form says so.
const forms = new Set<string>();

// Work that somebody is changing right now. The old version must not leave.
const editing = new Set<string>();

/** Keeps unsent work here until the returned function is called. */
export function holdOutboxItem(id: string): () => void {
  editing.add(id);
  return () => {
    editing.delete(id);
    void sendOutbox();
  };
}

/** Sends them now. Answers with what the server refuses within a moment. */
async function sentAtOnce(work: readonly OutboxItem[], form = true): Promise<OutboxItem[]> {
  if (form && navigator.onLine) for (const { id } of work) forms.add(id);
  void sendOutbox();
  const answers = navigator.onLine ? await Promise.all(work.map(({ id }) => answered(id))) : [];
  for (const { id } of work) forms.delete(id);
  return answers.flatMap((item) => (item?.state === "refused" ? item : []));
}

function answered(id: string): Promise<OutboxItem | undefined> {
  const form = forms.has(id);
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = setTimeout(() => {
      if (!form || forms.delete(id)) finish(undefined);
    }, ANSWER_WAIT_MS);
    const finish = (item: OutboxItem | undefined) => {
      clearTimeout(timer);
      stop();
      resolve(item);
    };
    const look = () => {
      const item = items.find((row) => row.id === id);
      if (!item || !live(item)) finish(item);
      // Offline or not, the person should not wait for a retry.
      else if (outboxStopped() || held.has(id)) finish(undefined);
    };
    stop = subscribeOutbox(look);
    look();
  });
}

// ---- Sending --------------------------------------------------------------

let sending: Promise<void> | undefined;
let again = false;
let pauses = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Sends what waits, in order. Another tab may already be doing it. */
export function sendOutbox(): Promise<void> {
  again = true;
  clearTimeout(timer);
  return (sending ??= sendWhileAsked());
}

async function sendWhileAsked() {
  // `sending` has to be set before this can end.
  await undefined;
  let useful = true;
  while (again && useful) {
    again = false;
    useful = await sendOnce();
  }
  // In the same step as the last look at `again`, so that no call gets lost.
  sending = undefined;
  if (useful && items.some(live)) {
    const now = Date.now();
    const nextUndo = Math.min(...items.flatMap((item) => live(item) && item.undo_until && item.undo_until > now ? [item.undo_until - now] : []));
    timer = setTimeout(sendOutbox, Math.min(nextUndo, PAUSES_MS[Math.min(pauses, PAUSES_MS.length - 1)]));
    pauses++;
  } else pauses = 0;
}

/** False when there is nothing to send, or nobody to send it for. */
async function sendOnce(): Promise<boolean> {
  try {
    const session = getWebSession();
    if (!session || owner !== session.account_id || !canStoreOffline()) return false;
    if (firstLoad) await firstLoad;
    if (!items.some(live)) {
      held = new Map();
      report(undefined);
      return false;
    }
    await navigator.locks.request(
      `kaata-send:${session.account_id}`,
      { ifAvailable: true },
      async (lock) => {
        if (lock) await drain(session);
      },
    );
  } catch (error) {
    report(error instanceof WebStoreUpgradeBlocked ? error.code : "storage");
  }
  return true;
}

function report(next: string | undefined) {
  if (next === problem) return;
  problem = next;
  publish();
}

type Verdict =
  | { do: "stop"; problem: string }
  // `book`: nothing for this kaata can be sent now.
  | { do: "hold"; reason: string; book?: boolean }
  | { do: "again"; reason: string }
  // It was saved before, with this revision.
  | { do: "saved"; revision: number }
  | { do: "refuse"; reason: string };

async function drain(session: WebSession) {
  const ledgers = new Map<string, WebLedger>();
  const waiting = new Map<string, string>();
  const books = new Map<string, string>();
  await reload(session);
  for (;;) {
    if (!isSameWebSession(getWebSession(), session)) return;
    let item = nextItem(items, waiting);
    if (!item) break;
    if (editing.has(item.id)) {
      waiting.set(item.id, "");
      continue;
    }
    const closed = books.get(item.vault);
    if (closed !== undefined) {
      waiting.set(item.id, closed);
      continue;
    }
    const { action } = item.op;
    if (action === "entries-delete" && item.deletion_group && (item.deletion_count ?? 0) > 1) {
      const result = await sendDeletions(session, item, waiting, ledgers);
      if (result === "network") return report("network");
      if (result === "done") continue;
      // A failed batch may have persisted its signatures before the failure.
      const currentID = item.id;
      item = items.find((row) => row.id === currentID);
      if (!item || !live(item)) continue;
    }
    const send = action === "records" ? sendRecords : action === "shared" ? sendShared : sendItem;
    const verdict = await send(session, item, ledgers);
    if (verdict?.do === "stop") return report(verdict.problem);
    if (verdict?.do === "hold") {
      waiting.set(item.id, verdict.reason);
      if (verdict.book) books.set(item.vault, verdict.reason);
      continue;
    }
    if (verdict?.do === "refuse") await refuse(session, item, verdict.reason);
    pauses = 0;
    if (outboxStopped()) report(undefined);
  }
  // What stands behind an item that waits has to wait as well.
  held = new Map(items.filter(live).map((item) => [item.id, waiting.get(item.id) ?? ""]));
  problem = [...waiting.values()].includes("future_hlc") ? "clock" : undefined;
  publish();
}

// Items go in the order they were done. One that has to wait holds back only
// what depends on it, and other work for the same customers.
function nextItem(
  all: readonly OutboxItem[],
  held: ReadonlyMap<string, string>,
): OutboxItem | undefined {
  const waiting = new Set<string>();
  const people = new Set<string>();
  for (const item of all) {
    if (!live(item)) continue;
    const about = [...operationPeople(item.op), ...item.provides];
    if (
      !held.has(item.id) &&
      !(item.undo_until && Date.now() < item.undo_until) &&
      !item.needs.some((id) => waiting.has(id)) &&
      !about.some((id) => people.has(id))
    )
      return item;
    waiting.add(item.id);
    for (const id of about) people.add(id);
  }
}

// Batch only siblings that could each be sent now. If any row has already
// arrived or changed, let the normal single-item path reconcile it first.
async function sendDeletions(
  session: WebSession,
  first: OutboxItem,
  waiting: Map<string, string>,
  ledgers: Map<string, WebLedger>,
): Promise<"done" | "single" | "network"> {
  const group = [first];
  const chosen = new Set([first.id]);
  while (group.length < 50) {
    const next = nextItem(items.filter((row) => !chosen.has(row.id)), waiting);
    if (!next || next.deletion_group !== first.deletion_group || next.vault !== first.vault ||
        next.state !== first.state || next.op.action !== "entries-delete" || editing.has(next.id)) break;
    group.push(next);
    chosen.add(next.id);
  }
  if (group.length === 1) return "single";
  let signed: OutboxItem[];
  try {
    const fresh = await getWebLedger(first.vault);
    if (group.some(row => (row.rial_version ?? 0) !== (fresh.rial_version ?? 0))) return "single";
    if (first.events) {
      for (const row of group) {
        if (row.events?.length !== 1 || hasArrived(fresh, row)) return "single";
        assertStillFits(fresh, row);
      }
      signed = group;
    } else {
      const { events } = await signWebOperation(session, fresh, "entry.delete", (ledger) =>
        group.map((row) => {
          const [draft] = buildOperation(ledger, row.op, buildContext(row.id, undefined, true)).drafts;
          return { ...draft, eventID: eventID(row, draft) };
        }),
      );
      signed = group.map((row, index) => ({ ...row, state: "uncertain", events: [events[index]] }));
      if (!(await put(session, signed))) return "done";
    }
  } catch {
    // Revalidate and classify a bad row individually.
    return "single";
  }
  const events = signed.map((row) => row.events![0]);
  const rejected = new Map<string, string>();
  try {
    await pushWebOperation(session, first.vault, events);
  } catch (error) {
    if (!(error instanceof WebDeletionRejection)) {
      // The exact envelopes stay durable. Retry individually for request-wide
      // permission or size errors, and wait on an unknown network outcome.
      const decision = judge(error, true);
      if (decision.do === "stop" && decision.problem === "network") return "network";
      return "single";
    }
    for (const { eventId, reason } of error.outcomes)
      if (reason) rejected.set(eventId, reason);
  }
  ledgers.delete(first.vault);
  const answers = signed.map((row, i): OutboxItem => {
    const reason = rejected.get(events[i].event_id);
    if (!reason) return { ...row, state: "sent" };
    const error = new WebLedgerRejection("Deletion refused.", reason);
    failures.set(row.id, error);
    if (judge(error, true).do === "refuse") return { ...row, state: "refused", reason };
    waiting.set(row.id, reason);
    return { ...row, state: "waiting", events: undefined };
  });
  await put(session, answers);
  return "done";
}

async function sendItem(
  session: WebSession,
  item: OutboxItem,
  ledgers: Map<string, WebLedger>,
): Promise<Verdict | undefined> {
  const tried = !!item.events;
  try {
    if (item.events) {
      // Nobody knows whether this request arrived, and it may be days old.
      const fresh = await getWebLedger(item.vault);
      if ((fresh.rial_version ?? 0) !== (item.rial_version ?? 0))
        return { do: "hold", reason: "book_changed" };
      ledgers.set(item.vault, fresh);
      if (hasArrived(fresh, item)) {
        await put(session, [{ ...item, state: "sent" }]);
        return;
      }
      assertStillFits(fresh, item);
    } else {
      const known = ledgers.get(item.vault);
      const fresh = known && !needsLatestLedger(item.op) ? known : await getWebLedger(item.vault);
      if ((fresh.rial_version ?? 0) !== (item.rial_version ?? 0))
        return { do: "hold", reason: "book_changed" };
      let built: BuiltOperation | undefined;
      const signed = await signWebOperation(
        session,
        fresh,
        operationPermission(item.op),
        (ledger) => {
          built = buildOperation(ledger, item.op, buildContext(item.id, undefined, true));
          return built.drafts.map((draft) => ({ ...draft, eventID: eventID(item, draft) }));
        },
      );
      ledgers.set(item.vault, signed.ledger);
      item = { ...item, events: signed.events, state: "uncertain" };
      if (built?.hawala) item.hawala = built.hawala;
      // From here on the server may have it, whatever happens to this page.
      if (!(await put(session, [item]))) return;
    }
    const events = item.events!;
    if (item.hawala) item = { ...item, record: await pushHawala(session, item) };
    else if (events.length) await pushWebOperation(session, item.vault, events);
    const ledger = ledgers.get(item.vault);
    if (ledger && events.length)
      ledgers.set(item.vault, {
        ...applyLedgerChanges(ledger, events.map(eventChange), "outbox"),
        hlc_last: eventChange(events.at(-1)!).hlc,
      });
    await put(session, [{ ...item, state: "sent" }]);
  } catch (error) {
    failures.set(item.id, error);
    const verdict = judge(error, tried);
    if (verdict.do === "stop") return verdict;
    const answer = error instanceof WebLedgerRejection;
    if (verdict.do === "hold" && !answer) return verdict;
    // The server recognises a repeat by itself. This is the second look before
    // an amount leaves the balance: its row may be there already.
    if ((tried && verdict.reason !== "maybe_saved") || verdict.reason === "hawala_conflict") {
      const latest = await getWebLedger(item.vault).catch(() => undefined);
      if (!latest) return { do: "stop", problem: "network" };
      const record = await inJournal(item);
      if (record === undefined) return { do: "stop", problem: "network" };
      if (record || hasArrived(latest, item)) {
        await put(session, [{ ...item, state: "sent", ...(record ? { record } : {}) }]);
        return;
      }
    }
    if (verdict.do === "hold") {
      // The server kept nothing, so the same ids are signed again next time. The
      // old signature may carry the wrong clock.
      const { events: _, ...unsigned } = item;
      await put(session, [{ ...unsigned, state: "waiting" }]);
      return verdict;
    }
    if (verdict.do === "refuse") return verdict;
    if ((item.attempt ?? 0) + 1 >= MAX_ATTEMPTS) return { do: "refuse", reason: verdict.reason };
    ledgers.delete(item.vault);
    await put(session, startOver(item));
    return undefined;
  }
}

// Signed ledger operations check their own fresh ledger. Other stores need
// the same version check inside their normal error handling before sending.
async function sameBookVersion(item: OutboxItem, ledgers: Map<string, WebLedger>) {
  const current = ledgers.get(item.vault) ?? await getWebLedger(item.vault);
  ledgers.set(item.vault, current);
  return (item.rial_version ?? 0) === (current.rial_version ?? 0);
}

// The server knows a record by its mutation, so the same request goes again
// unchanged, and nothing has to be compared before.
async function sendRecords(
  session: WebSession,
  item: OutboxItem,
  ledgers: Map<string, WebLedger>,
): Promise<Verdict | undefined> {
  const tried = item.state === "uncertain";
  // The server takes no signature from before a new sign-in. The mutation stays
  // the same, and by that it knows whether the earlier request arrived.
  const resigned = !!item.events?.some((event) => event.hlc.device_id !== session.install_id);
  try {
    if (!await sameBookVersion(item, ledgers)) return { do: "hold", reason: "book_changed" };
    if (!tried || resigned) {
      // Without this look, every sale of a day offline would say that it may
      // have been saved.
      if (!navigator.onLine) return { do: "stop", problem: "network" };
      const sale = item.op as RecordsOperation;
      const op = tried ? sale : await latestBase(session, item.vault, sale);
      item = { ...item, op };
      if (creditSale(op)) {
        const fresh = ledgers.get(item.vault) ?? (await getWebLedger(item.vault));
        const signed = await signWebOperation(session, fresh, operationPermission(op), (ledger) =>
          buildOperation(ledger, op, buildContext(item.id, undefined, true)).drafts.map(
            (draft) => ({ ...draft, eventID: eventID(item, draft) }),
          ),
        );
        ledgers.set(item.vault, signed.ledger);
        item = { ...item, events: signed.events };
      }
      item = { ...item, state: "uncertain" };
      if (!(await put(session, [item]))) return;
    }
    const { op, events } = item;
    const records = await pushRecords(session, item.vault, op as RecordsOperation, events?.[0]);
    // The next item that is signed has to stand behind this one.
    if (events) ledgers.delete(item.vault);
    await keepSaved(session, { ...item, records });
  } catch (error) {
    failures.set(item.id, error);
    const verdict = judgeRecords(error, tried, forms.has(item.id), item.op as RecordsOperation);
    if (resigned && verdict.do === "refuse" && error instanceof WebLedgerError) {
      // The customer no longer takes this sale. It may have arrived before that.
      const latest = await getWebLedger(item.vault).catch(() => undefined);
      if (!latest) return { do: "stop", problem: "network" };
      if (hasArrived(latest, item)) return void (await keepSaved(session, item));
    }
    if (verdict.do === "stop" || verdict.do === "refuse") return verdict;
    if (verdict.do === "saved") {
      await keepSaved(session, item, verdict.revision);
      return;
    }
    const { reason } = verdict;
    const hold = verdict.do === "hold" ? verdict : undefined;
    // An earlier request may have arrived. The same one goes again later. About
    // Gold and the clock the server speaks only after it looked for a repeat.
    const asked = tried && !/^(future_hlc|pro_required)$/.test(reason);
    if (hold && (asked || reason === "unconfirmed")) return hold;
    const attempt = (item.attempt ?? 0) + (hold ? 0 : 1);
    if (attempt >= MAX_ATTEMPTS) return { do: "refuse", reason };
    // The server kept nothing, so it is signed anew the next time.
    const { events: _, ...unsigned } = item;
    ledgers.delete(item.vault);
    await put(session, [{ ...unsigned, attempt, state: "waiting" }]);
    return hold;
  }
}

/** The revisions of saves that arrived after the person made this change. */
async function latestBase(session: WebSession, vault: string, op: RecordsOperation) {
  const known = new Map<string, number>();
  await inWebStore(session, "rows", "readonly", async (store) => {
    for (const { record } of op.changes) {
      const key = [vault, op.feed, feedKey<RecordFeed>(op.feed, record)];
      const kept = await stored<{ row: FeedRow<RecordFeed> } | undefined>(store("rows").get(key));
      if (kept) known.set(kept.row.mutation_id, kept.row.revision);
    }
  });
  return onSavedBase(op, known);
}

/** Later changes to the same records learn which revision they replace. */
async function keepSaved(session: WebSession, item: OutboxItem, revision?: number) {
  const op = item.op as RecordsOperation;
  const revisions = new Map<string, number>();
  op.changes.forEach(({ record }, index) => {
    const saved = item.records?.[index].revision ?? (index ? undefined : revision);
    if (saved) revisions.set(record.mutation_id, saved);
  });
  const later = items.flatMap((row) => {
    if (row.state !== "waiting" || row.op.action !== "records") return [];
    const next = onSavedBase(row.op, revisions);
    return next === row.op ? [] : [{ ...row, op: next }];
  });
  await put(session, [{ ...item, state: "sent" }, ...later], async (store) => {
    if (item.records) await addToFeedCopy(store, item.vault, op.feed, item.records);
  });
}

// The server knows a tally of a shared account by its id, and gives the same
// answer to the same request. Nothing is signed, and nothing has to be compared.
async function sendShared(session: WebSession, item: OutboxItem, ledgers: Map<string, WebLedger>): Promise<Verdict | undefined> {
  const tried = item.state === "uncertain";
  const op = tried ? (item.op as SharedOperation) : sharedOnTime(item.op as SharedOperation);
  const { tab, change } = op;
  const keep = (shared: WebTabEntry[]) =>
    put(session, [{ ...item, op, state: "sent", shared }], (store) =>
      addToTabCopy(store, item.vault, tab.id, shared),
    );
  try {
    if (!await sameBookVersion(item, ledgers)) return { do: "hold", reason: "book_changed" };
    if (!tried) {
      if (!navigator.onLine) return { do: "stop", problem: "network" };
      await checkUnanswered(tab, change);
      // Until now no download can have it, whatever its revision.
      const known = await knownTabRevision(session, item.vault, tab.id);
      item = { ...item, op, before_rev: Math.max(item.before_rev ?? 0, known) };
      if (!(await put(session, [{ ...item, state: "uncertain" }]))) return;
    }
    await keep(await sendWebTabChange(tab, change, undefined, session));
  } catch (error) {
    failures.set(item.id, error);
    if (error instanceof WebApiError && error.code === "already_voided" && change.kind === "void") {
      // Somebody cancelled it before, or an earlier request did arrive.
      const period = await fetchWebTab(tab.id, tab.you).catch(() => undefined);
      if (!period) return { do: "stop", problem: "network" };
      const { id } = change.entry;
      const original = period.entries.find((row) => row.id === id);
      if (original?.replaced_by_entry_id) {
        // A correction won. A partial cancellation would hide its replacement.
        return judgeShared(error, tried, forms.has(item.id));
      }
      await keep(period.entries.filter((row) => row.id === id || row.voids_entry_id === id));
      return;
    }
    const verdict = judgeShared(error, tried, forms.has(item.id));
    // The server kept nothing, and says so. The next request is the first one.
    if (verdict.do === "hold" && verdict.reason === "pro_required")
      await put(session, [{ ...item, op, state: "waiting" }]);
    return verdict;
  }
}

// Somebody else can have used the number in the meantime. The form says so while
// it is open. Later the slip may be in the customer's hand, so the number stays,
// and both hawalas show that it is used twice.
async function pushHawala(session: WebSession, item: OutboxItem) {
  const { id, vault, events = [], hawala } = item;
  const send = (offline: boolean) => pushWebOperation(session, vault, events, hawala, offline);
  let record: HawalaRecord | undefined;
  if (forms.has(id))
    try {
      record = await send(false);
    } catch (error) {
      const taken = error instanceof WebApiError && error.code === "hawala_number_taken";
      if (!taken || forms.delete(id)) throw error;
    }
  record ??= await send(true);
  const saved = record;
  if (saved)
    await inWebStore(session, ["copies", "rows"], "readwrite", (store) =>
      addToFeedCopy(store, vault, "hawalas", [saved]),
    ).catch(() => {});
  return record;
}

/** This hawala as the journal has it, or null. Undefined while nobody can tell. */
async function inJournal({ vault, hawala }: OutboxItem): Promise<HawalaRecord | null | undefined> {
  if (!hawala) return null;
  try {
    const versions = await findWebHawala(vault, hawala.id);
    return versions.length && sameHawalaInput(versions[0], hawala)
      ? hawalaRecord(versions.at(-1))
      : null;
  } catch (error) {
    return error instanceof WebApiError && error.code === "transaction_forbidden"
      ? null
      : undefined;
  }
}

/** Whether the ledger already shows everything this item was meant to do. */
export function hasArrived(ledger: WebLedger, { events }: Pick<OutboxItem, "events">): boolean {
  if (!events?.length) return false;
  const { people, customer_groups: groups = [] } = ledger;
  const entries = [...ledger.entries, ...(ledger.shared_private_entries ?? [])];
  return events.every((event) => {
    const person = people.find((row) => row.relationship_id === event.relationship_id);
    const entry = entries.find((row) => row.id === event.target_id);
    const group = groups.find((row) => row.id === event.target_id);
    const payload = event.payload as Record<string, unknown>;
    switch (event.event_type) {
      case "entry_created":
        return !!entry;
      case "entry_amended":
        return entry?.current_event_id === event.event_id;
      case "entry_deleted":
        return !entry || entry.is_deleted;
      case "entry_settled":
        return (
          (person?.settled_through?.[String(payload.currency)] ?? 0) >=
          Number(payload.settled_at_ms)
        );
      case "person_added":
        return !!person;
      case "person_renamed":
        return person?.name === payload.name;
      case "person_phone_changed":
        return !!person && (person.phone_e164 ?? null) === payload.phone_e164;
      case "vault_setting_set":
        if (payload.key === "auto_customer_numbers")
          return ledger.auto_customer_numbers_event_id === event.event_id;
        return people.some((row) => payload.key === "customer_number:" + row.relationship_id &&
          row.customer_number_event_id === event.event_id);
      case "person_note_set":
        return person?.note_event_id === event.event_id;
      case "person_group_set":
        return (
          canonicalWebJSON(canonicalGroupIds(person?.group_ids ?? [])) ===
          canonicalWebJSON(payload.group_ids)
        );
      case "person_archived":
        return person?.archived_at != null;
      case "person_unarchived":
        return !!person && person.archived_at == null;
      case "group_created":
        return !!group;
      case "group_renamed":
        return group?.name === payload.name;
      case "group_archived":
        return !group;
      default:
        return false;
    }
  });
}

// The stored request goes again exactly as it was. Before that, the kaata must
// still be what the person saw: a late delete would win over a newer correction,
// and a late tally would land inside a period that was settled since.
function assertStillFits(ledger: WebLedger, item: OutboxItem) {
  buildOperation(ledger, item.op, buildContext(item.id, undefined, true));
  for (const { event_type, relationship_id, payload } of item.events ?? []) {
    if (event_type !== "entry_created") continue;
    const { currency, recorded_at_ms: recordedAt } = payload as Record<string, unknown>;
    const person = ledger.people.find((row) => row.relationship_id === relationship_id);
    if (!person || Number(recordedAt) > closedThrough(person, String(currency))) continue;
    const text = "This account was settled in the meantime.";
    // The server takes a hawala id once, so this one can be signed again.
    if (item.hawala) throw new WebLedgerRejection(text, "settlement_changed");
    throw new WebLedgerError(text, "settlement_changed");
  }
}

// The new attempt has new event ids. Later work that names the old ones, such
// as an edit of this tally, follows along.
function startOver(item: OutboxItem): OutboxItem[] {
  const { events = [], ...rest } = item;
  const attempt = (item.attempt ?? 0) + 1;
  const follow = (row: OutboxItem): OutboxItem =>
    JSON.parse(
      events.reduce(
        (text, event) =>
          text.replaceAll(
            event.event_id,
            eventID({ id: item.id, attempt }, { type: event.event_type, target: event.target_id }),
          ),
        JSON.stringify(row),
      ),
    );
  return [
    follow({ ...rest, state: "waiting", attempt }),
    ...items.filter((row) => row.state === "waiting" && row.needs.includes(item.id)).map(follow),
  ];
}

const FINAL_REFUSAL =
  /^(credit_limit_exceeded|insufficient_role|invalid_(payload|currency|entry_move)|seq_conflict|bill_required|shared_tally_required|tally_note_contact_unavailable|person_shared_active|settlement_(empty|not_zero)|transfer_(conflict|immutable|required|requires_private_accounts)|entry_move_(unsupported|changed|archived|settled|hawala|shared|stock|attachment|cash|currency|limited))$/;

const HAWALA_REFUSAL =
  /^(hawala_conflict|hawala_number_taken|invalid_hawala|transaction_forbidden|transfer_requires_private_accounts)$/;

// The table in docs/offline.md. Nothing is refused because an answer is
// missing, or because a newer server says something this page does not know.
export function judge(error: unknown, tried: boolean): Exclude<Verdict, { do: "saved" }> {
  if (error instanceof WebLedgerRejection) {
    const { reason } = error;
    if (reason === "transfer_original_settled" || reason === "invalid_transfer")
      return { do: "refuse", reason };
    if (["person_changed", "settlement_changed"].includes(reason)) return { do: "again", reason };
    return { do: FINAL_REFUSAL.test(reason) ? "refuse" : "hold", reason };
  }
  if (error instanceof WebApiError) {
    if (error.status === 426) return { do: "stop", problem: "reload" };
    if (error.status === 401) return { do: "stop", problem: "session_expired" };
    if (HAWALA_REFUSAL.test(error.code)) return { do: "refuse", reason: error.code };
    // A cash hawala of a customer who isn't on the server yet.
    if (error.code === "transfer_customer_pending" || error.code === "entry_move_pending") return { do: "hold", reason: error.code };
    if (["vault_archived", "membership_unverified"].includes(error.code))
      return { do: "hold", reason: error.code, book: true };
    if (
      ["not_member", "vault_unknown", "visibility_restricted", "device_removed"].includes(
        error.code,
      )
    )
      return { do: "refuse", reason: tried ? "maybe_saved" : error.code };
    if ([400, 413, 422].includes(error.status) && !tried)
      return { do: "refuse", reason: error.code };
    return { do: "stop", problem: "network" };
  }
  if (error instanceof WebLedgerError) {
    if (error.cause === "transfer_customer_pending" || error.cause === "entry_move_pending") return { do: "hold", reason: error.cause };
    if (["session_expired", "secure_storage", "signing_key_missing"].includes(error.code))
      return { do: "stop", problem: error.code };
    if (["device_unverified", "lifecycle_upgrade_required"].includes(error.code))
      return {
        do: "hold",
        reason: error.cause === "future_hlc" ? error.cause : error.code,
        book: true,
      };
    if (error.code === "pending_write") return { do: "stop", problem: "network" };
    return { do: "refuse", reason: error.code };
  }
  return { do: "stop", problem: "network" };
}

const RECORD_REFUSAL =
  /^(transaction_conflict|inventory_conflict|cashbook_conflict|sku_in_use|tally_missing|product_missing|customer_missing|credit_limit_exceeded|bill_entry_rejected|cashbook_currency_disabled|invalid_(transaction|inventory|cashbook|bill))$/;

/** Conflicts are about the record as it was. The same work does not fit it. */
export const recordConflict = (reason: string | undefined) => /_conflict$/.test(reason ?? "");

/** Whether a sale was refused for a field that this server doesn't know. During a deployment
 *  an older one can still answer. A newer one says what it knows. */
const beyondServer = ({ feed, changes }: RecordsOperation, knows: Record<string, unknown> = {}) =>
  feed === "sales" &&
  changes.some(({ record }) =>
    (record as Transaction).bill?.items.some(
      (item) =>
        (item.unit_cost_minor !== undefined && !knows.supports_bill_costs) ||
        (item.price_quote && !knows.supports_bill_quotes),
    ),
  );

// The same table for sales, stock and the cash book. Here a second request is
// always safe, and the server says when an earlier one was saved.
function judgeRecords(error: unknown, tried: boolean, form: boolean, op: RecordsOperation): Verdict {
  const verdict = judge(error, tried);
  if (error instanceof WebApiError) {
    const { code, status, details } = error;
    const saved = Number(details?.saved_revision);
    if (status === 409 && saved > 0) return { do: "saved", revision: saved };
    if (code === "invalid_transaction" && beyondServer(op, details))
      return { do: "hold", reason: "server_older" };
    if (RECORD_REFUSAL.test(code)) {
      // Written on an older page that dropped the size of a product.
      const lost = error.reason === "size_conflict";
      return { do: "refuse", reason: lost ? "size_conflict" : code };
    }
    // Gold ended. It can come back, and the form says so while it is open.
    if (code === "pro_required") return { do: form ? "refuse" : "hold", reason: code };
    if (code === "bill_pending") return { do: "hold", reason: "future_hlc" };
    // It was signed before the account was settled. A new signature is later.
    if (code === "bill_requires_private_customer")
      return { do: tried ? "again" : "refuse", reason: code };
    if (/^(transaction|inventory)_forbidden$/.test(code))
      return { do: "refuse", reason: tried ? "maybe_saved" : code };
    // Nobody waits for a request that the server understood and did not want.
    if (verdict.do === "stop" && [400, 404, 409, 413, 422].includes(status))
      return { do: "refuse", reason: tried ? "maybe_saved" : code };
  }
  // Requests that fail have a class of their own. This is an answer that the
  // page cannot read, and that says nothing about other work.
  const known = [WebApiError, WebLedgerError, DOMException].some((kind) => error instanceof kind);
  return known ? verdict : { do: "hold", reason: "unconfirmed" };
}

const SHARED_REFUSAL =
  /^(tab_closed|entry_not_found|join_required|id_taken|review_final|stale_review|own_entry|not_author|written_by_other_side|review_not_required|already_voided|settled_record|recorded_(history|opening)_final|one_way_read_only|credit_limit_exceeded|correction_(conflict|ineligible|cash|stock)|invalid_correction)$/;

// The same table for shared accounts. Their server checks who may write before
// it looks for the id, so a lost seat says nothing about an earlier request.
function judgeShared(error: unknown, tried: boolean, form: boolean): Verdict {
  if (error instanceof WebApiError) {
    const { code, status } = error;
    if (SHARED_REFUSAL.test(code)) return { do: "refuse", reason: code };
    if (code === "pro_required") return { do: form ? "refuse" : "hold", reason: code };
    // The page itself could not read the answer, or the server is older.
    if (status === 503 && code !== "request_failed") return { do: "hold", reason: "unconfirmed" };
    const seat = /^(role_insufficient|not_vault_member)$/.test(code);
    if (seat || [400, 404, 409, 413, 422].includes(status))
      return { do: "refuse", reason: tried ? "maybe_saved" : code };
  }
  return judge(error, tried);
}

async function refuse(session: WebSession, item: OutboxItem, reason: string) {
  // Another tab can queue Undo while this tab awaits the original transfer.
  // Resolve dependencies from durable rows and withdraw both overlays at once.
  const rows = await inWebStore(session, "outbox", "readwrite", async (store) => {
    const all = await stored<OutboxItem[]>(store("outbox").getAll());
    if (!all.some((row) => row.id === item.id && live(row))) return all;
    const refused = new Map([[item.id, reason]]);
    return all.map((row): OutboxItem => {
      if (!live(row)) return row;
      if (row.needs.some((id) => refused.has(id))) refused.set(row.id, "needs_earlier");
      if (!refused.has(row.id)) return row;
      const failed = { ...row, state: "refused" as const, reason: refused.get(row.id) };
      store("outbox").put(failed);
      return failed;
    });
  });
  items = rows;
  publish();
  announce();
}

// ---- The "Not sent" list --------------------------------------------------

/** Forgets work that the server said no to, or that waits without being saved. */
export async function removeOutboxItem(session: WebSession, id: string) {
  const item = items.find((row) => row.id === id);
  if (!item) return;
  const unsent = item.state === "waiting" && item.op.action === "hawala";
  if (!unsent && item.state !== "refused" && heldReason(item) === undefined) return;
  const gone = new Set([id]);
  // Later work that waits for it cannot be saved without it.
  for (const later of items)
    if (later.state === "waiting" && later.needs.some((needed) => gone.has(needed)))
      gone.add(later.id);
  await remove(
    session,
    items.filter((row) => gone.has(row.id)),
  );
  publish();
}

/** Whether the same work still fits the books as they are now. */
export function canRedoItem(ledger: WebLedger, item: OutboxItem): boolean {
  if (item.vault !== ledger.vault_id || hasArrived(ledger, item)) return false;
  // An answer to a tally that changed since is a new decision. And nobody here
  // can look whether a new tally arrived before the access ended.
  if (item.op.action === "shared")
    if (item.op.change.kind !== "append" || item.reason === "maybe_saved") return false;
  if (item.op.action === "records") {
    const { feed, changes } = item.op;
    // A change belongs to the record as it was. Only new records can go again.
    if (recordConflict(item.reason) || changes.some(({ base }) => base !== null)) return false;
    const tallies = feed === "sales" ? [] : changes.map(({ record }) => record);
    if (
      tallies.some(
        ({ kind, id }) => kind === "private" && !ledger.entries.some((row) => row.id === id),
      )
    )
      return false;
  }
  try {
    buildOperation(ledger, item.op, buildContext(item.id, undefined, true));
    return true;
  } catch {
    return false;
  }
}

/**
 * Records it again as new work, against the ledger the person sees now. What
 * was refused only because of it follows, and all of it changes in one step:
 * otherwise a closed page could leave both, and count an amount twice.
 */
export async function redoRefusedItem(session: WebSession, ledger: WebLedger, id: string) {
  const old = items.find((row) => row.id === id && row.state === "refused");
  if (!old || !canRedoItem(ledger, old)) return;
  const op =
    old.op.action === "records"
      ? recordedAgain(old.op)
      : old.op.action === "shared"
        ? sharedAgain(old.op)
        : old.op;
  const { item } = await planItem(session, ledger, op, true);
  if (!item) return removeOutboxItem(session, id);
  const added: OutboxItem[] = [];
  const places = new Set([old.n]);
  try {
    await inWebStore(session, "outbox", "readwrite", async (store) => {
      const rows = await stored<OutboxItem[]>(store("outbox").getAll());
      // Another tab was first.
      if (!rows.some((row) => row.id === id && row.state === "refused")) return;
      const add = async (row: Omit<OutboxItem, "n">) =>
        added.push({ ...row, n: Number(await stored(store("outbox").add(row))) });
      store("outbox").delete(old.n);
      await add(item);
      for (const { n, ...row } of followers(rows, old, item)) {
        store("outbox").delete(n);
        places.add(n);
        await add(row);
      }
    });
  } catch {
    throw notStored();
  }
  if (!added.length) return;
  items = [...items.filter((row) => !places.has(row.n)), ...added];
  publish();
  announce();
  const [refused] = await sentAtOnce(added.slice(0, 1), false);
  if (refused) throw refusal(refused);
}

/** Refused work that needs `old`, now pointing to the ids of `item`. */
function followers(
  rows: readonly OutboxItem[],
  old: OutboxItem,
  item: Omit<OutboxItem, "n">,
): OutboxItem[] {
  const names = new Map([[old.id, item.id]]);
  if (old.op.action === "transfer") names.set(old.result, item.result);
  for (const name of ["person", "relationship", "group", "entry"])
    names.set(uuidv5(old.id, name), uuidv5(item.id, name));
  if (old.provides.length === item.provides.length)
    old.provides.forEach((made, index) => names.set(made, item.provides[index]));
  const back = new Set([item.id]);
  const followed: OutboxItem[] = [];
  for (const row of rows) {
    if (row.state !== "refused" || row.reason !== "needs_earlier") continue;
    let text = JSON.stringify(row);
    for (const [from, to] of names) text = text.replaceAll(from, to);
    const { reason: _, ...next } = JSON.parse(text) as OutboxItem;
    if (!next.needs.some((needed) => back.has(needed))) continue;
    back.add(next.id);
    followed.push({ ...next, state: "waiting" });
  }
  return followed;
}

// ---- Starting -------------------------------------------------------------

let firstLoad: Promise<void> | undefined;

/** The empty array published during startup is not an answer about unsent work. */
export async function outboxReady(session: WebSession): Promise<boolean> {
  if (!canStoreOffline()) return true;
  const loading = firstLoad;
  if (!loading || owner !== session.account_id) return false;
  await loading;
  return loading === firstLoad && owner === session.account_id;
}

/** Loads this account's items and keeps sending them while the page is open. */
export function startOutbox(session: WebSession): () => void {
  if (!canStoreOffline()) return () => {};
  owner = session.account_id;
  starts++;
  items = [];
  leaving = [];
  held = new Map();
  problem = undefined;
  pauses = 0;
  const load = () => {
    firstLoad = reload(session);
    void firstLoad.then(sendOutbox).catch((error) =>
      report(error instanceof WebStoreUpgradeBlocked ? error.code : "storage"));
  };
  const unsubscribe = onWebStoreUpgrade((accountID) => {
    if (accountID === owner && isSameWebSession(getWebSession(), session)) load();
  });
  load();
  publish();
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(`kaata-outbox:${owner}`);
    channel.onmessage = ({ data }) => {
      const removed = Array.isArray(data?.removed) ? data.removed : [];
      void reload(session, removed)
        .then(sendOutbox)
        .catch(() => {});
    };
  }
  const mine = channel;
  const wake = () => {
    pauses = 0;
    if (!document.hidden) void sendOutbox();
  };
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);
  return () => {
    unsubscribe();
    window.removeEventListener("online", wake);
    window.removeEventListener("focus", wake);
    clearTimeout(timer);
    mine?.close();
    if (channel === mine) channel = undefined;
    if (owner === session.account_id) {
      owner = "";
      firstLoad = undefined;
      items = [];
      leaving = [];
      publish();
    }
  };
}
