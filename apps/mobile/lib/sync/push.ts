// Push the local outbox to the server. Reads queued event_log rows for the
// requested vault in bounded batches, posts them to /v1/sync/push, and on response:
//
//   accepted[]   → stamp server_acked_at = Date.now() on those rows
//   duplicates[] → same as accepted (the server already has them; our local
//                  flag is wrong and we're correcting it)
//   rejected[]   → depends on the reason: retryable reasons (seq_conflict,
//                  future_hlc) and user-ledger events stay unacked for retry
//                  with per-event bookkeeping (push_attempts /
//                  last_reject_reason / next_push_at backoff, migration 022);
//                  only non-user events with a permanent reason get
//                  rejected_at = Date.now() plus a projection_conflicts row
//
// pushEvents is called independently of pull: the scheduler's per-tick syncOnce
// runs push even when pull failed, and every local write fires an immediate
// pull-free pushVaultNow. The ack write-transaction therefore holds applyEventMutex
// (see below) to serialize against concurrent applyEvent / pull tx on the single
// shared SQLite connection.

import { getBackendUrl } from "../api";
import {
  currencyRequestHeaders,
  ensureCurrencySyncSupported,
  supportsPersonDefaultCurrencySync,
  supportsPersonNotesSync,
  supportsEntryCurrencyEditSync,
  supportsTallyNoteNumbersSync,
  supportsTallyNotesSync,
} from "../currency-sync";
import { getSessionJWT } from "../auth";
import { getAppMeta, setAppMeta } from "../db";
import { getDb, getInstallIdSync, getSessionAccountIdSync, isLimitedVault, withIsolatedLedgerWrite, type SQLiteTx } from "../db-tx";
import { isTallyNoteEventType, isUserLedgerEventType } from "../events";
import { keepRecordAgainMedia, recordAgainStockKey, revertEntryMove } from "../entry-move-pair";
import { refuseDependentTransferUndo, transferOriginalConfirmed } from "../transfer-undo-outbox";
import { applyEventMutex } from "../projection";
import { notifyProjectionConflictsChanged } from "../projection-conflicts";
import { emitLedgerApplied } from "../ledger-events";
import { markPushDone } from "./cursor";
import { withSyncPriority } from "./priority";
import { pushFailureMessage } from "./push-error";
import { markSelfMembershipRevoked, markVaultArchivedFromServer } from "./pull";
import {
  PermissionRejectedError,
  SessionExpiredError,
  SyncTimeoutError,
  SyncTransientError,
  VaultNotRegisteredError,
} from "./errors";

const PUSH_TIMEOUT_MS = 20_000; // See PULL_TIMEOUT_MS.
// Max events per push request. The backend caps decompressed body at 16 MiB;
// the average event payload is well under 1 KiB so 500 is a safe ceiling.
const MAX_BATCH_SIZE = 500;
// Drain a backlog promptly without holding a busy vault's sync cycle forever.
const MAX_BATCHES_PER_PUSH = 3;
const TALLY_NOTE_HAS_NUMBER_SQL = `CASE
  WHEN event_type = 'tally_note_added' AND json_valid(payload_json)
  THEN json_type(payload_json, '$.number') IS NOT NULL
  ELSE 0 END`;

// Exponential backoff for rows the server keeps rejecting with a
// permanent-looking reason (insufficient_role / unauthored_pre_binding /
// unhandled): 30s, 1m, 2m, … capped at 1h. The row stays unacked — never
// rejected_at for user-ledger events (see the dd5c31f comments in the
// rejected loop) — but stops hot-looping through the HLC-ascending batch.
// Without this, ≥MAX_BATCH_SIZE stuck rows (by construction the OLDEST
// HLCs) fill the whole batch every cycle and starve every newer event,
// including the account_bound whose commit would cure the
// unauthored_pre_binding rejections in the first place.
const REJECT_BACKOFF_BASE_MS = 30_000;
const REJECT_BACKOFF_CAP_MS = 60 * 60_000;

function rejectBackoffMs(attempts: number): number {
  // 2 ** large is Infinity; Math.min clamps it to the cap.
  return Math.min(REJECT_BACKOFF_CAP_MS, REJECT_BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
}

type EventRow = {
  event_id: string;
  event_type: string;
  vault_id: string | null;
  target_id: string;
  relationship_id: string | null;
  hlc_physical_ms: number;
  hlc_logical: number;
  hlc_device_id: string;
  device_id: string;
  author_user_id_local_only: string;
  actor_account_id: string | null;
  payload_json: string;
  payload_schema: number;
  appended_at: number;
  author_seq: number | null;
  event_sig_b64: string | null;
  signer_device_pubkey: string | null;
  push_attempts: number;
  has_tally_note_number: 0 | 1;
};

type WireEvent = {
  event_id: string;
  event_type: string;
  schema_version: number;
  target_id: string | null;
  relationship_id: string | null;
  hlc: { physical_ms: number; logical: number; device_id: string };
  actor_account_id: string | null;
  payload: unknown;
  // Sync v2 M1: per-author sequence (migration 018). Optional on the wire —
  // legacy mesh-ingested rows may not carry one.
  author_seq?: number;
  // M2 (review P0): the Ed25519 envelope signature MUST cross the HTTPS
  // channel. Without it, server-synced replicas store membership events
  // with NULL signatures — the chain verifier (lib/trust) refuses them
  // (missing_signature), the role-gate quarantines them (unsigned_event),
  // and HTTPS-only members can never verify the chain or honor a removal.
  event_sig_b64?: string | null;
  signer_device_pubkey?: string | null;
};

function sameSubmittedEnvelope(current: EventRow, sent: EventRow): boolean {
  if (current.event_sig_b64 !== sent.event_sig_b64 || current.signer_device_pubkey !== sent.signer_device_pubkey) return false;
  if (sent.event_sig_b64 != null) return true;
  // Legacy unsigned rows still need identity matching. Sequence and retry
  // metadata can change while the request is on the wire.
  return current.event_type === sent.event_type && current.device_id === sent.device_id &&
    current.target_id === sent.target_id && current.relationship_id === sent.relationship_id &&
    current.payload_schema === sent.payload_schema && current.payload_json === sent.payload_json &&
    current.actor_account_id === sent.actor_account_id && current.hlc_physical_ms === sent.hlc_physical_ms &&
    current.hlc_logical === sent.hlc_logical && current.hlc_device_id === sent.hlc_device_id;
}

async function readReturnedRows(db: SQLiteTx, vaultId: string, ids: readonly string[]) {
  return db.getAllAsync<EventRow & { server_acked_at: number | null }>(
    "SELECT * FROM event_log WHERE vault_id=? AND event_id IN (SELECT value FROM json_each(?))", vaultId, JSON.stringify(ids),
  );
}

type PushResponse = {
  accepted: Array<{ event_id: string; server_seq: number }>;
  duplicates: string[];
  rejected: Array<{
    event_id: string;
    reason: string;
    current_role?: string;
    required_role?: string;
    conflict_code?: string;
  }>;
  vault_server_seq_high: number;
};

function transferId(row: EventRow): string | undefined {
  if (row.event_type !== "entry_created" || !row.payload_json.includes('"transfer_id"')) return;
  const payload = safeParseJSON(row.payload_json) as { transfer_id?: string } | null;
  return payload?.transfer_id;
}

function outboxMoveId(row: EventRow): string | undefined {
  if (row.event_type !== "entry_created" && row.event_type !== "entry_deleted") return;
  if (!row.payload_json.includes('"entry_move_id"')) return;
  return (safeParseJSON(row.payload_json) as { entry_move_id?: string } | null)?.entry_move_id;
}

// Never acknowledge or reject one leg on a partial, unrelated or mixed response.
function checkTransferResponse(rows: EventRow[], result: PushResponse) {
  const ids = new Set(rows.map((row) => row.event_id));
  const confirmed = [
    ...(result.accepted ?? []).map((row) => row.event_id),
    ...(result.duplicates ?? []),
  ];
  const refused = result.rejected ?? [];
  const seen = [...confirmed, ...refused.map((row) => row.event_id)];
  if (
    seen.length !== 2 ||
    new Set(seen).size !== 2 ||
    !seen.every((id) => ids.has(id)) ||
    (refused.length &&
      (confirmed.length || !refused[0].reason || refused[0].reason !== refused[1].reason))
  )
    throw new Error("Incomplete transfer response");
}

export type PushResult = {
  pushed: number;
  duplicates: number;
  rejected: number;
};

const pushing = new Map<string, number>();
export function pushingBook(vault: string) { return pushing.has(vault); }
export function pushEvents(vaultId: string): Promise<PushResult> {
  pushing.set(vaultId, (pushing.get(vaultId) ?? 0) + 1);
  return withSyncPriority(() => pushWithPriority(vaultId)).finally(() => {
    const left = (pushing.get(vaultId) ?? 1) - 1;
    if (left) pushing.set(vaultId, left);
    else pushing.delete(vaultId);
  });
}

async function pushWithPriority(vaultId: string): Promise<PushResult> {
  const jwt = await getSessionJWT();
  const totals = { pushed: 0, duplicates: 0, rejected: 0 };
  if (!jwt || isLimitedVault(vaultId)) return totals;
  for (let i = 0; i < MAX_BATCHES_PER_PUSH; i++) {
    // A fresh sign-in or token rotation leaves the next batch for its own cycle.
    if (i > 0 && (await getSessionJWT()) !== jwt) break;
    const batch = await pushBatch(vaultId, jwt);
    totals.pushed += batch.pushed;
    totals.duplicates += batch.duplicates;
    totals.rejected += batch.rejected;
    if (!batch.continueDrain) break;
  }
  return totals;
}

async function pushBatch(
  vaultId: string,
  jwt: string,
): Promise<PushResult & { continueDrain?: boolean }> {
  const db = await getDb();
  const accountId = getSessionAccountIdSync();
  // Pin the version before selecting signed work. A seed racing capability
  // checks must never put a newer version on an already selected batch.
  const currencyHeaders = await applyEventMutex.runExclusive(() => currencyRequestHeaders(db, vaultId));

  // expo-sqlite shares this connection with local transactions. Read only
  // after an atomic ownership handover commits, never its promotion half.
  // Release the barrier before any HTTP request or acknowledgement write.
  const readRows = (exclusions: readonly string[] = []) =>
    applyEventMutex.runExclusive(async () => {
      const { finalizeDeletionGroups } = await import("../deletion-undo-state");
      await db.withTransactionAsync(async () => { await finalizeDeletionGroups(db, Date.now(), vaultId); });
      // One-shot seq re-announce (Sync v2 M1). Migration 018 numbered our own
      // pre-M1 history, but those rows are already server-acked and would
      // never be re-pushed — leaving the server permanently seq-less for this
      // device's history and the vector permanently unprovable. Un-ack our own
      // sequenced rows ONCE; the normal push machinery re-sends them, the
      // server treats them as duplicates and back-fills author_seq onto its
      // stored rows (duplicate re-announce path, backend service.go).
      const reannounceKey = `seq_reannounce_pending:${vaultId}`;
      if ((await getAppMeta(reannounceKey)) === "1") {
        await db.runAsync(
          `UPDATE event_log SET server_acked_at = NULL
        WHERE vault_id = ? AND device_id = ?
          AND author_seq IS NOT NULL
          AND server_acked_at IS NOT NULL
          AND rejected_at IS NULL
          AND tombstone_reason IS NULL`,
          vaultId,
          getInstallIdSync(),
        );
        // Clear immediately — the rows now sit in the outbox and drain over
        // the next cycles; a crash mid-drain loses nothing (they stay unacked
        // until the server acks them again).
        await setAppMeta(reannounceKey, "");
      }
      // A mesh peer's ordinary edits cannot be submitted under our login:
      // the server refuses the entire batch, including this phone's tallies.
      // Filter before LIMIT, keeping the originals until a pull confirms
      // them. Signed tally notes have their own server-side relay check.
      return db.getAllAsync<EventRow>(
        // Migration 014 (Mythos round-3): also exclude tombstoned rows.
        // Tombstoned events are locally-believed-bad-signature or schema-
        // invalid; pushing them is wasteful and surfaces noise to the
        // server. The idx_event_log_unsynced partial index (migration 005)
        // doesn't include tombstone_reason yet, so the planner picks up
        // the index then filters in memory. A follow-up index migration
        // could fold tombstone_reason into the partial predicate.
        // next_push_at (migration 022) is the reject-backoff gate: rows the server
        // keeps rejecting sit out until their backoff elapses instead of hogging
        // the oldest-HLC slots of every batch. NULL = never rejected = eligible.
        `SELECT event_id, event_type, vault_id, target_id, relationship_id,
            hlc_physical_ms, hlc_logical, hlc_device_id,
            device_id, author_user_id_local_only, actor_account_id,
            payload_json, payload_schema, appended_at, author_seq,
            event_sig_b64, signer_device_pubkey, push_attempts,
            (${TALLY_NOTE_HAS_NUMBER_SQL}) AS has_tally_note_number
       FROM event_log
      WHERE vault_id = ?
        AND server_acked_at IS NULL
        AND rejected_at IS NULL
        AND tombstone_reason IS NULL
        AND (actor_account_id IS NULL OR actor_account_id = '' OR actor_account_id = ?
             OR event_type IN ('tally_note_added', 'tally_note_removed'))
        AND (event_type <> 'account_bound' OR
             CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.account_id') END = ?)
        AND (next_push_at IS NULL OR next_push_at <= ?)
        ${exclusions.join("\n")}
      ORDER BY hlc_physical_ms ASC, hlc_logical ASC, hlc_device_id ASC
      LIMIT ?`,
        vaultId,
        accountId,
        accountId,
        Date.now(),
        MAX_BATCH_SIZE,
      );
    });

  let rows = await readRows();
  let baseUrl: string | undefined;
  const capabilities = new Set([
    {
      matches: (row: EventRow) => row.event_type === "person_default_currency_set",
      supports: supportsPersonDefaultCurrencySync,
      exclude: "AND event_type <> 'person_default_currency_set'",
    },
    {
      matches: (row: EventRow) => row.event_type === "person_note_set",
      supports: supportsPersonNotesSync,
      exclude: "AND event_type <> 'person_note_set'",
    },
    {
      matches: (row: EventRow) => isTallyNoteEventType(row.event_type),
      supports: supportsTallyNotesSync,
      exclude: "AND event_type NOT IN ('tally_note_added','tally_note_removed')",
    },
    {
      matches: (row: EventRow) => row.has_tally_note_number === 1,
      supports: supportsTallyNoteNumbersSync,
      exclude: `AND NOT (${TALLY_NOTE_HAS_NUMBER_SQL})`,
    },
  ]);
  const exclusions: string[] = [];
  for (;;) {
    const capability = [...capabilities].find((rule) => rows.some(rule.matches));
    if (!capability) break;
    capabilities.delete(capability);
    baseUrl ??= await getBackendUrl();
    if (!(await capability.supports(baseUrl, jwt))) {
      // Refill rather than filtering a fixed window: an older deployment
      // cannot consume new events or let them starve ordinary tally sync.
      exclusions.push(capability.exclude);
      rows = await readRows(exclusions);
    }
  }

  const firstCurrencyEdit = rows.findIndex((row) => {
    if (row.event_type !== "entry_amended") return false;
    try {
      return Object.hasOwn(JSON.parse(row.payload_json).changes ?? {}, "currency");
    } catch {
      return false;
    }
  });
  if (
    firstCurrencyEdit >= 0 &&
    !(await supportsEntryCurrencyEditSync(await getBackendUrl(), jwt))
  ) {
    rows = rows.slice(0, firstCurrencyEdit);
  }
  if (rows.length === 0) {
    // Empty outbox = every event we've authored is already server-acked, so
    // this vault is fully backed up. Stamp last_push_at so the status reads
    // "Backed up" instead of a permanent "Not backed up yet". Without this, a
    // fully-synced vault (steady state, or one restored on sign-in) reads
    // max(last_pull_at=0, last_push_at=0) = "never" forever even while online.
    //
    // This is honest, not optimistic: an empty outbox means every locally
    // authored event for this vault is already server-acked (unacked rows keep
    // rows.length > 0 until the server confirms them), so we never claim "backed
    // up" for data the server doesn't have. (The backup-status UI was since
    // removed — backup is now automatic — so this timestamp is informational.)
    //
    // One wrinkle since migration 022: the SELECT above also excludes rows
    // sitting out a reject backoff, and those are NOT on the server — so an
    // empty BATCH no longer implies an empty OUTBOX. Re-check without the
    // backoff gate before stamping, keeping the honest-semantics contract.
    const backedOff = await db.getFirstAsync<{ one: number }>(
      `SELECT 1 AS one FROM event_log
        WHERE vault_id = ?
          AND server_acked_at IS NULL
          AND rejected_at IS NULL
          AND tombstone_reason IS NULL
        LIMIT 1`,
      vaultId,
    );
    if (backedOff == null) {
      await markPushDone(vaultId);
    }
    return { pushed: 0, duplicates: 0, rejected: 0 };
  }

  // Seq claims are only ever transmitted for rows WE authored. A relayed
  // (mesh-ingested, foreign-authored) row's local author_seq may be a
  // migration-018 backfill INFERENCE — announcing someone else's numbering
  // as authoritative poisons their partition server-side and triggers
  // spurious seq_conflict strips. The author announces their own seqs;
  // relays carry the event seq-less until M3 puts author-asserted seqs on
  // the mesh wire.
  const ownDeviceId = getInstallIdSync();
  // A normal batch may end halfway through a transfer. Drain the ordinary
  // prefix, then give exactly one pair its own all-or-nothing request.
  const firstTransfer = rows.findIndex((row) => !!(outboxMoveId(row) || transferId(row)));
  const moveId = firstTransfer === 0 ? outboxMoveId(rows[0]) : undefined;
  const pairId = firstTransfer === 0 ? moveId ?? transferId(rows[0]) : undefined;
  const pairKey = moveId ? "entry_move_id" : "transfer_id";
  const postponePair = async () => {
    // An older server or an incomplete local copy must not block unrelated
    // writes. Keep the signed records untouched for the next attempt.
    await applyEventMutex.runExclusive(() =>
      db.runAsync(
        `UPDATE event_log SET next_push_at=? WHERE vault_id=? AND event_type IN ('entry_created','entry_deleted')
         AND json_valid(payload_json) AND json_extract(payload_json,'$.${pairKey}')=?
         AND rejected_at IS NULL AND server_acked_at IS NULL`,
        Date.now() + REJECT_BACKOFF_BASE_MS,
        vaultId,
        pairId!,
      ),
    );
    return { pushed: 0, duplicates: 0, rejected: 0, continueDrain: true };
  };
  if (firstTransfer > 0) rows = rows.slice(0, firstTransfer);
  let originalTransfer: string | undefined;
  if (pairId) {
    rows = rows.filter((row) => (moveId ? outboxMoveId(row) : transferId(row)) === pairId);
    if (rows.length === 1) {
      // Pull may have acknowledged a peer independently on a restored phone.
      const peer = await applyEventMutex.runExclusive(() =>
        db.getFirstAsync<EventRow>(
          `SELECT * FROM event_log WHERE vault_id=? AND device_id=? AND event_type IN ('entry_created','entry_deleted')
           AND actor_account_id IS ? AND (?=1 OR server_acked_at IS NOT NULL) AND event_id<>?
           AND rejected_at IS NULL AND tombstone_reason IS NULL AND json_valid(payload_json)
           AND json_extract(payload_json,'$.${pairKey}')=? LIMIT 1`,
          vaultId,
          rows[0].device_id,
          rows[0].actor_account_id,
          moveId ? 1 : 0,
          rows[0].event_id,
          pairId,
        ),
      );
      if (peer) rows.push(peer);
    }
    if (rows.length !== 2) return postponePair();
    if (moveId) rows.sort((a, b) => Number(b.event_type === "entry_deleted") - Number(a.event_type === "entry_deleted"));
    else {
      const source = (safeParseJSON(rows[0].payload_json) as { transfer_undo_of?: string } | null)?.transfer_undo_of;
      originalTransfer = source;
      if (source && !await applyEventMutex.runExclusive(() => transferOriginalConfirmed(db, vaultId, source)))
        return postponePair();
    }
  }
  const events: WireEvent[] = rows.map((r) => ({
    event_id: r.event_id,
    event_type: r.event_type,
    schema_version: r.payload_schema,
    target_id: r.target_id,
    relationship_id: r.relationship_id,
    hlc: {
      physical_ms: r.hlc_physical_ms,
      logical: r.hlc_logical,
      device_id: r.hlc_device_id,
    },
    actor_account_id: r.actor_account_id,
    payload: safeParseJSON(r.payload_json),
    ...(r.author_seq != null && r.device_id === ownDeviceId ? { author_seq: r.author_seq } : {}),
    ...(r.event_sig_b64 != null ? { event_sig_b64: r.event_sig_b64 } : {}),
    ...(r.signer_device_pubkey != null ? { signer_device_pubkey: r.signer_device_pubkey } : {}),
  }));

  baseUrl ??= await getBackendUrl();
  if (
    !moveId && events.some(
      (event) =>
        typeof (event.payload as { currency?: unknown })?.currency === "string" ||
        (event.event_type === "vault_setting_set" &&
          (event.payload as { key?: unknown })?.key === "enabled_currencies"),
    )
  )
    await ensureCurrencySyncSupported(baseUrl, jwt);
  // An older backend returns 404 for conversion instead of refusing its signed pair.
  const exchange =
    pairId &&
    events.some(
      (event) => !!(event.payload as { balance_exchange?: string } | null)?.balance_exchange,
    );
  const route = moveId ? "entry-move" : exchange ? "balance-exchange" : pairId ? "transfer" : "push";
  const again = moveId ? events.find((event) => event.event_type === "entry_deleted")?.payload as
    { record_again?: boolean; record_again_stock_sha256?: string } | undefined : undefined;
  let stock = moveId && again?.record_again_stock_sha256
    ? await getAppMeta(recordAgainStockKey(moveId)) : undefined;
  if (moveId && again?.record_again_stock_sha256 && !stock) {
    // A portable backup may keep the queued inventory record while pruning
    // its app_meta copy. Rebuild the same signed request from that record.
    const replacement = events.find((event) => event.event_type === "entry_created");
    const row = replacement && await db.getFirstAsync<{ body: string | null }>(
      `SELECT COALESCE(pending,sending,confirmed) AS body FROM book_inventory WHERE vault_id=? AND kind='private' AND id=?`,
      vaultId, replacement.target_id,
    );
    const link = row?.body && JSON.parse(row.body);
    if (link && link.mutation_id === replacement?.event_id)
      stock = JSON.stringify({ mutation_id: link.mutation_id, base_revision: 0,
        direction: link.direction, date: link.date, stock: link.stock, voided: link.voided });
  }
  // A batch may have waited on a writer or on server capability checks.
  if (
    (await getSessionJWT()) !== jwt ||
    getSessionAccountIdSync() !== accountId ||
    isLimitedVault(vaultId)
  ) {
    return { pushed: 0, duplicates: 0, rejected: 0 };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);

  let res: Response;
  let responseBody: unknown;
  try {
    res = await fetch(`${baseUrl}/v1/sync/${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Encoding": "gzip",
        ...currencyHeaders,
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        vault_id: vaultId,
        device_id: getInstallIdSync(),
        events,
        record_again_stock: stock ? JSON.parse(stock) : undefined,
      }),
      signal: controller.signal,
    });
    // Keep the request deadline active through the response body too.
    if (res.ok) responseBody = await res.json();
    else if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429) {
      responseBody = await res.json().catch(() => null);
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new SyncTimeoutError("push request timed out");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    throw new SessionExpiredError(undefined, jwt);
  }
  if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
    const retryAfter = parseRetryAfter(res.headers.get("Retry-After"));
    throw new SyncTransientError(res.status, retryAfter);
  }
  // 403 has the same two meanings as pull's (see pull.ts for the full
  // contract): error_code "not_member" = the server revoked OUR membership —
  // mirror it locally so the UI flips read-only and the scheduler stops
  // targeting the vault; anything else (vault_unknown / legacy bodyless) =
  // not registered yet, so the scheduler kicks a registration sweep.
  // Push can hit not_member before pull does (a removed editor's first
  // action is usually a write), so both paths must converge the mirror.
  const denied = (responseBody as { error_code?: string } | null)?.error_code;
  const moveRefusal = !moveId ? undefined
    : res.status === 404 || res.status === 405 ? "entry_move_unsupported"
    : res.status === 403 && denied === "not_member" ? "insufficient_role"
    : res.status === 403 && denied === "vault_archived" ? "entry_move_archived"
    : res.status === 403 && denied === "visibility_restricted" ? "entry_move_limited"
    : res.status === 400 ? "invalid_entry_move" : undefined;
  if (res.status === 403 && !moveRefusal) {
    const code = (responseBody as { error_code?: string } | null)?.error_code;
    if (getSessionAccountIdSync() !== accountId) throw new VaultNotRegisteredError();
    if (code === "visibility_restricted") {
      const { captureCurrentSession } = await import("../auth");
      const session = await captureCurrentSession();
      if (session.jwt === jwt && session.accountId === accountId) {
        await (await import("../limited-access")).markLimitedVault(vaultId, session);
        await (await import("../vault-api")).listVaults(session).catch(() => undefined);
      }
      throw new VaultNotRegisteredError("full history unavailable for this role");
    }
    if (code === "not_member") {
      await markSelfMembershipRevoked(vaultId).catch((err) => {
        if (__DEV__) console.warn("[sync.push] self-revoke mirror write failed", err);
      });
      throw new VaultNotRegisteredError("membership revoked on server");
    }
    if (code === "vault_archived") {
      // Owner archived the kaata; we're still a member. Archive locally —
      // never self-revoke (see pull.ts markVaultArchivedFromServer).
      await markVaultArchivedFromServer(vaultId).catch((err) => {
        if (__DEV__) console.warn("[sync.push] local archive mirror write failed", err);
      });
      throw new VaultNotRegisteredError("vault archived on server");
    }
    throw new VaultNotRegisteredError();
  }
  if (pairId && !moveId && (res.status === 404 || res.status === 405)) return postponePair();
  if (!res.ok && !moveRefusal) {
    throw new Error(pushFailureMessage(res.status, responseBody));
  }

  const body: PushResponse = moveRefusal ? {
    accepted: [], duplicates: [], rejected: rows.map(({ event_id }) => ({ event_id, reason: moveRefusal })),
    vault_server_seq_high: 0,
  } : responseBody as PushResponse;
  if (pairId) checkTransferResponse(rows, body);
  const retryReason = body.rejected?.[0]?.reason ?? "";
  if ((moveId && ["future_hlc", "seq_conflict", "unauthored_pre_binding", "entry_move_pending"].includes(retryReason)) ||
    (originalTransfer && retryReason === "transfer_original_pending")) {
    const sent = new Map(rows.map((row) => [row.event_id, row]));
    await applyEventMutex.runExclusive(async () => {
      const current = await readReturnedRows(db, vaultId, [...sent.keys()]);
      for (const row of current) {
        const submitted = sent.get(row.event_id);
        if (row.server_acked_at != null || !submitted || !sameSubmittedEnvelope(row, submitted)) continue;
        await db.runAsync("UPDATE event_log SET next_push_at=? WHERE event_id=? AND rejected_at IS NULL",
          Date.now() + REJECT_BACKOFF_BASE_MS, row.event_id);
      }
    });
    return { pushed: 0, duplicates: 0, rejected: 0, continueDrain: true };
  }
  const acceptedSet = new Set((body.accepted ?? []).map((a) => a.event_id));
  const duplicatesSet = new Set(body.duplicates ?? []);
  let rejectedList = body.rejected ?? [];

  const now = Date.now();
  let hadPermissionRejection = false;
  let deletionRefused = false;
  let correctionSourceRefused = false;
  let dependentUndoRefused = false;
  const rowById = new Map(rows.map((row) => [row.event_id, row]));
  const sourceRefusal = (r: PushResponse["rejected"][number]) => {
    const row = rowById.get(r.event_id);
    return row?.event_type === "entry_created" && !outboxMoveId(row) && r.conflict_code !== "recurring_tally_collision" &&
      (["credit_limit_exceeded", "shared_tally_required", "person_archived", "customer_archived", "entry_move_archived"].includes(r.reason) ||
        (r.reason === "insufficient_role" && row.actor_account_id != null));
  };

  // Serialize the ack/reject/conflict WRITE TRANSACTION under the same mutex as
  // applyEvent + pull's patch tx. expo-sqlite's withTransactionAsync is
  // NON-exclusive on the single shared connection, so a push BEGIN that interleaves
  // with a concurrent applyEvent BEGIN tears one of them into autocommit (silent
  // corruption). This was latently safe while push ran serially under the
  // scheduler's inFlight guard; now that writes fire an immediate, un-debounced
  // pushVaultNow (and drainAllOutboxes runs pushes in parallel), the tx MUST hold
  // the mutex. Only the DB tx is wrapped — the network round-trip above stays
  // outside, so the parallel-drain latency goal is preserved.
  const write = async (db: SQLiteTx) => {
      for (const eventId of acceptedSet) {
        await db.runAsync(
          "UPDATE event_log SET server_acked_at = ? WHERE event_id = ?",
          now,
          eventId,
        );
      }
      for (const eventId of duplicatesSet) {
        await db.runAsync(
          "UPDATE event_log SET server_acked_at = ? WHERE event_id = ?",
          now,
          eventId,
        );
      }
      if (moveId && rejectedList.length) {
        await revertEntryMove(db, vaultId, moveId, rejectedList[0].reason, now);
        return;
      }
      if (moveId && again?.record_again) await keepRecordAgainMedia(db, vaultId, moveId);
      const pairReason = rejectedList[0]?.reason;
      if (pairId && !moveId && !originalTransfer && pairReason &&
        (["transfer_requires_private_accounts", "transfer_conflict", "invalid_transfer", "shared_tally_required",
          "pro_required", "credit_limit_exceeded"].includes(pairReason) ||
          (pairReason === "insufficient_role" && (rows.every((row) => row.actor_account_id != null) ||
            rejectedList.every((row) => !!row.current_role))))) {
        dependentUndoRefused = await refuseDependentTransferUndo(db, vaultId, pairId, pairReason, now);
      }
      for (const r of rejectedList) {
        const refusedRow = rowById.get(r.event_id);
        if (sourceRefusal(r)) {
          const { revertCreationWithPendingMove } = await import("../credit-admission");
          if (await revertCreationWithPendingMove(db, r.event_id, r.reason, now)) {
            correctionSourceRefused = true;
            if (r.reason === "insufficient_role") hadPermissionRejection = true;
            continue;
          }
        }
        if (correctionSourceRefused && await db.getFirstAsync(
          "SELECT 1 FROM event_log WHERE event_id=? AND rejected_at IS NOT NULL", r.event_id,
        )) continue;
        if (refusedRow?.event_type === "entry_deleted" && [
          "credit_limit_exceeded", "insufficient_role", "shared_tally_required", "transfer_immutable", "bill_required",
        ].includes(r.reason)) {
          const { findDeletionForEvent } = await import("../deletion-undo-state");
          const baseline = await db.getFirstAsync(
            "SELECT 1 FROM credit_mutation_baselines WHERE event_id=? AND vault_id=?", r.event_id, vaultId,
          );
          if (baseline || (await findDeletionForEvent(db, r.event_id))?.kind === "tally") {
            const current = await db.getFirstAsync<{ server_acked_at: number | null; rejected_at: number | null; applied_at: number | null }>(
              "SELECT server_acked_at,rejected_at,applied_at FROM event_log WHERE event_id=?", r.event_id,
            );
            if (current && current.server_acked_at == null && current.rejected_at == null) {
              if (current.applied_at == null) {
                await db.runAsync("UPDATE event_log SET rejected_at=?,last_reject_reason=? WHERE event_id=?", now, r.reason, r.event_id);
                await db.runAsync("UPDATE credit_admission_intents SET status='refused',reason=? WHERE event_id=?", r.reason, r.event_id);
              } else {
                const { revertRefusedClerkTally } = await import("../credit-admission");
                if (!(await revertRefusedClerkTally(db, r.event_id, r.reason, now, true)))
                  throw new Error("Missing held deletion evidence");
              }
              deletionRefused = true;
            }
            if (r.reason === "insufficient_role") hadPermissionRejection = true;
            continue;
          }
        }
        const refusedPair =
          pairId &&
          ([
            "transfer_requires_private_accounts",
            "transfer_conflict",
            "invalid_transfer",
            "transfer_original_settled",
            "shared_tally_required",
            "pro_required",
          ].includes(r.reason) || dependentUndoRefused || (r.reason === "insufficient_role" && refusedRow?.event_type === "entry_created" &&
            (await import("../entry-correction-ids")).isTransferUndoEntry(
              pairId, (safeParseJSON(refusedRow.payload_json) as { transfer_side?: "from" | "to" } | null)?.transfer_side,
              refusedRow.target_id,
            )));
        if (refusedPair) {
          // The customer could have been shared or Gold may have expired
          // offline. Reverse both projections in this same transaction.
          const { revertRefusedClerkTally } = await import("../credit-admission");
          await revertRefusedClerkTally(db, r.event_id, r.reason, now);
        }
        if (refusedPair || r.reason === "shared_tally_required") {
          // The original signed intent remains on this device. A refused
          // transfer must not silently move money after a later renewal.
          await db.runAsync(
            "UPDATE event_log SET rejected_at=?,last_reject_reason=? WHERE event_id=?",
            now,
            r.reason,
            r.event_id,
          );
          await db.runAsync(
            "UPDATE credit_admission_intents SET status='refused',reason=? WHERE event_id=?",
            r.reason,
            r.event_id,
          );
          await db.runAsync(
            "INSERT INTO projection_conflicts(kind,detail_json,vault_id,created_at) VALUES(?,?,?,?)",
            "event_rejected_by_server",
            JSON.stringify({
              event_id: r.event_id,
              event_type: rowById.get(r.event_id)?.event_type,
              reason: r.reason,
            }),
            vaultId,
            now,
          );
          continue;
        }
        if (r.reason === "credit_limit_exceeded") {
          if (r.conflict_code === "recurring_tally_collision" && refusedRow?.event_type === "entry_created") {
            // The existing server envelope will arrive through pull. Preserve
            // the visible posting and undo links until it can replace them atomically.
            await db.runAsync("UPDATE event_log SET next_push_at=?,last_reject_reason=? WHERE event_id=?",
              now + REJECT_BACKOFF_BASE_MS, r.conflict_code, r.event_id);
            continue;
          }
          // Only a deferred, unapplied intent may become permanently refused.
          // Already-visible historical evidence retains the existing retry rule.
          const intent = await db.getFirstAsync<{ event_id: string }>(
            "SELECT i.event_id FROM credit_admission_intents i JOIN event_log e ON e.event_id=i.event_id WHERE i.event_id=? AND e.applied_at IS NULL",
            r.event_id,
          );
          if (intent) {
            await db.runAsync(
              "UPDATE credit_admission_intents SET status='refused',reason=? WHERE event_id=?",
              r.reason,
              r.event_id,
            );
            await db.runAsync(
              "UPDATE event_log SET rejected_at=?,last_reject_reason=? WHERE event_id=? AND applied_at IS NULL",
              now,
              r.reason,
              r.event_id,
            );
            continue;
          }
          // An offline clerk tally recorded before this phone learned of a hard
          // limit: move it to the refused list rather than retry it forever.
          const { revertRefusedClerkTally } = await import("../credit-admission");
          if (await revertRefusedClerkTally(db, r.event_id, r.reason, now)) continue;
        }
        // seq_conflict is NOT a verdict on the event — only on its seq claim
        // (a different event_id already holds that (vault, device, seq) slot
        // on the server; pathological — install-id clone or local reset).
        // Stamping rejected_at would permanently exile a valid event from
        // the server. Instead: drop our seq claim and let the next cycle
        // re-push the event seq-less. Also advance the per-vault assignment
        // floor past the contested slot — without it, nextAuthorSeqInTx's
        // MAX()+1 would re-mint the same seq for every future append and
        // loop a rejection round-trip per event forever.
        if (r.reason === "seq_conflict") {
          const strippedSeq = rowById.get(r.event_id)?.author_seq ?? null;
          // Count the attempt but no backoff — the strip cures the rejection,
          // so the seq-less re-push next cycle should be accepted.
          await db.runAsync(
            `UPDATE event_log
                SET author_seq = NULL,
                    push_attempts = push_attempts + 1,
                    last_reject_reason = ?
              WHERE event_id = ?`,
            r.reason,
            r.event_id,
          );
          if (strippedSeq != null) {
            const floorKey = `author_seq_floor:${vaultId}`;
            const existing = Number((await getAppMeta(floorKey)) ?? "0");
            const nextFloor = Math.max(Number.isFinite(existing) ? existing : 0, strippedSeq + 1);
            await setAppMeta(floorKey, String(nextFloor));
          }
          continue;
        }
        // future_hlc is NOT a verdict on the event — only on the device clock
        // being implausibly far ahead of server time. Stamping rejected_at would
        // permanently drop a valid event over a clock skew. Leave it unacked (no
        // rejected_at, no conflict row) so it re-pushes on later cycles and is
        // accepted once server time catches up to the device's (ratchet-forward)
        // HLC. A gross skew delays this vault's sync but never drops the event.
        if (r.reason === "future_hlc") {
          // Count the attempt but keep hot-retrying — the rejection cures
          // itself as server time advances toward the device's HLC.
          await db.runAsync(
            `UPDATE event_log
                SET push_attempts = push_attempts + 1,
                    last_reject_reason = ?
              WHERE event_id = ?`,
            r.reason,
            r.event_id,
          );
          continue;
        }
        // unauthored_pre_binding is NOT a verdict on the event — it's a transient
        // batch-ordering miss. Events authored BEFORE Google sign-in carry
        // actor_account_id=NULL; the server attributes them via a covering
        // account_bound, but account_bound has a LATER HLC and is processed later
        // in the same HLC-ordered push batch, so an early entry is rejected before
        // its binding commits server-side. Stamping rejected_at would PERMANENTLY
        // exile the entry from backup (the outbox excludes rejected_at rows and it
        // is never cleared) → "half my entries went missing on restore". Leave it
        // unacked so the NEXT push — after account_bound is committed — re-attempts
        // and is accepted. Same treatment for insufficient_role on our OWN
        // pre-binding edits, which is the post-restore account/owner-key drift, not
        // a real authorization failure; a permanent drop there is silent data loss.
        // Ordinary metal events (including settings) may predate the change
        // to Gold. Keep the signed original for retry after renewal.
        if (["unauthored_pre_binding", "insufficient_role", "pro_required"].includes(r.reason)) {
          // Surface insufficient_role to the scheduler (soft failure, lands in
          // the App-health report) — a vault rejected every cycle must not look
          // identical to a healthy one.
          if (r.reason === "insufficient_role") {
            hadPermissionRejection = true;
          }
          // Still no rejected_at — but back off exponentially so these rows
          // can't monopolize the oldest-HLC batch slots. For pre-binding rows
          // the sit-out is also the CURE: it lets the later-HLC account_bound
          // into the next batch, whose commit makes the retry succeed.
          const attempts = (rowById.get(r.event_id)?.push_attempts ?? 0) + 1;
          await db.runAsync(
            `UPDATE event_log
                SET push_attempts = ?,
                    last_reject_reason = ?,
                    next_push_at = ?
              WHERE event_id = ?`,
            attempts,
            r.reason,
            now + rejectBackoffMs(attempts),
            r.event_id,
          );
          continue;
        }
        // SAFETY NET (tallies never disappear): never PERMANENTLY reject a
        // user-ledger event over an UNHANDLED reason. Leave it unacked so it
        // re-pushes next cycle rather than vanishing from backup. Only
        // non-user events fall through to the permanent rejected_at below.
        const rejectedRow = rowById.get(r.event_id);
        if (rejectedRow != null && isUserLedgerEventType(rejectedRow.event_type)) {
          if (__DEV__) {
            console.warn(
              `[sync.push] user-ledger event ${r.event_id} rejected (${r.reason}) — leaving unacked for retry, not exiling`,
            );
          }
          // Unhandled reasons look permanent — same backoff as above so a
          // never-accepted row can't hot-loop or starve the batch.
          const attempts = rejectedRow.push_attempts + 1;
          await db.runAsync(
            `UPDATE event_log
                SET push_attempts = ?,
                    last_reject_reason = ?,
                    next_push_at = ?
              WHERE event_id = ?`,
            attempts,
            r.reason,
            now + rejectBackoffMs(attempts),
            r.event_id,
          );
          continue;
        }
        await db.runAsync(
          "UPDATE event_log SET rejected_at = ?, last_reject_reason = ? WHERE event_id = ?",
          now,
          r.reason,
          r.event_id,
        );
        await db.runAsync(
          `INSERT INTO projection_conflicts (kind, detail_json, vault_id, created_at)
         VALUES (?, ?, ?, ?)`,
          "event_rejected_by_server",
          JSON.stringify({
            event_id: r.event_id,
            event_type: rowById.get(r.event_id)?.event_type,
            reason: r.reason,
            current_role: r.current_role ?? null,
            required_role: r.required_role ?? null,
          }),
          vaultId,
          now,
        );
      }
  };
  await applyEventMutex.runExclusive(async () => {
    const ids = new Set([...acceptedSet, ...duplicatesSet, ...rejectedList.map((r) => r.event_id)]);
    const currentRows = await readReturnedRows(db, vaultId, [...ids]);
    const current = new Map(currentRows.map((row) => [row.event_id, row]));
    const matches = (id: string) => {
      const row = current.get(id);
      const sent = rowById.get(id);
      return !!row && !!sent && sameSubmittedEnvelope(row, sent);
    };
    for (const id of ids) {
      if (matches(id)) continue;
      acceptedSet.delete(id);
      duplicatesSet.delete(id);
    }
    rejectedList = rejectedList.filter((verdict) => matches(verdict.event_id) && current.get(verdict.event_id)?.server_acked_at == null);
    const deletionIds = rejectedList.filter((r) => rowById.get(r.event_id)?.event_type === "entry_deleted").map((r) => r.event_id);
    const deletionUndo = deletionIds.length > 0 && await db.getFirstAsync(
      `SELECT 1 FROM json_each(?) AS ids WHERE
       EXISTS(SELECT 1 FROM credit_mutation_baselines b WHERE b.event_id=ids.value AND b.vault_id=?)
       OR EXISTS(SELECT 1 FROM app_meta WHERE key='deletion_undo_ref:'||ids.value) LIMIT 1`,
      JSON.stringify(deletionIds), vaultId,
    );
    const sourceIds = rejectedList.filter(sourceRefusal).map((r) => r.event_id);
    const dependentCorrections = sourceIds.length > 0 && await db.getFirstAsync(
      `SELECT 1 FROM event_log source JOIN event_log d ON d.vault_id=source.vault_id AND d.target_id=source.target_id
       WHERE source.event_id IN (SELECT value FROM json_each(?)) AND d.event_type='entry_deleted'
         AND d.origin='local' AND d.server_acked_at IS NULL AND d.rejected_at IS NULL
         AND json_extract(d.payload_json,'$.entry_move_id')=d.event_id LIMIT 1`, JSON.stringify(sourceIds),
    );
    const dependentUndo = pairId && !moveId && rejectedList.length > 0 && await db.getFirstAsync(
      `SELECT 1 FROM event_log WHERE vault_id=? AND event_type='entry_created'
        AND rejected_at IS NULL AND server_acked_at IS NULL
        AND json_extract(payload_json,'$.transfer_undo_of')=? LIMIT 1`, vaultId, pairId,
    );
    if (moveId || deletionUndo || dependentCorrections || dependentUndo || (originalTransfer && rejectedList.length))
      await withIsolatedLedgerWrite(write);
    else await db.withTransactionAsync(() => write(db));
  });

  // Stamp last_push_at only when the WHOLE batch is on the server (accepted or
  // already-there duplicate). A batch with rejected / deliberately-unacked rows
  // left data behind, and a fresh timestamp would misread as "backed up seconds
  // ago" on the diagnostics report — the exact surface used to triage backup
  // complaints. The empty-outbox stamp above keeps its honest semantics.
  const fullyAcked = rows.every(
    (row) => acceptedSet.has(row.event_id) || duplicatesSet.has(row.event_id),
  );
  let continueDrain =
    !!pairId &&
    rejectedList.length > 0 &&
    !["future_hlc", "seq_conflict"].includes(rejectedList[0].reason);
  if (!pairId && rejectedList.length && rejectedList.every((row) => row.reason === "pro_required")) {
    // These rows now have a backoff deadline. A full batch of blocked
    // metal entries must leave room for later cash entries and transfers.
    const deferred = new Set(rejectedList.map((row) => row.event_id));
    continueDrain =
      (rows.length === MAX_BATCH_SIZE || firstTransfer > 0) &&
      rows.every(({ event_id }) =>
        deferred.has(event_id) || acceptedSet.has(event_id) || duplicatesSet.has(event_id),
      );
  }
  if (fullyAcked) {
    // A fully-acked BATCH no longer implies a fully-acked OUTBOX: migration
    // 022's backoff gate excludes reject-backoff rows from the batch SELECT,
    // and those are NOT on the server. Re-check without the gate (same guard
    // as the empty-outbox path above) so we never stamp "backed up" while
    // backed-off rows are still pending.
    const remaining = await db.getFirstAsync<{ one: number }>(
      `SELECT 1 AS one FROM event_log
        WHERE vault_id = ?
          AND server_acked_at IS NULL
          AND rejected_at IS NULL
          AND tombstone_reason IS NULL
        LIMIT 1`,
      vaultId,
    );
    if (remaining == null) {
      await markPushDone(vaultId);
    } else if ((rows.length === MAX_BATCH_SIZE || firstTransfer >= 0) && rejectedList.length === 0) {
      // Re-read the outbox with the usual backoff and capability gates. Never
      // retry a partially accepted batch inside the same call.
      continueDrain = true;
    }
  }

  // ENG #11: reactively notify subscribers after the tx commits so the
  // UI (badge / toast / conflicts list) updates without waiting for a
  // poll tick. We notify only when rejected[] is non-empty to avoid
  // burning a re-render on every routine push.
  if (rejectedList.length > 0) {
    notifyProjectionConflictsChanged();
  }
  if (res.status === 403 && moveRefusal && getSessionAccountIdSync() === accountId) {
    if (denied === "not_member") await markSelfMembershipRevoked(vaultId);
    if (denied === "vault_archived") await markVaultArchivedFromServer(vaultId);
    if (denied === "visibility_restricted") {
      const { captureCurrentSession } = await import("../auth");
      const session = await captureCurrentSession();
      if (session.jwt === jwt && session.accountId === accountId)
        await (await import("../limited-access")).markLimitedVault(vaultId, session);
    }
  }

  if (acceptedSet.size > 0 || duplicatesSet.size > 0) {
    const { scheduleSweep } = await import("../projection/sweep");
    scheduleSweep(vaultId);
  }
  // A deferred intent changes status without applying financial evidence.
  // Refresh its separate surface after the transaction, including terminal refusals.
  if (
    acceptedSet.size > 0 ||
    duplicatesSet.size > 0 ||
    deletionRefused ||
    correctionSourceRefused ||
    (pairId && rejectedList.length > 0) ||
    rejectedList.some((r) => r.reason === "credit_limit_exceeded")
  )
    emitLedgerApplied(vaultId, "remote");
  if (hadPermissionRejection) {
    throw new PermissionRejectedError("one or more events rejected with insufficient_role");
  }

  return {
    pushed: acceptedSet.size,
    duplicates: duplicatesSet.size,
    rejected: rejectedList.length,
    continueDrain,
  };
}

function safeParseJSON(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function parseRetryAfter(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return n * 1000;
  return null;
}
