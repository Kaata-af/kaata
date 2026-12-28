package sync

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
)

const cashStockFilter = `is_current AND kind IN ('private','shared')
	AND data->>'voided'='false' AND jsonb_array_length(data->'stock')>0`

func checkCashTally(ctx context.Context, tx pgx.Tx, vault, kind, id string, mark *cashMark) error {
	var err error
	if kind == "private" {
		err = checkPrivateCashTally(ctx, tx, vault, id, mark)
	} else {
		err = checkSharedCashTally(ctx, tx, vault, id, mark)
	}
	if err != nil {
		return err
	}
	// Returning products and credit sales linked to stock are already known
	// non-cash movements, even if the client has no inventory subscription.
	var goods bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_records
		WHERE vault_id=$1::uuid AND kind=$2 AND id=$3::uuid AND `+cashStockFilter+`)`,
		vault, kind, id).Scan(&goods)
	if err != nil {
		return err
	}
	if goods {
		return errCashbookConflict
	}
	return nil
}

// Only the matching entry and whole-book switches affect this amount.
// Replay HLC-ordered intervals between server-sequence switch boundaries,
// including compensating switches, just as we do for the full ledger.
func checkPrivateCashTally(ctx context.Context, tx pgx.Tx, vault, id string, mark *cashMark) error {
	rows, err := tx.Query(ctx, `SELECT e.event_id::text,e.event_type,e.hlc_physical_ms,e.hlc_logical,
		e.hlc_device_id::text,e.payload,v.legacy_currency,e.server_seq
		FROM events e JOIN vaults v ON v.vault_id=e.vault_id
		WHERE e.vault_id=$1::uuid AND e.redacted_at IS NULL AND (
			e.event_type='rial_toman_switched' OR
			(e.event_type='entry_created' AND e.payload->>'entry_id'=$2) OR
			(e.event_type IN ('entry_amended','entry_deleted') AND COALESCE(e.local_target_id,e.target_id::text)=$2))
		ORDER BY e.server_seq`, vault, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	var events []LedgerEvent
	for rows.Next() {
		event := LedgerEvent{VaultID: vault, TargetID: id}
		if err := rows.Scan(&event.EventID, &event.EventType, &event.HLC.PMS, &event.HLC.L,
			&event.HLC.DID, &event.Payload, &event.LegacyCurrency, &event.ServerSeq); err != nil {
			return err
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	p := NewProjection()
	for _, event := range orderedLedger(events) {
		if event.EventType == EventEntryCreated && p.Entries[id] != nil {
			return errCashbookConflict
		}
		if err := applyOne(&p, &event); err != nil {
			return errCashbookConflict
		}
	}
	entry := p.Entries[id]
	if entry == nil {
		// Offline replicas can upload a decision before the signed ledger.
		return errInventoryParentMissing
	}
	amount, err := credit.Minor(entry.AmountAFN.String())
	if err != nil || amount != mark.AmountMinor || entry.Currency != mark.Currency || entry.CreatedAt != mark.OccurredAt ||
		entry.IsDeleted || entry.DeletedAt != nil || entry.DisputedAt != nil || entry.ReceiptMethod != nil ||
		entry.BillBalance || entry.HawalaID != "" || entry.TransferID != "" || entry.TransferSide != "" ||
		(mark.Direction == "out" && entry.Type != "debt") || (mark.Direction == "in" && entry.Type != "payment") {
		return errCashbookConflict
	}
	return nil
}

func checkSharedCashTally(ctx context.Context, tx pgx.Tx, vault, id string, mark *cashMark) error {
	// A mark belongs only to the requesting book. A confirmed receipt method
	// on the shared entry itself is authoritative for both sides.
	var valid bool
	err := tx.QueryRow(ctx, `SELECT e.kind='entry' AND e.status IN ('accepted','recorded')
		AND e.voided_by_entry_id IS NULL AND e.removal_state IS DISTINCT FROM 'approved'
		AND e.receipt_method IS NULL AND t.currency=$3 AND e.amount_minor=$4 AND e.occurred_at_ms=$5
		AND (CASE WHEN (p.role='a' AND e.direction='a_to_b') OR (p.role='b' AND e.direction='b_to_a')
			THEN 'out' ELSE 'in' END)=$6
		FROM tab_entries e JOIN tabs t ON t.id=e.tab_id JOIN tab_parties p ON p.tab_id=e.tab_id
		WHERE p.vault_id=$1::uuid AND e.id=$2::uuid AND p.joined_at IS NOT NULL
			AND p.relationship_id IS NOT NULL FOR SHARE OF e,p`,
		vault, id, mark.Currency, mark.AmountMinor, mark.OccurredAt, mark.Direction).Scan(&valid)
	if errors.Is(err, pgx.ErrNoRows) {
		return errInventoryParentMissing
	}
	if err != nil {
		return err
	}
	if !valid {
		return errCashbookConflict
	}
	return nil
}
