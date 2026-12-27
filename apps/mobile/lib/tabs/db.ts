// apps/mobile/lib/tabs/db.ts
//
// The local cache of a mutual tab: tab_links / tab_entries / tab_outbox
// (migration 028 in lib/db.ts). This is a CACHE of server state plus an outbox
// of this device's intent — never a projection of the vault event log (D2).
// Nothing here writes entries, event_log or any vault table, and nothing here
// is signed or role-gated: the server is the source of truth (D1) and the
// session JWT and server-side party membership authorize requests.
//
// Rules every function follows:
//   - getDb() from lib/db-tx and its own (implicit or explicit) transaction.
//     None of these run inside applyEvent's transaction and none call
//     setAppMeta, which is a bare statement on the shared connection that
//     would otherwise join — and roll back with — whatever is open.
//   - No import of lib/db.ts. lib/db.ts imports THIS module (read-site
//     integration), so the reverse edge would be a cycle.
//   - Money is integer hundredths in tab_entries.amount_minor. The mapped
//     Entry gets major units through fromMinorUnits, exactly like every
//     balance read divides by 100.0.
//   - The ledger-refresh notifier is reached through a lazy require, the
//     shape lib/projection/index.ts uses, so loading this module never pulls
//     react-native into a Node selftest that loads lib/db.ts.

import { getAccountIdSync, getActiveVaultIdSyncMaybe, getDb } from "../db-tx";
import { getLedgerCurrencyCode, effectiveEntryCurrencySql } from "../currency-scope";
import { fromMinorUnits, toMinorUnits } from "../money";
import { entryRecordedAtSql } from "../entry-date";
import type { Entry, EntryType } from "../types";
import { directionFor, entryTypeFor, otherRole } from "./direction";
import { changeWaitingTally } from "./waiting-tally";
import { tallyCapabilities } from "./tally-policy";
import { emitTabApplied } from "./events";
import { TabApiError, TabReviewFinalError } from "./errors";
import type {
  TabAppliedEvent,
  TabEntryRow,
  TabEntryStatus,
  TabLink,
  TabOutboxRow,
  TabProposalOp,
  TabProposal,
  LocalAppend,
  TabReplacement,
  TabResponse,
  WireEntry,
  TabSettlement,
} from "./types";
import { minorToWire, wireToMinor } from "./wire";
import { historyReady, privateEntryCurrentSql, unjoinedInvitationSql } from "./history";
import { isNotificationOnlyMode, isTabRecordingMode } from "./recording-mode";

// Anything longer is a stack trace, not a diagnosis; the App health report
// shows this verbatim and the column is TEXT with no other reader.
const LAST_ERROR_MAX = 200;

// Share the ledger writer lock: Expo's shared SQLite handle otherwise lets
// concurrent tab and vault transactions join/roll back each other's writes.
async function transaction(fn: () => Promise<void>): Promise<void> {
  const { applyEventMutex } = require("../projection") as typeof import("../projection");
  const db = await getDb();
  await applyEventMutex.runExclusive(() => db.withTransactionAsync(fn));
}

/**
 * Tell the screens something changed for `vaultId`. Origin "remote" is the
 * one that ONLY refreshes: "local" would kick the vault push (scheduler) and
 * the mesh dial (btc-steady) for a write that is not in the event log, and
 * bg-notify's remote listener is gated on the app being backgrounded, which a
 * tap-driven optimistic write never is. Lazy require: see the header.
 */
function notifyTabChanged(vaultId: string, ev: TabAppliedEvent): void {
  emitTabApplied(ev);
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

async function notifyBookChanged(ev: TabAppliedEvent): Promise<void> {
  notifyTabChanged(ev.vaultId, ev);
  // Entry rows are shared by both bindings. Refresh another visible Kaata's
  // balance too, without manufacturing a second notification for this write.
  for (const binding of await listTabLinksForId(ev.tabId)) {
    if (binding.vault_id === ev.vaultId) continue;
    notifyTabChanged(binding.vault_id, {
      ...ev,
      vaultId: binding.vault_id,
      relationshipId: binding.relationship_id,
      newFromThem: 0,
      statusChangedOnMine: 0,
      changes: [],
    });
  }
}

function clampError(err: string): string {
  return err.length > LAST_ERROR_MAX ? err.slice(0, LAST_ERROR_MAX) : err;
}

/** A lost create reply may be recovered by discovery rather than the dialog.
 * Release its private-write fence only after the exact request's complete
 * currency binding has been received from the server and cached. */
async function clearRecoveredGroupIntent(link: TabLink): Promise<void> {
  if (!link.group_id) return;
  const db = await getDb();
  const key = `${link.role === "a" ? "tab_group_create" : "tab_group_pending_join"}:${getAccountIdSync()}:${link.vault_id}:${link.relationship_id}`;
  const saved = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_meta WHERE key=?",
    key,
  );
  if (!saved?.value) return;
  let request: {
    request_id?: string;
    vault_id?: string;
    relationship_id?: string;
    currencies?: { currency: string }[];
  };
  try {
    const draft = JSON.parse(saved.value);
    request = link.role === "a" ? draft : { ...draft.body, request_id: draft.group_id };
  } catch {
    return;
  }
  if (
    request.request_id !== link.group_id ||
    request.vault_id !== link.vault_id ||
    request.relationship_id !== link.relationship_id ||
    !Array.isArray(request.currencies) ||
    !request.currencies.length
  )
    return;
  const received = await db.getAllAsync<TabLink>(
    "SELECT * FROM tab_links WHERE group_id=? AND vault_id=? AND relationship_id=? AND role=?",
    link.group_id,
    link.vault_id,
    link.relationship_id,
    link.role,
  );
  if (
    !request.currencies.every((item) =>
      received.some((row) => row.currency === item.currency && row.last_synced_at != null),
    )
  )
    return;
  await db.runAsync("UPDATE app_meta SET value='' WHERE key=? AND value=?", key, saved.value);
}

// ---------------------------------------------------------------------------
// tab_links

/** The OPEN link on a relationship, if any (closed links are history). */
export async function getTabLinkForRelationship(
  relationshipId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabLink | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<TabLink>(
    `SELECT * FROM tab_links WHERE relationship_id = ? AND currency = ? AND closed_at IS NULL LIMIT 1`,
    relationshipId,
    currency,
  );
  return row ?? null;
}

/**
 * The open link for a person (users.id) through their ACTIVE relationship in
 * the ACTIVE vault — the same resolution db.ts uses for every person read, so
 * a stale id from another kaata never surfaces another kaata's tab.
 */
export async function getTabLinkForPerson(
  personId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabLink | null> {
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  const db = await getDb();
  const row = await db.getFirstAsync<TabLink>(
    `SELECT tl.*
       FROM tab_links tl
       INNER JOIN relationships r ON r.id = tl.relationship_id
      WHERE r.user_b_id = ?
        AND r.vault_id  = ?
        AND r.archived_at IS NULL
        AND tl.closed_at IS NULL AND tl.currency = ?
      ORDER BY r.created_at DESC
      LIMIT 1`,
    personId,
    vaultId,
    currency,
  );
  return row ?? null;
}

/** Read a contact's open links together so forms do not query once per currency.
 * Newest relationships come first, matching getTabLinkForPerson's priority. */
export async function listOpenTabLinksForPerson(
  personId: string,
  vaultId = getActiveVaultIdSyncMaybe(),
): Promise<TabLink[]> {
  if (!vaultId) return [];
  const db = await getDb();
  return db.getAllAsync<TabLink>(
    `SELECT tl.* FROM tab_links tl
       JOIN relationships r ON r.id=tl.relationship_id AND r.vault_id=tl.vault_id
      WHERE r.user_b_id=? AND r.vault_id=? AND r.archived_at IS NULL
        AND tl.closed_at IS NULL
      ORDER BY r.created_at DESC, tl.linked_at DESC`,
    personId,
    vaultId,
  );
}

/** One account-level agreement, with its independently denominated legs. */
export async function getTabGroupLinkForPerson(personId: string): Promise<TabLink | null> {
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  const db = await getDb();
  const links = await db.getAllAsync<TabLink>(
    `SELECT tl.* FROM tab_links tl JOIN relationships r ON r.id=tl.relationship_id
      WHERE r.user_b_id=? AND r.vault_id=? AND r.archived_at IS NULL
        AND tl.closed_at IS NULL ORDER BY r.created_at DESC`,
    personId,
    vaultId,
  );
  const grouped = links.filter((link) => !!link.group_id);
  const ids = new Set(grouped.map((link) => link.group_id));
  if (ids.size > 1)
    throw new TabApiError(
      409,
      "shared_account_conflict",
      "The contact has conflicting shared accounts",
    );
  return grouped[0] ?? null;
}

/**
 * The latest invitation/shared period, open or closed. Use
 * getFinancialTabLinkForPerson for chapter and settlement ownership: an
 * unused invitation does not absorb the creator's original private rows.
 * Participating closed periods still own their shared history. Callers that
 * act on the tab must check `closed_at` themselves.
 *
 * The open link wins when there is one (at most one, by
 * idx_tab_links_open_rel); otherwise the most recently linked closed one.
 */
export async function getLatestTabLinkForPerson(
  personId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabLink | null> {
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  const db = await getDb();
  const row = await db.getFirstAsync<TabLink>(
    `SELECT tl.*
       FROM tab_links tl
       INNER JOIN relationships r ON r.id = tl.relationship_id
      WHERE r.user_b_id = ?
        AND r.vault_id  = ?
        AND r.archived_at IS NULL AND tl.currency = ?
      ORDER BY (tl.closed_at IS NULL) DESC, CAST(tl.history_order AS INTEGER) DESC, tl.linked_at DESC
      LIMIT 1`,
    personId,
    vaultId,
    currency,
  );
  return row ?? null;
}

/** The latest period that actually absorbed private history. An unused
 * invitation remains available for sharing, but does not replace the book. */
export async function getFinancialTabLinkForPerson(
  personId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabLink | null> {
  const vaultId = getActiveVaultIdSyncMaybe();
  if (!vaultId) return null;
  const db = await getDb();
  return (
    (await db.getFirstAsync<TabLink>(
      `SELECT tl.* FROM tab_links tl JOIN relationships r ON r.id=tl.relationship_id
      WHERE r.user_b_id=? AND r.vault_id=? AND tl.vault_id=r.vault_id
        AND r.archived_at IS NULL AND tl.currency=? AND NOT ${unjoinedInvitationSql("tl")}
      ORDER BY CAST(tl.history_order AS INTEGER) DESC,tl.linked_at DESC,tl.tab_id DESC LIMIT 1`,
      personId,
      vaultId,
      currency,
    )) ?? null
  );
}

/**
 * ANY tab on this relationship, open or closed (latest first) — the guard the
 * JOIN path needs. Party b never mints an opening entry, and only the latest
 * tab counts toward the balance, so joining a second tab onto a contact that
 * already holds a frozen one would silently zero months of history. Party a's
 * linkContact deliberately uses the open-only getTabLinkForRelationship
 * instead: re-linking is fine there, because its opening entry carries the
 * frozen balance forward.
 */
export async function getAnyTabLinkForRelationship(
  relationshipId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabLink | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<TabLink>(
    `SELECT * FROM tab_links WHERE relationship_id = ? AND currency = ?
      ORDER BY (closed_at IS NULL) DESC, CAST(history_order AS INTEGER) DESC, linked_at DESC LIMIT 1`,
    relationshipId,
    currency,
  );
  return row ?? null;
}

/** By shared book and Kaata. Both parties may be visible to the same account. */
export async function getTabLink(
  tabId: string,
  vaultId: string | null = getActiveVaultIdSyncMaybe(),
): Promise<TabLink | null> {
  const db = await getDb();
  if (!vaultId) return null;
  const row = await db.getFirstAsync<TabLink>(
    `SELECT * FROM tab_links WHERE tab_id = ? AND vault_id = ?`,
    tabId,
    vaultId,
  );
  return row ?? null;
}

/** Every locally available perspective of one financial book. */
export async function listTabLinksForId(tabId: string): Promise<TabLink[]> {
  return (await getDb()).getAllAsync<TabLink>(
    "SELECT * FROM tab_links WHERE tab_id = ? ORDER BY vault_id",
    tabId,
  );
}

export async function getSharedHistoryReceiptForRelationship(
  relationshipId: string,
  vaultId: string,
  currency = getLedgerCurrencyCode(),
): Promise<{
  tab_id: string;
  rev: number;
  history_order: string | null;
  revisions: Record<string, number>;
} | null> {
  const db = await getDb();
  const links = await db.getAllAsync<TabLink>(
    `SELECT * FROM tab_links WHERE relationship_id=? AND vault_id=? AND currency=?
     ORDER BY CAST(history_order AS INTEGER) DESC`,
    relationshipId,
    vaultId,
    currency,
  );
  if (!links.length) return null;
  if (!historyReady(links) || links.some((link) => !link.history_order))
    throw new Error("shared_history_refresh_required");
  return {
    tab_id: links[0].tab_id,
    rev: links[0].rev,
    history_order: links[0].history_order ?? null,
    revisions: Object.fromEntries(links.map((link) => [link.tab_id, link.rev])),
  };
}

/** Every link, open ones by default; optionally one vault's only. */
export async function listTabLinks(
  opts: { vaultId?: string; includeClosed?: boolean; currency?: string } = {},
): Promise<TabLink[]> {
  const db = await getDb();
  const where: string[] = [];
  const args: string[] = [];
  if (opts.vaultId) {
    where.push("vault_id = ?");
    args.push(opts.vaultId);
  }
  if (opts.currency) {
    where.push("currency = ?");
    args.push(opts.currency);
  }
  if (!opts.includeClosed) where.push("closed_at IS NULL");
  const sql = `SELECT * FROM tab_links${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY linked_at ASC`;
  return db.getAllAsync<TabLink>(sql, ...args);
}

/** Update link metadata without changing an already confirmed recording contract. */
export async function upsertTabLink(link: TabLink): Promise<void> {
  if (link.recording_mode != null && !isTabRecordingMode(link.recording_mode))
    throw new TabApiError(426, "recording_upgrade_required", "Unknown shared tally recording mode");
  const db = await getDb();
  await db.runAsync("INSERT OR IGNORE INTO tab_books(tab_id) VALUES(?)", link.tab_id);
  const result = await db.runAsync(
    `INSERT INTO tab_links (tab_id, vault_id, relationship_id, role, currency, party_token,
                            my_label, other_label, other_joined_at, invite_url, rev, closed_at,
                            linked_at, last_synced_at, last_error, history_order, unjoined_invitation, recording_mode, recording_mode_known,
                            invitation_declined_at, invitation_expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tab_id,vault_id) DO UPDATE SET
       vault_id = excluded.vault_id, relationship_id = excluded.relationship_id,
       role = excluded.role, currency = excluded.currency, party_token = excluded.party_token,
       my_label = excluded.my_label, other_label = excluded.other_label,
       other_joined_at = COALESCE(tab_links.other_joined_at, excluded.other_joined_at), invite_url = excluded.invite_url,
       rev = MAX(tab_links.rev, excluded.rev), closed_at = COALESCE(tab_links.closed_at, excluded.closed_at), linked_at = excluded.linked_at,
       last_synced_at = excluded.last_synced_at, last_error = excluded.last_error,
       history_order = COALESCE(excluded.history_order, tab_links.history_order),
       unjoined_invitation = CASE WHEN tab_links.unjoined_invitation=0 THEN 0 ELSE excluded.unjoined_invitation END,
       recording_mode = excluded.recording_mode,
       invitation_declined_at = COALESCE(tab_links.invitation_declined_at, excluded.invitation_declined_at),
       invitation_expires_at = COALESCE(tab_links.invitation_expires_at, excluded.invitation_expires_at),
       recording_mode_known = CASE WHEN tab_links.recording_mode_known=1 THEN 1 ELSE excluded.recording_mode_known END
     WHERE tab_links.recording_mode_known=0 OR tab_links.recording_mode=excluded.recording_mode`,
    link.tab_id,
    link.vault_id,
    link.relationship_id,
    link.role,
    link.currency,
    link.party_token,
    link.my_label,
    link.other_label,
    link.other_joined_at,
    link.invite_url,
    link.rev,
    link.closed_at,
    link.linked_at,
    link.last_synced_at,
    link.last_error,
    link.history_order ?? null,
    link.unjoined_invitation ?? null,
    link.recording_mode ?? "review",
    link.recording_mode_known ?? 1,
    link.invitation_declined_at ?? null,
    link.invitation_expires_at ?? null,
  );
  if (result.changes === 0)
    throw new TabApiError(
      503,
      "notification_only_unsupported",
      "A cache update cannot change this shared account's recording mode",
    );
  if (link.group_id !== undefined)
    await db.runAsync(
      "UPDATE tab_links SET group_id=? WHERE tab_id=? AND vault_id=?",
      link.group_id,
      link.tab_id,
      link.vault_id,
    );
}

/** Record (or clear, with null) the last sync failure for the App health line. */
export async function setTabLinkError(
  tabId: string,
  err: string | null,
  vaultId = getActiveVaultIdSyncMaybe(),
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE tab_links SET last_error = ? WHERE tab_id = ? AND vault_id = ?`,
    err == null ? null : clampError(err),
    tabId,
    vaultId,
  );
}

/** Party a re-shares from this; a regenerate-link response lands here. */
export async function setTabInviteUrl(
  tabId: string,
  inviteUrl: string,
  vaultId = getActiveVaultIdSyncMaybe(),
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE tab_links SET invite_url = ? WHERE tab_id = ? AND vault_id = ?`,
    inviteUrl,
    tabId,
    vaultId,
  );
}

/**
 * Close locally: the tab FREEZES. Its rows stay on the contact and keep
 * counting, the pre-link rows it absorbed stay excluded, and the only change
 * is that nothing can be written to it any more (D8) — every read site joins
 * the latest link open OR closed, precisely so a close cannot take months of
 * shared tallies and the balance away with it. The server close follows
 * through the outbox. Idempotent (COALESCE keeps the first stamp).
 */
export async function markTabClosedLocally(tabId: string, closedAt: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE tab_links SET closed_at = COALESCE(closed_at, ?) WHERE tab_id = ?`,
    closedAt,
    tabId,
  );
}

/** D9 guard for changeVaultCurrency: an open tab pins the kaata's currency. */
export async function vaultHasOpenTab(vaultId: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ one: number }>(
    `SELECT 1 AS one FROM tab_links WHERE vault_id = ? AND closed_at IS NULL LIMIT 1`,
    vaultId,
  );
  return row != null;
}

// ---------------------------------------------------------------------------
// tab_entries

const ENTRY_COLUMNS = `id, tab_id, seq, rev, created_by, direction, amount_minor, kind, note,
   occurred_at, created_at, status, status_at, dispute_reason, voids_entry_id,
   voided_by_entry_id, local_pending, author_account_id, author_name,
   author_member_role, reviewer_account_id, reviewer_name, reviewer_party,
   reviewer_member_role, review_semantics_version, local_action_pending,
   removal_request_id, removal_requested_by, removal_state, receipt_method,
   proposal_json, replaces_entry_id, replaced_by_entry_id`;

type PrevRow = Pick<TabEntryRow, "id" | "rev" | "created_by" | "status" | "voided_by_entry_id" | "proposal_json">;
// Stay below SQLite's historical bind limit, including the tab-id parameter.
const PREVIOUS_ENTRY_BATCH_SIZE = 500;

/**
 * Apply a server response to the cache.
 *
 *   full=true   → the server sent everything (after_rev 0): every cached row
 *                 the server has acked is dropped first, so a row that no
 *                 longer exists server-side cannot linger. Optimistic rows
 *                 (local_pending=1) survive unless the response carries their
 *                 id — their outbox op has not been acked yet.
 *   full=false  → rows with rev > cursor; upsert by id.
 *
 * INSERT OR REPLACE by id is what clears local_pending: the server's copy of
 * an optimistic append carries local_pending 0. The counts are what the
 * notifier needs — rows by the OTHER party seen for the first time (never a
 * void row; the struck original is the visible event), and MY rows whose
 * status or voided flag moved (the other party accepted / disputed, or one
 * of my other devices voided). Then tab_links gets the tab meta (labels,
 * joined, closed, cursor) and both notifiers fire — but only when something
 * actually changed, so a no-op 60 s poll does not re-query every screen.
 *
 * The link row is created as a skeleton if missing so this is safe in any
 * order with upsertTabLink; the FK on tab_entries needs it to exist first.
 */
export async function upsertTabFromWire(
  link: Pick<
    TabLink,
    | "tab_id"
    | "vault_id"
    | "relationship_id"
    | "party_token"
    | "linked_at"
    | "recording_mode"
    | "recording_mode_known"
  >,
  resp: TabResponse,
  opts: {
    origin?: TabAppliedEvent["origin"];
    advanceCursor?: boolean;
    /** Internal group transaction: caller owns the writer lock and commit. */
    inGroupTransaction?: boolean;
    suppressNotify?: boolean;
  } = {},
): Promise<{ newFromThem: number; statusChangedOnMine: number }> {
  if (resp.tab.recording_mode != null && !isTabRecordingMode(resp.tab.recording_mode))
    throw new TabApiError(426, "recording_upgrade_required", "Unknown shared tally recording mode");
  if (
    resp.entries.some((entry) => entry.status === "recorded") &&
    !isNotificationOnlyMode(resp.tab.recording_mode)
  )
    throw new TabApiError(
      503,
      "notification_only_unsupported",
      "Recorded tallies require explicit notification-only metadata",
    );
  // The cursor means "every row with rev <= cursor is cached". Only a PULL can
  // promise that: an op ack (append/accept/dispute) carries one row and the
  // tab's current rev, and rows the other party wrote between the old cursor
  // and that rev are not in it. Advancing on an ack silently skipped them —
  // the pull that followed asked after_rev=<ack rev> and got nothing back.
  // Acks therefore apply their row and meta with advanceCursor:false and the
  // pull that follows every flush starts from the untouched cursor (re-fetching
  // the acked row is an idempotent upsert).
  const advanceCursor = opts.advanceCursor !== false;
  const db = await getDb();
  const now = Date.now();
  let newFromThem = 0;
  let statusChangedOnMine = 0;
  const changes: NonNullable<TabAppliedEvent["changes"]> = [];
  let changed = false;
  let vaultId = link.vault_id;
  let relationshipId = link.relationship_id;

  const write = async () => {
    await db.runAsync("INSERT OR IGNORE INTO tab_books(tab_id) VALUES(?)", link.tab_id);
    await db.runAsync(
      `INSERT OR IGNORE INTO tab_links (tab_id, vault_id, relationship_id, role, currency,
                                        party_token, linked_at, recording_mode, recording_mode_known, rev)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      link.tab_id,
      link.vault_id,
      link.relationship_id,
      resp.tab.you,
      resp.tab.currency,
      link.party_token,
      link.linked_at,
      resp.tab.recording_mode ?? link.recording_mode ?? "review",
      resp.tab.recording_mode != null ? 1 : (link.recording_mode_known ?? 1),
    );
    const stored = await db.getFirstAsync<TabLink>(
      `SELECT * FROM tab_links WHERE tab_id = ? AND vault_id = ?`,
      link.tab_id,
      link.vault_id,
    );
    if (!stored) throw new Error(`tab_links row missing after upsert: ${link.tab_id}`);
    if (stored.role !== resp.tab.you)
      throw new TabApiError(
        409,
        "shared_account_conflict",
        "The shared account response belongs to the other Kaata",
      );
    if (stored.group_id && resp.tab.group_id && stored.group_id !== resp.tab.group_id)
      throw new TabApiError(
        409,
        "shared_account_conflict",
        "A currency leg cannot change its shared account",
      );
    if (
      stored.recording_mode_known !== 0 &&
      (isNotificationOnlyMode(stored.recording_mode) || resp.tab.recording_mode != null) &&
      resp.tab.recording_mode !== (stored.recording_mode ?? "review")
    )
      throw new TabApiError(
        503,
        "notification_only_unsupported",
        "A response cannot change this shared account's recording mode",
      );
    const recordingMode = resp.tab.recording_mode ?? stored.recording_mode ?? "review";
    if (
      !isTabRecordingMode(recordingMode) ||
      resp.entries.some(
        (entry) => entry.status === "recorded" && !isNotificationOnlyMode(recordingMode),
      )
    )
      throw new TabApiError(
        503,
        "notification_only_unsupported",
        "Recording semantics must be confirmed before replacing financial history",
      );
    if (
      resp.entries.some(
        (entry) => !["pending", "accepted", "disputed", "recorded"].includes(entry.status),
      )
    )
      throw new TabApiError(426, "recording_upgrade_required", "Unknown shared tally status");
    // An older response must not erase rows from a newer full pull while
    // retaining its higher cursor (which would prevent fetching them again).
    const newest = await db.getFirstAsync<{ rev: number }>(
      "SELECT MAX(rev) AS rev FROM tab_links WHERE tab_id=?",
      link.tab_id,
    );
    if (resp.tab.rev < Math.max(stored.rev, newest?.rev ?? 0)) return;
    // A newly recovered binding changes the contact's source of truth even
    // when its server book is empty at rev 0. Announce its first successful
    // pull so an already-visible contact stops showing its pre-link rows and
    // the home screen gains the linked badge.
    if (stored.last_synced_at == null) changed = true;
    vaultId = stored.vault_id;
    relationshipId = stored.relationship_id;
    // The stored role is the one this device linked as; the server's `you`
    // agrees unless the credential changed hands, and the cache must keep
    // reading as the party that owns these rows.
    const me = stored.role;
    const them = otherRole(me);
    const groupCutover = resp.tab.group_id ? resp.tab.parties[me].linked_at_ms : undefined;
    if (
      resp.tab.group_id &&
      (typeof groupCutover !== "number" || !Number.isSafeInteger(groupCutover) || groupCutover < 0)
    )
      throw new TabApiError(
        503,
        "shared_account_invalid",
        "The shared currency source boundary is missing",
      );

    // Counts and review notices only compare rows present in this response.
    // A routine empty incremental poll must not copy the contact's complete
    // history into JS. Read before a full replacement deletes cached rows, too.
    const prev = new Map<string, PrevRow>();
    const incomingIds = [...new Set(resp.entries.map((entry) => entry.id))];
    for (let start = 0; start < incomingIds.length; start += PREVIOUS_ENTRY_BATCH_SIZE) {
      const ids = incomingIds.slice(start, start + PREVIOUS_ENTRY_BATCH_SIZE);
      const rows = await db.getAllAsync<PrevRow>(
        `SELECT id, rev, created_by, status, voided_by_entry_id, proposal_json FROM tab_entries
          WHERE tab_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
        link.tab_id,
        ...ids,
      );
      for (const row of rows) prev.set(row.id, row);
    }

    if (resp.full) {
      // An ack deliberately leaves the cursor behind. An older in-flight
      // full pull must not erase its newer replacement (or the link to it).
      if (await db.getFirstAsync(
        "SELECT 1 FROM tab_entries WHERE tab_id=? AND rev>? LIMIT 1", link.tab_id, resp.tab.rev,
      )) return;
      const del = await db.runAsync(
        `DELETE FROM tab_entries WHERE tab_id = ? AND local_pending = 0`,
        link.tab_id,
      );
      if (del.changes > 0) changed = true;
    }

    // Older servers/entry-only acknowledgements omit settlements. Only a
    // complete, supporting server response can replace this durable cache.
    if (resp.full && resp.settlements !== undefined) {
      const removed = await db.runAsync(
        `DELETE FROM tab_settlements WHERE tab_id = ?`,
        link.tab_id,
      );
      if (removed.changes > 0) changed = true;
    }
    for (const marker of resp.settlements ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO tab_settlements
        (id, tab_id, rev, through_seq, settled_at_ms, created_by, actor_account_id,
         actor_name, actor_member_role, semantics_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        marker.id,
        link.tab_id,
        marker.rev,
        marker.through_seq,
        marker.settled_at_ms,
        marker.created_by,
        marker.actor_account_id,
        marker.actor_name,
        marker.actor_member_role,
        marker.semantics_version,
      );
      changed = true;
    }

    for (const e of resp.entries) {
      const before = prev.get(e.id);
      // A stale incremental response must not revive an original next to
      // its already-cached successor. The cursor still tracks pulls only.
      if (!resp.full && before && before.rev > e.rev) continue;
      // The wire clears a declined correction's pointer. Preserve the result
      // in the same transaction, before the previous request disappears. A
      // withdrawal on this phone is a local ack, an approval voids the row.
      if (before?.proposal_json && before.rev < e.rev && !e.proposal &&
          !e.voided_by_entry_id && !e.replaced_by_entry_id && opts.origin !== "local") {
        const prior: TabProposal = JSON.parse(before.proposal_json);
        if (prior.requested_by === stored.role && prior.requester_account_id && prior.request_id) {
          const payload = {
            entry_id: e.id, account_id: prior.requester_account_id, role: stored.role,
            request_id: prior.request_id, expected_rev: e.rev, replacement: prior.replacement,
          };
          await db.runAsync(
            `INSERT OR IGNORE INTO tab_failed_ops (id, tab_id, vault_id, op, payload, created_at, reason)
             VALUES (?, ?, ?, 'proposal', ?, ?, ?)`,
            `ended:${stored.tab_id}:${prior.request_id}`, stored.tab_id, stored.vault_id,
            JSON.stringify(payload), Date.now(), resp.tab.closed_at_ms != null ? "request_ended" : "request_unaccepted",
          );
        }
      }
      if (e.replaced_by_entry_id) {
        // Move any still-local receipts before media cleanup can mistake
        // this void for a removal. Preserve the owning account and bytes.
        await db.runAsync(
          `UPDATE tally_media_outbox SET entry_id=?
            WHERE scope='shared' AND entry_id=?
              AND vault_id IN (SELECT vault_id FROM tab_links WHERE tab_id=?)`,
          e.replaced_by_entry_id, e.id, link.tab_id,
        );
      }
      await db.runAsync(
        `INSERT OR REPLACE INTO tab_entries (${ENTRY_COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
        e.id,
        link.tab_id,
        e.seq,
        e.rev,
        e.created_by,
        e.direction,
        wireToMinor(e.amount),
        e.kind,
        e.note,
        e.occurred_at_ms,
        e.created_at_ms,
        e.status,
        e.status_at_ms,
        e.dispute_reason,
        e.voids_entry_id,
        e.voided_by_entry_id,
        e.author_account_id ?? null,
        e.author_name ?? "",
        e.author_member_role ?? null,
        e.reviewer_account_id ?? null,
        e.reviewer_name ?? "",
        e.reviewer_party ?? null,
        e.reviewer_member_role ?? null,
        e.review_semantics_version ?? null,
        e.removal_request_id ?? null,
        e.removal_requested_by ?? null,
        e.removal_state ?? null,
        e.receipt_method ?? null,
        e.proposal ? JSON.stringify(e.proposal) : null,
        e.replaces_entry_id ?? null,
        e.replaced_by_entry_id ?? null,
      );
      changed = true;
      if (!before) {
        if (e.created_by === them && e.kind !== "void") {
          newFromThem++;
          if (
            stored.last_synced_at != null &&
            (e.status === "pending" || e.status === "recorded") &&
            !e.voided_by_entry_id
          )
            changes.push({ entryId: e.id, rev: e.rev, kind: "entry_created" });
        }
      } else if (
        e.created_by === them &&
        stored.last_synced_at != null &&
        before.voided_by_entry_id == null &&
        e.voided_by_entry_id != null &&
        !e.replaced_by_entry_id
      ) {
        changes.push({ entryId: e.id, rev: e.rev, kind: "entry_voided" });
      } else if (e.created_by === me) {
        const wasVoided = before.voided_by_entry_id != null;
        const isVoided = e.voided_by_entry_id != null;
        if (before.status !== e.status || wasVoided !== isVoided) {
          statusChangedOnMine++;
          if (!e.replaced_by_entry_id && (isVoided || e.status === "accepted" || e.status === "disputed"))
            changes.push({
              entryId: e.id,
              rev: e.rev,
              kind: isVoided
                ? "entry_voided"
                : e.status === "accepted"
                  ? "entry_accepted"
                  : "entry_rejected",
            });
        }
      }
    }

    await db.runAsync(
      "UPDATE tab_links SET other_account_name=? WHERE tab_id=? AND vault_id=?",
      resp.tab.parties[them].account_name ?? "",
      link.tab_id,
      link.vault_id,
    );
    const meta = {
      group_id: resp.tab.group_id ?? stored.group_id ?? null,
      recording_mode: recordingMode,
      recording_mode_known:
        resp.tab.recording_mode != null ? (1 as const) : (stored.recording_mode_known ?? 1),
      my_label: resp.tab.parties[me].label,
      other_label: resp.tab.parties[them].label,
      // Accepting is terminal for this period. Operation replies
      // do not advance the pull cursor, so an older in-flight read can carry
      // the same financial revision after either result has been applied.
      other_joined_at: stored.other_joined_at ?? resp.tab.parties[them].joined_at_ms,
      // Rejection is terminal for this invitation. A same-revision response
      // sent before it (or by an older server) cannot turn it back into waiting.
      invitation_declined_at:
        stored.invitation_declined_at ?? resp.tab.invitation_declined_at_ms ?? null,
      invitation_expires_at:
        stored.invitation_expires_at ?? resp.tab.invitation_expires_at_ms ?? null,
      unjoined_invitation:
        // Participation is irreversible. A late equal-revision metadata
        // response must never make a once-bound invitation private again.
        resp.tab.recording_mode == null && stored.recording_mode_known === 0
          ? null
          : stored.unjoined_invitation === 0
            ? (0 as const)
            : typeof resp.tab.unjoined_invitation === "boolean"
              ? resp.tab.unjoined_invitation
                ? (1 as const)
                : (0 as const)
              : null,
      // Closing is also represented optimistically; a refused close must be
      // able to restore the server's open state on its following full pull.
      closed_at: resp.tab.closed_at_ms,
      closed_reason: resp.tab.closed_reason ?? null,
    };
    if (
      meta.group_id !== (stored.group_id ?? null) ||
      (groupCutover !== undefined && groupCutover !== stored.linked_at) ||
      (resp.tab.parties[me].history_order != null &&
        resp.tab.parties[me].history_order !== (stored.history_order ?? null)) ||
      (resp.tab.parties[them].account_name ?? "") !== (stored.other_account_name ?? "") ||
      meta.my_label !== stored.my_label ||
      meta.other_label !== stored.other_label ||
      meta.other_joined_at !== stored.other_joined_at ||
      meta.invitation_declined_at !== (stored.invitation_declined_at ?? null) ||
      meta.invitation_expires_at !== (stored.invitation_expires_at ?? null) ||
      meta.recording_mode !== (stored.recording_mode ?? "review") ||
      meta.recording_mode_known !== (stored.recording_mode_known ?? 1) ||
      meta.unjoined_invitation !== (stored.unjoined_invitation ?? null) ||
      meta.closed_at !== stored.closed_at ||
      meta.closed_reason !== (stored.closed_reason ?? null) ||
      (advanceCursor && resp.tab.rev > stored.rev)
    ) {
      changed = true;
    }
    // MAX keeps the cursor monotonic: an incremental response that raced an
    // older full one must never rewind it and re-pull applied rows.
    await db.runAsync(
      `UPDATE tab_links
          SET rev = MAX(rev, ?), currency = ?, my_label = ?, other_label = ?,
              other_joined_at = ?, invitation_declined_at = ?, invitation_expires_at = ?, closed_at = ?, closed_reason = ?, last_synced_at = ?, last_error = NULL,
              history_order = COALESCE(?, history_order), unjoined_invitation = ?, recording_mode = ?, recording_mode_known = ?
        WHERE tab_id = ? AND vault_id = ?`,
      advanceCursor ? resp.tab.rev : stored.rev,
      resp.tab.currency,
      meta.my_label,
      meta.other_label,
      meta.other_joined_at,
      meta.invitation_declined_at,
      meta.invitation_expires_at,
      meta.closed_at,
      meta.closed_reason,
      now,
      resp.tab.parties[me].history_order ?? null,
      meta.unjoined_invitation,
      meta.recording_mode,
      meta.recording_mode_known,
      link.tab_id,
      link.vault_id,
    );
    if (typeof groupCutover === "number")
      await db.runAsync(
        "UPDATE tab_links SET linked_at=? WHERE tab_id=? AND vault_id=?",
        groupCutover,
        link.tab_id,
        link.vault_id,
      );
    if (meta.group_id !== null || stored.group_id !== undefined)
      await db.runAsync(
        "UPDATE tab_links SET group_id=? WHERE tab_id=? AND vault_id=?",
        meta.group_id,
        link.tab_id,
        link.vault_id,
      );
    // Closing belongs to the shared book. In particular, a refused optimistic
    // close must reopen every cached perspective, including a background one
    // whose completed-history sweep would otherwise never revisit it.
    const closure = await db.runAsync(
      "UPDATE tab_links SET closed_at=?,closed_reason=? WHERE tab_id=? AND (closed_at IS NOT ? OR closed_reason IS NOT ?)",
      meta.closed_at,
      meta.closed_reason,
      link.tab_id,
      meta.closed_at,
      meta.closed_reason,
    );
    if (closure.changes) changed = true;
    if (meta.group_id) await clearRecoveredGroupIntent({ ...stored, group_id: meta.group_id });
  };
  if (opts.inGroupTransaction) await write();
  else await transaction(write);

  if (changed && !opts.suppressNotify) {
    await notifyBookChanged({
      tabId: link.tab_id,
      relationshipId,
      vaultId,
      newFromThem,
      statusChangedOnMine,
      origin: opts.origin ?? "pull",
      changes,
    });
  }
  return { newFromThem, statusChangedOnMine };
}

/** Bind and populate every currency together. No observer sees half a group. */
export async function upsertTabGroupFromWire(
  links: readonly TabLink[],
  responses: readonly TabResponse[],
  options: { revision?: number } = {},
): Promise<void> {
  if (
    !links.length ||
    links.length !== responses.length ||
    new Set(links.map((link) => link.currency)).size !== links.length ||
    new Set(links.map((link) => link.group_id)).size !== 1 ||
    !links[0].group_id ||
    (options.revision != null && (!Number.isSafeInteger(options.revision) || options.revision < 0))
  )
    throw new TabApiError(503, "shared_account_invalid", "Incomplete shared account binding");
  const events: TabAppliedEvent[] = [];
  await transaction(async () => {
    const db = await getDb();
    const revisionKey = `tab_group_revision:${getAccountIdSync()}:${links[0].vault_id}:${links[0].relationship_id}:${links[0].group_id}`;
    const receipt =
      options.revision == null
        ? null
        : await db.getFirstAsync<{ value: string }>(
            "SELECT value FROM app_meta WHERE key=?",
            revisionKey,
          );
    const savedRevision = Number(receipt?.value ?? -1);
    const staleInvitation = options.revision != null && options.revision < savedRevision;
    for (let index = 0; index < links.length; index++) {
      const link = links[index],
        response = responses[index];
      if (
        response.tab.id !== link.tab_id ||
        response.tab.currency !== link.currency ||
        response.tab.group_id !== link.group_id
      )
        throw new TabApiError(503, "shared_account_invalid", "Currency binding mismatch");
      const previous = await getTabLink(link.tab_id, link.vault_id);
      if (
        previous &&
        (previous.vault_id !== link.vault_id ||
          previous.relationship_id !== link.relationship_id ||
          previous.role !== link.role ||
          (previous.group_id != null && previous.group_id !== link.group_id))
      )
        throw new TabApiError(
          409,
          "shared_account_conflict",
          "The shared currency belongs to another contact",
        );
      if (!previous) await upsertTabLink(link);
      else {
        if (link.invite_url && !staleInvitation)
          await setTabInviteUrl(link.tab_id, link.invite_url, link.vault_id);
        await (
          await getDb()
        ).runAsync(
          "UPDATE tab_links SET linked_at=? WHERE tab_id=? AND vault_id=?",
          link.linked_at,
          link.tab_id,
          link.vault_id,
        );
      }
      const counts = await upsertTabFromWire(previous ?? link, response, {
        origin: "local",
        inGroupTransaction: true,
        suppressNotify: true,
      });
      events.push({
        tabId: link.tab_id,
        relationshipId: link.relationship_id,
        vaultId: link.vault_id,
        ...counts,
        origin: "local",
      });
    }
    if (options.revision != null && !staleInvitation)
      await db.runAsync(
        "INSERT OR REPLACE INTO app_meta(key,value) VALUES(?,?)",
        revisionKey,
        String(options.revision),
      );
  });
  for (const event of events) await notifyBookChanged(event);
}

/** A single wire entry into the cache (append / accept / dispute acks). */
export function entriesResponse(tab: TabResponse["tab"], entries: WireEntry[]): TabResponse {
  return { tab, entries, full: false };
}

export async function listTabSettlements(tabId: string): Promise<TabSettlement[]> {
  const db = await getDb();
  return db.getAllAsync<TabSettlement>(
    `SELECT id, rev, through_seq, settled_at_ms, created_by,
    actor_account_id, actor_name, actor_member_role, semantics_version FROM tab_settlements
    WHERE tab_id = ? ORDER BY through_seq ASC`,
    tabId,
  );
}

/** Original marker ownership survives unlinking and switching recording modes.
 * The anchor only selects the book/currency; it never reassigns an old marker
 * or makes another period's sequence numbers apply to the current tab. */
export async function listScopedTabSettlements(
  tabId: string,
  vaultId = getActiveVaultIdSyncMaybe(),
): Promise<Array<TabSettlement & { tab_id: string }>> {
  return (await getDb()).getAllAsync<TabSettlement & { tab_id: string }>(
    `SELECT s.tab_id,s.id,s.rev,s.through_seq,s.settled_at_ms,s.created_by,
      s.actor_account_id,s.actor_name,s.actor_member_role,s.semantics_version
     FROM tab_links anchor JOIN tab_links history
       ON history.vault_id=anchor.vault_id AND history.relationship_id=anchor.relationship_id
        AND history.currency=anchor.currency
     JOIN tab_settlements s ON s.tab_id=history.tab_id
     WHERE anchor.tab_id=? AND anchor.vault_id=?
     ORDER BY CAST(history.history_order AS INTEGER),s.through_seq,s.id`,
    tabId,
    vaultId,
  );
}

function rowToEntry(link: TabLink, r: TabEntryRow, cancellation?: TabEntryRow): Entry {
  return {
    id: r.id,
    relationship_id: link.relationship_id,
    type: entryTypeFor(link.role, r.direction),
    receipt_method: r.receipt_method ?? null,
    amount_afn: fromMinorUnits(r.amount_minor),
    currency: link.currency,
    note: r.note,
    // The business date is the sort key everywhere (listEntries ORDER BY
    // created_at), so the wire's occurred_at takes that slot.
    created_at: r.occurred_at,
    updated_at: r.status_at ?? r.created_at,
    deleted_at: null,
    proposed_by_user_id: null,
    accepted_at: r.status === "accepted" ? r.status_at : null,
    disputed_at: r.status === "disputed" ? r.status_at : null,
    disputed_reason: r.status === "disputed" ? r.dispute_reason : null,
    settled_at: null,
    tab: {
      recording_mode: link.recording_mode ?? "review",
      recording_mode_known: link.recording_mode_known ?? 1,
      author_name: r.author_name ?? "",
      author_account_id: r.author_account_id ?? null,
      author_member_role: r.author_member_role ?? null,
      reviewer_account_id: r.reviewer_account_id ?? null,
      reviewer_name: r.reviewer_name ?? "",
      reviewer_party: r.reviewer_party ?? null,
      reviewer_member_role: r.reviewer_member_role ?? null,
      review_semantics_version: r.review_semantics_version ?? null,
      ...(r.dispatch_pending && { dispatch_pending: true }),
      ...(r.direct_change && { direct_change: r.direct_change }),
      proposal: r.proposal_json ? JSON.parse(r.proposal_json) : r.proposal ?? null,
      replaces_entry_id: r.replaces_entry_id ?? null,
      replaced_by_entry_id: r.replaced_by_entry_id ?? null,
      removal_request_id: r.removal_request_id ?? null,
      removal_requested_by: r.removal_requested_by ?? null,
      removal_state: r.removal_state ?? null,
      ...(r.removal_state === "pending" && r.removal_request_id && r.removal_requested_by
        ? {
            removal_request_by:
              r.removal_requested_by === link.role ? ("me" as const) : ("them" as const),
          }
        : {}),
      tab_id: link.tab_id,
      created_by: r.created_by,
      recorded_at: r.created_at,
      status_at: r.local_action_pending ? null : r.status_at,
      ...(r.seq > 0 && { seq: r.seq }),
      rev: r.rev,
      cancelled_by_name: cancellation?.author_name ?? "",
      cancelled_by_account_id: cancellation?.author_account_id ?? null,
      cancelled_by_member_role: cancellation?.author_member_role ?? null,
      cancelled_at: cancellation?.created_at ?? null,
      cancellation_entry_id: r.voided_by_entry_id,
      closed_reason: link.closed_reason ?? null,
      by: r.created_by === link.role ? "me" : "them",
      status: r.status,
      dispute_reason: r.dispute_reason,
      kind: r.kind,
      voided: r.voided_by_entry_id != null,
      local_pending: r.local_pending === 1 || r.local_action_pending === 1,
      other_label: link.other_label,
    },
  };
}

// Require a confirmed cancellation. An optimistic close still races Join.
const cancelledEmptyInvitation = `(h.closed_at IS NOT NULL AND ${unjoinedInvitationSql("h")}
  AND NOT EXISTS (SELECT 1 FROM tab_outbox pending WHERE pending.tab_id=h.tab_id AND pending.op='close')
  AND NOT EXISTS (SELECT 1 FROM tab_entries live WHERE live.tab_id=h.tab_id AND live.kind<>'void'
    AND live.voided_by_entry_id IS NULL AND live.status<>'disputed'))`;

/**
 * The tab's rows in the shape every screen, bill and export already reads,
 * newest first. Voided ORIGINALS are included with `tab.voided = true` — the
 * struck row is the audit trail (D5). The `kind='void'` rows themselves are
 * not listed: they carry the opposite direction and would read as a second,
 * inverted tally next to the one they cancel.
 */
export async function listTabEntriesAsEntries(link: TabLink): Promise<Entry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<TabEntryRow & {
    change_blocked: "settled_record" | "recorded_history_final" | null;
  }>(
    `SELECT ${ENTRY_COLUMNS}, CASE
        WHEN seq <= (SELECT MAX(through_seq) FROM tab_settlements WHERE tab_id=?) THEN 'settled_record'
        WHEN kind='opening' AND EXISTS (SELECT 1 FROM tab_links h WHERE h.vault_id=? AND h.relationship_id=?
          AND h.currency=? AND h.tab_id<>? AND NOT ${cancelledEmptyInvitation}) THEN 'recorded_history_final'
      END AS change_blocked
      FROM tab_entries WHERE tab_id = ?
      ORDER BY occurred_at DESC, created_at DESC, id DESC`,
    link.tab_id, link.vault_id, link.relationship_id, link.currency, link.tab_id, link.tab_id,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  // Overlay only metadata. Full pulls may replace every shared row while
  // offline intent waits. Never mark an accepted amount as local_pending.
  {
    const queued = await db.getAllAsync<{ op: string; payload: string }>(
      "SELECT op,payload FROM tab_outbox WHERE tab_id=? AND vault_id=? AND op IN ('proposal','append')",
      link.tab_id,
      link.vault_id,
    );
    for (const { op, payload } of queued) {
      if (op === "append") {
        const { id, _local, amount, direction, occurred_at_ms, note }: LocalAppend = JSON.parse(payload);
        const row = byId.get(id);
        if (!row || row.rev !== 0) continue;
        row.dispatch_pending = !_local || !!_local.immutable || !!_local.dispatched || _local.account_id !== getAccountIdSync() || _local.role !== link.role;
        if (!row.dispatch_pending && _local?.edit)
          row.direct_change = { action: "replace", request_id: _local.edit.request_id,
            replacement: { amount, direction, occurred_at_ms, note } };
        continue;
      }
      const p: TabProposalOp = JSON.parse(payload);
      if (link.closed_at != null && p.direct !== "remove") continue;
      const row = byId.get(p.entry_id);
      if (!row || row.rev !== p.expected_rev || row.proposal_json || row.voided_by_entry_id ||
          p.role !== link.role || p.account_id !== getAccountIdSync()) continue;
      if (p.direct) {
        row.direct_change = { action: p.direct, request_id: p.request_id, replacement: p.replacement };
        continue;
      }
      row.proposal = {
        kind: "correction", request_id: p.request_id, requested_by: p.role,
        requester_account_id: p.account_id, waiting_for: otherRole(p.role),
        replacement: p.replacement, local_pending: true,
      };
    }
  }
  return rows
    .filter((r) => r.kind !== "void")
    .map((r) => {
      const entry = rowToEntry(link, r, byId.get(r.voided_by_entry_id ?? ""));
      if (entry.tab && r.change_blocked) entry.tab.change_blocked = r.change_blocked;
      return entry;
    });
}

/** Rows by the other party still awaiting my accept/dispute (the badge count). */
export async function countPendingForMe(link: TabLink): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM tab_entries
      WHERE tab_id = ? AND created_by <> ? AND status = 'pending'
        AND kind <> 'void' AND voided_by_entry_id IS NULL`,
    link.tab_id,
    link.role,
  );
  return row?.n ?? 0;
}

/**
 * This device's own tally before the server has seen it: renders with
 * "Sending…" and is replaced by the server row of the same id on ack.
 * Financial balances only count its server-confirmed accepted/recorded form.
 * seq -1 / rev 0 mark it as unordered until then.
 */
export async function insertOptimisticEntry(
  link: TabLink,
  e: {
    id: string;
    type: EntryType;
    amount: number;
    note: string | null;
    occurred_at: number;
    receipt_method?: Entry["receipt_method"];
  },
  notify = true,
): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO tab_entries (${ENTRY_COLUMNS})
     VALUES (?, ?, -1, 0, ?, ?, ?, 'entry', ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, 1, ?, ?, NULL, NULL, '', NULL, NULL, NULL, 0, NULL, NULL, NULL, ?, NULL, NULL, NULL)`,
    e.id,
    link.tab_id,
    link.role,
    directionFor(link.role, e.type),
    toMinorUnits(e.amount),
    e.note,
    e.occurred_at,
    now,
    getAccountIdSync(),
    (
      await db.getFirstAsync<{ display_name: string }>(
        "SELECT display_name FROM users WHERE is_local_self=1 LIMIT 1",
      )
    )?.display_name ?? "",
    e.receipt_method ?? null,
  );
  if (notify)
    await notifyBookChanged({
      tabId: link.tab_id,
      relationshipId: link.relationship_id,
      vaultId: link.vault_id,
      newFromThem: 0,
      statusChangedOnMine: 0,
      origin: "local",
    });
}

/** First review only. The server still arbitrates concurrent offline phones. */
export async function applyOptimisticStatus(
  link: TabLink,
  entryId: string,
  status: TabEntryStatus,
  reason: string | null,
  notify = true,
): Promise<void> {
  const db = await getDb();
  const result = await db.runAsync(
    `UPDATE tab_entries SET status = ?, status_at = ?, dispute_reason = ?, local_action_pending = 1
      WHERE id = ? AND tab_id = ? AND status = 'pending'
        AND kind <> 'void' AND voided_by_entry_id IS NULL AND created_by <> ?`,
    status,
    Date.now(),
    reason,
    entryId,
    link.tab_id,
    link.role,
  );
  if (result.changes === 0) throw new TabReviewFinalError();
  if (notify)
    await notifyBookChanged({
      tabId: link.tab_id,
      relationshipId: link.relationship_id,
      vaultId: link.vault_id,
      newFromThem: 0,
      statusChangedOnMine: 0,
      origin: "local",
    });
}

/**
 * Strike my own row before the server minted the void row: `marker` (the
 * outbox op id) stands in for voided_by_entry_id so the balance and the
 * struck rendering flip at once. The pull replaces it with the real id.
 */
export async function applyOptimisticVoid(
  link: TabLink,
  entryId: string,
  marker: string,
  notify = true,
): Promise<void> {
  const db = await getDb();
  const result = await db.runAsync(
    `UPDATE tab_entries SET voided_by_entry_id = ?, local_action_pending = 1
      WHERE id = ? AND tab_id = ? AND status IN ('pending','recorded')
        AND (status='pending' OR (kind='entry' AND NOT EXISTS(SELECT 1 FROM tab_settlements s
          WHERE s.tab_id=tab_entries.tab_id AND s.through_seq>=tab_entries.seq)))
        AND kind <> 'void' AND voided_by_entry_id IS NULL AND created_by = ?`,
    marker,
    entryId,
    link.tab_id,
    link.role,
  );
  if (result.changes === 0) throw new TabReviewFinalError();
  if (notify)
    await notifyBookChanged({
      tabId: link.tab_id,
      relationshipId: link.relationship_id,
      vaultId: link.vault_id,
      newFromThem: 0,
      statusChangedOnMine: 0,
      origin: "local",
    });
}

/** Drop an optimistic row the server refused for good (tab_closed, id_taken…). */
export async function deleteOptimisticEntry(tabId: string, entryId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `DELETE FROM tab_entries WHERE id = ? AND tab_id = ? AND local_pending = 1`,
    entryId,
    tabId,
  );
}

/**
 * Private rows absorbed by a real shared period, newest first. Unused
 * invitations do not create a "Before linking" fold. The immutable recording time
 * determines the cutoff; a later local tally can have an earlier business
 * date. While the tab is OPEN no local row can be created (createEntry routes
 * to the tab), so on an updated device this is every local row of the shared
 * period; an old-version member device could still author one, and it would
 * be hidden here AND excluded from the balance — the same "all editing
 * devices update first" rule the cents rollout set. Rows written after a
 * CLOSE are newer than linked_at, so they are not in this fold: they are
 * ordinary local tallies again and appear in the main list.
 */
export async function listPreLinkEntries(link: TabLink): Promise<Entry[]> {
  const db = await getDb();
  return db.getAllAsync<Entry>(
    `SELECT e.id, e.relationship_id, e.type, e.amount_afn, e.note, ${effectiveEntryCurrencySql("e")} AS currency,
            e.created_at, ${entryRecordedAtSql("e")} AS recorded_at_ms,
            e.updated_at, e.deleted_at, e.proposed_by_user_id,
            e.accepted_at, e.disputed_at, e.disputed_reason, e.settled_at, e.transfer_id, e.transfer_side, e.hawala_id, e.receipt_method,
            json_extract(e.field_hlcs, '$.bill_balance') IS NOT NULL AS bill_balance
       FROM entries e
      WHERE e.relationship_id = ?
        AND e.vault_id = ?
        AND e.deleted_at IS NULL
        AND NOT (${privateEntryCurrentSql("e")}) AND ${effectiveEntryCurrencySql("e")} = ?
      ORDER BY e.created_at DESC`,
    link.relationship_id,
    link.vault_id,
    link.currency,
  );
}

/**
 * users.id behind a relationship — the person a tab link points at.
 *
 * Two callers need it and neither has a person in hand: the join screen after
 * joinTabAsContact created the contact itself, and lib/tabs/notify.ts building
 * the `kaata://person/<id>` tap target for a background notification. Kept
 * here rather than in lib/db.ts because this is a tab-layer read and lib/db.ts
 * imports THIS module (the reverse edge would be a cycle — see the header).
 */
export async function getPersonIdForRelationship(relationshipId: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT user_b_id AS id FROM relationships WHERE id = ?`,
    relationshipId,
  );
  return row?.id ?? null;
}

/** One pickable contact on the join screen. */
export type TabJoinCandidate = {
  id: string;
  name: string;
  phone: string | null;
  /** 1 = already has an OPEN tab, so it cannot take a second one (D3). */
  linked: number;
};

/**
 * Every live contact of ONE kaata, for the join screen's "who is this?" list.
 *
 * lib/db.ts's listAllPeopleForSearch reads the ACTIVE vault, and the join
 * screen must list the contacts of the kaata the user just picked — which is
 * not the active one until the join commits (joinTabAsContact switches it).
 * Names and the open-link flag are all the picker shows, so this stays a
 * two-join read rather than paying for balances it would not render.
 */
export async function listVaultContactsForJoin(
  vaultId: string,
  currency = getLedgerCurrencyCode(),
): Promise<TabJoinCandidate[]> {
  const db = await getDb();
  return db.getAllAsync<TabJoinCandidate>(
    `SELECT u.id                                              AS id,
            u.display_name                                    AS name,
            u.phone_e164                                      AS phone,
            CASE WHEN tl.tab_id IS NOT NULL THEN 1 ELSE 0 END AS linked
       FROM relationships r
       INNER JOIN users u ON u.id = r.user_b_id
       -- Closed periods remain selectable; prepareSharedHistory verifies their
       -- final reviews and server receipt before any new binding is written.
       LEFT JOIN tab_links tl
         ON tl.relationship_id = r.id AND tl.vault_id = r.vault_id AND tl.closed_at IS NULL AND tl.currency = ?
      WHERE r.vault_id = ?
        AND r.archived_at IS NULL
      GROUP BY u.id
      ORDER BY u.display_name COLLATE NOCASE`,
    currency,
    vaultId,
  );
}

/** Group invitations own the entire contact; an open legacy denomination
 * cannot be silently merged. Closed history remains selectable for receipts. */
export async function listVaultContactsForGroupJoin(vaultId: string): Promise<TabJoinCandidate[]> {
  return (await getDb()).getAllAsync<TabJoinCandidate>(
    `SELECT u.id,u.display_name AS name,u.phone_e164 AS phone,
      CASE WHEN EXISTS(SELECT 1 FROM tab_links tl WHERE tl.relationship_id=r.id
        AND tl.vault_id=r.vault_id AND tl.closed_at IS NULL) THEN 1 ELSE 0 END AS linked
     FROM relationships r JOIN users u ON u.id=r.user_b_id
     WHERE r.vault_id=? AND r.archived_at IS NULL
     GROUP BY u.id ORDER BY u.display_name COLLATE NOCASE`,
    vaultId,
  );
}

// ---------------------------------------------------------------------------
// tab_outbox

/** Commit the visible change and its durable operation as one unit. */
export async function queueTabMutation(
  link: TabLink,
  op: TabOutboxRow,
  opts: {
    deferAppend?: boolean;
    deferFinancial?: boolean;
    skipAppend?: (db: import("../db-tx").SQLiteTx) => Promise<boolean>;
    media?: import("../tally-media").PreparedMedia;
    saveBookDetails?: (
      tx: import("../db-tx").SQLiteTx,
      id: string,
      kind: "shared",
      ms: number,
    ) => Promise<void>;
  } = {},
): Promise<void> {
  const db = await getDb();
  const p = JSON.parse(op.payload);
  let skipped = false;
  await transaction(async () => {
    if (opts.skipAppend && op.op === "append" && (await opts.skipAppend(db))) {
      skipped = true;
      return;
    }
    if (opts.deferFinancial && (op.op === "accept" || op.op === "dispute" || op.op === "void")) {
      const waiting = await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM tab_outbox WHERE tab_id=? AND op IN ('accept','dispute','void','proposal') AND json_extract(payload,'$.entry_id')=? LIMIT 1",
        link.tab_id,
        p.entry_id,
      );
      if (waiting)
        throw new TabApiError(
          409,
          "credit_confirmation_pending",
          "A change is already waiting for confirmation",
        );
    }
    switch (op.op) {
      case "proposal": {
        const row = await db.getFirstAsync<TabEntryRow & { settled: number; relinked: number; closed_at: number | null; unjoined_invitation: number | null }>(
          `SELECT e.*, l.closed_at, l.unjoined_invitation, EXISTS(SELECT 1 FROM tab_settlements s WHERE s.tab_id=e.tab_id AND s.through_seq>=e.seq) AS settled,
             e.kind='opening' AND EXISTS(SELECT 1 FROM tab_links h WHERE h.vault_id=l.vault_id
               AND h.relationship_id=l.relationship_id AND h.currency=l.currency AND h.tab_id<>l.tab_id
               AND NOT ${cancelledEmptyInvitation}) AS relinked
             FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id
            WHERE e.tab_id=? AND e.id=? AND l.vault_id=? AND l.role=? AND l.relationship_id=?
              AND l.recording_mode=? AND l.currency=?`,
          link.tab_id, p.entry_id, link.vault_id, link.role, link.relationship_id,
          link.recording_mode ?? "review", link.currency,
        );
        if (!row || row.rev !== p.expected_rev)
          throw new TabApiError(409, "stale_review", "Refresh this tally");
        const caps = tallyCapabilities(link.recording_mode ?? "review", link.role, row.closed_at != null, row, {
          canAmend: true, canDelete: true, settledThroughSeq: row.settled ? row.seq : 0,
          historyFinal: !!row.relinked, unjoinedInvitation: row.unjoined_invitation === 1,
        });
        const remove = p.direct === "remove";
        if ((remove ? caps.remove : caps.edit) !== (p.direct ? "direct" : "ask"))
          throw new TabApiError(409, (remove ? caps.removeReason : caps.editReason) ?? "correction_ineligible",
            "This tally cannot be changed");
        const queued = await db.getFirstAsync<{ payload: string }>(
          "SELECT payload FROM tab_outbox WHERE tab_id=? AND op IN ('proposal','void','accept','dispute') AND json_extract(payload,'$.entry_id')=?",
          link.tab_id, p.entry_id,
        );
        if (queued) {
          const { dispatched: _sent, old_amount: _old, ...intent } = JSON.parse(queued.payload);
          if (JSON.stringify(intent) === op.payload) {
            skipped = true;
            return;
          }
        }
        if (row.proposal_json || row.removal_state === "pending" || queued)
          throw new TabApiError(409, "correction_conflict", "A proposal is already waiting");
        if (!remove && row.amount_minor === wireToMinor(p.replacement.amount) &&
            row.direction === p.replacement.direction && row.occurred_at === p.replacement.occurred_at_ms &&
            row.note === p.replacement.note)
          throw new TabApiError(400, "invalid_correction", "No tally fields changed");
        // Preserve the amount seen here even if the next pull changes the row.
        p.old_amount = minorToWire(row.amount_minor);
        await db.runAsync(
          `UPDATE tab_failed_ops SET payload=json_set(payload,'$._kaata_dismissed',1)
            WHERE ${failedCorrectionWhere} AND json_extract(payload,'$.entry_id')=?`,
          link.tab_id, link.vault_id, p.account_id, link.role, p.entry_id,
        );
        break;
      }
      case "append":
        if (opts.deferAppend) break;
        await insertOptimisticEntry(
          link,
          {
            id: op.id,
            type: entryTypeFor(link.role, p.direction),
            amount: fromMinorUnits(wireToMinor(p.amount)),
            note: p.note,
            receipt_method: p.receipt_method,
            occurred_at: p.occurred_at_ms,
          },
          false,
        );
        break;
      case "accept":
      case "dispute":
        if (opts.deferFinancial) break;
        await applyOptimisticStatus(
          link,
          p.entry_id,
          op.op === "accept" ? "accepted" : "disputed",
          p.reason ?? null,
          false,
        );
        break;
      case "void":
        if (await db.getFirstAsync(
          `SELECT 1 FROM tab_entries e JOIN tab_links l ON l.tab_id=e.tab_id
            WHERE l.vault_id=? AND e.tab_id=? AND e.id=? AND e.kind='opening' AND l.unjoined_invitation=1`,
          link.vault_id, link.tab_id, p.entry_id,
        )) throw new TabApiError(409, "join_required", "The invitation is still waiting");
        if (opts.deferFinancial) break;
        await applyOptimisticVoid(link, p.entry_id, op.id, false);
        break;
      case "label":
        await db.runAsync(
          `UPDATE tab_links SET my_label = ? WHERE tab_id = ? AND vault_id = ?`,
          p.label,
          link.tab_id,
          link.vault_id,
        );
        break;
      case "close":
        await db.runAsync(
          `UPDATE tab_links SET closed_at = ? WHERE tab_id = ?`,
          op.created_at,
          link.tab_id,
        );
        break;
    }
    const account = getAccountIdSync();
    if (op.op === "append" && account) {
      p._local = { account_id: account, role: link.role,
        ...((opts.deferAppend || opts.skipAppend) && { immutable: 1 }) };
    }
    const payload = op.op === "proposal" || p._local ? JSON.stringify(p) : op.payload;
    await enqueueTabOp({ ...op, payload, vault_id: link.vault_id });
    if (op.op === "append") await opts.media?.(db, link.vault_id, op.id, link);
    if (op.op === "append") await opts.saveBookDetails?.(db, op.id, "shared", p.occurred_at_ms);
  });
  if (skipped) return;
  await notifyBookChanged({
    tabId: link.tab_id,
    relationshipId: link.relationship_id,
    vaultId: link.vault_id,
    newFromThem: 0,
    statusChangedOnMine: 0,
    origin: "local",
  });
}

export async function changeUnsentTally(
  link: TabLink, entryId: string, requestId: string, account: string,
  action: "remove" | "replace" | "withdraw", replacement: TabReplacement | null,
): Promise<boolean> {
  const db = await getDb();
  let changed = false;
  await transaction(async () => {
    changed = await changeWaitingTally(db, link, entryId, requestId, account, action, replacement);
  });
  if (changed) await notifyBookChanged({
    tabId: link.tab_id, relationshipId: link.relationship_id, vaultId: link.vault_id,
    newFromThem: 0, statusChangedOnMine: 0, origin: "local",
  });
  return changed;
}

export async function claimAppend(op: TabOutboxRow): Promise<boolean> {
  const db = await getDb();
  let claimed = false;
  await transaction(async () => {
    claimed = (await db.runAsync(
      `UPDATE tab_outbox SET payload=json_set(json_remove(payload,'$._local.edit'),'$._local.dispatched',1)
       WHERE id=? AND op='append' AND tab_id=? AND vault_id=? AND payload=?`,
      op.id, op.tab_id, op.vault_id ?? "", op.payload,
    )).changes === 1;
  });
  return claimed;
}

/** A queued request can be erased only before its first network attempt.
 * Compete with the sender via one conditional SQL write, even on cold start. */
export async function cancelUnsentCorrection(
  link: TabLink, entryId: string, requestId: string, accountId: string,
): Promise<boolean> {
  const db = await getDb();
  let removed = false;
  await transaction(async () => {
    const result = await db.runAsync(
      `DELETE FROM tab_outbox WHERE op='proposal' AND tab_id=? AND vault_id=?
        AND json_extract(payload,'$.direct') IS NULL
        AND json_extract(payload,'$.request_id')=? AND json_extract(payload,'$.entry_id')=?
        AND json_extract(payload,'$.account_id')=? AND json_extract(payload,'$.role')=?
        AND json_extract(payload,'$.dispatched') IS NULL`,
      link.tab_id, link.vault_id, requestId, entryId, accountId, link.role,
    );
    removed = result.changes === 1;
  });
  if (removed) await notifyBookChanged({
    tabId: link.tab_id, relationshipId: link.relationship_id, vaultId: link.vault_id,
    newFromThem: 0, statusChangedOnMine: 0, origin: "local",
  });
  return removed;
}

/** If the first request may already have reached the server, resolve
 * its stable ID through the normal sender before deciding how to withdraw. */
export async function wakeCorrection(
  link: TabLink, entryId: string, requestId: string, account: string,
): Promise<boolean> {
  const db = await getDb();
  let waiting = false;
  await transaction(async () => {
    const result = await db.runAsync(
      `UPDATE tab_outbox SET next_at=NULL WHERE op='proposal' AND tab_id=? AND vault_id=?
        AND json_extract(payload,'$.direct') IS NULL
        AND json_extract(payload,'$.request_id')=? AND json_extract(payload,'$.entry_id')=?
        AND json_extract(payload,'$.account_id')=? AND json_extract(payload,'$.role')=?`,
      link.tab_id, link.vault_id, requestId, entryId, account, link.role,
    );
    waiting = result.changes === 1;
  });
  return waiting;
}

export async function claimCorrection(op: TabOutboxRow): Promise<boolean> {
  const db = await getDb();
  let claimed = false;
  await transaction(async () => {
    const result = await db.runAsync(
      `UPDATE tab_outbox SET payload=json_set(payload,'$.dispatched',1)
        WHERE id=? AND op='proposal' AND tab_id=? AND vault_id=? AND payload=?`,
      op.id, op.tab_id, op.vault_id ?? "", op.payload,
    );
    claimed = result.changes === 1;
  });
  return claimed;
}

/** Persist invalidation BEFORE dropping a refused optimistic operation. */
export async function rejectTabOp(op: TabOutboxRow, reason = "refused"): Promise<void> {
  const db = await getDb();
  await transaction(async () => {
    await db.runAsync(
      `INSERT OR IGNORE INTO tab_failed_ops (id, tab_id, vault_id, op, payload, created_at, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      op.id,
      op.tab_id,
      op.vault_id ?? getActiveVaultIdSyncMaybe(),
      op.op,
      op.payload,
      op.created_at,
      clampError(reason),
    );
    await db.runAsync(`UPDATE tab_links SET rev = 0 WHERE tab_id = ?`, op.tab_id);
    if (op.op === "append") await deleteOptimisticEntry(op.tab_id, op.id);
    await completeTabOp(op.id);
  });
}

// A kept book can change signed-in accounts even during backoff. A
// proposal cannot cross that boundary, and must not block the new session.
export async function rejectForeignCorrections(link: TabLink, account: string): Promise<void> {
  const rows = await (await getDb()).getAllAsync<TabOutboxRow>(
    `SELECT * FROM tab_outbox WHERE tab_id=? AND vault_id=? AND op='proposal'
       AND (json_extract(payload,'$.account_id') IS NOT ? OR json_extract(payload,'$.role') IS NOT ?)`,
    link.tab_id, link.vault_id, account, link.role,
  );
  for (const op of rows) await rejectTabOp(op, "account_changed");
}

const failedCorrectionWhere = `tab_id=? AND vault_id=? AND op='proposal'
  AND json_extract(payload,'$.account_id')=? AND json_extract(payload,'$.role')=?
  AND json_extract(payload,'$._kaata_dismissed') IS NULL`;

/** Refusals may arrive long after the offline editor has closed. Keep the
 * entered terms available without turning them into a second tally. */
export type FailedCorrection = {
  entryId: string; requestId: string; direct?: TabProposalOp["direct"]; replacement: TabProposalOp["replacement"]; code: string;
  kind: "request" | "replace" | "remove"; oldAmount: string | null; newAmount: string | null;
};

export async function listFailedCorrections(link: TabLink): Promise<FailedCorrection[]> {
  const account = getAccountIdSync();
  if (!account || getActiveVaultIdSyncMaybe() !== link.vault_id) return [];
  const rows = await (await getDb()).getAllAsync<{ payload: string; reason: string; original: number | null }>(
    `SELECT payload,reason,(SELECT amount_minor FROM tab_entries e WHERE e.tab_id=f.tab_id
       AND e.id=json_extract(f.payload,'$.entry_id') AND e.rev=json_extract(f.payload,'$.expected_rev')) AS original
       FROM tab_failed_ops f WHERE ${failedCorrectionWhere}
       ORDER BY created_at DESC`, link.tab_id, link.vault_id, account, link.role,
  );
  if (getAccountIdSync() !== account || getActiveVaultIdSyncMaybe() !== link.vault_id) return [];
  return rows.map(({ payload, reason, original }) => {
    const p: TabProposalOp = JSON.parse(payload);
    return { entryId: p.entry_id, requestId: p.request_id, ...(p.direct && { direct: p.direct }),
      kind: p.direct ?? "request", oldAmount: p.old_amount ?? (original == null ? null : minorToWire(original)),
      newAmount: p.replacement?.amount ?? null, replacement: p.replacement, code: reason };
  });
}

/** Hide a refusal while retaining the original terms as local evidence. */
export async function dismissFailedCorrection(link: TabLink, requestId: string): Promise<void> {
  const db = await getDb();
  const account = getAccountIdSync();
  let changed = false;
  await transaction(async () => {
    if (!account || getAccountIdSync() !== account || getActiveVaultIdSyncMaybe() !== link.vault_id)
      throw new TabApiError(401, "account_changed", "The active account changed");
    const result = await db.runAsync(
      `UPDATE tab_failed_ops SET payload=json_set(payload,'$._kaata_dismissed',1)
        WHERE ${failedCorrectionWhere} AND json_extract(payload,'$.request_id')=?`,
      link.tab_id, link.vault_id, account, link.role, requestId,
    );
    changed = result.changes > 0;
  });
  if (changed) await notifyBookChanged({
    tabId: link.tab_id, relationshipId: link.relationship_id, vaultId: link.vault_id,
    newFromThem: 0, statusChangedOnMine: 0, origin: "local",
  });
}

/** Refused tallies stay readable, but never contribute to balances/exports. */
export async function listFailedTabEntries(
  relationshipId: string,
  opts?: { excludeCreditRefused?: boolean; currency?: string },
): Promise<Entry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    payload: string;
    role: TabLink["role"];
    currency: string;
    created_at: number;
  }>(
    `SELECT f.id, f.payload, f.created_at, l.role,l.currency FROM tab_failed_ops f
     JOIN tab_links l ON l.tab_id=f.tab_id AND l.vault_id=f.vault_id
     WHERE l.relationship_id=? AND l.currency=? AND l.vault_id=? AND f.op='append'
       AND COALESCE(json_extract(f.payload,'$._local.account_id'),json_extract(f.payload,'$.account_id'))=?
       AND json_extract(f.payload,'$._kaata_dismissed') IS NULL
       AND (?=0 OR f.reason<>'credit_limit_exceeded') ORDER BY f.created_at DESC`,
    relationshipId,
    opts?.currency ?? getLedgerCurrencyCode(),
    getActiveVaultIdSyncMaybe(),
    getAccountIdSync(),
    opts?.excludeCreditRefused ? 1 : 0,
  );
  return rows.map((r) => {
    const p = JSON.parse(r.payload);
    return {
      id: r.id,
      relationship_id: relationshipId,
      type: entryTypeFor(r.role, p.direction),
      amount_afn: fromMinorUnits(wireToMinor(p.amount)),
      currency: r.currency,
      note: p.note ?? null,
      created_at: p.occurred_at_ms ?? r.created_at,
      updated_at: r.created_at,
      deleted_at: null,
      proposed_by_user_id: null,
      accepted_at: null,
      disputed_at: null,
      disputed_reason: null,
      settled_at: null,
    };
  });
}

/** Queue one op. For 'append' the op id IS the entry id (server idempotency). */
export async function enqueueTabOp(op: TabOutboxRow): Promise<void> {
  const db = await getDb();
  const vaultId = op.vault_id ?? getActiveVaultIdSyncMaybe();
  if (!vaultId)
    throw new TabApiError(409, "shared_account_conflict", "A shared action needs its Kaata");
  await db.runAsync(
    `INSERT INTO tab_outbox (id, tab_id, vault_id, op, payload, created_at, attempts, next_at, last_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    op.id,
    op.tab_id,
    vaultId,
    op.op,
    op.payload,
    op.created_at,
    op.attempts,
    op.next_at,
    op.last_error,
  );
}

/**
 * Ops whose backoff has elapsed, oldest first (rowid breaks same-ms ties so
 * an append always precedes the accept that follows it). One tab's, or all.
 */
export async function listDueTabOps(tabId?: string, vaultId?: string): Promise<TabOutboxRow[]> {
  const db = await getDb();
  const now = Date.now();
  return db.getAllAsync<TabOutboxRow>(
    `SELECT o.* FROM tab_outbox o
      WHERE (? IS NULL OR o.tab_id = ?) AND (? IS NULL OR o.vault_id = ?)
        AND (o.next_at IS NULL OR o.next_at <= ?)
        AND NOT EXISTS (
          SELECT 1 FROM tab_outbox older
           WHERE older.tab_id = o.tab_id AND older.vault_id = o.vault_id AND older.rowid < o.rowid AND older.next_at > ?
        )
      ORDER BY o.rowid ASC`,
    tabId ?? null,
    tabId ?? null,
    vaultId ?? null,
    vaultId ?? null,
    now,
    now,
  );
}

/** Tabs with anything queued — including CLOSED links whose close op is still
 *  unsent, which the open-links sweep would otherwise never flush. */
export async function listTabIdsWithQueuedOps(): Promise<
  Array<{ tab_id: string; vault_id: string }>
> {
  const db = await getDb();
  return db.getAllAsync<{ tab_id: string; vault_id: string }>(
    `SELECT DISTINCT tab_id,vault_id FROM tab_outbox`,
  );
}

/** Back online: ops sitting out a backoff (30 s up to 1 h) that was mostly
 *  earned while the network was down get one try now. attempts is kept, so a
 *  real server failure still climbs the ladder. */
export async function makeWaitingTabOpsDueNow(): Promise<void> {
  const db = await getDb();
  await db.runAsync(`UPDATE tab_outbox SET next_at = NULL WHERE next_at > ?`, Date.now());
}

/** Acked (or dropped as a permanent verdict): gone. */
export async function completeTabOp(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(`DELETE FROM tab_outbox WHERE id = ?`, id);
}

/** Retry later: attempts+1, due at now+backoff, reason kept for diagnostics. */
export async function failTabOp(id: string, err: string, backoffMs: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE tab_outbox SET attempts = attempts + 1, next_at = ?, last_error = ? WHERE id = ?`,
    Date.now() + backoffMs,
    clampError(err),
    id,
  );
}

/** Persist a notification action ONCE, even across the Android headless and
 * foreground VMs. The receipt and the outbox row commit together. Do not
 * mutate the cache optimistically: this is an old notification, not an open
 * ledger. The server enforces final decisions and checks expected_rev. */
export async function queueNotificationReview(
  link: TabLink,
  entryId: string,
  rev: number,
  action: "accept" | "dispute",
): Promise<void> {
  const db = await getDb();
  const key = `tab_notification_review:${link.tab_id}:${entryId}:${rev}`;
  await transaction(async () => {
    const claimed = await db.runAsync(
      "INSERT OR IGNORE INTO app_meta (key,value) VALUES (?,?)",
      key,
      String(Date.now()),
    );
    if (!claimed.changes) return;
    await enqueueTabOp({
      id: key,
      tab_id: link.tab_id,
      vault_id: link.vault_id,
      op: action,
      payload: JSON.stringify({ entry_id: entryId, expected_rev: rev, reason: "" }),
      created_at: Date.now(),
      attempts: 0,
      next_at: 0,
      last_error: null,
    });
    // Keep the receipt for 30 days (pushes expire after 24 hours).
    await db.runAsync(
      "DELETE FROM app_meta WHERE key LIKE 'tab_notification_review:%' AND CAST(value AS INTEGER) < ?",
      Date.now() - 30 * 86400_000,
    );
  });
}
