package sync

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/connectionnotice"
)

// Account deletion locks account before vault. Push must acquire every account
// FK it may write in that order too, including relayed authors and membership
// fold references. Original NULL actors stay NULL and acquire no actor lock.
func lockPushAccounts(ctx context.Context, tx pgx.Tx, in PushInput) (map[uuid.UUID]bool, error) {
	caller, err := uuid.Parse(in.AccountID)
	if err != nil {
		return nil, ErrNotMember
	}
	ids := map[uuid.UUID]bool{caller: true}
	add := func(raw string) {
		if id, err := uuid.Parse(raw); err == nil {
			ids[id] = true
		}
	}
	notifyAdmins := false
	for _, ev := range in.Events {
		if ev.EventType == EventVaultMemberRemoved {
			notifyAdmins = true
		}
		if ev.ActorAccountID != nil {
			add(*ev.ActorAccountID)
		}
		if IsMembershipEventType(ev.EventType) {
			var p struct {
				AccountID         string `json:"account_id"`
				OwnershipTransfer *struct {
					Authorization struct {
						Grant struct {
							FromAccountID string `json:"from_account_id"`
						} `json:"grant"`
					} `json:"authorization"`
				} `json:"ownership_transfer"`
				Witness *struct {
					InviterAccountID string `json:"inviter_account_id"`
				} `json:"witness"`
			}
			if json.Unmarshal(ev.Payload, &p) == nil {
				add(p.AccountID)
				if p.OwnershipTransfer != nil {
					add(p.OwnershipTransfer.Authorization.Grant.FromAccountID)
				}
				if p.Witness != nil {
					add(p.Witness.InviterAccountID)
				}
			}
		}
	}
	if notifyAdmins {
		admins, err := connectionnotice.AdminAccounts(ctx, tx, in.VaultID)
		if err != nil {
			return nil, err
		}
		for _, id := range admins {
			add(id)
		}
	}
	keys := make([]string, 0, len(ids))
	for id := range ids {
		keys = append(keys, id.String())
	}
	lock := "FOR KEY SHARE"
	if in.hawala != nil {
		// bookPermissions rechecks the active account under this lock.
		lock = "FOR SHARE"
	}
	if in.ReadmissionInviteID != "" {
		// Serialize the accepting account with sign-in and deletion while the
		// approval revalidates the exact install and registered key.
		lock = "FOR UPDATE"
	}
	rows, err := tx.Query(ctx, `SELECT id::text, pending_delete_at IS NOT NULL FROM accounts
		WHERE id=ANY($1::uuid[]) ORDER BY id `+lock, keys)
	if err != nil {
		return nil, fmt.Errorf("lock push accounts: %w", err)
	}
	defer rows.Close()
	locked := make(map[uuid.UUID]bool, len(ids))
	for rows.Next() {
		var id string
		var pending bool
		if err := rows.Scan(&id, &pending); err != nil {
			return nil, fmt.Errorf("scan locked push account: %w", err)
		}
		if id == caller.String() && pending {
			return nil, ErrNotMember
		}
		locked[uuid.MustParse(id)] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("lock push accounts: %w", err)
	}
	if !locked[caller] {
		return nil, ErrNotMember
	}
	return locked, nil
}
