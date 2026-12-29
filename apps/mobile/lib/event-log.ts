// The event log: append-only source of truth for every ledger mutation.
//
// This module owns the APPEND side of the event log: each appendXxx helper
// constructs a typed LedgerEvent, stamps device_id / vault_id / account_id
// from the cached singletons, and hands it to applyEvent (lib/projection)
// which is the single transactional entry point that BOTH local writes
// (via these helpers) and remote writes (Phase 3+ sync worker) funnel
// through. Idempotent by event_id, transactional, dispatches to projection
// appliers via a small registry.
//
// Projection appliers themselves live in lib/projection/ (one sub-module
// per event-type domain) so the Go projection in
// apps/backend/internal/sync/project.go has a clean TS counterpart to
// mirror against the shared JSON conformance corpus.
//
// Adding a new event type is: (a) widen LedgerEvent in lib/events.ts,
// (b) add an applier in the right lib/projection/*.ts sub-module,
// (c) register it in lib/projection/index.ts's APPLIERS table,
// (d) add an append helper here, (e) mirror in Go + add a corpus fixture.

import * as Crypto from "expo-crypto";

import {
  getAccountIdSync,
  getActiveVaultIdSync,
  getActiveVaultIdSyncMaybe,
  getDb,
  getInstallIdSync,
  getLocalSelfUserIdSync,
  getSessionAccountIdSync,
  type SQLiteTx,
} from "./db-tx";
import { ensureDeviceKey, getDevicePubkey, signWithDeviceKey } from "./mesh/device-key";
import { canonicalizeEvent, signEvent, type SignableEvent } from "./event-sig";
import type {
  AccountBoundEvent,
  EntryAmendedEvent,
  EntryCreatedEvent,
  EntrySettledEvent,
  EntryDeletedEvent,
  MembershipWitness,
  PersonAddedEvent,
  PersonArchivedEvent,
  PersonPhoneChangedEvent,
  PersonDefaultCurrencySetEvent,
  PersonNoteSetEvent,
  PersonRenamedEvent,
  PersonUnarchivedEvent,
  ShopProfileUpdatedEvent,
  VaultDeviceAddedEvent,
  VaultDeviceRemovedEvent,
  VaultMemberAddedEvent,
  VaultMemberRemovedEvent,
  VaultMemberRoleChangedEvent,
  VaultRole,
  VaultSettingSetEvent,
} from "./events";
import { transactionUUID } from "./transaction-model";
import {
  applyEvent,
  applyEventMutex,
  applyLocalEventsAtomically,
  AtomicEventRejectionError,
} from "./projection";
import type { EntryType } from "./types";
import { parseAmountInput } from "./money";
import { signedEntryMinorSumSql } from "./money-sql";
import { TabApiError, TabLinkedEntryError } from "./tabs/errors";
import { unjoinedInvitationSql } from "./tabs/history";
import { entryRecordedAtSql, isValidEntryDate } from "./entry-date";
import { CustomerNoteChangedError, normalizeCustomerNote } from "./customer-note";
import { numberForAdd } from "./customer-numbers";
import {
  getLedgerCurrencyCode,
  requireCurrencyCode,
  entryCurrencyMatchesSql,
  effectiveEntryCurrencySql,
  currencySqlLiteral,
} from "./currency-scope";

// Re-exported so existing callers that do `import { applyEvent,
// _dispatchProjectionApplier } from "./event-log"` keep compiling. New code
// should import directly from "./projection".
export { _dispatchProjectionApplier, applyEvent } from "./projection";

// Phase 1 payload schema version. Bumped when the canonical payload shape
// changes; appliers will dispatch on (event_type, payload_schema).
const CURRENT_PAYLOAD_SCHEMA = 1;

// ---------- Phase 8: event signing helper ----------
//
// Stamps a freshly-constructed local event with the device's Ed25519
// signature so the role-gate on receiving peers can verify authorship
// via the device_pubkey looked up by device_id, rather than trusting
// the wire's claimed actor_account_id. See lib/event-sig.ts for the
// canonicalization contract.
//
// HLC, target_id, and payload are read from the EVENT AS PASSED IN.
// applyEvent overwrites event.hlc with the result of tickLocal inside
// the same transaction that does the INSERT — but it leaves every other
// envelope field untouched. So as long as we sign over the
// pre-tick-local HLC AND propagate that same HLC through tickLocal's
// output untouched, the signature stays consistent end-to-end. The HLC
// MUST be stamped BEFORE we call stampSignature; the actual mechanic
// is: the append helper computes the local HLC via a sneak peek
// (getLocalHlcSync) and writes it into event.hlc before signing.
//
// For now we use the device_id directly as the HLC.did (matching
// tickLocal's behaviour) and let applyEvent re-tick on a future-dated
// frontier. The sign-then-apply ordering means the inside-tx tickLocal
// CAN produce a different HLC than the one we signed — in which case
// applyEvent re-signs with the new HLC before INSERT. See applyEvent.
async function stampSignature<E extends SignableEvent>(
  event: E,
): Promise<{
  event_sig_b64: string;
  signer_device_pubkey: string;
}> {
  // Lazy device-key bootstrap: the very first local event on a fresh
  // install may run before any explicit ensureDeviceKey() call (the
  // mesh subsystem normally triggers it). Calling ensureDeviceKey here
  // is idempotent and cheap once primed.
  const { pubkey_b64 } = await ensureDeviceKey();
  const sig = await signEvent(event, signWithDeviceKey);
  return { event_sig_b64: sig, signer_device_pubkey: pubkey_b64 };
}

// Re-exported so projection/index.ts can re-sign an event after
// applyEvent's tickLocal mutates the HLC.
export { stampSignature };

// ---------- typed error for role-gate refusal ----------
//
// Thrown by the append helpers when applyEvent reports applied=false with
// reason="role_gate". UI callers (entry/new save handler, person/new,
// vault/settings rename) catch this specifically to surface a
// "view only — owner permission required" toast instead of the generic
// "save failed" — without this, every role-gate rejection looked like a
// random storage error to shopkeepers. See projection-conflicts hook for
// the reactive surface that mirrors the same condition.
export class RoleGateRejectionError extends Error {
  readonly kind = "role_gate" as const;
  readonly reason: "insufficient_role" | "unknown_actor" | "unsigned_event" | "bad_signature";
  readonly current_role: string | null;
  readonly required_role: VaultRole;
  constructor(detail: {
    reason: "insufficient_role" | "unknown_actor" | "unsigned_event" | "bad_signature";
    current_role: string | null;
    required_role: VaultRole;
  }) {
    super(`role_gate_rejected (reason=${detail.reason}, required=${detail.required_role})`);
    this.name = "RoleGateRejectionError";
    this.reason = detail.reason;
    this.current_role = detail.current_role;
    this.required_role = detail.required_role;
  }
}

// Mythos Fix Set A: re-exported from ./projection (defined there because
// applyEvent throws it, and event-log → projection is the existing import
// direction — defining it here would create a cycle). Callers that already
// import RoleGateRejectionError from event-log can import this from the
// same place.
export { EventSigningUnavailableError } from "./projection";

// ---------- public append helpers (Phase 1 entry_* writes) ----------

async function assertPrivateGroupWrite(relationshipId: string, vaultId: string, tx?: SQLiteTx) {
  const db = tx ?? (await getDb());
  const pending = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key=?",
    `tab_group_create:${getAccountIdSync()}:${vaultId}:${relationshipId}`,
  );
  if (pending?.value)
    throw new TabApiError(
      409,
      "shared_account_pending",
      "Retry the pending invitation before changing private tallies",
    );
  const pendingJoin = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key=?",
    `tab_group_pending_join:${getAccountIdSync()}:${vaultId}:${relationshipId}`,
  );
  if (pendingJoin?.value)
    throw new TabApiError(
      409,
      "shared_account_pending",
      "Recover the pending invitation before changing private tallies",
    );
  const links = await db.getAllAsync<{
    group_id?: string | null;
    vault_id?: string;
    closed_at: number | null;
    linked_at: number;
  }>("SELECT * FROM tab_links WHERE relationship_id=?", relationshipId);
  const scoped = links.filter((link) => link.vault_id == null || link.vault_id === vaultId);
  if (scoped.some((link) => !!link.group_id && link.closed_at == null))
    throw new TabApiError(
      409,
      "shared_tally_required",
      "Use the shared account for this customer's tallies",
    );
  return scoped.reduce(
    (floor, link) =>
      link.group_id && Number.isSafeInteger(link.linked_at)
        ? Math.max(floor, link.linked_at)
        : floor,
    -1,
  );
}

type PrivateEntryInput = {
  receiptMethod?: import("./receipt-method").ReceiptMethod | null;
  relationshipId: string;
  type: EntryType;
  amountAfn: number;
  note: string | null;
  occurredAtMs?: number;
  currency?: string;
};

export type OccurrencePosting = {
  entryId: string;
  eventId: string;
  /** A recurring tally stays private or belongs to a specific shared tab. */
  target?: string;
  onPosted?: (db: SQLiteTx) => Promise<void>;
};

type TallyOccurrenceStatus = "recorded" | "pending" | "refused";

/** Both tally routes share the writer lock, including when a customer is linked
 * or unlinked between the original save and a retry. Check both before writing. */
export async function recoverTallyOccurrence(
  db: SQLiteTx,
  vault: string,
  account: string | null,
  occurrence: OccurrencePosting,
): Promise<TallyOccurrenceStatus | undefined> {
  if (!transactionUUID.test(occurrence.entryId) || !transactionUUID.test(occurrence.eventId))
    throw new Error("Invalid recurring tally identity");
  const existing = await db.getFirstAsync<{
    vault_id: string;
    event_type: string;
    target_id: string;
    actor_account_id: string | null;
    applied_at: number | null;
    rejected_at: number | null;
    credit_status: "pending" | "refused" | null;
  }>(
    `SELECT e.vault_id,e.event_type,e.target_id,e.actor_account_id,e.applied_at,e.rejected_at,
       i.status AS credit_status FROM event_log e
       LEFT JOIN credit_admission_intents i ON i.event_id=e.event_id AND i.vault_id=e.vault_id
       WHERE e.event_id=?`,
    occurrence.eventId,
  );
  if (existing) {
    if (
      existing.vault_id !== vault ||
      existing.event_type !== "entry_created" ||
      existing.target_id !== occurrence.entryId ||
      existing.actor_account_id !== account
    )
      throw new Error("Recurring tally identity conflict");
    if (existing.rejected_at != null || existing.credit_status === "refused") {
      await occurrence.onPosted?.(db);
      return "refused";
    }
    if (existing.applied_at == null && existing.credit_status !== "pending")
      throw new Error("Recurring tally is awaiting ledger verification");
    await occurrence.onPosted?.(db);
    return existing.applied_at != null ? "recorded" : "pending";
  }

  const shared = await db.getFirstAsync<{ status: TallyOccurrenceStatus }>(
    `SELECT status FROM (
       SELECT 'refused' AS status, 0 AS priority
         FROM tab_failed_ops WHERE id=? AND vault_id=? AND op='append'
       UNION ALL
       SELECT CASE WHEN e.local_pending=1 THEN 'pending' ELSE 'recorded' END, 1
         FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id AND l.role=e.created_by
         WHERE e.id=? AND l.vault_id=? AND e.kind='entry'
           AND (e.author_account_id IS NULL OR e.author_account_id=?)
       UNION ALL
       SELECT 'pending', 2 FROM tab_outbox WHERE id=? AND vault_id=? AND op='append'
     ) ORDER BY priority LIMIT 1`,
    occurrence.entryId,
    vault,
    occurrence.entryId,
    vault,
    account,
    occurrence.entryId,
    vault,
  );
  if (shared) await occurrence.onPosted?.(db);
  return shared?.status;
}

export async function assertTallyOccurrenceTarget(
  db: SQLiteTx,
  vault: string,
  relationship: string,
  currency: string,
  target: string,
  destination: string,
) {
  const active = await db.getFirstAsync<{ tab_id: string }>(
    `SELECT tab_id FROM tab_links WHERE vault_id=? AND relationship_id=? AND currency=?
     AND closed_at IS NULL LIMIT 1`,
    vault,
    relationship,
    currency,
  );
  if (target !== destination || (active?.tab_id ?? "private") !== target)
    throw new TabApiError(
      409,
      "recurring_tally_target_changed",
      "The recurring tally's account changed",
    );
}

export function preparePrivateEntry(
  args: PrivateEntryInput,
  occurrence?: OccurrencePosting,
): EntryCreatedEvent {
  if (
    typeof args.amountAfn !== "number" ||
    parseAmountInput(String(args.amountAfn)) !== args.amountAfn
  ) {
    throw new Error("Invalid entry amount");
  }
  const entryId = occurrence?.entryId ?? Crypto.randomUUID();
  const eventId = occurrence?.eventId ?? Crypto.randomUUID();
  const deviceNow = Date.now();
  const currency = requireCurrencyCode(args.currency ?? getLedgerCurrencyCode());
  const occurredAtMs = args.occurredAtMs ?? deviceNow;
  if (!isValidEntryDate(occurredAtMs)) throw new Error("Invalid entry date");
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  // After migration 007 every entry belongs to a vault; the active vault is
  // the authoring source-of-truth. The applier throws if this is null, so
  // we stamp it here rather than leaving it for backend re-stamping.
  const vaultId = getActiveVaultIdSync();
  // Post-sign-in events carry their own actor_account_id directly so the
  // backend never has to re-attribute them. Pre-sign-in this is null and
  // a later account_bound event covers retroactive re-attribution.
  const accountId = getAccountIdSync();

  return {
    event_id: eventId,
    event_type: "entry_created",
    vault_id: vaultId,
    target_id: entryId,
    relationship_id: args.relationshipId,
    hlc: { pms: 0, l: 0, did: installId }, // overwritten inside the tx after tickLocal
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0, // overwritten inside the tx
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      entry_id: entryId,
      relationship_id: args.relationshipId,
      ...(args.receiptMethod ? { receipt_method: args.receiptMethod } : {}),
      type: args.type,
      amount_afn: args.amountAfn,
      note: args.note,
      occurred_at_ms: occurredAtMs,
      recorded_at_ms: deviceNow,
      currency,
    },
  };
}

export async function appendEntryCreated(args: PrivateEntryInput & {
  media?: import("./tally-media").PreparedMedia;
  occurrence?: OccurrencePosting;
  recordedAtMs?: number;
  preflight?: (tx: SQLiteTx) => Promise<void>;
  guard?: () => void;
  saveBookDetails?: (tx: SQLiteTx, id: string, kind: "private", ms: number, eventId: string) => Promise<void>;
}): Promise<{
  event_id: string;
  entry_id: string;
  pending_admission?: boolean;
  refused_admission?: boolean;
  replayed?: boolean;
}> {
  const { occurrence } = args;
  const event = preparePrivateEntry(args, occurrence);
  const { event_id: eventId, target_id: entryId } = event;
  const vaultId = event.vault_id!;
  const { occurred_at_ms: occurredAtMs, currency = getLedgerCurrencyCode() } = event.payload;
  // A phone with an older clock must still append after a completed shared
  // period. The user's business date remains independent of recording order.
  // The locked preflight can recognize a replay even if the account has
  // since become shared. A new occurrence still needs the ordinary check.
  const boundary = occurrence ? -1 : await assertPrivateGroupWrite(args.relationshipId, vaultId);
  const requestedRecording = args.recordedAtMs ?? event.payload.recorded_at_ms!;
  if (!isValidEntryDate(requestedRecording)) throw new Error("Invalid recording time");
  const recordedAtMs = Math.max(requestedRecording, boundary + 1);
  event.payload.recorded_at_ms = recordedAtMs;

  const replay: { status?: TallyOccurrenceStatus } = {};
  const result = await applyEvent(event, {
    origin: "local",
    guard: args.guard,
    onLocalAdmission:
      (args.media || args.saveBookDetails || occurrence?.onPosted) &&
      (async (tx) => {
        await args.media?.(tx, vaultId, entryId, null);
        await args.saveBookDetails?.(tx, entryId, "private", occurredAtMs, eventId);
        await occurrence?.onPosted?.(tx);
      }),
    preflightAbort: async (tx) => {
      if (occurrence) {
        replay.status = await recoverTallyOccurrence(
          tx,
          vaultId,
          event.actor_account_id,
          occurrence,
        );
        if (replay.status) return true;
        if (occurrence.target)
          await assertTallyOccurrenceTarget(
            tx,
            vaultId,
            args.relationshipId,
            currency,
            occurrence.target,
            "private",
          );
      }
      // The switch can commit after the form read the enabled list. Compare
      // again under the same SQLite writer lock that will sign the tally.
      if ((currency === "IRR" || currency === "IRT") && await tx.getFirstAsync(
        `SELECT 1 FROM app_meta WHERE key=? OR (key=? AND NOT EXISTS (
           SELECT 1 FROM vault_settings s, json_each(s.value) c
           WHERE s.vault_id=? AND s.key='enabled_currencies' AND c.value=?))`,
        "rial_hold:" + vaultId, "rial_version:" + vaultId, vaultId, currency,
      )) throw new Error("book_changed");
      await args.preflight?.(tx);
      const latestBoundary = await assertPrivateGroupWrite(args.relationshipId, vaultId, tx);
      if (!occurrence && recordedAtMs <= latestBoundary)
        throw new TabApiError(
          409,
          "shared_account_changed",
          "The shared history changed; retry this tally",
        );
      // Private settlements also cut by immutable recording order. Compute
      // this under the write lock so a same-millisecond or lagging clock,
      // including a settlement that raced the form, cannot hide a new tally.
      const privateBoundary = await tx.getFirstAsync<{ boundary: number | null }>(
        `SELECT MAX(settled_at_ms) AS boundary FROM settlements s
          WHERE s.vault_id=? AND s.relationship_id=? AND ${entryCurrencyMatchesSql("s", currency)}`,
        vaultId,
        args.relationshipId,
      );
      event.payload.recorded_at_ms = Math.max(
        recordedAtMs,
        latestBoundary + 1,
        (privateBoundary?.boundary ?? 0) + 1,
      );
      return false;
    },
  });
  if (!result.applied) {
    if (replay.status)
      return {
        event_id: eventId,
        entry_id: entryId,
        ...(replay.status === "pending" ? { pending_admission: true } : {}),
        ...(replay.status === "refused" ? { refused_admission: true } : {}),
        replayed: true,
      };
    if (result.reason === "credit_admission")
      return { event_id: eventId, entry_id: entryId, pending_admission: true };
    // Discriminated by reason:
    //   role_gate  — caller (entry/new) catches RoleGateRejectionError and
    //                surfaces "view only" copy.
    //   duplicate  — UUIDv4 collision is statistically zero; treat as bug.
    //   preflight  — entry_created has no preflightAbort, so this can't fire.
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    throw new Error(`entry_created event_id collision: ${eventId}`);
  }
  return { event_id: eventId, entry_id: entryId };
}

// The server refuses a hawala whose account was settled or archived meanwhile.
const requireSentHawalas: typeof import("./hawala-queue").assertNoUnsentHawala = (...args) =>
  (require("./hawala-queue") as typeof import("./hawala-queue")).assertNoUnsentHawala(...args);

/**
 * Rule off a person's account ("settle up", 2026-07-27): append the chapter
 * marker that partitions their ledger into settled history and a fresh open
 * chapter using immutable recording time. The full recorded balance must be
 * zero and known financial intents must be resolved. This also lets the user
 * recover an old date-partitioned chapter without rewriting historical money.
 * Nothing is mutated or deleted; the
 * marker is an ordinary synced event, so chapters survive restore and
 * appear on every device.
 */
export async function appendEntrySettled(args: {
  relationshipId: string;
  currency?: string;
  /**
   * Requested ruling-off time. The transaction also includes the newest
   * immutable save time, so editable business dates never partition history.
   */
  settledAtMs?: number;
}): Promise<{ event_id: string }> {
  const currency = requireCurrencyCode(args.currency ?? getLedgerCurrencyCode());
  await assertPrivateGroupWrite(args.relationshipId, getActiveVaultIdSync());
  // Real shared history uses server sequence settlements even after close.
  // An untouched invitation keeps the original private chapters, provided
  // no ordinary shared tally would be skipped by this local-only zero check.
  // Refuse before spending an HLC tick or writing a signed event.
  {
    const db = await getDb();
    const linked = await db.getFirstAsync<{ one: number }>(
      `SELECT 1 AS one FROM tab_links tl WHERE relationship_id = ? AND currency=?
        AND (NOT ${unjoinedInvitationSql()} OR EXISTS(SELECT 1 FROM tab_entries te
          WHERE te.tab_id=tl.tab_id AND te.kind='entry' AND te.voided_by_entry_id IS NULL)
          OR EXISTS(SELECT 1 FROM tab_outbox closing WHERE closing.tab_id=tl.tab_id AND closing.op='close')) LIMIT 1`,
      args.relationshipId,
      currency,
    );
    if (linked) throw new TabLinkedEntryError();
  }
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const vaultId = getActiveVaultIdSync();
  const accountId = getAccountIdSync();

  const event: EntrySettledEvent = {
    event_id: eventId,
    event_type: "entry_settled",
    vault_id: vaultId,
    // target_id = the settled account (relationship). Entry events carry no
    // target-integrity rule (that's membership/device-event territory), and
    // there is no single entry to point at — the marker spans the chapter.
    target_id: args.relationshipId,
    relationship_id: args.relationshipId,
    hlc: { pms: 0, l: 0, did: installId }, // overwritten inside the tx after tickLocal
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0, // overwritten inside the tx
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { settled_at_ms: args.settledAtMs ?? Date.now(), currency },
  };

  const result = await applyEvent(event, {
    origin: "local",
    // IN-TX zero-balance guard (review fix): the UI's check reads React
    // state that can be stale (a synced entry landing between render and
    // confirm). Re-derive the relationship's live balance INSIDE the append
    // transaction and abort as a benign "preflight" no-op unless it is
    // exactly zero — the invariant that keeps every chapter self-contained
    // is enforced where it can't race.
    preflightAbort: async (tx) => {
      await assertPrivateGroupWrite(args.relationshipId, vaultId, tx);
      // A durable credit intent has not changed recorded money yet. Do not
      // freeze a chapter that a later acknowledgement could still change.
      // Currency amendments affect BOTH their current source and destination.
      const pending = await tx.getFirstAsync<{ one: number }>(
        `SELECT 1 AS one FROM credit_admission_intents ci
          JOIN event_log ce ON ce.event_id=ci.event_id
          LEFT JOIN entries pe ON pe.id=ce.target_id AND pe.vault_id=ce.vault_id
          WHERE ci.vault_id=? AND ci.relationship_id=? AND ci.status='pending'
            AND ce.rejected_at IS NULL
            AND (ce.server_acked_at IS NULL OR ce.applied_at IS NULL)
            AND (
              (ce.event_type='entry_created' AND
                COALESCE(json_extract(ce.payload_json,'$.currency'),
                  (SELECT COALESCE(v.legacy_currency,v.currency,'AFN') FROM vaults v WHERE v.id=ce.vault_id),'AFN')=${currencySqlLiteral(currency)})
              OR (ce.event_type IN ('entry_amended','entry_deleted') AND
                (ce.event_type='entry_deleted'
                  OR json_type(ce.payload_json,'$.changes.amount_afn') IS NOT NULL
                  OR json_type(ce.payload_json,'$.changes.type') IS NOT NULL
                  OR json_type(ce.payload_json,'$.changes.currency') IS NOT NULL)
                AND (pe.id IS NULL OR ${effectiveEntryCurrencySql("pe")}=${currencySqlLiteral(currency)}
                  OR json_extract(ce.payload_json,'$.changes.currency')=${currencySqlLiteral(currency)}))
            ) LIMIT 1`,
        vaultId,
        args.relationshipId,
      );
      if (pending)
        throw new TabApiError(
          409,
          "credit_confirmation_pending",
          "Wait for pending credit changes before settling",
        );
      await requireSentHawalas(tx, vaultId, args.relationshipId);
      const row = await tx.getFirstAsync<{ bal: number; newest_recorded: number | null }>(
        `SELECT ${signedEntryMinorSumSql("e")} AS bal,
                MAX(CASE WHEN e.deleted_at IS NULL THEN ${entryRecordedAtSql("e")} END) AS newest_recorded
           FROM entries e WHERE e.vault_id=? AND relationship_id = ? AND ${entryCurrencyMatchesSql("e", currency)}`,
        vaultId,
        args.relationshipId,
      );
      if ((row?.bal ?? 0) !== 0) return true;
      const previous = await tx.getFirstAsync<{ boundary: number | null }>(
        `SELECT MAX(s.settled_at_ms) AS boundary FROM settlements s
          WHERE s.vault_id=? AND s.relationship_id=? AND ${entryCurrencyMatchesSql("s", currency)}`,
        vaultId,
        args.relationshipId,
      );
      event.payload.settled_at_ms = Math.max(
        event.payload.settled_at_ms,
        row?.newest_recorded ?? 0,
        previous?.boundary ?? 0,
      );
      return false;
    },
  });
  if (!result.applied) {
    if (result.reason === "preflight") {
      throw new SettleNotZeroError();
    }
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    throw new Error(`entry_settled event_id collision: ${eventId}`);
  }
  return { event_id: eventId };
}

/** The in-tx zero-balance preflight refused a settlement (balance moved). */
export class SettleNotZeroError extends Error {
  constructor() {
    super("settle refused: balance is not zero");
    this.name = "SettleNotZeroError";
  }
}

export async function appendEntryAmended(args: {
  entryId: string;
  saveStock?: (tx: SQLiteTx, eventId: string) => Promise<void>;
  changes: Partial<{
    amount_afn: number;
    receipt_method: import("./receipt-method").ReceiptMethod | null;
    note: string | null;
    type: EntryType;
    occurred_at_ms: number;
    currency: string;
  }>;
  preflight?: (tx: SQLiteTx) => Promise<void>;
  guard?: () => void;
}): Promise<{ event_id: string; pending_admission?: boolean } | null> {
  if (args.changes.occurred_at_ms !== undefined && !isValidEntryDate(args.changes.occurred_at_ms))
    throw new Error("Invalid entry date");
  if ("currency" in args.changes) {
    requireCurrencyCode(args.changes.currency ?? "");
    if (typeof args.changes.amount_afn !== "number")
      throw new Error("Currency edits require an amount");
  }
  if (
    args.changes.amount_afn !== undefined &&
    (typeof args.changes.amount_afn !== "number" ||
      parseAmountInput(String(args.changes.amount_afn)) !== args.changes.amount_afn)
  ) {
    throw new Error("Invalid entry amount");
  }
  // Drop explicit-undefined keys so JSON round-trip and projection get the
  // same shape ("note: undefined" would survive in-process as a present key
  // but be stripped by JSON.stringify on persistence — leading to inconsistent
  // applier behavior between local write and replay). Callers communicate
  // "don't touch" by omitting the key, not by passing undefined.
  const normalizedChanges: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args.changes)) {
    if (v !== undefined) normalizedChanges[k] = v;
  }
  // Nothing to amend — silently skip rather than emit a no-op event into the
  // log. Callers can rely on null to mean "no write happened."
  if (Object.keys(normalizedChanges).length === 0) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const vaultId = getActiveVaultIdSync();
  const accountId = getAccountIdSync();

  // Read relationship_id + is_deleted as a pre-flight outside the tx so we
  // can short-circuit on the common "deleted entry" case without paying for
  // a transaction. The real authority is the inside-tx re-check via the
  // preflightAbort hook below, which protects against an interleaved local
  // mutation (extremely unlikely on a single JS thread + WAL connection,
  // but cheap to add and makes the contract explicit).
  const db = await getDb();
  const row = await db.getFirstAsync<{
    relationship_id: string;
    is_deleted: number | null;
  }>("SELECT relationship_id, is_deleted FROM entries WHERE id = ?", args.entryId);
  if (!row || row.is_deleted === 1) return null;
  await assertPrivateGroupWrite(row.relationship_id, vaultId);

  const event: EntryAmendedEvent = {
    event_id: eventId,
    event_type: "entry_amended",
    vault_id: vaultId,
    target_id: args.entryId,
    relationship_id: row.relationship_id,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      changes: normalizedChanges as EntryAmendedEvent["payload"]["changes"],
    },
  };

  const result = await applyEvent(event, {
    origin: "local",
    onLocalAdmission: args.saveStock && ((tx) => args.saveStock!(tx, eventId)),
    // Inside-tx re-check: if the target entry became deleted between the
    // pre-flight SELECT above and the tx open, abort without inserting the
    // event_log row.
    preflightAbort: async (tx) => {
      await assertPrivateGroupWrite(row.relationship_id, vaultId, tx);
      args.guard?.();
      await args.preflight?.(tx);
      const r = await tx.getFirstAsync<{ is_deleted: number | null }>(
        "SELECT is_deleted FROM entries WHERE id = ?",
        args.entryId,
      );
      return !r || r.is_deleted === 1;
    },
    guard: args.guard,
  });
  if (!result.applied) {
    if (result.reason === "credit_admission") return { event_id: eventId, pending_admission: true };
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

export function prepareEntryDeleted(entryId: string, relationshipId: string | null): EntryDeletedEvent {
  const installId = getInstallIdSync();
  return {
    event_id: Crypto.randomUUID(), event_type: "entry_deleted", vault_id: getActiveVaultIdSync(),
    target_id: entryId, relationship_id: relationshipId, hlc: { pms: 0, l: 0, did: installId },
    device_id: installId, author_user_id_local_only: requireLocalSelfUserId(), actor_account_id: getAccountIdSync(),
    payload_schema: CURRENT_PAYLOAD_SCHEMA, appended_at: 0, server_acked_at: null, rejected_at: null,
    origin: "local", payload: {},
  };
}

export async function appendEntryDeleted(args: {
  entryId: string;
  preflight?: (tx: SQLiteTx) => Promise<void>;
  guard?: () => void;
}): Promise<{ event_id: string; pending_admission?: boolean } | null> {
  const vaultId = getActiveVaultIdSync();
  const draft = prepareEntryDeleted(args.entryId, null);

  const db = await getDb();
  const row = await db.getFirstAsync<{
    relationship_id: string;
    is_deleted: number | null;
  }>("SELECT relationship_id, is_deleted FROM entries WHERE id = ? AND vault_id = ?", args.entryId, vaultId);
  if (!row) return null;
  // Sticky tombstone: deleting twice is a no-op, not an error. The first
  // entry_deleted event already won — appending a second would just churn
  // the log.
  if (row.is_deleted === 1) return null;
  await assertPrivateGroupWrite(row.relationship_id, vaultId);

  const event: EntryDeletedEvent = { ...draft, relationship_id: row.relationship_id };
  const eventId = event.event_id;

  const result = await applyEvent(event, {
    origin: "local",
    guard: args.guard,
    // Inside-tx re-check: another local delete might have landed between
    // the pre-flight SELECT and the tx open. Abort the second delete to
    // keep the log clean (sticky tombstone).
    preflightAbort: async (tx) => {
      await args.preflight?.(tx);
      await assertPrivateGroupWrite(row.relationship_id, vaultId, tx);
      const r = await tx.getFirstAsync<{ is_deleted: number | null }>(
        "SELECT is_deleted FROM entries WHERE id = ?",
        args.entryId,
      );
      return !r || r.is_deleted === 1;
    },
  });
  if (!result.applied) {
    if (result.reason === "credit_admission") return { event_id: eventId, pending_admission: true };
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

// ---------- Phase 2 append helpers (persons / shop profile / account_bound) ----------

// Per-vault phone uniqueness check used by createPerson / updatePerson before
// emitting person_added / person_phone_changed. Returns the conflicting user
// when one exists in the SAME vault on an ACTIVE relationship; null otherwise.
// excludeUserId lets updatePerson skip the row being edited.
export async function findPhoneConflictInVault(
  phoneE164: string,
  vaultId: string,
  excludeUserId: string | null,
  tx?: SQLiteTx,
): Promise<{ id: string; name: string } | null> {
  const db = tx ?? (await getDb());
  const sql = `
    SELECT DISTINCT u.id, u.display_name
      FROM users u
      INNER JOIN relationships r
        ON (r.user_a_id = u.id OR r.user_b_id = u.id)
     WHERE u.phone_e164 = ?
       AND r.vault_id   = ?
       AND r.archived_at IS NULL
       AND u.is_local_self = 0
       ${excludeUserId ? "AND u.id != ?" : ""}
     LIMIT 1`;
  const row = excludeUserId
    ? await db.getFirstAsync<{ id: string; display_name: string }>(
        sql,
        phoneE164,
        vaultId,
        excludeUserId,
      )
    : await db.getFirstAsync<{ id: string; display_name: string }>(sql, phoneE164, vaultId);
  return row ? { id: row.id, name: row.display_name } : null;
}

export async function appendPersonAdded(args: {
  userId: string;
  relationshipId: string;
  name: string;
  phoneE164: string | null;
  vaultId: string;
  note?: string | null;
  customerNumber?: string | null;
  shouldContinue?: () => boolean;
  preflight?: (tx: SQLiteTx) => Promise<void>;
}): Promise<{ event_id: string; customerNumber?: string | null }> {
  let customerNumber: string | null | undefined;
  const note = args.note === undefined ? null : normalizeCustomerNote(args.note);
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const accountId = getAccountIdSync();
  const sessionAccount = getSessionAccountIdSync();
  const guard = () => {
    if (
      getActiveVaultIdSyncMaybe() !== args.vaultId ||
      getAccountIdSync() !== accountId ||
      getSessionAccountIdSync() !== sessionAccount ||
      getInstallIdSync() !== installId ||
      getLocalSelfUserIdSync() !== authorUserId ||
      args.shouldContinue?.() === false
    )
      throw new Error("Contact creation changed scope");
  };
  const preflight = async (tx: SQLiteTx) => {
    const active = await tx.getFirstAsync(
      "SELECT 1 FROM vaults WHERE id=? AND archived_at IS NULL",
      args.vaultId,
    );
    if (!active) throw new Error("Contact creation changed scope");
    await args.preflight?.(tx);
    customerNumber = await numberForAdd(tx, args.vaultId, args.customerNumber);
    if (customerNumber) event.payload.customer_number = customerNumber;
    guard();
  };

  const event: PersonAddedEvent = {
    event_id: eventId,
    event_type: "person_added",
    vault_id: args.vaultId,
    target_id: args.userId,
    relationship_id: args.relationshipId,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      user_id: args.userId,
      name: args.name,
      phone_e164: args.phoneE164,
      relationship_context: "peer",
    },
  };

  if (note !== null || args.shouldContinue) {
    const noteEvent: PersonNoteSetEvent = {
      ...event,
      event_id: Crypto.randomUUID(),
      event_type: "person_note_set",
      target_id: args.relationshipId,
      payload: { note },
    };
    try {
      // A new contact and its instructions either both exist or neither does.
      await applyLocalEventsAtomically(note !== null ? [event, noteEvent] : [event], {
        guard,
        preflight,
      });
    } catch (error) {
      if (
        error instanceof AtomicEventRejectionError &&
        error.result.reason === "role_gate" &&
        error.result.role_gate
      )
        throw new RoleGateRejectionError(error.result.role_gate);
      throw error;
    }
    return { event_id: eventId, customerNumber };
  }
  // Preserve the single-event role-denial audit trail while applying the
  // same identity checks as the batch path, under the projection mutex.
  const result = await applyEvent(event, {
    origin: "local",
    guard,
    preflightAbort: async (tx) => {
      await preflight(tx);
      return false;
    },
  });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    throw new Error(`person_added event_id collision: ${eventId}`);
  }
  return { event_id: eventId, customerNumber };
}

export async function appendPersonRenamed(args: {
  userId: string;
  vaultId: string;
  name: string;
}): Promise<{ event_id: string } | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ display_name: string }>(
    "SELECT display_name FROM users WHERE id = ?",
    args.userId,
  );
  if (!row) return null;
  if (row.display_name === args.name) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const accountId = getAccountIdSync();

  const event: PersonRenamedEvent = {
    event_id: eventId,
    event_type: "person_renamed",
    vault_id: args.vaultId,
    target_id: args.userId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { name: args.name },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

// Optional for UI mutations that must stay in their captured book/account.
// Background callers with an explicit vault keep their existing behavior.
function assertExpectedMutationScope(vaultId: string, accountId: string | null | undefined): void {
  if (accountId === undefined) return;
  if (getActiveVaultIdSync() !== vaultId || getAccountIdSync() !== accountId)
    throw new Error("ledger mutation context changed");
}

/** A contact edit commits its independently signed fields together. */
export async function appendPersonEdit(args: {
  userId: string;
  relationshipId: string;
  vaultId: string;
  name?: string;
  phoneE164?: string | null;
  defaultCurrency?: string | null;
  expectedDefaultCurrency?: string | null;
  note?: string | null;
  expectedNote?: string | null;
  expectedAccountId: string | null;
  shouldContinue?: () => boolean;
  preflight?: (tx: SQLiteTx) => Promise<void>;
}): Promise<void> {
  const note = args.note === undefined ? undefined : normalizeCustomerNote(args.note);
  if (args.defaultCurrency !== undefined && args.defaultCurrency !== null)
    requireCurrencyCode(args.defaultCurrency);
  const installId = getInstallIdSync();
  const self = requireLocalSelfUserId();
  const guard = () => {
    assertExpectedMutationScope(args.vaultId, args.expectedAccountId);
    if (
      getInstallIdSync() !== installId ||
      getLocalSelfUserIdSync() !== self ||
      args.shouldContinue?.() === false
    )
      throw new Error("Contact edit changed scope");
  };
  guard();
  const base = {
    vault_id: args.vaultId,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: self,
    actor_account_id: args.expectedAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local" as const,
  };
  const events: Array<
    | PersonRenamedEvent
    | PersonPhoneChangedEvent
    | PersonDefaultCurrencySetEvent
    | PersonNoteSetEvent
  > = [];
  if (args.name !== undefined)
    events.push({
      ...base,
      event_id: Crypto.randomUUID(),
      event_type: "person_renamed",
      target_id: args.userId,
      relationship_id: null,
      payload: { name: args.name },
    });
  if (args.phoneE164 !== undefined)
    events.push({
      ...base,
      event_id: Crypto.randomUUID(),
      event_type: "person_phone_changed",
      target_id: args.userId,
      relationship_id: null,
      payload: { phone_e164: args.phoneE164 },
    });
  if (args.defaultCurrency !== undefined)
    events.push({
      ...base,
      event_id: Crypto.randomUUID(),
      event_type: "person_default_currency_set",
      target_id: args.relationshipId,
      relationship_id: args.relationshipId,
      payload: { currency: args.defaultCurrency },
    });
  if (note !== undefined)
    events.push({
      ...base,
      event_id: Crypto.randomUUID(),
      event_type: "person_note_set",
      target_id: args.relationshipId,
      relationship_id: args.relationshipId,
      payload: { note },
    });
  const preflight = async (tx: SQLiteTx) => {
    guard();
    const row = await tx.getFirstAsync<{ default_entry_currency: string | null }>(
      "SELECT default_entry_currency FROM relationships WHERE vault_id=? AND id=? AND user_b_id=? AND archived_at IS NULL",
      args.vaultId,
      args.relationshipId,
      args.userId,
    );
    if (!row) throw new Error("The contact no longer exists in this Kaata");
    if (args.expectedNote !== undefined) {
      const currentNote = await tx.getFirstAsync<{ note: string | null }>(
        "SELECT note FROM relationships WHERE vault_id=? AND id=?",
        args.vaultId,
        args.relationshipId,
      );
      if (!currentNote || currentNote.note !== args.expectedNote)
        throw new CustomerNoteChangedError();
    }
    if (
      args.expectedDefaultCurrency !== undefined &&
      row.default_entry_currency !== args.expectedDefaultCurrency
    )
      throw new Error("Contact currency preference changed; reopen the contact and try again");
    // Do not reject a dormant, unchanged preference during an unrelated edit.
    if (args.defaultCurrency != null && args.defaultCurrency !== row.default_entry_currency) {
      const { getEnabledCurrencies } = require("./currency") as typeof import("./currency");
      if (!(await getEnabledCurrencies(args.vaultId)).includes(args.defaultCurrency))
        throw new Error("This currency is no longer enabled for this Kaata");
    }
    await args.preflight?.(tx);
    guard();
  };
  if (events.length === 0) {
    const db = await getDb();
    await applyEventMutex.runExclusive(() => preflight(db));
    return;
  }
  try {
    await applyLocalEventsAtomically(events, { preflight, guard });
  } catch (err) {
    if (
      err instanceof AtomicEventRejectionError &&
      err.result.reason === "role_gate" &&
      err.result.role_gate
    )
      throw new RoleGateRejectionError(err.result.role_gate);
    throw err;
  }
}

export async function appendPersonPhoneChanged(args: {
  userId: string;
  vaultId: string;
  phoneE164: string | null;
  // Skip the same-value no-op below. archivePerson's companion null uses
  // this: by the time it runs, the archive applier has ALREADY nulled the
  // phone locally, but the explicit register write must still be authored —
  // it's what carries the null to devices whose HLC guard skips the archive
  // event itself (see archivePerson).
  force?: boolean;
  expectedAccountId?: string | null;
}): Promise<{ event_id: string } | null> {
  const expectedAccountId = args.expectedAccountId;
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  const authorSnapshot = expectedAccountId !== undefined ? requireLocalSelfUserId() : undefined;
  const db = await getDb();
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  const row = await db.getFirstAsync<{ phone_e164: string | null }>(
    "SELECT phone_e164 FROM users WHERE id = ?",
    args.userId,
  );
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  if (!row) return null;
  if (!args.force && (row.phone_e164 ?? null) === (args.phoneE164 ?? null)) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = authorSnapshot ?? requireLocalSelfUserId();
  const accountId = expectedAccountId !== undefined ? expectedAccountId : getAccountIdSync();

  const event: PersonPhoneChangedEvent = {
    event_id: eventId,
    event_type: "person_phone_changed",
    vault_id: args.vaultId,
    target_id: args.userId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { phone_e164: args.phoneE164 },
  };

  const result = await applyEvent(event, {
    origin: "local",
    preflightAbort:
      expectedAccountId === undefined
        ? undefined
        : async () => {
            assertExpectedMutationScope(args.vaultId, expectedAccountId);
            return false;
          },
  });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

export async function appendPersonArchived(args: {
  userId: string;
  relationshipId: string;
  vaultId: string;
  expectedAccountId?: string | null;
}): Promise<{ event_id: string } | null> {
  const expectedAccountId = args.expectedAccountId;
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  const authorSnapshot = expectedAccountId !== undefined ? requireLocalSelfUserId() : undefined;
  const db = await getDb();
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  const row = await db.getFirstAsync<{ archived_at: number | null }>(
    "SELECT archived_at FROM relationships WHERE id = ? AND vault_id = ?",
    args.relationshipId,
    args.vaultId,
  );
  assertExpectedMutationScope(args.vaultId, expectedAccountId);
  if (!row) return null;
  if (row.archived_at != null) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = authorSnapshot ?? requireLocalSelfUserId();
  const accountId = expectedAccountId !== undefined ? expectedAccountId : getAccountIdSync();

  const event: PersonArchivedEvent = {
    event_id: eventId,
    event_type: "person_archived",
    vault_id: args.vaultId,
    target_id: args.userId,
    relationship_id: args.relationshipId,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {},
  };

  const result = await applyEvent(event, {
    origin: "local",
    preflightAbort: async (tx) => {
      assertExpectedMutationScope(args.vaultId, expectedAccountId);
      const r = await tx.getFirstAsync<{ archived_at: number | null; shared:number }>(
        `SELECT archived_at,EXISTS(SELECT 1 FROM tab_links t
           WHERE t.relationship_id=relationships.id) AS shared
           FROM relationships WHERE id = ? AND vault_id = ?`,
        args.relationshipId,
        args.vaultId,
      );
      assertExpectedMutationScope(args.vaultId, expectedAccountId);
      if (!r || r.archived_at != null) return true;
      if (r.shared) throw new Error("shared_customer");
      await requireSentHawalas(tx, args.vaultId, args.relationshipId);
      return false;
    },
  });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

export async function appendPersonUnarchived(args: {
  userId: string;
  relationshipId: string;
  vaultId: string;
  guard?: () => void;
  preflight?: (tx: SQLiteTx) => Promise<void>;
}): Promise<{ event_id: string } | null> {
  args.guard?.();
  const db = await getDb();
  const row = await db.getFirstAsync<{ archived_at: number | null }>(
    "SELECT archived_at FROM relationships WHERE id = ? AND vault_id = ?",
    args.relationshipId,
    args.vaultId,
  );
  if (!row) return null;
  if (row.archived_at == null) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const accountId = getAccountIdSync();

  const event: PersonUnarchivedEvent = {
    event_id: eventId,
    event_type: "person_unarchived",
    vault_id: args.vaultId,
    target_id: args.userId,
    relationship_id: args.relationshipId,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {},
  };

  const result = await applyEvent(event, {
    origin: "local",
    guard: args.guard,
    preflightAbort: async (tx) => {
      await args.preflight?.(tx);
      const r = await tx.getFirstAsync<{ archived_at: number | null }>(
        "SELECT archived_at FROM relationships WHERE id = ? AND vault_id = ?",
        args.relationshipId,
        args.vaultId,
      );
      return !r || r.archived_at == null;
    },
  });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

export async function appendShopProfileUpdated(args: {
  vaultId: string;
  changes: Partial<{ shop_name: string; owner_name: string | null }>;
}): Promise<{ event_id: string } | null> {
  const normalizedChanges: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args.changes)) {
    if (v !== undefined) normalizedChanges[k] = v;
  }
  if (Object.keys(normalizedChanges).length === 0) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const accountId = getAccountIdSync();

  const event: ShopProfileUpdatedEvent = {
    event_id: eventId,
    event_type: "shop_profile_updated",
    vault_id: args.vaultId,
    // After migration 007 shop_profile is keyed by vault_id (no more id=1).
    target_id: args.vaultId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      changes: normalizedChanges as ShopProfileUpdatedEvent["payload"]["changes"],
    },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied) {
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

// Phase 4: vault-scoped settings (currency, display prefs). Each
// (vault_id, key) row in vault_settings is LWW-resolved per-key by the
// vault_setting_set applier.
export async function appendVaultSettingSet(args: {
  targetVaultId: string;
  key: string;
  value: string;
  preflight?: (tx: SQLiteTx) => Promise<void>;
}): Promise<{ event_id: string }> {
  if (args.key === "enabled_currencies")
    (
      require("./currency-settings") as typeof import("./currency-settings")
    ).requireEnabledCurrencies(args.value);
  const event = newVaultSettingSetEvent(args);
  const result = await applyEvent(event, {
    origin: "local",
    preflightAbort: args.preflight
      ? async (tx) => {
          await args.preflight!(tx);
          return false;
        }
      : undefined,
  });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: event.event_id };
}

function newVaultSettingSetEvent(args: {
  targetVaultId: string;
  key: string;
  value: string;
}): VaultSettingSetEvent {
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const accountId = getAccountIdSync();

  return {
    event_id: Crypto.randomUUID(),
    event_type: "vault_setting_set",
    vault_id: args.targetVaultId,
    // target_id is the vault_id — the setting is scoped to it.
    target_id: args.targetVaultId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { key: args.key, value: args.value },
  };
}

/** Both future-entry settings become visible together, including their signed
 * event rows. A rejected second setting cannot leave a changed default behind. */
export async function appendVaultCurrencySettings(args: {
  targetVaultId: string;
  defaultCurrency: string;
  enabledCurrencies: readonly string[];
  preflight?: (tx: SQLiteTx) => Promise<void>;
}): Promise<{ event_id: string }> {
  requireCurrencyCode(args.defaultCurrency);
  const codes = (
    require("./currency-settings") as typeof import("./currency-settings")
  ).requireEnabledCurrencies(args.enabledCurrencies);
  if (!codes.includes(args.defaultCurrency))
    throw new Error("The default currency must stay enabled");
  const events = [
    newVaultSettingSetEvent({
      targetVaultId: args.targetVaultId,
      key: "default_entry_currency",
      value: args.defaultCurrency,
    }),
    newVaultSettingSetEvent({
      targetVaultId: args.targetVaultId,
      key: "enabled_currencies",
      value: JSON.stringify(codes),
    }),
  ];
  try {
    await applyLocalEventsAtomically(events, { preflight: args.preflight });
  } catch (err) {
    if (
      err instanceof AtomicEventRejectionError &&
      err.result.reason === "role_gate" &&
      err.result.role_gate
    )
      throw new RoleGateRejectionError(err.result.role_gate);
    throw err;
  }
  return { event_id: events[1].event_id };
}

// ---------- Phase 8 / D-OFFLINE-* : vault membership append helpers ----------
//
// These three helpers let the owner mutate vault membership OFFLINE. The
// projection appliers in lib/projection/vault_members.ts own the side
// effects (mirror update + revocation_list rows + vault_epoch bump) so
// that locally-authored writes and remotely-received gossip converge to
// the same state.
//
// We intentionally do NOT block on the server here. The sync worker (Part G)
// will fire-and-forget the event whenever the device comes online; mesh
// anti-entropy gossips it to nearby peers regardless of internet.
//
// Local-CA threat model: the owner's device key IS the vault trust anchor
// (Phase 7), so an owner-emitted vault_member_* event landing in the local
// event_log IS the authoritative mutation. Other devices apply it through
// the same applier path on receipt — no server consensus required.

export async function appendVaultMemberAdded(args: {
  targetVaultId: string;
  accountId: string;
  role: VaultRole;
  // M2 membership chain (docs/m2-membership-chain.md §2): optional
  // pass-throughs into the payload.
  //   displayName       — the joiner's name so peers' Members tabs render
  //                       a name without a server round-trip.
  //   witness           — server attestation for the ONLINE invite-accept
  //                       path; offline/QR admissions carry none (they're
  //                       owner-device-signed, the stronger statement).
  //   backfillSynthetic — chain-genesis backfill admissions (§5) so
  //                       replicas can distinguish "owner attested
  //                       pre-chain membership" from organic adds.
  displayName?: string | null;
  witness?: MembershipWitness;
  backfillSynthetic?: boolean;
}): Promise<{ event_id: string }> {
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const actorAccountId = getAccountIdSync();

  const event: VaultMemberAddedEvent = {
    event_id: eventId,
    event_type: "vault_member_added",
    vault_id: args.targetVaultId,
    // target_id keys the (vault_id, target_id) HLC sidecar lookup; for
    // membership events the target IS the account being added.
    target_id: args.accountId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: actorAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      account_id: args.accountId,
      role: args.role,
      // Optional fields are spread-conditionally so absent args produce
      // byte-identical payloads to pre-M2 events (canonical JSON omits
      // the keys entirely rather than carrying explicit undefined/null).
      ...(args.displayName !== undefined ? { display_name: args.displayName } : {}),
      ...(args.witness ? { witness: args.witness } : {}),
      ...(args.backfillSynthetic ? { backfill_synthetic: true as const } : {}),
    },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: eventId };
}

type VaultMemberRoleChange = {
  targetVaultId: string;
  accountId: string;
  role: VaultRole;
};

function newVaultMemberRoleChangedEvent(args: VaultMemberRoleChange): VaultMemberRoleChangedEvent {
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const actorAccountId = getAccountIdSync();

  return {
    event_id: eventId,
    event_type: "vault_member_role_changed",
    vault_id: args.targetVaultId,
    target_id: args.accountId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: actorAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { account_id: args.accountId, role: args.role },
  };
}

export async function appendVaultMemberRoleChanged(
  args: VaultMemberRoleChange,
): Promise<{ event_id: string }> {
  const event = newVaultMemberRoleChangedEvent(args);
  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: event.event_id };
}

/** The existing two signed chain events now commit as one local operation.
 * In particular a denied/failed demotion leaves no promotion in the outbox. */
export async function appendVaultOwnershipTransfer(args: {
  targetVaultId: string;
  toAccountId: string;
  selfAccountId: string;
  demoteSelfTo: Exclude<VaultRole, "owner">;
  preflight?: (tx: SQLiteTx) => Promise<void>;
  expectedSignerPubkey?: string;
}): Promise<{ event_id: string }> {
  const promote = newVaultMemberRoleChangedEvent({
    targetVaultId: args.targetVaultId,
    accountId: args.toAccountId,
    role: "owner",
  });
  const demote = newVaultMemberRoleChangedEvent({
    targetVaultId: args.targetVaultId,
    accountId: args.selfAccountId,
    role: args.demoteSelfTo,
  });
  try {
    await applyLocalEventsAtomically([promote, demote], {
      preflight: args.preflight,
      expectedSignerPubkey: args.expectedSignerPubkey,
    });
  } catch (err) {
    if (
      err instanceof AtomicEventRejectionError &&
      err.result.reason === "role_gate" &&
      err.result.role_gate
    ) {
      throw new RoleGateRejectionError(err.result.role_gate);
    }
    throw err;
  }
  return { event_id: demote.event_id };
}

export async function appendVaultMemberRemoved(args: {
  targetVaultId: string;
  accountId: string;
}): Promise<{ event_id: string }> {
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const actorAccountId = getAccountIdSync();

  const event: VaultMemberRemovedEvent = {
    event_id: eventId,
    event_type: "vault_member_removed",
    vault_id: args.targetVaultId,
    target_id: args.accountId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: actorAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { account_id: args.accountId },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: eventId };
}

// ---------- M2 membership chain: device-binding append helpers ----------
//
// vault_device_added / vault_device_removed bind/unbind a device Ed25519
// pubkey to a member account inside the chain (docs/m2-membership-chain.md
// §2). Same offline-first contract as the vault_member_* helpers above:
// the local append IS the mutation; sync/mesh propagate it. Authorization
// (owner-bound signer vs named-device + server witness) is the chain fold
// + role-gate's job, not the append path's.

export async function appendVaultDeviceAdded(args: {
  targetVaultId: string;
  accountId: string;
  deviceId: string;
  // base64 Ed25519, same encoding as signer_device_pubkey.
  devicePubkeyB64: string;
  // Server attestation for the online self-bind path (the named device
  // signs its own admission + the witness proves the server verified
  // account control). Owner-signed QR/backfill binds carry none.
  witness?: MembershipWitness;
  backfillSynthetic?: boolean;
}): Promise<{ event_id: string }> {
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const actorAccountId = getAccountIdSync();

  const event: VaultDeviceAddedEvent = {
    event_id: eventId,
    event_type: "vault_device_added",
    vault_id: args.targetVaultId,
    // target_id = device_id for device events — keys the HLC sidecar
    // lookup in lib/projection/vault_devices.ts.
    target_id: args.deviceId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: actorAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      account_id: args.accountId,
      device_id: args.deviceId,
      device_pubkey: args.devicePubkeyB64,
      ...(args.witness ? { witness: args.witness } : {}),
      ...(args.backfillSynthetic ? { backfill_synthetic: true as const } : {}),
    },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: eventId };
}

export async function appendVaultDeviceRemoved(args: {
  targetVaultId: string;
  deviceId: string;
}): Promise<{ event_id: string }> {
  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();
  const actorAccountId = getAccountIdSync();

  const event: VaultDeviceRemovedEvent = {
    event_id: eventId,
    event_type: "vault_device_removed",
    vault_id: args.targetVaultId,
    // target_id = device_id, matching vault_device_added.
    target_id: args.deviceId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    actor_account_id: actorAccountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: { device_id: args.deviceId },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied && result.reason === "role_gate" && result.role_gate) {
    throw new RoleGateRejectionError(result.role_gate);
  }
  return { event_id: eventId };
}

export async function appendAccountBound(args: {
  fromUserId: string;
  accountId: string;
  retroactiveThroughEventId: string;
  vaultId: string;
}): Promise<{ event_id: string } | null> {
  // Signing back in needs another cutoff only for work signed locally
  // while signed out. Do not claim a relayed event or widen a binding on
  // an ordinary session refresh.
  const db = await getDb();
  const existing = await db.getFirstAsync<{ event_id: string }>(
    `SELECT b.event_id FROM event_log b
      WHERE b.event_type = 'account_bound'
        AND b.target_id = ? AND b.vault_id = ? AND b.actor_account_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM event_log e
          WHERE e.vault_id=b.vault_id AND e.author_user_id_local_only=b.target_id
            AND e.origin='local' AND e.actor_account_id IS NULL AND e.event_sig_b64 IS NOT NULL
            AND e.server_acked_at IS NULL AND e.rejected_at IS NULL AND e.tombstone_reason IS NULL
            AND (e.hlc_physical_ms,e.hlc_logical,e.hlc_device_id) >
                (b.hlc_physical_ms,b.hlc_logical,b.hlc_device_id))
      LIMIT 1`,
    args.fromUserId,
    args.vaultId,
    args.accountId,
  );
  if (existing) return null;

  const eventId = Crypto.randomUUID();
  const installId = getInstallIdSync();
  const authorUserId = requireLocalSelfUserId();

  const event: AccountBoundEvent = {
    event_id: eventId,
    event_type: "account_bound",
    vault_id: args.vaultId,
    target_id: args.fromUserId,
    relationship_id: null,
    hlc: { pms: 0, l: 0, did: installId },
    device_id: installId,
    author_user_id_local_only: authorUserId,
    // This is the first event the local-self user authors as an
    // authenticated principal. Backend uses retroactive_through_event_id
    // to re-attribute every prior event for ACL purposes.
    actor_account_id: args.accountId,
    payload_schema: CURRENT_PAYLOAD_SCHEMA,
    appended_at: 0,
    server_acked_at: null,
    rejected_at: null,
    origin: "local",
    payload: {
      from_user_id: args.fromUserId,
      account_id: args.accountId,
      retroactive_through_event_id:
        args.retroactiveThroughEventId === "binding" ? eventId : args.retroactiveThroughEventId,
    },
  };

  const result = await applyEvent(event, { origin: "local" });
  if (!result.applied) {
    // account_bound has REQUIRED_ROLE = "none" — role-gate cannot fire on
    // it. Anything other than `duplicate` here would be a programmer
    // error, but we keep the discriminated branching uniform with the
    // other append helpers.
    if (result.reason === "role_gate" && result.role_gate) {
      throw new RoleGateRejectionError(result.role_gate);
    }
    return null;
  }
  return { event_id: eventId };
}

// ---------- internal helpers ----------

function requireLocalSelfUserId(): string {
  const id = getLocalSelfUserIdSync();
  if (!id) {
    throw new Error(
      "cannot append event: no local-self user — onboarding must complete before any entry write",
    );
  }
  return id;
}
