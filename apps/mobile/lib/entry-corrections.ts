import { applyForUnchangedLocalSession, captureCurrentSession, SessionChangedError, type SessionSnapshot } from "./auth";
import { CreditMutationAdmissionError, hardLimitApplies, requiresCreditAdmission } from "./credit-admission";
import { getEnabledCurrencies } from "./currency";
import { effectiveEntryCurrencySql } from "./currency-scope";
import { getPerson } from "./db";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getDb, getInstallIdSync, isLimitedVault, type SQLiteTx } from "./db-tx";
import { matchesEntryVersion, type EntryCorrectionReason, type EntryCorrectionResult,
  type EntryExpectedVersion, type EntryMutationState } from "./entry-correction-model";
import { isTransferUndoEntry, transferUndoEntryId, transferUndoId } from "./entry-correction-ids";
import { entryRecordedAtSql, isValidEntryDate } from "./entry-date";
import { hasPendingEntryMove, PendingEntryMoveError, recordAgainStockKey } from "./entry-move-pair";
import { getLocale } from "./i18n";
import { stockLines } from "./inventory-model";
import { prepareEntryDeleted, preparePrivateEntry, RoleGateRejectionError } from "./event-log";
import type { EntryCreatedEvent, EntryDeletedEvent } from "./events";
import { restrictedVisibility } from "./limited-access";
import { applyEventMutex, applyLocalEventsAtomically, AtomicEventRejectionError } from "./projection";
import { isReceiptMethod, receiptForTally, type ReceiptMethod } from "./receipt-method";
import { releasedPrivateHistorySql, unjoinedInvitationSql } from "./tabs/history";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { exchangeFits, type TransferDraft } from "./transfer-model";
import { reportBookAccess, TransactionAccessError } from "./transaction-store";
import { postTransferUndo, TransferError } from "./transfers";
import type { EntryType } from "./types";
import type { DeletionRef, DeletionUndoToken } from "./deletion-undo-state";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction } from "./vault-roles";

export class EntryCorrectionError extends Error {
  constructor(readonly reason: EntryCorrectionReason) {
    super(reason);
    this.name = "EntryCorrectionError";
  }
}

type Blocked = { ok: false; reason: EntryCorrectionReason };
export type EntryCorrectionCapability = { ok: true } | Blocked;
export type { EntryCorrectionReason, EntryCorrectionResult, EntryExpectedVersion, EntryMutationState } from "./entry-correction-model";
export type TransferUndoState =
  | { status: "available" | "already_undone" | "pending"; transferId: string; undoTransferId: string;
      previousRefusal?: EntryCorrectionReason; credit_pending?: boolean }
  | { status: "is_undo"; transferId: string }
  | { status: "unavailable"; reason: EntryCorrectionReason };

export type EntryCorrectionCapabilities = {
  edit: EntryCorrectionCapability;
  move: EntryCorrectionCapability;
  changeDirection: EntryCorrectionCapability;
  delete: EntryCorrectionCapability;
  deleteWithUndo: EntryCorrectionCapability;
  undoTransfer: TransferUndoState;
};

type Scope = { session: SessionSnapshot; vaultId: string; installId: string };
type Row = {
  id: string; vault_id: string; relationship_id: string; person_id: string;
  type: EntryType; amount_afn: number; currency: string; note: string | null;
  created_at: number; recorded_at: number; updated_at: number; current_event_id: string | null; field_hlcs: string | null;
  deleted_at: number | null; transfer_id: string | null; transfer_side: "from" | "to" | null;
  hawala_id: string | null; receipt_method: ReceiptMethod | null; bill: number; disputed_at: number | null;
  archived: number; settled: number; shared: number; stock: number; attachment: number; cash: number;
};

const blocked = (reason: EntryCorrectionReason): Blocked => ({ ok: false, reason });
const available = { ok: true } as const;
const unavailable = (reason: EntryCorrectionReason): TransferUndoState => ({ status: "unavailable", reason });
function fail(reason: EntryCorrectionReason): never {
  throw new EntryCorrectionError(reason);
}

async function currentScope(): Promise<Scope> {
  const vaultId = getActiveVaultIdSyncMaybe() ?? fail("changed");
  const accountId = getAccountIdSync();
  const installId = getInstallIdSync();
  const session = await captureCurrentSession();
  if (accountId !== session.accountId) fail("changed");
  return { vaultId, installId, session };
}

function guard({ vaultId, installId, session }: Scope) {
  if (getActiveVaultIdSyncMaybe() !== vaultId || getInstallIdSync() !== installId ||
    getAccountIdSync() !== session.accountId) fail("changed");
  if (isLimitedVault(vaultId)) fail("limited");
}

async function permissions(tx: SQLiteTx, vaultId: string, accountId: string | null) {
  const role = await readCurrentTallyNoteRole(tx, vaultId, accountId);
  const custom = role === "owner" ? null : await readCachedCustomRole(tx, vaultId, accountId);
  if (!role || custom === "unreadable") fail("role");
  if (restrictedVisibility(custom?.visibility)) fail("limited");
  const may = (action: "entry.amend" | "entry.create" | "entry.delete") =>
    canPerformAction(role, action) && customRoleAllowsAction(custom, action);
  return { edit: may("entry.amend"), create: may("entry.create"), delete: may("entry.delete") };
}

function readRow(tx: SQLiteTx, vaultId: string, accountId: string | null, id: string) {
  const currency = effectiveEntryCurrencySql("e");
  const recorded = entryRecordedAtSql("e");
  const prefix = `${accountId}:${vaultId}:`;
  return tx.getFirstAsync<Row>(
    `SELECT e.id,e.vault_id,e.relationship_id,r.user_b_id AS person_id,e.type,e.amount_afn,
      ${currency} AS currency,e.note,e.created_at,${recorded} AS recorded_at,e.updated_at,e.current_event_id,e.field_hlcs,
      COALESCE(e.deleted_at,CASE WHEN e.is_deleted=1 THEN e.updated_at END) AS deleted_at,
      e.transfer_id,e.transfer_side,e.hawala_id,e.receipt_method,e.disputed_at,
      json_extract(e.field_hlcs,'$.bill_balance') IS NOT NULL AS bill,
      (r.archived_at IS NOT NULL OR v.archived_at IS NOT NULL) AS archived,
      (e.is_settled=1 OR e.settled_at IS NOT NULL OR EXISTS (SELECT 1 FROM settlements s
        WHERE s.vault_id=e.vault_id AND s.relationship_id=e.relationship_id
          AND ${effectiveEntryCurrencySql("s")}=${currency} AND s.settled_at_ms>=${recorded})) AS settled,
      (EXISTS (SELECT 1 FROM tab_links tl WHERE tl.vault_id=e.vault_id AND tl.relationship_id=e.relationship_id
        AND ((tl.closed_at IS NULL AND (tl.currency=${currency} OR tl.group_id IS NOT NULL))
          OR (tl.currency=${currency} AND tl.linked_at>=${recorded} AND NOT ${releasedPrivateHistorySql()})))
        OR EXISTS (SELECT 1 FROM app_meta WHERE key IN (?||e.relationship_id,?||e.relationship_id) AND value<>'')) AS shared,
      (EXISTS (SELECT 1 FROM book_inventory i WHERE i.vault_id=e.vault_id AND i.kind='private' AND i.id=e.id
        AND ((json_array_length(i.pending,'$.stock')>0 AND json_extract(i.pending,'$.voided') IS NOT 1)
          OR (json_array_length(i.confirmed,'$.stock')>0 AND json_extract(i.confirmed,'$.voided') IS NOT 1)
          OR (json_array_length(i.sending,'$.stock')>0 AND json_extract(i.sending,'$.voided') IS NOT 1)
          OR json_array_length(i.prior)>0))
        OR EXISTS (SELECT 1 FROM app_meta m,json_each(m.value) j
          WHERE m.key='book_cashbook_stock:'||e.vault_id AND j.value='private:'||e.id)) AS stock,
      EXISTS (SELECT 1 FROM tally_media_outbox m WHERE m.vault_id=e.vault_id AND m.scope='private' AND m.entry_id=e.id) AS attachment,
      EXISTS (SELECT 1 FROM book_cashbook c WHERE c.vault_id=e.vault_id AND c.kind='private' AND c.id=e.id) AS cash
     FROM entries e JOIN relationships r ON r.id=e.relationship_id AND r.vault_id=e.vault_id
     JOIN vaults v ON v.id=e.vault_id WHERE e.vault_id=? AND e.id=?`,
    `tab_group_create:${prefix}`, `tab_group_pending_join:${prefix}`, vaultId, id,
  );
}

function protectedReason(row: Row, transfer = false): EntryCorrectionReason | undefined {
  if (row.hawala_id) return "hawala";
  if (row.bill) return "bill";
  if (row.transfer_id && !transfer) return "transfer";
  if (row.archived) return "archived";
  if (row.shared) return "shared";
  if (row.settled) return "settled";
}

function replacementReason(row: Row): EntryCorrectionReason | undefined {
  if (row.stock) return "stock";
  if (row.attachment) return "attachment";
  if (row.cash) return "cash";
  if (row.receipt_method != null && (row.type !== "payment" || !isReceiptMethod(row.receipt_method)))
    return "unverified";
}

function samePrivateContent(left: Row, right: Row): boolean {
  return left.current_event_id === right.current_event_id && left.recorded_at === right.recorded_at &&
    left.created_at === right.created_at && left.note === right.note && left.currency === right.currency &&
    left.type === right.type && left.amount_afn === right.amount_afn && left.receipt_method === right.receipt_method;
}

async function absentReason(tx: SQLiteTx, vaultId: string, id: string) {
  const shared = await tx.getFirstAsync(
    "SELECT 1 FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id WHERE l.vault_id=? AND e.id=?",
    vaultId, id,
  );
  return shared ? "shared" : "missing";
}

export function entryCorrectionReasonFor(error: unknown): EntryCorrectionReason {
  if (error instanceof EntryCorrectionError) return error.reason;
  if (error instanceof SessionChangedError) return "changed";
  if (error instanceof RoleGateRejectionError || error instanceof TransactionAccessError) return "role";
  if (error instanceof CreditMutationAdmissionError) return error.status;
  if (error instanceof PendingEntryMoveError) return error.reason;
  if (error instanceof AtomicEventRejectionError && error.result.reason === "role_gate") return "role";
  return "storage";
}

/** The updateEntry write path calls this under the ledger writer lock. */
export async function assertEntryDirectionChange(
  tx: SQLiteTx, vaultId: string, accountId: string | null, id: string, draftHasStock: boolean,
): Promise<void> {
  if (isLimitedVault(vaultId)) fail("limited");
  const row = await readRow(tx, vaultId, accountId, id);
  if (!row || row.deleted_at != null) return fail("changed");
  const reason = protectedReason(row);
  if (reason) fail(reason);
  if (row.stock || draftHasStock) fail("stock");
  if (!(await permissions(tx, vaultId, accountId)).edit) fail("role");
}

type TransferPlan = { state: TransferUndoState; draft?: TransferDraft; attempt?: number; localOnly?: boolean };

async function transferPlan(tx: SQLiteTx, scope: Scope, id: string, canCreate: boolean): Promise<TransferPlan> {
  const { vaultId, session, installId } = scope;
  const deny = (reason: EntryCorrectionReason): TransferPlan => ({ state: unavailable(reason) });
  const undoId = transferUndoId(id);
  if (!undoId) return deny("missing");
  const legs = await tx.getAllAsync<{
    id: string; transfer_side: "from" | "to"; server_acked_at: number | null;
    exchange: "source" | "destination" | null;
  }>(
    `SELECT e.id,e.transfer_side,a.server_acked_at,json_extract(a.payload_json,'$.balance_exchange') AS exchange
     FROM entries e LEFT JOIN event_log a ON a.event_id=e.current_event_id
       AND a.vault_id=e.vault_id AND a.event_type='entry_created' AND a.rejected_at IS NULL
     WHERE e.vault_id=? AND e.transfer_id=? AND e.deleted_at IS NULL
     ORDER BY e.transfer_side`, vaultId, id,
  );
  if (legs.some((leg) => isTransferUndoEntry(id, leg.transfer_side, leg.id)))
    return { state: { status: "is_undo", transferId: id } };
  const fromLeg = legs[0];
  const toLeg = legs[1];
  if (legs.length !== 2 || fromLeg.transfer_side !== "from" || toLeg.transfer_side !== "to")
    return deny("unverified");
  const from = await readRow(tx, vaultId, session.accountId, fromLeg.id);
  const to = await readRow(tx, vaultId, session.accountId, toLeg.id);
  if (!from || !to || from.type !== "debt" || to.type !== "payment") return deny("unverified");
  if (from.hawala_id || to.hawala_id) return deny("hawala");
  const state = (status: "available" | "already_undone" | "pending") =>
    ({ status, transferId: id, undoTransferId: undoId });
  const reversed = await tx.getAllAsync<{ id: string }>(
    "SELECT id FROM entries WHERE vault_id=? AND transfer_id=? AND deleted_at IS NULL", vaultId, undoId,
  );
  if (reversed.length === 2 && reversed.some((row) => row.id === transferUndoEntryId(undoId, "from")) &&
    reversed.some((row) => row.id === transferUndoEntryId(undoId, "to")))
    return { state: state("already_undone") };
  if (reversed.length) return deny("unverified");
  const prior = await tx.getAllAsync<{ last_reject_reason: string | null; rejected_at: number | null }>(
    `SELECT last_reject_reason,rejected_at FROM event_log WHERE target_id=? AND vault_id=? AND device_id=?
     AND event_type='entry_created' AND json_extract(payload_json,'$.transfer_id')=?
     ORDER BY hlc_physical_ms DESC,hlc_logical DESC`, transferUndoEntryId(undoId, "from"), vaultId, installId, undoId,
  );
  const restoredAttempt = await tx.getFirstAsync(
    `SELECT 1 FROM event_log WHERE vault_id=? AND target_id=? AND event_type='entry_created'
     AND rejected_at IS NULL AND tombstone_reason IS NULL LIMIT 1`,
    vaultId, transferUndoEntryId(undoId, "from"),
  );
  if (restoredAttempt) {
    const role = await readCurrentTallyNoteRole(tx, vaultId, session.accountId);
    const credit_pending = await hardLimitApplies(tx, vaultId, from.relationship_id, role ?? undefined, session.accountId, from.currency) ||
      await hardLimitApplies(tx, vaultId, to.relationship_id, role ?? undefined, session.accountId, to.currency);
    return { state: { ...state("pending"), credit_pending } };
  }
  if (!canCreate) return deny("role");
  if (!(await reportBookAccess(tx, vaultId, session)).canCreate) return deny("role");
  const reason = protectedReason(from, true) ?? protectedReason(to, true);
  if (reason) return deny(reason);
  if (from.disputed_at != null || to.disputed_at != null) return deny("changed");
  if (prior[0]?.rejected_at != null && prior[0].last_reject_reason === "transfer_original_settled")
    return deny("settled");
  // Signed-in reversals require an admitted original. Local-only reversals
  // remain on this phone until push can confirm both original envelopes.
  const localOnly = session.accountId == null && !!await tx.getFirstAsync(
    `SELECT 1 FROM vaults WHERE id=? AND account_id IS NULL AND registered_with_server_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM app_meta WHERE key='account_id' AND value<>'')`, vaultId,
  );
  if (!localOnly && (fromLeg.server_acked_at == null || toLeg.server_acked_at == null)) return deny("unverified");
  const samePerson = from.person_id === to.person_id;
  let exchangeSource: TransferDraft["exchangeSource"];
  if (samePerson) {
    if (fromLeg.exchange === "source" && toLeg.exchange === "destination") exchangeSource = "from";
    else if (toLeg.exchange === "source" && fromLeg.exchange === "destination") exchangeSource = "to";
    else return deny("unverified");
  }
  const enabled = await getEnabledCurrencies(vaultId);
  if (!enabled.includes(from.currency) || !enabled.includes(to.currency)) return deny("currency_disabled");
  // The server's transfer route also blocks an active share in another currency.
  const shared = await tx.getFirstAsync(
    `SELECT 1 FROM tab_links t WHERE t.vault_id=? AND t.relationship_id IN (?,?) AND
     (t.closed_at IS NULL OR (${unjoinedInvitationSql("t")} AND EXISTS (
       SELECT 1 FROM tab_entries e WHERE e.tab_id=t.tab_id AND e.kind='opening' AND e.status='pending'
         AND e.voided_by_entry_id IS NULL))) LIMIT 1`, vaultId, from.relationship_id, to.relationship_id,
  );
  if (shared) return deny("shared");
  const draft: TransferDraft = {
    fromId: to.person_id, toId: from.person_id, fromCurrency: to.currency, toCurrency: from.currency,
    fromAmount: to.amount_afn, toAmount: from.amount_afn, occurredAtMs: Date.now(),
    locale: getLocale(), note: "", ...(exchangeSource ? { exchangeSource } : {}),
  };
  if (exchangeSource) {
    const payer = await getPerson(draft.fromId, draft.fromCurrency);
    const payee = await getPerson(draft.toId, draft.toCurrency);
    if (!payer || !payee || payer.tab_unsynced || payee.tab_unsynced) return deny("unverified");
    if (!exchangeFits(draft, payer.balance, payee.balance)) return deny("conversion_balance");
  }
  const refusal = prior[0]?.last_reject_reason;
  const previousRefusal = refusal === "credit_limit_exceeded" ? "credit_limit" : refusal === "insufficient_role" ? "role"
    : refusal === "transfer_requires_private_accounts" ? "shared" : refusal ? "refused" : undefined;
  return { state: { ...state("available"), previousRefusal }, draft, attempt: prior.length, localOnly };
}

async function withScope<T>(scope: Scope, work: (tx: SQLiteTx) => Promise<T>): Promise<T> {
  return applyForUnchangedLocalSession(scope.session, async () => {
    const db = await getDb();
    return applyEventMutex.runExclusive(async () => {
      guard(scope);
      const result = await work(db);
      guard(scope);
      return result;
    });
  });
}

export type { RecurringTallyConflict } from "./recurring-tally-conflict-types";

export async function readRecurringTallyConflict(entryId: string): Promise<EntryCorrectionResult<{
  conflict: import("./recurring-tally-conflict-types").RecurringTallyConflict | null;
}>> {
  try {
    const scope = await currentScope();
    return await withScope(scope, async (tx) => {
      await permissions(tx, scope.vaultId, scope.session.accountId);
      const { readRecurringTallyConflictInScope } = await import("./recurring-tally-conflict");
      return { ok: true, conflict: await readRecurringTallyConflictInScope(
        tx, scope.vaultId, entryId, scope.installId, scope.session.accountId,
      ) };
    });
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}

/** Prefill a fresh tally from admitted history of a private deletion. */
export async function readDeletedTally(id: string): Promise<EntryCorrectionResult<{
  tally: import("./deleted-tally").DeletedTally;
}>> {
  try {
    const scope = await currentScope();
    return await withScope(scope, async (tx) => {
      await permissions(tx, scope.vaultId, scope.session.accountId);
      const row = await readRow(tx, scope.vaultId, scope.session.accountId, id);
      if (!row || row.deleted_at == null) return blocked("missing");
      if (row.shared) return blocked("shared");
      if (row.bill || row.hawala_id || row.transfer_id) return blocked(protectedReason(row) ?? "transfer");
      const vault = await tx.getFirstAsync<{ currency: string }>(
        "SELECT COALESCE(legacy_currency,currency,'AFN') AS currency FROM vaults WHERE id=?", scope.vaultId,
      );
      const { readAdmittedDeletion } = await import("./deleted-tally");
      const tally = await readAdmittedDeletion(tx, scope.vaultId, id, vault?.currency ?? row.currency);
      return tally ? { ok: true, tally } : blocked("unverified");
    });
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}

export async function getEntryCorrectionCapabilities(id: string): Promise<EntryCorrectionCapabilities> {
  const deny = (reason: EntryCorrectionReason): EntryCorrectionCapabilities => ({
    edit: blocked(reason), move: blocked(reason), changeDirection: blocked(reason), delete: blocked(reason),
    deleteWithUndo: blocked(reason), undoTransfer: unavailable(reason),
  });
  try {
    const scope = await currentScope();
    const { vaultId, session } = scope;
    return await withScope(scope, async (tx) => {
      const can = await permissions(tx, vaultId, session.accountId);
      const row = await readRow(tx, vaultId, session.accountId, id);
      if (!row) return deny(await absentReason(tx, vaultId, id));
      if (await hasPendingEntryMove(tx, vaultId, id)) return deny("pending");
      if (row.deleted_at != null) return deny("missing");
      const protectedBy = protectedReason(row);
      if (protectedBy) {
        const capabilities = deny(protectedBy);
        if (protectedBy === "transfer" && row.transfer_id)
          capabilities.undoTransfer = (await transferPlan(tx, scope, row.transfer_id, can.create)).state;
        return capabilities;
      }
      const edit = can.edit ? available : blocked("role");
      const remove = can.delete ? available : blocked("role");
      const moveReason = row.disputed_at != null ? "changed" : replacementReason(row);
      const undoReason = deletionUndoReason(row) ??
        (await pendingCreditMutation(tx, vaultId, id) ? "pending" : undefined);
      return {
        edit,
        changeDirection: edit.ok && row.stock ? blocked("stock") : edit,
        move: can.create && can.delete ? moveReason ? blocked(moveReason) : available : blocked("role"),
        delete: remove,
        deleteWithUndo: can.delete ? undoReason ? blocked(undoReason) : available : blocked("role"),
        undoTransfer: unavailable("not_transfer"),
      };
    });
  } catch (error) {
    return deny(entryCorrectionReasonFor(error));
  }
}

export type EntryMoveDraft = {
  type?: EntryType;
  amountAfn?: number;
  note?: string | null;
  occurredAtMs?: number;
  currency?: string;
  receiptMethod?: ReceiptMethod | null;
};
export type RecordEntryAgainDraft = EntryMoveDraft & {
  personId?: string;
  inventory?: Pick<import("./inventory-store").TallyInventory, "stock">;
};
export type EntryMoveResult = EntryCorrectionResult<{ entryId: string; moveId: string } & EntryMutationState>;
export type RecordEntryAgainResult = EntryCorrectionResult<{
  entryId: string; moveId: string; media: "follows_tally"; cashMark: "stays_on_original";
} & EntryMutationState>;

export type EntryMoveStatus = EntryCorrectionResult<{ status: "pending" | "recorded" } & EntryMutationState>;
export type CustomerEntryMove = {
  moveId: string;
  sourceEntryId: string;
  entryId: string;
  sourceRelationshipId: string;
  targetRelationshipId: string;
  status: "pending" | "refused";
  reason?: EntryCorrectionReason;
  refusedDraft?: RecordEntryAgainDraft;
  queuedMediaEntryId?: string;
} & EntryMutationState;

const moveRefusalReasons: Readonly<Record<string, EntryCorrectionReason>> = {
  entry_move_unsupported: "atomic_move_unavailable",
  entry_move_changed: "changed",
  entry_move_archived: "archived",
  person_archived: "archived",
  customer_archived: "archived",
  entry_move_settled: "settled",
  entry_move_hawala: "hawala",
  entry_move_shared: "shared",
  shared_tally_required: "shared",
  entry_move_stock: "stock",
  entry_move_attachment: "attachment",
  entry_move_cash: "cash",
  entry_move_currency: "currency_disabled",
  entry_move_limited: "limited",
  bill_required: "bill",
  transfer_immutable: "transfer",
  invalid_currency: "currency_disabled",
  invalid_entry_move: "invalid",
  insufficient_role: "role",
  credit_limit_exceeded: "credit_limit",
};

export async function readEntryMoveStatus(moveId: string): Promise<EntryMoveStatus> {
  try {
    const scope = await currentScope();
    return await withScope(scope, async (tx) => {
      const row = await tx.getFirstAsync<{ server_acked_at: number | null; rejected_at: number | null; last_reject_reason: string | null; applied_at: number | null }>(
        `SELECT server_acked_at,rejected_at,last_reject_reason,applied_at FROM event_log
          WHERE event_id=? AND vault_id=? AND origin='local' AND event_type='entry_deleted'
          AND json_extract(payload_json,'$.entry_move_id')=event_id
          AND (actor_account_id IS ? OR (actor_account_id IS NULL AND device_id=?))`,
        moveId, scope.vaultId, scope.session.accountId, scope.installId,
      );
      if (!row) return blocked("missing");
      if (row.rejected_at != null) return blocked(moveRefusalReasons[row.last_reject_reason ?? ""] ?? "refused");
      const pending = row.server_acked_at == null || row.applied_at == null;
      return { ok: true, status: pending ? "pending" : "recorded", pending,
        credit_pending: row.server_acked_at == null && row.applied_at == null };
    });
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}

export async function readCustomerEntryMoves(personId: string): Promise<EntryCorrectionResult<{ moves: CustomerEntryMove[] }>> {
  try {
    const scope = await currentScope();
    return await withScope(scope, async (tx) => {
      const rows = await tx.getAllAsync<{
        moveId: string; sourceEntryId: string; entryId: string; sourceRelationshipId: string; targetRelationshipId: string;
        rejected_at: number | null; last_reject_reason: string | null; applied_at: number | null;
        targetPersonId: string; replacement_json: string; stock_json: string | null; edits_json: string;
        record_again: number | null; drop_stock: number | null;
      }>(
        `SELECT d.event_id AS moveId,d.target_id AS sourceEntryId,c.target_id AS entryId,
          d.relationship_id AS sourceRelationshipId,c.relationship_id AS targetRelationshipId,
          d.rejected_at,d.last_reject_reason,d.applied_at,destination.user_b_id AS targetPersonId,
          c.payload_json AS replacement_json,stock.value AS stock_json,
          (SELECT json_group_array(json(payload_json)) FROM (SELECT payload_json FROM event_log amendment
            WHERE amendment.vault_id=c.vault_id AND amendment.target_id=c.target_id
              AND amendment.event_type='entry_amended' AND amendment.rejected_at=d.rejected_at
            ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id,event_id)) AS edits_json,
          json_extract(d.payload_json,'$.record_again') AS record_again,
          json_extract(d.payload_json,'$.record_again_drop_stock') AS drop_stock
         FROM event_log d JOIN event_log c ON c.vault_id=d.vault_id AND c.event_type='entry_created'
           AND json_extract(c.payload_json,'$.entry_move_id')=d.event_id
         JOIN relationships source ON source.id=d.relationship_id AND source.vault_id=d.vault_id
         JOIN relationships destination ON destination.id=c.relationship_id AND destination.vault_id=d.vault_id
         LEFT JOIN app_meta stock ON stock.key='entry_record_again_stock:'||d.event_id
         WHERE d.vault_id=? AND d.origin='local' AND d.event_type='entry_deleted'
           AND (d.server_acked_at IS NULL OR d.applied_at IS NULL)
           AND json_extract(d.payload_json,'$.entry_move_id')=d.event_id
           AND (d.actor_account_id IS ? OR (d.actor_account_id IS NULL AND d.device_id=?))
           AND ? IN (source.user_b_id,destination.user_b_id)
         ORDER BY d.appended_at DESC,d.event_id`, scope.vaultId, scope.session.accountId, scope.installId, personId,
      );
      const showStock = rows.some(({ stock_json, drop_stock }) => stock_json || drop_stock) &&
        (await reportBookAccess(tx, scope.vaultId, scope.session)).canReadInventory;
      const moves = rows.map(({ rejected_at, last_reject_reason, applied_at, targetPersonId, replacement_json, stock_json,
        record_again, drop_stock, edits_json, ...ids }): CustomerEntryMove => {
        const pending = rejected_at == null;
        const move: CustomerEntryMove = { ...ids, status: pending ? "pending" : "refused", pending,
          credit_pending: pending && applied_at == null };
        if (!pending) {
          const content = JSON.parse(replacement_json) as EntryCreatedEvent["payload"];
          for (const edit of JSON.parse(edits_json)) Object.assign(content, edit.changes);
          move.reason = moveRefusalReasons[last_reject_reason ?? ""] ?? "refused";
          move.refusedDraft = { personId: targetPersonId, type: content.type, amountAfn: content.amount_afn,
            note: content.note, occurredAtMs: content.occurred_at_ms, currency: content.currency,
            receiptMethod: content.receipt_method ?? null,
            ...(showStock && (stock_json || drop_stock) ? { inventory: { stock: stock_json ? stockLines(JSON.parse(stock_json).stock) : [] } } : {}),
          };
          if (record_again) move.queuedMediaEntryId = ids.sourceEntryId;
        }
        return move;
      });
      return { ok: true, moves };
    });
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}

async function movePlan(tx: SQLiteTx, scope: Scope, id: string, personId: string | undefined, draft: EntryMoveDraft,
  expected?: EntryExpectedVersion, recordAgain?: boolean) {
  const { vaultId, session } = scope;
  const can = await permissions(tx, vaultId, session.accountId);
  if (!can.create || !can.delete) fail("role");
  if (await hasPendingEntryMove(tx, vaultId, id)) fail("pending");
  if (await tx.getFirstAsync(
    `SELECT 1 FROM event_log e JOIN credit_admission_intents i ON i.event_id=e.event_id
      WHERE e.target_id=? AND e.vault_id=? AND i.status='pending' AND e.server_acked_at IS NULL LIMIT 1`, id, vaultId,
  )) fail("pending");
  const row = await readRow(tx, vaultId, session.accountId, id);
  if (!row) return fail(expected ? "changed" : await absentReason(tx, vaultId, id));
  assertExpectedVersion(row, expected);
  if (row.deleted_at != null) fail(expected ? "changed" : "missing");
  if (row.disputed_at != null) fail("changed");
  const reason = protectedReason(row) ?? (recordAgain ? undefined : replacementReason(row));
  if (reason) fail(reason);
  if (!recordAgain && row.person_id === personId) fail("changed");
  const currency = draft.currency ?? row.currency;
  if (!(await getEnabledCurrencies(vaultId)).includes(currency)) fail("currency_disabled");
  const target = await tx.getFirstAsync<{ id: string; archived: number; shared: number; boundary: number | null }>(
    `SELECT r.id,r.archived_at IS NOT NULL AS archived,
      (EXISTS(SELECT 1 FROM tab_links t WHERE t.vault_id=r.vault_id AND t.relationship_id=r.id
        AND t.closed_at IS NULL) OR EXISTS(SELECT 1 FROM app_meta WHERE key IN (?||r.id,?||r.id) AND value<>'')) AS shared,
      (SELECT MAX(s.settled_at_ms) FROM settlements s WHERE s.vault_id=r.vault_id AND s.relationship_id=r.id
        AND ${effectiveEntryCurrencySql("s")} = ?) AS boundary
     FROM relationships r JOIN users u ON u.id=r.user_b_id
     WHERE r.vault_id=? AND r.user_b_id=? AND u.is_local_self=0
     ORDER BY r.archived_at IS NULL DESC,r.created_at DESC LIMIT 1`,
    `tab_group_create:${session.accountId}:${vaultId}:`, `tab_group_pending_join:${session.accountId}:${vaultId}:`,
    currency, vaultId, personId ?? row.person_id,
  );
  if (!target) return fail("missing");
  if (target.archived) fail("archived");
  if (target.shared) fail("shared");
  return { row, target, currency };
}

function assertExpectedVersion(row: Row, expected?: EntryExpectedVersion) {
  if (expected && !matchesEntryVersion(row, expected)) fail("changed");
}

async function correctionNeedsCreditAdmission(tx: SQLiteTx, scope: Scope, events: readonly (EntryDeletedEvent | ReturnType<typeof preparePrivateEntry>)[]) {
  const role = await readCurrentTallyNoteRole(tx, scope.vaultId, scope.session.accountId);
  for (const event of events) {
    if (await requiresCreditAdmission(tx, event, role ?? undefined, scope.session.accountId)) return true;
  }
  return false;
}

export async function moveEntryToPerson(
  id: string, personId: string, draft: EntryMoveDraft = {}, expected?: EntryExpectedVersion,
): Promise<EntryMoveResult> {
  return postEntryReplacement(id, personId, draft, expected);
}

export async function recordEntryAgain(id: string, draft: RecordEntryAgainDraft, expected?: EntryExpectedVersion): Promise<RecordEntryAgainResult> {
  const result = await postEntryReplacement(id, draft.personId, draft, expected, draft);
  return result.ok ? { ...result, media: "follows_tally", cashMark: "stays_on_original" } : result;
}

async function postEntryReplacement(id: string, personId: string | undefined, draft: EntryMoveDraft,
  expected?: EntryExpectedVersion, again?: RecordEntryAgainDraft): Promise<EntryMoveResult> {
  try {
    const scope = await currentScope();
    const { session } = scope;
    const prepare = (tx: SQLiteTx) => movePlan(tx, scope, id, personId, draft, expected, !!again);
    const { row, target, currency } = await withScope(scope, prepare);
    const type = draft.type ?? row.type;
    const occurredAtMs = draft.occurredAtMs ?? row.created_at;
    if (!isValidEntryDate(occurredAtMs) || (type !== "debt" && type !== "payment")) return blocked("invalid");
    return await applyForUnchangedLocalSession(session, async () => {
      guard(scope);
      const { randomUUID, digestStringAsync, CryptoDigestAlgorithm } = await import("expo-crypto");
      const moveId = randomUUID();
      const inventory = (again && (row.stock || again.inventory)) ? await import("./inventory-store") : undefined;
      const readStock = (tx: SQLiteTx) => inventory?.readRecordAgainStock(tx, scope.vaultId, session, id) ?? { stock: [], ids: [] };
      const oldInventory = await Promise.resolve(readStock(await getDb())).catch(() => fail("stock"));
      const { stock: previousStock } = oldInventory;
      if (row.stock && !previousStock.length && again) fail("stock");
      let stock = previousStock;
      if (again?.inventory) {
        try { stock = stockLines(again.inventory.stock); } catch { fail("stock"); }
      }
      let replacement;
      try {
        replacement = preparePrivateEntry({
          relationshipId: target.id, type, currency, amountAfn: draft.amountAfn ?? row.amount_afn,
          occurredAtMs, note: draft.note === undefined ? row.note : draft.note,
          receiptMethod: !stock.length && draft.receiptMethod === undefined && type === row.type && currency === row.currency
            ? row.receipt_method
            : receiptForTally(type, currency, !!stock.length, draft.receiptMethod),
        });
      } catch (error) {
        if (error instanceof Error && /^Invalid /.test(error.message)) return blocked("invalid");
        throw error;
      }
      replacement.payload.entry_move_id = moveId;
      const link = stock.length ? {
        direction: type === "debt" ? "out" as const : "in" as const,
        date: (await import("./transaction-view")).transactionDay(occurredAtMs), stock, voided: false as const,
      } : undefined;
      const stockBody = link ? JSON.stringify({ mutation_id: replacement.event_id, base_revision: 0, ...link }) : undefined;
      const stockDigest = stockBody ? await digestStringAsync(CryptoDigestAlgorithm.SHA256, stockBody) : undefined;
      const remove: EntryDeletedEvent = {
        ...replacement, event_type: "entry_deleted", event_id: moveId, target_id: row.id,
        relationship_id: row.relationship_id,
        payload: { entry_move_id: moveId, ...(again ? { record_again: true } : {}),
          ...(stockDigest ? { record_again_stock_sha256: stockDigest } : {}),
          ...(again?.inventory && !link ? { record_again_drop_stock: true } : {}),
          ...(oldInventory.ids.length ? { record_again_stock_ids: oldInventory.ids } : {}), move_before: {
          type: row.type, amount_afn: row.amount_afn, currency: row.currency, note: row.note,
          receipt_method: row.receipt_method, occurred_at_ms: row.created_at, recorded_at_ms: row.recorded_at,
        } },
      };
      const credit = await applyLocalEventsAtomically(again ? [replacement, remove] : [remove, replacement], {
        guard: () => guard(scope),
        preflight: async (tx) => {
          const latest = await prepare(tx);
          if (!samePrivateContent(latest.row, row) || latest.target.id !== target.id || latest.currency !== currency) fail("changed");
          if (again && (latest.row.stock !== row.stock || JSON.stringify(await readStock(tx)) !== JSON.stringify(oldInventory)))
            fail("changed");
          const recorded = Date.now();
          if ((latest.target.boundary ?? 0) >= recorded) fail("settled");
          replacement.payload.recorded_at_ms = recorded;
        },
        correctionCreditAdmission: (tx) => correctionNeedsCreditAdmission(tx, scope, [remove, replacement]),
        correctionOnSave: link && inventory && stockBody ? async (tx) => {
          try {
            await inventory.saveRecordAgainStock(tx, scope.vaultId, session, replacement.target_id, replacement.event_id, link, previousStock);
          } catch { fail("stock"); }
          await tx.runAsync("INSERT INTO app_meta(key,value) VALUES(?,?)", recordAgainStockKey(moveId), stockBody);
        } : undefined,
      });
      return { ok: true, entryId: replacement.target_id, moveId, pending: true, ...credit };
    });
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}

export type EntryDeletionUndoToken = DeletionUndoToken & Readonly<{ entryId: string; deletionEventId: string; undoUntil: number }>;

export type DeletionResult = EntryCorrectionResult<{ token: EntryDeletionUndoToken; undoUntil: number } & EntryMutationState>;
export type RestorationResult = EntryCorrectionResult<{ entryId: string } & EntryMutationState>;

function pendingCreditMutation(tx: SQLiteTx, vaultId: string, id: string) {
  return tx.getFirstAsync(
    `SELECT 1 FROM event_log e JOIN credit_admission_intents i ON i.event_id=e.event_id
     WHERE e.target_id=? AND e.vault_id=? AND i.status='pending' AND e.server_acked_at IS NULL LIMIT 1`,
    id, vaultId,
  );
}

async function deletableRow(tx: SQLiteTx, scope: Scope, id: string, expected?: EntryExpectedVersion): Promise<Row> {
  const { vaultId, session } = scope;
  if (!(await permissions(tx, vaultId, session.accountId)).delete) fail("role");
  const row = await readRow(tx, vaultId, session.accountId, id);
  if (!row) return fail(expected ? "changed" : await absentReason(tx, vaultId, id));
  assertExpectedVersion(row, expected);
  if (row.deleted_at != null) fail(expected ? "changed" : "missing");
  const reason = protectedReason(row) ?? deletionUndoReason(row);
  if (reason) fail(reason);
  if (await hasPendingEntryMove(tx, vaultId, id) || await pendingCreditMutation(tx, vaultId, id)) fail("pending");
  return row;
}

function deletionUndoReason(row: Row): EntryCorrectionReason | undefined {
  if (row.stock) return "stock";
  if (row.attachment) return "attachment";
  if (row.cash) return "cash";
}

/** Shared policy and event preparation for the deletion journal. */
export async function stagePrivateEntryDeletions(
  ids: readonly string[],
  record: (tx: SQLiteTx, scope: Omit<DeletionUndoToken, "groupId">, refs: DeletionRef[]) => Promise<void>,
  expected?: Readonly<Record<string, EntryExpectedVersion>>,
): Promise<{ credit_pending: boolean }> {
  const scope = await currentScope();
  const { vaultId, installId, session } = scope;
  return applyForUnchangedLocalSession(session, async () => {
    guard(scope);
    const events: EntryDeletedEvent[] = [];
    const db = await getDb();
    for (const id of ids) {
      const row = await deletableRow(db, scope, id, expected?.[id]);
      events.push(prepareEntryDeleted(row.id, row.relationship_id));
    }
    return applyLocalEventsAtomically(events, {
      guard: () => guard(scope),
      preflight: async (tx) => {
        for (const event of events) {
          const latest = await deletableRow(tx, scope, event.target_id, expected?.[event.target_id]);
          if (latest.relationship_id !== event.relationship_id) fail("changed");
        }
      },
      holdDeletion: (tx) => record(tx, { vaultId, installId, accountId: session.accountId },
        events.map(({ target_id, event_id }) => ({ entryId: target_id, eventId: event_id }))),
      correctionCreditAdmission: (tx) => correctionNeedsCreditAdmission(tx, scope, events),
    });
  });
}

export async function deleteEntryWithUndo(id: string, expected?: EntryExpectedVersion): Promise<DeletionResult> {
  return (await deleteEntriesWithUndo([id], expected && { [id]: expected }))[0];
}

export async function deleteEntriesWithUndo(ids: readonly string[], expected?: Readonly<Record<string, EntryExpectedVersion>>): Promise<DeletionResult[]> {
  if (!ids.length) return [];
  const result = await (await import("./deletion-undo")).begin(ids, expected);
  if (!result.ok) return ids.map(() => result);
  const byEntry = new Map(result.refs.map((ref) => [ref.entryId, ref.eventId]));
  return ids.map((entryId) => ({
    ok: true, undoUntil: result.undoUntil, pending: result.credit_pending, credit_pending: result.credit_pending,
    token: { ...result.token, undoUntil: result.undoUntil, entryId, deletionEventId: byEntry.get(entryId)! },
  }));
}

export async function undoEntryDeletion(token: EntryDeletionUndoToken): Promise<RestorationResult> {
  return (await undoEntryDeletions([token]))[0];
}

export async function undoEntryDeletions(tokens: readonly EntryDeletionUndoToken[]): Promise<RestorationResult[]> {
  if (!tokens.length) return [];
  const first = tokens[0];
  if (tokens.some((token) => token.groupId !== first.groupId || token.vaultId !== first.vaultId ||
    token.installId !== first.installId || token.accountId !== first.accountId))
    return tokens.map(() => blocked("changed"));
  const result = await (await import("./deletion-undo")).undo(first);
  if (!result.ok) return tokens.map(() => result);
  return tokens.map(({ entryId }) => result.entryIds.includes(entryId)
    ? { ok: true, entryId, pending: false, credit_pending: false } : blocked("changed"));
}

export async function readTransferUndo(entryId: string): Promise<TransferUndoState> {
  return (await getEntryCorrectionCapabilities(entryId)).undoTransfer;
}

export async function undoTransfer(transferId: string): Promise<EntryCorrectionResult<{ transferId: string } & EntryMutationState>> {
  try {
    const scope = await currentScope();
    const { vaultId, session } = scope;
    const plan = (tx: SQLiteTx) => permissions(tx, vaultId, session.accountId)
      .then((can) => transferPlan(tx, scope, transferId, can.create));
    const { state, draft, attempt, localOnly } = await withScope(scope, plan);
    if (state.status === "unavailable") return blocked(state.reason);
    if (state.status === "is_undo") return blocked("is_undo");
    if (state.status === "already_undone") return blocked("already_undone");
    if (state.status === "pending") return { ok: true, transferId: state.undoTransferId, pending: true, credit_pending: !!state.credit_pending };
    if (!draft || attempt === undefined || localOnly === undefined) return blocked("changed");
    try {
      const posted = await postTransferUndo(session, vaultId, draft, {
        id: state.undoTransferId,
        originalId: transferId,
        attempt, localOnly,
        preflight: async (tx) => {
          const current = await plan(tx);
          if (current.state.status !== "available" || current.attempt !== attempt || current.localOnly !== localOnly)
            throw new TransferError("changed");
        },
      });
      const latest = (await withScope(scope, plan)).state;
      if (latest.status === "unavailable") return blocked(latest.reason);
      return { ok: true, transferId: posted.transferId, pending: latest.status !== "already_undone", credit_pending: latest.status === "pending" && !!latest.credit_pending };
    } catch (error) {
      if (!(error instanceof TransferError)) throw error;
      const latest = (await withScope(scope, plan)).state;
      if (latest.status === "unavailable") return blocked(latest.reason);
      if (latest.status === "already_undone") return blocked("already_undone");
      if (latest.status === "pending") return { ok: true, transferId: latest.undoTransferId, pending: true, credit_pending: !!latest.credit_pending };
      return blocked(error.code === "credit" ? "credit_limit" : error.code === "access" ? "role" :
        error.code === "invalid" ? "currency_disabled" : error.code);
    }
  } catch (error) {
    return blocked(entryCorrectionReasonFor(error));
  }
}
