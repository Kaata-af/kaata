package rolepolicy

import "context"

type InventoryAccess string

const (
	InventoryHidden InventoryAccess = "hidden"
	InventoryView   InventoryAccess = "view"
	InventoryUse    InventoryAccess = "use"
	InventoryManage InventoryAccess = "manage"
	InventoryLegacy InventoryAccess = "legacy"
)

// InventoryAccessForRole describes the owner's grant envelope; it does not
// grant a seat, access to other parts of the ledger, or a premium benefit.
func InventoryAccessForRole(role string, grant InventoryAccess) InventoryAccess {
	if role == "owner" {
		return InventoryManage
	}
	switch role {
	case "manager", "editor", "clerk", "viewer":
	default:
		return InventoryHidden
	}
	switch grant {
	case InventoryManage:
		switch role {
		case "viewer":
			return InventoryView
		case "clerk":
			return InventoryUse
		default:
			return InventoryManage
		}
	case InventoryUse:
		if role == "viewer" {
			return InventoryView
		}
		return InventoryUse
	case InventoryView, InventoryLegacy:
		return grant
	default:
		return InventoryHidden
	}
}

func EditableInventoryAccess(grant InventoryAccess) bool {
	switch grant {
	case InventoryHidden, InventoryView, InventoryUse, InventoryManage:
		return true
	default:
		return false
	}
}

// ReadInventoryAccess follows the caller's active, full-visibility seat check
// under the same transaction. NULL is reserved for seats from before migration.
func ReadInventoryAccess(ctx context.Context, q Querier, vaultID, accountID string) (InventoryAccess, error) {
	var role string
	var grant InventoryAccess
	err := q.QueryRow(ctx, `SELECT role, COALESCE(inventory_access,'legacy') FROM vault_members
	 WHERE vault_id=$1::uuid AND account_id=$2::uuid AND accepted_at IS NOT NULL
	 AND revoked_at IS NULL`, vaultID, accountID).Scan(&role, &grant)
	return InventoryAccessForRole(role, grant), err
}
