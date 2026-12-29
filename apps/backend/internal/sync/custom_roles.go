package sync

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

// Attachments, inventory and transactions are outside signed event sync. Bind
// each request to the current account, seat and device. The caller uses a
// single repeatable-read snapshot for reads. Writes follow the same account
// -> credit -> vault lock order as role changes and financial admission.
func activeBookSeat(ctx context.Context, tx pgx.Tx, vault, account, device string, write bool) (string, rolepolicy.Visibility, error) {
	return bookSeat(ctx, tx, vault, account, device, write, false)
}

func bookSeat(ctx context.Context, tx pgx.Tx, vault, account, device string, write, allowArchivedOwner bool) (string, rolepolicy.Visibility, error) {
	var vis rolepolicy.Visibility
	accountSQL := `SELECT 1 FROM accounts WHERE id=$1::uuid AND disabled_at IS NULL AND pending_delete_at IS NULL`
	seatSQL := `SELECT m.role FROM vaults v JOIN vault_members m USING(vault_id)
 WHERE v.vault_id=$1::uuid AND (v.archived_at IS NULL OR ($3 AND m.role='owner' AND m.account_id=v.owner_account_id)) AND v.purged_at IS NULL
   AND m.account_id=$2::uuid AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL`
	if write {
		accountSQL += " FOR SHARE"
		seatSQL += " FOR SHARE OF v,m"
	}
	var one int
	if err := tx.QueryRow(ctx, accountSQL, account).Scan(&one); errors.Is(err, pgx.ErrNoRows) {
		return "", vis, ErrNotMember
	} else if err != nil {
		return "", vis, err
	}
	if write {
		if err := credit.Lock(ctx, tx, vault); err != nil {
			return "", vis, err
		}
	}
	if !write {
		if err := credit.CheckBookVersion(ctx, tx, vault); err != nil {
			return "", vis, err
		}
	}
	var role string
	if err := tx.QueryRow(ctx, seatSQL, vault, account, allowArchivedOwner).Scan(&role); errors.Is(err, pgx.ErrNoRows) {
		return "", vis, ErrNotMember
	} else if err != nil {
		return "", vis, err
	}
	if err := checkReadmittedDevice(ctx, tx, vault, account, device); err != nil {
		return "", vis, err
	}
	vis, err := rolepolicy.ReadVisibility(ctx, tx, vault, account)
	return role, vis, err
}

// Repeat the visibility check under the same lock used by role changes.
// The compatibility preflight can have run before a concurrent downgrade.
func creditReaderRole(w http.ResponseWriter, r *http.Request, tx pgx.Tx, vaultID, accountID string) (string, bool) {
	var role string
	var limited bool
	err := tx.QueryRow(r.Context(), `SELECT m.role, vault_limited(m.vault_id,m.account_id)
		FROM vault_members m JOIN vaults v ON v.vault_id=m.vault_id
		WHERE m.vault_id=$1::uuid AND m.account_id=$2::uuid AND m.accepted_at IS NOT NULL
		AND m.revoked_at IS NULL AND (v.archived_at IS NULL OR m.role='owner')`, vaultID, accountID).Scan(&role, &limited)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeMembershipDenied(w, ErrNotMember)
	case err != nil:
		httpx.Error(w, http.StatusInternalServerError, "storage unavailable")
	case limited:
		writeMembershipDenied(w, ErrVisibilityRestricted)
	default:
		return role, true
	}
	return "", false
}

// Credit configuration routes hold the credit lock, also taken by custom
// role mutations, so a save cannot race a newly committed restriction.
func allowVaultSettings(w http.ResponseWriter, r *http.Request, tx pgx.Tx, vaultID, accountID, role string) bool {
	if role == "owner" {
		return true
	}
	if role == "manager" {
		allowed, err := rolepolicy.Allows(r.Context(), tx, vaultID, accountID, rolepolicy.VaultSettings)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "storage unavailable")
			return false
		}
		if allowed {
			return true
		}
	}
	httpx.ErrorCode(w, http.StatusForbidden, "insufficient_role", "permission to change Kaata settings required")
	return false
}

// These actions narrow a current membership's preset. Their rank and
// historical signer checks still apply independently to every event.
func customRolePermission(eventType string) string {
	switch eventType {
	case EventEntryCreated:
		return rolepolicy.EntryCreate
	case EventEntryAmended, EventEntrySettled:
		return rolepolicy.EntryAmend
	case EventEntryDeleted:
		return rolepolicy.EntryDelete
	case EventPersonAdded:
		return rolepolicy.PersonAdd
	case EventPersonRenamed, EventPersonPhoneChanged, EventPersonDefaultCurrencySet, EventPersonNoteSet,
		EventPersonArchived, EventPersonUnarchived:
		return rolepolicy.PersonEdit
	case EventGroupCreated, EventGroupRenamed, EventGroupArchived, EventPersonGroupSet:
		return rolepolicy.GroupManage
	case EventTallyNoteAdded:
		return rolepolicy.TallyNoteAdd
	case EventTallyNoteRemoved:
		return rolepolicy.TallyNoteRemove
	case EventShopProfileUpdated, EventVaultSettingSet:
		return rolepolicy.VaultSettings
	case EventVaultMemberAdded, EventVaultMemberRoleChng, EventVaultMemberRemoved:
		return rolepolicy.VaultMembers
	default:
		return ""
	}
}
