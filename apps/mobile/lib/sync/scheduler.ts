// The sync polling loop. Mounted reactively from _layout.tsx whenever
// account_id flips from null to non-null (i.e. after Google sign-in), and
// torn down on sign-out.
//
// Loop contract per plan C1:
//   1. Skip if offline.
//   2. Skip if no JWT (local-only mode).
//   3. Pull to has_more=false.
//   4. Then push.
//   5. Wait the configured interval (foreground or background), then repeat.
//
// On error:
//   - SessionExpiredError → clear JWT, say so once, keep ticking (syncOnce
//     no-ops while signed out and resumes on the next sign-in — see the
//     tick's catch).
//   - SyncTransientError / SyncTimeoutError / network error → exponential
//     backoff (1s, 2s, 4s, ..., capped 60s). Reset on first success.
//   - PermissionRejectedError → log, treat as soft failure.
//   - Anything else → log, treat as transient.

import { AppState } from "react-native";
import * as Network from "expo-network";

import {
  applyForCurrentSession,
  captureCurrentSession,
  clearLocalSession,
  getSessionJWT,
  hasPendingAccountDeletion,
  isSigningOut,
  SessionChangedError,
  type SessionSnapshot,
} from "../auth";
import { getActiveVaultIdSyncMaybe, getDb, getSessionAccountIdSync } from "../db-tx";
import {
  PermissionRejectedError,
  SessionExpiredError,
  SyncTimeoutError,
  SyncTransientError,
  VaultNotRegisteredError,
} from "./errors";
import { clearLastSyncError, recordLastSyncError } from "./last-error";
import { connectLiveChannel } from "./live";
import { pullEvents } from "./pull";
import { pushEvents } from "./push";
import { ensureVaultRegistered, fullBackupSweep } from "./reconcile";
import { onLedgerApplied } from "../ledger-events";
import type { MissingVaultOffer } from "../recovery";
import { refreshSharedAccounts, requestTabSync, syncAllTabs } from "../tabs/sync";

const FOREGROUND_INTERVAL_MS = 5_000;
const BACKGROUND_INTERVAL_MS = 30_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
// The per-tick syncOnce only covers the ACTIVE vault. The full sweep
// (register-reconcile + pull/push EVERY vault) runs on mount, on foreground
// resume, and every SWEEP_EVERY_N successful ticks (~1 min at the 5s
// foreground interval) so unregistered / non-active vaults still back up.
const SWEEP_EVERY_N = 12;
// Push-on-write: after a LOCAL edit, run a sync cycle within ~1s instead of
// waiting out the poll interval — matches the mesh channel's latency so the
// cloud channel is near-real-time too. Debounced to coalesce edit bursts.
const KICK_DEBOUNCE_MS = 1_000;
// Advisory vector convergence check every N successful cycles (M1).
const CONVERGENCE_EVERY_N = 60;
// Credit limits change rarely, and a policy save pokes the kaata's live
// subscribers: refresh them after a poke, else at most once a minute. Every
// 5 s tick used to re-download them, a round trip per tick on weak links
// (audit #5). A local save publishes through its own path at once.
const CREDIT_REFRESH_EVERY_MS = 60_000;
const creditRefreshDue = new Set<string>();
const creditRefreshedAt = new Map<string, number>();
function markCreditRefreshDue(vaultId: string): void {
  creditRefreshDue.add(vaultId);
}

export type SyncOnceResult = {
  pulled: number;
  pushed: number;
  rejected: number;
  duplicates: number;
  skipped?: "offline" | "signedOut";
  pendingApply?: boolean;
  pendingUpload?: boolean;
};

// Credit settings can take several network timeouts. Keep the ledger loop
// responsive to another member's writes while these requests finish.
const creditWork = new Map<string, Promise<void>>();
function refreshConfiguration(vaultId: string, session: SessionSnapshot): Promise<void> {
  const key = JSON.stringify([session.bindingVersion, session.accountId, vaultId]);
  const running = creditWork.get(key);
  if (running) return running;
  creditRefreshDue.delete(vaultId);
  creditRefreshedAt.set(vaultId, Date.now());
  const work = Promise.allSettled([
    import("../credit-limits").then((m) => m.refreshCreditPolicies(vaultId, session)),
    import("../credit-alerts").then((m) => m.refreshCreditAlerts(vaultId, session)),
    import("../member-credit-permissions").then((m) =>
      m.refreshMemberCreditPermissions(vaultId, session),
    ),
  ]).then(() => {
    creditWork.delete(key);
  });
  creditWork.set(key, work);
  return work;
}

// Runs one pull-then-push cycle for the given vault (or the active vault if
// not specified). Exposed for the "Sync now" row in ProfileSettingsSheet and
// for the dev replay-test harness.
export async function syncOnce(
  opts: {
    vaultId?: string;
    verifyConvergence?: boolean;
    retryPending?: boolean;
    backgroundConfiguration?: boolean;
  } = {},
): Promise<SyncOnceResult> {
  const vaultId = opts.vaultId ?? getActiveVaultIdSyncMaybe();
  if (!vaultId) {
    return { pulled: 0, pushed: 0, rejected: 0, duplicates: 0 };
  }

  const session = await captureCurrentSession();
  if (!session.jwt) {
    return { pulled: 0, pushed: 0, rejected: 0, duplicates: 0, skipped: "signedOut" };
  }

  const net = await Network.getNetworkStateAsync();
  if (net.isConnected === false || net.isInternetReachable === false) {
    return { pulled: 0, pushed: 0, rejected: 0, duplicates: 0, skipped: "offline" };
  }

  // Register the active vault server-side BEFORE pulling it (when it's an OWNED,
  // not-yet-registered vault). An unregistered owned vault 403s on pull, which
  // aborts this cycle before push can stamp last_push_at — the "Not backed up yet
  // while online" bug (the backup status reads max(last_pull_at, last_push_at)
  // and both stay 0). Doing it here (eager + awaited) brings the vault up on the
  // first online tick instead of depending on the periodic fullBackupSweep (which
  // also skips the active vault's own push, so it could never stamp the
  // indicator). Joined vaults are left untouched and pull/push normally.
  await ensureVaultRegistered(vaultId);

  // A transient download failure must not strand the user's newest tally.
  // The push is idempotent and needs no fresh cursor. Access denials and
  // account changes must still stop this cycle immediately.
  let pullErr: unknown = null;
  let pulled = 0;
  let pendingApply = false;
  try {
    const result = await pullEvents(vaultId, session, { retryPending: opts.retryPending });
    pulled = result.pulled;
    pendingApply = !!result.pendingApply;
  } catch (err) {
    if (
      err instanceof SessionChangedError ||
      err instanceof SessionExpiredError ||
      err instanceof VaultNotRegisteredError ||
      err instanceof PermissionRejectedError
    )
      throw err;
    pullErr = err;
  }
  const configurationDue =
    creditRefreshDue.has(vaultId) ||
    Date.now() - (creditRefreshedAt.get(vaultId) ?? 0) >= CREDIT_REFRESH_EVERY_MS;
  if (!pullErr && configurationDue) {
    // Refresh restrictions even when the push below will refuse a queued
    // write made on an older device policy.
    const { readCustomRoles } = await import("../vault-custom-roles");
    await readCustomRoles(vaultId, session).catch(() => undefined);
  }
  await applyForCurrentSession(session, async () => {});
  const pushRes = await pushEvents(vaultId);
  // Configuration is separate from signed ledger evidence. Local policies
  // publish after cloud registration/contact push and then refresh peers.
  if (configurationDue) {
    const work = refreshConfiguration(vaultId, session);
    if (!opts.backgroundConfiguration) await work;
  }

  // Sync v2 M1: advisory convergence check (docs/sync-v2-architecture.md
  // §9-M1). Compares our author-seq vector with the server's AFTER the
  // cycle; logs divergence (relay holes, pull gaps) while the new
  // bookkeeping earns trust ahead of M3. Fire-and-forget by contract —
  // checkConvergence never throws — so it cannot affect sync results,
  // ordering, or the scheduler's backoff.
  if (opts.verifyConvergence) {
    const { checkConvergence } = await import("../replication");
    void checkConvergence(vaultId);
  }

  // Preserve the scheduler's normal backoff after a transient pull error.
  if (pullErr) throw pullErr;

  // Bounded batches and retry delays can leave work after a successful
  // push. Only an explicit refresh needs to report that to the user.
  const pendingUpload =
    opts.retryPending &&
    (await applyForCurrentSession(session, async () => {
      const db = await getDb();
      return db.getFirstAsync(
        `SELECT 1 FROM event_log WHERE vault_id = ? AND server_acked_at IS NULL
           AND rejected_at IS NULL AND tombstone_reason IS NULL LIMIT 1`,
        vaultId,
      );
    }));
  return {
    pulled,
    ...(pendingApply ? { pendingApply: true } : {}),
    ...(pendingUpload ? { pendingUpload: true } : {}),
    pushed: pushRes.pushed,
    rejected: pushRes.rejected,
    duplicates: pushRes.duplicates,
  };
}

// Immediate, PULL-FREE push of one vault's outbox. The write-kick and the
// boot/resume/background drains call this so a just-saved edit reaches the server
// within a single round-trip — no 1s debounce, no pull-then-push gate, and
// OUTSIDE the scheduler tick's inFlight guard so it can never be swallowed.
// Best-effort + idempotent (pushEvents dedups server-side); a failure just leaves
// the rows unacked for the next attempt. Safe to call after the scheduler stops.
//
// Per-vault coalescing: a burst of rapid writes ("add a tally AND a contact")
// would otherwise fan out N concurrent full-batch pushes for the same vault. We
// keep ONE push in flight per vault and set a dirty flag instead; when it
// finishes, a single trailing push drains whatever arrived meanwhile. Collapses a
// K-write burst to ~2 pushes while still capturing every edit (pushEvents always
// reads the current unacked outbox).
const pushInFlight = new Set<string>();
const pushDirty = new Set<string>();
async function pushVaultNow(vaultId: string): Promise<void> {
  if (pushInFlight.has(vaultId)) {
    pushDirty.add(vaultId);
    return;
  }
  pushInFlight.add(vaultId);
  try {
    if (!(await getSessionJWT())) return;
    const net = await Network.getNetworkStateAsync();
    if (!net.isConnected) return;
    await ensureVaultRegistered(vaultId);
    await pushEvents(vaultId);
  } catch (err) {
    if (__DEV__) console.warn("[sync] pushVaultNow failed", vaultId.slice(0, 8), err);
  } finally {
    pushInFlight.delete(vaultId);
    // A write arrived while this push was in flight — drain it once more so the
    // tail of a burst is never left unacked.
    if (pushDirty.delete(vaultId)) void pushVaultNow(vaultId);
  }
}

export type StartSyncSchedulerOpts = {
  accountId: string;
};

// Returns a stop function. Calling it cancels any pending timer and prevents
// the next iteration from firing. The currently-in-flight syncOnce (if any)
// is allowed to complete.
// The running scheduler's "sync now" (pull-to-refresh); null while none runs.
type CycleStatus = "updated" | "offline" | "signedOut" | "pending" | "failed";
export type RefreshResult = CycleStatus | { status: CycleStatus; offer: MissingVaultOffer };
let currentSyncNow: (() => Promise<RefreshResult>) | null = null;

// Home can still have a saved account after the phone loses its session.
// AutoSync waits for a token before it starts, so no network request failed.
async function refreshWithoutScheduler(): Promise<CycleStatus> {
  // A locked store can temporarily refuse a read. AutoSync retries on its
  // next poll, and only a successful read can tell us to ask for sign-in.
  const session = await captureCurrentSession().catch(() => null);
  if (!session) return "pending";
  return session.jwt && session.accountId ? "pending" : "signedOut";
}

/** One sync cycle of the active kaata now (pull-to-refresh), waiting at most
 *  `timeoutMs`. Resolves without throwing; a failure keeps the normal retry. */
export function syncActiveVaultNow(timeoutMs = 12_000): Promise<RefreshResult> {
  const run = currentSyncNow ?? refreshWithoutScheduler;
  return new Promise<RefreshResult>((resolve) => {
    const timer = setTimeout(() => resolve("pending"), timeoutMs);
    const finish = (result: RefreshResult) => {
      clearTimeout(timer);
      resolve(result);
    };
    void run().then(finish, () => finish("failed"));
  });
}

export function startSyncScheduler({ accountId }: StartSyncSchedulerOpts): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoffAttempt = 0;
  let inFlight = false;
  // A poke, kick or explicit request that lands mid-tick used to be dropped by
  // the inFlight guard (the update then waited for the next interval); it now
  // queues exactly one trailing tick.
  let tickDirty = false;
  // syncActiveVaultNow callers, resolved by the first tick that STARTS after
  // their request.
  let tickWaiters: Array<(result: CycleStatus) => void> = [];
  // Whether the previous tick failed — so we clear the persisted last-sync-error
  // exactly once on recovery instead of writing app_meta every successful tick.
  let lastTickFailed = false;
  let currentAppState = AppState.currentState;

  // M2 membership chain: one-shot chain-genesis backfill (+ pending
  // witness emission retry) across ALL non-archived vaults — not just the
  // active one (review P2: a multi-vault owner's other vaults must get
  // their chain, and a stranded witness_emit_pending must retry). Fire-
  // and-forget, non-fatal by contract — each per-vault run catches its own
  // emission errors and self-guards with an in-session Set, so this can
  // never affect the sync loop. Lazy import keeps the scheduler module
  // free of the trust/event-log dependency at load time.
  void (async () => {
    const { ensureChainBackfillAllVaults } = await import("../trust/backfill");
    await ensureChainBackfillAllVaults();
  })().catch((err) => {
    console.warn("[sync] chain backfill kickoff failed (non-fatal)", err);
  });

  // Invite-accept heal: if a prior accept's local vault materialization
  // failed (accepted server-side, no local vaults row — the "joined" toast
  // fired but the kaata is invisible), the VAULT_MATERIALIZE_PENDING flag is
  // still set. Sweep it here so healing happens on the next app launch, not
  // only when the invitee happens to re-tap the invite link (the flag's
  // other consumer, invite/[token].tsx mount). Same fire-and-forget,
  // non-fatal contract as the chain backfill above; the helper is a no-op
  // when the flag is empty or the user is signed out.
  void (async () => {
    const { retryPendingVaultMaterialize } = await import("../vault-api");
    await retryPendingVaultMaterialize();
  })().catch((err) => {
    console.warn("[sync] pending vault-materialize sweep failed (non-fatal)", err);
  });

  // One-time historical cleanup: null the phone on any CONTACT that wrongly
  // carries the shopkeeper's own number (the pre-guard "first self-numbered
  // contact" leak). Emits a real person_phone_changed event so the fix is
  // durable + pushes — see lib/self-phone-scrub.ts for why this can't be a
  // db.ts migration. Fire-and-forget, app_meta-gated, non-fatal by contract.
  void (async () => {
    const { ensureSelfPhoneContactsScrubbed } = await import("../self-phone-scrub");
    await ensureSelfPhoneContactsScrubbed();
  })().catch((err) => {
    console.warn("[sync] self-phone scrub kickoff failed (non-fatal)", err);
  });

  let kickTimer: ReturnType<typeof setTimeout> | null = null;

  // Full backup sweep (register-reconcile + all-vault pull/push). Self-guarded
  // and best-effort: it swallows its own per-vault errors so it can run
  // fire-and-forget alongside the active-vault tick without touching the
  // scheduler's backoff state. cyclesSinceSweep paces the periodic run.
  let sweepInFlight = false;
  let cyclesSinceSweep = 0;
  const runSweep = (): void => {
    if (stopped || sweepInFlight) return;
    sweepInFlight = true;
    void (async () => {
      try {
        // Joined vaults have two independent obligations: load the owner proof,
        // then publish this phone's admission. Retry both on foreground/periodic
        // sweeps; a failed first attempt must not require killing the app.
        const { retryPendingVaultMaterialize } = await import("../vault-api");
        await retryPendingVaultMaterialize();
        const { ensureChainBackfillAllVaults } = await import("../trust/backfill");
        await ensureChainBackfillAllVaults();
        await fullBackupSweep();
      } catch (err) {
        console.warn("[sync] backup sweep failed (non-fatal)", err);
      } finally {
        sweepInFlight = false;
        cyclesSinceSweep = 0;
      }
    })();
  };

  // Push-only drain of EVERY vault that has unacked events. Runs on boot-mount,
  // foreground-resume, app-background, and scheduler teardown so any leftover
  // unacked rows (active AND non-active vaults) reach the server within ~one
  // round-trip instead of waiting up to the ~60s sweep. PUSH-ONLY (no pull) so a
  // scarce launch/background window is spent UPLOADING, not pulling. Parallel +
  // best-effort with per-vault isolation; safe to call during teardown.
  const drainAllOutboxes = async (): Promise<void> => {
    try {
      if (accountId !== getSessionAccountIdSync() || !(await getSessionJWT())) return;
      const net = await Network.getNetworkStateAsync();
      if (!net.isConnected) return;
      const db = await getDb();
      const rows = await db.getAllAsync<{ vault_id: string }>(
        `SELECT DISTINCT vault_id FROM event_log
          WHERE server_acked_at IS NULL AND rejected_at IS NULL
            AND tombstone_reason IS NULL AND vault_id IS NOT NULL`,
      );
      if (accountId === getSessionAccountIdSync())
        await Promise.allSettled(rows.map((r) => pushVaultNow(r.vault_id)));
    } catch (err) {
      if (__DEV__) console.warn("[sync] drain-all-outboxes failed", err);
    }
  };

  const appStateSub = AppState.addEventListener("change", (s) => {
    const wasActive = currentAppState === "active";
    currentAppState = s;
    // Foreground kick: sync immediately on resume instead of waiting out the
    // in-flight background interval (up to 30s of stale data after unlock).
    if (!wasActive && s === "active") {
      scheduleNext(0);
      runSweep(); // also reconcile/back up non-active vaults on resume
      void drainAllOutboxes(); // catch up any leftover unacked rows immediately
      maybeStartLive(); // re-open the poke socket for the foreground session
    } else if (wasActive && s !== "active") {
      // Going to background/inactive: push every vault with pending events so
      // recent edits survive an imminent app kill.
      void drainAllOutboxes();
      // No pokes in background — tear the socket down (saves the OS killing a
      // half-dead conn) and let the 30s background poll cover that window.
      liveChannel.stop();
    }
  });

  const scheduleNext = (delayMs: number): void => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, delayMs);
  };

  // Push-on-write: a LOCAL ledger edit schedules a near-immediate sync of the
  // AUTHORING vault — NOT just the active one. The old code kicked only when the
  // write hit the active vault, so an edit in any other vault waited up to ~60s
  // for the sweep and was lost if the app closed first (the user's missing tally
  // + note edits, authored in vaults he'd navigated away from). We now collect
  // every locally-written vault and drain them ~1s later: the active vault via
  // the normal tick (pull-then-push), the rest via a targeted syncOnce each.
  const pendingKickVaults = new Set<string>();
  const drainKickVaults = async (): Promise<void> => {
    const active = getActiveVaultIdSyncMaybe();
    const vaults = Array.from(pendingKickVaults);
    pendingKickVaults.clear();
    for (const vid of vaults) {
      if (stopped) return;
      if (vid === active) continue; // covered by the tick scheduled below
      try {
        await syncOnce({ vaultId: vid });
      } catch (err) {
        if (__DEV__) console.warn("[sync] kick drain failed", vid.slice(0, 8), err);
      }
    }
  };
  const scheduleKick = (): void => {
    if (stopped || kickTimer) return; // coalesce a burst into one cycle
    kickTimer = setTimeout(() => {
      kickTimer = null;
      if (stopped) return;
      scheduleNext(0); // active vault: tick guards inFlight, collapses into a run
      void drainKickVaults(); // non-active authoring vaults
    }, KICK_DEBOUNCE_MS);
  };
  const unsubLedger = onLedgerApplied((vaultId, origin) => {
    if (origin !== "local") return;
    if (vaultId) {
      // Fire an IMMEDIATE pull-free push so the just-saved edit is durable within
      // ~one round-trip — before the 1s debounce, and outside the tick's inFlight
      // guard, so it can't be swallowed. This is the load-bearing "back up every
      // edit, fast" fix: each write pushes individually, so a burst's tail (e.g.
      // "add a tally AND a contact") is never dropped. The kick below stays as a
      // coalescing backstop + the active-vault pull cadence.
      void pushVaultNow(vaultId);
      pendingKickVaults.add(vaultId);
    }
    scheduleKick();
  });

  // Live channel: a server-poke WebSocket (lib/sync/live.ts) that tells us
  // WHEN a vault gained committed events, so remote edits land within ~1 RTT
  // instead of waiting out the poll interval. Pokes carry no ledger data —
  // they only trigger the same authenticated pull the tick runs — and ALL the
  // polling above stays untouched as the fallback whenever the socket is
  // down. The server pokes every subscriber including the pusher, so our own
  // pushes echo back as pokes; the pull cursor makes those idempotent no-ops.
  const POKE_DEBOUNCE_MS = 300;
  const pokeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // Pull-only sync of a poked NON-ACTIVE vault. Per-vault coalescing mirrors
  // pushVaultNow: ONE pull in flight per vault; a poke landing mid-pull sets
  // a dirty flag and a single trailing pull drains it. The active vault never
  // comes through here — its pokes route through the tick (below) so they
  // share the tick's inFlight guard and can't overlap an in-flight cycle for
  // the same vault.
  const pokePullInFlight = new Set<string>();
  const pokePullDirty = new Set<string>();
  const pullVaultOnPoke = async (vaultId: string): Promise<void> => {
    if (pokePullInFlight.has(vaultId)) {
      pokePullDirty.add(vaultId);
      return;
    }
    pokePullInFlight.add(vaultId);
    try {
      if (stopped) return;
      if (!(await getSessionJWT())) return;
      const net = await Network.getNetworkStateAsync();
      if (!net.isConnected) return;
      await pullEvents(vaultId);
    } catch (err) {
      if (__DEV__) console.warn("[sync] poke pull failed", vaultId.slice(0, 8), err);
    } finally {
      pokePullInFlight.delete(vaultId);
      // A poke arrived while this pull was in flight — drain it once more so
      // the tail of a burst is never missed.
      if (pokePullDirty.delete(vaultId) && !stopped) void pullVaultOnPoke(vaultId);
    }
  };

  const onPoke = (vaultId: string): void => {
    // Any poke may be a credit-limit change on another phone.
    markCreditRefreshDue(vaultId);
    if (stopped || pokeTimers.has(vaultId)) return; // coalesce a poke burst per vault
    pokeTimers.set(
      vaultId,
      setTimeout(() => {
        pokeTimers.delete(vaultId);
        if (stopped) return;
        // Attachments can arrive after the amount, with no new event cursor.
        void import("../tally-media")
          .then(({ notifyTallyMedia }) => notifyTallyMedia(vaultId))
          .catch(() => {});
        void import("../transaction-sync")
          .then(({ notifyTransactions }) => notifyTransactions(vaultId, "refresh"))
          .catch(() => {});
        if (vaultId === getActiveVaultIdSyncMaybe()) {
          // Active vault: run a normal tick NOW — same pull path, same
          // inFlight guard, and the pull/apply path already emits the
          // ledger-refresh event (the sweep fires origin "remote"), so the
          // UI re-queries with no extra plumbing here. The tick's push leg
          // is an idempotent no-op when the outbox is empty.
          scheduleNext(0);
        } else {
          void pullVaultOnPoke(vaultId);
        }
      }, POKE_DEBOUNCE_MS),
    );
  };

  // Tab pokes (docs/mutual-tab-design.md §3.5) ride the same socket and go
  // straight to the tab loop's debounced per-tab sync — the scheduler itself
  // never syncs tabs; lib/tabs/sync.ts owns that cadence (§4.6).
  const liveChannel = connectLiveChannel({
    getJwt: getSessionJWT,
    onPoke,
    onTabPoke: requestTabSync,
    // Pokes sent while the socket was down are lost: catch up on the active
    // kaata, every other kaata and the shared accounts once it is back.
    onOpen: () => {
      if (stopped) return;
      requestTick();
      runSweep();
      void syncAllTabs({ discover: false });
    },
  });
  // Foreground + signed-in only: torn down on background (the AppState
  // listener above) and never dialed while the JWT is absent. live.ts also
  // treats a missing JWT as retryable, so a sign-in that happens while the
  // channel is started gets picked up without a restart.
  const maybeStartLive = (): void => {
    if (stopped || currentAppState !== "active") return;
    void (async () => {
      if (await getSessionJWT()) liveChannel.start();
    })().catch(() => {});
  };

  const currentInterval = (): number => {
    return currentAppState === "active" ? FOREGROUND_INTERVAL_MS : BACKGROUND_INTERVAL_MS;
  };

  // Convergence-check cadence: every CONVERGENCE_EVERY_N successful cycles
  // (~5 min at the 5s foreground interval) rather than every tick — the
  // check is advisory observability and shouldn't double request volume.
  let cyclesSinceConvergenceCheck = 0;
  let checkedTransactionBook: string | null = null;

  const tick = async (): Promise<void> => {
    if (stopped) return;
    if (inFlight) {
      tickDirty = true;
      return;
    }

    inFlight = true;
    const waiters = tickWaiters;
    tickWaiters = [];
    let refreshResult: CycleStatus = "failed";
    try {
      cyclesSinceConvergenceCheck++;
      const verifyConvergence = cyclesSinceConvergenceCheck >= CONVERGENCE_EVERY_N;
      const result = await syncOnce({
        verifyConvergence,
        retryPending: waiters.length > 0,
        backgroundConfiguration: true,
      });
      if (result.skipped) {
        refreshResult = result.skipped;
        scheduleNext(currentInterval());
        return;
      }
      // A large upload never delays the next ledger pull. Media checks that
      // its parent was accepted before it sends bytes, including shared rows.
      void import("../tally-media")
        .then(({ flushTallyMedia }) => flushTallyMedia())
        .catch(() => {});
      // Seed the active book on another phone even before its Transactions
      // screen is opened. Refresh on pull-down and the slower catch-up cycle.
      const book = getActiveVaultIdSyncMaybe();
      const checkBook = book !== checkedTransactionBook || verifyConvergence || waiters.length > 0;
      checkedTransactionBook = book;
      const asked = waiters.length > 0;
      void import("../transaction-sync")
        .then(({ flushTransactions }) => flushTransactions(checkBook ? book : null, asked))
        .catch(() => {});
      if (result.rejected > 0) refreshResult = "failed";
      else if (result.pendingApply || result.pendingUpload) refreshResult = "pending";
      else refreshResult = "updated";
      // Reset only after the designated cycle RESOLVED — a throw above
      // keeps the counter past threshold so the next successful cycle
      // runs the (advisory) check instead of waiting another full window.
      if (verifyConvergence) cyclesSinceConvergenceCheck = 0;
      backoffAttempt = 0;
      // Recovered — drop any persisted last-sync-error from the App-health report.
      if (lastTickFailed) {
        lastTickFailed = false;
        void clearLastSyncError();
      }
      // Periodic full sweep so non-active / not-yet-registered vaults back up.
      if (++cyclesSinceSweep >= SWEEP_EVERY_N) runSweep();
      scheduleNext(currentInterval());
    } catch (err) {
      // Persist the failure for the App-health report (user copies + sends it to
      // us). Best-effort, fire-and-forget; cleared on the next successful tick.
      lastTickFailed = true;
      void recordLastSyncError(err);

      if (err instanceof SessionChangedError) {
        scheduleNext(currentInterval());
        return;
      }
      if (err instanceof SessionExpiredError) {
        refreshResult = "signedOut";
        // AutoSync owns the worker lifecycle across session changes.
        // Only the token that was refused: a newer session stored meanwhile
        // (another sign-in) is not the one that ended.
        // Both wait in the same queue, so nothing comes between them. When the
        // token is no longer stored, this phone ended the session itself and
        // there is nothing to say.
        const byThemselves = isSigningOut();
        const [before, cleared] = await Promise.all([
          captureCurrentSession().catch(() => null),
          clearLocalSession({ onlyIfJwt: err.refusedJwt }).then(
            () => true,
            () => false,
          ),
        ]);
        if (!byThemselves && cleared && err.refusedJwt && before?.jwt === err.refusedJwt) {
          void saySignedOut();
        }
        backoffAttempt = 0;
        scheduleNext(currentInterval());
        return;
      }

      if (err instanceof PermissionRejectedError) {
        backoffAttempt = 0;
        scheduleNext(currentInterval());
        return;
      }

      if (err instanceof VaultNotRegisteredError) {
        // The active vault has no server membership yet (registration POST hasn't
        // landed — e.g. a transient 5xx during this tick's ensureVaultRegistered).
        // syncOnce retries the registration on the next tick, so treat this as a
        // soft state: normal cadence, no backoff escalation, no crash report
        // (it's expected for a freshly-created vault or one whose registration
        // was reset by migration 020).
        backoffAttempt = 0;
        scheduleNext(currentInterval());
        return;
      }

      let nextDelay: number;
      if (err instanceof SyncTransientError && err.retryAfterMs != null) {
        const slot = backoffSlot(backoffAttempt);
        nextDelay = Math.max(err.retryAfterMs, slot);
      } else if (err instanceof SyncTransientError || err instanceof SyncTimeoutError) {
        nextDelay = backoffSlot(backoffAttempt);
      } else {
        // eslint-disable-next-line no-console
        console.warn("[sync] unexpected error, backing off", err);
        nextDelay = backoffSlot(backoffAttempt);
        // Mythos crash-reporter: an UNEXPECTED sync error (not session-
        // expired / permission / transient / timeout) is worth seeing in
        // the backend. Best-effort, never throws.
        void import("../crash-report").then((cr) =>
          cr.queueCrashReport({
            kind: "sync",
            name: err instanceof Error ? err.name : "unknown",
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }

      backoffAttempt = Math.min(backoffAttempt + 1, 16);
      scheduleNext(nextDelay);
    } finally {
      inFlight = false;
      for (const done of waiters) done(refreshResult);
      if (tickDirty && !stopped) {
        tickDirty = false;
        scheduleNext(0);
      }
    }
  };

  // Run a tick as soon as possible: now, or right after the one in flight.
  const requestTick = (): void => {
    if (stopped) return;
    if (inFlight) tickDirty = true;
    else scheduleNext(0);
  };
  const syncNow = async (): Promise<RefreshResult> => {
    const vaultId = getActiveVaultIdSyncMaybe();
    const current = () =>
      !stopped &&
      accountId === getSessionAccountIdSync() &&
      vaultId === getActiveVaultIdSyncMaybe();
    if (!current()) return "failed";
    const result = await new Promise<CycleStatus>((resolve) => {
      tickWaiters.push(resolve);
      requestTick();
    });
    if (!current()) return "failed";
    if (result === "offline" || result === "signedOut") return result;
    // With no local book, syncOnce has no ledger work and skips its
    // connectivity check. A manual account lookup still needs one.
    if (!vaultId) {
      const net = await Network.getNetworkStateAsync();
      if (net.isConnected === false || net.isInternetReachable === false) return "offline";
    }
    // A tab may only become discoverable once the contact it belongs to
    // arrived in the pull above. Also retry incomplete sign-in restores.
    const session = await captureCurrentSession();
    if (!session.jwt || session.accountId !== accountId || !current()) return "signedOut";
    const [shared, { recovered, offer }] = await Promise.all([
      refreshSharedAccounts(vaultId),
      import("../recovery").then(async (m) => {
        const recovered = await m.retryPendingVaultRecovery(session);
        // A stalled upload or a failed tab sync in the current book
        // must not hide an unrelated book from a previous sign-in.
        const offer = await m.findMissingVaults(session);
        return { recovered, offer };
      }),
    ]);
    if (!current()) return "failed";
    const status = shared && recovered ? result : "failed";
    return offer ? { status, offer } : status;
  };
  currentSyncNow = syncNow;

  // Back online: sync now instead of sitting out a backoff slot (up to 60 s)
  // earned while the network was down, and redial the poke socket. Unknown
  // (null) until the first read counts as offline, so starting offline and
  // then connecting still wakes the loop.
  let reachable: boolean | null = null;
  const isReachable = (state: {
    isConnected?: boolean | null;
    isInternetReachable?: boolean | null;
  }): boolean => state.isConnected !== false && state.isInternetReachable !== false;
  void Network.getNetworkStateAsync()
    .then((state) => {
      if (reachable === null) reachable = isReachable(state);
    })
    .catch(() => {});
  const networkSub = Network.addNetworkStateListener((state) => {
    const now = isReachable(state);
    if (now && reachable !== true && !stopped) {
      backoffAttempt = 0;
      requestTick();
      runSweep();
      void drainAllOutboxes();
      maybeStartLive();
    }
    reachable = now;
  });

  // Kick off immediately on mount. Also run a full sweep right away so any
  // vault that never registered (created offline, or whose create-time POST
  // failed) gets registered + backed up on the first signed-in session after
  // this fix ships — not just newly-created ones. And drain every outbox so any
  // edits left unacked by a previously-killed session catch up at once.
  scheduleNext(0);
  runSweep();
  void drainAllOutboxes();
  maybeStartLive();

  return () => {
    // Best-effort flush before teardown. The scheduler restarts when the active
    // vault switches (AutoSync), and stop() must not silently drop a pending
    // edit for the kaata that was just active. pushVaultNow is safe post-stop.
    void drainAllOutboxes();
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (kickTimer) {
      clearTimeout(kickTimer);
      kickTimer = null;
    }
    for (const t of pokeTimers.values()) clearTimeout(t);
    pokeTimers.clear();
    liveChannel.stop();
    unsubLedger();
    appStateSub.remove();
    networkSub.remove();
    for (const done of tickWaiters.splice(0)) done("failed");
    if (currentSyncNow === syncNow) currentSyncNow = null;
  };
}

/** Another device, or a changed password, ended this phone's session. */
async function saySignedOut(): Promise<void> {
  try {
    // Deleting the account here ends the session on the server first.
    if (await hasPendingAccountDeletion()) return;
    const [{ queuePendingToast }, { t }] = await Promise.all([
      import("../../components/Toast"),
      import("../i18n"),
    ]);
    const say = () => queuePendingToast(t("security.signedOutElsewhere"), "info");
    if (AppState.currentState === "active") return say();
    // Nobody would see it now. Say it when the app is opened.
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      sub.remove();
      say();
    });
  } catch (err) {
    if (__DEV__) console.warn("[sync] sign-out notice failed", err);
  }
}

function backoffSlot(attempt: number): number {
  // 1s, 2s, 4s, 8s, ..., capped at 60s.
  const slot = BACKOFF_BASE_MS * Math.pow(2, attempt);
  return Math.min(slot, BACKOFF_MAX_MS);
}
