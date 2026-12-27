import { randomUUID } from "expo-crypto";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import { emptyRelationshipSql, type LedgerMutationScope } from "./db";
import {
  getActiveVaultIdSyncMaybe,
  getDb,
  getInstallIdSync,
  getLocalSelfUserIdSync,
  isLimitedVault,
  type SQLiteTx,
} from "./db-tx";
import { findPhoneConflictInVault } from "./event-log";
import type { PersonArchivedEvent, PersonPhoneChangedEvent, PersonUnarchivedEvent } from "./events";
import { storedGroupIds } from "./group-memberships";
import { assertNoUnsentHawala, UnsentHawalaError } from "./hawala-queue";
import { restrictedVisibility } from "./limited-access";
import { applyLocalEventsAtomically, AtomicEventRejectionError } from "./projection";
import { readCurrentTallyNoteRole } from "./tally-note-policy";
import { customRoleAllowsAction, readCachedCustomRole } from "./vault-custom-role-policy";
import { canPerformAction } from "./vault-roles";

type ArchiveItem = Readonly<{
  personId: string;
  relationshipId: string;
  archiveEventId: string;
  groupIds: readonly string[];
}>;
type ArchivedPhone = Readonly<{ personId: string; phone: string; clearedBy: string | null }>;
export type EmptyCustomerUndoToken = Readonly<
  LedgerMutationScope & {
    deviceId: string;
    relationships: readonly ArchiveItem[];
    phones: readonly ArchivedPhone[];
  }
>;
export type EmptyCustomerBatchResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      reason:
        | "empty_selection"
        | "missing"
        | "not_empty"
        | "hawala_pending"
        | "forbidden"
        | "changed"
        | "phone_conflict"
        | "unavailable";
      personId?: string;
    };
type Failure = Extract<EmptyCustomerBatchResult<never>, { ok: false }>;
class BatchError extends Error {
  constructor(
    readonly reason: Failure["reason"],
    readonly personId?: string,
  ) {
    super(reason);
  }
}

function refused(error: unknown): Failure {
  if (error instanceof BatchError)
    return { ok: false, reason: error.reason, ...(error.personId && { personId: error.personId }) };
  if (error instanceof SessionChangedError) return { ok: false, reason: "changed" };
  if (error instanceof UnsentHawalaError) return { ok: false, reason: "hawala_pending" };
  if (error instanceof AtomicEventRejectionError && error.result.reason === "role_gate")
    return { ok: false, reason: "forbidden" };
  return { ok: false, reason: "unavailable" };
}

export async function batchContext(scope: LedgerMutationScope, expected?: SessionSnapshot) {
  const session = expected ?? (await captureCurrentSession());
  const deviceId = getInstallIdSync();
  const self = getLocalSelfUserIdSync();
  if (!self) throw new BatchError("unavailable");
  const guard = () => {
    if (
      session.accountId !== scope.accountId ||
      getInstallIdSync() !== deviceId ||
      getLocalSelfUserIdSync() !== self ||
      getActiveVaultIdSyncMaybe() !== scope.vaultId
    )
      throw new BatchError("changed");
    if (isLimitedVault(scope.vaultId)) throw new BatchError("forbidden");
  };
  guard();
  const event = (targetId: string, relationshipId: string | null) => ({
    event_id: randomUUID(),
    vault_id: scope.vaultId,
    target_id: targetId,
    relationship_id: relationshipId,
    hlc: { pms: 0, l: 0, did: deviceId },
    device_id: deviceId,
    author_user_id_local_only: self,
    actor_account_id: session.accountId,
    payload_schema: 1,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local" as const,
  });
  return { session, deviceId, guard, event };
}

async function checkRole(db: SQLiteTx, scope: LedgerMutationScope, phones: boolean) {
  const role = await readCurrentTallyNoteRole(db, scope.vaultId, scope.accountId);
  if (!role || !canPerformAction(role, "person.archive")) throw new BatchError("forbidden");
  const custom =
    role === "owner" ? null : await readCachedCustomRole(db, scope.vaultId, scope.accountId);
  if (
    custom === "unreadable" ||
    restrictedVisibility(custom?.visibility) ||
    !customRoleAllowsAction(custom, "person.archive") ||
    (phones && !customRoleAllowsAction(custom, "person.change_phone"))
  )
    throw new BatchError("forbidden");
}

function selected(db: SQLiteTx, scope: LedgerMutationScope, ids: readonly string[]) {
  return db.getAllAsync<{
    id: string;
    person_id: string;
    phone_e164: string | null;
    group_ids: string | null;
    group_id: string | null;
    empty: number;
    elsewhere: number;
  }>(
    `SELECT r.id,r.user_b_id AS person_id,u.phone_e164,r.group_ids,r.group_id,
       ${emptyRelationshipSql("r")} AS empty,
       EXISTS(SELECT 1 FROM relationships o WHERE o.user_b_id=r.user_b_id
         AND o.archived_at IS NULL AND o.vault_id<>r.vault_id) AS elsewhere
      FROM relationships r JOIN users u ON u.id=r.user_b_id
      WHERE r.vault_id=? AND r.archived_at IS NULL AND u.is_local_self=0
        AND r.user_b_id IN (SELECT value FROM json_each(?)) ORDER BY r.id`,
    scope.vaultId,
    JSON.stringify(ids),
  );
}

/** The selection is all-or-nothing. Any customer with history uses normal removal. */
export async function removeEmptyCustomers(
  input: readonly string[],
  scope: LedgerMutationScope,
  expectedSession?: SessionSnapshot,
): Promise<EmptyCustomerBatchResult<EmptyCustomerUndoToken>> {
  const ids = [...new Set(input)];
  if (!ids.length) return { ok: false, reason: "empty_selection" };
  try {
    const context = await batchContext(scope, expectedSession);
    return await applyForUnchangedLocalSession(context.session, async () => {
      const db = await getDb();
      context.guard();
      await checkRole(db, scope, false);
      const rows = await selected(db, scope, ids);
      const seen = new Set(rows.map((row) => row.person_id));
      const missing = ids.find((id) => !seen.has(id));
      if (missing !== undefined) throw new BatchError("missing", missing);
      for (const row of rows) if (!row.empty) throw new BatchError("not_empty", row.person_id);
      const archives: PersonArchivedEvent[] = rows.map((row) => ({
        ...context.event(row.person_id, row.id),
        event_type: "person_archived",
        payload: {},
      }));
      const phones: ArchivedPhone[] = [];
      const phoneEvents: PersonPhoneChangedEvent[] = [];
      for (const id of ids) {
        const customer = rows.find((row) => row.person_id === id)!;
        const clear = customer.elsewhere
          ? null
          : {
              ...context.event(id, null),
              event_type: "person_phone_changed" as const,
              payload: { phone_e164: null },
            };
        if (clear) phoneEvents.push(clear);
        if (customer.phone_e164)
          phones.push(
            Object.freeze({
              personId: id,
              phone: customer.phone_e164,
              clearedBy: clear?.event_id ?? null,
            }),
          );
      }
      const token = Object.freeze({
        ...scope,
        deviceId: context.deviceId,
        phones: Object.freeze(phones),
        relationships: Object.freeze(
          rows.map((row, index) =>
            Object.freeze({
              personId: row.person_id,
              relationshipId: row.id,
              archiveEventId: archives[index].event_id,
              groupIds: Object.freeze(storedGroupIds(row.group_ids, row.group_id)),
            }),
          ),
        ),
      });
      await applyLocalEventsAtomically([...archives, ...phoneEvents], {
        guard: context.guard,
        preflight: async (tx) => {
          await checkRole(tx, scope, phoneEvents.length > 0);
          const current = await selected(tx, scope, ids);
          for (const row of current) {
            if (!row.empty) throw new BatchError("not_empty", row.person_id);
            await assertNoUnsentHawala(tx, scope.vaultId, row.id);
          }
          if (JSON.stringify(current) !== JSON.stringify(rows)) throw new BatchError("changed");
        },
      });
      return { ok: true, value: token };
    });
  } catch (error) {
    return refused(error);
  }
}

/** Restore only the archive revisions in this token. Group membership remains
 * on the archived relationship and returns with it automatically. */
export async function restoreEmptyCustomers(
  token: EmptyCustomerUndoToken,
  expectedSession?: SessionSnapshot,
): Promise<EmptyCustomerBatchResult<string[]>> {
  if (!token.relationships.length) return { ok: false, reason: "empty_selection" };
  try {
    const context = await batchContext(token, expectedSession);
    if (context.deviceId !== token.deviceId) throw new BatchError("changed");
    const restoring: PersonUnarchivedEvent[] = token.relationships.map((item) => ({
      ...context.event(item.personId, item.relationshipId),
      event_type: "person_unarchived",
      payload: {},
    }));
    const phoneEvents: PersonPhoneChangedEvent[] = token.phones
      .filter((item) => item.clearedBy)
      .map(({ personId, phone }) => ({
        ...context.event(personId, null),
        event_type: "person_phone_changed",
        payload: { phone_e164: phone },
      }));
    await applyForUnchangedLocalSession(context.session, () =>
      applyLocalEventsAtomically([...restoring, ...phoneEvents], {
        guard: context.guard,
        preflight: async (tx) => {
          await checkRole(tx, token, phoneEvents.length > 0);
          for (const item of token.relationships) {
            const archived = await tx.getFirstAsync<{
              group_id: string | null;
              group_ids: string | null;
            }>(
              `SELECT r.group_id,r.group_ids FROM relationships r JOIN event_log e
                ON e.relationship_id=r.id AND e.vault_id=r.vault_id AND e.target_id=r.user_b_id
               WHERE r.vault_id=? AND r.id=? AND r.user_b_id=? AND r.archived_at IS NOT NULL
                AND e.event_id=? AND e.event_type='person_archived' AND e.rejected_at IS NULL
                AND e.device_id=?
                AND json_extract(r.field_hlcs,'$.archived_at.pms')=e.hlc_physical_ms
                AND json_extract(r.field_hlcs,'$.archived_at.l')=e.hlc_logical
                AND json_extract(r.field_hlcs,'$.archived_at.did')=e.hlc_device_id`,
              token.vaultId,
              item.relationshipId,
              item.personId,
              item.archiveEventId,
              token.deviceId,
            );
            if (
              !archived ||
              JSON.stringify(storedGroupIds(archived.group_ids, archived.group_id)) !==
                JSON.stringify(item.groupIds)
            )
              throw new BatchError("changed", item.personId);
          }
          for (const item of token.phones) {
            const current = await tx.getFirstAsync<{
              phone_e164: string | null;
              original_clear: number;
            }>(
              `SELECT u.phone_e164,EXISTS(SELECT 1 FROM event_log e
                  WHERE e.event_id=? AND e.vault_id=? AND e.target_id=u.id
                    AND e.event_type='person_phone_changed' AND e.rejected_at IS NULL
                    AND e.device_id=? AND json_type(e.payload_json,'$.phone_e164')='null'
                    AND json_extract(u.field_hlcs,'$.phone_e164.pms')=e.hlc_physical_ms
                    AND json_extract(u.field_hlcs,'$.phone_e164.l')=e.hlc_logical
                    AND json_extract(u.field_hlcs,'$.phone_e164.did')=e.hlc_device_id) AS original_clear
                FROM users u WHERE u.id=?`,
              item.clearedBy,
              token.vaultId,
              token.deviceId,
              item.personId,
            );
            if (
              !current ||
              (item.clearedBy ? !current.original_clear : current.phone_e164 !== item.phone)
            )
              throw new BatchError("changed", item.personId);
            if (await findPhoneConflictInVault(item.phone, token.vaultId, item.personId, tx))
              throw new BatchError("phone_conflict", item.personId);
          }
        },
      }),
    );
    return { ok: true, value: [...new Set(token.relationships.map((item) => item.personId))] };
  } catch (error) {
    return refused(error);
  }
}
