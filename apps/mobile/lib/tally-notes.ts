import * as Crypto from "expo-crypto";
import { loadMemberNames } from "./attribution";
import {
  applyForUnchangedLocalSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import {
  getActiveVaultIdSyncMaybe,
  getDb,
  getInstallIdSync,
  getLocalSelfUserIdSync,
  type SQLiteTx,
} from "./db-tx";
import { RoleGateRejectionError } from "./event-log";
import type { TallyNoteAddedEvent, TallyNoteRemovedEvent } from "./events";
import { applyLocalEventsAtomically, AtomicEventRejectionError } from "./projection";
import {
  normalizeTallyNote,
  normalizeTallyNoteNumber,
  readCurrentTallyNoteRole,
  tallyNoteReplacementId,
} from "./tally-note-policy";

export {
  normalizeTallyNote,
  normalizeTallyNoteNumber,
  TALLY_NOTE_MAX_LENGTH,
} from "./tally-note-policy";

export type TallyNote = {
  id: string;
  note: string;
  number: string | null;
  createdAt: number;
  authorAccountId: string | null;
  authorName: string | null;
};

class NoteAlreadyRemoved extends Error {}
class NoteUnavailable extends Error {}

function assertActiveVault(vaultId: string): void {
  if (getActiveVaultIdSyncMaybe() !== vaultId) throw new SessionChangedError();
}

async function activeRelationship(db: SQLiteTx, vaultId: string, personId: string) {
  return db.getFirstAsync<{ id: string }>(
    `SELECT id FROM relationships WHERE vault_id=? AND user_b_id=? AND archived_at IS NULL
      ORDER BY created_at DESC, id LIMIT 1`,
    vaultId,
    personId,
  );
}

export async function listTallyNotes(vaultId: string, personId: string): Promise<TallyNote[]> {
  assertActiveVault(vaultId);
  const session = await captureCurrentSession();
  return applyForUnchangedLocalSession(session, async () => {
    assertActiveVault(vaultId);
    const db = await getDb();
    if (!(await readCurrentTallyNoteRole(db, vaultId, session.accountId))) return [];
    const relationship = await activeRelationship(db, vaultId, personId);
    if (!relationship) return [];
    const rows = await db.getAllAsync<Omit<TallyNote, "authorName">>(
      `SELECT n.id,n.note,n.number_text AS number,n.created_at AS createdAt,
              COALESCE(
                n.author_account_id,
                (SELECT d.account_id FROM vault_device_registry d
                  WHERE d.vault_id=n.vault_id AND d.device_id=n.author_device_id
                  ORDER BY d.removed_at_ms IS NOT NULL,d.added_at_ms DESC LIMIT 1)
              ) AS authorAccountId
         FROM tally_notes n
        WHERE n.vault_id=? AND n.relationship_id=? AND n.removed_at IS NULL
        ORDER BY n.created_at DESC,n.id`,
      vaultId,
      relationship.id,
    );
    const names = rows.length > 0 ? await loadMemberNames(vaultId) : null;
    assertActiveVault(vaultId);
    if (!(await readCurrentTallyNoteRole(db, vaultId, session.accountId))) return [];
    return rows.map((row) => ({
      ...row,
      authorName: row.authorAccountId ? (names?.get(row.authorAccountId) ?? null) : null,
    }));
  });
}

async function writeTallyNote(
  vaultId: string,
  personId: string,
  operation:
    | TallyNoteAddedEvent["payload"]
    | { removeId: string }
    | { removeId: string; replacement: TallyNoteAddedEvent["payload"]; keepNumber: boolean },
  expectedSession?: SessionSnapshot,
): Promise<string | null> {
  assertActiveVault(vaultId);
  const session = expectedSession ?? (await captureCurrentSession());
  return applyForUnchangedLocalSession(session, async () => {
    const deviceId = getInstallIdSync();
    const authorId = getLocalSelfUserIdSync();
    if (!authorId) throw new Error("Tally notes require a local profile");
    const guard = () => {
      assertActiveVault(vaultId);
      if (getInstallIdSync() !== deviceId || getLocalSelfUserIdSync() !== authorId)
        throw new SessionChangedError();
    };
    guard();
    const db = await getDb();
    const relationship = await activeRelationship(db, vaultId, personId);
    if (!relationship) throw new NoteUnavailable("The contact is no longer active in this Kaata");
    const readNote = (tx: SQLiteTx, noteId: string) =>
      tx.getFirstAsync<{ created_at: number; removed_at: number | null; number_text: string | null }>(
        "SELECT created_at,removed_at,number_text FROM tally_notes WHERE vault_id=? AND relationship_id=? AND id=?",
        vaultId,
        relationship.id,
        noteId,
      );
    const eventId = Crypto.randomUUID();
    const base = {
      event_id: eventId,
      vault_id: vaultId,
      relationship_id: relationship.id,
      hlc: { pms: 0, l: 0, did: deviceId },
      device_id: deviceId,
      author_user_id_local_only: authorId,
      actor_account_id: session.accountId,
      payload_schema: 1,
      appended_at: 0,
      server_acked_at: null,
      rejected_at: null,
      origin: "local" as const,
    };
    const event: TallyNoteAddedEvent | TallyNoteRemovedEvent =
      "note" in operation
        ? {
            ...base,
            event_type: "tally_note_added",
            target_id: eventId,
            payload: operation,
          }
        : { ...base, event_type: "tally_note_removed", target_id: operation.removeId, payload: {} };
    let originalTime: number | undefined;
    const events = [event];
    if ("replacement" in operation) {
      const original = await readNote(db, operation.removeId);
      if (!original) throw new NoteUnavailable("The tally note no longer exists on this contact");
      if (original.removed_at !== null) throw new NoteAlreadyRemoved();
      originalTime = original.created_at;
      const replacementId = tallyNoteReplacementId(original.created_at, Crypto.randomUUID());
      const payload = operation.keepNumber && original.number_text !== null
        ? { ...operation.replacement, number: original.number_text }
        : operation.replacement;
      events.push({
        ...base,
        event_id: replacementId,
        target_id: replacementId,
        event_type: "tally_note_added",
        payload,
      });
    }
    const preflight = async (tx: SQLiteTx) => {
      guard();
      if ((await activeRelationship(tx, vaultId, personId))?.id !== relationship.id)
        throw new NoteUnavailable("The contact is no longer active in this Kaata");
      if (event.event_type === "tally_note_removed") {
        const row = await readNote(tx, event.target_id);
        if (!row) throw new NoteUnavailable("The tally note no longer exists on this contact");
        if (row.removed_at !== null) throw new NoteAlreadyRemoved();
        if (originalTime !== undefined && row.created_at !== originalTime)
          throw new SessionChangedError();
      }
    };
    try {
      await applyLocalEventsAtomically(events, { preflight, guard });
    } catch (err) {
      if (err instanceof NoteAlreadyRemoved && !("replacement" in operation)) return null;
      if (err instanceof AtomicEventRejectionError && err.result.role_gate)
        throw new RoleGateRejectionError(err.result.role_gate);
      throw err;
    }
    return events.find((item) => item.event_type === "tally_note_added")?.target_id ?? null;
  });
}

export async function addTallyNote(
  vaultId: string,
  personId: string,
  value: string,
  numberValue?: string,
  expectedSession?: SessionSnapshot,
): Promise<void> {
  const note = normalizeTallyNote(value);
  if (note === null) throw new Error("Invalid tally note");
  const number = normalizeTallyNoteNumber(numberValue ?? "");
  if (number === null) throw new Error("Invalid tally note number");
  await writeTallyNote(
    vaultId,
    personId,
    number === undefined ? { note } : { note, number },
    expectedSession,
  );
}

export async function removeTallyNote(vaultId: string, personId: string, noteId: string): Promise<void> {
  await writeTallyNote(vaultId, personId, { removeId: noteId });
}

export type TallyNoteEditResult =
  | { ok: true; id: string }
  | {
      ok: false;
      reason: "invalid_note" | "invalid_number" | "missing" | "removed" | "forbidden" | "changed" | "unavailable";
    };

/** Uses the two existing events and commits both locally in one transaction. */
export async function editTallyNote(
  vaultId: string,
  personId: string,
  noteId: string,
  value: string,
  numberValue?: string,
  expectedSession?: SessionSnapshot,
): Promise<TallyNoteEditResult> {
  const note = normalizeTallyNote(value);
  if (note === null) return { ok: false, reason: "invalid_note" };
  const number = normalizeTallyNoteNumber(numberValue ?? "");
  if (number === null) return { ok: false, reason: "invalid_number" };
  try {
    const id = await writeTallyNote(vaultId, personId, {
      removeId: noteId,
      replacement: number === undefined ? { note } : { note, number },
      keepNumber: numberValue === undefined,
    }, expectedSession);
    return id ? { ok: true, id } : { ok: false, reason: "unavailable" };
  } catch (error) {
    if (error instanceof NoteUnavailable) return { ok: false, reason: "missing" };
    if (error instanceof NoteAlreadyRemoved) return { ok: false, reason: "removed" };
    if (error instanceof RoleGateRejectionError) return { ok: false, reason: "forbidden" };
    if (error instanceof SessionChangedError) return { ok: false, reason: "changed" };
    return { ok: false, reason: "unavailable" };
  }
}
