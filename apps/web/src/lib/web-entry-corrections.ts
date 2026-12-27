import {
  DELETE_UNDO_WINDOW_MS, matchesEntryVersion, type EntryCorrectionReason, type EntryCorrectionResult,
  type EntryExpectedVersion, type EntryMutationState,
} from "../../../mobile/lib/entry-correction-model";
import { transferUndoId } from "../../../mobile/lib/entry-correction-ids";
import { getWebSession } from "./web-auth";
import type { WebEntry, WebEntryInput, WebLedger } from "./web-ledger";
import { entryRef, personRef, webTransferUndoDraft } from "./web-operations";
import {
  outboxItems, queueEntryCorrection, readEntryCorrectionItems, subscribeOutbox,
  readDeletionGroup, wasEntryMoveSaved, withdrawEntryDeletion,
} from "./web-outbox";
import { isTransferAccount, reviewWebTransfer } from "./web-transfer";
import { canActInWebBook, limitedWebBook } from "./web-visibility";

export type WebCorrectionFacts = { stock?: boolean; attachment?: boolean; cash?: boolean };
export type WebEntryMoveDraft = {
  type?: WebEntryInput["type"]; amountAfn?: string | number; note?: string | null;
  occurredAtMs?: number; currency?: string; receiptMethod?: WebEntryInput["receipt_method"];
};
export type WebDeletionUndoToken = Readonly<{
  groupId: string; vaultId: string; accountId: string; installId: string; undoUntil: number; entryIds: readonly string[];
}>;
type Blocked = { ok: false; reason: EntryCorrectionReason };
type Capability = { ok: true } | Blocked;
export type TransferState = { status: "available" | "pending" | "already_undone"; transferId: string; undoTransferId: string;
  credit_pending?: boolean } | { status: "is_undo"; transferId: string } | { status: "unavailable"; reason: EntryCorrectionReason };
export type WebDeletionOutcome = { entryId: string } & (
  | { status: "open"; until: number; credit_pending: boolean }
  | { status: "pending"; credit_pending: boolean }
  | { status: "recorded" | "undone" | "missing" }
  | { status: "refused"; reason: EntryCorrectionReason }
);
export type DeleteStatus = { status: "open"; until: number } | { status: "final" | "undone" } |
  { status: "results"; results: WebDeletionOutcome[] } |
  { status: "refused"; reason: EntryCorrectionReason };
export type WebDeletionResult = EntryCorrectionResult<{ token: WebDeletionUndoToken; undoUntil: number } & EntryMutationState>;
export type WebEntryCorrectionCapabilities = {
  edit: Capability; move: Capability; changeDirection: Capability; delete: Capability;
  deleteWithUndo: Capability; undoTransfer: TransferState;
};

const blocked = (reason: EntryCorrectionReason): Blocked => ({ ok: false, reason });
const allowed = { ok: true } as const;
export const subscribe = subscribeOutbox;

const reasons: Readonly<Record<string, EntryCorrectionReason>> = {
  stale_entry: "changed", stale_transfer: "changed", changed: "changed", entry_read_only: "changed",
  transfer_original_settled: "settled", needs_earlier: "changed",
  invalid_date: "invalid", invalid_entry_type: "invalid", invalid_amount: "invalid", invalid_entry_move: "invalid",
  permission_denied: "role", insufficient_role: "role", not_vault_member: "role", session_expired: "changed",
  secure_storage: "storage", pending_write: "pending", credit_limit_exceeded: "credit_limit",
  invalid_currency: "currency_disabled", currency_disabled: "currency_disabled", invalid_balance_exchange: "conversion_balance",
  entry_move_unsupported: "atomic_move_unavailable", entry_move_changed: "changed", entry_move_archived: "archived",
  entry_move_shared: "shared", shared_tally_required: "shared", transfer_requires_private_accounts: "shared",
  entry_move_settled: "settled", settled: "settled", entry_move_hawala: "hawala", hawala: "hawala",
  entry_move_stock: "stock", entry_move_cash: "cash", entry_move_attachment: "attachment",
  entry_move_currency: "currency_disabled", entry_move_limited: "limited", bill_required: "bill",
  transfer_immutable: "transfer", transfer_conflict: "changed", unverified: "unverified",
  is_undo: "is_undo", already_undone: "already_undone", missing: "missing", limited: "limited", archived: "archived",
};

function reasonFor(error: unknown, fallback: EntryCorrectionReason = "storage"): EntryCorrectionReason {
  if (!error || typeof error !== "object") return fallback;
  const { code, reason } = error as { code?: string; reason?: string };
  return reasons[reason ?? code ?? ""] ?? (reason ? "refused" : fallback);
}

function correctionRef(entry: WebEntry) {
  const { type, amount_afn, currency, note, created_at } = entry;
  const ref = { ...entryRef(entry), seen: { type, amount_afn, currency, note, created_at } };
  // A queued creation already identifies this revision by its eventual event
  // id. Its provisional display clock will change when the browser signs it.
  return outboxItems().some((item) => item.state !== "sent" && item.provides.includes(entry.current_event_id))
    ? ref : { ...ref, updated_at: entry.updated_at };
}

function privateReason(ledger: WebLedger, entry: WebEntry): EntryCorrectionReason | undefined {
  if (limitedWebBook(ledger)) return "limited";
  if (entry.is_deleted) return "missing";
  if (entry.hawala_id) return "hawala";
  if (entry.bill_balance) return "bill";
  if (entry.transfer_id) return "transfer";
  const person = ledger.people.find((row) => row.relationship_id === entry.relationship_id);
  if (!person) return "missing";
  if (person.archived_at != null || person.read_only_reason === "archived") return "archived";
  if (entry.settled_at != null || (person.settled_through?.[entry.currency] ?? 0) >= (entry.recorded_at_ms ?? entry.created_at))
    return "settled";
  if (entry.read_only || !isTransferAccount(person)) return "shared";
}

export function readTransferUndo(ledger: WebLedger, entryId: string): TransferState {
  const entry = ledger.entries.find((row) => row.id === entryId) ?? ledger.shared_private_entries?.find((row) => row.id === entryId);
  const transferId = entry?.transfer_id;
  if (!entry || !transferId) return { status: "unavailable", reason: "not_transfer" };
  const undoTransferId = transferUndoId(transferId);
  if (!undoTransferId) return { status: "unavailable", reason: "unverified" };
  const queued = outboxItems().find((item) => item.vault === ledger.vault_id && item.op.action === "transfer" &&
    item.op.undo === transferId && item.state !== "refused");
  if (queued?.state === "sent") return { status: "already_undone", transferId, undoTransferId };
  if (queued) return { status: "pending", transferId, undoTransferId, credit_pending: !!queued.deferred };
  try {
    const draft = webTransferUndoDraft(ledger, transferId);
    reviewWebTransfer(ledger, draft);
    return { status: "available", transferId, undoTransferId };
  } catch (error) {
    const reason = reasonFor(error, "unverified");
    if (reason === "is_undo") return { status: "is_undo", transferId };
    if (reason === "already_undone") return { status: "already_undone", transferId, undoTransferId };
    return { status: "unavailable", reason };
  }
}

export function getEntryCorrectionCapabilities(ledger: WebLedger, id: string, facts: WebCorrectionFacts = {}): WebEntryCorrectionCapabilities {
  const entry = ledger.entries.find((row) => row.id === id) ?? ledger.shared_private_entries?.find((row) => row.id === id);
  const reason = entry ? privateReason(ledger, entry) : "missing";
  const undoTransfer = reason === "transfer" ? readTransferUndo(ledger, id)
    : { status: "unavailable" as const, reason: reason ?? "not_transfer" as const };
  if (reason) return { edit: blocked(reason), move: blocked(reason), changeDirection: blocked(reason),
    delete: blocked(reason), deleteWithUndo: blocked(reason), undoTransfer };
  const edit = canActInWebBook(ledger, "entry.amend") ? allowed : blocked("role");
  const remove = canActInWebBook(ledger, "entry.delete") ? allowed : blocked("role");
  const linked = facts.stock ? blocked("stock") : facts.attachment ? blocked("attachment") : facts.cash ? blocked("cash") : allowed;
  return { edit, delete: remove, changeDirection: edit.ok && facts.stock ? blocked("stock") : edit,
    move: remove.ok && canActInWebBook(ledger, "entry.create") ? linked : blocked("role"),
    deleteWithUndo: remove.ok ? linked : remove, undoTransfer };
}

export async function moveEntryToPerson(ledger: WebLedger, id: string, personId: string, draft: WebEntryMoveDraft = {},
  expected?: EntryExpectedVersion, facts?: WebCorrectionFacts,
): Promise<EntryCorrectionResult<{ entryId: string; moveId: string } & EntryMutationState>> {
  const entry = ledger.entries.find((row) => row.id === id);
  if (!entry || (expected && !matchesEntryVersion(entry, expected))) return blocked(expected ? "changed" : "missing");
  const { move } = getEntryCorrectionCapabilities(ledger, id, facts);
  if (!move.ok) return move;
  const person = ledger.people.find((row) => row.user_id === personId && row.archived_at == null) ??
    ledger.people.find((row) => row.user_id === personId);
  if (!person) return blocked("missing");
  if (person.archived_at != null) return blocked("archived");
  if (!isTransferAccount(person)) return blocked("shared");
  try {
    const moveId = crypto.randomUUID();
    const item = await queueEntryCorrection(ledger, { action: "entry-move", moveId, entry: correctionRef(entry), person: personRef(person), input: {
      type: draft.type ?? entry.type, amount: String(draft.amountAfn ?? entry.amount_afn),
      currency: draft.currency ?? entry.currency, note: draft.note === undefined ? entry.note : draft.note,
      occurred_at_ms: draft.occurredAtMs ?? entry.created_at,
      receipt_method: draft.receiptMethod === undefined ? entry.receipt_method : draft.receiptMethod,
    } });
    return { ok: true, entryId: item.result, moveId, pending: true, credit_pending: !!item.deferred };
  } catch (error) { return blocked(reasonFor(error)); }
}

export async function readEntryMoveStatus(moveId: string): Promise<EntryCorrectionResult<{
  status: "pending" | "recorded";
} & EntryMutationState>> {
  const session = getWebSession();
  if (!session) return blocked("changed");
  try {
    const item = (await readEntryCorrectionItems(session)).find((row) => row.op.action === "entry-move" && row.op.moveId === moveId);
    if (item?.state === "refused") return blocked(reasons[item.reason ?? ""] ?? "refused");
    if (item?.state === "sent" || (!item && await wasEntryMoveSaved(session, moveId)))
      return { ok: true, status: "recorded", pending: false, credit_pending: false };
    if (!item) return blocked("missing");
    return { ok: true, status: "pending", pending: true, credit_pending: !!item.deferred };
  } catch (error) { return blocked(reasonFor(error)); }
}

export type WebCustomerEntryMove = {
  moveId: string; sourceEntryId: string; entryId: string; sourceRelationshipId: string;
  targetRelationshipId: string; status: "pending" | "refused"; reason?: EntryCorrectionReason;
} & EntryMutationState;

export async function readCustomerEntryMoves(ledger: WebLedger, personId: string): Promise<EntryCorrectionResult<{ moves: WebCustomerEntryMove[] }>> {
  const session = getWebSession();
  if (!session) return blocked("changed");
  try {
    const relationships = new Set(ledger.people.filter((person) => person.user_id === personId).map((person) => person.relationship_id));
    const rows = await readEntryCorrectionItems(session);
    return { ok: true, moves: rows.flatMap<WebCustomerEntryMove>((row) => {
      const { op } = row;
      if (row.vault !== ledger.vault_id || row.state === "sent" || op.action !== "entry-move" ||
        (!relationships.has(op.entry.relationship_id) && !relationships.has(op.person.relationship_id))) return [];
      const pending = row.state !== "refused";
      return [{ moveId: op.moveId, sourceEntryId: op.entry.id, entryId: row.result, sourceRelationshipId: op.entry.relationship_id,
        targetRelationshipId: op.person.relationship_id, status: pending ? "pending" : "refused",
        pending, credit_pending: pending && !!row.deferred, ...(pending ? {} : { reason: reasons[row.reason ?? ""] ?? "refused" }) }];
    }).reverse() };
  } catch (error) { return blocked(reasonFor(error)); }
}

export async function deleteEntriesWithUndo(ledger: WebLedger, ids: readonly string[],
  expected?: Readonly<Record<string, EntryExpectedVersion>>, facts?: Readonly<Record<string, WebCorrectionFacts>>,
): Promise<WebDeletionResult> {
  const session = getWebSession();
  if (!session) return blocked("changed");
  const entries: WebEntry[] = [];
  for (const id of new Set(ids)) {
    const entry = ledger.entries.find((row) => row.id === id);
    if (!entry || (expected?.[id] && !matchesEntryVersion(entry, expected[id]))) return blocked(expected?.[id] ? "changed" : "missing");
    const { deleteWithUndo } = getEntryCorrectionCapabilities(ledger, id, facts?.[id]);
    if (!deleteWithUndo.ok) return deleteWithUndo;
    entries.push(entry);
  }
  if (!entries.length) return blocked("invalid");
  try {
    const item = await queueEntryCorrection(ledger, { action: "entries-delete", entries: entries.map(correctionRef) }, DELETE_UNDO_WINDOW_MS);
    const undoUntil = item.undo_until!;
    return { ok: true, token: { groupId: item.id, vaultId: ledger.vault_id, accountId: session.account_id,
      installId: session.install_id, undoUntil, entryIds: entries.map((entry) => entry.id) }, undoUntil,
      pending: !!item.deferred, credit_pending: !!item.deferred };
  } catch (error) { return blocked(reasonFor(error)); }
}

export function deleteEntryWithUndo(ledger: WebLedger, id: string, expected?: EntryExpectedVersion, facts?: WebCorrectionFacts) {
  return deleteEntriesWithUndo(ledger, [id], expected && { [id]: expected }, facts && { [id]: facts });
}

export function begin(ledger: WebLedger, target: string | readonly string[],
  expected?: Readonly<Record<string, EntryExpectedVersion>>, facts?: Readonly<Record<string, WebCorrectionFacts>>) {
  return deleteEntriesWithUndo(ledger, typeof target === "string" ? [target] : target, expected, facts);
}

function tokenSession(token: WebDeletionUndoToken) {
  const session = getWebSession();
  return session?.account_id === token.accountId && session.install_id === token.installId ? session : null;
}

export async function undo(token: WebDeletionUndoToken): Promise<EntryCorrectionResult<{ entryIds: string[] } & EntryMutationState>> {
  const session = tokenSession(token);
  if (!session) return blocked("changed");
  try {
    const result = await withdrawEntryDeletion(session, token.vaultId, token.groupId);
    return result === "undone" ? { ok: true, entryIds: [...token.entryIds], pending: false, credit_pending: false } : blocked(result);
  } catch (error) { return blocked(reasonFor(error)); }
}

export const undoEntryDeletion = undo;
export const undoEntryDeletions = undo;

export async function readDeletionResults(token: WebDeletionUndoToken): Promise<EntryCorrectionResult<{ results: WebDeletionOutcome[] }>> {
  const session = tokenSession(token);
  if (!session) return blocked("changed");
  try {
    const group = await readDeletionGroup(session, token.vaultId, token.groupId, token.entryIds);
    const now = Date.now();
    return { ok: true, results: token.entryIds.map((entryId, i): WebDeletionOutcome => {
      const item = group.results[i];
      if (group.withdrawn) return { entryId, status: "undone" };
      if (!item) return { entryId, status: "missing" };
      if (item.state === "refused") return { entryId, status: "refused", reason: reasons[item.reason ?? ""] ?? "refused" };
      if (item.state === "sent") return { entryId, status: "recorded" };
      if (item.state === "waiting" && item.undo_until && now < item.undo_until)
        return { entryId, status: "open", until: item.undo_until, credit_pending: !!item.deferred };
      return { entryId, status: "pending", credit_pending: !!item.deferred };
    }) };
  } catch (error) { return blocked(reasonFor(error)); }
}

export async function read(token: WebDeletionUndoToken): Promise<DeleteStatus> {
  const state = await readDeletionResults(token);
  if (!state.ok) return { status: "refused", reason: state.reason };
  const { results } = state;
  const first = results[0];
  if (first?.status === "open" && results.every((row) => row.status === "open"))
    return { status: "open", until: first.until };
  if (first && results.every((row) => row.status === "undone")) return { status: "undone" };
  if (results.length > 1) return { status: "results", results };
  if (first?.status === "refused") return { status: "refused", reason: first.reason };
  return { status: "final" };
}

export async function undoTransfer(ledger: WebLedger, transferId: string): Promise<EntryCorrectionResult<{ transferId: string } & EntryMutationState>> {
  const leg = ledger.entries.find((row) => row.transfer_id === transferId) ??
    ledger.shared_private_entries?.find((row) => row.transfer_id === transferId);
  if (!leg) return blocked("missing");
  const state = readTransferUndo(ledger, leg.id);
  if (state.status === "unavailable") return blocked(state.reason);
  if (state.status === "is_undo" || state.status === "already_undone") return blocked(state.status);
  if (state.status === "pending") return { ok: true, transferId: state.undoTransferId, pending: true, credit_pending: !!state.credit_pending };
  try {
    const draft = webTransferUndoDraft(ledger, transferId);
    const reviewed = reviewWebTransfer(ledger, draft);
    const item = await queueEntryCorrection(ledger, { action: "transfer", undo: transferId, draft,
      from: personRef(reviewed.from.person), to: personRef(reviewed.to.person) });
    return { ok: true, transferId: item.result, pending: true, credit_pending: !!item.deferred };
  } catch (error) { return blocked(reasonFor(error)); }
}
