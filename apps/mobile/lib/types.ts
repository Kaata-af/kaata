// Storage types — match the SQLite schema 1:1.

import type { TabEntryMeta } from "./tabs/types";

export type User = {
  id: string;
  phone_e164: string | null;
  display_name: string;
  is_local_self: number; // 0 or 1
  created_at: number;
  updated_at: number;
  archived_at: number | null;
};

export type ShopProfile = {
  id: number; // always 1
  user_id: string;
  shop_name: string;
  owner_name: string | null;
  created_at: number;
  updated_at: number;
};

// Schema-level relationship context. v1.1 collapses every relationship to
// 'peer' — the column is kept for Phase 2 (e.g. distinguishing business credit
// from personal lending) but the UI is direction-agnostic now.
export type RelationshipContext = "customer" | "supplier" | "peer";

export type Relationship = {
  id: string;
  user_a_id: string;
  user_b_id: string;
  context: RelationshipContext;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
};

// Entry types stay 'debt' / 'payment' in the DB but are no longer user-visible
// labels. They now mean:
//   'debt'    → value flowed from me to them ("I gave"). Balance += amount.
//   'payment' → value flowed from them to me ("I received"). Balance -= amount.
// Same semantic regardless of who's currently ahead.
export type EntryType = "debt" | "payment";

export type Entry = {
  bill_balance?: number;
  receipt_method?: import("./receipt-method").ReceiptMethod | null;
  transfer_id?: string | null;
  hawala_id?: string | null;
  transfer_side?: "from" | "to" | null;
  /** Immutable denomination; old fixtures may omit it, persisted reads resolve it. */
  currency?: string;
  id: string;
  relationship_id: string;
  type: EntryType;
  // Historical name; major units of the vault's currency, up to two decimals.
  // Old 100 remains 100. Arithmetic uses lib/money.ts integer hundredths.
  amount_afn: number;
  note: string | null;
  created_at: number;
  /** Immutable save time used for private settlement chapters. */
  recorded_at_ms?: number;
  updated_at: number;
  current_event_id?: string | null;
  field_hlcs?: string | null;
  deleted_at: number | null;
  // Phase 2 columns — nullable in v1, populated when a customer-side app exists.
  proposed_by_user_id: string | null;
  accepted_at: number | null;
  disputed_at: number | null;
  disputed_reason: string | null;
  settled_at: number | null;
  // Present ONLY on rows of a linked contact's mutual tab (Kaata 2.0,
  // docs/mutual-tab-design.md): who authored it, its accept/dispute status,
  // whether it was voided. lib/tabs/db.ts listTabEntriesAsEntries maps the
  // tab_entries cache into this shape so every screen, bill and export keeps
  // reading Entry[]. Bills skip voided and rejected rows; exports keep them as
  // zero-contribution evidence (lib/export/shared-record.ts isExcludedRecord).
  tab?: TabEntryMeta;
};

// Max characters a tally note can hold. Enforced on input (TextInput maxLength)
// AND defensively re-clamped at save time. The `note` column itself is plain
// TEXT (no DB limit), and the shared-ledger snapshot only caps total bytes
// (128 KiB, see backend handler.go maxPayload) and entry count — so this is the
// single source of truth. Worst case is ~105 KB at the 100-entry (share.ts
// MAX_SHARED_ENTRIES) × 500-char max for 2-byte UTF-8 (Dari/Persian, our users)
// — under the 128 KiB cap with graceful overflow, but raising either this limit
// or MAX_SHARED_ENTRIES must re-check that bound. The row preview clamps to one
// line + tap-to-expand, so length here is free to grow.
export const ENTRY_NOTE_MAX_LENGTH = 500;

// View types — what the rest of the app sees.

// Home-screen tab identifier. Not a property of a person — only a filter
// over net balance signs.
export type Direction = "collect" | "pay";

export type Self = {
  user_id: string;
  name: string;
  kaata_name?: string | null;
  shop_name: string | null;
  phone: string | null;
};

export type Person = {
  id: string; // user_id
  name: string;
  phone: string | null;
  created_at: number;
  archived_at: number | null;
};

// `balance` is signed: positive = they owe me, negative = I owe them, zero = no amount owed.
// Consumers usually display `Math.abs(balance)` and infer direction from the sign.
export type PersonWithBalance = Person & {
  currency?: string;
  /** Independent denominations shown together; never add these balances. */
  currency_balances?: PersonWithBalance[];
  /** View-only whole-customer settlement state retained by currency filtering.
   * A settled denomination alone must not imply every currency is cleared. */
  customer_is_settled?: boolean;
  balance: number;
  /** Derived shared-only amounts; ordinary private tallies are not part of
   * these fields. The headline balance includes confirmed shared records and
   * any private tallies written after the shared period. */
  tab_confirmed_balance?: number;
  tab_recorded_balance?: number;
  tab_pending_balance?: number;
  /** Both parties' unresolved shared tallies, including unsynced reviews.
   * Remains visible after unlinking, even if their net amount is zero. */
  tab_pending_count?: number;
  tab_close_pending?: number;
  last_entry_at: number | null;
  /** Current-book financial totals loaded with the people list in the same
   * SQLite snapshot. Selection sums these integer amounts directly in memory;
   * single-person reads do not need to compute them. */
  selection_totals?: {
    currency?: string;
    debtCount: number;
    creditCount: number;
    debtMinor: number;
    creditMinor: number;
  };
  /**
   * 1 when the account is DELIBERATELY settled: balance is zero and the
   * latest ruled-off line covers every live entry. A balance that merely
   * sums to zero is NOT settled — settling is the user's act, not
   * arithmetic. Home and detail share the same per-currency proof; optional
   * for older cached rows and non-ledger contact fixtures.
   */
  is_settled?: number;
  // Type of the most-recent non-deleted entry (the one with max created_at).
  // Used ONLY to decide which tab a SETTLED (balance === 0) person stays on:
  // with the balance exactly 0, the latest entry is necessarily the one that
  // zeroed it, so the side they were on before is the OPPOSITE of that entry's
  // effect — a 'payment' (I received) cleared a debt they owed me (collect
  // side); a 'debt' (I gave) cleared what I owed them (pay side). null when the
  // person has no entries. Optional because single-person queries (getPerson)
  // don't select it; the home split (selectAllPeopleRaw) does.
  last_entry_type?: EntryType | null;
  // Mutual tab (Kaata 2.0). tab_id is set once the contact has EVER been
  // linked — open or closed — and then `balance` is the acknowledged shared
  // balance plus any local tallies written after the latest link. A later
  // opening absorbs older shared history only when acknowledged; pending or
  // rejected replacements cannot erase an older accepted debt. Pre-link rows are
  // carried by the tab's opening entry and stay excluded forever, or closing
  // the tab would double-count them). tab_closed_at is null while the tab is
  // live and is the only thing that distinguishes "shared account" from
  // retained shared history; tab_pending (the other party's tallies awaiting
  // my accept/dispute — the home badge) remains visible after closing.
  // tab_other_joined = 1 after the counterparty explicitly joins; previewing
  // an invitation or reviewing a tally does not establish this state.
  tab_id: string | null;
  tab_closed_at: number | null;
  tab_account_name?: string | null;
  tab_pending: number;
  tab_other_joined: 0 | 1;
  tab_invitation_declined_at?: number | null;
  tab_invitation_expires_at?: number | null;
  // 1 while a link found by discovery (a restore, a second phone) has never
  // been pulled: its balance is not known yet, and showing the bare post-link
  // local sum (usually 0) as the shared balance would be false (audit #8).
  tab_unsynced?: 0 | 1;
};

export type CreatePersonResult =
  | { ok: true; id: string }
  | { ok: false; error: "phone_invalid" }
  // The entered number is the shopkeeper's own (the local-self). One phone =
  // one actor; you can't be your own counterparty. Distinct from phone_conflict
  // (a duplicate *contact*) so the UI can say "that's your own number".
  | { ok: false; error: "phone_is_self" }
  | { ok: false; error: "phone_conflict"; existing: { id: string; name: string } };

export type UpdatePersonResult =
  | { ok: true }
  | { ok: false; error: "phone_invalid" }
  | { ok: false; error: "phone_is_self" }
  | { ok: false; error: "phone_conflict"; existing: { id: string; name: string } };

// The announced-release block, named so the channel-aware update routing
// (lib/update-url.ts) can type against it. NOTE on play_store_url: it is
// semantically "the platform's STORE LISTING" — the Play page on android
// release rows, the App Store page on ios rows (historical column name kept
// because shipped clients already read it as their store fallback).
export type AppMetaUpdate = {
  version: string;
  apk_url: string | null;
  play_store_url: string | null;
  release_notes: string | null;
};

export type CheckInResponse = {
  server_time: string;
  latest_version: string;
  force_update: boolean;
  update: AppMetaUpdate | null;
  announcement: {
    id: number;
    title: string;
    body: string;
    cta_label: string | null;
    cta_url: string | null;
  } | null;
  // When set (string, including ""), mobile persists to `app_meta.backend_url_override`
  // and uses it for the next check-in. Empty string clears any prior override
  // (return to env default). Omitted/null leaves the current setting alone.
  migrate_to_backend_url?: string | null;
  // #43 P2 REMOTE kill-switch for killed-app background mesh sync. Default ABSENT
  // => OFF (so the live fleet sees zero change until the backend flips it for a
  // cohort; a bad rollout is reverted server-side with no APK push). When present,
  // mobile persists to `app_meta.bg_mesh_enabled` AND mirrors it to native
  // SharedPrefs (KaataBgMeshGate) so the background entry can read it post-kill.
  // Like force_update, treat with a fail-closed bias. Omitted/null = leave as-is.
  bg_mesh_enabled?: boolean | null;
  // #43 P2 cutover flag (default ABSENT => OFF): when true the background path
  // runs the NATIVE MeshEngine (resident JVM, Briar-model) instead of the
  // headless-JS window. Mirrored to native (KaataBgMeshGate.native_engine_enabled)
  // + the device seed is injected so the engine can sign post-kill. Staged
  // per-cohort from the backend; omitted/null = leave as-is.
  native_engine_enabled?: boolean | null;
  // Rolling JWT refresh. Backend returns this when an authenticated check-in
  // arrives with a session token older than RefreshIfOlderThan (7 days). The
  // mobile client overwrites SecureStore[kaata.session.jwt] silently — no UI
  // surface. Absent for anonymous check-ins and for tokens still within the
  // freshness window.
  session_jwt_refresh?: string | null;

  // Mesh: incremental revocation list since the client's
  // `last_revocation_seen_at_ms`. The backend re-sources this from
  // membership events (M4). Mobile UPSERTs into revocation_list and bumps
  // the high-water mark.
  revocations?: Array<{
    vault_id: string;
    device_id: string;
    revoked_at_ms: number;
  }> | null;

  // Mesh: pinned server witness signing key(s). When configured
  // server-side, present on EVERY response so first-sight pinning +
  // rotation handoff both ride this channel.
  mesh_server_pubkeys?: {
    primary: string;
    rotation?: string | null;
  } | null;
};
