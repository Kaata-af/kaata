// lib/recovery.ts
//
// M5 — multi-vault, provider-agnostic recovery (docs/m5-recovery.md §3.2). The
// "one year of data" promise: a factory-reset phone that signs in (Google now,
// OTP later — both resolve to the same account_id) gets EVERY vault back.
//
// Flow per the recovery model (§4): the new device is a NEW REPLICA of the
// existing member account — fresh device key, pins the ORIGINAL anchor, binds
// as a new DEVICE via the server witness. It does NOT re-anchor as owner.
//
//   1. ensure + register THIS device's fresh key (once; the witness 404s
//      without a device_keys row).
//   2. GET /v1/vaults → every vault the account belongs to (with its anchor).
//   3. per vault: snapshot+tail+membership-chain restore (pins the original
//      anchor) → witnessed vault_device_added (so this device can author+mesh).
//   4. pick ONE active/default vault after the loop (restoreFromSnapshot no
//      longer claims it per-vault).
//
// One vault failing must not abort the others. Server sync works the moment a
// vault row + cursor exist; the witnessed bind + restored membership chain are
// what additionally let the recovered device MESH.

import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";

import { checkIn } from "./api";
import { assertLegacyCurrencyMatches } from "./currency-metadata";
import {
  applyForCurrentSession,
  captureCurrentSession,
  confirmSessionRefusal,
  SessionChangedError,
  type SessionSnapshot,
} from "./auth";
import { getAppMeta, getLocalSelf, setAppMeta } from "./db";
import { PERSONAL_BACKUP_JOINED_RECOVERY_KEY } from "./db-backup";
import { isPlaceholderSelfName, t } from "./i18n";
import {
  ACTIVE_VAULT_META_KEY,
  getAccountIdSync,
  getDb,
  getInstallIdSync,
  refreshAccountIdCache,
  setActiveVaultIdCache,
  setAppMetaInTx,
  setLocalSelfUserIdCache,
} from "./db-tx";
import { ensureInstallId } from "./install-id";
import { fetchSnapshot, restoreFromSnapshot } from "./restore";
import { parseVaultRole } from "./vault-roles";
import { SessionExpiredError, VaultNotRegisteredError } from "./sync/errors";
import { pullEvents } from "./sync/pull";
import { ensureDeviceKey, registerDeviceKey } from "./mesh/device-key";
import { scheduleSweep, sweepVaultNow } from "./projection/sweep";
import { syncAllTabs } from "./tabs/sync";
import { fetchMine } from "./tabs/api";
import { getTabLink } from "./tabs/db";
import { emitLedgerApplied } from "./ledger-events";
import {
  emitWitnessedSelfAdmission,
  JoinProofPendingError,
  witnessEmitPendingKey,
} from "./trust/backfill";
import { persistPinnedServerPubkeys } from "./trust/proof";
import { listVaults, type VaultListing } from "./vault-api";

export type RecoveryResult = {
  /** Restored ledgers plus online seats and retained archive metadata. */
  recovered: string[];
  /** vaults that errored — recovery continues past them. */
  failed: Array<{ vaultId: string; error: string }>;
  /** the vault selected active after recovery, or null if nothing recovered. */
  activeVaultId: string | null;
};

// Coarse recovery stages, surfaced to the UI so the restore screens can show a
// REAL (not faked) progress bar instead of an indeterminate spinner. The
// per-vault loop is the dominant cost, so the bulk of the 0..1 range is spent
// there; prep/list/finalize bookend it.
export type RecoveryProgressPhase = "preparing" | "listing" | "restoring" | "finalizing" | "done";

export type RecoveryProgress = {
  phase: RecoveryProgressPhase;
  /** Monotonic completion estimate in [0, 1]. Never regresses. */
  fraction: number;
  /** 1-based index of the vault currently restoring (0 outside the loop). */
  vaultIndex: number;
  /** Total live vaults being restored (0 until the listing resolves). */
  vaultTotal: number;
};

export type RecoverOptions = {
  /** Optional progress sink. A throwing sink can never break recovery. */
  onProgress?: (p: RecoveryProgress) => void;
  /** Prefer another restored book over this phone's blank setup book. */
  preferAnotherVault?: string;
  /** Deletion cancellation must keep its retry marker until every ledger is current. */
  requireComplete?: boolean;
  /** Deletion recovery includes retained owner archives and member archive metadata. */
  includeArchived?: boolean;
};

// Fraction anchors for the progress model. Prep + listing share the first slice;
// the per-vault loop owns the long middle; finalize closes it out.
const PROGRESS_LOOP_START = 0.16;
const PROGRESS_LOOP_END = 0.92;

// Longest a restore waits for shared accounts to pull (see the end of
// recoverAllVaults). A few accounts on a working link take a second or two.
const TAB_PULL_BUDGET_MS = 20_000;

/**
 * Recover every vault the signed-in account is a member of. Idempotent: safe to
 * re-run (restore is INSERT OR REPLACE / OR IGNORE; the witnessed bind diffs
 * against the already-chained state). Returns a per-vault outcome; never throws
 * for a single vault's failure (only for a total inability to list).
 */
export async function recoverAllVaults(opts: RecoverOptions = {}): Promise<RecoveryResult> {
  return recoverVaults(await captureCurrentSession(), opts, "all");
}

// A normal sweep can only sync local vaults. A failed restore may not even
// have created that row. Remember the exact failed IDs, never a request to
// import every future book on an account that may have chosen Start fresh.
export function recoveryPendingKey(accountId: string): string {
  return `vault_recovery_pending:${accountId}`;
}

export type MissingVaultOffer = {
  accountId: string;
  count: number;
  queue: () => Promise<void>;
};

// Background maintenance already fetched the roster. Only scan it for new
// owner books once an hour, including across restarts. An explicit refresh
// bypasses the clock and can also offer unrecognised shared books.
export async function findMissingVaults(
  session: SessionSnapshot,
  backgroundListing?: VaultListing[],
): Promise<MissingVaultOffer | null> {
  const { accountId } = session;
  if (!accountId || !session.jwt) return null;
  const eligible = async () =>
    (await getAppMeta("onboarding_step")) === "done" &&
    (await getAppMeta(`restore_skipped_for_account_${accountId}`)) !== "1" &&
    (await getAppMeta("account_deletion_cancelled")) !== accountId;
  if (!backgroundListing && !(await applyForCurrentSession(session, eligible))) return null;
  const listings = backgroundListing ?? (await listVaults(session));
  const key = recoveryPendingKey(accountId);
  const absent = async (ids: string[]) => {
    const db = await getDb();
    const rows = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM vaults WHERE archived_at IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM app_meta WHERE key='vault_restore:' || vaults.id AND value='downloading'
        ) UNION SELECT vault_id AS id FROM vault_members_mirror
        WHERE account_id = ? AND revoked_at IS NOT NULL`,
      accountId,
    );
    const existing = new Set(rows.map((row) => row.id));
    for (const id of (await getAppMeta(key))?.split(",") ?? []) existing.add(id);
    return ids.filter((id) => !existing.has(id));
  };
  const ids = await applyForCurrentSession(session, async () => {
    if (!(await eligible())) return [];
    const checkedKey = `owner_books_checked:${accountId}`;
    const now = Date.now();
    const last = Number(await getAppMeta(checkedKey));
    if (backgroundListing && last > 0 && now >= last && now - last < 3_600_000) return [];
    const candidates = listings.filter(
      (v) =>
        v.archived_at_ms == null &&
        !v.visibility?.own_entries_only &&
        !v.visibility?.hide_members &&
        !v.visibility?.hide_totals &&
        (!backgroundListing || v.role === "owner"),
    );
    const missing = await absent(candidates.map((v) => v.vault_id));
    const owned = new Set(candidates.filter((v) => v.role === "owner").map((v) => v.vault_id));
    const queue = missing.filter((id) => owned.has(id));
    if (queue.length) {
      const pending = new Set((await getAppMeta(key))?.split(",").filter(Boolean));
      for (const id of queue) pending.add(id);
      await setAppMeta(key, [...pending].join(","));
    }
    await setAppMeta(checkedKey, String(now));
    return missing.filter((id) => !owned.has(id));
  });
  if (!ids.length) return null;
  return {
    accountId,
    count: ids.length,
    queue: () =>
      applyForCurrentSession(session, async () => {
        if (!(await eligible())) return;
        // Recheck local state on confirmation. The retry also revalidates
        // the account's membership against the server before importing.
        const pending = new Set((await getAppMeta(key))?.split(",").filter(Boolean));
        for (const id of await absent(ids)) pending.add(id);
        if (pending.size) await setAppMeta(key, [...pending].join(","));
      }),
  };
}

const retrying = new Map<number, Promise<boolean>>();

/** Share a retry between a Home refresh and the background sweep. Recheck
 * membership against a fresh listing, and leave the current book selected. */
export async function retryPendingVaultRecovery(session: SessionSnapshot): Promise<boolean> {
  const { accountId, bindingVersion } = session;
  if (!session.jwt || !accountId) return true;
  const running = retrying.get(bindingVersion);
  if (running) return running;
  const retry = (async () => {
    const pending = await applyForCurrentSession(session, async () => {
      const ids = await getAppMeta(recoveryPendingKey(accountId));
      if (!ids || (await getAppMeta("onboarding_step")) !== "done") return null;
      return (await getAppMeta("account_deletion_cancelled")) !== accountId ? ids : null;
    });
    if (!pending) return true;
    const ids = new Set(pending.split(",").filter(Boolean));
    const result = await recoverVaults(session, {}, ids);
    return result.failed.length === 0;
  })();
  retrying.set(bindingVersion, retry);
  try {
    return await retry;
  } finally {
    retrying.delete(bindingVersion);
  }
}

/**
 * Runs from the normal online sweep after a personal ZIP restore. A failed
 * listing or pull leaves the marker for the next sweep, including after reboot.
 */
export async function recoverPersonalBackupMemberships(session: SessionSnapshot): Promise<void> {
  const { recovered, failed } = await recoverVaults(session, { includeArchived: true }, "joined");
  await applyForCurrentSession(session, async () => {
    for (const id of recovered) emitLedgerApplied(id, "remote");
    if (!failed.length) await setAppMeta(PERSONAL_BACKUP_JOINED_RECOVERY_KEY, "");
  });
}

// A downloaded book needs a successful discovery for its own perspective.
// Until then no tab_link could mean either "private" or "not discovered yet".
// Once bound, the normal per-link readiness rules cover unfinished tab pulls.
export async function finishVaultDownload(
  session: SessionSnapshot,
  vault: string,
  pendingApply: boolean,
  strict = false,
): Promise<void> {
  const key = `vault_restore:${vault}`;
  const downloading = await applyForCurrentSession(session, async () =>
    (await getAppMeta(key)) === "downloading",
  );
  if (!downloading && !strict) return;
  const mine = await fetchMine(vault);
  await applyForCurrentSession(session, async () => {
    const db = await getDb();
    for (const t of mine.tabs) {
      if (t.vault_id !== vault || !t.relationship_id) continue;
      const link = await getTabLink(t.tab.id, vault);
      const relationship = await db.getFirstAsync(
        "SELECT 1 FROM relationships WHERE id = ? AND vault_id = ? LIMIT 1",
        t.relationship_id, vault,
      );
      if (!relationship || !link || link.vault_id !== vault ||
          link.relationship_id !== t.relationship_id || link.role !== t.role ||
          (strict && link.last_synced_at == null) ||
          (link.last_synced_at != null && (link.rev < t.tab.rev ||
            link.closed_at !== t.tab.closed_at_ms ||
            (link.closed_reason ?? null) !== (t.tab.closed_reason ?? null))))
        throw new Error("shared_account_incomplete");
    }
    if (!downloading) return;
    if (pendingApply) {
      await db.runAsync("UPDATE app_meta SET value='applying' WHERE key=? AND value='downloading'", key);
      scheduleSweep(vault);
    } else {
      await db.runAsync("DELETE FROM app_meta WHERE key=? AND value='downloading'", key);
    }
    emitLedgerApplied(vault, "remote");
  });
}

async function recoverVaults(
  session: SessionSnapshot,
  opts: RecoverOptions,
  scope: "all" | "joined" | ReadonlySet<string>,
): Promise<RecoveryResult> {
  function apply<T>(work: () => Promise<T>): Promise<T> {
    return applyForCurrentSession(session, work);
  }
  await apply(async () => {});
  const recovered: string[] = [];
  const drained = new Map<string, boolean>();
  const failed: RecoveryResult["failed"] = [];

  // Progress emitter. `vaultTotal` is captured by reference and filled in once
  // the listing resolves. `lastFraction` enforces monotonicity so a later,
  // smaller estimate can never visibly rewind the bar.
  const onProgress = opts.onProgress;
  let vaultTotal = 0;
  let lastFraction = 0;
  const emit = (phase: RecoveryProgressPhase, fraction: number, vaultIndex = 0) => {
    if (!onProgress) return;
    const f = Math.max(lastFraction, Math.min(1, fraction));
    lastFraction = f;
    try {
      onProgress({ phase, fraction: f, vaultIndex, vaultTotal });
    } catch (err) {
      // A misbehaving sink must never abort recovery.
      if (__DEV__) console.warn("[recovery] onProgress threw", err);
    }
  };

  emit("preparing", 0.02);

  // Fresh device key, registered with the server, BEFORE any witness call.
  await apply(() => ensureDeviceKey());
  try {
    await registerDeviceKey();
  } catch (err) {
    console.warn("[recovery] registerDeviceKey failed (witnessed bind may 404)", err);
  }
  await apply(async () => {});
  emit("preparing", 0.05);

  // M5 (review fix — HIGH): PIN the server witness keys BEFORE ingesting any
  // witnessed membership events. A factory-reset device has EMPTY pinned keys;
  // without this, a recovered STAFF member's witnessed vault_member_added (and
  // therefore its own device-bind) quarantines as unknown_actor and can't heal
  // until an incidental later sweep. The launch BackgroundCheckIn that normally
  // pins them RACES this restore — so we do our own awaited check-in here.
  await pinServerWitnessKeys(session);
  emit("listing", 0.1);

  let listings: VaultListing[];
  try {
    listings = await listVaults(session);
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    // The legacy Restore screen calls signOut() when a message contains
    // "401" or "unauthor". Never pass server prose (or a stale refusal)
    // through to that destructive path. Verify and clear only this token.
    const refused = err instanceof Error && "status" in err && err.status === 401;
    const ended = refused && await confirmSessionRefusal(session.jwt).catch(() => false);
    return {
      recovered,
      failed: [{ vaultId: "*", error: ended ? "session_expired" : "vault_list_failed" }],
      activeVaultId: null,
    };
  }
  await apply(async () => {});

  // Online seats count as restored once their switcher item is available.
  // They need the same local self profile for onboarding, but never a local
  // ledger, an active pointer, a full snapshot or a membership mirror.
  const online = scope === "all" ? listings.filter((v) => v.archived_at_ms == null &&
    (v.visibility?.own_entries_only || v.visibility?.hide_members || v.visibility?.hide_totals)) : [];
  const live = listings.filter(
    (v) =>
      !v.visibility?.own_entries_only && !v.visibility?.hide_members && !v.visibility?.hide_totals &&
      (opts.includeArchived || v.archived_at_ms == null) &&
      (scope === "all" || (scope === "joined" ? v.role !== "owner" : scope.has(v.vault_id))),
  );
  vaultTotal = live.length;
  // Per-vault width of the loop's slice of the bar (0 when nothing to restore).
  const slice = live.length > 0 ? (PROGRESS_LOOP_END - PROGRESS_LOOP_START) / live.length : 0;
  emit("listing", 0.14);

  // Ensure the local-self identity row exists BEFORE any vault's events apply.
  // The self user is never event-sourced, so the server stores every
  // relationship with user_a_id="" (and every entry with proposed_by_user_id="");
  // relationships.user_a_id is NOT NULL REFERENCES users(id) with foreign_keys=ON,
  // so applying a person_added/snapshot relationship while no self row exists
  // violates the FK and the contact is DROPPED. That is exactly why a fresh-install
  // restore (no self yet) comes back with empty contacts/tallies, while a home
  // sign-in (self already exists) restores fine. We mint a fresh-UUID self up front
  // and remap the empty server reference to it (restoreFromSnapshot for the
  // snapshot path; applyPersonAdded resolves the existing self row for the pull
  // path). Returns null when there's nothing to restore.
  const localSelf = live.length + online.length > 0 ? await apply(() => ensureLocalSelfForRestore()) : null;
  const localSelfId = localSelf?.id ?? null;

  // An archive or leave supersedes a queued retry, even when it happened
  // while the pull was in flight. Only explicit recovery may repair an old
  // local revocation. Call inside the session lock.
  const blocked = async (id: string) => {
    if (typeof scope === "string") return false;
    const db = await getDb();
    return !!(await db.getFirstAsync(
      `SELECT 1 FROM vaults WHERE id = ? AND archived_at IS NOT NULL
       UNION ALL SELECT 1 FROM vault_members_mirror
        WHERE vault_id = ? AND account_id = ? AND revoked_at IS NOT NULL LIMIT 1`,
      id,
      id,
      session.accountId,
    ));
  };
  let vaultIdx = 0;
  const restoreOne = async (v: VaultListing) => {
    // Base fraction for this vault's slice; sub-steps below advance within it.
    const base = PROGRESS_LOOP_START + vaultIdx * slice;
    emit("restoring", base, vaultIdx + 1);
    try {
      if (v.archived_at_ms != null && v.role !== "owner") {
        // Archive stops sharing for nonowners. Preserve its visible archived
        // shell/membership without bypassing the server's historical read ACL.
        await apply(async () => {
          await seedVaultFromListing(v);
          await healSelfMembershipFromListing(v);
          await preserveListingArchive(v);
        });
        recovered.push(v.vault_id);
        vaultIdx++;
        emit(
          "restoring",
          PROGRESS_LOOP_START + vaultIdx * slice,
          Math.min(vaultIdx + 1, vaultTotal),
        );
        return;
      }
      // Background retries must not replace newer local data with a snapshot.
      // The event stream also recovers a fresh install on a connection where
      // the full snapshot times out but smaller pull pages still fit.
      const snapshot =
        scope === "all"
          ? await fetchSnapshot({
              defaultVaultId: v.vault_id,
              session,
              fallbackToEvents: true,
            })
          : null;
      let pendingApply = false;
      const restoreKey = `vault_restore:${v.vault_id}`;
      if (snapshot) {
        const seeded = await restoreFromSnapshot(snapshot, {
          setActiveDefault: false,
          waitForPull: true,
          localSelfId,
          session,
        });
        pendingApply = !seeded.ok;
      } else {
        // No server snapshot yet (cron lag / brand-new / low-activity vault —
        // the snapshot endpoint 404s until the cron or push-threshold builds
        // one). Seed a minimal vault row from the listing, pinning the original
        // anchor, so it's recognized + mesh-eligible.
        const seeded = await apply(async () => {
          if (await blocked(v.vault_id)) return false;
          await seedVaultFromListing(v);
          return true;
        });
        if (!seeded) return;
      }
      // Snapshot base is in; the pull below brings the tail. ~half the slice.
      emit("restoring", base + slice * 0.45, vaultIdx + 1);
      // CRITICAL (fixes "kaata restored but contacts + entries missing"): pull
      // the vault's FULL event history to completion now, so the ledger is
      // populated when recovery finishes — not just the vault shell. The
      // no-snapshot path above seeds ONLY the vault row; without this pull the
      // kaata restores EMPTY and only fills in if/when a later sync tick happens
      // to cover it. pullEvents drains to has_more=false; a freshly-seeded vault
      // has cursor 0 so it fetches everything. Idempotent after a snapshot
      // restore (events dedupe by event_id; the cursor skips what's already in).
      // Keep established books usable offline. A newly seeded book must
      // reach the final page before it can be published.
      let startedPage = false;
      try {
        const result = await pullEvents(v.vault_id, session, {
          retryPending: true,
          onPage: () => {
            startedPage = true;
          },
        });
        pendingApply = !!result.pendingApply;
      } catch (err) {
        if (err instanceof SessionChangedError) throw err;
        if (
          opts.requireComplete ||
          !snapshot ||
          (await apply(() => getAppMeta(restoreKey))) === "downloading" ||
          startedPage ||
          err instanceof SessionExpiredError ||
          err instanceof VaultNotRegisteredError
        )
          throw err;
        console.warn(`[recovery] initial pull failed for ${v.vault_id.slice(0, 8)}`, err);
      }
      if (opts.includeArchived) await apply(() => preserveListingArchive(v));
      // Heal OUR OWN membership mirror row against the authoritative server
      // listing. This vault being IN the listing means the server holds an
      // ACTIVE membership for this account — so a locally-revoked self row is
      // a stale client-side wipe (the old blanket sign-in revoke, or a
      // pre-vault_archived not_member 403 that self-revoked on an archive)
      // and must be lifted or the kaata stays hidden forever even though
      // we're still a member. Chain events can't fix it: they were applied
      // long ago and dedupe. A genuinely-removed member never reaches here —
      // the server excludes revoked memberships from GET /v1/vaults.
      try {
        const allowed = await apply(async () => {
          if (await blocked(v.vault_id)) return false;
          await healSelfMembershipFromListing(v);
          return true;
        });
        if (!allowed) return;
      } catch (err) {
        if (err instanceof SessionChangedError || typeof scope !== "string") throw err;
        console.warn(`[recovery] membership heal failed for ${v.vault_id.slice(0, 8)}`, err);
      }
      // Ledger pulled; only the (best-effort) membership binds remain.
      emit("restoring", base + slice * 0.8, vaultIdx + 1);
      // Re-key ownership to the recovered account FIRST. A pre-sign-in local-CA
      // vault's chain owner is keyed by a device-key sentinel (the original
      // anchor), which is gone after a reinstall — so the role-gate doesn't
      // recognize the recovered Google account as owner, the device self-admission
      // barrier rejects ("Your role changed" toast), and the chain/server diverge.
      // When the SERVER confirms THIS account owns the vault (v.role === 'owner'),
      // emit a real owner admission so the chain + gate agree and the subsequent
      // self-admission binds. Strictly gated to server-confirmed-owner → it can
      // never be a self-promotion. Best-effort; runs before emitWitnessedSelfAdmission.
      try {
        await apply(() => reestablishOwnerIfConfirmed(v));
      } catch (err) {
        if (err instanceof SessionChangedError) throw err;
        console.warn(`[recovery] owner re-key failed for ${v.vault_id.slice(0, 8)}`, err);
      }
      // Bind THIS device into the chain so it can author + mesh. Best-effort:
      // server read/write works via account ACL without it.
      try {
        await emitWitnessedSelfAdmission(v.vault_id, { session });
        await apply(() => setAppMeta(witnessEmitPendingKey(v.vault_id), ""));
      } catch (err) {
        if (err instanceof SessionChangedError) throw err;
        // M5 (review fix — MED): leave the pending flag set so ensureChainBackfill
        // (home mount / sync scheduler) retries the bind next session — e.g. if
        // the pin check-in above was offline and the witnessed events quarantined.
        await apply(() => setAppMeta(witnessEmitPendingKey(v.vault_id), "1")).catch(() => {});
        if (!(err instanceof JoinProofPendingError))
          console.warn(
            `[recovery] witnessed device-bind failed for ${v.vault_id.slice(0, 8)}`,
            err,
          );
      }
      await apply(async () => {
        // A missing dependency may just have arrived via admission. Retry
        // locally even if the follow-up request failed on a weak connection.
        if (pendingApply) {
          try {
            pendingApply = (await sweepVaultNow(v.vault_id)).pendingApply;
          } catch {
            // Keep the durable queue and the unknown state on a failed sweep.
          }
        }
      });
      if (typeof scope !== "string" && !pendingApply) {
        // An unrelated slow book must not delay a verified background addition.
        try {
          await finishVaultDownload(session, v.vault_id, false);
          recovered.push(v.vault_id);
          return;
        } catch (err) {
          if (err instanceof SessionChangedError) throw err;
          // The bounded sweep below can still supply absent bindings.
        }
      }
      drained.set(v.vault_id, pendingApply);
    } catch (err) {
      if (err instanceof SessionChangedError) throw err;
      failed.push({
        vaultId: v.vault_id,
        error: err instanceof Error ? err.message : String(err),
      });
      console.warn(`[recovery] vault ${v.vault_id.slice(0, 8)} failed`, err);
    }
    // Close this vault's slice regardless of outcome so a single failure
    // doesn't strand the bar; the next vault picks up from here.
    vaultIdx++;
    emit("restoring", PROGRESS_LOOP_START + vaultIdx * slice, Math.min(vaultIdx + 1, vaultTotal));
  };

  // Retry two independent downloads at a time, publishing each as soon as
  // it finishes. Keep explicit snapshot restores ordered for progress and
  // default selection. SQLite writes are still serialized by session.
  if (typeof scope === "string") {
    for (const v of live) await restoreOne(v);
  } else {
    const remaining = live.values();
    const worker = async () => {
      for (const v of remaining) await restoreOne(v);
    };
    await Promise.all([worker(), worker()]);
  }

  emit("finalizing", PROGRESS_LOOP_END);

  // Mutual tabs (docs/mutual-tab-design.md D10/§4.6): tab_links is a
  // device-only table the snapshot never carried, so a reinstalled phone
  // has none. The server knows which tabs this account's parties are bound
  // to; re-fetch them now that the relationships they hang off exist again,
  // and PULL them too. Reconcile alone inserts each link empty (rev 0), so a
  // shared contact restored with no tallies until the tab loop's next sweep,
  // up to a minute later: the review instructions' first step would have
  // found nothing to accept. syncAllTabs reconciles first, never rejects,
  // and skips when offline.
  //
  // BOUNDED. The sweep has bounded concurrent pulls (15 s timeout each), and
  // it is the tab loop's shared promise, which can run again if a foreground
  // tick lands mid-sweep: awaited bare, a slow link or a kaata with many
  // shared accounts kept the restore at "Finishing up" indefinitely. Past the
  // budget the sweep carries on in the background and its rows appear as they
  // land.
  let budget: ReturnType<typeof setTimeout> | undefined;
  let tabSweepTimedOut = false;
  try {
    await Promise.race([
      syncAllTabs(),
      new Promise<void>((resolve) => {
        budget = setTimeout(() => {
          tabSweepTimedOut = true;
          resolve();
        }, TAB_PULL_BUDGET_MS);
      }),
    ]);
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    if (opts.requireComplete)
      failed.push({ vaultId: "*tabs*", error: err instanceof Error ? err.message : String(err) });
    console.warn("[recovery] tab sync failed (tab loop retries)", err);
  } finally {
    clearTimeout(budget);
  }
  await apply(async () => {});

  // Publish each newly seeded book only after discovery. Keep a failed
  // book in the account's retry journal, without blocking successful books.
  for (const v of live) {
    const id = v.vault_id;
    if (!drained.has(id)) continue;
    const pending = drained.get(id)!;
    try {
      if (tabSweepTimedOut && opts.requireComplete) throw new Error("shared_account_timeout");
      await finishVaultDownload(session, id, pending, !!opts.requireComplete);
    } catch (err) {
      if (err instanceof SessionChangedError) throw err;
      failed.push({ vaultId: opts.requireComplete ? "*tabs*" : id, error: "shared_account_incomplete" });
      continue;
    }
    if (pending) failed.push({ vaultId: id, error: "pending_apply" });
    else recovered.push(id);
    if (typeof scope !== "string" || pending) await apply(async () => emitLedgerApplied(id, "remote"));
  }

  // Pick ONE active/default after the loop: the original default if it was
  // recovered, else the account's canonical kaata from sign-in (its oldest
  // owned one), else the first recovered vault. The listing is newest first, so
  // without the middle step a fresh install opened whichever kaata was created
  // last: in the shared store-review account, an empty one a previous reviewer
  // made, instead of the demo kaata the review instructions describe.
  let activeVaultId: string | null = null;
  await apply(async () => {
    const activeRecovered = recovered.filter((id) =>
      live.some((v) => v.vault_id === id && v.archived_at_ms == null),
    );
    if (
      activeRecovered.length > 0 &&
      (scope === "all" || !(await getAppMeta(ACTIVE_VAULT_META_KEY)))
    ) {
      const originalDefault = await getAppMeta("default_vault_id");
      const accountDefault = await getAppMeta("signin_default_vault_id");
      const alternatives = activeRecovered.filter((id) => id !== opts.preferAnotherVault);
      const choices = alternatives.length ? alternatives : activeRecovered;
      activeVaultId =
        originalDefault && choices.includes(originalDefault)
          ? originalDefault
          : accountDefault && choices.includes(accountDefault)
            ? accountDefault
            : choices[0];
      await setAppMeta(ACTIVE_VAULT_META_KEY, activeVaultId);
      await setAppMeta("default_vault_id", activeVaultId);
      setActiveVaultIdCache(activeVaultId);
      // Refine the JUST-MINTED self's display name from the restored, event-sourced
      // shop_profile.owner_name (the self row was minted pre-loop with only the
      // Google name available). Gated on `minted` so we NEVER clobber the name on an
      // already-onboarded device (the home sign-in path, where the self pre-existed
      // and the user may have set a name different from their shop owner_name).
      if (localSelf?.minted) await refineLocalSelfName(localSelf.id);
    }

    // M5 (review fix — MED): sweep each recovered vault so any witnessed
    // membership/device events that quarantined during ingest (e.g. the pin
    // landed mid-flight) re-evaluate against the now-pinned witness keys and
    // apply immediately, rather than waiting for an incidental later pull.
    for (const vaultId of recovered) scheduleSweep(vaultId);
    if (scope !== "joined" && !opts.requireComplete && session.accountId) {
      const key = recoveryPendingKey(session.accountId);
      const previous = await getAppMeta(key);
      // A complete listing is authoritative. An absent or archived ID is
      // dropped, but a failed listing returned earlier without touching this
      // journal. A newer explicit restore always owns its new queue.
      const next = failed.map((failure) => failure.vaultId).join(",");
      if (scope === "all") {
        // A first install where every book failed is still at the restore
        // choice. Don't import anything if the user goes on to start fresh.
        if (recovered.length || online.length || (await getAppMeta("onboarding_step")) === "done") {
          if ((previous ?? "") !== next) await setAppMeta(key, next);
        }
      } else {
        if (previous === [...scope].join(",") && previous !== next) await setAppMeta(key, next);
      }
    }
  });

  emit("done", 1);
  return { recovered: [...recovered, ...online.map((row) => row.vault_id)], failed, activeVaultId };
}

/**
 * Materialize a freshly-JOINED vault (via online invite-accept) into local state
 * so it is visible and syncable.
 *
 * The /v1/vaults/invites/accept response carries only {vault_id, vault_name,
 * role}; nothing in the accept path creates the local `vaults` row. The home
 * screen builds its vault list from that table, so without a row it can't see
 * the joined vault and silently reverts the active pointer — the member can
 * neither view nor sync the shared ledger. This seeds the row from the
 * authoritative GET /v1/vaults listing (or a snapshot when one already exists)
 * and pulls the event history (membership chain + ledger), exactly like the
 * no-snapshot branch of recoverAllVaults for a single vault.
 *
 * Idempotent (INSERT OR IGNORE + event dedupe), so re-accepting / re-launching
 * is safe. Best-effort: returns false if the vault couldn't be seeded (e.g. a
 * brief read-after-write lag where the accept committed but the listing hasn't
 * caught up). The caller should still set the active pointer in that case — the
 * next launch's reconcile/recovery seeds the row later.
 */
/**
 * Instant, OFFLINE-PROOF seed of a just-joined vault from the accept
 * response itself ({vault_id, vault_name, role} — no server round-trip that
 * can fail). This is what kills the "joined kaata flashes then vanishes"
 * bug: recoverJoinedVault's full materialization (listing + snapshot + pull)
 * can fail on a network blip right after the accept, and the vault row it
 * would have created is what the switcher/heal logic needs. The new row
 * and download marker commit together. The retry journal owns the remaining
 * work until the book has drained the pull and verified shared bindings.
 *
 * Details:
 *   - registered_with_server_at is stamped so reconcileVaultRegistrations
 *     never tries to POST-register someone else's vault as ours.
 *   - Our own vault_members_mirror row (role from the accept response —
 *     invites only mint editor/viewer, never owner) doubles as the
 *     joined-vault marker the reconcile ownership guard checks.
 *   - INSERT OR IGNORE everywhere: re-running after a successful full
 *     materialization is a no-op.
 */
export async function seedJoinedVaultMinimal(
  vaultId: string,
  vaultName: string,
  role: string,
  currencies: { currency?: string; legacy_currency?: string; default_entry_currency?: string } = {},
): Promise<void> {
  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  if (!accountId) return; // accept requires sign-in; purely defensive
  const now = Date.now();
  const db = await getDb();
  const { applyEventMutex } = await import("./projection");
  await applyEventMutex.runExclusive(() => db.withTransactionAsync(async () => {
    await markNewDownload(db, vaultId);
    await assertLegacyCurrencyMatches(db, vaultId, currencies.legacy_currency);
    await db.runAsync(
      `INSERT OR IGNORE INTO vaults
         (id, name, currency, legacy_currency,default_entry_currency,created_at, updated_at, archived_at,
          is_default, account_id, registered_with_server_at,
          vault_epoch, hlc_logical, hlc_wall_ms, vault_trust_anchor_pubkey)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, 0, 0, 0, NULL)`,
      vaultId,
      vaultName,
      currencies.currency ?? currencies.legacy_currency ?? "AFN",
      currencies.legacy_currency ?? currencies.currency ?? "AFN",
      currencies.default_entry_currency ?? currencies.currency ?? "AFN",
      now,
      now,
      accountId,
      now,
    );
    // Roles v2: accept any of the five known roles; an UNKNOWN literal clamps
    // DOWN to viewer (never up to editor — a restricted role must degrade to
    // read-only). Server-validated accept responses only send invite-grantable
    // roles today (editor/viewer/clerk).
    const safeRole = parseVaultRole(role) ?? "viewer";
    // Self display name, so the joiner's own Members row shows their name from
    // the first frame. Guarded: a restore-minted placeholder ("You") must not
    // masquerade as a real name. NULL is fine — the server listing heal
    // (healMemberNamesFromListing) fills it as soon as a reconcile runs.
    const selfName = (await getLocalSelf().catch(() => null))?.name?.trim() || null;
    await db.runAsync(
      `INSERT OR IGNORE INTO vault_members_mirror
         (vault_id, account_id, role, accepted_at, revoked_at, display_name)
       VALUES (?, ?, ?, ?, NULL, ?)`,
      vaultId,
      accountId,
      safeRole,
      now,
      selfName && !isPlaceholderSelfName(selfName) ? selfName : null,
    );
  }));
}

/** Metadata only for an explicitly accepted, owner-approved return. Never
 * clears a prior removal, changes an existing anchor, or unarchives a book. */
export async function prepareMemberReadmissionVault(
  vaultId: string,
  session: SessionSnapshot,
): Promise<boolean> {
  const listing = (await listVaults(session)).find(
    (item) => item.vault_id === vaultId && item.archived_at_ms == null,
  );
  if (!listing?.vault_trust_anchor_pubkey) return false;
  const anchor = listing.vault_trust_anchor_pubkey;
  return applyForCurrentSession(session, async () => {
    await ensureLocalSelfForRestore();
    const db = await getDb();
    const { applyEventMutex } = await import("./projection");
    return applyEventMutex.runExclusive(async () => {
      let ready = false;
      await db.withTransactionAsync(async () => {
        const existed = await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM vaults WHERE id = ?",
          vaultId,
        );
        await insertVaultFromListing(db, listing, session.accountId!);
        if (!existed) {
          await db.runAsync(
            "UPDATE sync_state SET last_pulled_server_seq = 0, last_pull_at = NULL WHERE vault_id = ?",
            vaultId,
          );
        }
        // No membership row is interpreted as implicit solo ownership.
        // This tombstone keeps the book hidden until owner proof projects.
        await db.runAsync(
          `INSERT OR IGNORE INTO vault_members_mirror
          (vault_id,account_id,role,accepted_at,revoked_at) VALUES (?,?,'viewer',NULL,?)`,
          vaultId,
          session.accountId!,
          Date.now(),
        );
        const row = await db.getFirstAsync<{ vault_trust_anchor_pubkey: string | null }>(
          "SELECT vault_trust_anchor_pubkey FROM vaults WHERE id = ?",
          vaultId,
        );
        if (row?.vault_trust_anchor_pubkey && row.vault_trust_anchor_pubkey !== anchor)
          throw new Error("Return invitation cannot replace the Kaata trust anchor");
        if (!row?.vault_trust_anchor_pubkey)
          await db.runAsync(
            "UPDATE vaults SET vault_trust_anchor_pubkey = ? WHERE id = ? AND vault_trust_anchor_pubkey IS NULL",
            anchor,
            vaultId,
          );
        ready = true;
      });
      return ready;
    });
  });
}

export async function recoverJoinedVault(
  vaultId: string,
  expectedSession?: SessionSnapshot,
): Promise<boolean> {
  const session = expectedSession ?? (await captureCurrentSession());
  function apply<T>(work: () => Promise<T>): Promise<T> {
    return applyForCurrentSession(session, work);
  }
  // The accepting user is already signed-in + onboarded, so a local-self row
  // exists; call defensively (no-op when present) so a pulled relationship/entry
  // can never violate the users FK mid-apply (see ensureLocalSelfForRestore).
  const { id: localSelfId } = await apply(() => ensureLocalSelfForRestore());

  let listings: VaultListing[];
  let pinnedMissingAnchor = false;
  try {
    listings = await listVaults(session);
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    console.warn("[recovery] joined-vault listing failed", err);
    return false;
  }
  await apply(async () => {});

  const v = listings.find((x) => x.vault_id === vaultId && x.archived_at_ms == null);
  // The online workspace owns enrollment, and the listing itself is its
  // switcher entry. Never seed a local mirror, even on a retry after a crash.
  if (v?.visibility?.own_entries_only || v?.visibility?.hide_members || v?.visibility?.hide_totals)
    return true;
  if (!v) {
    // Accept committed server-side but the listing doesn't reflect it yet (rare
    // read-after-write lag). The caller still sets the pointer; the next launch
    // recovery/reconcile will seed the row.
    console.warn("[recovery] joined vault absent from listing", vaultId.slice(0, 8));
    return false;
  }

  try {
    const snapshot = await fetchSnapshot({ defaultVaultId: v.vault_id, session, fallbackToEvents: true });
    if (snapshot) {
      await restoreFromSnapshot(snapshot, { setActiveDefault: false, waitForPull: true, localSelfId, session });
    } else {
      pinnedMissingAnchor = await apply(() => seedVaultFromListing(v));
    }
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    // Transient snapshot transport errors already select paginated pull.
    // Never turn a refusal or a failed local transaction into a fresh seed.
    console.warn("[recovery] joined vault seed deferred", err);
    return false;
  }

  // Retain the invite journal until all pages and bindings are present.
  try {
    const result = await pullEvents(v.vault_id, session, { retryPending: true });
    await finishVaultDownload(session, v.vault_id, !!result.pendingApply);
    if (result.pendingApply) return false;
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    console.warn("[recovery] joined vault initial pull failed", err);
    return false;
  }

  // Same self-row + member-name reconcile the full-recovery loop does — the
  // join path was skipping it, which left the joiner's Members tab rendering
  // role labels ("Owner") until some later full recovery ran.
  try {
    await apply(() => healSelfMembershipFromListing(v));
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    console.warn("[recovery] joined vault membership heal failed", err);
  }
  if (pinnedMissingAnchor) await retryPinnedVaultAdmission(v.vault_id, session);
  await apply(async () => {});

  return true;
}

/**
 * Reconcile OUR OWN vault_members_mirror row with the server listing — the
 * server's authoritative "you are an active member with role R" answer. Writes
 * ONLY the signed-in account's row (never other members', never other
 * accounts'): upserts it active with the listing's role, preserving an
 * existing accepted_at/display_name. Follows the same non-chain-writer
 * precedent as pair-scan's self row and auth.ts's owner seeding; role-gate
 * decisions read the event chain, not the mirror, so this affects visibility
 * and UI role display only — it can never grant chain authority.
 */
async function healSelfMembershipFromListing(v: VaultListing): Promise<void> {
  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  if (!accountId) return;
  // Roles v2: unknown role literals clamp DOWN to viewer, never up.
  const role = parseVaultRole(v.role) ?? "viewer";
  const db = await getDb();
  const result = await db.runAsync(
    `INSERT INTO vault_members_mirror (vault_id, account_id, role, accepted_at, revoked_at)
     VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(vault_id, account_id) DO UPDATE SET
       role        = excluded.role,
       revoked_at  = NULL,
       accepted_at = COALESCE(vault_members_mirror.accepted_at, excluded.accepted_at)`,
    v.vault_id,
    accountId,
    role,
    Date.now(),
  );
  if (result.changes > 0) {
    // Flip role-gated UI (useVaultRole / vault switcher) on next render in
    // case this lifted a stale local revocation.
    const { invalidateVaultRoleCache } = await import("./use-vault-role");
    invalidateVaultRoleCache(v.vault_id);
  }
  await healMemberNamesFromListing(v);
}

/**
 * Fold the listing's member display names into the mirror. NAMES ONLY for
 * other members — roles and revocation state of OTHER accounts stay driven
 * by the event chain (and healSelfMembershipFromListing for self), so this
 * can never move authority; it only fixes the members screen showing role
 * labels ("Owner"/"Editor") where a person's name belongs. FILL-BLANKS-ONLY:
 * a name already in the mirror (QR pair, admission-event payload — both
 * user-chosen, often Dari) always beats the server's accounts.name (often
 * a latinized Google profile name); the listing only names rows that would
 * otherwise render as role labels. Placeholder-guarded: the server can echo
 * a restore-minted "You" back via the installs.self_name fallback, and
 * stamping it would both regress the row and risk genesis backfill signing
 * it into an immutable event. Old backends omit `members` entirely → no-op.
 */
export async function healMemberNamesFromListing(v: VaultListing): Promise<void> {
  if (!v.members || v.members.length === 0) return;
  const db = await getDb();
  for (const m of v.members) {
    const name = m.name?.trim();
    if (!m.account_id || !name || isPlaceholderSelfName(name)) continue;
    await db.runAsync(
      `UPDATE vault_members_mirror SET display_name = ?
        WHERE vault_id = ? AND account_id = ? AND display_name IS NULL`,
      name,
      v.vault_id,
      m.account_id,
    );
  }
}

/**
 * Do one awaited check-in to fetch + PIN the server witness pubkeys, so
 * witnessed membership events ingested during recovery verify (not quarantine).
 * Best-effort: offline → witnessed events quarantine and heal on the next
 * check-in + sweep (the per-vault retry flag + the end-of-recovery sweep cover
 * that case).
 */
export async function pinServerWitnessKeys(session?: SessionSnapshot): Promise<void> {
  try {
    const installId = await ensureInstallId();
    const resp = await checkIn({
      install_id: installId,
      app_version: Constants.expoConfig?.version ?? "0.0.0",
      platform: Platform.OS === "android" ? "android" : Platform.OS === "ios" ? "ios" : "web",
      device_locale: "en",
    });
    const serverKeys = resp.mesh_server_pubkeys;
    if (serverKeys?.primary) {
      const pin = () => persistPinnedServerPubkeys(serverKeys.primary, serverKeys.rotation);
      if (session) await applyForCurrentSession(session, pin);
      else await pin();
    }
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    console.warn(
      "[recovery] witness-key pin check-in failed — witnessed events may quarantine until the next check-in",
      err,
    );
  }
}

/**
 * Seed a minimal vault row from a /v1/vaults listing when no snapshot exists
 * yet — pins the original anchor so the vault is mesh-eligible; no cursor is
 * set, so the next pull fetches every event (incl. the membership chain) from
 * server_seq 0.
 */
async function markNewDownload(db: Awaited<ReturnType<typeof getDb>>, id: string) {
  if (await db.getFirstAsync("SELECT 1 FROM vaults WHERE id=?", id)) return;
  await setAppMetaInTx(db, `vault_restore:${id}`, "downloading");
  await db.runAsync(
    "UPDATE sync_state SET last_pulled_server_seq=0, last_pull_at=NULL WHERE vault_id=?",
    id,
  );
}

async function seedVaultFromListing(v: VaultListing): Promise<boolean> {
  // NEVER seed with a null account_id — a vault row with account_id NULL is
  // invisible to account-scoped local queries (a real data-loss path). The
  // cache can be cold here if the launch check-in raced this restore, so
  // re-prime from app_meta; if there's STILL no account, skip seeding (we're
  // mid-recovery for a signed-in account, so this is purely defensive — the
  // snapshot path or a later sweep will pick the vault up once primed).
  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  if (!accountId) {
    console.warn("[recovery] skip seed — no account_id resolved", v.vault_id.slice(0, 8));
    return false;
  }
  // registered_with_server_at is set (the server already knows this vault — it
  // came back from GET /v1/vaults), so the reconcile loop won't re-POST it.
  const db = await getDb();
  const { applyEventMutex } = await import("./projection");
  await applyEventMutex.runExclusive(() => db.withTransactionAsync(async () => {
    if (v.archived_at_ms == null) await markNewDownload(db, v.vault_id);
    await insertVaultFromListing(db, v, accountId);
  }));
  // Invite acceptance already seeded this id with a NULL anchor. INSERT OR
  // IGNORE leaves that minimal row intact, so enrich it explicitly; otherwise
  // the downloaded genesis remains quarantined even after the pull cursor
  // reaches the end of the server log.
  return pinMissingVaultAnchorFromListing(v, accountId);
}

async function insertVaultFromListing(
  db: Awaited<ReturnType<typeof getDb>>,
  v: VaultListing,
  accountId: string,
): Promise<void> {
  await assertLegacyCurrencyMatches(db, v.vault_id, v.legacy_currency);
  await db.runAsync(
    `INSERT OR IGNORE INTO vaults
       (id, name, currency,legacy_currency,default_entry_currency,created_at, updated_at, archived_at,
        is_default, account_id, registered_with_server_at,
        vault_epoch, hlc_logical, hlc_wall_ms, vault_trust_anchor_pubkey)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?)`,
    v.vault_id,
    v.name,
    v.currency ?? "AFN",
    v.legacy_currency ?? v.currency ?? "AFN",
    v.default_entry_currency ?? v.currency ?? "AFN",
    v.created_at_ms,
    v.created_at_ms,
    v.archived_at_ms ?? null,
    accountId,
    v.created_at_ms,
    v.vault_epoch,
    v.vault_trust_anchor_pubkey ?? null,
  );
}

/** Recover an older acceptance that left neither a local book nor a journal.
 * The authorized listing proves this account's accepted invitation. The seed
 * restores visibility and the original pin, while signed admission still runs
 * through the ordinary proof and publication checks. */
export async function seedMissingInviteVault(v: VaultListing, accountId: string): Promise<boolean> {
  if (
    v.joined_by_invite !== true ||
    v.archived_at_ms != null ||
    !v.vault_trust_anchor_pubkey ||
    (await getAppMeta(`restore_skipped_for_account_${accountId}`)) === "1" ||
    (v.role !== "editor" && v.role !== "clerk" && v.role !== "viewer" &&
      !(v.role === "manager" && typeof v.admin_invite_event_id === "string" &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v.admin_invite_event_id)))
  )
    return false;

  const db = await getDb();
  const { applyEventMutex } = await import("./projection");
  return applyEventMutex.runExclusive(async () => {
    const existing = await db.getFirstAsync(
      `SELECT 1 FROM vaults WHERE id = ?
         UNION ALL SELECT 1 FROM vault_members_mirror WHERE vault_id = ?
         LIMIT 1`,
      v.vault_id,
      v.vault_id,
    );
    if (existing) return false;
    // This publishes a self-ID cache. Keep it outside the rollback boundary.
    await ensureLocalSelfForRestore();
    await db.withTransactionAsync(async () => {
      await insertVaultFromListing(db, v, accountId);
      await db.runAsync(
        `INSERT INTO vault_members_mirror (vault_id, account_id, role, accepted_at)
         VALUES (?, ?, ?, ?)`,
        v.vault_id,
        accountId,
        v.role,
        Date.now(),
      );
      await setAppMetaInTx(db, `vault_restore:${v.vault_id}`, "downloading");
      // Include interrupted listing-based joins in the ordinary durable retry.
      const key = recoveryPendingKey(accountId);
      const pending = new Set((await getAppMeta(key))?.split(",").filter(Boolean));
      pending.add(v.vault_id);
      await setAppMetaInTx(db, key, [...pending].join(","));
      // A dangling cursor from the interrupted join must not skip genesis.
      await db.runAsync(
        "UPDATE sync_state SET last_pulled_server_seq = 0, last_pull_at = NULL WHERE vault_id = ?",
        v.vault_id,
      );
      await setAppMetaInTx(db, witnessEmitPendingKey(v.vault_id), "1");
    });
    return true;
  });
}

/**
 * One-way enrichment from an authoritative signed-in vault listing. Callers
 * must hold applyForCurrentSession for the session that fetched the listing.
 * An existing pin, another account's private row, and revoked memberships are
 * never changed. Sweep already-downloaded proofs when the pin becomes usable:
 * an empty incremental pull would not otherwise retry them.
 */
export async function pinMissingVaultAnchorFromListing(
  v: VaultListing,
  accountId: string,
): Promise<boolean> {
  const db = await getDb();
  await assertLegacyCurrencyMatches(db, v.vault_id, v.legacy_currency);
  const anchor = v.vault_trust_anchor_pubkey;
  if (!accountId || !anchor || (v.archived_at_ms != null && v.role !== "owner")) return false;
  const { applyEventMutex } = await import("./projection");
  let changed = false;
  await applyEventMutex.runExclusive(() =>
    db.withTransactionAsync(async () => {
      const result = await db.runAsync(
        `UPDATE vaults SET vault_trust_anchor_pubkey = ?
      WHERE id = ? AND vault_trust_anchor_pubkey IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM vault_members_mirror removed
           WHERE removed.vault_id = vaults.id AND removed.account_id = ?
             AND removed.revoked_at IS NOT NULL
        )
        AND (
          account_id = ? OR EXISTS (
            SELECT 1 FROM vault_members_mirror m
             WHERE m.vault_id = vaults.id AND m.account_id = ?
               AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
          )
        )`,
        anchor,
        v.vault_id,
        accountId,
        accountId,
        accountId,
      );
      changed = result.changes > 0;
      if (changed) {
        // The NULL-anchor fallback may have skipped the member's own admission
        // because their minimal mirror row was already present. Persist its
        // existing retry marker atomically with the pin, before any sweep or
        // network attempt; a crash cannot leave this repair half recorded.
        await setAppMetaInTx(db, witnessEmitPendingKey(v.vault_id), "1");
      }
    }),
  );
  if (!changed) return false;
  await sweepVaultNow(v.vault_id);
  return true;
}

/** Finish a changed-pin repair outside the session mutex (the witness is HTTP). */
export async function retryPinnedVaultAdmission(
  vaultId: string,
  session: SessionSnapshot,
): Promise<void> {
  try {
    await ensureDeviceKey();
    const { getDevicePubkey } = await import("./mesh/device-key");
    const { getLocalMembershipState } = await import("./trust/proof");
    const allowed = await applyForCurrentSession(session, async () => {
      if (!session.accountId) return false;
      const db = await getDb();
      const removed = await db.getFirstAsync<{ one: number }>(
        `SELECT 1 AS one FROM vault_members_mirror
          WHERE vault_id = ? AND account_id = ? AND revoked_at IS NOT NULL`,
        vaultId,
        session.accountId,
      );
      if (removed) return false;
      const state = await getLocalMembershipState(vaultId);
      const pubkey = getDevicePubkey();
      return (
        !state?.members.get(session.accountId)?.removed &&
        !(pubkey && state?.devices.get(pubkey)?.removed)
      );
    });
    if (!allowed) return;
    await emitWitnessedSelfAdmission(vaultId, { session });
    await applyForCurrentSession(session, () => setAppMeta(witnessEmitPendingKey(vaultId), ""));
  } catch (err) {
    if (err instanceof SessionChangedError) throw err;
    // Retain the durable marker. Existing backfill retries the same protocol;
    // it never bypasses a server refusal or a removed member/device.
    if (!(err instanceof JoinProofPendingError))
      console.warn("[recovery] changed-anchor admission retry deferred", err);
  }
}

/** Repair pre-journal joins already visible on this phone, even with a valid
 * immutable anchor. An accepted REST row is not proof that this device ever
 * published its admission. Call only under the listing's captured session. */
export async function queueIncompleteJoinedVault(
  v: VaultListing,
  accountId: string,
): Promise<boolean> {
  if (v.role === "owner" || v.archived_at_ms != null || !v.vault_trust_anchor_pubkey) return false;
  const db = await getDb();
  const local = await db.getFirstAsync<{ id: string }>(
    `SELECT v.id FROM vaults v JOIN vault_members_mirror m ON m.vault_id = v.id
      WHERE v.id = ? AND v.archived_at IS NULL AND m.account_id = ?
        AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL LIMIT 1`,
    v.vault_id,
    accountId,
  );
  if (!local) return false; // no implicit cloud restore or access to private rows
  const { getDevicePubkey } = await import("./mesh/device-key");
  const { getLocalMembershipState, PROOF_BUNDLE_CAP } = await import("./trust/proof");
  const { MEMBERSHIP_EVENT_TYPES } = await import("./trust/chain");
  const types = [...MEMBERSHIP_EVENT_TYPES];
  const count = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM event_log WHERE vault_id = ? AND tombstone_reason IS NULL
      AND event_type IN (${types.map(() => "?").join(",")})`,
    v.vault_id,
    ...types,
  );
  if ((count?.count ?? 0) > PROOF_BUNDLE_CAP) return false;
  const state = await getLocalMembershipState(v.vault_id);
  const pubkey = getDevicePubkey();
  const member = state?.members.get(accountId);
  const device = pubkey ? state?.devices.get(pubkey) : null;
  if (member?.removed || device?.removed) return false;
  const published = await getLocalMembershipState(v.vault_id, true);
  const publishedMember = published?.members.get(accountId);
  const publishedDevice = pubkey ? published?.devices.get(pubkey) : null;
  if (
    published?.hasGenesis &&
    publishedMember &&
    !publishedMember.removed &&
    publishedDevice &&
    !publishedDevice.removed &&
    publishedDevice.account_id === accountId &&
    publishedDevice.device_id === getInstallIdSync()
  )
    return false;
  await setAppMeta(witnessEmitPendingKey(v.vault_id), "1");
  // Missing genesis may be beyond a caught-up cursor after an interrupted
  // restore. Re-run the existing safe snapshot/pull path as well.
  if (!state?.hasGenesis) {
    const { markVaultMaterializePending } = await import("./vault-api");
    await markVaultMaterializePending(v.vault_id);
  }
  return true;
}

async function preserveListingArchive(v: VaultListing): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    "UPDATE vaults SET archived_at=? WHERE id=?",
    v.archived_at_ms ?? null,
    v.vault_id,
  );
}

/**
 * Ensure the local-self (is_local_self=1) user row exists BEFORE recovery applies
 * any vault's events, and return its id. The self user is never event-sourced, so
 * it is absent from every server snapshot AND the server stores every relationship
 * with user_a_id="" / every entry with proposed_by_user_id="" (the original self
 * id never round-trips). relationships.user_a_id is NOT NULL REFERENCES users(id)
 * with foreign_keys=ON, so a relationship can only be inserted once a self row
 * exists to point at. We mint a FRESH-UUID self (the original id is unrecoverable)
 * and the restore paths remap the empty server reference to it: the snapshot path
 * via restoreFromSnapshot(localSelfId), the pull path via applyPersonAdded's
 * existing-self-row lookup. No-op (returns the existing id) when a self row is
 * already present — the home-screen sign-in path, where the user onboarded first.
 *
 * Phone is left NULL (the caller's adoptAccountPhoneToSelf fills it post-restore
 * under its own UNIQUE-collision guard). The display name is seeded from the
 * Google name stashed at sign-in; refineLocalSelfName upgrades it to the restored
 * shop_profile.owner_name after the loop.
 */
async function ensureLocalSelfForRestore(): Promise<{ id: string; minted: boolean }> {
  const db = await getDb();
  const existing = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM users WHERE is_local_self = 1 LIMIT 1",
  );
  if (existing) {
    setLocalSelfUserIdCache(existing.id);
    return { id: existing.id, minted: false };
  }

  // No self row → mint one. Resolve account_id robustly (cache may be cold) so the
  // self row binds to the account; it self-heals on the next sign-in regardless.
  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  const pendingName = (await getAppMeta("onboarding_pending_name"))?.trim() || null;
  const googleSub = (await getAppMeta("account_google_sub")) || null;
  const selfId = Crypto.randomUUID();
  const now = Date.now();

  // Placeholder display_name: the Google name if we have it, else the user's own
  // localized "you" label (refined to owner_name post-restore). NOT NULL column,
  // so never empty. Phone NULL → the UNIQUE(phone_e164) constraint can't abort this.
  const displayName = pendingName || t("recovery.selfPlaceholderName");
  await db.runAsync(
    `INSERT INTO users (
       id, phone_e164, display_name, is_local_self, google_sub, account_id,
       created_at, updated_at, archived_at
     ) VALUES (?, NULL, ?, 1, ?, ?, ?, ?, NULL)`,
    selfId,
    displayName,
    googleSub,
    accountId,
    now,
    now,
  );
  setLocalSelfUserIdCache(selfId);
  console.warn(`[recovery] minted local-self ${selfId.slice(0, 8)} for restore`);
  return { id: selfId, minted: true };
}

/**
 * Upgrade the freshly-minted self's display_name to the restored, event-sourced
 * shop_profile.owner_name (the user's real in-app name) now that vaults are in.
 * Only touches a self row whose name is still the Google/placeholder seed; never
 * clobbers a name the user already had. Best-effort.
 */
async function refineLocalSelfName(selfId: string): Promise<void> {
  const db = await getDb();
  const ownerRow = await db.getFirstAsync<{ owner_name: string | null }>(
    `SELECT owner_name FROM shop_profile
      WHERE owner_name IS NOT NULL AND TRIM(owner_name) <> '' LIMIT 1`,
  );
  const ownerName = ownerRow?.owner_name?.trim();
  if (!ownerName) return;
  await db.runAsync(
    "UPDATE users SET display_name = ?, updated_at = ? WHERE id = ? AND is_local_self = 1",
    ownerName,
    Date.now(),
    selfId,
  );
}

/**
 * Re-establish the recovered account as a chain OWNER of a vault the server
 * confirms it owns. A pre-sign-in local-CA vault's owner is keyed in the chain by
 * a device-key sentinel (buildLocalAccountId of the original anchor); after a
 * reinstall that sentinel + its device key are gone, so the role-gate no longer
 * resolves the recovered Google account to owner, the vault_device_added
 * self-admission barrier rejects it ("Your role changed" toast), and the mesh
 * chain has no owner row for this account. Emitting a real owner
 * vault_member_added{accountId, owner} reconciles the local chain with the
 * server's confirmed ownership so the device binds + authors cleanly.
 *
 * SECURITY: gated STRICTLY to v.role === 'owner' — the SERVER's authoritative
 * answer from GET /v1/vaults. This is never a self-elevation: the server already
 * considers this account the owner; we only mirror that into the local chain.
 * Idempotent: skipped when this account is already an active (non-removed) chain
 * member. The local role-gate accepts the emission on its cold-start null-role
 * path; when it pushes, the server accepts it because the account IS the
 * already-registered owner.
 */
async function reestablishOwnerIfConfirmed(v: VaultListing): Promise<void> {
  if (v.role !== "owner") return;
  const accountId = getAccountIdSync();
  if (!accountId) return;
  const db = await getDb();
  // CRASH HEAL for the append→ack gap below: the append helper commits in its
  // own transaction, so a crash between it and the server-acked stamp leaves
  // the synthetic owner-add in the push outbox — the server would reject it
  // (membership_unverified) and permanently exile it via rejected_at. Stamp
  // any such orphan before the added/removed early-return can skip it. The
  // predicate (self-targeted + origin local + backfill_synthetic + no witness)
  // matches ONLY this function's emission: genesis self-admission carries no
  // backfill_synthetic, and the chain-backfill admissions skip the owner's own
  // account. Rejected rows are past saving — leave them for conflict review.
  await db.runAsync(
    `UPDATE event_log SET server_acked_at = ?
      WHERE vault_id = ? AND event_type = 'vault_member_added' AND target_id = ?
        AND origin = 'local' AND server_acked_at IS NULL AND rejected_at IS NULL
        AND json_extract(payload_json, '$.backfill_synthetic') = 1
        AND json_extract(payload_json, '$.witness') IS NULL`,
    Date.now(),
    v.vault_id,
    accountId,
  );
  const added = await db.getFirstAsync<{ event_id: string }>(
    `SELECT event_id FROM event_log
       WHERE vault_id = ? AND event_type = 'vault_member_added' AND target_id = ?
         AND applied_at IS NOT NULL AND quarantine_reason IS NULL
       LIMIT 1`,
    v.vault_id,
    accountId,
  );
  const removed = await db.getFirstAsync<{ event_id: string }>(
    `SELECT event_id FROM event_log
       WHERE vault_id = ? AND event_type = 'vault_member_removed' AND target_id = ?
         AND applied_at IS NOT NULL AND quarantine_reason IS NULL
       LIMIT 1`,
    v.vault_id,
    accountId,
  );
  // Already an active owner in the chain (added, not later removed) → nothing to do.
  if (added && !removed) return;
  const { appendVaultMemberAdded } = await import("./event-log");
  const { event_id } = await appendVaultMemberAdded({
    targetVaultId: v.vault_id,
    accountId,
    role: "owner",
    backfillSynthetic: true,
  });
  // LOCAL-ONLY: this admission exists purely to reconcile the LOCAL chain (so the
  // device self-admission barrier + role-gate resolve this account to owner). The
  // server already holds the canonical owner membership from registration, and a
  // PUSH of this synthetic, non-witnessed owner-add would be rejected
  // (membership_unverified) — exiling it via rejected_at and littering conflicts.
  // Mark it server-acked so it never enters the push outbox; its job is done once
  // it applies locally. NOT atomic with the append (the helper commits in its own
  // transaction) — a crash landing between the two is repaired by the crash-heal
  // UPDATE at the top of this function on the next recovery run.
  await db.runAsync(
    "UPDATE event_log SET server_acked_at = ? WHERE event_id = ?",
    Date.now(),
    event_id,
  );
  console.warn(`[recovery] re-keyed owner to recovered account for ${v.vault_id.slice(0, 8)}`);
}
