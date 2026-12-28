package sync

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
)

const rejectTransferOriginalPending = "transfer_original_pending"
const rejectTransferOriginalSettled = "transfer_original_settled"

// The original is read inside the existing vault and credit locks. A repeat of
// a committed reversal was resolved before reaching this check.
func checkTransferUndo(ctx context.Context, tx pgx.Tx, vault string, p *Projection, legs [2]entryCreatedPayload) (string, error) {
	original := legs[0].TransferUndoOf
	originalUUID, err := uuid.Parse(original)
	if err != nil || originalUUID == uuid.Nil || !ledgerUUID(original) {
		return rejectInvalidTransfer, nil
	}
	undo := uuid.NewSHA1(originalUUID, []byte("kaata:transfer-undo"))
	for _, leg := range legs {
		if leg.TransferID != undo.String() || leg.EntryID != uuid.NewSHA1(undo, []byte("entry:"+leg.TransferSide)).String() {
			return rejectInvalidTransfer, nil
		}
	}
	var originals [2]*EntryProjection
	for _, row := range p.Entries {
		if row.TransferID != original {
			continue
		}
		i := 0
		if row.TransferSide == "to" {
			i = 1
		} else if row.TransferSide != "from" {
			return rejectTransferConflict, nil
		}
		if originals[i] != nil || row.IsDeleted || row.DeletedAt != nil || row.DisputedAt != nil ||
			row.BillBalance || row.HawalaID != "" || row.ID == uuid.NewSHA1(originalUUID, []byte("entry:"+row.TransferSide)).String() {
			return rejectTransferConflict, nil
		}
		originals[i] = row
	}
	if originals[0] == nil || originals[1] == nil {
		return rejectTransferOriginalPending, nil
	}
	for _, leg := range legs {
		old := originals[0]
		if leg.TransferSide == "from" {
			old = originals[1]
		}
		oldMinor, err := credit.Minor(old.AmountAFN.String())
		newMinor, _ := credit.Minor(leg.AmountAFN.String())
		if err != nil || oldMinor != newMinor || old.RelationshipID != leg.RelationshipID || old.Currency != leg.Currency ||
			(old.BalanceExchange == "") != (leg.BalanceExchange == "") ||
			(old.BalanceExchange != "" && old.BalanceExchange == leg.BalanceExchange) {
			return rejectTransferConflict, nil
		}
		if old.IsSettled || old.SettledAt != nil {
			return rejectTransferOriginalSettled, nil
		}
		recorded := old.RecordedAtMS
		if recorded == 0 {
			recorded = old.CreatedAt
		}
		var settled bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events e JOIN vaults v ON v.vault_id=e.vault_id
		 WHERE e.vault_id=$1::uuid AND (e.relationship_id=$2::uuid OR e.target_id=$2::uuid)
		   AND e.event_type='entry_settled' AND e.redacted_at IS NULL
		   AND current_period_unit(e.vault_id,e.event_id,COALESCE(NULLIF(e.payload->>'currency',''),v.legacy_currency))=$3
		   AND CASE WHEN e.payload->>'settled_at_ms' ~ '^[0-9]{1,16}$' THEN (e.payload->>'settled_at_ms')::bigint END >= $4)`,
			vault, old.RelationshipID, old.Currency, recorded).Scan(&settled)
		if err != nil {
			return "", err
		}
		if settled {
			return rejectTransferOriginalSettled, nil
		}
	}
	return "", nil
}
