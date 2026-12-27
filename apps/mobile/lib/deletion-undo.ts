import { randomUUID } from "expo-crypto";
import { AppState } from "react-native";
import { applyForUnchangedLocalSession, captureCurrentSession } from "./auth";
import { revertRefusedClerkTally } from "./credit-admission";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getDb, getInstallIdSync, withIsolatedLedgerWrite } from "./db-tx";
import {
  DELETE_UNDO_WINDOW_MS, DeletionUndoError, emitDeletionUndoChanged, finalizeDeletionGroups, insertDeletionGroup,
  onDeletionUndoChanged, putDeletionGroup, readDeletionGroup, readOpenDeletionGroups,
  RECURRING_UNDO_APPLIED, RECURRING_UNDO_PENDING,
  type DeletionGroup, type DeletionRef, type DeletionUndoToken, type UndoScope,
} from "./deletion-undo-state";
import { entryCorrectionReasonFor, stagePrivateEntryDeletions, type EntryCorrectionReason, type EntryCorrectionResult } from "./entry-corrections";
import type { EntryExpectedVersion, EntryMutationState } from "./entry-correction-model";
import { emitLedgerApplied, onLedgerApplied } from "./ledger-events";
import { applyEventMutex } from "./projection";
import { markBackupChange, stageTransactionDeletion } from "./transaction-store";
import type { BookTransaction } from "./transaction-model";
import type { SQLiteTx } from "./db-tx";

export type { DeletionUndoToken } from "./deletion-undo-state";
export type DeletionUndoStatus =
  | { status: "open"; until: number }
  | { status: "final" | "undone" }
  | { status: "refused"; reason: EntryCorrectionReason };
export type BeginDeletionUndoResult = EntryCorrectionResult<{
  token: DeletionUndoToken; undoUntil: number; refs: readonly DeletionRef[];
} & EntryMutationState>;
export type DeletionUndoTarget =
  | string
  | readonly string[]
  | { kind: "transaction"; id: string; expected?: BookTransaction };

const fail = (reason: EntryCorrectionReason) => ({ ok: false as const, reason });

function sameScope(token: DeletionUndoToken, group: DeletionGroup): boolean {
  return group.vaultId === token.vaultId && group.installId === token.installId && group.accountId === token.accountId;
}

function isActive(token: UndoScope): boolean {
  return token.vaultId === getActiveVaultIdSyncMaybe() && isTokenOwner(token);
}

function isTokenOwner(token: UndoScope): boolean {
  return token.installId === getInstallIdSync() && token.accountId === getAccountIdSync();
}

export function subscribe(listener: () => void): () => void {
  const stopStatus = onDeletionUndoChanged(listener);
  const stopLedger = onLedgerApplied(listener);
  return () => { stopStatus(); stopLedger(); };
}

export async function readOpenDeletions(): Promise<EntryCorrectionResult<{
  deletions: { token: DeletionUndoToken; undoUntil: number; kind: "tally" | "transaction"; refs: readonly DeletionRef[] }[];
}>> {
  try {
    return await applyEventMutex.runExclusive(async () => {
      const vaultId = getActiveVaultIdSyncMaybe();
      if (!vaultId) return fail("changed");
      const scope = { vaultId, accountId: getAccountIdSync(), installId: getInstallIdSync() };
      const groups = await readOpenDeletionGroups(await getDb(), scope, Date.now());
      if (!isActive(scope)) return fail("changed");
      return { ok: true, deletions: groups.map(({ groupId, refs, kind, until }) => ({
        token: { ...scope, groupId }, undoUntil: until, kind, refs,
      })) };
    });
  } catch (error) { return fail(entryCorrectionReasonFor(error)); }
}

/** Used by backup and session boundaries. Hold the barrier through a file copy
 * so the copy cannot capture a new Undo window between release and snapshot. */
export async function withFinalizedDeletions<T>(work: () => Promise<T>): Promise<T> {
  let changed = false;
  try {
    return await applyEventMutex.runExclusive(async () => {
      await withIsolatedLedgerWrite(async (tx) => { changed = await finalizeDeletionGroups(tx, Date.now(), undefined, true); });
      return work();
    });
  } finally {
    if (changed) emitDeletionUndoChanged();
  }
}

async function release(vaultId: string, force: boolean): Promise<void> {
  let changed = false;
  await applyEventMutex.runExclusive(() => withIsolatedLedgerWrite(async (tx) => {
    changed = await finalizeDeletionGroups(tx, Date.now(), vaultId, force);
  }));
  if (changed) {
    emitDeletionUndoChanged();
    emitLedgerApplied(vaultId, "local");
  }
}

export function finalizeDeletionUndoForVault(vaultId: string): Promise<void> {
  return release(vaultId, true);
}

const unwatch = new Map<string, () => void>();

export function clearDeletionUndoTimers(): void {
  for (const stop of unwatch.values()) stop();
}

function watchWindow(group: DeletionGroup): void {
  const { vaultId, until } = group;
  const advance = (force: boolean) => {
    void release(vaultId, force).then(() => {
      if (group.kind === "transaction")
        void import("./transaction-sync").then(({ flushTransactions }) => flushTransactions(vaultId)).catch(() => {});
    }).catch(() => { /* Next push or startup will release. */ });
  };
  let appState: ReturnType<typeof AppState.addEventListener> | undefined;
  const stop = () => {
    clearTimeout(timer);
    appState?.remove();
    unwatch.delete(group.groupId);
  };
  const timer = setTimeout(() => {
    stop();
    advance(false);
  }, Math.max(0, until - Date.now()) + 1);
  appState = AppState?.addEventListener?.("change", (state) => {
    if (state !== "background") return;
    stop();
    advance(true);
  });
  unwatch.set(group.groupId, stop);
  if (AppState?.currentState === "background") {
    stop();
    advance(true);
  }
}

function notifyTransactionChange(vaultId: string): void {
  void import("./transaction-sync").then(({ notifyTransactions }) => notifyTransactions(vaultId)).catch(() => {});
}

/** Applies an all-or-nothing local deletion with a single shared window.
 * The held events have no LAN sequence and cannot enter the HTTPS outbox. */
export async function begin(
  target: DeletionUndoTarget, expected?: Readonly<Record<string, EntryExpectedVersion>>,
): Promise<BeginDeletionUndoResult> {
  const transaction = typeof target === "object" && "kind" in target ? target : null;
  const targets = [...new Set(typeof target === "string" ? [target] : "kind" in target ? [target.id] : target)];
  if (!targets.length || targets.some((id) => !id)) return fail("invalid");
  try {
    const groupId = randomUUID();
    let group!: DeletionGroup;
    let credit_pending = false;
    const record = async (tx: SQLiteTx, scope: Omit<DeletionUndoToken, "groupId">, refs: DeletionRef[], localDraft?: string) => {
      group = { ...scope, groupId, refs, kind: transaction ? "transaction" : "tally", localDraft,
        until: Date.now() + DELETE_UNDO_WINDOW_MS, state: "open" };
      await insertDeletionGroup(tx, group);
    };
    if (transaction) {
      const vaultId = getActiveVaultIdSyncMaybe();
      if (!vaultId) return fail("changed");
      const session = await captureCurrentSession();
      const scope = { vaultId, accountId: session.accountId, installId: getInstallIdSync() };
      await stageTransactionDeletion(
        session, vaultId, transaction.id,
        (tx, eventId, localDraft) => record(tx, scope, [{ entryId: transaction.id, eventId }], localDraft),
        transaction.expected,
      );
      emitLedgerApplied(vaultId, "local");
      notifyTransactionChange(vaultId);
    } else {
      ({ credit_pending } = await stagePrivateEntryDeletions(targets, record, expected));
    }
    watchWindow(group);
    emitDeletionUndoChanged();
    const { vaultId, accountId, installId, refs, until } = group;
    return { ok: true, token: { groupId, vaultId, accountId, installId }, refs, undoUntil: until, pending: credit_pending, credit_pending };
  } catch (error) {
    return fail(error instanceof DeletionUndoError ? error.reason : entryCorrectionReasonFor(error));
  }
}

export function deletionRefusalReason(reason: string | null): EntryCorrectionReason {
  switch (reason) {
    case RECURRING_UNDO_APPLIED:
    case RECURRING_UNDO_PENDING:
    case "credit_limit_exceeded": return "credit_limit";
    case "insufficient_role": return "role";
    case "shared_tally_required": return "shared";
    case "transfer_immutable": return "transfer";
    case "bill_required": return "bill";
    default: return "refused";
  }
}

export async function read(token: DeletionUndoToken): Promise<DeletionUndoStatus> {
  try {
    return await applyEventMutex.runExclusive(async () => {
      const db = await getDb();
      const group = await readDeletionGroup(db, token.groupId);
      if (!isTokenOwner(token) || !group || !sameScope(token, group)) return { status: "refused", reason: "changed" };
      if (group.state === "undone") return { status: "undone" };
      if (group.refusal) return { status: "refused", reason: group.refusal };
      const open = group.state === "open" && isActive(token) && Date.now() < group.until;
      const refused = await db.getFirstAsync<{ last_reject_reason: string | null }>(
        `SELECT last_reject_reason FROM event_log WHERE rejected_at IS NOT NULL AND vault_id=?
         AND event_id IN (SELECT value FROM json_each(?))
         AND (?=0 OR COALESCE(last_reject_reason,'') NOT IN (?,?)) LIMIT 1`,
        token.vaultId, JSON.stringify(group.refs.map((ref) => ref.eventId)), open ? 1 : 0, RECURRING_UNDO_APPLIED, RECURRING_UNDO_PENDING,
      );
      if (refused) return { status: "refused", reason: deletionRefusalReason(refused.last_reject_reason) };
      return open ? { status: "open", until: group.until } : { status: "final" };
    });
  } catch (error) {
    return { status: "refused", reason: entryCorrectionReasonFor(error) };
  }
}

export async function undo(token: DeletionUndoToken): Promise<EntryCorrectionResult<{ entryIds: string[] } & EntryMutationState>> {
  try {
    if (!isActive(token)) return fail("changed");
    const session = await captureCurrentSession();
    let transaction = false;
    const result = await applyForUnchangedLocalSession(session, () => applyEventMutex.runExclusive(async () => {
      let outcome: EntryCorrectionResult<{ entryIds: string[] } & EntryMutationState> = fail("changed");
      await withIsolatedLedgerWrite(async (tx) => {
        const group = await readDeletionGroup(tx, token.groupId);
        if (!isActive(token) || !group || !sameScope(token, group)) return;
        if (group.state === "undone") { outcome = fail("already_undone"); return; }
        if (group.refusal) { outcome = fail(group.refusal); return; }
        const now = Date.now();
        if (group.state !== "open" || now >= group.until) { outcome = fail("too_late"); return; }
        if (group.kind === "transaction") {
          const [ref] = group.refs;
          const result = await tx.runAsync(
            `UPDATE book_transactions SET pending=?,account_id=CASE WHEN ? IS NULL THEN '' ELSE account_id END
             WHERE vault_id=? AND id=? AND sending IS NULL AND json_extract(pending,'$.mutation_id')=?`,
            group.localDraft ?? null, group.localDraft ?? null, group.vaultId, ref.entryId, ref.eventId,
          );
          // A newer real server deletion wins even when Undo removes our intent.
          if (!result.changes && !(await tx.getFirstAsync(
            `SELECT 1 FROM book_transactions WHERE vault_id=? AND id=? AND pending IS NULL AND json_extract(confirmed,'$.deleted')=1`,
            group.vaultId, ref.entryId,
          ))) return;
          await markBackupChange(tx);
          transaction = true;
        } else for (const ref of group.refs) {
          const event = await tx.getFirstAsync<{ server_acked_at: number | null; rejected_at: number | null; applied_at: number | null }>(
            "SELECT server_acked_at,rejected_at,applied_at FROM event_log WHERE vault_id=? AND event_id=? AND target_id=?",
            token.vaultId, ref.eventId, ref.entryId,
          );
          if (!event || event.server_acked_at != null) throw new Error("Held deletion already left the device");
          // An independently refused creation retains its own refusal. For all
          // other rows, replay preserves any intervening independent mutations.
          if (event.applied_at != null && event.rejected_at == null &&
            !(await revertRefusedClerkTally(tx, ref.eventId, "local_delete_undone", now, true)))
            throw new Error("Missing deletion undo evidence");
          await tx.runAsync("DELETE FROM credit_admission_intents WHERE event_id=?", ref.eventId);
          await tx.runAsync("DELETE FROM credit_mutation_baselines WHERE event_id=?", ref.eventId);
          await tx.runAsync("DELETE FROM event_log WHERE event_id=?", ref.eventId);
        }
        if (!isActive(token)) throw new Error("Deletion scope changed");
        await putDeletionGroup(tx, { ...group, state: "undone", localDraft: undefined });
        outcome = { ok: true, entryIds: group.refs.map((ref) => ref.entryId), pending: false, credit_pending: false };
      });
      return outcome;
    }));
    if (result.ok) {
      unwatch.get(token.groupId)?.();
      emitLedgerApplied(token.vaultId, "local");
      if (transaction) notifyTransactionChange(token.vaultId);
    }
    return result;
  } catch (error) {
    return fail(entryCorrectionReasonFor(error));
  }
}
