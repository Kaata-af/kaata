// apps/mobile/lib/projection/sweep.ts
//
// Migration 014 (Mythos round-3 design). The quarantine sweep.
//
// PURPOSE: retry every event_log row where applied_at IS NULL AND
// tombstone_reason IS NULL, in HLC-ascending order per vault (causal
// order across devices — prereqs from different devices resolve in one
// pass because elevation/credential events sort before their dependent
// events by HLC).
//
// TRIGGERS (callers schedule a sweep):
//   (a) verifyAndIngest inserted a new row → maybe the new row is a
//       membership/prereq that cures something (e.g. an admission event
//       binding a signer's device → unknown_actor quarantines for that
//       signer may now be applyable).
//   (b) a role-changing event applied → role_insufficient quarantines
//       below the new role's HLC are now applyable.
//
// DEBOUNCE: per-vault Set<string>. Multiple triggers for the same
// vault within 100ms collapse to one sweep. Per-vault tracking
// (not a single global boolean) prevents the second vault from
// being silently dropped — Mythos round-3 sweep-bug #1.
//
// MUTEX: a single sweep mutex serializes all sweeps and prevents
// interleaving with applyIncomingBatch (which itself takes the same
// mutex — wired in commit 5). Both code paths mutate projections via
// the same applier dispatch; concurrent runs would interleave projection
// writes even if SQLite serialized the statements at the storage layer.
// LAYERING: sweepMutex is sweep-vs-sweep/mesh-batch exclusion ONLY. The
// per-event DB transactions underneath (replay.ts applyAlreadyIngested
// Event; anti-entropy.ts insertIngested/insertTombstoned) each ALSO take
// applyEventMutex (projection/index.ts), which serializes them against
// applyEvent / push-ack / ingestPulledEvents txs on the shared SQLite
// connection. Lock order is always sweepMutex → applyEventMutex; never
// acquire sweepMutex while holding applyEventMutex.
//
// VERDICT HANDLING (Mythos round-3 sweep-bug #2): explicit taxonomy.
// Unknown verdicts NEVER reach permanence — they go to quarantine
// (applier_throw) with a loud log.

import { Mutex } from "../util/mutex";
import { ordinarySyncActive } from "../sync/priority";
import { applyEventMutex } from "./index";

import { getDb } from "../db";
import { entryMoveId } from "../entry-move-pair";
import type { EntryCreatedEvent, LedgerEvent } from "../events";
import { addMissingKeys } from "./missing-keys";
import { WAITING_EVENT_SQL } from "./waiting";
import { applyAlreadyIngestedEvent } from "./replay";
import type { ApplyAlreadyIngestedVerdict } from "./replay";
import { applyRecurringTallyPulls, RECURRING_PULL_PREFIX } from "../recurring-tally-conflict";

// ---------------------------------------------------------------------------
// Per-vault debounced scheduling
// ---------------------------------------------------------------------------

const SWEEP_DEBOUNCE_MS = 100;

// Max fixpoint passes per sweep (see sweepQuarantine). A progressing pass
// strictly shrinks the quarantine set, so convergence is fast; this is only an
// absolute safety cap against an unforeseen apply/quarantine oscillation.
const MAX_SWEEP_PASSES = 8;

const pendingSweepVaults = new Set<string>();
let sweepTimer: ReturnType<typeof setTimeout> | null = null;

/** Exported so applyIncomingBatch (commit 5) can take the same mutex. */
export const sweepMutex = new Mutex();

/**
 * Schedule a sweep for a vault. Idempotent and debounced: multiple
 * calls inside SWEEP_DEBOUNCE_MS collapse to one sweep per vault, but
 * different vaults all run in the next batch.
 */
export function scheduleSweep(vaultId: string): void {
  pendingSweepVaults.add(vaultId);
  if (sweepTimer != null) return;
  sweepTimer = setTimeout(() => {
    sweepTimer = null;
    const vaults = Array.from(pendingSweepVaults);
    pendingSweepVaults.clear();
    void runScheduledSweeps(vaults);
  }, SWEEP_DEBOUNCE_MS);
}

/**
 * Re-arm a sweep for EVERY vault that currently holds un-applied rows.
 *
 * WHY THIS EXISTS (the new-kaata "members show but contacts/ledger don't
 * sync" bug): healing of quarantined rows is otherwise PURELY event-driven —
 * scheduleSweep only fires on a local write, a fresh mesh ingest batch, the
 * one-time migration-014 pass, or recovery. There is no launch / foreground /
 * reconnect retry. On a fresh pair the owner's genesis vault_member_added
 * applies and seeds the device registry, but the owner's contacts/entries can
 * land in a window where the post-ingest sweep doesn't run to completion
 * (time-boxed pairing session, app backgrounded inside the 100ms debounce,
 * etc.). Once that happens it NEVER retries: the joiner's relayable frontier
 * counts the already-ingested quarantined rows as held, so the owner stops
 * re-sending them, so no new ingest ever re-triggers a sweep — the rows sit
 * applied_at=NULL forever even though a single sweep now would heal them
 * (the genesis is applied, the registry is seeded). This is that missing
 * trigger: a lifecycle-driven re-sweep over rows already durably on disk.
 *
 * Keyed on applied_at IS NULL (not quarantine_reason) so it also re-arms rows
 * that were ingested but whose very first sweep never ran. Idempotent and
 * cheap: a vault with nothing to do logs rows=0 and returns. Adds no trust
 * surface — it only re-runs the existing role-gated applier; it does NOT
 * pre-seed any binding (that QR-seed approach was reverted as harmful).
 */
export async function sweepAllQuarantinedVaults(): Promise<void> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ vault_id: string }>(
    `SELECT vault_id FROM event_log
       WHERE applied_at IS NULL
         AND tombstone_reason IS NULL
         AND vault_id IS NOT NULL
     UNION SELECT id FROM vaults v WHERE EXISTS (
       SELECT 1 FROM app_meta WHERE key='vault_restore:' || v.id AND value='applying'
     )
     UNION SELECT substr(key,?,36) FROM app_meta WHERE key GLOB ?`,
    RECURRING_PULL_PREFIX.length + 1, `${RECURRING_PULL_PREFIX}*`,
  );
  for (const r of rows) scheduleSweep(r.vault_id);
}

/**
 * Sweep one vault NOW and await it (under the same mutex as the debounced
 * sweeps). Used by the server-pull + restore paths right after they durably
 * INGEST a batch, so the freshly-ingested rows are APPLIED to the projection
 * before control returns — the user sees their restored/synced tallies
 * immediately instead of waiting for the next debounced/lifecycle sweep. Any
 * row that still can't apply (missing prereq / role not yet healed) stays
 * durably quarantined and is retried by the cold-launch / foreground
 * sweepAllQuarantinedVaults — never lost.
 */
export async function sweepVaultNow(vaultId: string, preserveRestore = false): Promise<{ pendingApply: boolean }> {
  return sweepMutex.runExclusive(() => sweepQuarantine(vaultId, preserveRestore));
}

// Read one signed posting without the session, projection or writer lock.
// If a writer or ordinary sweep even queued in the meantime, discard the
// optimistic read. The rows are durable and the normal sweep can take over.
export async function tryHistoryPosting(
  vaultId: string,
  ids: string[],
  guard: (work: () => Promise<boolean>) => Promise<boolean>,
): Promise<boolean> {
  const sweep = sweepMutex.idleToken, writer = applyEventMutex.idleToken;
  if (!ids.length || ids.length > 4 || ordinarySyncActive() || !sweep || !writer) return false;
  const db = await getDb();
  const recurring = ids.length === 1 && await db.getFirstAsync<{ key: string }>("SELECT key FROM app_meta WHERE key=?",
    `${RECURRING_PULL_PREFIX}${vaultId}:${ids[0]}`);
  const posting = recurring ? [] : await readWaitingRows(vaultId, ids);
  if ((!recurring && posting.length !== ids.length) || ordinarySyncActive()) return false;
  return guard(async () => {
    const held = await db.getFirstAsync(
      "SELECT 1 FROM app_meta WHERE key=? OR (key=? AND value='downloading')",
      "portable_pull:" + vaultId, "vault_restore:" + vaultId,
    );
    if (held || ordinarySyncActive() || sweep !== sweepMutex.idleToken || writer !== applyEventMutex.idleToken)
      return false;
    return sweepMutex.runExclusive(async () => {
      if (recurring) {
        if (await applyRecurringTallyPulls(db, vaultId, ids[0])) notifyProjection(vaultId);
        return !await db.getFirstAsync("SELECT 1 FROM app_meta WHERE key=?", recurring.key);
      }
      const { pendingApply } = await sweepQuarantine(vaultId, true, posting);
      return !pendingApply;
    });
  });
}

async function runScheduledSweeps(vaultIds: string[]): Promise<void> {
  // The mutex protects all sweeps + applyIncomingBatch from
  // interleaving. We hold it for the WHOLE batch (one acquisition,
  // all vaults) so a vault-2 trigger that arrives mid-vault-1-sweep
  // doesn't double-acquire.
  await sweepMutex.runExclusive(async () => {
    for (const vaultId of vaultIds) {
      try {
        await sweepQuarantine(vaultId);
      } catch (err) {
        // A sweep should never throw — sweepQuarantine catches per-row.
        // If it does, log loud and continue to the next vault rather
        // than aborting the whole batch.
        console.error(`[sweep] sweepQuarantine threw for vault=${vaultId}`, err);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Sweep implementation
// ---------------------------------------------------------------------------

type EventLogRow = {
  event_id: string;
  event_type: string;
  vault_id: string | null;
  target_id: string | null;
  relationship_id: string | null;
  hlc_physical_ms: number;
  hlc_logical: number;
  hlc_device_id: string;
  device_id: string;
  author_user_id_local_only: string | null;
  actor_account_id: string | null;
  payload_json: string;
  payload_schema: number;
  appended_at: number;
  server_acked_at: number | null;
  rejected_at: number | null;
  origin: string;
  event_sig_b64: string | null;
  signer_device_pubkey: string | null;
  ingested_at: number;
  historical: number;
};

/**
 * One pass over all quarantined rows for a vault. HLC-ascending
 * interleaves devices, which is what we want for causal-order healing:
 * a credential from device Y at HLC 50 sorts before a dependent event
 * from device X at HLC 100, so the credential applies first and the
 * dependent event no longer fails role-gate on the second try.
 */
async function sweepQuarantine(
  vaultId: string,
  preserveRestore = false,
  posting?: EventLogRow[],
): Promise<{ pendingApply: boolean }> {
  const db = await getDb();
  let totalApplied = 0;

  // FIXPOINT: re-run the pass until one applies nothing new. A prerequisite (a
  // member/device binding) can have a LATER HLC than the entries it authorizes —
  // entries authored before the joiner was admitted. A single HLC-ascending pass
  // then quarantines those entries, applies the binding later in the SAME pass,
  // but never retries the entries until some future sweep — that is the
  // "synced but invisible for ~10 min" delay the user hit. Looping until no
  // progress cures ANY ordering in one invocation. Bounded by MAX_SWEEP_PASSES;
  // each progressing pass strictly shrinks the quarantine set, so it converges.
  for (let pass = 0; pass < (posting ? 1 : MAX_SWEEP_PASSES); pass++) {
    const rows = posting ?? await readWaitingRows(vaultId);
    if (posting && (ordinarySyncActive() || applyEventMutex.busy))
      return { pendingApply: true };
    if (rows.length === 0) break;
    if (!posting && pass === 0) console.log(`[sweep] vault=${vaultId.slice(0, 8)} rows=${rows.length}`);

    let applied = 0;
    let stillQuarantined = 0;
    let tombstoned = 0;

    const historical = new Set(rows.filter((r) => r.historical).map((r) => r.event_id));
    const transfers = new Map<string, EntryCreatedEvent>();
    const moves = new Map<string, LedgerEvent>();
    const corrections = new Map<string, EntryCreatedEvent[]>();
    for (const row of rows) {
      let event = rowToLedgerEvent(row);
      if (event == null) {
        // payload_json parse failed at sweep time. Tombstone as schema_
        // invalid — the row will never apply with a corrupt payload.
        // (Loud-log at row level so logcat surfaces which event_id.)
        console.error(
          `[sweep] payload parse failed event=${row.event_id} type=${row.event_type} — tombstoning as schema_invalid`,
        );
        await applyFailureVerdict(row.event_id, { kind: "tombstoned", reason: "schema_invalid" });
        tombstoned++;
        continue;
      }
      // A transfer can arrive across different mesh batches. Never apply
      // the first entry alone or until the server confirms remote authorship.
      let peer: EntryCreatedEvent | undefined;
      let moveSource: LedgerEvent | undefined;
      let siblings: EntryCreatedEvent[] = [];
      const moveId = entryMoveId(event);
      if (moveId) {
        if (event.server_acked_at == null) continue;
        const key = JSON.stringify([event.device_id, moveId]);
        const first = moves.get(key);
        if (!first) {
          moves.set(key, event);
          continue;
        }
        if (first.event_type === event.event_type) continue;
        moves.delete(key);
        // Replay always takes the creation first in its argument list, even
        // when the deletion is the second row read from the durable queue.
        moveSource = event.event_type === "entry_deleted" ? event : first;
        if (event.event_type === "entry_deleted") event = first;
      }
      if (event.event_type === "entry_created" && event.payload?.hawala_id) {
        // An unconfirmed mesh copy is not proof that the journal was saved.
        if (event.server_acked_at == null) continue;
        const { hawala_change_id, hawala_change_count } = event.payload;
        if (hawala_change_id) {
          const key = JSON.stringify([event.device_id, event.payload.hawala_id, hawala_change_id]);
          siblings = corrections.get(key) ?? [];
          if (siblings.length + 1 !== hawala_change_count) {
            siblings.push(event);
            corrections.set(key, siblings);
            continue;
          }
          corrections.delete(key);
        }
      }
      if (event.event_type === "entry_created" && event.payload?.transfer_id) {
        if (
          event.rejected_at != null ||
          (event.origin !== "local" && event.server_acked_at == null)
        )
          continue;
        // One record can arrive directly before sign-in, then its peer via
        // HTTPS with account attribution filled in by the server.
        const key = JSON.stringify([event.device_id, event.payload.transfer_id]);
        peer = transfers.get(key);
        if (!peer) {
          transfers.set(key, event);
          continue;
        }
        transfers.delete(key);
      }
      let verdict: ApplyAlreadyIngestedVerdict;
      try {
        const audit = [event, peer, moveSource, ...siblings].some((e) => e && historical.has(e.event_id));
        verdict = await applyAlreadyIngestedEvent(event, peer, siblings, moveSource, audit);
      } catch (err) {
        // applyAlreadyIngestedEvent is supposed to catch and classify
        // internally; an escape here is itself a bug. Log loud and
        // bias to applier_throw quarantine so the next sweep retries.
        console.error(`[sweep] applyAlreadyIngestedEvent threw for ${event.event_id}`, err);
        verdict = { kind: "quarantined", reason: "applier_throw" };
      }
      if (verdict.kind === "applied") {
        applied += peer || moveSource ? 2 : siblings.length + 1;
      } else {
        for (const sibling of siblings) await applyFailureVerdict(sibling.event_id, verdict);
        if (moveSource) await applyFailureVerdict(moveSource.event_id, verdict);
        if (peer) await applyFailureVerdict(peer.event_id, verdict);
        await applyFailureVerdict(event.event_id, verdict);
        if (verdict.kind === "tombstoned") tombstoned++;
        else stillQuarantined++;
      }
    }

    totalApplied += applied;
    if (posting) break;
    console.log(
      `[sweep] vault=${vaultId.slice(0, 8)} pass=${pass} applied=${applied} stillQuarantined=${stillQuarantined} tombstoned=${tombstoned}`,
    );
    // No new application this pass → the rest genuinely can't apply yet (missing
    // prerequisite not present at all). Stop; a future sweep retries once it
    // arrives. Only re-loop when we made progress that might unblock more rows.
    if (applied > 0) continue;
    // Unless they wait for the older key of a phone, which versions before 3.3.8 left out.
    const unlocked = await addMissingKeys(vaultId).catch((error) => {
      console.warn("[sweep] missing keys", error);
      return false;
    });
    if (!unlocked) break;
  }

  if (posting) {
    if (totalApplied) notifyProjection(vaultId);
    return { pendingApply: false };
  }
  totalApplied += await applyRecurringTallyPulls(db, vaultId);
  const recurringWaiting = await db.getFirstAsync("SELECT 1 FROM app_meta WHERE key GLOB ? LIMIT 1",
    `${RECURRING_PULL_PREFIX}${vaultId}:*`);
  // An unprocessed row or a transient applier error needs another attempt.
  // Deliberate quarantine (trust or absent prerequisites) keeps its normal
  // retries. Unknown types also use applier_throw until an app upgrade.
  // None of those verdicts should indefinitely suppress the whole book.
  const waiting = await db.getFirstAsync(
    `SELECT 1 FROM event_log p WHERE p.vault_id=? AND ${WAITING_EVENT_SQL} LIMIT 1`,
    vaultId,
  );
  const pendingApply = waiting != null;
  // Earlier passes may have committed before a restart. Reconstruct the
  // resume marker from durable rows, independent of progress in this pass.
  // Only the download owner can release 'downloading' (there may be more
  // pages). Any successful sweep, including an offline one, can finish apply.
  const key = `vault_restore:${vaultId}`;
  let visibilityChanged = false;
  if (pendingApply) {
    const inserted = await db.runAsync("INSERT OR IGNORE INTO app_meta(key,value) VALUES(?,'applying')", key);
    visibilityChanged = inserted.changes > 0;
  } else if (!preserveRestore) {
    const marker = await db.getFirstAsync(
      "SELECT 1 FROM app_meta WHERE key=? AND value='applying'",
      key,
    );
    if (marker) {
      await db.runAsync("DELETE FROM app_meta WHERE key=? AND value='applying'", key);
      visibilityChanged = true;
    }
  }
  // Mesh-ingested events become visible projections HERE (applyIncomingBatch
  // ingests, then this sweep applies). Notify the UI so a synced tally appears
  // without pull-to-refresh. origin="remote": these are peer events, never the
  // local user's writes, so this must NOT trigger the mesh push loop.
  if (totalApplied > 0 || visibilityChanged) notifyProjection(vaultId);
  return { pendingApply: pendingApply || recurringWaiting != null };
}

function notifyProjection(vaultId: string): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { emitLedgerApplied } = require("../ledger-events") as {
      emitLedgerApplied: (vaultId: string, origin: "local" | "remote" | "backfill") => void;
    };
    emitLedgerApplied(vaultId, "remote");
  } catch {
    /* best-effort */
  }
}

async function readWaitingRows(vaultId: string, ids?: string[]) {
  const db = await getDb();
  // Ordinary sweeps use idx_event_log_quarantine. For a single posting,
  // disqualify the vault index with unary + so SQLite seeks by event ID
  // instead of walking the entire pending set to satisfy ORDER BY.
  return db.getAllAsync<EventLogRow>(
    `SELECT
       event_id, event_type, vault_id, target_id, relationship_id,
       hlc_physical_ms, hlc_logical, hlc_device_id,
       device_id, author_user_id_local_only, actor_account_id,
       payload_json, payload_schema,
       appended_at, server_acked_at, rejected_at, origin,
       event_sig_b64, signer_device_pubkey, ingested_at,
       EXISTS(SELECT 1 FROM app_meta WHERE key='history_add:'||event_log.event_id) AS historical
     FROM event_log
     WHERE ${ids ? "+" : ""}vault_id = ?
       ${ids ? `AND event_id IN (${ids.map(() => "?").join(",")})` : ""}
       AND applied_at IS NULL
       AND rejected_at IS NULL
       AND tombstone_reason IS NULL
     ORDER BY hlc_physical_ms ASC, hlc_logical ASC, hlc_device_id ASC`,
    vaultId,
    ...(ids ?? []),
  );
}

/**
 * Apply a verdict to a single row's state-machine columns. The state-
 * machine triggers enforce mutual-exclusion on writes; the SET clauses
 * here are structured so the resulting row state is always valid.
 *
 * Mythos round-3 sweep-bug #2 hardening: switch is exhaustive over the
 * union; the type checker enforces that an unhandled verdict shape
 * would be caught at compile time, not at runtime UPDATE.
 */
async function applyFailureVerdict(
  eventId: string,
  verdict: Exclude<ApplyAlreadyIngestedVerdict, { kind: "applied" }>,
): Promise<void> {
  const db = await getDb();
  switch (verdict.kind) {
    case "quarantined": {
      await db.runAsync(
        `UPDATE event_log
            SET quarantine_reason = ?, tombstone_reason = NULL
          WHERE event_id = ?
            AND applied_at IS NULL`,
        verdict.reason,
        eventId,
      );
      return;
    }
    case "tombstoned": {
      await db.runAsync(
        `UPDATE event_log
            SET tombstone_reason = ?, quarantine_reason = NULL
          WHERE event_id = ?
            AND applied_at IS NULL`,
        verdict.reason,
        eventId,
      );
      await db.runAsync("DELETE FROM app_meta WHERE key=?", "history_add:" + eventId);
      return;
    }
  }
}

function rowToLedgerEvent(row: EventLogRow): LedgerEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(row.payload_json);
  } catch {
    return null;
  }
  return {
    event_id: row.event_id,
    event_type: row.event_type,
    vault_id: row.vault_id,
    target_id: row.target_id ?? "",
    relationship_id: row.relationship_id,
    hlc: {
      pms: row.hlc_physical_ms,
      l: row.hlc_logical,
      did: row.hlc_device_id,
    },
    device_id: row.device_id,
    author_user_id_local_only: row.author_user_id_local_only ?? "",
    actor_account_id: row.actor_account_id,
    payload,
    payload_schema: row.payload_schema,
    appended_at: row.appended_at,
    server_acked_at: row.server_acked_at,
    rejected_at: row.rejected_at,
    origin: row.origin,
    event_sig_b64: row.event_sig_b64,
    signer_device_pubkey: row.signer_device_pubkey,
  } as unknown as LedgerEvent;
}
