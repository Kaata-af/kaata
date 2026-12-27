// apps/mobile/lib/tabs/types.ts
//
// Mutual tab (Kaata 2.0) — the wire shapes shared with apps/backend/internal/tabs
// and the local cache rows (migration 028). Normative source:
// docs/mutual-tab-design.md §3.4 (wire) and §4.1 (tables). Anything here that
// drifts from those sections is a bug in this file, not in the doc.
//
// Two conventions worth restating because they are the ones people get wrong:
//   - Direction is ABSOLUTE on the wire (D4): `a_to_b` means value moved from
//     party a to party b. Each side derives "I gave" / "I received" from its
//     own role (lib/tabs/direction.ts). Nothing here is "relative to me".
//   - Money on the wire is a decimal STRING in major units (D16); locally it is
//     INTEGER hundredths in tab_entries.amount_minor — unlike entries.amount_afn,
//     which stores major units. lib/tabs/wire.ts converts; never go through a
//     float.

/** Which side of the tab: the creator is `a`, the invitee is `b`. */
export type TabRole = "a" | "b";
export type TabRecordingMode = "review" | "notify" | "notify_one_way";
/** Value moved from X to Y. The target now owes the source more. */
export type TabDirection = "a_to_b" | "b_to_a";
/** Accepted means peer-reviewed. Recorded means saved without peer approval;
 * pending and unsent changes remain separate from either saved balance. */
export type TabEntryStatus = "pending" | "accepted" | "disputed" | "recorded";
/** `opening` is the carried-over balance at link time (D7); `void` is the
 *  visible cancellation row that references the original (D5). */
export type TabEntryKind = "entry" | "opening" | "void";
export type TabRemovalAction = "request" | "approve" | "decline";
export type TabReplacement = {
  amount: string;
  direction: TabDirection;
  occurred_at_ms: number;
  note: string | null;
};
export type TabProposal = {
  request_id: string;
  requested_by: TabRole;
  requester_account_id: string;
  waiting_for: TabRole;
  /** Only set on this phone until a matching server proposal arrives. */
  local_pending?: boolean;
} & (
  | { kind: "correction"; replacement: TabReplacement }
  | { kind: "removal"; replacement: null }
);
/** Never serialized into an append request. Absence means it might already have been sent. */
export type LocalAppend = TabReplacement & {
  id: string;
  receipt_method?: string;
  _local?: { account_id: string; role: TabRole; immutable?: 1; dispatched?: 1; edit?: { request_id: string; previous: TabReplacement } };
};
export type TabProposalOp = {
  entry_id: string;
  account_id: string;
  role: TabRole;
  request_id: string;
  expected_rev: number;
  old_amount?: string;
  dispatched?: 1;
} & (
  | { direct?: undefined; replacement: TabReplacement }
  | { direct: "replace"; replacement: TabReplacement }
  | { direct: "remove"; replacement: null }
);
export type TabDirectChange = {
  action: "replace" | "remove";
  request_id: string;
  replacement: TabReplacement | null;
};
/** A removal proposal never replaces the original tally's review evidence. */
export type TabRemovalState = {
  removal_request_id?: string | null;
  removal_requested_by?: TabRole | null;
  removal_state?: "pending" | "approved" | "declined" | null;
};
/** Server-recorded attribution. Missing values on old records remain unknown. */
export type TabReviewEvidence = {
  author_member_role?: string | null;
  reviewer_account_id?: string | null;
  reviewer_name?: string;
  reviewer_party?: TabRole | null;
  reviewer_member_role?: string | null;
  review_semantics_version?: string | null;
};
type TabEntryEvidence = TabReviewEvidence & TabRemovalState & {
  /** Local outbox metadata only. The saved tally remains authoritative. */
  direct_change?: TabDirectChange;
  proposal?: TabProposal | null;
  replaces_entry_id?: string | null;
  replaced_by_entry_id?: string | null;
};
/** Outbox operations, in the order the server exposes them as routes. */
export type TabOutboxOp = "append" | "accept" | "dispute" | "void" | "label" | "close" | "proposal";

// ---------------------------------------------------------------------------
// Wire (§3.4). All timestamps are epoch ms; all amounts are decimal strings.

export type WireEntry = TabEntryEvidence & {
  receipt_method?: import("../receipt-method").ReceiptMethod | null;
  author_account_id?: string | null;
  author_name?: string;
  id: string;
  seq: number;
  rev: number;
  created_by: TabRole;
  direction: TabDirection;
  amount: string;
  kind: TabEntryKind;
  note: string | null;
  occurred_at_ms: number;
  created_at_ms: number;
  status: TabEntryStatus;
  status_at_ms: number | null;
  dispute_reason: string | null;
  voids_entry_id: string | null;
  voided_by_entry_id: string | null;
};

export type WireParty = {
  /** Authoritative source cutover for this denomination's bound contact. */
  linked_at_ms?: number | null;
  history_order?: string | null;
  account_name?: string;
  /** How this party names ITSELF; shown to the other side. */
  label: string;
  joined_at_ms: number | null;
  /** True once an account is bound to the party (JWT access works). */
  bound: boolean;
  /**
   * The bound account's phone (accounts.phone_e164): E.164, "" when the account
   * has none, absent from servers that predate it. Exposed to the OTHER party
   * exactly like `label`, so the join screen can suggest which contact the
   * invitation came from (lib/tabs/join-plan.ts suggestJoinContact).
   */
  phone?: string;
};

export type WireTab = {
  /** New shared accounts contain independent immutable currency legs. */
  group_id?: string | null;
  recording_mode?: TabRecordingMode;
  recorded_balance?: Record<TabRole, string>;
  confirmed_balance?: Record<TabRole, string>;
  /** Authoritative proof that the invited party has never participated. */
  unjoined_invitation?: boolean;
  /** Sender-side outcome of an account-targeted invitation. */
  invitation_declined_at_ms?: number;
  /** Expiry of the current account-targeted invitation, sender only. */
  invitation_expires_at_ms?: number;
  id: string;
  currency: string;
  rev: number;
  created_at_ms: number;
  closed_at_ms: number | null;
  closed_by: TabRole | null;
  closed_reason?: "account_deleted" | null;
  /** The caller's role, as the server resolved it from the token / JWT. */
  you: TabRole;
  parties: Record<TabRole, WireParty>;
  /** Signed balance from EACH party's view, "0" when settled. */
  balance: Record<TabRole, string>;
  /** Entries by the other party with status 'pending' and not voided. */
  pending_for_you: number;
};

export type OpeningRequest = {
  direction: TabDirection;
  amount: string;
  note: string | null;
  occurred_at_ms: number;
};

export type CreateRequest = {
  recording_mode?: TabRecordingMode;
  expected_previous_tab_id?: string | null;
  expected_previous_rev?: number;
  expected_history_revisions?: Record<string, number>;
  linked_at_ms?: number;
  currency: string;
  label: string;
  vault_id: string | null;
  relationship_id: string | null;
  opening: OpeningRequest | null;
};

export type CreateResponse = {
  tab: WireTab;
  entries: WireEntry[];
  my_token: string;
  invite_token: string;
  invite_url: string;
};

export type JoinRequest = {
  expected_previous_tab_id?: string | null;
  expected_previous_rev?: number;
  expected_history_revisions?: Record<string, number>;
  linked_at_ms?: number;
  label: string;
  vault_id: string | null;
  relationship_id: string | null;
};

export type AppendRequest = {
  receipt_method?: import("../receipt-method").ReceiptMethod;
  id: string;
  direction: TabDirection;
  amount: string;
  note: string | null;
  occurred_at_ms: number;
};

/** D17: the same transfer, as the OTHER party recorded it within ±24 h. */
export type DuplicateHint = { entry_id: string; by: TabRole; at_ms: number };

export type EntryResponse = {
  entries?: WireEntry[];
  entry: WireEntry;
  tab: WireTab;
  duplicate_hint: DuplicateHint | null;
};

export type VoidResponse = { voided: WireEntry; void: WireEntry };

/** One participant ruled off a saved zero-balance chapter; not a payment. */
export type TabSettlement = {
  id: string;
  rev: number;
  through_seq: number;
  settled_at_ms: number;
  created_by: TabRole;
  actor_account_id: string | null;
  actor_name: string;
  actor_member_role: string | null;
  semantics_version: string;
};

export type SettlementResponse = { settlement: TabSettlement; tab: WireTab };

export type TabResponse = {
  tab: WireTab;
  /** Entries with rev > after_rev, ordered by rev ASC. */
  entries: WireEntry[];
  settlements?: TabSettlement[];
  /** True when after_rev was 0/absent: the client may replace its cache. */
  full: boolean;
};

export type WireTabGroup = {
  id: string;
  recording_mode: TabRecordingMode;
  rev: number;
  created_at_ms: number;
  closed_at_ms: number | null;
  closed_by: TabRole | null;
  you: TabRole;
  currencies: string[];
  parties: Record<
    TabRole,
    WireParty & {
      vault_id: string | null;
      relationship_id: string | null;
    }
  >;
};

export type TabGroupResponse = {
  group: WireTabGroup;
  tabs: TabResponse[];
  invite_url?: string;
};

export type GroupCurrencyRequest = Pick<
  CreateRequest,
  | "currency"
  | "opening"
  | "linked_at_ms"
  | "expected_previous_tab_id"
  | "expected_previous_rev"
  | "expected_history_revisions"
>;
export type CreateTabGroupRequest = {
  request_id: string;
  invite_token: string;
  label: string;
  vault_id: string;
  relationship_id: string;
  recording_mode: TabRecordingMode;
  currencies: GroupCurrencyRequest[];
};
export type JoinTabGroupRequest = Omit<
  JoinRequest,
  "expected_previous_tab_id" | "expected_previous_rev" | "expected_history_revisions"
> & {
  token: string;
  currencies: Array<Omit<GroupCurrencyRequest, "opening">>;
};
export type SharedInvitation =
  | ({ kind: "group" } & TabGroupResponse)
  | { kind: "tab"; tab: WireTab; entries: WireEntry[] };

export type MineResponse = {
  groups?: WireTabGroup[];
  tabs: Array<{
    tab: WireTab;
    role: TabRole;
    vault_id: string | null;
    relationship_id: string | null;
    linked_at_ms?: number | null;
  }>;
};

// ---------------------------------------------------------------------------
// Local cache rows (§4.1). Column-for-column with migration 028 in lib/db.ts.

export type TabLink = {
  group_id?: string | null;
  /** Immutable per-link policy. Missing legacy metadata means review. */
  recording_mode?: TabRecordingMode;
  /** Only fresh old-server discovery is unknown; migrated legacy links are review. */
  recording_mode_known?: 0 | 1;
  /** NULL until refreshed from a server that supplies participation metadata. */
  unjoined_invitation?: 0 | 1 | null;
  /** Server-assigned order when this party first bound to its local scope. */
  history_order?: string | null;
  other_account_name?: string;
  tab_id: string;
  vault_id: string;
  relationship_id: string;
  role: TabRole;
  currency: string;
  /** NULL when only JWT-bound (recovered via GET /v1/tabs/mine). */
  party_token: string | null;
  my_label: string;
  other_label: string;
  other_joined_at: number | null;
  invitation_declined_at?: number | null;
  invitation_expires_at?: number | null;
  /** Party a keeps B's link for re-sharing; NULL on party b. */
  invite_url: string | null;
  /** Pull cursor = highest rev applied. */
  rev: number;
  closed_at: number | null;
  closed_reason?: "account_deleted" | null;
  linked_at: number;
  last_synced_at: number | null;
  last_error: string | null;
};

export type TabEntryRow = TabEntryEvidence & {
  proposal_json?: string | null;
  receipt_method?: import("../receipt-method").ReceiptMethod | null;
  author_account_id?: string | null;
  author_name?: string;
  id: string;
  tab_id: string;
  seq: number;
  rev: number;
  created_by: TabRole;
  direction: TabDirection;
  /** Integer hundredths — NOT major units like entries.amount_afn. */
  amount_minor: number;
  kind: TabEntryKind;
  note: string | null;
  occurred_at: number;
  created_at: number;
  status: TabEntryStatus;
  status_at: number | null;
  dispute_reason: string | null;
  voids_entry_id: string | null;
  voided_by_entry_id: string | null;
  /** 1 = optimistic row not yet acked by the server. */
  local_pending: number;
  dispatch_pending?: boolean;
  local_action_pending?: number;
};

export type TabOutboxRow = {
  /** Op id (uuid); for 'append' this IS the entry id (server idempotency key). */
  id: string;
  tab_id: string;
  /** Captured Kaata perspective; switching Kaata cannot change an offline intent. */
  vault_id?: string;
  op: TabOutboxOp;
  /** JSON, shape per op — see lib/tabs/sync.ts performOp. */
  payload: string;
  created_at: number;
  attempts: number;
  next_at: number | null;
  last_error: string | null;
};

/**
 * What EntryRow and the exporters need about a tab row, attached to the
 * mapped `Entry` as `entry.tab`. Absent on ordinary local entries.
 */
export type TabEntryMeta = TabEntryEvidence & {
  /** Local sequence and same-currency history checks, independent of the business date. */
  change_blocked?: "settled_record" | "recorded_history_final";
  /** Relative requester only while there is an unresolved removal proposal. */
  removal_request_by?: "me" | "them";
  recording_mode?: TabRecordingMode;
  recording_mode_known?: 0 | 1;
  /** Local derived carry adjustment for pending totals, never review evidence. */
  pending_balance_adjustment?: number;
  pending_balance_excluded?: boolean;
  author_name?: string;
  author_account_id?: string | null;
  by: "me" | "them";
  status: TabEntryStatus;
  dispute_reason: string | null;
  kind: TabEntryKind;
  /** The original was cancelled by a later void row; render struck. */
  voided: boolean;
  /** Optimistic row the server has not acked yet ("Sending…"). */
  local_pending: boolean;
  dispatch_pending?: boolean;
  other_label: string;
  tab_id?: string;
  created_by?: TabRole;
  /** Server receipt/review timestamps, separate from the user-entered date. */
  recorded_at?: number;
  status_at?: number | null;
  seq?: number;
  rev?: number;
  cancelled_by_name?: string;
  cancelled_by_account_id?: string | null;
  cancelled_by_member_role?: string | null;
  cancelled_at?: number | null;
  cancellation_entry_id?: string | null;
  closed_reason?: "account_deleted" | null;
};

/** Payload of the onTabApplied notifier (lib/tabs/events.ts). */
export type TabAppliedEvent = {
  tabId: string;
  relationshipId: string;
  vaultId: string;
  /** Rows by the OTHER party newly seen (kind != 'void'). */
  newFromThem: number;
  /** MY rows whose status or voided flag changed. */
  statusChangedOnMine: number;
  /** "pull" = server state landed; "local" = this device's own optimistic write. */
  origin: "pull" | "local";
  changes?: Array<{
    entryId: string;
    rev: number;
    kind: "entry_created" | "entry_accepted" | "entry_rejected" | "entry_voided";
  }>;
};
