// Projection module entry point. Owns:
//   - The Applier type
//   - The APPLIERS registry (event_type -> applier function)
//   - applyEvent: the single transactional entry point used by BOTH local
//     writes (via the appendXxx helpers in lib/event-log.ts) and remote
//     writes (Phase 3 sync worker pulls call applyEvent with origin='remote').
//   - _dispatchProjectionApplier: dev-only direct applier dispatch used by
//     lib/__dev__/replay-test.ts to rebuild the projection from event_log
//     without going through applyEvent's HLC tick + INSERT OR IGNORE machinery.
//
// Extracted from event-log.ts as part of the Phase 3 modularity refactor.
// Behavior is unchanged: every SQL statement, every guard, every comment is
// preserved byte-for-byte from the original implementation. The Go projection
// in apps/backend/internal/sync/project.go must produce equivalent output
// to the dispatched chain below — verified by the shared JSON conformance
// corpus in apps/_shared/projection-corpus/.

import { getAccountIdSync, getAppMetaInTx, getDb, getInstallIdSync, setAppMetaInTx, withIsolatedLedgerWrite, type SQLiteTx } from "../db-tx";
import { isTransferUndoEvent } from "../entry-correction-ids";
import { entryMoveId, hasPendingEntryMove, hasPendingMoveForRelationship, PendingEntryMoveError, validEntryMovePair } from "../entry-move-pair";
import type { EventType, LedgerEvent, VaultRole } from "../events";
import { isKnownEventType } from "../events";
import { signEvent } from "../event-sig";
import { DeviceKeyUnavailableError, getDeviceSigner, type DeviceSigner } from "../mesh/device-key";
import { deserializeHLC, serializeHLC, tickLocal, tickReceive, type HLC } from "../hlc";
import { deniedCustomRoleForEvent } from "../vault-custom-role-policy";

import { applyAccountBound } from "./account";
import { applyCustomerGroup, applyPersonGroupSet } from "./customer_groups";
import {
  applyEntryAmended,
  applyEntryCreated,
  applyEntryDeleted,
  applyEntrySettled,
} from "./entries";
import {
  applyPersonAdded,
  applyPersonArchived,
  applyPersonPhoneChanged,
  applyPersonDefaultCurrencySet,
  applyPersonNoteSet,
  applyPersonRenamed,
  applyPersonUnarchived,
} from "./persons";
import { checkRoleForEvent, recordRoleGateReject, type RoleGateResult } from "./role-gate";
import { applyShopProfileUpdated } from "./shop";
import { applyTallyNote } from "./tally_notes";
import { applyVaultDeviceAdded, applyVaultDeviceRemoved } from "./vault_devices";
import {
  applyVaultMemberAdded,
  applyVaultMemberRemoved,
  applyVaultMemberRoleChanged,
} from "./vault_members";
import { applyVaultSettingSet } from "./vault_settings";
import { notifyProjectionConflictsChanged } from "../projection-conflicts";
import { Mutex } from "../util/mutex";
import { invalidateVaultRoleCache, withDeferredVaultRoleNotifications } from "../use-vault-role";
import {
  captureCreditMutationBaseline,
  deferCreditAdmission,
  requiresCreditAdmission,
} from "../credit-admission";

// Serializes every applyEvent transaction (and pull's post-batch patch tx —
// see lib/sync/pull.ts). expo-sqlite's withTransactionAsync is documented
// NON-exclusive: two concurrent callers interleave on the same connection,
// the second BEGIN throws, and its rollback can tear the first caller's
// open transaction into autocommit statements. That hazard predates M1,
// but the author_seq assignment (MAX()+1 read-then-INSERT under a UNIQUE
// index) now leans on transaction exclusivity, so we make it real.
//
// EVERY event_log/projection write-transaction on the shared connection
// must hold this mutex: applyEvent (below), push's ack tx (lib/sync/push.ts),
// ingestPulledEvents (./ingest-row.ts), the sweep's per-event replay tx
// (./replay.ts), and the mesh ingest txs (lib/mesh/anti-entropy.ts). The
// last two acquire it while ALREADY holding sweepMutex (./sweep.ts) — that
// order, sweepMutex → applyEventMutex, is the ONLY permitted nesting.
// Never take sweepMutex (or await anything that does) while holding this
// mutex: both Mutexes are non-reentrant FIFO chains and the reverse order
// deadlocks. applyEvent stays safe because its scheduleSweep fires
// post-release via the debounce timer.
export const applyEventMutex = new Mutex();

// app_meta key for the persisted HLC frontier. JSON-encoded {pms, l, did}.
// Read/written inside the same transaction as every event_log INSERT.
const HLC_LAST_KEY = "hlc_last";

// Mythos Fix Set A: thrown by applyEvent when a LOCAL-origin event cannot
// be signed because the device key / pubkey cache is unavailable. The old
// behavior was to swallow the signing failure and land the row with
// signer_device_pubkey = NULL — which then gets refused at every peer's
// mesh ingest (verifyAndIngest → missing_signer_pubkey, pre-insert, head
// never advances, re-sent forever, never applied), silently killing sync
// AND leaving the members projection empty/wrong on the owner. A save that
// cannot be signed must fail VISIBLY rather than succeed-then-never-sync.
// Re-exported from event-log.ts so save handlers import it next to
// RoleGateRejectionError.
export class EventSigningUnavailableError extends Error {
  readonly kind = "signing_unavailable" as const;
  constructor(message = "event signing unavailable") {
    super(message);
    this.name = "EventSigningUnavailableError";
  }
}

// ---------- applier registry ----------

export type Applier = (
  tx: SQLiteTx,
  event: LedgerEvent,
  authenticatedAccountId?: string | null,
) => Promise<void>;

// Cast through unknown so each typed applier slots into the homogeneous
// registry without losing its own narrow event-type signature at call sites.
// Phase 2 wires entry_* + person_* + shop_profile_updated + account_bound.
export const APPLIERS: Partial<Record<EventType, Applier>> = {
  group_created: applyCustomerGroup as unknown as Applier,
  group_renamed: applyCustomerGroup as unknown as Applier,
  group_archived: applyCustomerGroup as unknown as Applier,
  person_group_set: applyPersonGroupSet as unknown as Applier,
  entry_created: applyEntryCreated as unknown as Applier,
  entry_amended: applyEntryAmended as unknown as Applier,
  entry_deleted: applyEntryDeleted as unknown as Applier,
  // Settlement chapter marker (2026-07-27). Wired ~2 years after the type
  // was reserved; old clients quarantine it (known-type-no-applier) and
  // self-heal on upgrade — see replay.ts.
  entry_settled: applyEntrySettled as unknown as Applier,
  tally_note_added: applyTallyNote,
  tally_note_removed: applyTallyNote,

  // Phase 2 — users / relationships / shop_profile. account_bound is
  // registered too even though its local applier is a no-op: dispatching
  // (rather than throwing) keeps the event in the local log for
  // forward-sync + replay, while the backend handles retroactive
  // author re-stamping.
  person_added: applyPersonAdded as unknown as Applier,
  person_renamed: applyPersonRenamed as unknown as Applier,
  person_phone_changed: applyPersonPhoneChanged as unknown as Applier,
  person_default_currency_set: applyPersonDefaultCurrencySet as unknown as Applier,
  person_note_set: applyPersonNoteSet as unknown as Applier,
  person_archived: applyPersonArchived as unknown as Applier,
  person_unarchived: applyPersonUnarchived as unknown as Applier,
  shop_profile_updated: applyShopProfileUpdated as unknown as Applier,
  account_bound: applyAccountBound as unknown as Applier,

  // Phase 4 — vault membership + vault-scoped settings. Closes Phase 3
  // caveat #2: pull no longer throws-then-skips these events. The first
  // three appliers update vault_members_mirror so useVaultRole reflects
  // server-side ACL changes; vault_setting_set upserts vault_settings
  // with per-key LWW.
  vault_member_added: applyVaultMemberAdded as unknown as Applier,
  vault_member_role_changed: applyVaultMemberRoleChanged as unknown as Applier,
  vault_member_removed: applyVaultMemberRemoved as unknown as Applier,
  vault_setting_set: applyVaultSettingSet as unknown as Applier,

  // M2 membership chain — device-binding fold into vault_device_registry
  // (migration 019). Appliers only fold; authorization is the role-gate +
  // chain fold's job. See lib/projection/vault_devices.ts.
  vault_device_added: applyVaultDeviceAdded as unknown as Applier,
  vault_device_removed: applyVaultDeviceRemoved as unknown as Applier,
};

// ---------- single transactional entry point ----------
//
// Local writes call this via the appendEntry* helpers in event-log.ts.
// Remote writes (Phase 3 sync worker + Phase 5 mesh) call it directly with
// origin='remote'. Migration 006 backfill calls it with origin='backfill'.
//
// Contract:
//   - HLC tick + event_log INSERT + projection update + hlc_last write are
//     ONE transaction. WAL mode gives us serial semantics on the single
//     shared connection, so two concurrent appendEntry calls cannot interleave.
//   - Idempotent by event_id (INSERT OR IGNORE). If a duplicate id lands,
//     applied=false and the projection applier is NOT dispatched. This is
//     how Phase 3 retries land safely.
//   - If the applier throws, the whole transaction rolls back. The event_log
//     row, the projection update, and the hlc_last advance all disappear.
// Reason codes surfaced alongside applied=false so append-helpers (and
// their UI callers) can differentiate a "role-gate refused" no-op from a
// duplicate event_id no-op or a preflight-aborted no-op.
//
// - "duplicate"      — INSERT OR IGNORE matched an existing event_id.
//                       Projection is already up-to-date from the original
//                       apply; the caller should treat this as success.
// - "preflight"      — preflightAbort returned true (e.g. entry is already
//                       deleted). No event_log row, no projection update;
//                       UI should treat as a benign no-op.
// - "role_gate"      — checkRoleForEvent refused. Event_log row was kept
//                       (audit trail) but projection was NOT updated.
//                       This is the case the "demoted editor" UI needs to
//                       surface — see lib/projection-conflicts for the
//                       reactive surface; the append helper can also throw
//                       a typed RoleGateRejectionError so synchronous
//                       callers (entry/new save handler) can surface a
//                       specific "you don't have permission" toast.
export type ApplyEventNotAppliedReason =
  | "duplicate"
  | "preflight"
  | "role_gate"
  | "credit_admission";

export type ApplyEventResult =
  | { applied: true }
  | {
      applied: false;
      reason: ApplyEventNotAppliedReason;
      role_gate?: {
        reason: "insufficient_role" | "unknown_actor" | "unsigned_event" | "bad_signature";
        current_role: string | null;
        required_role: VaultRole;
      };
    };

type ApplyEventOptions = {
  origin: "local" | "remote" | "backfill";
  // Runs under the same transaction as the event insert and projection.
  preflightAbort?: (tx: SQLiteTx) => Promise<boolean>;
  // Local side effects (e.g. media outbox) share the event's commit.
  onLocalAdmission?: (tx: SQLiteTx) => Promise<void>;
  holdDeletion?: boolean;
  correctionCreditPending?: boolean;
  localOnlyTransferUndo?: boolean;
  guard?: () => void;
};

function validateEventForApply(event: LedgerEvent, opts: ApplyEventOptions): Applier {
  // Hawalas are admitted together with the journal record by the server.
  if (opts.origin === "local" && event.event_type === "entry_created" && event.payload.hawala_id)
    throw new Error("Record hawalas from the hawala journal");
  if (!isKnownEventType(event.event_type)) {
    // No CHECK constraint on event_type in the schema — validate here at
    // insert. Unknown types from a future client build are refused so the
    // projection cannot diverge from the log.
    throw new Error(`unknown event_type: ${String(event.event_type)}`);
  }
  // After migration 007 every event must carry a vault_id (the column is
  // still nullable in the schema for backward-compat with pre-migration
  // rows the backfill stamped, but no NEW event should ever land with null).
  if (opts.origin === "local" && event.vault_id == null) {
    throw new Error(
      `cannot append event ${event.event_id} of type ${event.event_type}: vault_id is null (migration 007 not yet run, or append helper failed to stamp it)`,
    );
  }
  const applier = APPLIERS[event.event_type];
  if (!applier) {
    throw new Error(`no projection applier for event_type ${event.event_type}`);
  }

  return applier;
}

async function getLocalEventSigner(): Promise<DeviceSigner> {
  // Phase 8 event signing: take the device SIGNER outside the tx. This is
  // the only place a local write touches SecureStore, and it must stay
  // outside the transaction: getDeviceSigner() validates that the private
  // seed and the app_meta pubkey mirror agree and REPAIRS them when they
  // don't (a phone restored from Android backup carries the mirror but not
  // the Keystore-wrapped seed — every write on that phone used to throw a
  // plain Error mid-transaction and surface as "Couldn't save. Try again."
  // forever). The repair writes app_meta, which inside the tx would roll
  // back with it; device-key.ts refuses to repair in-transaction, so the
  // ordering here is what makes the heal possible.
  //
  // The snapshot is what gets used inside the tx — not a re-read of the
  // module caches — so signOut's clearDeviceKey() racing this write cannot
  // strip the key between pre-warm and sign, and the stamped
  // signer_device_pubkey is always the key that produced the signature.
  // Skipped for non-local origins: those events were signed by the
  // authoring device and we re-verify their signature, not re-sign.
  //
  // A typed DeviceKeyUnavailableError (locked keychain, SecureStore refused
  // the write, repair needed while some other transaction is open) becomes
  // EventSigningUnavailableError so the save handlers show the actionable
  // "couldn't prepare a secure save" copy. Anything else (a SQLite error
  // reading app_meta) propagates as-is for the storage classifier.
  let signer: DeviceSigner | null = null;
  try {
    signer = await getDeviceSigner({ interactive: true });
  } catch (err) {
    if (err instanceof DeviceKeyUnavailableError && err.reason === "in_transaction") {
      // A repair was needed while some other transaction was open (the
      // launch sweep cycling per-event transactions is the realistic
      // collider). Retry once under applyEventMutex: every event
      // transaction holds it, so the repair runs between them. We hold no
      // sweepMutex here, so the sweepMutex → applyEventMutex order stands.
      try {
        signer = await applyEventMutex.runExclusive(() => getDeviceSigner({ interactive: true }));
      } catch (retryErr) {
        if (retryErr instanceof DeviceKeyUnavailableError) {
          throw new EventSigningUnavailableError(
            `device signing key unavailable (${retryErr.reason}): ${retryErr.message}`,
          );
        }
        throw retryErr;
      }
    } else if (err instanceof DeviceKeyUnavailableError) {
      throw new EventSigningUnavailableError(
        `device signing key unavailable (${err.reason}): ${err.message}`,
      );
    } else {
      throw err;
    }
  }

  if (!signer) throw new EventSigningUnavailableError();
  return signer;
}

export async function applyEvent(
  event: LedgerEvent,
  opts: ApplyEventOptions,
): Promise<ApplyEventResult> {
  if (opts.origin === "local" && entryMoveId(event))
    throw new Error("A customer move must be saved together");
  if (opts.origin === "local" && event.event_type === "entry_created" && event.payload.transfer_id)
    throw new Error("Transfer entries must be saved together");
  validateEventForApply(event, opts);
  const signer = opts.origin === "local" ? await getLocalEventSigner() : null;
  const db = await getDb();
  let result!: ApplyEventResult;
  await applyEventMutex.runExclusive(() =>
    db.withTransactionAsync(async () => {
      opts.guard?.();
      result = await applyEventInTransaction(db, event, opts, signer);
      if (opts.origin === "local" && (result.applied || result.reason === "credit_admission"))
        await opts.onLocalAdmission?.(db);
      opts.guard?.();
    }),
  );
  notifyAppliedEvent(event, opts.origin, result);
  return result;
}

/** A refused member operation aborts its entire local handover. */
export class AtomicEventRejectionError extends Error {
  readonly kind = "atomic_event_rejected" as const;
  constructor(
    readonly index: number,
    readonly result: Extract<ApplyEventResult, { applied: false }>,
  ) {
    super(`Atomic event ${index} was not applied (${result.reason})`);
    this.name = "AtomicEventRejectionError";
  }
}

/** All events become visible together, or none do. The ordinary single-event
 * path still commits its refused-event audit trail as before. */
export async function applyLocalEventsAtomically(
  events: readonly LedgerEvent[],
  // Runs inside the batch transaction: inspect roles directly through tx,
  // never through external readVaultRole (which waits for the batch to settle).
  opts: {
    preflight?: (tx: SQLiteTx) => Promise<void>;
    expectedSignerPubkey?: string;
    /** If either transfer account requires admission, hold both entries. */
    onTransferPending?: () => void;
    /** Records a group of locally visible, unsent ordinary deletions. */
    holdDeletion?: (tx: SQLiteTx) => Promise<void>;
    correctionCreditAdmission?: (tx: SQLiteTx) => Promise<boolean>;
    correctionOnSave?: (tx: SQLiteTx) => Promise<void>;
    /** Keep a mixed archive and local preferences invisible until commit. */
    isolated?: boolean;
    localOnlyTransferUndo?: boolean;
    /** Synchronous session/scope check, including after asynchronous signing. */
    guard?: () => void;
  } = {},
): Promise<{ credit_pending: boolean }> {
  if (events.length === 0) throw new Error("An atomic event batch cannot be empty");
  const move = events.some(entryMoveId);
  if (opts.holdDeletion && (move || events.some((e) => e.event_type !== "entry_deleted" || e.payload.bill_balance)))
    throw new Error("Expected ordinary entry deletions");
  const recordAgain = move && events[1]?.event_type === "entry_deleted" && events[1].payload.record_again === true;
  const removal = events[recordAgain ? 1 : 0];
  const replacement = events[recordAgain ? 0 : 1];
  if (move && (events.length !== 2 || !validEntryMovePair(removal, replacement)))
    throw new Error("Expected one customer move pair");
  const transfer = events.some((e) => e.event_type === "entry_created" && !!e.payload.transfer_id);
  if (
    transfer &&
    (events.length !== 2 ||
      events[0].event_type !== "entry_created" ||
      events[1].event_type !== "entry_created" ||
      !events[0].payload.transfer_id ||
      events[0].payload.transfer_id !== events[1].payload.transfer_id ||
      events[0].payload.transfer_side !== "from" ||
      events[1].payload.transfer_side !== "to")
  )
    throw new Error("Expected a pair of transfer entries");
  let pending = 0;
  const vaultId = events[0].vault_id;
  const deviceId = events[0].device_id;
  for (const event of events) {
    validateEventForApply(event, { origin: "local" });
    if (event.vault_id !== vaultId || event.device_id !== deviceId)
      throw new Error("Atomic local events must share a vault and authoring device");
  }
  const signer = await getLocalEventSigner();
  if (opts.expectedSignerPubkey != null && signer.pubkey_b64 !== opts.expectedSignerPubkey) {
    throw new EventSigningUnavailableError("device signing key changed before the atomic save");
  }
  const db = await getDb();
  await applyEventMutex.runExclusive(() =>
    withDeferredVaultRoleNotifications(async () => {
      try {
        const write = async (tx: SQLiteTx) => {
          opts.guard?.();
          await opts.preflight?.(tx);
          const correctionCreditPending = await opts.correctionCreditAdmission?.(tx) ?? false;
          for (const [index, event] of events.entries()) {
            opts.guard?.();
            const result = await applyEventInTransaction(
              tx,
              event,
              { origin: "local", holdDeletion: !!opts.holdDeletion, correctionCreditPending,
                localOnlyTransferUndo: opts.localOnlyTransferUndo },
              signer,
              transfer ? events[1 - index] : undefined,
            );
            if (!result.applied) {
              if ((!transfer && !correctionCreditPending) || result.reason !== "credit_admission")
                throw new AtomicEventRejectionError(index, result);
              pending++;
            }
            opts.guard?.();
          }
          if (pending && pending !== events.length) throw new Error("Group admission changed during save");
          await opts.holdDeletion?.(tx);
          await opts.correctionOnSave?.(tx);
        };
        if (move || opts.holdDeletion || opts.isolated) await withIsolatedLedgerWrite(write);
        else await db.withTransactionAsync(() => write(db));
      } catch (err) {
        // A gate may have cached authority from an earlier event in the now
        // rolled-back batch. Clear it before the lock admits another write.
        invalidateVaultRoleCache(vaultId ?? undefined);
        throw err;
      }
    }),
  );
  // One committed change notification is enough for the entire vault. No
  // subscriber, sweep or network worker sees only the promotion half.
  if (pending) opts.onTransferPending?.();
  notifyAppliedEvent(events[0], "local", { applied: true });
  return { credit_pending: pending > 0 };
}

// Shared transaction body. The caller owns applyEventMutex and the transaction;
// this helper never reacquires either and never publishes post-commit effects.
async function applyEventInTransaction(
  db: SQLiteTx,
  event: LedgerEvent,
  opts: ApplyEventOptions,
  signer: DeviceSigner | null,
  creditPeer?: LedgerEvent,
): Promise<ApplyEventResult> {
  const applier = validateEventForApply(event, opts);
  const moveId = entryMoveId(event);
  if (opts.origin === "local" && (event.event_type === "entry_settled" || event.event_type === "person_archived") &&
    await hasPendingMoveForRelationship(db, event.vault_id, event.relationship_id))
    throw new PendingEntryMoveError();
  if (opts.origin === "local" && (event.event_type === "entry_settled" || event.event_type === "person_archived")) {
    const { assertNoOpenDeletionForRelationship } = await import("../deletion-undo-state");
    await assertNoOpenDeletionForRelationship(db, event.vault_id, event.relationship_id);
  }
  if (
    opts.origin === "local" &&
    (event.event_type === "entry_amended" || event.event_type === "entry_deleted")
  ) {
    if (await hasPendingEntryMove(db, event.vault_id, event.target_id)) throw new PendingEntryMoveError();
    const linked = await db.getFirstAsync(
      "SELECT 1 FROM entries WHERE vault_id=? AND id=? AND json_extract(field_hlcs,'$.bill_balance') IS NOT NULL",
      event.vault_id,
      event.target_id,
    );
    if (linked) throw new Error("Change this balance from the original bill");
  }
  let applied = false;
  // Tracks WHY applied=false so the return shape can be discriminated by
  // the caller. Initialized to "duplicate" because the most common
  // non-applied path is the INSERT OR IGNORE PK collision; the role-gate
  // and preflight paths overwrite it. Held inside an object so TypeScript
  // doesn't narrow the type to the initializer literal through the closure
  // mutation that happens inside withTransactionAsync.
  const notApplied: {
    reason: ApplyEventNotAppliedReason;
    roleGateDetail: Extract<RoleGateResult, { ok: false }> | null;
  } = { reason: "duplicate", roleGateDetail: null };

  const outcome = (): ApplyEventResult => {
    if (applied) return { applied: true };
    if (notApplied.reason === "role_gate" && notApplied.roleGateDetail != null) {
      return {
        applied: false,
        reason: "role_gate",
        role_gate: {
          reason: notApplied.roleGateDetail.reason,
          current_role: notApplied.roleGateDetail.current_role,
          required_role: notApplied.roleGateDetail.required_role,
        },
      };
    }
    return { applied: false, reason: notApplied.reason };
  };
  // 0. Optional inside-tx pre-flight.
  if (opts.preflightAbort && (await opts.preflightAbort(db))) {
    applied = false;
    notApplied.reason = "preflight";
    return outcome();
  }
  // A current custom role controls new local authorship. It must never make
  // accepted historical events disappear on pull, replay, or restore.
  if (opts.origin === "local" && event.vault_id) {
    const role = await deniedCustomRoleForEvent(db, event.vault_id, getAccountIdSync(), event.event_type);
    if (role) {
      return {
        applied: false,
        reason: "role_gate",
        role_gate: { reason: "insufficient_role", current_role: role, required_role: role },
      };
    }
  }

  // 1. HLC tick — read frontier, advance, write back at the end.
  const nowMs = Date.now();
  const prevRaw = await getAppMetaInTx(db, HLC_LAST_KEY);
  const prev = prevRaw ? deserializeHLC(prevRaw) : null;

  let newHlc: HLC;
  if (opts.origin === "local") {
    newHlc = tickLocal(prev, nowMs, event.device_id);
  } else {
    // Remote and backfill arrive with their own HLC already stamped — we
    // merge it into our frontier so our next local tick can't sort before
    // an event we've already accepted.
    newHlc = tickReceive(prev, event.hlc, nowMs, getInstallIdSync());
  }

  // Build the stamped event locally rather than mutating the caller's
  // object. The applier sees the final event with its real HLC; the
  // caller's reference is unchanged.
  const stampedBase: LedgerEvent = {
    ...event,
    hlc: opts.origin === "local" ? newHlc : event.hlc,
    device_id: opts.origin === "local" ? newHlc.did : event.device_id,
    appended_at: nowMs,
    origin: opts.origin,
  };

  // Phase 8 D-ROLE-ENFORCEMENT-MOBILE: sign LOCAL-origin events AFTER
  // tickLocal stamps the final HLC. Remote-origin events arrive with
  // their authoring device's signature already populated by the wire
  // (anti-entropy.ts) — we re-verify it inside checkRoleForEvent, not
  // here. Backfill-origin events are unsigned (synthetic pre-Phase 8).
  let stamped: LedgerEvent = stampedBase;
  if (opts.origin === "local") {
    // The signer snapshot was taken above (we threw
    // EventSigningUnavailableError otherwise) and holds the seed bytes,
    // so signing here does no I/O and cannot observe a cleared cache. We
    // DELIBERATELY let signEvent throw rather than swallowing: a local
    // write that cannot be signed must fail visibly instead of landing a
    // non-propagatable row. The throw unwinds the tx (nothing is written)
    // and the caller surfaces a clear message.
    if (!signer) {
      throw new EventSigningUnavailableError("device signer missing for a local event");
    }
    const sig = await signEvent(
      stampedBase as unknown as Parameters<typeof signEvent>[0],
      signer.sign,
    );
    stamped = {
      ...stampedBase,
      event_sig_b64: sig,
      signer_device_pubkey: signer.pubkey_b64,
    } as LedgerEvent;
  }

  // 2. INSERT OR IGNORE — idempotent by event_id.
  //
  // MIGRATION 014 HOTFIX: the state-machine trigger created by
  // migration 014 requires `ingested_at IS NOT NULL` on every
  // INSERT into event_log. Without setting it here, the trigger
  // ABORTs every local write — every contact-create, every entry-
  // append, every vault_member_added event. Caught by user testing
  // the same day the migration shipped.
  //
  // For local-origin events: ingested_at = applied_at = appended_at,
  // because the local path is atomic INSERT+role-gate+applier inside
  // one withTransactionAsync. If role-gate refuses (line 317 below),
  // we UPDATE applied_at back to NULL so the sweep can retry on the
  // next role-elevation event. If the applier throws, the entire
  // txn rolls back, including this INSERT — no row, no inconsistency.
  //
  // For remote-origin events going through this path (pull from
  // backend, NOT mesh): same semantic — the server is authoritative,
  // we believe what it tells us. (Mesh-origin events DO NOT use
  // this path; they go through anti-entropy.ts's verifyAndIngest
  // pipeline which sets ingested_at and defers applied_at to the
  // sweep.)
  // Sync v2 M1 (migration 018): per-author sequence number. Authoring
  // origins (local + backfill synthetics) assign the next seq for this
  // (vault, device) inside the same tx as the INSERT (serialized by
  // applyEventMutex). Remote origin trusts the wire (the author assigned
  // it); legacy remote events without one stay NULL. Never signed.
  let authorSeq: number | null;
  if (opts.origin === "remote") {
    authorSeq = stamped.author_seq ?? null;
    // Slot pre-check: if a DIFFERENT local row already holds this
    // (vault, author, seq) slot (divergent legacy backfills meeting
    // through a relay), sacrifice the seq — NEVER the event. Without
    // this, INSERT OR IGNORE swallows the UNIQUE-index violation, the
    // event is silently dropped as a "duplicate", and the pull cursor
    // advances past it forever: permanent, unhealable replica
    // divergence. Same intent as push.ts's seq_conflict strip and
    // pull.ts's UPDATE OR IGNORE backfill.
    if (authorSeq != null && stamped.vault_id != null) {
      const slot = await db.getFirstAsync<{ event_id: string }>(
        `SELECT event_id FROM event_log
        WHERE vault_id = ? AND device_id = ? AND author_seq = ?`,
        stamped.vault_id,
        stamped.device_id,
        authorSeq,
      );
      if (slot && slot.event_id !== stamped.event_id) {
        authorSeq = null;
      }
    }
  } else if (opts.origin === "local" && (moveId || opts.holdDeletion || isTransferUndoEvent(stamped))) {
    // HTTPS arbitrates changes that may need an atomic local rollback.
    authorSeq = null;
  } else if (stamped.author_seq != null) {
    authorSeq = stamped.author_seq;
  } else {
    authorSeq = await nextAuthorSeqInTx(db, stamped);
    // Conflict floor (own device only): if a previous push had OUR seq N
    // stripped via seq_conflict (server slot squatted — pathological:
    // install-id clone or local reset), MAX()+1 would re-mint N forever.
    // The floor marks "lowest seq we may still use"; it advances ONLY on
    // strip (lib/sync/push.ts), never on assignment, so the duplicate
    // path can't burn seqs and normal operation has zero gaps.
    if (stamped.vault_id != null && stamped.device_id === getInstallIdSync()) {
      const floorRaw = await getAppMetaInTx(db, `author_seq_floor:${stamped.vault_id}`);
      const floor = floorRaw ? Number(floorRaw) : 0;
      if (Number.isFinite(floor) && floor > authorSeq) {
        authorSeq = floor;
      }
    }
  }

  const result = await db.runAsync(
    `INSERT OR IGNORE INTO event_log (
     event_id, event_type, vault_id, target_id, relationship_id,
     hlc_physical_ms, hlc_logical, hlc_device_id,
     device_id, author_user_id_local_only, actor_account_id,
     payload_json, payload_schema,
     appended_at, server_acked_at, rejected_at, origin,
     event_sig_b64, signer_device_pubkey,
     ingested_at, applied_at, author_seq
   ) VALUES (?, ?, ?, ?, ?,  ?, ?, ?,  ?, ?, ?,  ?, ?,  ?, ?, ?, ?,  ?, ?,  ?, ?, ?)`,
    stamped.event_id,
    stamped.event_type,
    stamped.vault_id,
    stamped.target_id,
    stamped.relationship_id,
    stamped.hlc.pms,
    stamped.hlc.l,
    stamped.hlc.did,
    stamped.device_id,
    stamped.author_user_id_local_only,
    stamped.actor_account_id,
    JSON.stringify(stamped.payload),
    stamped.payload_schema,
    stamped.appended_at,
    stamped.server_acked_at,
    stamped.rejected_at,
    stamped.origin,
    stamped.event_sig_b64 ?? null,
    stamped.signer_device_pubkey ?? null,
    stamped.appended_at,
    stamped.appended_at,
    authorSeq,
  );

  // changes === 0 means the INSERT OR IGNORE hit the PK and skipped.
  // Duplicate event — projection already reflects it from the first apply.
  if (result.changes === 0) {
    applied = false;
    notApplied.reason = "duplicate";
    return outcome();
  }

  // 3. Pre-flight role gate (Phase 8 D-ROLE-ENFORCEMENT-MOBILE). MUST
  //    run AFTER the INSERT OR IGNORE (so a duplicate event's role
  //    isn't re-checked) and BEFORE the applier dispatch (so an
  //    unauthorized event never mutates the projection).
  //
  //    On reject, the event_log row stays — the log is append-only
  //    and the audit trail benefits from seeing the attempt — but
  //    projection_conflicts gets a row and applier dispatch is
  //    SKIPPED. We still advance the HLC cursor so the frontier
  //    doesn't get stuck on a rejected event.
  const gate = await checkRoleForEvent(db, stamped);
  if (!gate.ok) {
    // MIGRATION 014 HOTFIX: the INSERT above optimistically set
    // applied_at = appended_at because the local path normally
    // commits ingest+apply atomically. Now that role-gate refused,
    // the applier WILL NOT run, so applied_at is wrong. Clear it
    // and set quarantine_reason so the sweep retries on a later
    // role-elevation event.
    await db.runAsync(
      `UPDATE event_log
        SET applied_at = NULL, quarantine_reason = 'role_insufficient'
      WHERE event_id = ?`,
      stamped.event_id,
    );
    await recordRoleGateReject(db, stamped, gate);
    await setAppMetaInTx(db, HLC_LAST_KEY, serializeHLC(newHlc));
    applied = false;
    notApplied.reason = "role_gate";
    notApplied.roleGateDetail = gate;
    return outcome();
  }

  await captureCreditMutationBaseline(db, stamped);
  // Use the same durable admission hold even for an owner. The server picks
  // one reversal, leaving the deterministic entry IDs free on the losing phone.
  const pendingUndo = opts.origin === "local" && !opts.localOnlyTransferUndo && stamped.server_acked_at == null && isTransferUndoEvent(stamped);
  const needsCreditAdmission = opts.correctionCreditPending || (!moveId && !opts.holdDeletion &&
    (pendingUndo || (await requiresCreditAdmission(db, stamped, gate.current_role, gate.current_account_id)) ||
      (creditPeer &&
        (await requiresCreditAdmission(
          db,
          creditPeer,
          gate.current_role,
          gate.current_account_id,
        )))));
  if (needsCreditAdmission &&
    (stamped.event_type === "entry_created" ||
      stamped.event_type === "entry_amended" ||
      stamped.event_type === "entry_deleted")
  ) {
    await deferCreditAdmission(db, stamped);
    await setAppMetaInTx(db, HLC_LAST_KEY, serializeHLC(newHlc));
    applied = false;
    notApplied.reason = "credit_admission";
    return outcome();
  }

  // 4. Dispatch to projection applier. Throws roll the entire tx back.
  await applier(db, stamped, gate.current_account_id ?? null);
  if (!moveId && stamped.event_type === "entry_deleted" && !stamped.payload.bill_balance)
    await (await import("../deleted-tally")).reconcileDeletedTally(db, stamped);

  // 5. Advance the HLC cursor. Done last so a failed applier doesn't burn
  //    the frontier.
  await setAppMetaInTx(db, HLC_LAST_KEY, serializeHLC(newHlc));

  applied = true;
  return outcome();
}

function notifyAppliedEvent(
  event: LedgerEvent,
  origin: ApplyEventOptions["origin"],
  result: ApplyEventResult,
): void {
  // Post-commit notification: subscribers to projection_conflicts (the
  // demotion banner / toast) re-query and surface the new row. Fires
  // outside the tx so subscribers see the committed state.
  if (!result.applied && result.reason === "role_gate") {
    notifyProjectionConflictsChanged();
  }

  // Migration 014 trigger (c): a role-changing event MAY cure events
  // currently quarantined as role_insufficient. Also covers trigger
  // (a) for local appends — a new event landing might be the prereq
  // for a missing_prereq quarantine elsewhere. Debounced + idempotent
  // (sweep is a no-op when nothing's quarantined), so it's safe to
  // call on every successful apply. Lazy-import to avoid circular
  // deps between projection/index.ts and projection/sweep.ts.
  if ((result.applied || result.reason === "credit_admission") && event.vault_id != null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { scheduleSweep } = require("./sweep") as {
        scheduleSweep: (vaultId: string) => void;
      };
      scheduleSweep(event.vault_id);
    } catch {
      /* sweep is best-effort */
    }
    // Notify UI + the mesh push loop that the ledger changed. origin lets the
    // mesh filter to LOCAL writes only (push our own edits; never re-dial in
    // response to a remote apply). Fires post-commit so subscribers read
    // committed state. Lazy require to avoid a projection↔ledger-events cycle.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { emitLedgerApplied } = require("../ledger-events") as typeof import("../ledger-events");
      emitLedgerApplied(event.vault_id, origin, event.event_type);
    } catch {
      /* best-effort */
    }
  }
}

// Next per-author sequence for an authoring-origin event, computed inside
// the caller's transaction (Sync v2 M1; see migration 018 in lib/db.ts).
// Branched SQL so the common vault-scoped case hits the
// idx_event_log_author_seq index instead of a COALESCE expression scan.
async function nextAuthorSeqInTx(
  db: SQLiteTx,
  e: { vault_id: string | null; device_id: string },
): Promise<number> {
  const row =
    e.vault_id != null
      ? await db.getFirstAsync<{ next_seq: number }>(
          `SELECT COALESCE(MAX(author_seq), 0) + 1 AS next_seq
             FROM event_log
            WHERE vault_id = ? AND device_id = ?`,
          e.vault_id,
          e.device_id,
        )
      : await db.getFirstAsync<{ next_seq: number }>(
          `SELECT COALESCE(MAX(author_seq), 0) + 1 AS next_seq
             FROM event_log
            WHERE vault_id IS NULL AND device_id = ?`,
          e.device_id,
        );
  return row?.next_seq ?? 1;
}

// ---------- dev-only helpers ----------

// Direct projection-applier dispatch, used only by lib/__dev__/replay-test.ts
// to rebuild the entries projection from event_log without going through
// applyEvent's HLC tick + INSERT OR IGNORE machinery (which would no-op on
// the duplicate event_ids during replay). Caller is responsible for opening
// the transaction.
export async function _dispatchProjectionApplier(tx: SQLiteTx, event: LedgerEvent): Promise<void> {
  if (!isKnownEventType(event.event_type)) {
    throw new Error(`unknown event_type: ${String(event.event_type)}`);
  }
  const applier = APPLIERS[event.event_type];
  if (!applier) {
    throw new Error(
      `no projection applier for event_type ${event.event_type} — replay would diverge from live projection`,
    );
  }
  await applier(tx, event);
}

// ---------- re-exports for direct applier access ----------

export { applyEntryAmended, applyEntryCreated, applyEntryDeleted } from "./entries";
export {
  applyPersonAdded,
  applyPersonArchived,
  applyPersonPhoneChanged,
  applyPersonRenamed,
  applyPersonUnarchived,
} from "./persons";
export { applyShopProfileUpdated } from "./shop";
export { applyAccountBound } from "./account";
