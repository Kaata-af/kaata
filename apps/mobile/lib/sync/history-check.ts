// One-time check of the cursor inherited from pre-3.2.0. The normal pull
// cursor is independent and never moves backwards. No local IDs leave the
// phone. Only the sequence numbers of missing server records are requested.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { getBackendUrl } from "../api";
import { applyForCurrentSession, type SessionSnapshot } from "../auth";
import { currencyRequestHeaders } from "../currency-sync";
import { getDb, isLimitedVault } from "../db-tx";
import { applyEventMutex } from "../projection";
import { isRecurringTallyId } from "../recurring-tally-conflict";
import type { PulledWireEvent } from "../projection/ingest-row";
import { checkedEvents, historyBatch, historyPostings, insertHistory, keyPattern, type HistoryListing } from "./history-batch";
import { tryHistoryPosting } from "../projection/sweep";
import { ordinarySyncActive } from "./priority";

type Progress = {
  through: number; due: number; buckets?: string[]; after?: number;
  entries?: number; people?: number; events?: number;
};
type Key = HistoryListing;
type Page = {
  vault_id: string;
  through: number;
  digests?: Record<string, string>;
  keys?: Key[];
  has_more?: boolean;
  events?: PulledWireEvent[];
};
const prefix = "history_check_320:";
const bucketPattern = /^[epi][a-f0-9]$/;
const inFlight = new Set<string>();
const day = 86_400_000;
const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Read-only comparisons must not hold the session guard. Expo SQLite can
// expose another transaction's uncommitted rows on the shared connection.
// Never use such a comparison to declare the page complete.
async function compareWhileIdle<T>(read: () => Promise<T>): Promise<T> {
  const writer = applyEventMutex.idleToken;
  if (!writer || ordinarySyncActive()) throw new Error("history_deferred");
  const result = await read();
  if (writer !== applyEventMutex.idleToken || ordinarySyncActive()) throw new Error("history_deferred");
  return result;
}

const recurringEntryKey = (key: string) => key.startsWith("e") && isRecurringTallyId(key.slice(1));

// A snapshot represents creates by projected identity, even for deleted
// entries. Replaying an old create could otherwise undo a later amendment.
// The old log has no server sequence column. The rowid ceilings saved at
// cursor freeze exclude subsequent appends from this optimization. A table
// rebuild can cause extra key pages. Only exact current IDs authorize inserts.
async function mismatches(vault: string, remote: Record<string, string>, state: Progress): Promise<string[]> {
  const db = await getDb();
  const keys = Object.keys(remote);
  if (keys.some((k) => !bucketPattern.test(k) || !/^[0-9a-f]{64}$/.test(remote[k])))
    throw new Error("invalid_history_digest");
  if (!keys.length) return [];
  const local = await db.getAllAsync<{ bucket: string; ids: string }>(
    `SELECT bucket, group_concat(k, ',') AS ids FROM (
       SELECT substr(k,1,2) AS bucket,k FROM (
         SELECT 'e'||lower(id) AS k FROM entries WHERE vault_id=? AND rowid<=?
         UNION ALL SELECT 'p'||lower(id) FROM relationships WHERE vault_id=? AND rowid<=?
         UNION ALL SELECT 'i'||lower(event_id) FROM event_log
           WHERE vault_id=? AND rowid<=? AND server_acked_at IS NOT NULL
           AND (event_type NOT IN ('entry_created','person_added') OR
             (event_type='entry_created' AND (
               json_extract(payload_json,'$.entry_move_id') IS NOT NULL OR
               json_extract(payload_json,'$.transfer_id') IS NOT NULL OR
               json_extract(payload_json,'$.hawala_change_id') IS NOT NULL)))
       ) ORDER BY k
     ) GROUP BY bucket`,
    vault, state.entries ?? Number.MAX_SAFE_INTEGER,
    vault, state.people ?? Number.MAX_SAFE_INTEGER,
    vault, state.events ?? Number.MAX_SAFE_INTEGER,
  );
  const missing = new Set(keys);
  for (const row of local) {
    if (ordinarySyncActive()) throw new Error("history_deferred");
    if (!missing.has(row.bucket)) continue;
    // Older phones could acknowledge the wrong recurring envelope under the
    // right ID. A matching inventory of IDs cannot establish its contents.
    if (bytesToHex(sha256(row.ids)) === remote[row.bucket] &&
      !(row.bucket.startsWith("e") && row.ids.split(",").some(recurringEntryKey)))
      missing.delete(row.bucket);
    await yieldTurn();
  }
  return [...missing];
}

async function absent(vault: string, keys: Key[]) {
  const db = await getDb();
  const found = new Set<string>();
  for (const [kind, table, column] of [
    ["e", "entries", "id"],
    ["p", "relationships", "id"],
    ["i", "event_log", "event_id"],
  ]) {
    const ids = keys.filter((row) => row.key[0] === kind).map((row) => row.key.slice(1));
    if (!ids.length) continue;
    const rows = await db.getAllAsync<{ id: string }>(
      `SELECT ${column} AS id FROM ${table} WHERE vault_id=? AND ${column} IN (${ids.map(() => "?")})`,
      vault,
      ...ids,
    );
    for (const row of rows) found.add(kind + row.id);
  }
  return keys.filter((row) => !found.has(row.key) || recurringEntryKey(row.key));
}

// At most one book, one 512-key page and 100 envelopes per backup sweep.
// Compare-and-set progress so an overlapping sweep cannot rewind a checkpoint.
export async function checkPulledHistory(
  session: SessionSnapshot,
  eligible: string[],
): Promise<void> {
  if (!session.jwt || !session.accountId || !eligible.length || ordinarySyncActive()) return;
  const id = JSON.stringify([session.accountId, session.bindingVersion]);
  if (inFlight.has(id)) return;
  inFlight.add(id);
  try {
    await verify(session, eligible);
  } finally {
    inFlight.delete(id);
  }
}

async function verify(session: SessionSnapshot, eligible: string[]) {
  const apply = <T>(work: () => Promise<T>) => applyForCurrentSession(session, work);
  const db = await getDb();
  const now = Date.now();
  const queue = await apply(() =>
    db.getAllAsync<{ key: string; value: string; cursor: number | null }>(
      `SELECT a.key,a.value,s.last_pulled_server_seq AS cursor FROM app_meta a
       LEFT JOIN sync_state s ON s.vault_id=substr(a.key,${prefix.length + 1})
      WHERE a.key GLOB 'history_check_320:*'
        AND NOT EXISTS (SELECT 1 FROM app_meta hold
          WHERE hold.key='portable_pull:' || s.vault_id OR
            (hold.key='vault_restore:' || s.vault_id AND hold.value='downloading'))
      ORDER BY json_extract(a.value,'$.due')`,
    ),
  );
  const row = queue.find((r) => {
    const vault = r.key.slice(prefix.length);
    const progress: Progress = JSON.parse(r.value);
    if (!progress.through || !r.cursor || progress.through > r.cursor) return false;
    const delay = progress.due - now;
    return (delay <= 0 || delay > 2 * day) && eligible.includes(vault) && !isLimitedVault(vault);
  });
  if (!row) return;
  const vault = row.key.slice(prefix.length);
  const state: Progress = JSON.parse(row.value);
  const { through } = state;
  if (!Number.isSafeInteger(through) || through <= 0) return;
  const base = await getBackendUrl();
  const url = `${base}/v1/sync/history-check?vault_id=${encodeURIComponent(vault)}&through=${through}`;
  const save = async (next: Progress | null) =>
    apply(async () => {
      if (ordinarySyncActive() || applyEventMutex.busy) return false;
      return applyEventMutex.runExclusive(async () => {
        if (next)
          return (await db.runAsync(
            "UPDATE app_meta SET value=? WHERE key=? AND value=?",
            JSON.stringify(next),
            row.key,
            row.value,
          )).changes === 1;
        return (await db.runAsync("DELETE FROM app_meta WHERE key=? AND value=?", row.key, row.value)).changes === 1;
      });
    });
  let retry = 60_000;
  const request = async (params: string): Promise<Page> => {
    const headers = await apply(() => currencyRequestHeaders(db, vault));
    if (ordinarySyncActive()) throw new Error("history_deferred");
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error("history_timeout"));
      }, 20_000);
    });
    try {
      return await Promise.race([timeout, (async () => {
        const res = await fetch(url + "&mode=" + params, {
          headers: { ...headers, Authorization: "Bearer " + session.jwt, "Accept-Encoding": "gzip" },
          signal: abort.signal,
        });
        if ([204, 403, 404, 405, 429, 503].includes(res.status)) {
          retry = Math.round(day * (0.875 + Math.random() * 0.25));
          throw new Error("history_check_deferred");
        }
        if (!res.ok) throw new Error("history_check_unavailable");
        const page: Page = await res.json();
        if (page.vault_id !== vault || page.through !== through)
          throw new Error("invalid_history_scope");
        return page;
      })()]);
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    if (!state.buckets) {
      const { digests } = await request("summary");
      if (!digests || typeof digests !== "object" || Array.isArray(digests))
        throw new Error("invalid_history_summary");
      state.buckets = await compareWhileIdle(() => mismatches(vault, digests, state));
      if (!state.buckets.length) return await save(null);
    }
    const after = state.after ?? 0;
    const { keys, has_more } = await request(
      `keys&after=${after}&buckets=${state.buckets.join(",")}`,
    );
    if (
      !Array.isArray(keys) ||
      keys.length > 512 ||
      typeof has_more !== "boolean" ||
      (has_more && !keys.length)
    )
      throw new Error("invalid_history_page");
    let previous = after;
    for (const item of keys) {
      if (
        !keyPattern.test(item.key) ||
        !state.buckets.includes(item.key.slice(0, 2)) ||
        !Number.isSafeInteger(item.seq) ||
        item.seq <= previous ||
        item.seq > through
      )
        throw new Error("invalid_history_key");
      previous = item.seq;
    }
    const missing = await compareWhileIdle(() => absent(vault, keys));
    const replay: string[][] = [];
    let more = has_more;
    if (missing.length) {
      const { batch, consumed } = historyBatch(missing, through);
      const { events } = await request("events&seqs=" + batch.map((item) => item.seq).join(","));
      const verified = checkedEvents(vault, batch, events);
      for (const posting of historyPostings(verified)) {
        await yieldTurn();
        if (ordinarySyncActive()) return;
        const inserted = await apply(async () => {
          if (ordinarySyncActive()) throw new Error("history_deferred");
          return insertHistory(vault, row.key, row.value, posting);
        });
        if (inserted) replay.push(posting.map((event) => event.event_id));
      }
      if (consumed < missing.length) {
        previous = missing[consumed - 1].seq;
        more = true;
      }
    }
    // Advance only after the whole page is durable. A normal sweep, even
    // after a crash, can now finish any unprocessed postings. Never sweep
    // the book's unrelated backlog under the audit's session guard.
    if (!await save(more ? { ...state, after: previous, due: Date.now() } : null)) return;
    for (const ids of replay) {
      await yieldTurn();
      if (ordinarySyncActive() || !await tryHistoryPosting(vault, ids, apply)) return;
    }
  } catch {
    // A rolling deployment, disconnect or disk error leaves the page resumable.
    // Re-enter the captured session before touching the checkpoint.
    if (!ordinarySyncActive()) await save({ ...state, due: Date.now() + retry });
  }
}
