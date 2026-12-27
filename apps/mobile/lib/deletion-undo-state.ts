import type { SQLiteTx } from "./db-tx";
import type { EntryCorrectionReason } from "./entry-corrections";

export { DELETE_UNDO_WINDOW_MS } from "./entry-correction-model";
const HELD_FROM_PUSH = 8_640_000_000_000_000;
const GROUP_PREFIX = "deletion_undo:";
const REF_PREFIX = "deletion_undo_ref:";
const OPEN_PREFIX = "deletion_undo_open:";
export const RECURRING_UNDO_APPLIED = "recurring_source_refused_applied";
export const RECURRING_UNDO_PENDING = "recurring_source_refused_pending";

export type UndoScope = { vaultId: string; accountId: string | null; installId: string };
export type DeletionUndoToken = Readonly<UndoScope & { groupId: string }>;
export type DeletionRef = { entryId: string; eventId: string };
export type DeletionGroup = UndoScope & {
  groupId: string;
  until: number;
  state: "open" | "final" | "undone";
  kind: "tally" | "transaction";
  refs: DeletionRef[];
  refusal?: EntryCorrectionReason;
  localDraft?: string;
};

export class DeletionUndoError extends Error {
  constructor(readonly reason: EntryCorrectionReason) { super(reason); }
}

const keyFor = (id: string) => GROUP_PREFIX + id;
const refKey = (id: string) => REF_PREFIX + id;

function decode(raw: string): DeletionGroup {
  return JSON.parse(raw) as DeletionGroup;
}

export async function readDeletionGroup(tx: SQLiteTx, id: string): Promise<DeletionGroup | null> {
  const row = await tx.getFirstAsync<{ value: string }>("SELECT value FROM app_meta WHERE key=?", keyFor(id));
  return row ? decode(row.value) : null;
}

export async function readOpenDeletionGroups(tx: SQLiteTx, scope: UndoScope, now: number): Promise<DeletionGroup[]> {
  const rows = await tx.getAllAsync<{ value: string }>(
    `SELECT g.value FROM app_meta o JOIN app_meta g ON g.key=o.value WHERE o.key GLOB 'deletion_undo_open:*'
     AND json_extract(g.value,'$.vaultId')=? AND json_extract(g.value,'$.accountId') IS ?
     AND json_extract(g.value,'$.installId')=? AND json_extract(g.value,'$.until')>?
     ORDER BY json_extract(g.value,'$.until')`, scope.vaultId, scope.accountId, scope.installId, now,
  );
  return rows.map((row) => decode(row.value));
}

export async function putDeletionGroup(tx: SQLiteTx, group: DeletionGroup): Promise<void> {
  await tx.runAsync("INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,?)", keyFor(group.groupId), JSON.stringify(group));
  if (group.state !== "open") await tx.runAsync("DELETE FROM app_meta WHERE key=?", OPEN_PREFIX + group.groupId);
}

export async function insertDeletionGroup(tx: SQLiteTx, group: DeletionGroup): Promise<void> {
  await putDeletionGroup(tx, group);
  await tx.runAsync("INSERT INTO app_meta(key,value) VALUES(?,?)", OPEN_PREFIX + group.groupId, keyFor(group.groupId));
  for (const ref of group.refs)
    await tx.runAsync("INSERT INTO app_meta(key,value) VALUES(?,?)", refKey(ref.eventId), group.groupId);
  if (group.kind === "tally") {
    await tx.runAsync(
      `UPDATE event_log SET next_push_at=? WHERE vault_id=? AND event_id IN (SELECT value FROM json_each(?))`,
      HELD_FROM_PUSH, group.vaultId, JSON.stringify(group.refs.map((ref) => ref.eventId)),
    );
  }
}

const listeners = new Set<() => void>();

export function onDeletionUndoChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function emitDeletionUndoChanged(): void {
  for (const listener of listeners) {
    try { listener(); } catch { /* A subscriber cannot interrupt a committed write. */ }
  }
}

export async function findDeletionForEvent(tx: SQLiteTx, eventId: string): Promise<DeletionGroup | null> {
  const row = await tx.getFirstAsync<{ value: string }>(
    "SELECT g.value FROM app_meta p JOIN app_meta g ON g.key=?||p.value WHERE p.key=?", GROUP_PREFIX, refKey(eventId),
  );
  return row ? decode(row.value) : null;
}

/** Keep the projection state of an unsent Undo when its source is refused. */
export async function suspendRecurringUndo(tx: SQLiteTx, vault: string, entry: string, relationship: string, refusedAt: number) {
  await tx.runAsync(`UPDATE event_log SET
    last_reject_reason=CASE WHEN applied_at IS NULL THEN ? ELSE ? END, applied_at=NULL, rejected_at=?
    WHERE vault_id=? AND target_id=? AND relationship_id=? AND event_type='entry_deleted' AND origin='local'
      AND server_acked_at IS NULL AND rejected_at IS NULL AND tombstone_reason IS NULL AND next_push_at=?
      AND json_extract(payload_json,'$.entry_move_id') IS NULL
      AND EXISTS(SELECT 1 FROM app_meta ref JOIN app_meta g ON g.key=?||ref.value
        WHERE ref.key=?||event_log.event_id AND json_extract(g.value,'$.kind')='tally'
          AND json_extract(g.value,'$.vaultId')=event_log.vault_id AND json_extract(g.value,'$.state')='open')`,
    RECURRING_UNDO_PENDING, RECURRING_UNDO_APPLIED, refusedAt, vault, entry, relationship, HELD_FROM_PUSH, GROUP_PREFIX, REF_PREFIX);
}

/** Rebase only deletions refused solely as dependents of the newly replaced creation. */
export async function resumeRecurringUndo(tx: SQLiteTx, vault: string, entry: string, relationship: string, refusedAt: number, now: number) {
  const rows = await tx.getAllAsync<{ event_id: string; last_reject_reason: string }>(`SELECT event_id,last_reject_reason
    FROM event_log WHERE vault_id=? AND target_id=? AND relationship_id=? AND event_type='entry_deleted' AND origin='local'
      AND server_acked_at IS NULL AND tombstone_reason IS NULL AND rejected_at=? AND last_reject_reason IN (?,?) AND next_push_at=?`,
    vault, entry, relationship, refusedAt, RECURRING_UNDO_APPLIED, RECURRING_UNDO_PENDING, HELD_FROM_PUSH);
  for (const row of rows) {
    const group = await findDeletionForEvent(tx, row.event_id);
    if (!group || group.kind !== "tally" || group.vaultId !== vault || group.state === "undone" || group.refusal ||
      !group.refs.some((ref) => ref.entryId === entry && ref.eventId === row.event_id)) continue;
    const held = group.state === "open" && now < group.until;
    await tx.runAsync("UPDATE event_log SET applied_at=?,rejected_at=NULL,last_reject_reason=NULL,next_push_at=? WHERE event_id=?",
      row.last_reject_reason === RECURRING_UNDO_APPLIED ? now : null, held ? HELD_FROM_PUSH : null, row.event_id);
    await tx.runAsync(`UPDATE credit_admission_intents SET status='pending',reason=NULL
      WHERE vault_id=? AND event_id=? AND status='refused' AND reason='credit_limit_exceeded'`, vault, row.event_id);
  }
}

export async function assertNoOpenDeletionForRelationship(tx: SQLiteTx, vaultId: string | null, relationshipId: string | null): Promise<void> {
  const pending = await tx.getFirstAsync(
    `SELECT 1 FROM event_log e JOIN app_meta ref ON ref.key='deletion_undo_ref:'||e.event_id
      JOIN app_meta g ON g.key='deletion_undo:'||ref.value
      WHERE e.vault_id=? AND e.relationship_id=? AND json_extract(g.value,'$.state')='open'
      AND json_extract(g.value,'$.until')>? LIMIT 1`, vaultId, relationshipId, Date.now(),
  );
  if (pending) throw new DeletionUndoError("pending");
}

export async function finalizeDeletionGroups(tx: SQLiteTx, now: number, vaultId?: string, force = false): Promise<boolean> {
  const rows = await tx.getAllAsync<{ value: string }>(
    `SELECT g.value FROM app_meta o JOIN app_meta g ON g.key=o.value WHERE o.key GLOB 'deletion_undo_open:*'
     AND (? IS NULL OR json_extract(g.value,'$.vaultId')=?) AND (?=1 OR json_extract(g.value,'$.until')<=?)`,
    vaultId ?? null, vaultId ?? null, force ? 1 : 0, now,
  );
  for (const { value } of rows) {
    const group = decode(value);
    await putDeletionGroup(tx, { ...group, state: "final", localDraft: undefined });
    if (group.kind === "tally") {
      await tx.runAsync(
        `UPDATE event_log SET next_push_at=NULL WHERE vault_id=? AND event_id IN (SELECT value FROM json_each(?))
         AND server_acked_at IS NULL AND rejected_at IS NULL`, group.vaultId, JSON.stringify(group.refs.map((ref) => ref.eventId)),
      );
    } else if (group.localDraft) {
      const [ref] = group.refs;
      await tx.runAsync(
        `DELETE FROM book_transactions WHERE vault_id=? AND id=? AND confirmed IS NULL AND sending IS NULL
         AND json_extract(pending,'$.mutation_id')=?`, group.vaultId, ref.entryId, ref.eventId,
      );
    }
  }
  return rows.length > 0;
}
