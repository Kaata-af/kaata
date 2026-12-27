package vaults

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/connectionnotice"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	ErrInvitationEnded    = errors.New("invitation ended")
	ErrInvitationAccepted = errors.New("invitation already accepted")
)

type SentInvitation struct {
	InviteID       string    `json:"invite_id"`
	Kind           string    `json:"kind"`
	AccountID      string    `json:"account_id,omitempty"`
	Name           string    `json:"name,omitempty"`
	PictureURL     string    `json:"picture_url,omitempty"`
	Role           string    `json:"role"`
	CustomRoleName string    `json:"custom_role_name,omitempty"`
	InvitedAt      time.Time `json:"invited_at"`
	ExpiresAt      time.Time `json:"expires_at"`
	CanWithdraw    bool      `json:"can_withdraw"`
}

// A selector refers to exactly one issuance. Never send a bearer or hash to
// the management UI. Email-bound legacy links have a separate delivery flow.
const sentIDSQL = `COALESCE(vm.invite_request_id::text,'link_'||vm.id::text)`
const sentKindSQL = `(vm.invite_request_id IS NOT NULL OR (vm.invite_token_hash IS NOT NULL AND vm.invite_email IS NULL))`
const sentOpenSQL = `vm.accepted_at IS NULL AND vm.readmission_consented_at IS NULL
 AND vm.revoked_at IS NULL AND vm.invite_expires_at>clock_timestamp()
 AND v.archived_at IS NULL AND v.purged_at IS NULL
 AND ((vm.invite_request_id IS NULL AND vm.role IN ('editor','clerk','viewer'))
 OR (recipient.id IS NOT NULL AND inviter.id IS NOT NULL AND vault_owner.id IS NOT NULL AND ` + liveAccountInviteStateSQL + `))`
const sentJoinsSQL = ` JOIN vaults v ON v.vault_id=vm.vault_id
 LEFT JOIN accounts inviter ON inviter.id=vm.invited_by
 LEFT JOIN accounts recipient ON recipient.id=vm.invite_account_id
 LEFT JOIN accounts vault_owner ON vault_owner.id=v.owner_account_id `
const managerMayWithdrawSQL = `(vm.role IN ('editor','clerk','viewer') AND vm.invite_custom_role_id IS NULL AND vm.readmission_from_id IS NULL)`

func (s *Service) attachSentInvitations(ctx context.Context, account string, listings []VaultListing) error {
	byVault := map[string]*VaultListing{}
	var ids []string
	for i := range listings {
		l := &listings[i]
		if (l.Role == "owner" || l.Role == "manager") && !l.Visibility.HideMembers {
			ids = append(ids, l.VaultID)
			byVault[l.VaultID] = l
		}
	}
	if len(ids) == 0 {
		return nil
	}
	// The outer join distinguishes no open invitations from no permission.
	rows, err := s.pool.Query(ctx, `SELECT authority.vault_id::text, i.item
 FROM vault_members authority
 LEFT JOIN LATERAL (
 SELECT jsonb_build_object('invite_id',`+sentIDSQL+`,'kind',CASE WHEN vm.invite_request_id IS NULL THEN 'link' ELSE 'account' END,
 'account_id',recipient.id,'name',`+inviterNameSQL("recipient")+`,'picture_url',recipient.picture_url,
 'role',vm.role,'custom_role_name',cr.name,'invited_at',vm.invited_at,'expires_at',vm.invite_expires_at,
 'can_withdraw',authority.role='owner' OR `+managerMayWithdrawSQL+`) AS item,vm.invited_at,vm.id
 FROM vault_members vm `+sentJoinsSQL+`
 LEFT JOIN vault_custom_roles cr ON authority.role='owner' AND cr.id=vm.invite_custom_role_id
 WHERE vm.vault_id=authority.vault_id AND `+sentKindSQL+` AND `+sentOpenSQL+`
 ) i ON TRUE
 WHERE authority.vault_id=ANY($1::uuid[]) AND authority.account_id=$2::uuid
 AND authority.accepted_at IS NOT NULL AND authority.revoked_at IS NULL
 AND (authority.role='owner' OR (authority.role='manager' AND `+inviteManagerCapabilitySQL+`
 AND NOT vault_limited(authority.vault_id,authority.account_id)))
 ORDER BY i.invited_at DESC,i.id DESC`, ids, account)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var item *SentInvitation
		if err := rows.Scan(&id, &item); err != nil {
			return err
		}
		l := byVault[id]
		if l.SentInvitations == nil {
			l.SentInvitations = &[]SentInvitation{}
		}
		if item != nil {
			*l.SentInvitations = append(*l.SentInvitations, *item)
		}
	}
	return rows.Err()
}

func (s *Service) WithdrawMemberInvitation(ctx context.Context, vault, caller, selector string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Match acceptance and decline: lock referenced accounts in UUID order,
	// then the vault and membership. Re-read state after waiting for the locks.
	ids := []string{caller}
	if _, direct := accountInviteSelector("v_" + selector); direct {
		var recipient, inviter string
		err = tx.QueryRow(ctx, `SELECT invite_account_id::text,COALESCE(invited_by::text,'') FROM vault_members
   WHERE vault_id=$1::uuid AND invite_request_id=$2::uuid`, vault, selector).Scan(&recipient, &inviter)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if recipient != "" {
			ids = append(ids, recipient)
		}
		if inviter != "" {
			ids = append(ids, inviter)
		}
	}
	states, err := lockInviteAccounts(ctx, tx, ids...)
	if err != nil {
		return err
	}
	if !states[caller].active {
		return ErrNotMember
	}
	role, err := requireOwnerOrManager(ctx, tx, vault, caller, rolepolicy.VaultMembers)
	if err != nil {
		return err
	}
	var member int64
	var target *string
	var accepted, withdrawn, open, allowed bool
	err = tx.QueryRow(ctx, `SELECT vm.id,vm.invite_account_id::text,
 vm.accepted_at IS NOT NULL OR vm.readmission_consented_at IS NOT NULL,
 vm.revoked_reason IS NOT DISTINCT FROM 'invite_withdrawn',`+sentOpenSQL+`,`+managerMayWithdrawSQL+`
 FROM vault_members vm `+sentJoinsSQL+` WHERE vm.vault_id=$1::uuid AND `+sentKindSQL+` AND `+sentIDSQL+`=$2 FOR UPDATE OF vm`, vault, selector).
		Scan(&member, &target, &accepted, &withdrawn, &open, &allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInvitationEnded
	}
	if err != nil {
		return err
	}
	if role != "owner" && !allowed {
		return ErrNotOwner
	}
	if accepted {
		return ErrInvitationAccepted
	}
	if withdrawn {
		return nil
	}
	if !open {
		return ErrInvitationEnded
	}
	if _, err = tx.Exec(ctx, `UPDATE vault_members SET revoked_at=NOW(),revoked_by=$2::uuid,
 revoked_reason='invite_withdrawn',updated_at=NOW() WHERE id=$1`, member, caller); err != nil {
		return err
	}
	if target != nil {
		if err = connectionnotice.Handled(ctx, tx, "vault_invite_requested", selector); err != nil {
			return err
		}
		if err = connectionnotice.Add(ctx, tx, connectionnotice.Notice{Kind: "vault_invite_cancelled", SourceID: selector, RecipientID: *target, ActorID: caller, VaultID: vault}); err != nil {
			return err
		}
	}
	if _, err = writeAudit(ctx, tx, vault, &caller, "invite_withdrawn", target, map[string]any{"invite_id": selector}); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `UPDATE vaults SET vault_epoch=vault_epoch+1 WHERE vault_id=$1::uuid`, vault); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (h *Handler) WithdrawMemberInvitation(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vault := vaultIDFromURL(w, r)
	if vault == "" {
		return
	}
	if err := h.svc.WithdrawMemberInvitation(r.Context(), vault, claims.AccountID, chi.URLParam(r, "invite_id")); err != nil {
		writeServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
