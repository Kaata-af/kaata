// apps/mobile/lib/projection/replay.ts
//
// Migration 014 (Mythos round-3 design). Replay-only path for events
// ALREADY ingested (row exists on disk with ingested_at set,
// applied_at/quarantine_reason/tombstone_reason NULL or quarantine_
// reason set but pending retry).
//
// Why this exists separately from projection/index.ts applyEvent:
//
//   1. applyEvent does INSERT OR IGNORE FIRST, then role-gate, then
//      applier dispatch. The INSERT detects an already-on-disk row as
//      a "duplicate" and exits with reason='duplicate' BEFORE reaching
//      apply — so calling applyEvent on a row already on disk silently
//      no-ops. Useless for the migration-time re-apply pass and for
//      the runtime sweep.
//
//   2. applyEvent calls recordRoleGateReject on the role-gate path,
//      which writes a plain (no OR IGNORE, no UNIQUE) row into
//      projection_conflicts. Re-invoking applyEvent on a role-gate-
//      refused row would write a DUPLICATE projection_conflicts row
//      every retry — projection_conflicts would grow unboundedly under
//      a stuck quarantined row.
//
// This module:
//   - Skips the INSERT entirely.
//   - Runs the role-gate check (read-only on credentials/role events).
//   - Runs the applier and marks a successful replay in one transaction.
//   - Returns a typed verdict so the sweep can record failed attempts.
//   - Does NOT touch projection_conflicts. The original applyEvent
//     attempt wrote the row already; a recurring failure doesn't
//     surface as new conflict spam.

import * as SQLite from "expo-sqlite";

import type { EntryCreatedEvent, LedgerEvent } from "../events";
import { getDb } from "../db";
import { APPLIERS, applyEventMutex } from "./index";
import { EntryCurrencyBaselineRequiredError, MissingPrereqError } from "./errors";
import { isKnownEventType, isUserLedgerEventType } from "../events";
import type { RoleGateResult } from "./role-gate";
import { checkRoleForEvent } from "./role-gate";
import type { QuarantineReason, TombstoneReason } from "../ingest-types";
import { captureCreditMutationBaseline, requiresCreditAdmission } from "../credit-admission";
import { isMetal } from "../receipt-method";
import { entryMoveId, pendingMoveDisplacedByDeletion, revertEntryMove, validEntryMovePair } from "../entry-move-pair";
import { withIsolatedLedgerWrite } from "../db-tx";

type SQLiteTx = SQLite.SQLiteDatabase;

/**
 * Result of a replay attempt. Drives the caller's state-machine UPDATE
 * on event_log.
 *
 * "applied"  → applied_at and the projection have committed together.
 * "quarantined" → set quarantine_reason = reason; clear applied_at,
 *                tombstone_reason.
 * "tombstoned"  → set tombstone_reason = reason; clear quarantine_
 *                reason, applied_at. Row stays in event_log; will not
 *                be retried.
 */
export type ApplyAlreadyIngestedVerdict =
  | { kind: "applied" }
  | { kind: "quarantined"; reason: QuarantineReason }
  | { kind: "tombstoned"; reason: TombstoneReason };

/**
 * Best-effort classification of an applier throw into a QUARANTINE
 * reason. Tombstoning is intentionally NOT a possible outcome here.
 *
 * Mythos round-4 hard rule: **a thrown error may never produce a
 * tombstone.** Tombstones are permanent, never-relay, never-retry
 * verdicts; the only place they should be set is where the code KNOWS
 * (ingest-time signature verification, ingest-time structural
 * validation in verifyAndIngest). By the time an applier runs, the
 * payload's structure was already validated; a schema-ish-looking
 * throw from an applier is either a programming bug or a disguised
 * prereq — neither warrants permanent data loss.
 *
 * The previous string-matcher had a middle branch that mapped
 * "unexpected"/"invalid"/"malformed"/"schema" substrings to
 * tombstoned — and "unexpected" appears in SQLite's standard error
 * vocabulary AND in half of generic JS error messages. Any transient
 * throw whose text happened to contain those substrings permanently
 * buried a ledger entry. In a "your entries never disappear" product
 * that's wrong-direction misclassification by substring.
 *
 * Worst case under the new rule: a genuinely-schema-invalid row
 * keeps retrying every sweep, generating log noise until a human
 * notices. Bounded annoyance with zero data loss. The label
 * (missing_prereq vs applier_throw) is cosmetic since both land in
 * quarantine — kept for telemetry, not for branching behavior.
 *
 * A future typed-error refactor (applier throws ProgrammingBugError /
 * MissingPrereqError / etc.) would make the labels precise; deferred
 * because the new rule already removes the safety risk and the
 * refactor touches every projection file.
 */
function classifyApplierThrow(err: unknown): ApplyAlreadyIngestedVerdict {
  // Typed prerequisite signal — the applier KNOWS the referenced row
  // (entry/person to mutate) isn't on disk yet. Authoritative, not
  // message-string-dependent. Cured by a later sweep once the create lands.
  // An existing entry with an imprecise money clock is visibly stale until
  // the next baseline pull. Keep it in the retryable, customer-visible set.
  if (err instanceof EntryCurrencyBaselineRequiredError) {
    return { kind: "quarantined", reason: "applier_throw" };
  }
  if (err instanceof MissingPrereqError) {
    return { kind: "quarantined", reason: "missing_prereq" };
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    lower.includes("not found") ||
    lower.includes("does not exist") ||
    lower.includes("missing") ||
    lower.includes("no such") ||
    lower.includes("foreign key")
  ) {
    return { kind: "quarantined", reason: "missing_prereq" };
  }
  // Unknown applier failure. Treat as transient; the next sweep
  // retries. Loud-log at the call site (sweep.ts catches and logs).
  return { kind: "quarantined", reason: "applier_throw" };
}

/**
 * Map a role-gate refusal into the quarantine/tombstone taxonomy.
 *
 *   insufficient_role / unknown_actor → quarantine (curable by role-
 *      change or credential-arrival events).
 *   unsigned_event → tombstone (NEVER cured — even if the credential
 *      arrives, we still have no signature to verify).
 *   bad_signature → tombstone (signature doesn't verify against the
 *      pinned credential; this row should never have been ingested
 *      under the new pipeline, but legacy rows may exist).
 *
 * CRITICAL CARVE-OUT (tallies never disappear): a tombstone is a PERMANENT,
 * never-retried, never-cleared terminal state. For USER LEDGER DATA (the entry,
 * person, and shop_profile event families) we must NEVER reach it on a
 * signature condition. The server itself accepts and re-ships unsigned legacy
 * user events (pre-Phase-8 rows pushed before signing was wired); routing those
 * to a tombstone on the server-pull → sweep path would permanently bury exactly
 * the tallies this whole fix exists to save. The OLD applyEvent pull path
 * always quarantined a role-gate refusal (retryable) regardless of reason —
 * preserve that for user data here. Membership/device/vault events still
 * tombstone on a bad/absent signature: those are an attack surface, the server
 * holds their canonical copy, and a forged one must never apply.
 */
function classifyRoleGateRefusal(
  result: Extract<RoleGateResult, { ok: false }>,
  eventType: string,
): ApplyAlreadyIngestedVerdict {
  switch (result.reason) {
    case "insufficient_role":
      return { kind: "quarantined", reason: "role_insufficient" };
    case "unknown_actor":
      return { kind: "quarantined", reason: "unknown_actor" };
    case "unsigned_event":
    case "bad_signature":
      // User data → quarantine (retryable / never permanently buried). The
      // reason label is cosmetic; role_insufficient matches the old pull path.
      if (isUserLedgerEventType(eventType)) {
        return { kind: "quarantined", reason: "role_insufficient" };
      }
      return { kind: "tombstoned", reason: result.reason };
  }
}

/**
 * Replay a single already-ingested event. The row is assumed to exist
 * in event_log already. Successful projection and its applied marker are
 * atomic. The caller records quarantine and tombstone verdicts.
 *
 * Note: this function does NOT bump the HLC frontier. Frontier is
 * advanced at INGEST time (verifyAndIngest's caller calls tickReceive
 * before the INSERT — see anti-entropy.ts commit 5). Replay does not
 * change frontier state.
 */
export async function applyAlreadyIngestedEvent(
  event: LedgerEvent,
  peer?: EntryCreatedEvent,
  siblings: EntryCreatedEvent[] = [],
  moveSource?: LedgerEvent,
  historical = false,
): Promise<ApplyAlreadyIngestedVerdict> {
  if (entryMoveId(event) || moveSource) {
    if (!moveSource || peer || siblings.length || !validEntryMovePair(moveSource, event) ||
      moveSource.server_acked_at == null || event.server_acked_at == null)
      return { kind: "quarantined", reason: "missing_prereq" };
  }
  // A correction can reverse two old accounts and post to two new ones.
  // Authorize and project all its signed entries in the same SQLite transaction.
  if (
    siblings.length ||
    (event.event_type === "entry_created" && event.payload?.hawala_change_id)
  ) {
    if (
      peer ||
      event.event_type !== "entry_created" ||
      !event.payload.hawala_id ||
      !event.payload.hawala_change_id ||
      event.payload.transfer_id ||
      event.server_acked_at == null ||
      siblings.length > 3 ||
      event.payload.hawala_change_count !== siblings.length + 1 ||
      new Set([event, ...siblings].map((e) => e.target_id)).size !== siblings.length + 1 ||
      siblings.some(
        (e) =>
          e.event_type !== "entry_created" ||
          e.vault_id !== event.vault_id ||
          e.device_id !== event.device_id ||
          e.server_acked_at == null ||
          e.rejected_at != null ||
          e.payload.transfer_id ||
          e.payload.hawala_id !== event.payload.hawala_id ||
          e.payload.hawala_change_id !== event.payload.hawala_change_id ||
          e.payload.hawala_change_count !== event.payload.hawala_change_count,
      )
    ) {
      return { kind: "quarantined", reason: "missing_prereq" };
    }
  }
  const related = peer ? [peer] : moveSource ? [moveSource] : siblings;
  if (
    peer &&
    (event.event_type !== "entry_created" ||
      event.vault_id !== peer.vault_id ||
      !event.payload.transfer_id ||
      event.payload.transfer_id !== peer.payload.transfer_id ||
      event.payload.transfer_side === peer.payload.transfer_side ||
      (event.payload.relationship_id === peer.payload.relationship_id
        ? !validBalanceExchange(event.payload, peer.payload)
        : !!event.payload.balance_exchange || !!peer.payload.balance_exchange) ||
      event.target_id === peer.target_id ||
      event.device_id !== peer.device_id ||
      (event.actor_account_id !== peer.actor_account_id &&
        (event.server_acked_at == null ||
          peer.server_acked_at == null ||
          (event.actor_account_id != null && peer.actor_account_id != null))))
  )
    return { kind: "quarantined", reason: "missing_prereq" };
  if (!peer && event.event_type === "entry_created" && event.payload?.transfer_id)
    return { kind: "quarantined", reason: "missing_prereq" };
  if (!isKnownEventType(event.event_type)) {
    // Unknown event_type means THIS BUILD doesn't know the type yet — not
    // that the row is garbage. A co-member on a newer release can author
    // types we only learn on the next app upgrade; tombstoning here
    // permanently buried exactly those events (migration 019's one-off
    // cursor rewind in lib/db.ts is the production scar of v0.5.x clients
    // dropping vault_device_* events this way). Quarantine instead: the
    // sweep re-runs the row every pass and it applies the moment
    // isKnownEventType passes post-upgrade. The label is 'applier_throw'
    // only because the migration-014 state-machine triggers enumerate the
    // allowed quarantine reasons and adding 'unknown_type' needs a
    // trigger-recreate migration; labels are telemetry-only (see
    // classifyApplierThrow) — retry behavior is identical.
    return { kind: "quarantined", reason: "applier_throw" };
  }
  if (event.vault_id == null) {
    // Migration 007 invariant: every event has vault_id. A row without
    // vault_id is pre-migration backfill — those are all already
    // backfilled as applied at migration time, so we shouldn't reach
    // this path. If we do: tombstone, because the role-gate needs
    // vault_id to resolve actor role.
    return { kind: "tombstoned", reason: "schema_invalid" };
  }
  const applier = APPLIERS[event.event_type];
  if (!applier) {
    // Known type without a registered applier (e.g. entry_settled is in
    // KNOWN_EVENT_TYPES but unwired) — same version-drift class as the
    // unknown-type branch above: retained until an upgrade registers the
    // applier, never permanently buried.
    return { kind: "quarantined", reason: "applier_throw" };
  }

  const db = await getDb();
  let verdict: ApplyAlreadyIngestedVerdict | null = null;

  // TWO-MUTEX LAYERING: our only caller (sweep.ts) holds sweepMutex, which
  // provides sweep-vs-sweep / mesh-batch exclusion ONLY. This transaction
  // ALSO needs applyEventMutex — expo-sqlite's withTransactionAsync is
  // NON-exclusive on the single shared connection, so a concurrent
  // applyEvent / push-ack / ingestPulledEvents BEGIN would tear one of the
  // two open txs into autocommit statements (silent half-applied
  // projection). Lock order is always sweepMutex → applyEventMutex and
  // never the reverse: nothing acquires sweepMutex while holding
  // applyEventMutex (applyEvent schedules its sweep AFTER releasing the
  // mutex, via the debounce timer), and no caller of this function holds
  // applyEventMutex — the acquisition here stays single-level, so the
  // non-reentrant Mutex cannot deadlock.
  const write = async (db: SQLiteTx) => {
        // 1. role-gate. Read-only on credentials and role-events.
        const gate = await checkRoleForEvent(db as SQLiteTx, event);
        if (!gate.ok) {
          verdict = classifyRoleGateRefusal(gate, event.event_type);
          return; // commit the txn — gate doesn't mutate state.
        }
        if (await requiresCreditAdmission(db, event, gate.current_role, gate.current_account_id)) {
          verdict = { kind: "quarantined", reason: "missing_prereq" };
          return;
        }
        for (const other of related) {
          const peerGate = await checkRoleForEvent(db, other);
          if (!peerGate.ok) {
            verdict = classifyRoleGateRefusal(peerGate, other.event_type);
            return;
          }
          if (
            await requiresCreditAdmission(
              db,
              other,
              peerGate.current_role,
              peerGate.current_account_id,
            )
          ) {
            verdict = { kind: "quarantined", reason: "missing_prereq" };
            return;
          }
        }

        // 2. applier dispatch. Throws roll the sub-txn back; we classify
        // the throw outside the await so the verdict survives the rollback.
        try {
          const displaced = await pendingMoveDisplacedByDeletion(db, moveSource ?? event);
          if (displaced && historical) throw new MissingPrereqError("Pending local correction");
          if (displaced) await revertEntryMove(db, displaced.vaultId, displaced.moveId, "entry_move_changed", Date.now());
          // A restored view can already hold the replacement, including newer
          // fields and a later tombstone. Keep it while admitting the pair.
          const existing = moveSource && await db.getFirstAsync(
            "SELECT 1 FROM entries WHERE vault_id=? AND id=?", event.vault_id, event.target_id,
          );
          const original = moveSource && await db.getFirstAsync<{ is_deleted: number }>(
            "SELECT is_deleted FROM entries WHERE vault_id=? AND id=?", event.vault_id, moveSource.target_id,
          );
          if (moveSource && !existing && !original) throw new MissingPrereqError("Missing source tally for correction");
          if (historical && moveSource && original && !original.is_deleted &&
              await db.getFirstAsync("SELECT 1 FROM entries WHERE id=? AND updated_at>?",
                moveSource.target_id, moveSource.hlc.pms))
            throw new MissingPrereqError("Newer local correction source");
          const recordAgain = moveSource?.event_type === "entry_deleted" && moveSource.payload.record_again;
          const ordered = recordAgain ? [event, ...related] : [...related, event];
          for (const member of ordered) {
            if ((member === event && existing) || (member === moveSource && (!original || original.is_deleted))) continue;
            // The tally can already be here: a snapshot holds it, or this phone
            // reads its book again from the first record. The row may include
            // later edits or a deletion that are never applied a second time, so
            // its creation must not replace it. Only the preview of a hawala or
            // of a bill gives way to the signed creation.
            if (member.event_type === "entry_created" &&
              (historical || peer || siblings.length || member.payload.hawala_change_id ||
                (member.origin === "remote" && !member.payload.hawala_id && !member.payload.bill_balance)) &&
              await db.getFirstAsync(
                "SELECT 1 FROM entries WHERE vault_id=? AND id=?", member.vault_id, member.payload.entry_id,
              )) continue;
            if (historical && !moveSource &&
              (member.event_type === "entry_deleted" || member.event_type === "entry_amended") &&
              await db.getFirstAsync(
                "SELECT 1 FROM entries WHERE id=? AND (is_deleted=1 OR updated_at>?)",
                member.target_id, member.hlc.pms,
              )) continue;
            const applyMember = member === moveSource ? APPLIERS.entry_deleted : applier;
            if (!applyMember) throw new MissingPrereqError("Missing customer move applier");
            if (member === event) await captureCreditMutationBaseline(db, event);
            await applyMember(db, member, gate.current_account_id ?? null);
            if (!moveSource && (member.event_type === "entry_amended" || member.event_type === "entry_deleted"))
              await (await import("../deleted-tally")).reconcileDeletedTally(db, member);
          }
        } catch (err) {
          verdict = classifyApplierThrow(err);
          // Re-throw so the txn rolls back — we don't want a half-applied
          // projection. The verdict is captured already.
          throw new Error("__replay_rollback__");
        }
        for (const member of [...related, event]) {
          const marked = await db.runAsync(
            `UPDATE event_log SET applied_at = ?, quarantine_reason = NULL, tombstone_reason = NULL
              WHERE event_id = ? AND applied_at IS NULL AND tombstone_reason IS NULL`,
            Date.now(),
            member.event_id,
          );
          if (marked.changes !== 1) throw new Error("Pending event changed during replay");
          if (historical) await db.runAsync("DELETE FROM app_meta WHERE key=?", "history_add:" + member.event_id);
          else if (moveSource) await db.runAsync("DELETE FROM credit_admission_intents WHERE event_id=?", member.event_id);
        }
        verdict = { kind: "applied" };
  };
  await applyEventMutex
    .runExclusive(async () => {
      const isolated = !!moveSource || !!await pendingMoveDisplacedByDeletion(db, event);
      if (isolated) await withIsolatedLedgerWrite(write);
      else await db.withTransactionAsync(() => write(db));
    })
    .catch((err) => {
      // Filter our sentinel rollback. Any OTHER throw is a SQLite-level
      // failure (e.g., trigger violation, busy) — surface as applier_
      // throw quarantine so the sweep retries.
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "__replay_rollback__") return;
      // Unexpected txn-layer error. Bias to quarantine for retry; loud
      // log so the next sweep's log shows it.
      console.warn(`[replay] txn-layer failure for ${event.event_id}`, err);
      verdict = { kind: "quarantined", reason: "applier_throw" };
    });

  // Defensive: if verdict is somehow still null (shouldn't happen),
  // quarantine for retry rather than asserting. The state machine NEVER
  // accepts an unknown verdict reaching permanence.
  if (verdict == null) {
    console.warn(
      `[replay] verdict was unset after txn for ${event.event_id} — defaulting to applier_throw`,
    );
    return { kind: "quarantined", reason: "applier_throw" };
  }
  return verdict;
}

function validBalanceExchange(a: EntryCreatedEvent["payload"], b: EntryCreatedEvent["payload"]) {
  return (
    ((a.balance_exchange === "source" && b.balance_exchange === "destination") ||
      (a.balance_exchange === "destination" && b.balance_exchange === "source")) &&
    !!a.currency &&
    !!b.currency &&
    a.currency !== b.currency &&
    !isMetal(a.currency) &&
    !isMetal(b.currency)
  );
}
