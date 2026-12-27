import type { LedgerEvent } from "../events";
import { validEntryMovePair } from "../entry-move-pair";
import { getDb } from "../db-tx";
import { applyEventMutex } from "../projection";
import { stageRecurringTallyPull } from "../recurring-tally-conflict";
import {
  ingestRowInTx, isIngestableEvent, mapPulledWireToEvent, type PulledWireEvent,
} from "../projection/ingest-row";

export type HistoryKey = { key: string; seq: number };
export type HistoryListing = HistoryKey & { group?: HistoryKey[] };
export const keyPattern = /^[epi][0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function groupOf(e: LedgerEvent) {
  if (e.event_type !== "entry_created" && e.event_type !== "entry_deleted") return;
  const p = e.payload;
  if (p.entry_move_id) return "m" + p.entry_move_id;
  if (e.event_type !== "entry_created") return;
  if (e.payload.transfer_id) return "t" + e.payload.transfer_id;
  if (e.payload.hawala_change_id) return "h" + e.payload.hawala_change_id;
}

// Mirrors historyKeys on the server. A projection key also binds the
// actual payload destination used by the SQLite applier.
function canonicalKey(e: LedgerEvent) {
  if (e.event_type === "entry_created") {
    if (e.payload.entry_id !== e.target_id || e.payload.relationship_id !== e.relationship_id)
      throw new Error("history_target_mismatch");
    if (!groupOf(e) && keyPattern.test("e" + e.target_id)) return "e" + e.target_id;
  }
  if (e.event_type === "person_added" && e.relationship_id) {
    if (!e.payload.user_id || e.payload.user_id !== e.target_id) throw new Error("history_target_mismatch");
    return "p" + e.relationship_id;
  }
  return "i" + e.event_id;
}

// Page boundaries and bucket splits never split a posting. A group in
// the index includes this key, even if another leg is already on disk.
export function historyBatch(missing: HistoryListing[], through: number) {
  const items = new Map<number, HistoryListing>();
  let consumed = 0;
  for (const row of missing) {
    const members = row.group ?? [row];
    if (!Array.isArray(members) || !members.length || members.length > 4 ||
      !members.some((m) => m.key === row.key && m.seq === row.seq))
      throw new Error("invalid_history_group");
    if (items.size + members.filter((m) => !items.has(m.seq)).length > 100) break;
    for (const member of members) {
      const known = items.get(member.seq);
      if (!keyPattern.test(member.key) || !Number.isSafeInteger(member.seq) ||
        member.seq < 1 || member.seq > through || (known && known.key !== member.key) ||
        (row.group && member.key[0] !== "i")) throw new Error("invalid_history_member");
      if (row.group && member.seq !== members[0].seq + members.indexOf(member))
        throw new Error("invalid_history_member");
      items.set(member.seq, { key: member.key, seq: member.seq, group: row.group ?? known?.group });
    }
    consumed++;
  }
  return { batch: [...items.values()].sort((a, b) => a.seq - b.seq), consumed };
}

export function checkedEvents(vault: string, batch: HistoryListing[], wire?: PulledWireEvent[]) {
  if (!Array.isArray(wire) || wire.length !== batch.length) throw new Error("history_changed");
  const groups = new Map<string, LedgerEvent[]>();
  const groupBySeq = new Map<number, string>();
  const ids = new Set<string>();
  const events = wire.map((w, i) => {
    const e = mapPulledWireToEvent(w, vault);
    if (w.server_seq !== batch[i].seq || !isIngestableEvent(e) ||
      canonicalKey(e) !== batch[i].key || ids.has(e.event_id)) throw new Error("history_changed");
    ids.add(e.event_id);
    const group = groupOf(e);
    if (group) {
      groupBySeq.set(batch[i].seq, group);
      const members = groups.get(group) ?? [];
      members.push(e);
      groups.set(group, members);
    }
    return e;
  });
  for (const { group } of batch) {
    if (!group) continue;
    const members = groups.get(groupBySeq.get(group[0].seq) ?? "");
    if (members?.length !== group.length || members.some((e, i) => "i" + e.event_id !== group[i].key))
      throw new Error("history_group_mismatch");
  }
  for (const [key, members] of groups) {
    const [first, second] = members;
    const count = members.length;
    if (new Set(members.map((m) => m.target_id)).size !== count ||
      members.some((m) => m.device_id !== first.device_id)) throw new Error("invalid_history_group");
    if (key[0] === "m") {
      if (count !== 2 || !(validEntryMovePair(first, second) || validEntryMovePair(second, first)))
        throw new Error("incomplete_history_move");
    } else if (key[0] === "t") {
      if (count !== 2 || first.event_type !== "entry_created" || second.event_type !== "entry_created" ||
        !first.payload.transfer_side || !second.payload.transfer_side ||
        first.payload.transfer_side === second.payload.transfer_side)
        throw new Error("incomplete_history_transfer");
    } else if (first.event_type !== "entry_created" || !first.payload.hawala_id || count > 4 ||
      members.some((m) => m.event_type !== "entry_created" ||
        m.payload.hawala_id !== first.payload.hawala_id || m.payload.hawala_change_count !== count))
      throw new Error("incomplete_history_hawala");
  }
  return events;
}

// The batch is verified in full before the first write. Release the session
// and writer between independent postings, never between signed siblings.
export function historyPostings(events: LedgerEvent[]): LedgerEvent[][] {
  const postings = new Map<string, LedgerEvent[]>();
  for (const event of events) {
    const key = groupOf(event) ?? "i" + event.event_id;
    const members = postings.get(key) ?? [];
    members.push(event);
    postings.set(key, members);
  }
  return [...postings.values()];
}

// Audits are insert-only for ordinary history. An authenticated recurring
// collision is staged for the same verified repair as an ordinary pull.
// Atomically store one complete posting or none, including on a disk error.
export async function insertHistory(vault: string, key: string, checkpoint: string, events: LedgerEvent[]) {
  const db = await getDb();
  const now = Date.now();
  let inserted = false;
  if (applyEventMutex.busy) throw new Error("history_deferred");
  await applyEventMutex.runExclusive(() => db.withTransactionAsync(async () => {
    if (!await db.getFirstAsync(
      `SELECT 1 FROM app_meta WHERE key=? AND value=?
       AND NOT EXISTS (SELECT 1 FROM app_meta WHERE key=? OR (key=? AND value='downloading'))`,
      key, checkpoint, "portable_pull:" + vault, "vault_restore:" + vault,
    )) throw new Error("history_deferred");
    for (const e of events) {
      const existing = await db.getFirstAsync<{
        vault_id: string; applied_at: number | null; server_acked_at: number | null;
        rejected_at: number | null; tombstone_reason: string | null;
      }>("SELECT vault_id,applied_at,server_acked_at,rejected_at,tombstone_reason FROM event_log WHERE event_id=?", e.event_id);
      if (existing) {
        if (existing.vault_id !== vault || (groupOf(e) && (existing.rejected_at != null ||
            existing.tombstone_reason != null || existing.server_acked_at == null || existing.applied_at != null)))
          throw new Error("history_conflict");
        if (await stageRecurringTallyPull(db, e, now)) inserted = true;
        continue;
      }
      if (e.event_type === "entry_created") {
        const projected = await db.getFirstAsync<{ vault_id: string; relationship_id: string }>(
          "SELECT vault_id,relationship_id FROM entries WHERE id=?", e.payload.entry_id);
        if (projected && (projected.vault_id !== vault || projected.relationship_id !== e.relationship_id))
          throw new Error("history_entry_conflict");
        if (projected && !groupOf(e)) continue;
      }
      if (e.event_type === "person_added" &&
          await db.getFirstAsync("SELECT 1 FROM relationships WHERE id=?", e.relationship_id)) continue;
      if (e.event_type === "entry_deleted") {
        const original = await db.getFirstAsync<{ updated_at: number; is_deleted: number }>(
          "SELECT updated_at,is_deleted FROM entries WHERE vault_id=? AND id=?", vault, e.target_id);
        if (!groupOf(e) && original?.is_deleted) continue;
        if (original && !original.is_deleted && original.updated_at > e.hlc.pms)
          throw new Error("history_newer_entry");
      }
      if (!await ingestRowInTx(db, e, now, now)) throw new Error("history_not_stored");
      inserted = true;
      // A delayed sweep (including after a crash) must know that an audit
      // has no authority to overwrite a newer projection or displace an edit.
      if (e.event_type === "entry_created" || e.event_type === "entry_amended" ||
        e.event_type === "entry_deleted" || e.event_type === "person_added")
        await db.runAsync("INSERT OR IGNORE INTO app_meta(key,value) VALUES(?,'1')", "history_add:" + e.event_id);
    }
  }));
  return inserted;
}
