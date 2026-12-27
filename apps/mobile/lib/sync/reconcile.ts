// Vault registration reconcile + all-vault backup sweep.
//
// THE BUG THIS FIXES (data loss on reinstall): a vault reached the server only
// via (a) pending_vault_registration at sign-in — the ACTIVE vault only — or
// (b) a fire-and-forget POST in vault/new.tsx that had no retry and never
// stamped registered_with_server_at. Any vault that wasn't the active one at
// sign-in, or whose create-time POST failed/never fired (created offline, or
// created before sign-in), ended up with registered_with_server_at IS NULL and
// no vault_members row server-side. Consequences: every push 403s forever in
// silent backoff (push.ts), GET /v1/vaults omits it, and on reinstall recovery
// finds nothing — the local SQLite was the only copy. Total silent loss.
//
// reconcileVaultRegistrations() durably registers every such vault (idempotent
// POST /v1/vaults; 409 = already there = success) and stamps the column. The
// scheduler also only ever synced the ACTIVE vault, so fullBackupSweep() pulls
// + pushes EVERY registered vault, not just the active one — otherwise a
// non-active vault's tallies still never leave the device.
//
// SCOPE: we only register vaults THIS DEVICE OWNS — vault_trust_anchor_pubkey
// equals our device pubkey. Self-created vaults (createSelfProfile + vault/new)
// always set our pubkey as the anchor; joined vaults (pair-scan / invite) pin
// the OWNER's foreign anchor and get their server membership through the invite/
// witness flow, NOT through POST /v1/vaults — so registering them here would be
// wrong (it'd 409 against the real owner's vault). Archived own vaults ARE
// included: a user can unarchive, and their data must survive a reinstall.
//
// Everything here is best-effort and idempotent: one vault failing never aborts
// the others, and no local data is ever deleted or overwritten.

import * as Network from "expo-network";

import {
  applyForCurrentSession,
  captureCurrentSession,
  getSessionJWT,
  SessionChangedError,
} from "../auth";
import { resolveAccountIdCandidates } from "../effective-account";
import { PERSONAL_BACKUP_JOINED_RECOVERY_KEY } from "../db-backup";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getDb,
  isLimitedVault,
  refreshAccountIdCache,
  withIsolatedLedgerWrite,
  type SQLiteTx,
} from "../db-tx";
import { restorableSince } from "../kaata-deletion";
import { createVaultOnServer, listVaults } from "../vault-api";
import { SessionExpiredError, SyncTimeoutError, SyncTransientError } from "./errors";
import { pullEvents } from "./pull";
import { pushEvents } from "./push";

type OwnedVault = {
  id: string;
  name: string;
  currency: string | null;
  created_at: number;
  vault_trust_anchor_pubkey: string | null;
  account_id: string | null;
  local_bill_replacements: number;
};

// Register every local vault THIS DEVICE OWNS that has no server registration
// yet. Stamps registered_with_server_at on success and back-fills account_id on
// vaults created before sign-in (account_id was NULL then). Idempotent.
export async function reconcileVaultRegistrations(): Promise<void> {
  // Resolve the account id robustly — never proceed with a null id (stamping a
  // vault with a null account_id makes it invisible to account-scoped queries:
  // the mechanism-B data-loss path the audit flagged). Cache can be cold, so
  // fall back to app_meta before giving up.
  // Session first: app_meta.account_id survives sign-out, so priming the cache
  // from it on a signed-out phone would quietly re-attribute that phone's
  // later edits to the account it just left.
  const jwt = await getSessionJWT();
  if (!jwt) return;
  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  if (!accountId) return; // not signed in → nothing to register

  // Our device pubkey is the "we own this vault" signal. Ensure the key is
  // loaded first; without it we can't tell our vaults from joined ones, so we
  // skip this pass (the next sweep, after the key loads, picks them up).
  const { ensureDeviceKey, getDevicePubkey, getRetiredDevicePubkeysSync } =
    await import("../mesh/device-key");
  try {
    await ensureDeviceKey();
  } catch {
    return;
  }
  const ourPubkey = getDevicePubkey();
  if (!ourPubkey) return;
  // A vault minted under a key this device has since rotated away from
  // (restored phone, lost Keystore seed — lib/mesh/device-key.ts) keeps that
  // key as its anchor. It is still OUR vault; without the retired keys here a
  // repaired device would never register its own kaatas — the exact "never
  // backed up" data-loss class this pass exists to close.
  const ourPubkeys = [ourPubkey, ...getRetiredDevicePubkeysSync()];

  const db = await getDb();
  // Ownership predicate: a vault is ours if its anchor is one of OUR device
  // pubkeys (current or retired), OR
  // its anchor is NULL **and it isn't a joined vault**. A NULL anchor occurs on
  // a self-minted bootstrap vault (migration 007 created the default vault
  // WITHOUT the anchor column; pre-anchor createSelfProfile likewise) — THE bug:
  // the earlier `anchor = ?` filter alone silently excluded every such vault
  // because `NULL = '<pubkey>'` is never true in SQL, so the "I already had
  // kaatas" users never backed up. But a NULL anchor can ALSO appear on a vault
  // we JOINED (a legacy server-anchored or anchor-less pair payload), and we
  // must NOT POST-register or anchor-backfill someone else's vault. Joined
  // vaults always carry a vault_members_mirror row identifying a FOREIGN owner
  // (or our own non-owner membership), so the NOT EXISTS guard excludes them.
  // archived own vaults are intentionally INCLUDED (unarchive is real; their
  // data must survive a reinstall). Binds: ...ourPubkeys, accountId, accountId.
  const anchorPlaceholders = ourPubkeys.map(() => "?").join(", ");
  const rows = await db.getAllAsync<OwnedVault>(
    `SELECT id, name, currency, created_at, vault_trust_anchor_pubkey, account_id,
            EXISTS(SELECT 1 FROM app_meta WHERE key GLOB 'bill_replacement:'||vaults.id||':local:*')
              AS local_bill_replacements
       FROM vaults
      WHERE registered_with_server_at IS NULL
        AND (
          vault_trust_anchor_pubkey IN (${anchorPlaceholders})
          OR (
            vault_trust_anchor_pubkey IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM vault_members_mirror m
               WHERE m.vault_id = vaults.id
                 AND m.revoked_at IS NULL
                 AND (
                   (m.role = 'owner' AND m.account_id <> ?)
                   OR (m.account_id = ? AND m.role <> 'owner')
                 )
            )
          )
        )`,
    ...ourPubkeys,
    accountId,
    accountId,
  );

  for (const v of rows) {
    if (isLimitedVault(v.id)) continue;
    try {
      // For a NULL-anchor bootstrap vault, adopt THIS device as the anchor
      // (we own it) so the server publishes a real anchor and future
      // sweeps/mesh see a consistent row.
      const anchor = v.vault_trust_anchor_pubkey ?? ourPubkey;
      const owner = accountId;
      const session = v.account_id === null && v.local_bill_replacements
        ? await captureCurrentSession() : undefined;
      if (session && session.accountId !== owner) throw new SessionChangedError();
      await createVaultOnServer({
        vault_id: v.id,
        name: v.name,
        currency: v.currency || "AFN",
        created_at_ms: v.created_at,
        vault_trust_anchor_pubkey: anchor,
      }, session);
      const now = Date.now();
      // Stamp registered + back-fill account_id AND the anchor (COALESCE leaves
      // an already-set value untouched — never nulls a column that was set).
      const stamp = (tx: SQLiteTx) => tx.runAsync(
        `UPDATE vaults
            SET registered_with_server_at = COALESCE(registered_with_server_at, ?),
                account_id                = COALESCE(account_id, ?),
                vault_trust_anchor_pubkey = COALESCE(vault_trust_anchor_pubkey, ?),
                updated_at                = ?
          WHERE id = ?`,
        now,
        owner,
        ourPubkey,
        now,
        v.id,
      );
      if (!session) {
        await stamp(db);
        continue;
      }
      // A prior registration can answer 409. Use the current account's
      // owner listing before adopting any anonymous reminders in this book.
      const books = await listVaults(session);
      if (!books.some((vault) => vault.vault_id === v.id && vault.role === "owner")) continue;
      const { applyEventMutex } = await import("../projection");
      const { adoptLocalBillReplacementNotes } = await import("../bill-replacement-state");
      await applyForCurrentSession(session, () => applyEventMutex.runExclusive(() =>
        withIsolatedLedgerWrite(async (tx) => {
          const unbound = await tx.getFirstAsync(
            "SELECT 1 FROM vaults WHERE id=? AND account_id IS NULL AND registered_with_server_at IS NULL",
            v.id,
          );
          if (!unbound) return;
          await adoptLocalBillReplacementNotes(tx, v.id, owner);
          await stamp(tx);
        }),
      ));
    } catch (err) {
      // Offline / 5xx / transient — leave registered_with_server_at NULL so the
      // next sweep retries. Never fatal.
      console.warn("[reconcile] register failed for", v.id.slice(0, 8), err);
    }
  }
}

// Repair vaults that ARE registered server-side but whose server row has no
// trust anchor, by re-POSTing them with the local one.
//
// How they got that way: a kaata that already existed on the phone when the
// user signed in is registered through the sign-in pending block, and until
// 2026-09 that block carried no anchor (lib/auth.ts
// loadPendingVaultRegistration). An anchor-less server row turns the backend's
// M2 membership-chain path off, so a joiner's own admission event is refused
// forever by the legacy owner-only role matrix and the owner's Members list
// never grows — the "member won't add on my first kaata" report. Only the
// FIRST kaata is affected; every later one is registered by
// createVaultOnServer, which has always sent the anchor.
//
// reconcileVaultRegistrations cannot cover this: it only looks at vaults with
// registered_with_server_at IS NULL, and these were stamped at sign-in. So
// this pass compares the SERVER's listing against the local column and
// re-POSTs the difference. The backend's ON CONFLICT fills a NULL anchor for
// the owner only, and never rewrites one that is already set, so this is
// idempotent and cannot rotate anyone's anchor.
//
// The anchor sent is the LOCAL COLUMN, never the current device key: the
// vault's genesis membership event was signed by the key it was minted with,
// and on a device whose key has since rotated (see lib/mesh/device-key.ts)
// the current key is a different one. Sending that would enshrine an anchor
// no chain event was ever signed by.
//
// The same listing repairs NULL LOCAL anchors left by invite minimal seeds.
// Existing local pins are immutable; an actual change re-sweeps downloaded
// proof and retries the ordinary witnessed admission for this session.
// Costs one GET /v1/vaults per call, so it rides the periodic sweep rather
// than the per-tick path. Best-effort throughout.
export async function healMissingServerAnchors(): Promise<void> {
  const session = await captureCurrentSession();
  if (!session.jwt || !session.accountId) return;
  const net = await Network.getNetworkStateAsync();
  if (net.isConnected === false || net.isInternetReachable === false) return;
  let listings: Awaited<ReturnType<typeof listVaults>>;
  try {
    listings = await listVaults(session);
  } catch {
    return; // offline / transient — the next sweep retries
  }
  try {
    const { findMissingVaults } = await import("../recovery");
    await findMissingVaults(session, listings);
  } catch (err) {
    if (err instanceof SessionChangedError) return;
    console.warn("[reconcile] owner book discovery deferred", err);
  }
  const db = await getDb();
  for (const listing of listings) {
    if (listing.visibility?.own_entries_only || listing.visibility?.hide_members || listing.visibility?.hide_totals) continue;
    try {
      if (listing.vault_trust_anchor_pubkey) {
        // A link-join's minimal local row used to keep its NULL anchor forever
        // when the server had no snapshot. Repair affected installed copies
        // from the same authorized listing, even after their cursor caught up.
        // Only local work runs under the captured-session mutex; the standard
        // witness retry below performs its HTTP request outside it.
        const {
          pinMissingVaultAnchorFromListing,
          retryPinnedVaultAdmission,
          queueIncompleteJoinedVault,
          seedMissingInviteVault,
          finishVaultDownload,
        } = await import("../recovery");
        if (listing.joined_by_invite === true) {
          const seeded = await applyForCurrentSession(session, () =>
            seedMissingInviteVault(listing, session.accountId!),
          );
          if (seeded) {
            const result = await pullEvents(listing.vault_id, session, { retryPending: true });
            await finishVaultDownload(session, listing.vault_id, !!result.pendingApply);
            await retryPinnedVaultAdmission(listing.vault_id, session);
            continue;
          }
        }
        const changed = await applyForCurrentSession(session, () =>
          pinMissingVaultAnchorFromListing(listing, session.accountId!),
        );
        await applyForCurrentSession(session, () =>
          queueIncompleteJoinedVault(listing, session.accountId!),
        );
        if (changed) await retryPinnedVaultAdmission(listing.vault_id, session);
        continue;
      }
      // Only OUR vaults, and only ones we hold an anchor for. `role` comes
      // from the server's own membership row, so a joined vault (where the
      // anchor is someone else's to publish) is skipped.
      if (listing.role !== "owner") continue;
      const row = await applyForCurrentSession(session, () =>
        db.getFirstAsync<{
          id: string;
          name: string;
          currency: string;
          created_at: number;
          vault_trust_anchor_pubkey: string | null;
        }>(
          `SELECT id, name, currency, created_at, vault_trust_anchor_pubkey
           FROM vaults WHERE id = ? LIMIT 1`,
          listing.vault_id,
        ),
      );
      if (!row?.vault_trust_anchor_pubkey) continue;
      await createVaultOnServer(
        {
          vault_id: row.id,
          name: row.name,
          currency: row.currency || "AFN",
          created_at_ms: row.created_at,
          vault_trust_anchor_pubkey: row.vault_trust_anchor_pubkey,
        },
        session,
      );
      await applyForCurrentSession(session, async () => {});
      console.warn(`[reconcile] filled missing server anchor for ${row.id.slice(0, 8)}`);
    } catch (err) {
      if (err instanceof SessionChangedError) return;
      console.warn("[reconcile] anchor heal failed for", listing.vault_id.slice(0, 8), err);
    }
  }
}

// Ensure ONE specific vault (normally the active one) is registered server-side
// BEFORE the scheduler pulls/pushes it. An unregistered vault 403s on pull,
// which aborts the sync cycle before push can stamp last_push_at — so the backup
// status reads "Not backed up yet" forever even while online, and the periodic
// fullBackupSweep (the only other reconcile caller) explicitly SKIPS the active
// vault's pull/push, so it can never self-heal the status either. Calling this
// eagerly + awaited at the top of syncOnce closes that gap: the very first online
// tick registers the active vault, then pulls/pushes it.
//
// Cheap in steady state: a single SELECT once the vault is registered. When it
// isn't, it delegates to reconcileVaultRegistrations (idempotent; 409 = already
// there = success). The caller ALWAYS proceeds to pull/push afterwards — we do
// NOT gate sync on the outcome, because reconcile only POSTs vaults THIS DEVICE
// OWNS: a JOINED vault (member via invite/pair) keeps registered_with_server_at
// NULL by design (pair-scan.tsx) yet IS a server-side member, so it must still
// pull/push (it won't 403). For an OWNED vault, registering here makes the
// subsequent pull succeed and push stamp the backup indicator in the SAME tick.
// The residual "owned but registration POST failed this tick" case 403s on pull
// and is handled softly by the scheduler (VaultNotRegisteredError) — never a
// crash-report or a silent skip.
export async function ensureVaultRegistered(vaultId: string): Promise<void> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ registered_with_server_at: number | null }>(
    "SELECT registered_with_server_at FROM vaults WHERE id = ?",
    vaultId,
  );
  // Already registered, or not a local row we track → nothing to do.
  if (!row || row.registered_with_server_at != null) return;
  await reconcileVaultRegistrations();
}

// Reconcile registrations, then pull+push every registered or joined vault that still
// needs it — EXCLUDING the active vault (the scheduler's per-tick syncOnce
// already covers it, so syncing it here would just double request volume). A
// vault is swept if it's non-archived, was archived in the last 30 days (its
// owner can restore it on the web or another phone, and only a pull tells this
// one) OR still has unacked outbox rows (so an archived vault with pending
// tallies drains to the server before any purge). Best-effort and
// self-contained: it swallows per-vault errors so the scheduler can
// fire-and-forget it without touching its backoff state.
export async function fullBackupSweep(): Promise<void> {
  const session = await captureCurrentSession();
  if (!session.jwt) return;
  const net = await Network.getNetworkStateAsync();
  if (net.isConnected === false || net.isInternetReachable === false) return;

  const db = await getDb();
  if (session.accountId) {
    try {
      const pending = await applyForCurrentSession(session, () =>
        db.getFirstAsync<{ value: string }>(
          "SELECT value FROM app_meta WHERE key=?",
          PERSONAL_BACKUP_JOINED_RECOVERY_KEY,
        ),
      );
      if (pending?.value === session.accountId) {
        const { recoverPersonalBackupMemberships } = await import("../recovery");
        await recoverPersonalBackupMemberships(session);
      }
    } catch (error) {
      if (error instanceof SessionChangedError) return;
      console.warn("[reconcile] joined Kaata recovery will retry", error);
    }
  }

  await reconcileVaultRegistrations();
  // Repair anchor-less server rows in the same pass — same preconditions
  // (signed in + online), one extra GET, and it is what lets an owner add a
  // member to the kaata they created before signing in.
  await healMissingServerAnchors();

  let accountId = getAccountIdSync();
  if (!accountId) accountId = await refreshAccountIdCache();
  // Paired memberships may still use this device's current/retired local-key
  // identity after sign-in. Match the same identities as role/visibility reads.
  const memberIds = await resolveAccountIdCandidates(accountId);
  const memberPlaceholders = memberIds.map(() => "?").join(",") || "NULL";
  // The server_archived_probe clause sits OUTSIDE the registered filter:
  // joined vaults (member via invite/pair) keep registered_with_server_at
  // NULL by design, and they are exactly the vaults a server-driven archive
  // mirror lands on. The probe pull is how a member's phone ever learns the
  // owner UNARCHIVED (the vault is no longer active post-heal, and the
  // normal filter skips clean archived vaults) — see pull.ts
  // markVaultArchivedFromServer. Self-terminating: the flag clears on the
  // first successful pull (unarchived), on not_member (revoked), and on
  // vault_unknown (purged).
  const vaults = await db.getAllAsync<{ id: string }>(
    `SELECT v.id
       FROM vaults v
      WHERE (
          NOT EXISTS (
            SELECT 1 FROM app_meta WHERE key='vault_restore:' || v.id AND value='downloading'
          ) AND
          (
            v.registered_with_server_at IS NOT NULL
            OR EXISTS (
              SELECT 1 FROM vault_members_mirror m
               WHERE m.vault_id = v.id AND m.account_id IN (${memberPlaceholders})
                 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
            )
          )
          AND (
            v.archived_at IS NULL
            OR v.archived_at > ?
            OR EXISTS (
              SELECT 1 FROM event_log e
               WHERE e.vault_id = v.id
                 AND e.server_acked_at IS NULL
                 AND e.rejected_at IS NULL
                 AND e.tombstone_reason IS NULL
            )
          )
        )
        OR EXISTS (
          SELECT 1 FROM app_meta a
           WHERE a.key = 'server_archived_probe:' || v.id AND a.value = '1'
        )`,
    ...memberIds,
    restorableSince(),
  );

  // Run the journal alongside the ordinary sweep. Neither a slow new book
  // nor a stalled inactive ledger should make the other wait for its turn.
  const recovery = import("../recovery")
    .then(({ retryPendingVaultRecovery }) => retryPendingVaultRecovery(session))
    .catch((err) => {
      if (!(err instanceof SessionChangedError)) console.warn("[sweep] vault recovery deferred", err);
    });
  const activeId = getActiveVaultIdSyncMaybe();
  for (const v of vaults) {
    if (isLimitedVault(v.id)) continue;
    if (v.id === activeId) continue; // the per-tick syncOnce already covers it
    try {
      await pullEvents(v.id, session);
    } catch (err) {
      if (err instanceof SessionChangedError || err instanceof SessionExpiredError) return;
      console.warn("[sweep] vault pull failed", v.id.slice(0, 8), err);
      // As on the active book, a slow download must not strand a saved
      // tally. Only transport failures may proceed past a failed pull.
      if (
        !(err instanceof SyncTimeoutError) &&
        !(err instanceof SyncTransientError) &&
        !(err instanceof TypeError)
      )
        continue;
    }
    try {
      await applyForCurrentSession(session, async () => {});
      await pushEvents(v.id);
    } catch (err) {
      if (err instanceof SessionChangedError || err instanceof SessionExpiredError) return;
      console.warn("[sweep] vault push failed", v.id.slice(0, 8), err);
    }
  }

  await recovery;
  // Optional one-time verification runs only after ordinary backups. Older
  // servers and failed probes must never delay the next active-book sync.
  const deferred = (err: unknown) => {
    if (__DEV__ && !(err instanceof SessionChangedError)) console.warn("[sync] history check deferred", err);
  };
  try {
    const { checkPulledHistory } = await import("./history-check");
    void checkPulledHistory(session, vaults.map((v) => v.id)).catch(deferred);
  } catch (err) {
    deferred(err);
  }
}
