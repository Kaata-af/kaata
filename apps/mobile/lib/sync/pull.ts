// Pull events from the server. Loops with the cursor (sync_state.
// last_pulled_server_seq) until the server returns has_more=false. Each page is
// DURABLY INGESTED into event_log (applied_at=NULL) via the shared ingest path
// (lib/projection/ingest-row.ts), then applied by a sweep after the drain or
// an interrupted transfer. The cursor advances on DURABLE INGESTION, never on apply success,
// so an event that can't apply yet (missing person/relationship, un-healed
// membership chain) is quarantined-and-retried by the sweep instead of being
// rolled back and skipped (the old applyEvent-direct path's permanent-loss bug).
//
// Ingestion is idempotent by event_id (INSERT OR IGNORE), so a crash between
// "page ingested" and "cursor advanced" just re-ingests the page on next pull —
// the projection is unchanged.

import { getBackendUrl } from "../api";
import { currencyRequestHeaders } from "../currency-sync";
import { assertRialSnapshot, hasRialWork, hasWaitingReview, switchSequence } from "../rial-restore";
import { needsHawalaRecovery, recoverHawalaTallies } from "../hawala-recovery";
import { syncCustomerNumbersHistory, syncPersonNotesHistory, syncTallyNotesHistory } from "../person-note-sync";
import { applyForCurrentSession, captureCurrentSession, type SessionSnapshot } from "../auth";
import { healActiveVaultId } from "../db";
import { getAccountIdSync, getDb } from "../db-tx";
import {
  applyEntryCurrencyBaselines,
  needsEntryCurrencyBaselines,
  validateEntryCurrencyBaselines,
  type EntryCurrencyBaseline,
} from "../entry-currency-baselines";
import { emitLedgerApplied } from "../ledger-events";
import { applyEventMutex } from "../projection";
import { RECURRING_PULL_PREFIX } from "../recurring-tally-conflict";
import { resolveAccountIdCandidates } from "../effective-account";
import {
  ingestPulledEvents,
  mapPulledWireToEvent,
  type PulledWireEvent,
} from "../projection/ingest-row";
import { invalidateVaultRoleCache } from "../use-vault-role";
import { sweepVaultNow } from "../projection/sweep";
import { getLastPulledServerSeq, setLastPulledServerSeq } from "./cursor";
import { withSyncPriority } from "./priority";
import {
  SessionExpiredError,
  SyncTimeoutError,
  SyncTransientError,
  VaultNotRegisteredError,
} from "./errors";

// 20 s, not 30: on a stalled connection a pull plus a push held each sync
// attempt for about a minute before any retry (audit #5). Slow but moving
// links still finish a full page well inside it.
const PULL_TIMEOUT_MS = 20_000;
const DEFAULT_BATCH_LIMIT = 200;

type WirePulledEvent = {
  event_id: string;
  hlc: { pms: number; l: number; did: string };
  device_id: string;
  account_id: string | null;
  target_id: string | null;
  relationship_id: string | null;
  event_type: string;
  schema_version: number;
  payload: unknown;
  server_seq: number;
  server_received_at: string;
  // Sync v2 M1: author-assigned sequence; null for legacy rows the server
  // stored before migration. Stored verbatim — never recomputed for
  // remote-origin events (the author is the only assignment authority).
  author_seq?: number | null;
  // M2 (review P0): the Ed25519 envelope signature the server now persists
  // and returns. The chain verifier + role-gate need it to verify and honor
  // membership events on the HTTPS channel. Null for pre-M2 legacy rows.
  event_sig_b64?: string | null;
  signer_device_pubkey?: string | null;
};

type PullResponse = {
  vault_id: string;
  events: WirePulledEvent[];
  has_more: boolean;
  next_after_server_seq: number;
  server_time: string;
  entry_currency_baselines?: EntryCurrencyBaseline[];
  hawala_baselines?: unknown;
};

export type PullResult = { pulled: number; pendingApply?: true };

// A signed event can wait for a missing prerequisite for a long time. Don't
// replay the entire waiting set on every five-second poll. New pages, manual
// refreshes and a failed sweep all bypass this idle retry interval.
const IDLE_RETRY_MS = 60_000;
const lastSweepAt = new Map<string, number>();

async function hasPendingProjection(vaultId: string): Promise<boolean> {
  const db = await getDb();
  // idx_event_log_quarantine covers the unapplied, non-tombstoned rows.
  const row = await db.getFirstAsync(
    `SELECT 1 FROM event_log WHERE vault_id = ?
       AND applied_at IS NULL AND tombstone_reason IS NULL
       AND server_acked_at IS NOT NULL AND rejected_at IS NULL
     UNION ALL SELECT 1 FROM app_meta WHERE (key=? AND value='applying') OR key GLOB ? LIMIT 1`,
    vaultId,
    `vault_restore:${vaultId}`,
    `${RECURRING_PULL_PREFIX}${vaultId}:*`,
  );
  return row != null;
}

/** Runs within the captured session. Return true if an explicit refresh
 * should report that some downloaded changes are still waiting to apply. */
async function projectPending(
  vaultId: string,
  changed: boolean,
  manual: boolean,
): Promise<boolean> {
  const age = Date.now() - (lastSweepAt.get(vaultId) ?? -Infinity);
  if (!changed && !manual && age >= 0 && age < IDLE_RETRY_MS) return false;
  try {
    if (!changed && !(await hasPendingProjection(vaultId))) {
      lastSweepAt.set(vaultId, Date.now());
      return false;
    }
    const { pendingApply } = await sweepVaultNow(vaultId);
    lastSweepAt.set(vaultId, Date.now());
    return pendingApply;
  } catch (err) {
    // The event log is the durable retry queue. Even an empty next poll
    // must retry if the local transaction or sweep failed.
    lastSweepAt.delete(vaultId);
    console.warn(`[sync.pull] post-pull sweep failed for ${vaultId.slice(0, 8)}`, err);
    return true;
  }
}

type PullOptions = { deferProjection?: boolean; retryPending?: boolean; onPage?: () => void };

export function pullEvents(
  vaultId: string,
  expected?: SessionSnapshot,
  options?: PullOptions,
): Promise<PullResult> {
  return withSyncPriority(() => pullWithPriority(vaultId, expected, options));
}

async function pullWithPriority(
  vaultId: string,
  expected?: SessionSnapshot,
  options?: PullOptions,
): Promise<PullResult> {
  const session = expected ?? (await captureCurrentSession());
  const jwt = session.jwt;
  if (!jwt) {
    return { pulled: 0 };
  }
  function apply<T>(work: () => Promise<T>): Promise<T> {
    return applyForCurrentSession(session, work);
  }

  const baseUrl = await getBackendUrl();
  // Remember this before reading the cursor. A concurrent successful drain
  // may release the durable marker while our older page is still in flight.
  const key = "history_check_320:" + vaultId;
  const guard = "portable_pull:" + vaultId;
  const portable = await apply(() => applyEventMutex.runExclusive(async () =>
    !!await (await getDb()).getFirstAsync(
      "SELECT 1 FROM app_meta WHERE key=? OR (key=? AND json_extract(value,'$.through')=0)",
      guard, key,
    ),
  ));
  let cursor = await getLastPulledServerSeq(vaultId);
  let totalPulled = 0;
  // Older cloud restores gave money a synthetic clock based on the row's last
  // edit, which may actually belong to its note. Ask for precise accepted money
  // only while that placeholder remains. Never hold local locks over a request.
  let requestCurrencyBaselines = await apply(() =>
    applyEventMutex.runExclusive(async () => needsEntryCurrencyBaselines(await getDb(), vaultId)),
  );
  let requestHawalaBaselines = await apply(() =>
    applyEventMutex.runExclusive(async () => needsHawalaRecovery(await getDb(), vaultId)),
  );

  // Drain to has_more=false. The scheduler will catch SessionExpired /
  // transient errors and back off.
  //
  // Each page is DURABLY INGESTED (ingestBatch → event_log rows, applied_at
  // NULL) before the cursor advances — so the cursor is a "durably-ingested"
  // watermark and can never skip an event that isn't on disk. The actual apply
  // happens via the sweep AFTER the full drain (one fixpoint pass that resolves
  // create-before-amend / membership-before-entry ordering at once), so a page
  // whose person hasn't arrived yet doesn't block the entries that depend on it.
  let ingestedAny = false;
  let repairedAny = false;
  async function acceptPage(batch: PullResponse): Promise<void> {
    if (batch.events.length > 0) {
      await ingestBatch(vaultId, batch.events, portable);
      ingestedAny = true;
      totalPulled += batch.events.length;
    }

    // Ingest first: an acknowledged local amendment is now safe to reconcile.
    // Commit metadata before advancing the cursor or sweeping quarantined
    // corrections; independent fields/history are protected by the helper.
    const currencyBaselines = batch.entry_currency_baselines;
    if (currencyBaselines !== undefined) {
      const repaired = await applyEventMutex.runExclusive(async () => {
        const db = await getDb();
        let changed = 0;
        await db.withTransactionAsync(async () => {
          changed = await applyEntryCurrencyBaselines(db, vaultId, currencyBaselines);
        });
        return changed;
      });
      requestCurrencyBaselines = false;
      if (repaired > 0) {
        repairedAny = true;
        // Listeners only see committed rows, in the same current session.
        emitLedgerApplied(vaultId, "remote");
      }
    }

    if (requestHawalaBaselines && batch.hawala_baselines !== undefined) {
      const changed = await applyEventMutex.runExclusive(async () => {
        const db = await getDb();
        let count = 0;
        await db.withTransactionAsync(async () => {
          count = await recoverHawalaTallies(db, vaultId, batch.hawala_baselines);
        });
        return count;
      });
      requestHawalaBaselines = false;
      if (changed) {
        repairedAny = true;
        emitLedgerApplied(vaultId, "remote");
      }
    }
    if (batch.next_after_server_seq > cursor) {
      cursor = batch.next_after_server_seq;
      await setLastPulledServerSeq(vaultId, cursor);
    }
  }

  for (;;) {
    await apply(async () => {});
    try {
      const batch = await fetchOnePage(
        baseUrl,
        jwt,
        vaultId,
        cursor,
        DEFAULT_BATCH_LIMIT,
        session,
        requestCurrencyBaselines,
        !!options?.retryPending,
        requestHawalaBaselines,
      );
      if (batch.events.length || batch.has_more) options?.onPage?.();
      const barrier = switchSequence(batch.events);
      if (barrier) {
        const { fetchSnapshot, restoreFromSnapshot } = await import("../restore");
        const snapshot = await fetchSnapshot({ defaultVaultId: vaultId, session });
        if (!snapshot) throw new Error("rial_snapshot_missing");
        assertRialSnapshot(snapshot, barrier);
        if (options?.deferProjection) {
          // Readmission must verify its signed membership pair first. Leave
          // the cursor before the switch until an ordinary authorized pull.
          await apply(() => ingestPulledEvents((snapshot.membership_events ?? []).map(e =>
            mapPulledWireToEvent(e as unknown as PulledWireEvent, vaultId)), Date.now()));
          return { pulled: totalPulled };
        }
        if (ingestedAny) await apply(() => projectPending(vaultId, true, false));
        // A lost push reply can leave the very same signed event in this
        // page and in the outbox. Only the authenticated server, never a
        // nearby peer or a matching amount, can supply this receipt.
        await apply(() => applyEventMutex.runExclusive(async () => {
          const db = await getDb();
          await db.withTransactionAsync(async () => {
            for (const e of batch.events) {
              if (!e.event_sig_b64 || !e.signer_device_pubkey || e.server_seq >= barrier) continue;
              await db.runAsync(
                `UPDATE event_log SET server_acked_at=? WHERE vault_id=? AND event_id=?
                  AND device_id=? AND event_sig_b64=? AND signer_device_pubkey=?
                  AND event_type=? AND target_id=? AND server_acked_at IS NULL AND rejected_at IS NULL`,
                Date.now(), vaultId, e.event_id, e.device_id, e.event_sig_b64,
                e.signer_device_pubkey, e.event_type, e.target_id,
              );
            }
          });
        }));
        const result = await restoreFromSnapshot(snapshot, { session, setActiveDefault: false });
        await apply(async () => { emitLedgerApplied(vaultId, "remote"); });
        cursor = await getLastPulledServerSeq(vaultId);
        if (cursor < barrier) throw new Error("rial_snapshot_incomplete");
        totalPulled += batch.events.length + result.ingested_events;
        repairedAny = true;
        break;
      }
      await apply(() => acceptPage(batch));
      if (!batch.has_more) break;
    } catch (err) {
      // A failed later page must not hide earlier committed ones until the
      // next app launch. Never project a deferred proof or undo a denial.
      if (
        (ingestedAny || repairedAny) &&
        !options?.deferProjection &&
        !(err instanceof SessionExpiredError || err instanceof VaultNotRegisteredError)
      ) {
        await apply(() => projectPending(vaultId, true, false));
      }
      throw err;
    }
  }

  // A returning member verifies its exact owner-approved pair against the
  // downloaded signed chain before any visibility mirror is restored.
  if (options?.deferProjection) return { pulled: totalPulled };

  // Only an ordinary, fully drained pull can establish a portable backup's
  // boundary. A disconnect after any page must leave both markers intact.
  if (portable && cursor > 0) {
    await apply(() => applyEventMutex.runExclusive(async () => {
      const db = await getDb();
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `UPDATE app_meta SET value=json_object('through',?,'due',0,
             'entries',(SELECT coalesce(max(rowid),0) FROM entries),
             'people',(SELECT coalesce(max(rowid),0) FROM relationships),
             'events',(SELECT coalesce(max(rowid),0) FROM event_log))
           WHERE key=? AND json_extract(value,'$.through')=0`,
          cursor, key,
        );
        await db.runAsync("DELETE FROM app_meta WHERE key=?", guard);
      });
    }));
  }

  // The drain completed without a vault_archived 403 — if this vault carried
  // a server-driven archive mirror, the owner has unarchived; lift it.
  const pendingApply = await apply(async () => {
    await clearServerArchiveMirrorIfProbing(vaultId).catch((err) => {
      if (__DEV__) console.warn("[sync.pull] archive-probe clear failed", err);
    });
    return projectPending(vaultId, ingestedAny || repairedAny, !!options?.retryPending);
  });

  // Additive recovery for clients whose older snapshots predated internal
  // notes. It never alters the regular pull cursor or prevents tally sync.
  for (const recover of [syncPersonNotesHistory, syncTallyNotesHistory, syncCustomerNumbersHistory]) {
    try {
      await recover(vaultId, session);
    } catch {
      if (__DEV__) console.warn("[sync.pull] note history recovery will retry");
    }
  }
  return pendingApply ? { pulled: totalPulled, pendingApply: true } : { pulled: totalPulled };
}

async function fetchOnePage(
  baseUrl: string,
  jwt: string,
  vaultId: string,
  afterServerSeq: number,
  limit: number,
  session: SessionSnapshot,
  requestCurrencyBaselines = false,
  bypassCache = false,
  requestHawalaBaselines = false,
): Promise<PullResponse> {
  const currencyHeaders = await currencyRequestHeaders(await getDb(), vaultId);
  // Never let a failed readiness check interfere with ordinary pulls.
  const waiting = await applyEventMutex.runExclusive(async () => {
    const db = await getDb();
    return await hasRialWork(db, vaultId) || await hasWaitingReview(db, vaultId);
  }).catch(() => true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PULL_TIMEOUT_MS);

  const url =
    `${baseUrl}/v1/sync/pull` +
    `?vault_id=${encodeURIComponent(vaultId)}` +
    `&after_server_seq=${afterServerSeq}` +
    `&limit=${limit}&rial_pending=${waiting ? 1 : 0}` +
    (requestCurrencyBaselines ? "&entry_currency_baselines=1" : "") +
    (requestHawalaBaselines ? "&hawala_baselines=1" : "");

  let res: Response;
  let body: PullResponse | undefined;
  let code = "";
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        ...currencyHeaders,
        ...(bypassCache ? { "Cache-Control": "no-cache" } : {}),
        Accept: "application/json",
        "Accept-Encoding": "gzip",
        Authorization: `Bearer ${jwt}`,
      },
      signal: controller.signal,
    });
    // Keep the deadline through the response body. Receiving the headers
    // alone doesn't mean a weak connection has delivered this page.
    if (res.ok) {
      body = (await res.json()) as PullResponse;
    } else if (res.status === 403) {
      try {
        const parsed = (await res.json()) as { error_code?: string };
        code = parsed.error_code ?? "";
      } catch {
        // A legacy bodyless 403 retains the registration-pending meaning.
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new SyncTimeoutError("pull request timed out");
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
  // 403 has several distinct meanings, disambiguated by the body's error_code:
  //
  //   "vault_unknown" (or a legacy bodyless 403) → the server has no accepted
  //     owner membership for this vault yet (never registered via POST
  //     /v1/vaults). Typed so the scheduler kicks a registration sweep +
  //     retries on the normal cadence instead of treating it as "unexpected"
  //     (blind backoff + a crash report every tick) — and so a pre-registration
  //     tick doesn't bury the cycle before push can stamp the backup indicator.
  //     The scheduler registers the active vault before pulling (see syncOnce →
  //     ensureVaultRegistered), so this is the residual safety net.
  //
  //   "not_member" → the vault EXISTS server-side and OUR membership is
  //     revoked. This is the only channel by which a removed member's device
  //     can learn of its own removal: the server revokes the ACL row in the
  //     same tx that stores the vault_member_removed event, so this device
  //     403s before it could ever pull that event. Without local handling the
  //     app kept showing editor role and accepted writes that could never sync
  //     — silent permanent divergence. Mark our own mirror row revoked (flag
  //     only, ZERO ledger-data deletion) so the existing left-vault
  //     affordances take over, then fall through to the same soft error so
  //     the scheduler stays on the normal cadence (no hot retry, no crash
  //     report).
  if (res.status === 403) {
    if (code === "visibility_restricted") {
      const { markLimitedVault } = await import("../limited-access");
      await markLimitedVault(vaultId, session);
      // A denied pull cannot run the usual post-sync configuration refresh.
      // The listing supplies the current online seat without sending a log.
      const { listVaults } = await import("../vault-api");
      await listVaults(session).catch(() => undefined);
      throw new VaultNotRegisteredError("full history unavailable for this role");
    }
    if (code === "not_member") {
      await applyForCurrentSession(session, async () => {
        await markSelfMembershipRevoked(vaultId).catch((err) => {
          // Best-effort: a failed mirror write must not mask the 403 flow —
          // the next pull of this vault retries the revoke.
          if (__DEV__) console.warn("[sync.pull] self-revoke mirror write failed", err);
        });
        // A revoked membership supersedes any archive probe — stop pinging.
        await clearServerArchiveProbeFlag(vaultId).catch(() => {});
      });
      throw new VaultNotRegisteredError("membership revoked on server");
    }
    if (code === "vault_archived") {
      // The owner archived the kaata and we're a non-owner member: the server
      // cuts sync access but our MEMBERSHIP is intact. Archive locally —
      // NEVER self-revoke here: that flag is irreversible client-side and
      // turned every owner-side archive into a silent delete on members'
      // phones instead of a move to their archived list.
      await applyForCurrentSession(session, () => markVaultArchivedFromServer(vaultId)).catch(
        (err) => {
          if (__DEV__) console.warn("[sync.pull] local archive mirror write failed", err);
        },
      );
      throw new VaultNotRegisteredError("vault archived on server");
    }
    if (code === "device_removed") {
      // The account may have returned on another approved phone. This
      // install remains retired; do not revoke the whole account or alter
      // its independent archive state because this device was denied.
      throw new VaultNotRegisteredError("this device requires owner approval");
    }
    // vault_unknown / legacy bodyless 403: if we were probing a
    // server-archived vault, it has been purged — nothing left to probe.
    await applyForCurrentSession(session, () => clearServerArchiveProbeFlag(vaultId)).catch(
      () => {},
    );
    throw new VaultNotRegisteredError();
  }
  if (!res.ok) {
    throw new Error(`pull failed: ${res.status}`);
  }

  if (body?.vault_id !== vaultId || typeof body.has_more !== "boolean") {
    throw new Error("Invalid pull page or vault mismatch");
  }
  // Older empty replies may use null for an empty slice or zero for an
  // unchanged tip. Neither should reset the cursor or mask a forward jump.
  const empty = body.events === null || (Array.isArray(body.events) && body.events.length === 0);
  if (!body.has_more && empty) {
    if (body.next_after_server_seq == null || body.next_after_server_seq === 0) {
      body.next_after_server_seq = afterServerSeq;
    }
    if (body.events === null && body.next_after_server_seq === afterServerSeq) body.events = [];
  }
  if (!Array.isArray(body.events)) throw new Error("Invalid pull event list");
  // Redacted events can cause sequence gaps, including a completely empty
  // final page that advances the cursor. A non-empty page must end exactly
  // at its last event, and pagination must always make forward progress.
  const next = body.next_after_server_seq;
  if (
    !Number.isSafeInteger(next) ||
    next < afterServerSeq ||
    (body.has_more && next === afterServerSeq)
  ) {
    throw new Error("Invalid pull cursor");
  }
  let previous = afterServerSeq;
  for (const event of body.events) {
    if (
      !event?.event_id ||
      !Number.isSafeInteger(event.server_seq) ||
      event.server_seq <= previous
    ) {
      throw new Error("Invalid pull event sequence");
    }
    previous = event.server_seq;
  }
  if (body.events.length && previous !== next) throw new Error("Pull cursor skips returned events");
  if (body.entry_currency_baselines !== undefined) {
    // Validate the complete response before any page event or cursor is stored.
    // An older server omitting this optional field keeps the usual pull path.
    validateEntryCurrencyBaselines(vaultId, body.entry_currency_baselines);
  }
  return body;
}

// Durably INGEST one pulled page into event_log (applied_at=NULL). NO apply
// here — apply is the sweep's job after the full drain. This is the crux of the
// data-loss fix: an event that can't apply yet (its person/relationship hasn't
// arrived, the membership chain hasn't healed) still lands as a durable row and
// is retried by the sweep, instead of throwing inside applyEvent — which used
// to roll back the event_log INSERT and let the cursor skip it forever.
//
// ingestPulledEvents serializes the whole page in one transaction under
// applyEventMutex, marks each row server_acked (it IS on the server — we just
// pulled it) so it never re-pushes, and back-fills author_seq onto any
// pre-existing duplicate row.
async function ingestBatch(vaultId: string, wireEvents: WirePulledEvent[], portable: boolean): Promise<void> {
  const now = Date.now();
  const events = wireEvents.map((w) =>
    mapPulledWireToEvent(w as unknown as PulledWireEvent, vaultId),
  );
  await ingestPulledEvents(events, now, portable);
}

// Server said "not_member": revoke OUR OWN vault_members_mirror row so the
// device converges with the server's ACL. Guarded to rows that exist and are
// still active — a vault we never had a local membership row for (shouldn't
// happen for a not_member 403, but stay conservative) is left untouched. The
// write matches applyVaultMemberRemoved's mirror semantics (set revoked_at,
// never delete), and reuses the existing left-vault affordances end-to-end:
// listActiveVaults excludes revoked-membership vaults from the switcher, and
// healActiveVaultId moves the active pointer off the vault (so the scheduler's
// per-tick pull stops targeting it — back to syncing the surviving vaults).
// All ledger rows, events, and the vaults row itself are preserved.
export async function markSelfMembershipRevoked(vaultId: string): Promise<void> {
  const candidates = await resolveAccountIdCandidates(getAccountIdSync());
  if (candidates.length === 0) return;
  const db = await getDb();
  const placeholders = candidates.map(() => "?").join(",");
  const result = await db.runAsync(
    `UPDATE vault_members_mirror
        SET revoked_at = ?
      WHERE vault_id = ?
        AND account_id IN (${placeholders})
        AND revoked_at IS NULL`,
    Date.now(),
    vaultId,
    ...candidates,
  );
  if (result.changes === 0) return; // no active local membership — nothing to flip
  console.warn(`[sync.pull] server revoked our membership for ${vaultId.slice(0, 8)} — mirrored`);
  // Flip role-gated UI (useVaultRole / useActiveVaultCanWrite) on next render,
  // then repair the active-vault pointer immediately instead of waiting for
  // the next launch's heal pass.
  invalidateVaultRoleCache(vaultId);
  await healActiveVaultId();
}

// Server said "vault_archived": the owner archived the kaata and we're a
// non-owner member. Mirror the ARCHIVE onto the local vaults row (membership
// stays untouched — we're still a member). Reuses the existing archived-vault
// affordances end-to-end: listActiveVaults drops it from the switcher, the
// archived section shows it, and healActiveVaultId moves the active pointer
// off it. ZERO ledger-data deletion.
//
// The probe flag makes the mirror TWO-WAY: fullBackupSweep keeps pulling
// flagged vaults (a member can't sync an archived vault any other way — it's
// never the active vault after the heal, and the sweep's normal filter skips
// clean archived vaults), and the first pull that comes back 200 proves the
// owner unarchived → clearServerArchiveMirrorIfProbing lifts the local
// archive and the kaata returns to the switcher. Without the probe the
// member's copy would stay archived FOREVER after an owner-side unarchive.
// The flag marks the archive as SERVER-driven — a local/owner-chosen archive
// never sets it, so this machinery can never lift an archive the user chose.
const SERVER_ARCHIVE_PROBE_PREFIX = "server_archived_probe:";

export async function markVaultArchivedFromServer(vaultId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, '1')`,
    SERVER_ARCHIVE_PROBE_PREFIX + vaultId,
  );
  const result = await db.runAsync(
    `UPDATE vaults
        SET archived_at = ?, updated_at = ?
      WHERE id = ? AND archived_at IS NULL`,
    Date.now(),
    Date.now(),
    vaultId,
  );
  if (result.changes === 0) return; // already archived locally — nothing to do
  console.warn(`[sync.pull] server reports vault ${vaultId.slice(0, 8)} archived — mirrored`);
  await healActiveVaultId();
}

// A successful pull on a probe-flagged vault proves the server no longer
// archives us out (an archived vault would have 403'd vault_archived above):
// the owner unarchived. Lift the server-driven local archive so the kaata
// reappears. No-op for vaults without the flag — a locally-chosen archive is
// never lifted by sync.
export async function clearServerArchiveMirrorIfProbing(vaultId: string): Promise<void> {
  const db = await getDb();
  const flag = await db.getFirstAsync<{ value: string }>(
    `SELECT value FROM app_meta WHERE key = ? LIMIT 1`,
    SERVER_ARCHIVE_PROBE_PREFIX + vaultId,
  );
  if (flag?.value !== "1") return;
  const result = await db.runAsync(
    `UPDATE vaults SET archived_at = NULL, updated_at = ? WHERE id = ? AND archived_at IS NOT NULL`,
    Date.now(),
    vaultId,
  );
  await db.runAsync(`DELETE FROM app_meta WHERE key = ?`, SERVER_ARCHIVE_PROBE_PREFIX + vaultId);
  if (result.changes > 0) {
    console.warn(`[sync.pull] server unarchived vault ${vaultId.slice(0, 8)} — restored locally`);
  }
}

// Drop the probe flag without touching the vault row — used when the probe
// became moot (membership revoked, vault purged).
async function clearServerArchiveProbeFlag(vaultId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM app_meta WHERE key = ?`, SERVER_ARCHIVE_PROBE_PREFIX + vaultId);
}

function parseRetryAfter(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return n * 1000;
  return null;
}
