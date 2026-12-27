package sync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func isRecordAgain(in PushInput) bool {
	var marker struct {
		Again bool `json:"record_again"`
	}
	return len(in.Events) == 2 && json.Unmarshal(in.Events[0].Payload, &marker) == nil && marker.Again
}

func validRecordAgainInventory(in PushInput, before entryMoveSource) bool {
	if len(before.stockIDs) > 2 || (len(before.stockIDs) != 0 && !before.again) {
		return false
	}
	for _, id := range before.stockIDs {
		if !ledgerUUID(id) {
			return false
		}
	}
	if before.stockDigest == "" {
		return len(in.recordAgainStock) == 0 && (!before.dropStock || before.again)
	}
	if !before.again || before.dropStock || len(in.recordAgainStock) == 0 {
		return false
	}
	hash := sha256.Sum256(in.recordAgainStock)
	if hex.EncodeToString(hash[:]) != before.stockDigest {
		return false
	}
	stock, valid := parseInventory("private", in.recordAgainStock)
	return valid && stock.BaseRevision == 0 && stock.MutationID == in.Events[1].EventID
}

// The replacement's creation already exists in this transaction. Move the
// private media before the original's ordinary tombstone triggers its purge.
func moveRecordAgainMedia(ctx context.Context, tx pgx.Tx, in PushInput) error {
	remove, replace := in.Events[0], in.Events[1]
	_, err := tx.Exec(ctx, `UPDATE tally_attachments SET entry_id=$3::uuid,private_event_id=$4::uuid
	  WHERE vault_id=$1::uuid AND entry_id=$2::uuid AND private_event_id IS NOT NULL AND removed_at IS NULL`,
		in.VaultID, derefStr(remove.TargetID), derefStr(replace.TargetID), replace.EventID)
	return err
}

func saveRecordAgainInventory(ctx context.Context, tx pgx.Tx, in PushInput) error {
	stock, valid := parseInventory("private", in.recordAgainStock)
	if !valid {
		return errInventoryConflict
	}
	permissions, err := bookPermissions(ctx, tx, in.VaultID, in.AccountID, in.DeviceID, true)
	if err != nil {
		return err
	}
	create := slices.Contains(permissions, rolepolicy.EntryCreate)
	edit := slices.Contains(permissions, rolepolicy.EntryAmend)
	access, err := inventoryPermissions(ctx, tx, in.VaultID, in.AccountID, create, edit)
	if err != nil {
		return err
	}
	if !create || !access.use {
		return errInventoryDenied
	}
	_, _, err = saveInventory(ctx, tx, in.VaultID, in.AccountID, "private", derefStr(in.Events[1].TargetID), stock, edit)
	return err
}

func recordAgainInventoryRefusal(err error) string {
	switch {
	case errors.Is(err, errInventoryDenied), errors.Is(err, errInventoryConflict), errors.Is(err, errInventoryParentMissing), errors.Is(err, gold.ErrRequired):
		return "entry_move_stock"
	default:
		return ""
	}
}
