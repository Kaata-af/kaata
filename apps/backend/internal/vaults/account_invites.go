package vaults

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/admininvite"
	"github.com/matee/kaata-backend/internal/connectionnotice"
	"github.com/matee/kaata-backend/internal/memberreadmission"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	ErrInviteRecipientUnavailable = errors.New("recipient is unavailable")
	ErrInviteAlreadyMember        = errors.New("this person is already a member")
	ErrMemberReadmissionRequired  = errors.New("a previously removed member needs a new owner-signed admission")
	ErrInviteRoleConflict         = errors.New("a pending invitation already exists with a different role")
	ErrInvalidInviteAccount       = errors.New("target_account_id must be a uuid")
	ErrInviteSelf                 = errors.New("cannot invite yourself")
)

const maxPendingAccountInvites = 20
const maxAccountInviteInbox = 50

type CreateAccountInviteInput struct {
	CustomRoleID                                 string
	VaultID, InviterAccID, TargetAccountID, Role string
	ReadmitRemoved                               bool
	AdminAuthorization                           *admininvite.Authorization
}

type AccountInviteResult struct {
	InviteID          string    `json:"invite_id"`
	InviteToken       string    `json:"invite_token"`
	Delivery          string    `json:"delivery"`
	ExpiresAt         time.Time `json:"expires_at"`
	MemberReadmission bool      `json:"member_readmission,omitempty"`
}

func accountInviteResult(id string, expiry time.Time) AccountInviteResult {
	return AccountInviteResult{InviteID: id, InviteToken: "v_" + id, Delivery: "in_app", ExpiresAt: expiry}
}

// Exact UUID selectors cannot be confused with the 43-character random tokens
// used by link/email invitations. Possession of a selector grants no authority.
func accountInviteSelector(token string) (string, bool) {
	if len(token) != 38 || !strings.HasPrefix(token, "v_") {
		return "", false
	}
	id, err := uuid.Parse(token[2:])
	if err != nil || id == uuid.Nil || id.String() != token[2:] {
		return "", false
	}
	return id.String(), true
}

type inviteAccountState struct{ active, discoverable bool }

// Account locks precede vault/member locks, matching deletion and sign-in.
// UPDATE also serializes different vaults inviting the same recipient so the
// inbox cap is hard, and protects the discoverability check until insertion.
func lockInviteAccounts(ctx context.Context, tx pgx.Tx, ids ...string) (map[string]inviteAccountState, error) {
	rows, err := tx.Query(ctx, `SELECT id::text,disabled_at IS NULL AND pending_delete_at IS NULL,discovery_enabled
 FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, ids)
	if err != nil {
		return nil, fmt.Errorf("lock invitation accounts: %w", err)
	}
	defer rows.Close()
	states := map[string]inviteAccountState{}
	for rows.Next() {
		var id string
		var state inviteAccountState
		if err := rows.Scan(&id, &state.active, &state.discoverable); err != nil {
			return nil, err
		}
		states[id] = state
	}
	return states, rows.Err()
}

func accountInviteVaultAvailable(ctx context.Context, tx pgx.Tx, vaultID string) (bool, error) {
	var available bool
	err := tx.QueryRow(ctx, `SELECT v.archived_at IS NULL AND v.purged_at IS NULL
 AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
 FROM vaults v JOIN accounts a ON a.id=v.owner_account_id WHERE v.vault_id=$1::uuid`, vaultID).Scan(&available)
	return available, err
}

func accountInviteMembershipConflict(ctx context.Context, tx pgx.Tx, vaultID, targetID string) error {
	var member, removed bool
	if err := tx.QueryRow(ctx, `SELECT
 EXISTS(SELECT 1 FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid AND accepted_at IS NOT NULL AND revoked_at IS NULL),
 EXISTS(SELECT 1 FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid AND accepted_at IS NOT NULL AND revoked_at IS NOT NULL)`, vaultID, targetID).Scan(&member, &removed); err != nil {
		return err
	}
	if member {
		return ErrInviteAlreadyMember
	}
	// A server witness cannot resurrect removed chain membership. Keep this
	// path closed until coordinated owner-signed readmission is supported.
	if removed {
		return ErrMemberReadmissionRequired
	}
	return nil
}

func (s *Service) CreateAccountInvite(ctx context.Context, in CreateAccountInviteInput) (AccountInviteResult, error) {
	parsed, err := uuid.Parse(in.TargetAccountID)
	if err != nil || parsed == uuid.Nil || parsed.String() != in.TargetAccountID {
		return AccountInviteResult{}, ErrInvalidInviteAccount
	}
	if in.InviterAccID == in.TargetAccountID {
		return AccountInviteResult{}, ErrInviteSelf
	}
	if in.Role != "manager" && in.Role != "editor" && in.Role != "clerk" && in.Role != "viewer" {
		return AccountInviteResult{}, ErrInvalidRole
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountInviteResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	states, err := lockInviteAccounts(ctx, tx, in.InviterAccID, in.TargetAccountID)
	if err != nil {
		return AccountInviteResult{}, err
	}
	if !states[in.InviterAccID].active {
		return AccountInviteResult{}, ErrNotMember
	}
	inviterRole, err := requireOwnerOrManager(ctx, tx, in.VaultID, in.InviterAccID, rolepolicy.VaultMembers)
	if err != nil {
		return AccountInviteResult{}, err
	}
	var adminJSON []byte
	if err := validateInviteCustomRole(ctx, tx, in.VaultID, inviterRole, in.Role, in.CustomRoleID); err != nil {
		return AccountInviteResult{}, err
	}
	var adminOwner, adminChange, adminUpdated any
	if in.Role == "manager" {
		if inviterRole != "owner" {
			return AccountInviteResult{}, ErrNotOwner
		}
		adminJSON, adminOwner, adminChange, adminUpdated, err = validateAdminInvite(ctx, tx, in.AdminAuthorization, in.VaultID, in.InviterAccID, in.TargetAccountID)
		if err != nil {
			return AccountInviteResult{}, err
		}
	} else if in.AdminAuthorization != nil {
		return AccountInviteResult{}, ErrInvalidAdminAuthorization
	}
	available, err := accountInviteVaultAvailable(ctx, tx, in.VaultID)
	if err != nil {
		return AccountInviteResult{}, err
	}
	if !available {
		return AccountInviteResult{}, ErrInviteNotFound
	}
	if !states[in.TargetAccountID].active {
		return AccountInviteResult{}, ErrInviteRecipientUnavailable
	}
	var readmissionFrom, readmissionOwner, readmissionOwnerChange *int64
	if conflict := accountInviteMembershipConflict(ctx, tx, in.VaultID, in.TargetAccountID); conflict != nil {
		if !errors.Is(conflict, ErrMemberReadmissionRequired) || !in.ReadmitRemoved {
			return AccountInviteResult{}, conflict
		}
		if inviterRole != "owner" {
			return AccountInviteResult{}, ErrNotOwner
		}
		var sourceID, ownerID, ownerChange int64
		if err := tx.QueryRow(ctx, `SELECT id FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid
 AND accepted_at IS NOT NULL AND revoked_at IS NOT NULL ORDER BY revoked_at DESC,id DESC LIMIT 1`, in.VaultID, in.TargetAccountID).Scan(&sourceID); err != nil {
			return AccountInviteResult{}, err
		}
		if err := tx.QueryRow(ctx, `SELECT id,COALESCE(last_change_hlc_ms,0) FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid
 AND role='owner' AND accepted_at IS NOT NULL AND revoked_at IS NULL`, in.VaultID, in.InviterAccID).Scan(&ownerID, &ownerChange); err != nil {
			return AccountInviteResult{}, err
		}
		readmissionFrom, readmissionOwner = &sourceID, &ownerID
		readmissionOwnerChange = &ownerChange
	}
	// Retire unusable requests, including an ordinary invite left pending
	// when someone joined another way and was later removed. The owner can
	// replace it with a readmission, which requires separate consent.
	if _, err := tx.Exec(ctx, `UPDATE vault_members vm SET revoked_at=NOW(),revoked_reason='invite_no_longer_valid',updated_at=NOW()
 WHERE vm.vault_id=$1::uuid AND vm.invite_account_id=$2::uuid AND vm.accepted_at IS NULL AND vm.revoked_at IS NULL
	AND (vm.invite_expires_at<=NOW() OR NOT (`+pendingAdminInviteSQL+`) OR (vm.readmission_from_id IS NULL AND $3::bigint IS NOT NULL)
 OR (vm.readmission_from_id IS NOT NULL AND NOT (`+memberreadmission.PendingSQL+`)) OR NOT EXISTS(SELECT 1 FROM vault_members authority JOIN accounts a ON a.id=authority.account_id
 WHERE authority.vault_id=vm.vault_id AND authority.account_id=vm.invited_by AND authority.accepted_at IS NOT NULL
 AND authority.revoked_at IS NULL AND authority.role IN ('owner','manager') AND `+inviteManagerCapabilitySQL+`
 AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL))`, in.VaultID, in.TargetAccountID, readmissionFrom); err != nil {
		return AccountInviteResult{}, err
	}
	var id, role, pendingInviter, pendingCustomRole string
	var pendingSource *int64
	var consented bool
	var expiry time.Time
	err = tx.QueryRow(ctx, `SELECT invite_request_id::text,role,invite_expires_at,readmission_from_id,
 COALESCE(invited_by::text,''),readmission_consented_at IS NOT NULL,COALESCE(invite_custom_role_id::text,'') FROM vault_members
 WHERE vault_id=$1::uuid AND invite_account_id=$2::uuid AND accepted_at IS NULL AND revoked_at IS NULL
	AND invite_expires_at>NOW() FOR UPDATE`, in.VaultID, in.TargetAccountID).Scan(&id, &role, &expiry, &pendingSource, &pendingInviter, &consented, &pendingCustomRole)
	if err == nil {
		if (pendingSource == nil) != (readmissionFrom == nil) || (pendingSource != nil && *pendingSource != *readmissionFrom) {
			return AccountInviteResult{}, ErrMemberReadmissionRequired
		}
		if role == in.Role && pendingCustomRole == in.CustomRoleID {
			// A lost create reply retries the same invitation, even after opt-out.
			result := accountInviteResult(id, expiry)
			result.MemberReadmission = pendingSource != nil
			return result, nil
		}
		// An older client retrying the underlying preset cannot widen an
		// existing limited invitation. The recipient must decline it first.
		if (pendingCustomRole != "" && in.CustomRoleID == "") || consented || (pendingInviter != in.InviterAccID && inviterRole != "owner") {
			return AccountInviteResult{}, ErrInviteRoleConflict
		}
		// A confirmed role change needs fresh consent. Retire the old selector
		// in this transaction so a failed replacement leaves the old grant live.
		if _, err := tx.Exec(ctx, `UPDATE vault_members SET revoked_at=NOW(),revoked_by=$2::uuid,
 revoked_reason='invite_replaced',updated_at=NOW() WHERE invite_request_id=$1::uuid`, id, in.InviterAccID); err != nil {
			return AccountInviteResult{}, err
		}
		if err := connectionnotice.Handled(ctx, tx, "vault_invite_requested", id); err != nil {
			return AccountInviteResult{}, err
		}
		if err := connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_invite_cancelled", SourceID: id, RecipientID: in.TargetAccountID, ActorID: in.InviterAccID, VaultID: in.VaultID}); err != nil {
			return AccountInviteResult{}, err
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return AccountInviteResult{}, err
	}
	if !states[in.TargetAccountID].discoverable {
		// Discovery opt-out hides the directory, not an established friendship.
		// Account locks still protect activity and friendship mutations; this
		// alternative grants no membership and does not bypass inviter authority.
		var friends bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM account_friendships
 WHERE account_low_id=LEAST($1::uuid,$2::uuid) AND account_high_id=GREATEST($1::uuid,$2::uuid)
 AND status='accepted')`, in.InviterAccID, in.TargetAccountID).Scan(&friends); err != nil {
			return AccountInviteResult{}, err
		}
		if !friends {
			return AccountInviteResult{}, ErrInviteRecipientUnavailable
		}
	}
	var vaultPending, recipientPending int
	// Count every unexpired pending request, including temporarily inactive
	// invitations: restoring an account/role must not overflow the bounded inbox.
	if err := tx.QueryRow(ctx, `SELECT
 COUNT(*) FILTER (WHERE vault_id=$1::uuid),COUNT(*) FILTER (WHERE invite_account_id=$2::uuid)
 FROM vault_members WHERE invite_request_id IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL
 AND invite_expires_at>NOW() AND (vault_id=$1::uuid OR invite_account_id=$2::uuid)`, in.VaultID, in.TargetAccountID).Scan(&vaultPending, &recipientPending); err != nil {
		return AccountInviteResult{}, err
	}
	if vaultPending >= maxPendingAccountInvites || recipientPending >= maxAccountInviteInbox {
		return AccountInviteResult{}, ErrTooManyPendingInvites
	}
	id, expiry = uuid.NewString(), time.Now().UTC().Truncate(time.Microsecond).Add(inviteTTL)
	if in.Role == "manager" {
		expiry = time.UnixMilli(in.AdminAuthorization.Grant.ExpiresAtMS)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO vault_members(vault_id,role,invited_by,invite_account_id,invite_request_id,invite_expires_at,readmission_from_id,readmission_owner_member_id,readmission_owner_change_ms,admin_authorization,admin_invite_owner_member_id,admin_invite_owner_change_ms,admin_invite_owner_updated_at,invite_custom_role_id)
	VALUES($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7,$8,$9,$10,$11,$12,$13,NULLIF($14,'')::uuid)`, in.VaultID, in.Role, in.InviterAccID, in.TargetAccountID, id, expiry, readmissionFrom, readmissionOwner, readmissionOwnerChange, adminJSON, adminOwner, adminChange, adminUpdated, in.CustomRoleID); err != nil {
		return AccountInviteResult{}, err
	}
	auditMeta := map[string]any{"kind": "account", "role": in.Role, "invite_id": id}
	if in.CustomRoleID != "" {
		auditMeta["custom_role_id"] = in.CustomRoleID
	}
	if _, err := writeAudit(ctx, tx, in.VaultID, &in.InviterAccID, "invite_issued", &in.TargetAccountID, auditMeta); err != nil {
		return AccountInviteResult{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE vaults SET vault_epoch=vault_epoch+1 WHERE vault_id=$1::uuid`, in.VaultID); err != nil {
		return AccountInviteResult{}, err
	}
	if err := connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_invite_requested", SourceID: id, RecipientID: in.TargetAccountID, ActorID: in.InviterAccID, VaultID: in.VaultID, Detail: in.Role}); err != nil {
		return AccountInviteResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AccountInviteResult{}, err
	}
	result := accountInviteResult(id, expiry)
	result.MemberReadmission = readmissionFrom != nil
	return result, nil
}

// Shared by authenticated preview and inbox reads. Discovery itself is not
// rechecked: turning it off stops new requests, not already-issued requests.
const liveAccountInviteSQL = `vm.invite_account_id=$1::uuid AND ` + liveAccountInviteStateSQL

const inviteManagerCapabilitySQL = `(authority.custom_role_id IS NULL OR EXISTS(
 SELECT 1 FROM vault_custom_roles cr WHERE cr.id=authority.custom_role_id AND '` + rolepolicy.VaultMembers + `'=ANY(cr.permissions)))`

const liveAccountInviteStateSQL = `vm.invite_request_id IS NOT NULL
	AND vm.accepted_at IS NULL AND vm.revoked_at IS NULL AND vm.invite_expires_at>NOW()
	AND ` + pendingAdminInviteSQL + `
 AND v.archived_at IS NULL AND v.purged_at IS NULL
 AND inviter.disabled_at IS NULL AND inviter.pending_delete_at IS NULL
 AND recipient.disabled_at IS NULL AND recipient.pending_delete_at IS NULL
 AND vault_owner.disabled_at IS NULL AND vault_owner.pending_delete_at IS NULL
 AND EXISTS(SELECT 1 FROM vault_members authority WHERE authority.vault_id=vm.vault_id
  AND authority.account_id=vm.invited_by AND authority.accepted_at IS NOT NULL
  AND authority.revoked_at IS NULL AND authority.role IN ('owner','manager') AND ` + inviteManagerCapabilitySQL + `)
 AND ((vm.readmission_from_id IS NULL AND NOT EXISTS(SELECT 1 FROM vault_members existing WHERE existing.vault_id=vm.vault_id
  AND existing.account_id=vm.invite_account_id AND existing.accepted_at IS NOT NULL))
 OR (` + memberreadmission.PendingSQL + `))`

func (s *Service) AccountInviteInfo(ctx context.Context, accountID, inviteID string) (InviteInfoResult, error) {
	if _, ok := accountInviteSelector("v_" + inviteID); !ok {
		return InviteInfoResult{}, ErrInviteNotFound
	}
	var out InviteInfoResult
	var email string
	var expiry time.Time
	err := s.pool.QueryRow(ctx, `SELECT v.name,vm.role,`+inviterNameSQL("inviter")+`,COALESCE(inviter.email,''),vm.invite_expires_at,
 CASE WHEN vm.readmission_from_id IS NOT NULL THEN 'member_readmission' ELSE '' END
 FROM vault_members vm JOIN vaults v ON v.vault_id=vm.vault_id
 JOIN accounts inviter ON inviter.id=vm.invited_by
 JOIN accounts recipient ON recipient.id=vm.invite_account_id
 JOIN accounts vault_owner ON vault_owner.id=v.owner_account_id
 WHERE `+liveAccountInviteSQL+` AND vm.invite_request_id=$2::uuid`, accountID, inviteID).
		Scan(&out.VaultName, &out.Role, &out.InviterName, &email, &expiry, &out.Kind)
	if errors.Is(err, pgx.ErrNoRows) {
		return InviteInfoResult{}, ErrInviteNotFound
	}
	if err != nil {
		return InviteInfoResult{}, err
	}
	out.InviterEmailRedacted, out.ExpiresAt = redactEmail(email), expiry.UTC().Format(time.RFC3339)
	return out, nil
}

func (s *Service) DeclineAccountInvite(ctx context.Context, accountID, inviteID string) error {
	if _, ok := accountInviteSelector("v_" + inviteID); !ok {
		return ErrInviteNotFound
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var vaultID, inviterID string
	err = tx.QueryRow(ctx, `SELECT vault_id::text,COALESCE(invited_by::text,'') FROM vault_members
 WHERE invite_request_id=$1::uuid AND invite_account_id=$2::uuid`, inviteID, accountID).Scan(&vaultID, &inviterID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInviteNotFound
	}
	if err != nil {
		return err
	}
	// Match invite creation and acceptance: take the account locks before
	// the vault lock. Inserting the notice also references the inviter.
	accounts := []string{accountID}
	if inviterID != "" {
		accounts = append(accounts, inviterID)
	}
	states, err := lockInviteAccounts(ctx, tx, accounts...)
	if err != nil {
		return err
	}
	if !states[accountID].active {
		return ErrInviteNotFound
	}
	if _, err := tx.Exec(ctx, `SELECT 1 FROM vaults WHERE vault_id=$1::uuid FOR UPDATE`, vaultID); err != nil {
		return err
	}
	var unexpired bool
	var currentInviter string
	err = tx.QueryRow(ctx, `UPDATE vault_members SET revoked_at=NOW(),revoked_by=$2::uuid,revoked_reason='declined',updated_at=NOW()
 WHERE invite_request_id=$1::uuid AND invite_account_id=$2::uuid AND accepted_at IS NULL AND revoked_at IS NULL
 RETURNING invite_expires_at>NOW(),COALESCE(invited_by::text,'')`, inviteID, accountID).Scan(&unexpired, &currentInviter)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInviteNotFound
	}
	if err != nil {
		return err
	}
	if unexpired && currentInviter == inviterID && states[inviterID].active {
		if _, err := tx.Exec(ctx, `INSERT INTO account_connection_notifications(event_kind,source_id,recipient_account_id,actor_account_id,actor_label,vault_label,vault_id)
 SELECT 'vault_invite_rejected',$1::uuid,$2::uuid,actor.id,`+inviterNameSQL("actor")+`,v.name,v.vault_id
 FROM vaults v JOIN accounts actor ON actor.id=$3::uuid WHERE v.vault_id=$4::uuid
 AND v.archived_at IS NULL AND v.purged_at IS NULL
 AND EXISTS(SELECT 1 FROM vault_members authority WHERE authority.vault_id=v.vault_id
  AND authority.account_id=$2::uuid AND authority.accepted_at IS NOT NULL AND authority.revoked_at IS NULL
  AND authority.role IN ('owner','manager') AND `+inviteManagerCapabilitySQL+`)`, inviteID, inviterID, accountID, vaultID); err != nil {
			return err
		}
	}
	if err := connectionnotice.Handled(ctx, tx, "vault_invite_requested", inviteID); err != nil {
		return err
	}
	if err := connectionnotice.Handled(ctx, tx, "vault_member_return_requested", inviteID); err != nil {
		return err
	}
	if _, err := writeAudit(ctx, tx, vaultID, &accountID, "invite_declined", &accountID, map[string]any{"invite_id": inviteID}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) listPendingAccountInvites(ctx context.Context, accountID string) ([]PendingInvite, error) {
	rows, err := s.pool.Query(ctx, `SELECT vm.invite_request_id::text,vm.vault_id::text,v.name,
 `+inviterNameSQL("inviter")+`,vm.role,vm.invited_at,vm.invite_expires_at
 FROM vault_members vm JOIN vaults v ON v.vault_id=vm.vault_id
 JOIN accounts inviter ON inviter.id=vm.invited_by
 JOIN accounts recipient ON recipient.id=vm.invite_account_id
 JOIN accounts vault_owner ON vault_owner.id=v.owner_account_id
 WHERE `+liveAccountInviteSQL+` ORDER BY vm.invited_at DESC LIMIT $2`, accountID, maxAccountInviteInbox)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]PendingInvite, 0)
	for rows.Next() {
		var p PendingInvite
		if err := rows.Scan(&p.InviteID, &p.VaultID, &p.VaultName, &p.InviterName, &p.Role, &p.InvitedAt, &p.ExpiresAt); err != nil {
			return nil, err
		}
		p.InviteToken = "v_" + p.InviteID
		out = append(out, p)
	}
	return out, rows.Err()
}

// Resolve the recipient before any attempt/audit mutation. Lock both account
// identities before the vault so deletion, opt-out, and acceptance serialize.
// A completed acceptance only needs the recipient lock: later inviter removal
// must not break a lost-response retry of a still-active membership.
func lockAccountInviteForAccept(ctx context.Context, tx pgx.Tx, inviteID, recipientID string) (string, error) {
	var inviter string
	var accepted bool
	err := tx.QueryRow(ctx, `SELECT COALESCE(invited_by::text,''),accepted_at IS NOT NULL
 FROM vault_members WHERE invite_request_id=$1::uuid AND invite_account_id=$2::uuid`, inviteID, recipientID).Scan(&inviter, &accepted)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrInviteNotFound
	}
	if err != nil {
		return "", err
	}
	ids := []string{recipientID}
	if !accepted {
		if inviter == "" {
			return "", ErrInviteNotFound
		}
		ids = append(ids, inviter)
	}
	states, err := lockInviteAccounts(ctx, tx, ids...)
	if err != nil {
		return "", err
	}
	if !states[recipientID].active || (!accepted && !states[inviter].active) {
		return "", ErrInviteNotFound
	}
	if accepted {
		return "", nil
	}
	return inviter, nil
}
