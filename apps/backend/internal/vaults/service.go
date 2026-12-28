package vaults

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/admininvite"
	"github.com/matee/kaata-backend/internal/connectionnotice"
	"github.com/matee/kaata-backend/internal/ownership"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

// ErrVaultCollision means the requested vault_id already exists owned by
// a different account. Handler maps this to HTTP 409.
var ErrVaultCollision = errors.New("vault_id collides with vault owned by a different account")

type Service struct {
	pool            *pgxpool.Pool
	ownershipSigner ed25519.PrivateKey
	// invalidator purges the sync package's coarse push-gate membership
	// cache (membershipCacheTTL = 60s) whenever a REST endpoint mutates
	// vault_members / archived_at. Optional — nil (tests, partial wiring)
	// just means the cache ages out on its own, the pre-fix behavior.
	invalidator MembershipInvalidator
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
}

// MembershipInvalidator is satisfied by *sync.Service (its
// InvalidateMembership method has this exact signature), so main.go can
// wire the sync service in directly without an adapter. Declared here to
// avoid a vaults→sync import cycle.
type MembershipInvalidator interface {
	InvalidateMembership(vaultID, accountID string)
}

// SetMembershipInvalidator wires the sync membership cache purge. Called
// once from main.go after both services exist.
func (s *Service) SetMembershipInvalidator(inv MembershipInvalidator) {
	s.invalidator = inv
}

// invalidateMembership fans a cache purge out to each affected account.
// Nil-safe (no-op without a wired invalidator). Callers MUST invoke this
// only AFTER a successful commit — purging earlier lets a concurrent
// request re-cache the pre-commit membership state for another 60s.
func (s *Service) invalidateMembership(vaultID string, accountIDs ...string) {
	if s.invalidator == nil {
		return
	}
	for _, accountID := range accountIDs {
		if accountID != "" {
			s.invalidator.InvalidateMembership(vaultID, accountID)
		}
	}
}

// CreateInput is what the handler passes in after JSON decoding.
//
// VaultID is CLIENT-MINTED. Mobile already has events in event_log
// referencing this UUID, so we accept and reuse rather than mint
// a server one.
type CreateInput struct {
	AccountID   string
	VaultID     string
	Name        string
	Currency    string
	CreatedAtMS int64
	// VaultTrustAnchorPubkey — Phase 7 local-CA. 32 raw bytes of an
	// Ed25519 public key, or nil for a server-anchored vault. Persisted
	// verbatim to vaults.vault_trust_anchor_pubkey. Phase 7+ clients
	// always send a value; Phase 5/6 clients omit it (the column stays
	// NULL).
	//
	// Write-once, not writable-twice: nothing rotates a stored anchor —
	// no PATCH /v1/vaults path mutates the column, and Create's ON
	// CONFLICT only ever fills a NULL one, for the owner (see the long
	// comment on the statement). Rotating a real trust anchor still
	// requires creating a new vault and re-importing events (deferred —
	// see backlog "trust anchor rotation").
	VaultTrustAnchorPubkey []byte
}

type CreateResult struct {
	VaultID              string `json:"vault_id"`
	LegacyCurrency       string `json:"legacy_currency"`
	DefaultEntryCurrency string `json:"default_entry_currency"`
}

// Create registers a client-minted vault server-side and seeds the
// owner row in vault_members.
//
// Idempotent retries: calling Create twice with the same (account_id,
// vault_id) is safe.
func (s *Service) Create(ctx context.Context, in CreateInput) (CreateResult, error) {
	if in.AccountID == "" {
		return CreateResult{}, errors.New("account_id is required")
	}
	if in.VaultID == "" {
		return CreateResult{}, errors.New("vault_id is required")
	}
	if in.Name == "" {
		return CreateResult{}, errors.New("name is required")
	}
	currency := in.Currency
	if currency == "" {
		currency = "AFN"
	}

	createdAt := time.Now()
	if in.CreatedAtMS > 0 {
		t := time.UnixMilli(in.CreatedAtMS)
		// Accept a client-stamped created_at as long as it's within a
		// sane window: not more than 5 minutes in the future (clock
		// skew tolerance) and not older than a year (junk data /
		// year-1970 sentinels). Outside the window, fall back to NOW.
		now := time.Now()
		lower := now.Add(-365 * 24 * time.Hour)
		upper := now.Add(5 * time.Minute)
		if t.After(lower) && t.Before(upper) {
			createdAt = t
		}
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return CreateResult{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, in.AccountID); err != nil {
		return CreateResult{}, err
	}

	// Phase 7: include vault_trust_anchor_pubkey ($6). pgx encodes a nil
	// []byte as SQL NULL and a non-nil []byte as BYTEA, matching the
	// CHECK constraint (NULL or exactly 32 bytes) and our two semantic
	// modes.
	//
	// ON CONFLICT is a ONE-WAY NULL→value fill, not a rewrite. An existing
	// anchor is still never touched — the owner's first write is
	// authoritative and a later retry from a different device must never
	// silently rotate it — but a row that has NO anchor yet is exactly the
	// vault the sign-in pending-registration path used to create (it carried
	// no anchor field until 2026-09), and such a row disables the whole M2
	// membership-chain path server-side, so a joiner's own admission is
	// refused forever by the legacy owner-only role matrix. Letting the
	// OWNER fill it by re-POSTing is how those vaults heal.
	//
	// The fill is gated on `vaults.owner_account_id = EXCLUDED.owner_account_id`
	// INSIDE the statement, not on the collision check below: that check runs
	// after the UPDATE has already been applied, so without the in-SQL gate a
	// stranger who guessed a vault UUID could stamp an anchor onto someone
	// else's anchor-less vault before being rejected.
	var existingOwner, legacyCurrency, defaultEntryCurrency string
	err = tx.QueryRow(ctx, `
		INSERT INTO vaults (vault_id, owner_account_id, name, currency, vault_epoch, created_at, vault_trust_anchor_pubkey)
		VALUES ($1::uuid, $2::uuid, $3, $4, 0, $5, $6)
		ON CONFLICT (vault_id) DO UPDATE
		SET vault_trust_anchor_pubkey = CASE
			WHEN vaults.vault_trust_anchor_pubkey IS NULL
			 AND vaults.owner_account_id = EXCLUDED.owner_account_id
			 AND EXCLUDED.vault_trust_anchor_pubkey IS NOT NULL
			THEN EXCLUDED.vault_trust_anchor_pubkey
			ELSE vaults.vault_trust_anchor_pubkey
		END
		RETURNING owner_account_id::text, legacy_currency, default_entry_currency
	`, in.VaultID, in.AccountID, in.Name, currency, createdAt, in.VaultTrustAnchorPubkey).Scan(&existingOwner, &legacyCurrency, &defaultEntryCurrency)
	if err != nil {
		return CreateResult{}, fmt.Errorf("insert vault: %w", err)
	}
	if existingOwner != in.AccountID {
		return CreateResult{}, ErrVaultCollision
	}

	// Seed owner membership row. Idempotent via partial unique index.
	// SEC FIX 4: stamp last_change_hlc_ms at birth — the chain fold's
	// arbitration guard treats NULL as -infinity, so an unstamped row could
	// be clobbered by a stale chain member_removed at ANY older HLC.
	if _, err := tx.Exec(ctx, `
		INSERT INTO vault_members (
			vault_id, account_id, role, invited_at, accepted_at, invited_by,
			last_change_hlc_ms
		)
		SELECT $1::uuid, $2::uuid, 'owner', NOW(), NOW(), $2::uuid, $3
		WHERE NOT EXISTS (
			SELECT 1 FROM vault_members
			 WHERE vault_id = $1::uuid AND account_id = $2::uuid
			   AND revoked_at IS NULL
		)
	`, in.VaultID, in.AccountID, nowMS()); err != nil {
		return CreateResult{}, fmt.Errorf("insert vault membership: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return CreateResult{}, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(in.VaultID, in.AccountID)
	return CreateResult{VaultID: in.VaultID, LegacyCurrency: legacyCurrency, DefaultEntryCurrency: defaultEntryCurrency}, nil
}

// ===========================================================================
// Phase 4 — full vault management surface (MVP).
//
// Discipline used everywhere below:
//   1. Read-committed tx
//   2. Lock referenced accounts before vault/member rows, checking that the
//      caller has not requested deletion; then lock the vault before members.
//   3. Mutate vaults / vault_members.
//   4. Bump vaults.vault_epoch by 1 (every membership / settings / archive
//      change).
//   5. Append a row to vault_audit_log.
//   6. Commit.
//
// ACL philosophy: these endpoints judge CURRENT role only — by definition
// you're calling them right now, not replaying an 8h-old batch. The
// lawful-at-HLC rule lives in the sync package.
// ===========================================================================

// M4 (docs/m4-retire-vmc.md): the legacy MeshRevoker hook — which stamped
// revoked_at on the retired vault_credentials_issued ledger inside Leave /
// SetMemberRole / RevokeMember / TransferOwnership — is gone. Mesh revocation
// is now re-sourced from the membership-removal signal these same endpoints
// already write (vault_members.revoked_at) plus the chain's
// vault_devices.removed_at_ms fold; see mesh.GetRevocationsForVault. The
// endpoints below no longer need a separate per-account credential sweep.

// Phase 4 typed errors. Handler maps each to a specific HTTP status.
var (
	ErrNotFound              = errors.New("vault not found")
	ErrNotMember             = errors.New("caller is not a member of this vault")
	ErrNotOwner              = errors.New("owner role required")
	ErrLastOwner             = errors.New("cannot remove the last owner — transfer ownership first")
	ErrTargetNotMember       = errors.New("target account is not a member of this vault")
	ErrSelfTransfer          = errors.New("cannot transfer ownership to yourself")
	ErrAlreadyArchived       = errors.New("vault is already archived")
	ErrInvalidRole           = errors.New("invalid role for this operation")
	ErrInvalidDemote         = errors.New("demote_self_to must be one of editor, leave")
	ErrInvalidEmail          = errors.New("invite_email is required and must contain '@'")
	ErrInvitePending         = errors.New("a pending invitation for this email already exists")
	ErrInviteNotFound        = errors.New("invite not found, already accepted, revoked, or expired")
	ErrInviteRateLimited     = errors.New("too many accept attempts in the last hour")
	ErrInviteAutoRevoked     = errors.New("invite auto-revoked after too many attempts")
	ErrInviteEmailMismatch   = errors.New("email does not match invitation")
	ErrTooManyPendingInvites = errors.New("too many pending invites for this vault")
	// Phase 4.1: unarchive + archive-purge error sentinels.
	ErrVaultPurged = errors.New("vault was permanently purged after the 30-day archive grace — cannot recover")
	ErrNotArchived = errors.New("vault is not archived")
)

const (
	inviteTTL = 7 * 24 * time.Hour
	// inviteSoftCap: caller is rate-limited (429 + ErrInviteRateLimited)
	// once cumulative attempts on the same token reach this threshold.
	// Renamed from inviteAttemptsPerHour — see the long comment in
	// AcceptInvite about why we no longer pretend this is per-hour.
	inviteSoftCap            = 5
	inviteLifetimeAttemptCap = 20
	inviteTokenBytes         = 32
	// maxPendingLinkInvites caps un-accepted, un-expired LINK invites per
	// vault. Email invites are already deduped by the unique (vault, email)
	// index; link invites have no such key, so without a cap a compromised
	// long-lived owner session could accumulate unbounded claimable links.
	maxPendingLinkInvites = 20
)

// VaultListing is the shape returned by GET /v1/vaults.
type VaultListing struct {
	RialVersion           int64 `json:"rial_version,omitempty"`
	hasInventorySizes     bool
	lastWeb               bool                       // Caller-only flag projected onto the list response.
	CanAccessTransactions bool                       `json:"can_access_transactions"`
	InventoryAccess       rolepolicy.InventoryAccess `json:"inventory_access"`
	WorkspaceProduct      string                     `json:"workspace_product,omitempty"`
	Visibility            rolepolicy.Visibility      `json:"visibility"`
	LimitedAccessActive   bool                       `json:"limited_access_active"`
	VaultID               string                     `json:"vault_id"`
	Name                  string                     `json:"name"`
	Currency              string                     `json:"currency,omitempty"`
	LegacyCurrency        string                     `json:"legacy_currency"`
	DefaultEntryCurrency  string                     `json:"default_entry_currency"`
	Role                  string                     `json:"role"`
	MembersCount          int                        `json:"members_count"`
	CreatedAtMS           int64                      `json:"created_at_ms"`
	ArchivedAtMS          *int64                     `json:"archived_at_ms,omitempty"`
	VaultEpoch            int64                      `json:"vault_epoch"`
	// VaultTrustAnchorPubkey — Phase 7 local-CA mesh trust anchor.
	//
	// base64-encoded 32-byte Ed25519 pubkey when the vault is locally
	// anchored, omitted entirely (omitempty + nil pointer) when the
	// vault is server-anchored. Mobile clients writing this column
	// into their local vaults table use it as the verifier key for
	// mesh handshake VMCs (see vmc.verifyVMC).
	//
	// *string instead of string + omitempty so the wire payload
	// distinguishes "field present, empty value" (impossible — the
	// 32-byte check rejects that) from "field absent" (server-anchored
	// vault, Phase 5 vault, or pre-migration row).
	VaultTrustAnchorPubkey *string `json:"vault_trust_anchor_pubkey,omitempty"`
	// Members — active members with display names, so clients can render
	// real names instead of role labels. The membership chain deliberately
	// carries no names (events are signed + immutable; a name is mutable
	// profile data), so the listing is the name channel: the explicit Kaata
	// display name takes precedence over the provider name, with the latest
	// check-in self_name as fallback when neither account name is available.
	// Verified account emails are visible only to active, accepted members of
	// the same vault. Pending invites and revoked members are not profiles.
	Members         []VaultMember     `json:"members"`
	SentInvitations *[]SentInvitation `json:"sent_invitations,omitempty"`
	// JoinedByInvite lets an already-accepted guest finish witnessed admission
	// after a lost response or missing local journal. It never grants access or
	// substitutes for the signed membership chain; elevated/QR seats omit it.
	JoinedByInvite     bool   `json:"joined_by_invite,omitempty"`
	AdminInviteEventID string `json:"admin_invite_event_id,omitempty"`
}

// VaultMember is one active member row on a VaultListing.
type VaultMember struct {
	// Only owners receive another member's switch state. The effective
	// permission on VaultListing also accounts for visibility restrictions.
	CanAccessTransactions *bool                       `json:"can_access_transactions,omitempty"`
	InventoryAccess       *rolepolicy.InventoryAccess `json:"inventory_access,omitempty"`
	AccountID             string                      `json:"account_id"`
	Role                  string                      `json:"role"`
	Name                  string                      `json:"name,omitempty"`
	PictureURL            string                      `json:"picture_url,omitempty"`
	CustomRoleName        string                      `json:"custom_role_name,omitempty"`
	Email                 string                      `json:"email,omitempty"`
	IsGold                bool                        `json:"is_gold,omitempty"`
}

func (s *Service) List(ctx context.Context, accountID string) ([]VaultListing, error) {
	return s.list(ctx, accountID, "")
}

func (s *Service) list(ctx context.Context, accountID, installID string) ([]VaultListing, error) {
	if accountID == "" {
		return nil, errors.New("account_id is required")
	}
	rows, err := s.pool.Query(ctx, `
		SELECT v.vault_id::text,
		       v.name,
		       COALESCE(v.currency, ''),
		       v.legacy_currency, v.default_entry_currency,
		       vm.role, vm.role='owner' OR vm.can_access_transactions, COALESCE(vm.inventory_access,'legacy'),
		       (SELECT COUNT(*) FROM vault_members vm2
		         WHERE vm2.vault_id = v.vault_id
		           AND vm2.revoked_at IS NULL
		           AND vm2.accepted_at IS NOT NULL) AS members_count,
		       v.created_at,
		       v.archived_at,
		       v.vault_epoch,
		       v.vault_trust_anchor_pubkey,
		       (vm.role IN ('editor','clerk','viewer') OR (vm.role='manager' AND vm.admin_invite_event_id IS NOT NULL))
		       AND vm.invited_by IS NOT NULL AND vm.invited_by <> vm.account_id
		       AND (vm.invite_token_hash IS NOT NULL OR
		            (vm.invite_request_id IS NOT NULL AND vm.invite_account_id = vm.account_id)),
		       COALESCE(vm.admin_invite_event_id::text,''),
		       COALESCE(cr.own_entries_only,false), COALESCE(cr.hide_totals,false), COALESCE(cr.hide_members,false),
		       EXISTS (SELECT 1 FROM vault_members other JOIN vault_custom_roles roles
		         ON roles.id=COALESCE(other.custom_role_id,other.invite_custom_role_id)
		         WHERE other.vault_id=v.vault_id AND other.revoked_at IS NULL
		         AND (other.accepted_at IS NOT NULL OR other.invite_expires_at>NOW())
		         AND (roles.own_entries_only OR roles.hide_totals OR roles.hide_members)),
		       EXISTS(SELECT 1 FROM inventory_records sized WHERE sized.vault_id=v.vault_id AND sized.is_current
		              AND sized.kind='product' AND sized.data ? 'sizes'),
		       COALESCE((SELECT MAX(seq) FROM rial_switches WHERE vault_id=v.vault_id),0), web.membership_id IS NOT NULL,
		       `+workspaceProductSQL+`
		  FROM vaults v
		  JOIN vault_members vm ON vm.vault_id = v.vault_id
		  LEFT JOIN vault_custom_roles cr ON cr.id=vm.custom_role_id
		  LEFT JOIN account_web_vaults web ON web.account_id=vm.account_id AND web.membership_id=vm.id
		 WHERE vm.account_id = $1::uuid
		   AND vm.revoked_at IS NULL
		   AND vm.accepted_at IS NOT NULL
		 ORDER BY v.archived_at NULLS FIRST, v.created_at DESC
	`, accountID, installID)
	if err != nil {
		return nil, fmt.Errorf("list vaults: %w", err)
	}
	defer rows.Close()

	out := make([]VaultListing, 0, 4)
	for rows.Next() {
		var (
			vl             VaultListing
			createdAt      time.Time
			archivedAt     *time.Time
			trustAnchorRaw []byte // nil for server-anchored vaults
		)
		if err := rows.Scan(
			&vl.VaultID, &vl.Name, &vl.Currency, &vl.LegacyCurrency, &vl.DefaultEntryCurrency, &vl.Role, &vl.CanAccessTransactions, &vl.InventoryAccess,
			&vl.MembersCount, &createdAt, &archivedAt, &vl.VaultEpoch,
			&trustAnchorRaw, &vl.JoinedByInvite, &vl.AdminInviteEventID,
			&vl.Visibility.OwnEntriesOnly, &vl.Visibility.HideTotals, &vl.Visibility.HideMembers, &vl.LimitedAccessActive,
			&vl.hasInventorySizes, &vl.RialVersion, &vl.lastWeb, &vl.WorkspaceProduct,
		); err != nil {
			return nil, fmt.Errorf("scan vault row: %w", err)
		}
		vl.CreatedAtMS = createdAt.UnixMilli()
		vl.CanAccessTransactions = vl.CanAccessTransactions && archivedAt == nil && !vl.Visibility.Limited()
		vl.InventoryAccess = rolepolicy.InventoryAccessForRole(vl.Role, vl.InventoryAccess)
		if vl.Visibility.Limited() || archivedAt != nil {
			vl.InventoryAccess = rolepolicy.InventoryHidden
		}
		if vl.Visibility.HideMembers {
			vl.MembersCount = 1
		}
		if archivedAt != nil {
			ms := archivedAt.UnixMilli()
			vl.ArchivedAtMS = &ms
		}
		// Phase 7: surface the trust anchor when populated. Mobile and
		// server both use std base64 (44 chars, no padding stripped) so
		// the same decoder serves both directions.
		if len(trustAnchorRaw) == 32 && !vl.Visibility.Limited() {
			encoded := base64.StdEncoding.EncodeToString(trustAnchorRaw)
			vl.VaultTrustAnchorPubkey = &encoded
		}
		out = append(out, vl)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate vault rows: %w", err)
	}
	if err := s.attachMembers(ctx, accountID, out); err != nil {
		return nil, err
	}
	if err := s.attachSentInvitations(ctx, accountID, out); err != nil {
		return nil, err
	}
	return out, nil
}

// attachMembers fills VaultListing.Members for every listed vault in one
// batch query. Recheck the caller's membership in this query too: a concurrent
// revocation between the vault listing and profile query must not reveal emails.
func (s *Service) attachMembers(ctx context.Context, accountID string, listings []VaultListing) error {
	if len(listings) == 0 {
		return nil
	}
	ids := make([]string, len(listings))
	selfOnly := make(map[string]bool)
	for i := range listings {
		ids[i] = listings[i].VaultID
		selfOnly[ids[i]] = listings[i].Visibility.HideMembers
	}
	rows, err := s.pool.Query(ctx, `
		SELECT vm.vault_id::text,
		       vm.account_id::text,
		       vm.role,
		       CASE WHEN caller.role='owner' THEN vm.role='owner' OR vm.can_access_transactions END,
		       CASE WHEN caller.role='owner' THEN COALESCE(vm.inventory_access,'legacy') END,
		       -- An explicit Kaata display name, else the name the member uses
		       -- in Kaata on their latest phone, and only then the Google/Apple
		       -- profile name. The provider name used to outrank the phone's,
		       -- so names chosen (or changed) in Kaata never showed.
		       COALESCE(NULLIF(a.display_name, ''), i.self_name, NULLIF(a.name, ''), '') AS name,
		       CASE WHEN a.email_verified THEN COALESCE(a.email, '') ELSE '' END AS email,
		       COALESCE(a.picture_url,''), CASE WHEN caller.role='owner' THEN COALESCE(assigned.name,'') ELSE '' END,
		       a.pending_delete_at IS NULL AND EXISTS(SELECT 1 FROM active_kaata_pro WHERE account_id=a.id)
		  FROM vault_members vm
		  LEFT JOIN vault_custom_roles assigned ON assigned.id=vm.custom_role_id
		  JOIN accounts a ON a.id = vm.account_id
		  JOIN vault_members caller ON caller.vault_id = vm.vault_id AND caller.account_id = $2::uuid
		    AND caller.revoked_at IS NULL AND caller.accepted_at IS NOT NULL
		  LEFT JOIN vault_custom_roles cr ON cr.id=caller.custom_role_id
		  LEFT JOIN LATERAL (
		        SELECT self_name FROM installs
		         WHERE account_id = vm.account_id
		           AND self_name IS NOT NULL AND self_name <> ''
		         ORDER BY last_seen_at DESC
		         LIMIT 1
		  ) i ON TRUE
		 WHERE vm.vault_id = ANY($1::uuid[])
		   AND vm.revoked_at IS NULL
		   AND vm.accepted_at IS NOT NULL
		   AND a.disabled_at IS NULL
		   AND (vm.account_id=caller.account_id OR NOT COALESCE(cr.hide_members,false))
		 ORDER BY vm.vault_id, vm.accepted_at
	`, ids, accountID)
	if err != nil {
		return fmt.Errorf("list vault members: %w", err)
	}
	defer rows.Close()

	byVault := make(map[string][]VaultMember, len(listings))
	for rows.Next() {
		var vaultID string
		var m VaultMember
		if err := rows.Scan(&vaultID, &m.AccountID, &m.Role, &m.CanAccessTransactions, &m.InventoryAccess, &m.Name, &m.Email, &m.PictureURL, &m.CustomRoleName, &m.IsGold); err != nil {
			return fmt.Errorf("scan vault member row: %w", err)
		}
		if m.InventoryAccess != nil {
			*m.InventoryAccess = rolepolicy.InventoryAccessForRole(m.Role, *m.InventoryAccess)
		}
		// Honor both reads if an owner changes the role between queries.
		if !selfOnly[vaultID] || m.AccountID == accountID {
			byVault[vaultID] = append(byVault[vaultID], m)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate vault member rows: %w", err)
	}
	for i := range listings {
		listings[i].Members = byVault[listings[i].VaultID]
		if listings[i].Members == nil {
			listings[i].Members = []VaultMember{}
		}
	}
	return nil
}

// UpdateInput carries the optional fields PATCH /v1/vaults/:vault_id can
// touch. Pointer fields distinguish "not present in body" from "present
// and empty".
type UpdateInput struct {
	AccountID string
	VaultID   string
	Name      *string
	Currency  *string
}

type UpdateResult struct {
	VaultID    string `json:"vault_id"`
	Name       string `json:"name"`
	Currency   string `json:"currency,omitempty"`
	VaultEpoch int64  `json:"vault_epoch"`
}

func (s *Service) Update(ctx context.Context, in UpdateInput) (UpdateResult, error) {
	if in.AccountID == "" || in.VaultID == "" {
		return UpdateResult{}, errors.New("account_id and vault_id are required")
	}
	if in.Name == nil && in.Currency == nil {
		return UpdateResult{}, errors.New("at least one of name or currency is required")
	}
	if in.Name != nil && *in.Name == "" {
		return UpdateResult{}, errors.New("name cannot be empty")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return UpdateResult{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, in.AccountID); err != nil {
		return UpdateResult{}, err
	}

	callerRole, err := requireOwnerOrManager(ctx, tx, in.VaultID, in.AccountID, rolepolicy.VaultSettings)
	if err != nil {
		return UpdateResult{}, err
	}
	if callerRole != "owner" {
		var archived bool
		if err := tx.QueryRow(ctx, `SELECT archived_at IS NOT NULL FROM vaults WHERE vault_id=$1::uuid`, in.VaultID).Scan(&archived); err != nil {
			return UpdateResult{}, fmt.Errorf("read archive state: %w", err)
		}
		if archived {
			return UpdateResult{}, ErrAlreadyArchived
		}
	}

	var oldName, oldCurrency string
	if err := tx.QueryRow(ctx, `
		SELECT name, COALESCE(currency, '')
		  FROM vaults WHERE vault_id = $1::uuid
	`, in.VaultID).Scan(&oldName, &oldCurrency); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UpdateResult{}, ErrNotFound
		}
		return UpdateResult{}, fmt.Errorf("read vault: %w", err)
	}

	newName := oldName
	if in.Name != nil {
		newName = *in.Name
	}
	newCurrency := oldCurrency
	if in.Currency != nil {
		newCurrency = *in.Currency
	}

	var newEpoch int64
	if err := tx.QueryRow(ctx, `
		UPDATE vaults
		   SET name = $2, currency = $3, vault_epoch = vault_epoch + 1
		 WHERE vault_id = $1::uuid
		RETURNING vault_epoch
	`, in.VaultID, newName, newCurrency).Scan(&newEpoch); err != nil {
		return UpdateResult{}, fmt.Errorf("update vault: %w", err)
	}

	diff := map[string]any{}
	if in.Name != nil && *in.Name != oldName {
		diff["name"] = map[string]string{"from": oldName, "to": *in.Name}
	}
	if in.Currency != nil && *in.Currency != oldCurrency {
		diff["currency"] = map[string]string{"from": oldCurrency, "to": *in.Currency}
	}
	if _, err := writeAudit(ctx, tx, in.VaultID, &in.AccountID, "vault_settings_updated", nil, diff); err != nil {
		return UpdateResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return UpdateResult{}, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(in.VaultID, in.AccountID)
	return UpdateResult{
		VaultID:    in.VaultID,
		Name:       newName,
		Currency:   newCurrency,
		VaultEpoch: newEpoch,
	}, nil
}

// Archive soft-deletes a vault. Single-owner: immediate; multi-owner:
// requires unanimous concurrence (initiator + every other owner). Same
// owner calling again is a no-op.
type ArchiveResult struct {
	Status               string `json:"status"`
	VaultID              string `json:"vault_id"`
	VaultEpoch           int64  `json:"vault_epoch"`
	PendingConcurrences  int    `json:"pending_concurrences,omitempty"`
	RequiredConcurrences int    `json:"required_concurrences,omitempty"`
}

func (s *Service) Archive(ctx context.Context, vaultID, accountID string) (ArchiveResult, error) {
	if accountID == "" || vaultID == "" {
		return ArchiveResult{}, errors.New("account_id and vault_id are required")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return ArchiveResult{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, accountID); err != nil {
		return ArchiveResult{}, err
	}

	if err := requireOwner(ctx, tx, vaultID, accountID); err != nil {
		return ArchiveResult{}, err
	}

	var archivedAt *time.Time
	if err := tx.QueryRow(ctx, `
		SELECT archived_at FROM vaults WHERE vault_id = $1::uuid FOR UPDATE
	`, vaultID).Scan(&archivedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ArchiveResult{}, ErrNotFound
		}
		return ArchiveResult{}, fmt.Errorf("read vault: %w", err)
	}
	if archivedAt != nil {
		return ArchiveResult{}, ErrAlreadyArchived
	}

	ownerCount, err := countActiveOwners(ctx, tx, vaultID)
	if err != nil {
		return ArchiveResult{}, err
	}

	if ownerCount == 1 {
		var newEpoch int64
		if err := tx.QueryRow(ctx, `
			UPDATE vaults
			   SET archived_at = NOW(),
			       vault_epoch = vault_epoch + 1
			 WHERE vault_id = $1::uuid
			RETURNING vault_epoch
		`, vaultID).Scan(&newEpoch); err != nil {
			return ArchiveResult{}, fmt.Errorf("archive vault: %w", err)
		}
		if _, err := writeAudit(ctx, tx, vaultID, &accountID, "vault_archived", nil, map[string]any{
			"mode": "single_owner",
		}); err != nil {
			return ArchiveResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return ArchiveResult{}, fmt.Errorf("commit tx: %w", err)
		}
		s.invalidateMembership(vaultID, accountID)
		return ArchiveResult{Status: "archived", VaultID: vaultID, VaultEpoch: newEpoch}, nil
	}

	// Multi-owner: record this owner's concurrence and check if everyone has voted.
	if _, err := writeAudit(ctx, tx, vaultID, &accountID, "archive_concurred", nil, nil); err != nil {
		return ArchiveResult{}, err
	}

	concur, err := countArchiveConcurrences(ctx, tx, vaultID)
	if err != nil {
		return ArchiveResult{}, err
	}

	if concur >= ownerCount {
		var newEpoch int64
		if err := tx.QueryRow(ctx, `
			UPDATE vaults
			   SET archived_at = NOW(), vault_epoch = vault_epoch + 1
			 WHERE vault_id = $1::uuid
			RETURNING vault_epoch
		`, vaultID).Scan(&newEpoch); err != nil {
			return ArchiveResult{}, fmt.Errorf("finalize archive: %w", err)
		}
		if _, err := writeAudit(ctx, tx, vaultID, &accountID, "vault_archived", nil, map[string]any{
			"mode": "multi_owner", "concurrences": concur,
		}); err != nil {
			return ArchiveResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return ArchiveResult{}, fmt.Errorf("commit tx: %w", err)
		}
		s.invalidateMembership(vaultID, accountID)
		return ArchiveResult{Status: "archived", VaultID: vaultID, VaultEpoch: newEpoch}, nil
	}

	var newEpoch int64
	if err := tx.QueryRow(ctx, `
		UPDATE vaults SET vault_epoch = vault_epoch + 1
		 WHERE vault_id = $1::uuid RETURNING vault_epoch
	`, vaultID).Scan(&newEpoch); err != nil {
		return ArchiveResult{}, fmt.Errorf("bump epoch: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return ArchiveResult{}, fmt.Errorf("commit tx: %w", err)
	}
	return ArchiveResult{
		Status: "pending", VaultID: vaultID, VaultEpoch: newEpoch,
		PendingConcurrences: concur, RequiredConcurrences: ownerCount,
	}, nil
}

// Unarchive lifts an archive within the 30-day grace window. Owner-only.
//
// Refuses with:
//   - ErrNotFound       — vault doesn't exist
//   - ErrNotOwner       — caller is not an owner
//   - ErrNotArchived    — vault is not currently archived (idempotency floor)
//   - ErrVaultPurged    — past the 30-day grace; events + snapshots are gone
//
// On success: clears archived_at, bumps vault_epoch, writes an audit row.
// Mobile observes the epoch bump on next pull and re-enables sync UI.
func (s *Service) Unarchive(ctx context.Context, vaultID, accountID string) (int64, error) {
	if accountID == "" || vaultID == "" {
		return 0, errors.New("account_id and vault_id are required")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, accountID); err != nil {
		return 0, err
	}

	if err := requireOwner(ctx, tx, vaultID, accountID); err != nil {
		return 0, err
	}

	// Lock the vaults row and read archive/purge/recovery state under the lock.
	// Reading both atomically rules out a race against the purge cron:
	// if the cron's tx commits between our requireOwner and this SELECT,
	// we will read purged_at != NULL and refuse with ErrVaultPurged.
	var archivedAt *time.Time
	var purgedAt *time.Time
	var purgeHold *time.Time
	if err := tx.QueryRow(ctx, `
		SELECT archived_at, purged_at, archive_purge_not_before
		  FROM vaults
		 WHERE vault_id = $1::uuid
		 FOR UPDATE
	`, vaultID).Scan(&archivedAt, &purgedAt, &purgeHold); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrNotFound
		}
		return 0, fmt.Errorf("read vault: %w", err)
	}
	if purgedAt != nil {
		return 0, ErrVaultPurged
	}
	if archivedAt == nil {
		return 0, ErrNotArchived
	}
	// A recovered account can use its retained archive through the original
	// recovery hold. Unheld archives keep their existing 30-day cutoff.
	deadline := archivedAt.Add(archiveGrace)
	if purgeHold != nil && purgeHold.After(deadline) {
		deadline = *purgeHold
	}
	if !time.Now().Before(deadline) {
		return 0, ErrVaultPurged
	}

	var newEpoch int64
	if err := tx.QueryRow(ctx, `
		UPDATE vaults
		   SET archived_at = NULL,
		       archive_purge_not_before = NULL,
		       vault_epoch = vault_epoch + 1
		 WHERE vault_id = $1::uuid
		RETURNING vault_epoch
	`, vaultID).Scan(&newEpoch); err != nil {
		return 0, fmt.Errorf("unarchive vault: %w", err)
	}

	// Audit. Multi-owner archives required unanimous concurrence; un-
	// archive is a single-owner action (any owner can pull the trigger).
	// The audit row records who reversed it.
	if _, err := writeAudit(ctx, tx, vaultID, &accountID, "vault_unarchived", nil, nil); err != nil {
		return 0, err
	}

	// Every member's push-gate cache entry may hold the archived-vault
	// denial (role="" for non-owners), so fan the post-commit purge out to
	// the whole active member set — read under the tx's locks for a
	// consistent snapshot.
	memberIDs, err := activeMemberAccountIDs(ctx, tx, vaultID)
	if err != nil {
		return 0, err
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(vaultID, memberIDs...)
	return newEpoch, nil
}

// Leave removes the caller from a vault. Last-owner rejection.
func (s *Service) Leave(ctx context.Context, vaultID, accountID string) (int64, error) {
	if accountID == "" || vaultID == "" {
		return 0, errors.New("account_id and vault_id are required")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	admins, err := connectionnotice.AdminAccounts(ctx, tx, vaultID)
	if err != nil {
		return 0, err
	}
	if err := lockActiveAccounts(ctx, tx, accountID, admins...); err != nil {
		return 0, err
	}

	role, err := lockActiveMembership(ctx, tx, vaultID, accountID)
	if err != nil {
		return 0, err
	}

	if role == "owner" {
		ownerCount, err := countActiveOwners(ctx, tx, vaultID)
		if err != nil {
			return 0, err
		}
		if ownerCount <= 1 {
			return 0, ErrLastOwner
		}
	}

	// SEC FIX 4: stamp last_change_hlc_ms (wall-clock ms) so a stale chain
	// removal/role_changed cannot clobber this self-leave.
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members
		   SET revoked_at = NOW(), revoked_by = $2::uuid,
		       revoked_reason = 'self_leave', updated_at = NOW(),
		       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $3)
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
	`, vaultID, accountID, nowMS()); err != nil {
		return 0, fmt.Errorf("revoke self: %w", err)
	}

	// M4: the leaver's revocation rides vault_members.revoked_at (set above)
	// + the emitted vault_member_removed event; mesh peers learn of it via the
	// re-sourced /v1/check-in revocations delta (mesh.GetRevocationsForVault).

	newEpoch, err := bumpEpoch(ctx, tx, vaultID)
	if err != nil {
		return 0, err
	}
	// The signed vault_member_removed event is authored CLIENT-side (the
	// leaver's device, lib/vault-router.ts) and propagates via the membership
	// chain; the server only records the audit row + the revoked_at above. We
	// do NOT server-emit an unsigned mirror event — peers correctly tombstone
	// unsigned membership events (see vaults/event_emit removal note).
	auditID, err := writeAudit(ctx, tx, vaultID, &accountID, "member_left", &accountID, map[string]any{
		"role_at_leave": role,
	})
	if err != nil {
		return 0, err
	}
	if err := connectionnotice.MemberLeft(ctx, tx, vaultID, accountID, connectionnotice.AuditSource(auditID), admins); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(vaultID, accountID)
	return newEpoch, nil
}

// TransferInput drives explicit ownership transfer.
type TransferInput struct {
	AccountID    string
	VaultID      string
	ToAccountID  string
	DemoteSelfTo string
}

func (s *Service) TransferOwnership(ctx context.Context, in TransferInput) (int64, error) {
	if in.AccountID == "" || in.VaultID == "" || in.ToAccountID == "" {
		return 0, errors.New("account_id, vault_id, and to_account_id are required")
	}
	if in.ToAccountID == in.AccountID {
		return 0, ErrSelfTransfer
	}
	if in.DemoteSelfTo != "editor" && in.DemoteSelfTo != "leave" {
		return 0, ErrInvalidDemote
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, in.AccountID, in.ToAccountID); err != nil {
		return 0, err
	}

	if err := requireOwner(ctx, tx, in.VaultID, in.AccountID); err != nil {
		return 0, err
	}

	var targetRole string
	if err := tx.QueryRow(ctx, `
		SELECT role FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
		 FOR UPDATE
	`, in.VaultID, in.ToAccountID).Scan(&targetRole); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrTargetNotMember
		}
		return 0, fmt.Errorf("read target membership: %w", err)
	}

	// SEC FIX 4: stamp last_change_hlc_ms on every transfer mutation.
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members SET role = 'owner', updated_at = NOW(),
		       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $3)
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
	`, in.VaultID, in.ToAccountID, nowMS()); err != nil {
		return 0, fmt.Errorf("promote target: %w", err)
	}
	// M4: role changes no longer invalidate a credential (the chain carries
	// roles directly via vault_member_role_changed). Only the demote-to-leave
	// branch below removes a member, and that revocation rides
	// vault_members.revoked_at + the emitted vault_member_removed event.

	switch in.DemoteSelfTo {
	case "editor":
		if _, err := tx.Exec(ctx, `
			UPDATE vault_members SET role = 'editor', updated_at = NOW(),
			       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $3)
			 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
		`, in.VaultID, in.AccountID, nowMS()); err != nil {
			return 0, fmt.Errorf("demote self: %w", err)
		}
	case "leave":
		if _, err := tx.Exec(ctx, `
			UPDATE vault_members SET revoked_at = NOW(), revoked_by = $2::uuid,
			       revoked_reason = 'ownership_transfer', updated_at = NOW(),
			       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $3)
			 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
		`, in.VaultID, in.AccountID, nowMS()); err != nil {
			return 0, fmt.Errorf("leave on transfer: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE vaults SET owner_account_id=$2::uuid WHERE vault_id=$1::uuid`, in.VaultID, in.ToAccountID); err != nil {
		return 0, fmt.Errorf("update canonical owner: %w", err)
	}

	newEpoch, err := bumpEpoch(ctx, tx, in.VaultID)
	if err != nil {
		return 0, err
	}
	// Authoritative ownership change is the vault_members writes + audit row
	// above. We do NOT server-emit unsigned vault_member_* mirror events: peers
	// correctly tombstone unsigned membership events, so they never applied
	// (see vaults/event_emit removal note). On the client, server-anchored
	// transfer routes through lib/vault-router.ts which authors the signed
	// chain events that actually propagate.
	auditID, err := writeAudit(ctx, tx, in.VaultID, &in.AccountID, "ownership_transferred", &in.ToAccountID, map[string]any{
		"from": in.AccountID, "to": in.ToAccountID, "demote_self_to": in.DemoteSelfTo,
	})
	if err != nil {
		return 0, err
	}
	if targetRole != "owner" {
		if err := connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_member_role_changed", SourceID: connectionnotice.AuditSource(auditID), RecipientID: in.ToAccountID, ActorID: in.AccountID, VaultID: in.VaultID, Detail: "owner"}); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(in.VaultID, in.ToAccountID, in.AccountID)
	return newEpoch, nil
}

// SetMemberRole flips a member's role. Roles v2 Phase B: owners grant any
// role (owner itself still normally travels via TransferOwnership); MANAGERS
// operate strictly below manager — both the new role and the target's
// current role must rank below manager.
func (s *Service) SetMemberRole(ctx context.Context, vaultID, callerID, targetID, newRole string) (int64, error) {
	if vaultID == "" || callerID == "" || targetID == "" {
		return 0, errors.New("vault_id, caller, and target are required")
	}
	if !isValidRole(newRole) {
		return 0, ErrInvalidRole
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, callerID, targetID); err != nil {
		return 0, err
	}

	callerRole, err := requireOwnerOrManager(ctx, tx, vaultID, callerID, rolepolicy.VaultMembers)
	if err != nil {
		return 0, err
	}
	if callerRole == "manager" && vaultRoleRank[newRole] >= vaultRoleRank["manager"] {
		return 0, ErrInvalidRole
	}

	var oldRole string
	var assigned bool
	if err := tx.QueryRow(ctx, `
		SELECT role, custom_role_id IS NOT NULL FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
		 FOR UPDATE
	`, vaultID, targetID).Scan(&oldRole, &assigned); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrTargetNotMember
		}
		return 0, fmt.Errorf("read target role: %w", err)
	}
	if callerRole == "manager" && (vaultRoleRank[oldRole] >= vaultRoleRank["manager"] || assigned) {
		// Custom role assignments, owners, and peer managers require an owner.
		return 0, ErrNotOwner
	}

	if oldRole == newRole {
		var epoch int64
		if err := tx.QueryRow(ctx,
			`SELECT vault_epoch FROM vaults WHERE vault_id = $1::uuid`, vaultID).Scan(&epoch); err != nil {
			return 0, fmt.Errorf("read epoch: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return 0, fmt.Errorf("commit tx: %w", err)
		}
		return epoch, nil
	}

	if oldRole == "owner" && newRole != "owner" {
		ownerCount, err := countActiveOwners(ctx, tx, vaultID)
		if err != nil {
			return 0, err
		}
		if ownerCount <= 1 {
			return 0, ErrLastOwner
		}
	}

	// SEC FIX 4: stamp last_change_hlc_ms with the server wall-clock (ms) so
	// a stale chain vault_member_role_changed (whose HLC is genuinely older)
	// cannot later clobber this real-time owner action. The chain fold's
	// `>= last_change_hlc_ms` guard reads this stamp. We MAX() against any
	// existing stamp so an out-of-order legacy call can't move the clock
	// backward; a wall-clock NOW() is normally already the newest.
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members
		   SET role = $3, updated_at = NOW(),
		       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $4)
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
	`, vaultID, targetID, newRole, nowMS()); err != nil {
		return 0, fmt.Errorf("update role: %w", err)
	}

	// M4: a role flip no longer invalidates a credential — there is no
	// credential. The chain carries the new role directly via the emitted
	// vault_member_role_changed event; peers re-derive role from it.

	newEpoch, err := bumpEpoch(ctx, tx, vaultID)
	if err != nil {
		return 0, err
	}
	// Authoritative role flip is the vault_members UPDATE + audit row above. No
	// server-emit: unsigned mirror events are tombstoned by peers; the signed
	// vault_member_role_changed authored client-side carries the new role.
	auditID, err := writeAudit(ctx, tx, vaultID, &callerID, "role_changed", &targetID, map[string]any{
		"from": oldRole, "to": newRole,
	})
	if err != nil {
		return 0, err
	}
	if err := connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_member_role_changed", SourceID: connectionnotice.AuditSource(auditID), RecipientID: targetID, ActorID: callerID, VaultID: vaultID, Detail: newRole}); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(vaultID, targetID)
	return newEpoch, nil
}

// RevokeMember (owner-only).
type RevokeInput struct {
	VaultID       string
	CallerID      string
	TargetID      string
	RevokedReason string
}

func (s *Service) RevokeMember(ctx context.Context, in RevokeInput) (int64, error) {
	if in.VaultID == "" || in.CallerID == "" || in.TargetID == "" {
		return 0, errors.New("vault_id, caller, and target are required")
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var admins []string
	if in.CallerID == in.TargetID {
		admins, err = connectionnotice.AdminAccounts(ctx, tx, in.VaultID)
		if err != nil {
			return 0, err
		}
	}
	if err := lockActiveAccounts(ctx, tx, in.CallerID, append(admins, in.TargetID)...); err != nil {
		return 0, err
	}

	// Roles v2 Phase B: managers may revoke members ranked below manager.
	callerRole, err := requireOwnerOrManager(ctx, tx, in.VaultID, in.CallerID, rolepolicy.VaultMembers)
	if err != nil {
		return 0, err
	}

	var targetRole string
	var assigned bool
	if err := tx.QueryRow(ctx, `
		SELECT role, custom_role_id IS NOT NULL FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
		 FOR UPDATE
	`, in.VaultID, in.TargetID).Scan(&targetRole, &assigned); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrTargetNotMember
		}
		return 0, fmt.Errorf("read target role: %w", err)
	}
	if callerRole == "manager" && (vaultRoleRank[targetRole] >= vaultRoleRank["manager"] || assigned) {
		return 0, ErrNotOwner
	}

	if targetRole == "owner" {
		ownerCount, err := countActiveOwners(ctx, tx, in.VaultID)
		if err != nil {
			return 0, err
		}
		if ownerCount <= 1 {
			return 0, ErrLastOwner
		}
	}

	reason := in.RevokedReason
	if reason == "" {
		reason = "owner_revoked"
	}

	// SEC FIX 4: stamp last_change_hlc_ms (wall-clock ms) so a stale chain
	// vault_member_removed/role_changed cannot clobber this real-time revoke.
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members
		   SET revoked_at = NOW(), revoked_by = $3::uuid,
		       revoked_reason = $4, updated_at = NOW(),
		       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $5)
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL
	`, in.VaultID, in.TargetID, in.CallerID, reason, nowMS()); err != nil {
		return 0, fmt.Errorf("revoke member: %w", err)
	}

	// M4: the target's revocation rides vault_members.revoked_at (set above)
	// + the emitted vault_member_removed event. Mesh peers refuse handshake
	// once the re-sourced /v1/check-in revocations delta names the device;
	// no separate credential sweep is needed (credentials are retired).

	newEpoch, err := bumpEpoch(ctx, tx, in.VaultID)
	if err != nil {
		return 0, err
	}
	// Authoritative revoke is the vault_members UPDATE + audit row above. No
	// server-emit: unsigned mirror events are tombstoned by peers; the signed
	// vault_member_removed authored client-side carries the revocation.
	auditID, err := writeAudit(ctx, tx, in.VaultID, &in.CallerID, "member_revoked", &in.TargetID, map[string]any{
		"revoked_role": targetRole, "reason": reason,
	})
	if err != nil {
		return 0, err
	}
	if in.CallerID == in.TargetID {
		if err := connectionnotice.MemberLeft(ctx, tx, in.VaultID, in.CallerID, connectionnotice.AuditSource(auditID), admins); err != nil {
			return 0, err
		}
	} else {
		if err := connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_member_removed", SourceID: connectionnotice.AuditSource(auditID), RecipientID: in.TargetID, ActorID: in.CallerID, VaultID: in.VaultID}); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit tx: %w", err)
	}
	s.invalidateMembership(in.VaultID, in.TargetID)
	return newEpoch, nil
}

// AuditEntry is one row of vault_audit_log shaped for the wire.
type AuditEntry struct {
	ID         int64           `json:"id"`
	VaultID    string          `json:"vault_id"`
	ActorID    *string         `json:"actor_id,omitempty"`
	Kind       string          `json:"kind"`
	TargetID   *string         `json:"target_id,omitempty"`
	Payload    json.RawMessage `json:"payload,omitempty"`
	OccurredAt int64           `json:"occurred_at_ms"`
}

type AuditPage struct {
	Entries     []AuditEntry `json:"entries"`
	NextSinceID int64        `json:"next_since_id"`
	HasMore     bool         `json:"has_more"`
}

func (s *Service) AuditLog(ctx context.Context, vaultID, accountID string, sinceID int64, limit int) (AuditPage, error) {
	if vaultID == "" || accountID == "" {
		return AuditPage{}, errors.New("vault_id and account_id are required")
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	role, err := s.memberRole(ctx, vaultID, accountID)
	if err != nil {
		return AuditPage{}, err
	}
	// Roles v2 review fix: clerks are excluded from the audit log too
	// (append-only helpers don't get the change-history surface).
	if role == "viewer" || role == "clerk" {
		return AuditPage{}, ErrNotOwner
	}

	var rows pgx.Rows
	if role == "owner" {
		if sinceID > 0 {
			rows, err = s.pool.Query(ctx, `
				SELECT id, vault_id::text, actor_id::text, kind, target_id::text,
				       payload, occurred_at
				  FROM vault_audit_log
				 WHERE vault_id = $1::uuid AND id < $2
				 ORDER BY id DESC LIMIT $3
			`, vaultID, sinceID, limit+1)
		} else {
			rows, err = s.pool.Query(ctx, `
				SELECT id, vault_id::text, actor_id::text, kind, target_id::text,
				       payload, occurred_at
				  FROM vault_audit_log WHERE vault_id = $1::uuid
				 ORDER BY id DESC LIMIT $2
			`, vaultID, limit+1)
		}
	} else { // editor
		if sinceID > 0 {
			rows, err = s.pool.Query(ctx, `
				SELECT id, vault_id::text, actor_id::text, kind, target_id::text,
				       payload, occurred_at
				  FROM vault_audit_log
				 WHERE vault_id = $1::uuid
				   AND (actor_id = $2::uuid OR target_id = $2::uuid)
				   AND id < $3
				 ORDER BY id DESC LIMIT $4
			`, vaultID, accountID, sinceID, limit+1)
		} else {
			rows, err = s.pool.Query(ctx, `
				SELECT id, vault_id::text, actor_id::text, kind, target_id::text,
				       payload, occurred_at
				  FROM vault_audit_log
				 WHERE vault_id = $1::uuid
				   AND (actor_id = $2::uuid OR target_id = $2::uuid)
				 ORDER BY id DESC LIMIT $3
			`, vaultID, accountID, limit+1)
		}
	}
	if err != nil {
		return AuditPage{}, fmt.Errorf("query audit log: %w", err)
	}
	defer rows.Close()

	out := make([]AuditEntry, 0, limit)
	for rows.Next() {
		var (
			e          AuditEntry
			actor      *string
			target     *string
			payload    []byte
			occurredAt time.Time
		)
		if err := rows.Scan(&e.ID, &e.VaultID, &actor, &e.Kind, &target, &payload, &occurredAt); err != nil {
			return AuditPage{}, fmt.Errorf("scan audit row: %w", err)
		}
		e.ActorID = actor
		e.TargetID = target
		if len(payload) > 0 {
			e.Payload = json.RawMessage(payload)
		}
		e.OccurredAt = occurredAt.UnixMilli()
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return AuditPage{}, fmt.Errorf("iterate audit rows: %w", err)
	}

	hasMore := len(out) > limit
	if hasMore {
		out = out[:limit]
	}
	var nextSince int64
	if len(out) > 0 {
		nextSince = out[len(out)-1].ID
	}
	return AuditPage{Entries: out, NextSinceID: nextSince, HasMore: hasMore}, nil
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

// NormalizeInviteEmail: trim, lowercase. For Gmail family addresses
// (gmail.com / googlemail.com): rewrite domain to gmail.com, strip dots
// from the local part, and drop everything after '+' in the local part.
// MUST match the SQL backfill in migration 006 line 64–73 byte-for-byte
// so accounts.email_normalized populated by that backfill compare equal
// to NormalizeInviteEmail(callerEmail) at accept-time.
//
// Security finding (SEC #5 / ENG #8): pre-fix, `googlemail.com` was kept
// as-is and `+tag` was preserved, so a fresh sign-in by a Gmail user with
// either of those forms would never match invitations addressed to their
// canonical form. The migration 006 SQL backfill (which Go did not match)
// is now the contract.
func NormalizeInviteEmail(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	at := strings.LastIndex(s, "@")
	if at < 0 {
		return s
	}
	local, domain := s[:at], s[at+1:]
	if domain == "gmail.com" || domain == "googlemail.com" {
		// Strip + suffix first, then dots. Matches migration 006:
		//   REPLACE(SPLIT_PART(LOWER(email), '+', 1), '.', '') || '@gmail.com'
		if plus := strings.IndexByte(local, '+'); plus >= 0 {
			local = local[:plus]
		}
		local = strings.ReplaceAll(local, ".", "")
		return local + "@gmail.com"
	}
	return s
}

type CreateInviteInput struct {
	CustomRoleID string
	VaultID      string
	InviterAccID string
	Email        string
	Role         string
}

type CreateInviteResult struct {
	InviteURL   string    `json:"invite_url"`
	InviteEmail string    `json:"invite_email"`
	ExpiresAt   time.Time `json:"expires_at"`
}

func (s *Service) CreateInvite(ctx context.Context, in CreateInviteInput) (CreateInviteResult, error) {
	// Admin invitations are exact-account-bound and owner-signed. Public or
	// email links intentionally retain the lower-role grant set.
	if in.Role != "editor" && in.Role != "viewer" && in.Role != "clerk" {
		return CreateInviteResult{}, ErrInvalidRole
	}
	// Link invite: an empty email means "shareable link" — the token IS the
	// secret and whoever opens the link and signs in (with ANY Google account)
	// claims the role. Email invites (non-empty) stay email-bound. The role is
	// fixed at create time. A link cannot grant management privileges.
	linkInvite := strings.TrimSpace(in.Email) == ""
	var normalized string
	if !linkInvite {
		normalized = NormalizeInviteEmail(in.Email)
		if normalized == "" || !strings.Contains(normalized, "@") {
			return CreateInviteResult{}, ErrInvalidEmail
		}
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return CreateInviteResult{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockActiveAccounts(ctx, tx, in.InviterAccID); err != nil {
		return CreateInviteResult{}, err
	}

	inviterRole, err := requireOwnerOrManager(ctx, tx, in.VaultID, in.InviterAccID, rolepolicy.VaultMembers)
	if err != nil {
		return CreateInviteResult{}, err
	}
	if err := validateInviteCustomRole(ctx, tx, in.VaultID, inviterRole, in.Role, in.CustomRoleID); err != nil {
		return CreateInviteResult{}, err
	}

	// Link invites have no unique (vault, email) dedup key, so bound their
	// accumulation explicitly. Counts only live, claimable links.
	if linkInvite {
		// Serialize concurrent link-invite creation for this vault so the cap is
		// a hard invariant, not racy: under ReadCommitted two concurrent creates
		// could both read pending=N-1 and both insert, overshooting. Locking the
		// vault row makes count+insert atomic (same trick as countActiveOwners).
		if _, err := tx.Exec(ctx, `
			SELECT 1 FROM vaults WHERE vault_id = $1::uuid FOR UPDATE
		`, in.VaultID); err != nil {
			return CreateInviteResult{}, fmt.Errorf("lock vault for invite cap: %w", err)
		}
		var pending int
		if err := tx.QueryRow(ctx, `
			SELECT COUNT(*) FROM vault_members
			 WHERE vault_id = $1::uuid
			   AND invite_token_hash IS NOT NULL
			   AND invite_email IS NULL
			   AND accepted_at IS NULL
			   AND revoked_at IS NULL
			   AND invite_expires_at > NOW()
		`, in.VaultID).Scan(&pending); err != nil {
			return CreateInviteResult{}, fmt.Errorf("count pending link invites: %w", err)
		}
		if pending >= maxPendingLinkInvites {
			return CreateInviteResult{}, ErrTooManyPendingInvites
		}
	}

	// Mint a 32-byte URL-safe token. We return the PLAINTEXT in the
	// response URL (one-time, to the inviter) and persist only the
	// SHA-256 hash. See hashInviteToken for the threat-model rationale.
	token, err := newInviteToken()
	if err != nil {
		return CreateInviteResult{}, fmt.Errorf("mint invite token: %w", err)
	}
	tokenHash := hashInviteToken(token)
	expiresAt := time.Now().Add(inviteTTL)

	// NULL (not "") for link invites so the IS NULL predicates (pending-link
	// count, accept's link detection) and the email unique index all agree.
	var emailArg any
	if !linkInvite {
		emailArg = normalized
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO vault_members (
			vault_id, role, invited_by, invited_at,
			invite_email, invite_token_hash, invite_expires_at, invite_attempts, invite_custom_role_id
		) VALUES ($1::uuid, $2, $3::uuid, NOW(), $4, $5, $6, 0, NULLIF($7,'')::uuid)
	`, in.VaultID, in.Role, in.InviterAccID, emailArg, tokenHash, expiresAt, in.CustomRoleID)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return CreateInviteResult{}, ErrInvitePending
		}
		return CreateInviteResult{}, fmt.Errorf("insert invite: %w", err)
	}

	auditMeta := map[string]any{"role": in.Role}
	if in.CustomRoleID != "" {
		auditMeta["custom_role_id"] = in.CustomRoleID
	}
	if linkInvite {
		auditMeta["kind"] = "link"
	} else {
		auditMeta["target_email"] = normalized
	}
	if _, err := writeAudit(ctx, tx, in.VaultID, &in.InviterAccID, "invite_issued", nil, auditMeta); err != nil {
		return CreateInviteResult{}, err
	}

	if _, err := tx.Exec(ctx, `
		UPDATE vaults SET vault_epoch = vault_epoch + 1 WHERE vault_id = $1::uuid
	`, in.VaultID); err != nil {
		return CreateInviteResult{}, fmt.Errorf("bump vault_epoch: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return CreateInviteResult{}, fmt.Errorf("commit tx: %w", err)
	}

	return CreateInviteResult{
		InviteURL:   "https://kaata.af/i/" + token,
		InviteEmail: normalized,
		ExpiresAt:   expiresAt,
	}, nil
}

type AcceptInviteInput struct {
	Token              string
	AccountID          string
	InstallID          string
	MemberReadmission  bool
	AdminInviteVersion int
	// ReadmissionStatusOnly is set only by the protected GET status API. It
	// cannot initialize consent or accept an ordinary invitation.
	ReadmissionStatusOnly bool
}

type AcceptInviteResult struct {
	Visibility               *rolepolicy.Visibility `json:"visibility,omitempty"`
	VaultID                  string                 `json:"vault_id"`
	VaultName                string                 `json:"vault_name"`
	Role                     string                 `json:"role"`
	Currency                 string                 `json:"currency"`
	LegacyCurrency           string                 `json:"legacy_currency"`
	DefaultEntryCurrency     string                 `json:"default_entry_currency"`
	MemberReadmission        bool                   `json:"member_readmission,omitempty"`
	ReadmissionPending       bool                   `json:"readmission_pending,omitempty"`
	ReadmissionDeviceID      string                 `json:"readmission_device_id,omitempty"`
	ReadmissionDevicePubkey  string                 `json:"readmission_device_pubkey,omitempty"`
	ReadmissionMemberEventID string                 `json:"readmission_member_event_id,omitempty"`
	ReadmissionDeviceEventID string                 `json:"readmission_device_event_id,omitempty"`
	AdminInviteEventID       string                 `json:"admin_invite_event_id,omitempty"`
}

func (s *Service) AcceptInvite(ctx context.Context, in AcceptInviteInput) (AcceptInviteResult, error) {
	result, err := s.acceptInvite(ctx, in)
	if err != nil || result.ReadmissionPending || (result.Role != "clerk" && result.Role != "viewer") {
		return result, err
	}
	// Includes idempotent retries and completed readmissions. The invitation's
	// original selection is never a substitute for current seat authority.
	v, err := rolepolicy.ReadVisibility(ctx, s.pool, result.VaultID, in.AccountID)
	if err != nil {
		return AcceptInviteResult{}, err
	}
	if v.Limited() {
		result.Visibility = &v
	}
	return result, nil
}

func (s *Service) acceptInvite(ctx context.Context, in AcceptInviteInput) (AcceptInviteResult, error) {
	if in.Token == "" || len(in.Token) > 512 {
		// Symmetric with InviteInfo's guard: never SHA-256 an oversized token.
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	if in.AccountID == "" {
		return AcceptInviteResult{}, errors.New("account_id is required")
	}

	// Hash before touching the DB. The plaintext lives only in this
	// request scope; we never log it and never persist it.
	tokenHash := hashInviteToken(in.Token)
	requestID, direct := accountInviteSelector(in.Token)
	lookup, lookupArgs := "invite_token_hash=$1", []any{tokenHash}
	if direct {
		lookup, lookupArgs = "invite_request_id=$1::uuid AND invite_account_id=$2::uuid", []any{requestID, in.AccountID}
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return AcceptInviteResult{}, fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var lockedInviter string
	if direct {
		lockedInviter, err = lockAccountInviteForAccept(ctx, tx, requestID, in.AccountID)
	} else {
		// The acceptance notice references the inviter as well as the recipient.
		// Lock both before the vault, matching account deletion's lock order.
		var inviter *string
		err = tx.QueryRow(ctx, `SELECT invited_by::text FROM vault_members WHERE invite_token_hash=$1`, tokenHash).Scan(&inviter)
		if errors.Is(err, pgx.ErrNoRows) {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		if err == nil {
			if inviter != nil {
				err = lockActiveAccounts(ctx, tx, in.AccountID, *inviter)
			} else {
				err = lockActiveAccounts(ctx, tx, in.AccountID)
			}
		}
	}
	if err != nil {
		return AcceptInviteResult{}, err
	}

	// Find the vault without locking the invitation, then take the vault lock
	// before its membership row, matching all owner/member mutations. Recheck
	// the token below under both locks; a purge can remove it while we wait.
	var inviteVaultID string
	if err := tx.QueryRow(ctx, `SELECT vault_id::text FROM vault_members WHERE `+lookup, lookupArgs...).Scan(&inviteVaultID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		return AcceptInviteResult{}, fmt.Errorf("lookup invite vault: %w", err)
	}
	if err := tx.QueryRow(ctx, `SELECT vault_id::text FROM vaults
	 WHERE vault_id=$1::uuid FOR UPDATE`, inviteVaultID).Scan(&inviteVaultID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		return AcceptInviteResult{}, fmt.Errorf("lock invite vault: %w", err)
	}

	var (
		memberID        int64
		vaultID         string
		role            string
		inviteEmail     string
		expiresAt       time.Time
		attempts        int
		acceptedAt      *time.Time
		revokedAt       *time.Time
		withdrawn       bool
		acceptedBy      *string
		invitedBy       string
		readmissionFrom *int64
		adminRaw        []byte
		adminEventID    *string
	)
	err = tx.QueryRow(ctx, `
		SELECT id, vault_id::text, role, COALESCE(invite_email, ''),
		       invite_expires_at, invite_attempts, accepted_at, revoked_at,
		       revoked_reason IS NOT DISTINCT FROM 'invite_withdrawn',
		       account_id::text, COALESCE(invited_by::text,''),readmission_from_id,admin_authorization,admin_invite_event_id::text
		  FROM vault_members WHERE `+lookup+` FOR UPDATE
	`, lookupArgs...).Scan(&memberID, &vaultID, &role, &inviteEmail,
		&expiresAt, &attempts, &acceptedAt, &revokedAt, &withdrawn, &acceptedBy, &invitedBy, &readmissionFrom, &adminRaw, &adminEventID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return AcceptInviteResult{}, ErrInviteNotFound
	case err != nil:
		return AcceptInviteResult{}, fmt.Errorf("lookup invite: %w", err)
	}
	if vaultID != inviteVaultID {
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	if in.ReadmissionStatusOnly && (!direct || readmissionFrom == nil) {
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	// Reject invites for an archived (or vanished) vault — a stale link
	// forwarded after the owner archived. Uniform ErrInviteNotFound, matching
	// InviteInfo's archived_at filter.
	var vaultArchived bool
	switch archErr := tx.QueryRow(ctx, `
		SELECT archived_at IS NOT NULL FROM vaults WHERE vault_id = $1::uuid
	`, vaultID).Scan(&vaultArchived); {
	case errors.Is(archErr, pgx.ErrNoRows):
		return AcceptInviteResult{}, ErrInviteNotFound
	case archErr != nil:
		return AcceptInviteResult{}, fmt.Errorf("check vault archived: %w", archErr)
	case vaultArchived:
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	// Idempotent retry: a flaky mobile network can drop the RESPONSE of a
	// successful accept, so the client re-sends the same token. If THIS account
	// already accepted it AND still holds that membership, return success
	// rather than "invite not found", even after the original token expires.
	// Revocation must win over this retry: reporting success after removal or
	// self-leave makes the phone show a joined kaata whose witness/pulls fail.
	// A DIFFERENT account still falls through to ErrInviteNotFound below, so
	// we never reveal that the token was consumed by someone else.
	if acceptedAt != nil && revokedAt == nil && acceptedBy != nil && *acceptedBy == in.AccountID {
		if readmissionFrom != nil {
			return readmissionAcceptResult(ctx, tx, memberID, in)
		}
		var vaultName, currency, legacyCurrency, defaultEntryCurrency string
		if err := tx.QueryRow(ctx, `
			SELECT name,currency,legacy_currency,default_entry_currency FROM vaults WHERE vault_id = $1::uuid
		`, vaultID).Scan(&vaultName, &currency, &legacyCurrency, &defaultEntryCurrency); err != nil {
			return AcceptInviteResult{}, fmt.Errorf("lookup vault name: %w", err)
		}
		out := AcceptInviteResult{VaultID: vaultID, VaultName: vaultName, Role: role, Currency: currency, LegacyCurrency: legacyCurrency, DefaultEntryCurrency: defaultEntryCurrency}
		if adminEventID != nil {
			out.AdminInviteEventID = *adminEventID
		}
		return out, nil
	}
	if withdrawn {
		return AcceptInviteResult{}, ErrInvitationEnded
	}
	if acceptedAt != nil || revokedAt != nil || time.Now().After(expiresAt) {
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	if role == "manager" && in.AdminInviteVersion != 1 {
		return AcceptInviteResult{}, ErrAdminInviteUpgradeRequired
	}
	if role == "manager" && !direct {
		return AcceptInviteResult{}, ErrInviteNotFound
	}
	var adminAuth *admininvite.Authorization
	if role == "manager" {
		var authorization admininvite.Authorization
		if json.Unmarshal(adminRaw, &authorization) != nil || admininvite.Verify(authorization) != nil || authorization.Grant.RecipientAccountID != in.AccountID || authorization.Grant.FromAccountID != invitedBy || authorization.Grant.VaultID != vaultID {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		var pending bool
		if err := tx.QueryRow(ctx, `SELECT `+pendingAdminInviteSQL+` FROM vault_members vm WHERE vm.id=$1`, memberID).Scan(&pending); err != nil {
			return AcceptInviteResult{}, err
		}
		if !pending {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		bound, err := ownershipSignerBound(ctx, tx, ownership.Authorization{Grant: ownership.Grant{VaultID: vaultID, FromAccountID: invitedBy, FromChainAccountID: authorization.Grant.FromChainAccountID}, SignerDevicePubkey: authorization.SignerDevicePubkey})
		if err != nil {
			return AcceptInviteResult{}, err
		}
		if !bound {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		adminAuth = &authorization
	}
	if direct {
		if lockedInviter == "" || invitedBy != lockedInviter || (role != "manager" && role != "editor" && role != "clerk" && role != "viewer") {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		available, err := accountInviteVaultAvailable(ctx, tx, vaultID)
		if err != nil {
			return AcceptInviteResult{}, err
		}
		if !available {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		inviterRole, err := requireOwnerOrManager(ctx, tx, vaultID, invitedBy, rolepolicy.VaultMembers)
		if err != nil {
			if errors.Is(err, ErrNotMember) || errors.Is(err, ErrNotOwner) {
				return AcceptInviteResult{}, ErrInviteNotFound
			}
			return AcceptInviteResult{}, err
		}
		if role == "manager" && inviterRole != "owner" {
			return AcceptInviteResult{}, ErrInviteNotFound
		}
		if readmissionFrom != nil {
			return consentMemberReadmission(ctx, tx, in, memberID, vaultID, invitedBy)
		}
		if err := accountInviteMembershipConflict(ctx, tx, vaultID, in.AccountID); err != nil && !errors.Is(err, ErrInviteAlreadyMember) {
			return AcceptInviteResult{}, err
		}
	}

	// SECURITY (ENG #2 / SEC #3): the attempts counter is bumped only
	// AFTER the caller's email matches the invitation. Pre-fix, a
	// signed-in attacker holding a stolen-but-correctly-targeted token
	// could observe the boundary between "mismatch" and "rate-limited"
	// (5 hits) as confirmation that the token referred to a real,
	// outstanding invite. Worse, anyone holding the URL could grief
	// the legitimate invitee by burning 5 attempts before they ever
	// signed in. With this re-order:
	//   * mismatched callers never bump invite_attempts;
	//   * the soft cap and lifetime cap only count genuine accept
	//     attempts by the right-mailbox caller;
	//   * a token holder cannot probe its existence by attempts alone.
	// We keep ErrInviteEmailMismatch the same as ErrInviteNotFound at
	// the HTTP layer (see handler.go mapServiceError) so the attacker
	// also cannot distinguish "token unknown" from "token real, wrong
	// email" from outside.
	// LINK invite (invite_email IS NULL → "" here): the token itself is the
	// secret, so any signed-in account may claim it. Skip the email match.
	// EMAIL invite (non-empty): the caller's Google email must match.
	if inviteEmail != "" {
		var callerEmail string
		err = tx.QueryRow(ctx, `
			SELECT COALESCE(email_normalized, LOWER(email))
			  FROM accounts WHERE id = $1::uuid
		`, in.AccountID).Scan(&callerEmail)
		if err != nil {
			return AcceptInviteResult{}, fmt.Errorf("lookup caller email: %w", err)
		}
		if NormalizeInviteEmail(callerEmail) != inviteEmail {
			// Commit nothing (no attempts bump, no audit log) so the caller
			// cannot use the wrong-email arm to confirm the token is real.
			return AcceptInviteResult{}, ErrInviteEmailMismatch
		}
	}

	// Link/email acceptance cannot authorize a removed device. It must use the
	// explicit owner/recipient readmission flow rather than create a new ACL
	// seat that the signed membership chain will reject.
	if !direct {
		if err := accountInviteMembershipConflict(ctx, tx, vaultID, in.AccountID); err != nil && !errors.Is(err, ErrInviteAlreadyMember) {
			return AcceptInviteResult{}, err
		}
	}
	// Already an active member (e.g. the OWNER opened their own link, or someone
	// already in the vault tapped it): never create a duplicate membership row
	// or silently change their role. Return their CURRENT role and leave the
	// invite UNCONSUMED for the intended recipient. (Role changes go through the
	// explicit role-change flow, not invites.)
	var existingRole string
	existErr := tx.QueryRow(ctx, `
		SELECT role FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND accepted_at IS NOT NULL AND revoked_at IS NULL
		 LIMIT 1
	`, vaultID, in.AccountID).Scan(&existingRole)
	switch {
	case existErr == nil:
		var vaultName, currency, legacyCurrency, defaultEntryCurrency string
		if err := tx.QueryRow(ctx, `
			SELECT name,currency,legacy_currency,default_entry_currency FROM vaults WHERE vault_id = $1::uuid
		`, vaultID).Scan(&vaultName, &currency, &legacyCurrency, &defaultEntryCurrency); err != nil {
			return AcceptInviteResult{}, fmt.Errorf("lookup vault name: %w", err)
		}
		return AcceptInviteResult{VaultID: vaultID, VaultName: vaultName, Role: existingRole, Currency: currency, LegacyCurrency: legacyCurrency, DefaultEntryCurrency: defaultEntryCurrency}, nil
	case errors.Is(existErr, pgx.ErrNoRows):
		// not a member yet — proceed with the accept
	default:
		return AcceptInviteResult{}, fmt.Errorf("check existing membership: %w", existErr)
	}

	newAttempts := attempts + 1
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members SET invite_attempts = $1, updated_at = NOW() WHERE id = $2
	`, newAttempts, memberID); err != nil {
		return AcceptInviteResult{}, fmt.Errorf("bump attempts: %w", err)
	}

	if newAttempts > inviteLifetimeAttemptCap {
		if _, err := tx.Exec(ctx, `
			UPDATE vault_members SET revoked_at = NOW(),
			       revoked_reason = 'too_many_attempts', updated_at = NOW()
			 WHERE id = $1
		`, memberID); err != nil {
			return AcceptInviteResult{}, fmt.Errorf("auto-revoke: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return AcceptInviteResult{}, fmt.Errorf("commit auto-revoke: %w", err)
		}
		return AcceptInviteResult{}, ErrInviteAutoRevoked
	}
	if newAttempts >= inviteSoftCap {
		if err := tx.Commit(ctx); err != nil {
			return AcceptInviteResult{}, fmt.Errorf("commit rate-limit: %w", err)
		}
		return AcceptInviteResult{}, ErrInviteRateLimited
	}

	// SEC FIX 4: stamp last_change_hlc_ms so a stale chain member_removed
	// (older HLC, e.g. authored offline before a re-invite) cannot revoke
	// this freshly-accepted row — the fold guard treats NULL as -infinity.
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members SET accepted_at = NOW(), account_id = $1::uuid,
		       updated_at = NOW(),
		       last_change_hlc_ms = GREATEST(COALESCE(last_change_hlc_ms, 0), $3)
		 WHERE id = $2
	`, in.AccountID, memberID, nowMS()); err != nil {
		return AcceptInviteResult{}, fmt.Errorf("accept invite: %w", err)
	}

	var vaultName, currency, legacyCurrency, defaultEntryCurrency string
	if err := tx.QueryRow(ctx, `
		UPDATE vaults SET vault_epoch = vault_epoch + 1
		 WHERE vault_id = $1::uuid RETURNING name,currency,legacy_currency,default_entry_currency
	`, vaultID).Scan(&vaultName, &currency, &legacyCurrency, &defaultEntryCurrency); err != nil {
		return AcceptInviteResult{}, fmt.Errorf("bump vault_epoch: %w", err)
	}

	// The accepting device authors its OWN signed, server-witnessed
	// vault_member_added (+ vault_device_added) via lib/trust/backfill.ts after
	// this call returns; that signed event is what other members apply. We do
	// NOT server-emit an unsigned vault_member_added here — peers tombstone
	// unsigned membership events (see vaults/event_emit removal note). The
	// authoritative ACL row was written into vault_members above.
	// A fresh invitation after prior removal still needs an owner-signed
	// member/device re-admission: a server witness cannot resurrect removed
	// chain entries. Do not clear device removals or synthesize unsigned proof
	// here; completing that re-invite flow needs coordinated client support.
	if _, err := writeAudit(ctx, tx, vaultID, nil, "invite_accepted", &in.AccountID, map[string]any{
		"role": role, "install_id": in.InstallID,
	}); err != nil {
		return AcceptInviteResult{}, err
	}
	if err := connectionnotice.VaultInviteAccepted(ctx, tx, memberID); err != nil {
		return AcceptInviteResult{}, fmt.Errorf("notify accepted invitation: %w", err)
	}
	if adminAuth != nil {
		eventID, err := s.persistAdminAdmission(ctx, tx, memberID, vaultID, in.AccountID, *adminAuth)
		if err != nil {
			return AcceptInviteResult{}, err
		}
		adminEventID = &eventID
	}

	if err := tx.Commit(ctx); err != nil {
		return AcceptInviteResult{}, fmt.Errorf("commit accept: %w", err)
	}
	// Purge any cached "not a member" denial so the invitee's first push
	// doesn't 403 for up to 60s after accepting.
	s.invalidateMembership(vaultID, in.AccountID)
	if adminEventID != nil {
		if n, ok := s.invalidator.(interface{ NotifyLive(string) }); ok {
			n.NotifyLive(vaultID)
		}
	}
	out := AcceptInviteResult{VaultID: vaultID, VaultName: vaultName, Role: role, Currency: currency, LegacyCurrency: legacyCurrency, DefaultEntryCurrency: defaultEntryCurrency}
	if adminEventID != nil {
		out.AdminInviteEventID = *adminEventID
	}
	return out, nil
}

// Link/email invitations never return their secret token. Account invitations
// return only a nonsecret locator, which is useful solely to their recipient.
type PendingInvite struct {
	InviteID     string    `json:"invite_id,omitempty"`
	InviteToken  string    `json:"invite_token,omitempty"`
	VaultID      string    `json:"vault_id"`
	VaultName    string    `json:"vault_name"`
	InviterEmail string    `json:"inviter_email"`
	InviterName  string    `json:"inviter_name"`
	Role         string    `json:"role"`
	InvitedAt    time.Time `json:"invited_at"`
	ExpiresAt    time.Time `json:"expires_at"`
}

func (s *Service) ListPendingInvites(ctx context.Context, accountID string) ([]PendingInvite, error) {
	if accountID == "" {
		return nil, errors.New("account_id is required")
	}

	var rawNormalized string
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(email_normalized, LOWER(email), '')
		  FROM accounts WHERE id = $1::uuid
	`, accountID).Scan(&rawNormalized)
	if err != nil {
		return nil, fmt.Errorf("lookup caller email: %w", err)
	}
	matchEmail := NormalizeInviteEmail(rawNormalized)

	rows, err := s.pool.Query(ctx, `
		SELECT vm.vault_id::text, v.name,
		       COALESCE(inviter.email, ''), `+inviterNameSQL("inviter")+`,
		       vm.role, vm.invited_at, vm.invite_expires_at
		  FROM vault_members vm
		  JOIN vaults v ON v.vault_id = vm.vault_id
		  LEFT JOIN accounts inviter ON inviter.id = vm.invited_by
		 WHERE vm.invite_email = $1
		   AND vm.accepted_at IS NULL
		   AND vm.revoked_at IS NULL
		   AND vm.invite_expires_at > NOW()
		   AND vm.invite_token_hash IS NOT NULL
		 ORDER BY vm.invited_at DESC
	`, matchEmail)
	if err != nil {
		return nil, fmt.Errorf("list pending invites: %w", err)
	}
	defer rows.Close()

	out := make([]PendingInvite, 0, 4)
	for rows.Next() {
		var p PendingInvite
		if err := rows.Scan(
			&p.VaultID, &p.VaultName,
			&p.InviterEmail, &p.InviterName,
			&p.Role, &p.InvitedAt, &p.ExpiresAt,
		); err != nil {
			return nil, fmt.Errorf("scan pending invite: %w", err)
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rows err: %w", err)
	}
	rows.Close()
	directInvites, err := s.listPendingAccountInvites(ctx, accountID)
	if err != nil {
		return nil, err
	}
	return append(out, directInvites...), nil
}

// PurgeExpiredInvites hard-deletes never-accepted, never-revoked invite rows
// whose invite_expires_at lapsed more than 7 days ago. Expired invites are
// already invisible to every read path (all filter invite_expires_at > NOW())
// and unacceptable (AcceptInvite rejects on expiry), so the rows are dead
// weight carrying SHA-256 token hashes forever; the 7-day slack keeps a
// short forensic window for "my invite link stopped working" support.
// DELETE — not nulling the invite_* columns — is the required shape: the
// partial unique index on (vault_id, invite_email) cannot be made time-aware
// (NOW() is not allowed in index predicates), so a lingering expired email
// invite would permanently block re-inviting the same address. Returns the
// number of rows removed. Safe to call periodically; cron wiring lives in
// cmd/server/main.go (same pattern as StartArchivePurgeCron).
func (s *Service) PurgeExpiredInvites(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `
		DELETE FROM vault_members
		 WHERE accepted_at IS NULL
		   AND revoked_at IS NULL
		   AND (invite_token_hash IS NOT NULL OR invite_request_id IS NOT NULL)
		   AND invite_expires_at < NOW() - INTERVAL '7 days'
	`)
	if err != nil {
		return 0, fmt.Errorf("purge expired invites: %w", err)
	}
	return tag.RowsAffected(), nil
}

// ---------------------------------------------------------------------------
// Public invite info (kaata.af landing)
// ---------------------------------------------------------------------------

type InviteInfoResult struct {
	Kind                 string `json:"kind,omitempty"`
	VaultName            string `json:"vault_name"`
	Role                 string `json:"role"`
	InviterEmailRedacted string `json:"inviter_email_redacted"`
	InviterName          string `json:"inviter_name"`
	ExpiresAt            string `json:"expires_at"`
}

func (s *Service) InviteInfo(ctx context.Context, token string) (InviteInfoResult, error) {
	token = strings.TrimSpace(token)
	if _, direct := accountInviteSelector(token); direct {
		return InviteInfoResult{}, ErrInviteNotFound
	}
	// 512-char ceiling bounds CPU on sha256() for absurd inputs before
	// we touch the DB. Legitimate tokens base64url-encode 32 bytes
	// (~43 chars), so this is far above any honest caller.
	if token == "" || len(token) > 512 {
		return InviteInfoResult{}, ErrInviteNotFound
	}
	tokenHash := hashInviteToken(token)
	q := `
		SELECT v.name, vm.role,
		       COALESCE(a.email, ''), ` + inviterNameSQL("a") + `,
		       vm.invite_expires_at
		  FROM vault_members vm
		  JOIN vaults v ON v.vault_id = vm.vault_id
		  LEFT JOIN accounts a ON a.id = vm.invited_by
		 WHERE vm.invite_token_hash = $1
		   AND vm.accepted_at IS NULL
		   AND vm.revoked_at IS NULL
		   AND vm.invite_expires_at IS NOT NULL
		   AND vm.invite_expires_at > NOW()
		   AND v.archived_at IS NULL
	`
	var (
		vaultName    string
		role         string
		inviterEmail string
		inviterName  string
		expiresAt    time.Time
	)
	err := s.pool.QueryRow(ctx, q, tokenHash).Scan(&vaultName, &role, &inviterEmail, &inviterName, &expiresAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return s.ownershipInviteInfo(ctx, tokenHash)
		}
		return InviteInfoResult{}, fmt.Errorf("query invite: %w", err)
	}
	return InviteInfoResult{
		VaultName:            vaultName,
		Role:                 role,
		InviterEmailRedacted: redactEmail(inviterEmail),
		InviterName:          inviterName,
		ExpiresAt:            expiresAt.UTC().Format(time.RFC3339),
	}, nil
}

func redactEmail(email string) string {
	email = strings.TrimSpace(email)
	if email == "" {
		return ""
	}
	at := strings.LastIndex(email, "@")
	if at <= 0 || at == len(email)-1 {
		return ""
	}
	local := email[:at]
	domain := email[at:]
	return string(local[0]) + "***" + domain
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

// Deletion and sign-in lock accounts before touching vaults. Hold key-share
// locks in UUID order for every account FK this write can reference, before
// acquiring any vault/member/invite lock. Deletion's explicit FOR UPDATE
// serializes the caller's pending-state check with its writes.
func lockActiveAccounts(ctx context.Context, tx pgx.Tx, callerID string, referencedIDs ...string) error {
	ids := append([]string{callerID}, referencedIDs...)
	rows, err := tx.Query(ctx, `SELECT id::text, pending_delete_at IS NOT NULL
	 FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR KEY SHARE`, ids)
	if err != nil {
		return fmt.Errorf("lock vault accounts: %w", err)
	}
	defer rows.Close()
	activeCaller := false
	for rows.Next() {
		var id string
		var pending bool
		if err := rows.Scan(&id, &pending); err != nil {
			return fmt.Errorf("read locked vault account: %w", err)
		}
		if id == callerID && !pending {
			activeCaller = true
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("lock vault accounts: %w", err)
	}
	if !activeCaller {
		return ErrNotMember
	}
	return nil
}

func requireOwner(ctx context.Context, tx pgx.Tx, vaultID, accountID string) error {
	role, err := activeMemberRoleLocked(ctx, tx, vaultID, accountID)
	if err != nil {
		return err
	}
	if role != "owner" {
		return ErrNotOwner
	}
	return nil
}

// vaultRoleRank mirrors sync/permissions.go roleRank (roles v2 order).
// Unknown roles rank 0 — fail closed.
var vaultRoleRank = map[string]int{"viewer": 1, "clerk": 2, "editor": 3, "manager": 4, "owner": 5}

// requireOwnerOrManager applies the current custom policy after the existing
// preset gate. Member-management callers must also apply their target cap.
func requireOwnerOrManager(ctx context.Context, tx pgx.Tx, vaultID, accountID, permission string) (string, error) {
	role, err := activeMemberRoleLocked(ctx, tx, vaultID, accountID)
	if err != nil {
		return "", err
	}
	if role != "owner" && role != "manager" {
		return "", ErrNotOwner
	}
	if role == "manager" {
		allowed, err := rolepolicy.Allows(ctx, tx, vaultID, accountID, permission)
		if err != nil {
			return "", err
		}
		if !allowed {
			return "", ErrNotOwner
		}
	}
	return role, nil
}

// activeMemberRoleLocked reads (FOR UPDATE) the caller's active membership
// role, mapping absent vault / absent membership to the usual errors.
func activeMemberRoleLocked(ctx context.Context, tx pgx.Tx, vaultID, accountID string) (string, error) {
	var dummy string
	err := tx.QueryRow(ctx,
		`SELECT vault_id::text FROM vaults WHERE vault_id = $1::uuid FOR UPDATE`, vaultID).Scan(&dummy)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("read vault: %w", err)
	}

	var role string
	err = tx.QueryRow(ctx, `
		SELECT role FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
		 FOR UPDATE
	`, vaultID, accountID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	if err != nil {
		return "", fmt.Errorf("read membership: %w", err)
	}
	return role, nil
}

func lockActiveMembership(ctx context.Context, tx pgx.Tx, vaultID, accountID string) (string, error) {
	var dummy string
	err := tx.QueryRow(ctx,
		`SELECT vault_id::text FROM vaults WHERE vault_id = $1::uuid FOR UPDATE`, vaultID).Scan(&dummy)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("read vault: %w", err)
	}

	var role string
	err = tx.QueryRow(ctx, `
		SELECT role FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
		 FOR UPDATE
	`, vaultID, accountID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	if err != nil {
		return "", fmt.Errorf("read membership: %w", err)
	}
	return role, nil
}

// activeMemberAccountIDs lists the account ids of every accepted, un-revoked
// member. Read inside the caller's tx so the set is consistent with the
// mutation being committed; used to fan out post-commit membership-cache
// invalidation (see invalidateMembership).
func activeMemberAccountIDs(ctx context.Context, tx pgx.Tx, vaultID string) ([]string, error) {
	rows, err := tx.Query(ctx, `
		SELECT account_id::text FROM vault_members
		 WHERE vault_id = $1::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
	`, vaultID)
	if err != nil {
		return nil, fmt.Errorf("list member accounts: %w", err)
	}
	defer rows.Close()
	out := make([]string, 0, 4)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan member account: %w", err)
		}
		out = append(out, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate member accounts: %w", err)
	}
	return out, nil
}

func (s *Service) memberRole(ctx context.Context, vaultID, accountID string) (string, error) {
	var dummy string
	err := s.pool.QueryRow(ctx,
		`SELECT vault_id::text FROM vaults WHERE vault_id = $1::uuid`, vaultID).Scan(&dummy)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("read vault: %w", err)
	}

	var role string
	err = s.pool.QueryRow(ctx, `
		SELECT role FROM vault_members
		 WHERE vault_id = $1::uuid AND account_id = $2::uuid
		   AND revoked_at IS NULL AND accepted_at IS NOT NULL
	`, vaultID, accountID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	if err != nil {
		return "", fmt.Errorf("read membership: %w", err)
	}
	return role, nil
}

// countActiveOwners locks the entire active-owner row set of the vault
// FOR UPDATE in a deterministic order (id ASC) and returns the count
// observed under that lock.
//
// Concurrency fix (ENG #6): pre-fix, Leave / SetMemberRole / RevokeMember
// only held FOR UPDATE on the caller's own membership row. Two owners
// running Leave concurrently each saw "owner count = 2", each passed the
// `<= 1` last-owner gate, each revoked themselves → 0 owners. Same race
// in SetMemberRole demoting an owner and RevokeMember revoking another
// owner. Locking every active-owner row in a stable order — and doing it
// in the same tx before the count — serializes the three paths so the
// second tx blocks until the first commits, at which point its read sees
// the new count and the last-owner gate rejects correctly.
//
// The vault is already locked before any membership row. Two owners cannot
// each hold their own membership and wait on the other's; vault mutations
// serialize first, and then acquire the remaining owner rows in id order.
func countActiveOwners(ctx context.Context, tx pgx.Tx, vaultID string) (int, error) {
	var n int
	err := tx.QueryRow(ctx, `
		WITH locked AS (
			SELECT id FROM vault_members
			 WHERE vault_id = $1::uuid AND role = 'owner'
			   AND revoked_at IS NULL AND accepted_at IS NOT NULL
			 ORDER BY id
			 FOR UPDATE
		)
		SELECT COUNT(*) FROM locked
	`, vaultID).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("count owners: %w", err)
	}
	return n, nil
}

// countArchiveConcurrences returns the number of distinct CURRENTLY-ACTIVE
// owners who have logged an archive_concurred row for this vault.
//
// ARCH FIX #2 / ENG #7: pre-fix the query trusted every actor_id that ever
// logged a concurrence. A would-be-archived owner who concurred and was
// later revoked still counted toward the threshold, so a malicious
// surviving owner could revoke their dissenting peers, log their own
// concurrence, and trip the unanimity gate with stale votes from
// already-revoked owners. We now intersect the concurrence actors with
// the current active-owner set on every count.
//
// (We also note: this counter is monotonic in the audit log only —
// re-voting by the same active owner is idempotent via DISTINCT, but the
// row IS appended. That's a cosmetic clutter, not a security bug.)
func countArchiveConcurrences(ctx context.Context, tx pgx.Tx, vaultID string) (int, error) {
	var n int
	err := tx.QueryRow(ctx, `
		SELECT COUNT(DISTINCT log.actor_id)
		  FROM vault_audit_log log
		  JOIN vault_members vm
		    ON vm.vault_id   = log.vault_id
		   AND vm.account_id = log.actor_id
		 WHERE log.vault_id  = $1::uuid
		   AND log.kind      = 'archive_concurred'
		   AND log.actor_id IS NOT NULL
		   AND vm.role        = 'owner'
		   AND vm.revoked_at  IS NULL
		   AND vm.accepted_at IS NOT NULL
	`, vaultID).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("count concurrences: %w", err)
	}
	return n, nil
}

// nowMS is the server wall-clock in milliseconds, used by SEC FIX 4 to
// stamp vault_members.last_change_hlc_ms on legacy membership mutations so
// the chain fold's HLC arbitration treats real-time owner actions as the
// newest change vs any genuinely-older chain event.
func nowMS() int64 {
	return time.Now().UnixMilli()
}

func bumpEpoch(ctx context.Context, tx pgx.Tx, vaultID string) (int64, error) {
	// All membership mutations hold the vault lock. Keep the canonical owner
	// aligned when a co-owner leaves, is removed, or is demoted: account purge
	// relies on this pointer to distinguish owned books from shared access.
	if _, err := tx.Exec(ctx, `UPDATE vaults v SET owner_account_id=(
	 SELECT account_id FROM vault_members m WHERE m.vault_id=v.vault_id
	 AND m.role='owner' AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
	 ORDER BY m.last_change_hlc_ms DESC NULLS LAST,m.id DESC LIMIT 1)
	 WHERE v.vault_id=$1::uuid AND NOT EXISTS(SELECT 1 FROM vault_members m
	 WHERE m.vault_id=v.vault_id AND m.account_id=v.owner_account_id AND m.role='owner'
	 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)
	 AND EXISTS(SELECT 1 FROM vault_members m WHERE m.vault_id=v.vault_id
	 AND m.role='owner' AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)`, vaultID); err != nil {
		return 0, fmt.Errorf("repair canonical owner: %w", err)
	}
	var epoch int64
	err := tx.QueryRow(ctx, `
		UPDATE vaults SET vault_epoch = vault_epoch + 1
		 WHERE vault_id = $1::uuid RETURNING vault_epoch
	`, vaultID).Scan(&epoch)
	if err != nil {
		return 0, fmt.Errorf("bump epoch: %w", err)
	}
	return epoch, nil
}

// writeAudit appends a vault_audit_log row. Payload marshalled to JSONB;
// errors propagate up so the tx rolls back rather than silently dropping
// the audit row.
//
// Returns the auto-generated row id (used by Phase 4.1 server-emit code
// paths as the idempotency anchor for the corresponding event_id). All
// callers that don't emit may pass _ as the first return value.
func writeAudit(
	ctx context.Context,
	tx pgx.Tx,
	vaultID string,
	actorID *string,
	kind string,
	targetID *string,
	payload map[string]any,
) (int64, error) {
	var payloadJSON []byte
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return 0, fmt.Errorf("marshal audit payload: %w", err)
		}
		payloadJSON = b
	}
	var id int64
	err := tx.QueryRow(ctx, `
		INSERT INTO vault_audit_log (vault_id, actor_id, kind, target_id, payload)
		VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::jsonb)
		RETURNING id
	`, vaultID, actorID, kind, targetID, payloadJSON).Scan(&id)
	if err != nil {
		return 0, fmt.Errorf("insert audit: %w", err)
	}
	return id, nil
}

func isValidRole(role string) bool {
	switch role {
	case "owner", "manager", "editor", "clerk", "viewer":
		return true
	}
	return false
}

func newInviteToken() (string, error) {
	buf := make([]byte, inviteTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

// hashInviteToken returns the lowercase hex SHA-256 of the supplied
// plaintext invite token. We persist only this hash in
// vault_members.invite_token_hash; the plaintext is returned to the
// inviter exactly once (in the CreateInvite response URL) and lives on
// the invitee's device until they accept.
//
// THREAT-MODEL BOUNDARY
//   - The *device* (inviter, invitee) knows the plaintext token.
//   - The *server* DB only ever sees the hash at rest.
//   - The plaintext crosses the wire on three occasions only:
//     CreateInvite response (HTTPS, to the inviter),
//     GET /v1/vaults/invites/:token/info request (HTTPS, public),
//     POST /v1/vaults/invites/accept request body (HTTPS, authed).
//
// SHA-256 (not bcrypt/argon2) is deliberate: the input has ~256 bits of
// entropy (32 random bytes), so fast preimage / dictionary attack is
// not in scope. Length-extension is irrelevant — we never concatenate
// untrusted suffixes. Hex output matches the migration 008 backfill so
// CreateInvite rows and backfilled rows compare byte-for-byte.
func hashInviteToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// inviterNameSQL is the name an invitation introduces its sender by: their
// explicit Kaata display name, else the name they use in Kaata on their latest
// phone, and only then the Google/Apple profile name. Same order as the
// Members list; invitations used to show the provider name (audit #19).
// alias names the joined accounts row; a missing inviter yields an empty name.
func inviterNameSQL(alias string) string {
	return `COALESCE(NULLIF(` + alias + `.display_name, ''),
		       (SELECT i.self_name FROM installs i
		         WHERE i.account_id = ` + alias + `.id
		           AND i.self_name IS NOT NULL AND i.self_name <> ''
		         ORDER BY i.last_seen_at DESC
		         LIMIT 1),
		       NULLIF(` + alias + `.name, ''), '')`
}
