import { getWebSession, isSameWebSession, WebApiError, type WebSession } from "./web-auth";
import {
  readWebBrowserValue,
  removeWebBrowserValue,
  writeWebBrowserValue,
} from "./web-browser-storage";
import {
  getWebLedger,
  prepareWebSigning,
  pushWebOperation,
  signWebOperation,
  WebLedgerRejection,
  type SignedPushEvent,
  type WebEntryInput,
  type WebLedger,
} from "./web-ledger";
import { WebLedgerError } from "./web-ledger-protocol";
import {
  buildContext,
  buildOperation,
  needsLatestLedger,
  operationPeople,
  operationPermission,
  type EventDraft,
  type WebOperation,
} from "./web-operations";
import { applyLedgerChanges, type LedgerChange } from "./web-projection";
import { uuidv5 } from "./mobile-domain";
import { canStoreOffline, inWebStore, stored } from "./web-store";
import { canActInWebBook, limitedWebBook } from "./web-visibility";

// Work goes into the browser's storage first and to the server when it can.
// docs/offline.md has the rules, and what went wrong without them.

export type WorkAmount = Pick<WebEntryInput, "type" | "currency"> & { amount: string };

export type OutboxItem = {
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
  /** How often it was built again after the kaata had moved on. */
  attempt?: number;
  reason?: string;
};

const SWITCH_KEY = "kaata_web_offline_v1";
const ANSWER_WAIT_MS = 4_000;
const PAUSES_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
const MAX_ATTEMPTS = 3;

/** Decides only whether new work goes into the outbox. What is there is always sent. */
export function outboxEnabled(): boolean {
  try {
    return readWebBrowserValue(SWITCH_KEY) === "1" && canStoreOffline();
  } catch {
    return false;
  }
}

export function enableOutbox(on: boolean) {
  if (on) writeWebBrowserValue(SWITCH_KEY, "1");
  else removeWebBrowserValue(SWITCH_KEY);
  publish();
}

// ---- What the page shows --------------------------------------------------

let owner = "";
let items: readonly OutboxItem[] = [];
// Another tab can drop an item once its own ledger has it. This tab keeps
// showing the item until it has downloaded that ledger too.
let leaving: readonly OutboxItem[] = [];
let shown: readonly OutboxItem[] = [];
let problem: string | undefined;
let channel: BroadcastChannel | undefined;
const listeners = new Set<() => void>();
const failures = new Map<string, unknown>();

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const outboxItems = () => shown;

/** Why the sender stopped: "network", "reload", or a code that needs the person. */
export const outboxProblem = () => problem;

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
  const next = await readAll(session);
  if (owner !== session.account_id) return;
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
export async function dropOutboxItems(session: WebSession, ids: readonly string[]) {
  if (!ids.length) return;
  await remove(
    session,
    items.filter((item) => ids.includes(item.id) && item.state === "sent"),
  );
  leaving = leaving.filter((item) => !ids.includes(item.id));
  publish();
}

async function remove(session: WebSession, gone: readonly OutboxItem[]) {
  if (!gone.length) return;
  await inWebStore(session, "outbox", "readwrite", (store) => {
    for (const item of gone) store("outbox").delete(item.n);
  });
  const ids = gone.map((item) => item.id);
  items = items.filter((item) => !ids.includes(item.id));
  // Other tabs keep a saved item until they have the ledger themselves.
  announce(gone.filter((item) => item.state !== "sent").map((item) => item.id));
}

async function put(session: WebSession, changed: readonly OutboxItem[]) {
  await inWebStore(session, "outbox", "readwrite", (store) => {
    for (const item of changed) store("outbox").put(item);
  });
  const next = new Map(changed.map((item) => [item.id, item]));
  items = items.map((item) => next.get(item.id) ?? item);
  publish();
  announce();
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
  for (const item of all) {
    if (item.vault !== ledger.vault_id || item.state === "refused") continue;
    const changes = itemChanges(ledger, item);
    if (!changes) continue;
    ledger = applyLedgerChanges(ledger, changes);
    if (!live(item)) continue;
    for (const { target, relationship } of changes) {
      unsent.add(target);
      if (relationship) unsent.add(relationship);
    }
  }
  return { ledger, unsent };
}

function itemChanges(ledger: WebLedger, item: OutboxItem): LedgerChange[] | undefined {
  const saved = item.events?.map(eventChange);
  // New rows are recognised by their id. A change to an older row counts only
  // while that row is still what the person changed.
  if (saved?.every((change) => /^(entry_created|person_added|group_created)$/.test(change.type)))
    return saved;
  try {
    const { drafts } = buildOperation(ledger, item.op, buildContext(item.id, item.made_at_ms));
    return (
      saved ??
      drafts.map((draft, index) => ({
        ...draft,
        event_id: eventID(item, draft),
        hlc: { pms: item.made_at_ms, l: index, did: "" },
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
  { type, target }: Pick<EventDraft, "type" | "target">,
): string {
  return uuidv5(id, `event:${attempt}:${type}:${target}`);
}

// ---- Saving ---------------------------------------------------------------

/** The rows this operation relies on, by id. */
function references(op: WebOperation): string[] {
  const ids = operationPeople(op);
  if (op.action === "entry-edit") ids.push(op.entry.id, op.entry.current_event_id);
  if (op.action === "entries-delete")
    for (const entry of op.entries) ids.push(entry.id, entry.current_event_id);
  if (op.action === "person-note" && op.person.note_event_id) ids.push(op.person.note_event_id);
  if (op.action === "person-groups") ids.push(...op.previous, ...op.groups);
  if ((op.action === "group-save" || op.action === "group-archive") && op.original)
    ids.push(op.original.id);
  return ids;
}

function aboutOperation(ledger: WebLedger, op: WebOperation): OutboxItem["about"] {
  const people = operationPeople(op);
  const names =
    "name" in op
      ? [op.name]
      : "original" in op
        ? [op.original?.name ?? ""]
        : ledger.people
            .filter((row) => people.includes(row.relationship_id))
            .map((row) => row.name);
  if (op.action === "entry-create" || op.action === "entry-edit")
    return { names, amounts: [op.input] };
  if (op.action === "transfer") {
    const { fromAmount, fromCurrency } = op.draft;
    return {
      names,
      amounts: [{ type: "payment", amount: String(fromAmount), currency: fromCurrency }],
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

/**
 * Keeps what the person did, and shows it. While there is internet it waits a
 * moment for the answer, so a refusal still appears in the form.
 */
export async function queueOperation(ledger: WebLedger, op: WebOperation): Promise<string> {
  const session = getWebSession();
  if (!session || owner !== session.account_id)
    throw new WebLedgerError("Your session has ended. Sign in again.", "session_expired");
  if (limitedWebBook(ledger) || !canActInWebBook(ledger, operationPermission(op)))
    throw new WebLedgerError(
      "You do not have permission to make this change.",
      "permission_denied",
    );
  // Work that cannot be signed later must not be accepted now.
  await prepareWebSigning(session, ledger);
  const id = crypto.randomUUID();
  const { drafts, result } = buildOperation(ledger, op, buildContext(id));
  if (!drafts.length) return result;
  const wanted = references(op);
  const item: Omit<OutboxItem, "n"> = {
    id,
    vault: ledger.vault_id,
    vault_name: ledger.name,
    made_at_ms: Date.now(),
    op,
    about: aboutOperation(ledger, op),
    result,
    provides: drafts.flatMap((draft) =>
      /^(entry_created|person_added|group_created)$/.test(draft.type)
        ? [
            draft.type === "person_added" ? draft.relationship! : draft.target,
            eventID({ id }, draft),
          ]
        : [eventID({ id }, draft)],
    ),
    needs: items
      .filter((earlier) => live(earlier) && earlier.provides.some((made) => wanted.includes(made)))
      .map((earlier) => earlier.id),
    state: "waiting",
  };
  let n: number;
  try {
    n = Number(
      await inWebStore(session, "outbox", "readwrite", (store) =>
        stored(store("outbox").add(item)),
      ),
    );
  } catch {
    throw new WebLedgerError(
      "Browser storage is unavailable. Enable it before saving.",
      "secure_storage",
    );
  }
  items = [...items, { ...item, n }];
  publish();
  announce();
  void sendOutbox();
  const answer = navigator.onLine ? await answered(id) : undefined;
  if (answer?.state === "refused") {
    // The form is still open and says why. Nothing else has to remember it.
    await remove(session, [answer]);
    publish();
    const cause = failures.get(id);
    failures.delete(id);
    throw cause ?? new WebLedgerRejection("Kaata refused this change.", answer.reason ?? "");
  }
  return result;
}

function answered(id: string): Promise<OutboxItem | undefined> {
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = setTimeout(() => finish(undefined), ANSWER_WAIT_MS);
    const finish = (item: OutboxItem | undefined) => {
      clearTimeout(timer);
      stop();
      resolve(item);
    };
    const look = () => {
      const item = items.find((row) => row.id === id);
      if (!item || !live(item)) finish(item);
      // Offline or not, the person should not wait for a retry.
      else if (problem) finish(undefined);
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
  return (sending ??= sendWhileAsked().finally(() => {
    sending = undefined;
  }));
}

async function sendWhileAsked() {
  while (again) {
    again = false;
    const session = getWebSession();
    if (!session || owner !== session.account_id || !canStoreOffline()) return;
    if (!items.some(live)) {
      report(undefined);
      return;
    }
    try {
      await navigator.locks.request(
        `kaata-send:${session.account_id}`,
        { ifAvailable: true },
        async (lock) => {
          if (lock) await drain(session);
        },
      );
    } catch {
      report("storage");
    }
  }
  if (items.some(live)) {
    timer = setTimeout(sendOutbox, PAUSES_MS[Math.min(pauses, PAUSES_MS.length - 1)]);
    pauses++;
  } else pauses = 0;
}

function report(next: string | undefined) {
  if (next === problem) return;
  problem = next;
  publish();
}

type Verdict =
  | { do: "stop"; problem: string }
  | { do: "hold"; clock?: boolean }
  | { do: "again"; reason: string }
  | { do: "refuse"; reason: string };

async function drain(session: WebSession) {
  const ledgers = new Map<string, WebLedger>();
  const held = new Set<string>();
  let waiting = "waiting";
  await reload(session);
  for (;;) {
    if (!isSameWebSession(getWebSession(), session)) return;
    const item = nextItem(items, held);
    if (!item) break;
    const verdict = await sendItem(session, item, ledgers);
    if (!verdict) {
      pauses = 0;
      report(undefined);
    } else if (verdict.do === "stop") return report(verdict.problem);
    else if (verdict.do === "hold") {
      held.add(item.id);
      if (verdict.clock) waiting = "clock";
    } else if (verdict.do === "refuse") await refuse(session, item, verdict.reason);
  }
  report(held.size ? waiting : undefined);
}

// Items go in the order they were done. One that has to wait holds back only
// what depends on it, and other work for the same customers.
function nextItem(all: readonly OutboxItem[], held: ReadonlySet<string>): OutboxItem | undefined {
  const waiting = new Set<string>();
  const people = new Set<string>();
  for (const item of all) {
    if (!live(item)) continue;
    const about = [...operationPeople(item.op), ...item.provides];
    if (
      !held.has(item.id) &&
      !item.needs.some((id) => waiting.has(id)) &&
      !about.some((id) => people.has(id))
    )
      return item;
    waiting.add(item.id);
    for (const id of about) people.add(id);
  }
}

async function sendItem(
  session: WebSession,
  item: OutboxItem,
  ledgers: Map<string, WebLedger>,
): Promise<Verdict | undefined> {
  const tried = !!item.events;
  try {
    if (!item.events) {
      const known = ledgers.get(item.vault);
      const fresh = known && !needsLatestLedger(item.op) ? known : await getWebLedger(item.vault);
      const signed = await signWebOperation(
        session,
        fresh,
        operationPermission(item.op),
        (ledger) =>
          buildOperation(ledger, item.op, buildContext(item.id)).drafts.map((draft) => ({
            ...draft,
            eventID: eventID(item, draft),
          })),
      );
      ledgers.set(item.vault, signed.ledger);
      item = { ...item, events: signed.events, state: "uncertain" };
      // From here on the server may have it, whatever happens to this page.
      await put(session, [item]);
    }
    const events = item.events!;
    if (events.length) await pushWebOperation(session, item.vault, events);
    const ledger = ledgers.get(item.vault);
    if (ledger && events.length)
      ledgers.set(item.vault, {
        ...applyLedgerChanges(ledger, events.map(eventChange)),
        hlc_last: eventChange(events.at(-1)!).hlc,
      });
    await put(session, [{ ...item, state: "sent" }]);
  } catch (error) {
    failures.set(item.id, error);
    const verdict = judge(error, tried);
    // Signed by a clock that was ahead. The next attempt reads it again.
    if (verdict.do === "hold" && verdict.clock) await put(session, startOver(item));
    if (verdict.do === "stop" || verdict.do === "hold") return verdict;
    if (tried && verdict.reason !== "maybe_saved") {
      const saved = await savedBefore(item).catch(() => undefined);
      if (saved === undefined) return { do: "stop", problem: "network" };
      if (saved) {
        await put(session, [{ ...item, state: "sent" }]);
        return undefined;
      }
    }
    if (verdict.do === "refuse") return verdict;
    if ((item.attempt ?? 0) + 1 >= MAX_ATTEMPTS) return { do: "refuse", reason: verdict.reason };
    ledgers.delete(item.vault);
    await put(session, startOver(item));
    return undefined;
  }
}

// The server recognises a repeat by itself. This is the second look before an
// amount leaves the balance: the row that this item made may be there already.
async function savedBefore(item: OutboxItem): Promise<boolean> {
  const { people, entries } = await getWebLedger(item.vault);
  return !!item.events?.every(({ event_id, event_type, target_id, relationship_id }) => {
    const entry = entries.find((row) => row.id === target_id);
    if (event_type === "entry_created") return !!entry;
    if (event_type === "entry_amended") return entry?.current_event_id === event_id;
    if (event_type === "person_added")
      return people.some((row) => row.relationship_id === relationship_id);
    return false;
  });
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

// The table in docs/offline.md. Nothing is refused because an answer is
// missing, or because a newer server says something this page does not know.
export function judge(error: unknown, tried: boolean): Verdict {
  if (error instanceof WebLedgerRejection) {
    if (error.reason === "future_hlc") return { do: "hold", clock: true };
    if (["person_changed", "settlement_changed"].includes(error.reason))
      return { do: "again", reason: error.reason };
    return { do: "refuse", reason: error.reason };
  }
  if (error instanceof WebApiError) {
    if (error.status === 426) return { do: "stop", problem: "reload" };
    if (error.status === 401) return { do: "stop", problem: "session_expired" };
    if (["vault_archived", "membership_unverified"].includes(error.code)) return { do: "hold" };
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
    if (error.cause === "transfer_customer_pending") return { do: "hold" };
    if (["session_expired", "secure_storage", "signing_key_missing"].includes(error.code))
      return { do: "stop", problem: error.code };
    if (["pending_write", "device_unverified", "lifecycle_upgrade_required"].includes(error.code))
      return { do: "stop", problem: "network" };
    return { do: "refuse", reason: error.code };
  }
  return { do: "stop", problem: "network" };
}

async function refuse(session: WebSession, item: OutboxItem, reason: string) {
  const refused = new Map([[item.id, reason]]);
  for (const later of items) {
    if (live(later) && later.needs.some((id) => refused.has(id)))
      refused.set(later.id, "needs_earlier");
  }
  await put(
    session,
    items
      .filter((row) => refused.has(row.id))
      .map((row) => ({ ...row, state: "refused", reason: refused.get(row.id) })),
  );
}

// ---- The "Not sent" list --------------------------------------------------

export async function removeRefusedItem(session: WebSession, id: string) {
  await remove(
    session,
    items.filter((item) => item.id === id && item.state === "refused"),
  );
  publish();
}

/** Records it again as new work, against the ledger the person sees now. */
/** Whether the same work still fits the books as they are now. */
export function canRedoItem(ledger: WebLedger, item: OutboxItem): boolean {
  if (item.vault !== ledger.vault_id) return false;
  try {
    buildOperation(ledger, item.op, buildContext(item.id));
    return true;
  } catch {
    return false;
  }
}

export async function redoRefusedItem(session: WebSession, ledger: WebLedger, id: string) {
  const item = items.find((row) => row.id === id && row.state === "refused");
  if (!item || item.vault !== ledger.vault_id) return;
  await queueOperation(ledger, item.op);
  await removeRefusedItem(session, id);
}

// ---- Starting -------------------------------------------------------------

/** Loads this account's items and keeps sending them while the page is open. */
export function startOutbox(session: WebSession): () => void {
  if (!canStoreOffline()) return () => {};
  owner = session.account_id;
  items = [];
  leaving = [];
  problem = undefined;
  pauses = 0;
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
  void reload(session)
    .then(sendOutbox)
    .catch(() => report("storage"));
  return () => {
    window.removeEventListener("online", wake);
    window.removeEventListener("focus", wake);
    clearTimeout(timer);
    mine?.close();
    if (channel === mine) channel = undefined;
    if (owner === session.account_id) {
      owner = "";
      items = [];
      leaving = [];
      publish();
    }
  };
}
