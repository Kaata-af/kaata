package sync

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/tabstate"
)

func entryMoveID(raw json.RawMessage) string {
	var tag struct {
		ID string `json:"entry_move_id"`
	}
	if json.Unmarshal(raw, &tag) != nil || !ledgerUUID(tag.ID) {
		return ""
	}
	return tag.ID
}

type entryMoveSource struct {
	Type         string      `json:"type"`
	Amount       json.Number `json:"amount_afn"`
	Currency     string      `json:"currency"`
	Note         *string     `json:"note"`
	Receipt      *string     `json:"receipt_method"`
	BusinessTime int64       `json:"occurred_at_ms"`
	Recorded     int64       `json:"recorded_at_ms"`
	again        bool
	stockDigest  string
	dropStock    bool
	stockIDs     []string
}

func (before entryMoveSource) matches(row *EntryProjection, legacy string) bool {
	amount, err := credit.Minor(before.Amount.String())
	if err != nil || amount <= 0 {
		return false
	}
	current, err := credit.Minor(row.AmountAFN.String())
	currency, recorded := row.Currency, row.RecordedAtMS
	if currency == "" {
		currency = legacy
	}
	if recorded == 0 {
		recorded = row.CreatedAt
	}
	return err == nil && amount == current && before.Type == row.Type && before.Currency == currency &&
		before.BusinessTime == row.CreatedAt && before.Recorded == recorded &&
		derefStr(before.Note) == derefStr(row.Note) && derefStr(before.Receipt) == derefStr(row.ReceiptMethod)
}

func decodeEntryMove(in PushInput) (entryMoveSource, entryCreatedPayload, bool) {
	var remove struct {
		Before      entryMoveSource `json:"move_before"`
		Again       bool            `json:"record_again"`
		StockDigest string          `json:"record_again_stock_sha256"`
		DropStock   bool            `json:"record_again_drop_stock"`
		StockIDs    []string        `json:"record_again_stock_ids"`
	}
	var replacement entryCreatedPayload
	if len(in.Events) != 2 || in.ReadmissionInviteID != "" || !ledgerUUID(in.VaultID) {
		return remove.Before, replacement, false
	}
	a, b := in.Events[0], in.Events[1]
	if json.Unmarshal(a.Payload, &remove) != nil {
		return remove.Before, replacement, false
	}
	remove.Before.again, remove.Before.stockDigest, remove.Before.dropStock = remove.Again, remove.StockDigest, remove.DropStock
	remove.Before.stockIDs = remove.StockIDs
	aClock := HLC{PMS: a.HLC.PhysicalMS, L: a.HLC.Logical, DID: a.HLC.DeviceID}
	bClock := HLC{PMS: b.HLC.PhysicalMS, L: b.HLC.Logical, DID: b.HLC.DeviceID}
	order := CompareHLC(aClock, bClock)
	if a.EventType != EventEntryDeleted || b.EventType != EventEntryCreated ||
		!ledgerUUID(a.EventID) || !ledgerUUID(b.EventID) || a.EventID == b.EventID ||
		entryMoveID(a.Payload) != a.EventID || entryMoveID(b.Payload) != a.EventID ||
		!ledgerUUID(derefStr(a.TargetID)) || !ledgerUUID(derefStr(b.TargetID)) || derefStr(a.TargetID) == derefStr(b.TargetID) ||
		!ledgerUUID(derefStr(a.RelationshipID)) || !ledgerUUID(derefStr(b.RelationshipID)) || (!remove.Again && derefStr(a.RelationshipID) == derefStr(b.RelationshipID)) ||
		!ledgerUUID(a.HLC.DeviceID) || a.HLC.DeviceID != b.HLC.DeviceID ||
		(!remove.Again && order >= 0) || (remove.Again && order <= 0) ||
		derefStr(a.ActorAccountID) != derefStr(b.ActorAccountID) ||
		(derefStr(a.ActorAccountID) != "" && derefStr(a.ActorAccountID) != in.AccountID) ||
		derefStr(a.SignerDevicePubkeyB64) != derefStr(b.SignerDevicePubkeyB64) ||
		a.SchemaVersion != 1 || b.SchemaVersion != 1 || verifiedEventSigner(in.VaultID, &a) == nil || verifiedEventSigner(in.VaultID, &b) == nil ||
		!limitedPayload(a.Payload, "entry_move_id", "move_before", "record_again", "record_again_stock_sha256", "record_again_drop_stock", "record_again_stock_ids") ||
		!limitedPayload(b.Payload, "entry_move_id", "entry_id", "relationship_id", "type", "amount_afn", "currency", "note", "receipt_method", "occurred_at_ms", "recorded_at_ms") ||
		json.Unmarshal(b.Payload, &replacement) != nil || !validRecordAgainInventory(in, remove.Before) {
		return remove.Before, replacement, false
	}
	minor, err := credit.Minor(replacement.AmountAFN.String())
	valid := err == nil && minor > 0 && minor <= 999999999999 && replacement.EntryID == derefStr(b.TargetID) &&
		replacement.RelationshipID == derefStr(b.RelationshipID) && credit.ValidCurrency(replacement.Currency) &&
		(replacement.Type == "payment" || replacement.Type == "debt") &&
		(replacement.ReceiptMethod == nil || replacement.Type == "payment") &&
		replacement.OccurredAtMS > 0 && replacement.OccurredAtMS <= 8_640_000_000_000_000 &&
		replacement.RecordedAtMS != nil && *replacement.RecordedAtMS > 0 && *replacement.RecordedAtMS <= b.HLC.PhysicalMS
	return remove.Before, replacement, valid
}

func prepareEntryMove(ctx context.Context, tx pgx.Tx, in PushInput, role string, high int64, scopes map[string]bool, state *creditProjection, legacy string) (*PushResponse, error) {
	refuse := func(reason string) (*PushResponse, error) {
		return rejectTransfer(in, high, RejectedEvent{Reason: reason}), nil
	}
	before, replacement, valid := decodeEntryMove(in)
	if !valid {
		return refuse("invalid_entry_move")
	}
	a, b := in.Events[0], in.Events[1]
	var existing int
	var replacementUsed bool
	if err := tx.QueryRow(ctx, `SELECT
		(SELECT COUNT(*) FROM events WHERE event_id IN ($1::uuid,$2::uuid)),
		EXISTS(SELECT 1 FROM events WHERE redacted_at IS NULL
		AND (COALESCE(local_target_id,target_id::text)=$3 OR payload->>'entry_id'=$3)
		AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_accepted','entry_disputed'))`,
		a.EventID, b.EventID, replacement.EntryID).Scan(&existing, &replacementUsed); err != nil {
		return nil, err
	}
	if existing > 0 {
		for _, event := range in.Events {
			match, err := creditDuplicateMatches(ctx, tx, in.VaultID, event)
			if err != nil {
				return nil, err
			}
			if !match {
				return refuse("entry_move_changed")
			}
		}
		return &PushResponse{Accepted: []AcceptedEvent{}, Duplicates: []string{a.EventID, b.EventID}, Rejected: []RejectedEvent{}, VaultServerSeqHigh: high}, nil
	}
	if replacementUsed {
		return refuse("entry_move_changed")
	}
	if !CheckEventPermissionByRole(role, EventEntryDeleted) {
		return rejectTransfer(in, high, RejectedEvent{Reason: "insufficient_role", CurrentRole: role, RequiredRole: RequiredRoleFor(EventEntryDeleted)}), nil
	}
	projection, err := state.load(ctx, tx, in.VaultID)
	if err != nil {
		return nil, err
	}
	row := projection.Entries[derefStr(a.TargetID)]
	if row == nil || row.IsDeleted || row.DeletedAt != nil || row.RelationshipID != derefStr(a.RelationshipID) || !before.matches(row, legacy) {
		return refuse("entry_move_changed")
	}
	removeClock := HLC{PMS: a.HLC.PhysicalMS, L: a.HLC.Logical, DID: a.HLC.DeviceID}
	for _, field := range []HLC{row.hlcAmount, row.hlcNote, row.hlcType, row.hlcOccurredAt} {
		if CompareHLC(removeClock, field) <= 0 {
			return refuse("entry_move_changed")
		}
	}
	if row.ReceiptMethodHLC != nil && CompareHLC(removeClock, *row.ReceiptMethodHLC) <= 0 {
		return refuse("entry_move_changed")
	}
	switch {
	case row.HawalaID != "":
		return refuse("entry_move_hawala")
	case row.TransferID != "":
		return refuse("transfer_immutable")
	case row.BillBalance:
		return refuse("bill_required")
	case row.IsSettled || row.SettledAt != nil:
		return refuse("entry_move_settled")
	case row.DisputedAt != nil:
		return refuse("entry_move_changed")
	}
	from, to := projection.Relationships[row.RelationshipID], projection.Relationships[replacement.RelationshipID]
	if from == nil || to == nil {
		return refuse("entry_move_pending")
	}
	if (!before.again && from.UserBID == to.UserBID) || from.ArchivedAt != nil || to.ArchivedAt != nil ||
		!visibleCustomer(projection.Users[from.UserBID]) || !visibleCustomer(projection.Users[to.UserBID]) {
		return refuse("entry_move_archived")
	}
	if scopes[from.ID] || scopes[to.ID] {
		return refuse("entry_move_shared")
	}
	for _, target := range []struct {
		id, currency string
		recorded     int64
	}{{from.ID, before.Currency, before.Recorded}, {to.ID, replacement.Currency, *replacement.RecordedAtMS}} {
		var shared, settled bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(
			SELECT 1 FROM tab_parties p JOIN tabs t ON t.id=p.tab_id
			WHERE p.vault_id=$1::uuid AND p.relationship_id=$2::uuid AND (
				t.closed_at IS NULL OR CASE WHEN `+tabstate.UnjoinedInvitationSQL+` THEN
					EXISTS (SELECT 1 FROM tab_entries e WHERE e.tab_id=t.id AND e.kind='opening'
						AND e.status='pending' AND e.voided_by_entry_id IS NULL)
				ELSE t.currency=$3 AND (p.linked_at_ms IS NULL OR p.linked_at_ms >= $4) END)),
			EXISTS(SELECT 1 FROM events e JOIN vaults v ON v.vault_id=e.vault_id
				WHERE e.vault_id=$1::uuid AND (e.relationship_id=$2::uuid OR e.target_id=$2::uuid) AND e.event_type='entry_settled'
				AND e.redacted_at IS NULL AND current_period_unit(e.vault_id,e.event_id,COALESCE(NULLIF(e.payload->>'currency',''),v.legacy_currency))=$3
				AND CASE WHEN e.payload->>'settled_at_ms' ~ '^[0-9]{1,16}$' THEN (e.payload->>'settled_at_ms')::bigint END >= $4)`,
			in.VaultID, target.id, target.currency, target.recorded).Scan(&shared, &settled); err != nil {
			return nil, err
		}
		if shared {
			return refuse("entry_move_shared")
		}
		if settled {
			return refuse("entry_move_settled")
		}
	}
	enabled, err := explicitBookCurrencies(ctx, tx, in.VaultID)
	if err != nil {
		return nil, err
	}
	if enabled != nil && !slices.Contains(enabled, replacement.Currency) {
		return refuse("entry_move_currency")
	}
	var stock, attachment, cash bool
	var stockMutation string
	err = tx.QueryRow(ctx, `SELECT
		EXISTS(SELECT 1 FROM inventory_records WHERE vault_id=$1::uuid AND id=$2::uuid AND kind='private' AND `+cashStockFilter+`),
		EXISTS(SELECT 1 FROM tally_attachments WHERE vault_id=$1::uuid AND entry_id=$2::uuid AND private_event_id IS NOT NULL AND removed_at IS NULL),
		EXISTS(SELECT 1 FROM cashbook_records WHERE vault_id=$1::uuid AND id=$2::uuid::text AND kind='private' AND is_current),
		COALESCE((SELECT mutation_id::text FROM inventory_records WHERE vault_id=$1::uuid AND id=$2::uuid AND kind='private' AND is_current),'')`,
		in.VaultID, derefStr(a.TargetID)).Scan(&stock, &attachment, &cash, &stockMutation)
	if err != nil {
		return nil, err
	}
	switch {
	case before.again && stockMutation != "" && (stock || len(before.stockIDs) > 0) && !slices.Contains(before.stockIDs, stockMutation):
		return refuse("entry_move_stock")
	case stock && (!before.again || (before.stockDigest == "" && !before.dropStock)):
		return refuse("entry_move_stock")
	case attachment && !before.again:
		return refuse("entry_move_attachment")
	case cash && !before.again:
		return refuse("entry_move_cash")
	}
	return nil, nil
}
