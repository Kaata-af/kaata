package sync

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/tabstate"
)

const (
	rejectInvalidTransfer  = "invalid_transfer"
	rejectTransferConflict = "transfer_conflict"
	rejectTransferPrivate  = "transfer_requires_private_accounts"
	rejectTransferPending  = "transfer_customer_pending"
	rejectTransferRequired = "transfer_required"
	rejectTransferEdit     = "transfer_immutable"
)

// Transfers, entry moves and hawala corrections occupy adjacent sequences in one vault.
// Defer a group spanning the boundary, or let the complete group through
// when it starts the page so small limits still advance the cursor.
func trimTransferPage(events []PulledEvent, limit int) []PulledEvent {
	if len(events) <= limit {
		return events
	}
	type posting struct {
		TransferID string `json:"transfer_id"`
		HawalaID   string `json:"hawala_id"`
		ChangeID   string `json:"hawala_change_id"`
		Count      int    `json:"hawala_change_count"`
	}
	a, b := events[limit-1], events[limit]
	remove, create := a, b
	if a.EventType == EventEntryCreated {
		remove, create = b, a
	}
	if remove.EventType == EventEntryDeleted && create.EventType == EventEntryCreated && a.DeviceID == b.DeviceID &&
		b.ServerSeq == a.ServerSeq+1 && ledgerUUID(remove.EventID) &&
		entryMoveID(remove.Payload) == remove.EventID && entryMoveID(create.Payload) == remove.EventID {
		if limit == 1 {
			return events[:2]
		}
		return events[:limit-1]
	}
	var left, right posting
	if a.EventType != EventEntryCreated || b.EventType != EventEntryCreated ||
		json.Unmarshal(a.Payload, &left) != nil || json.Unmarshal(b.Payload, &right) != nil {
		return events[:limit]
	}
	if left.TransferID != "" && left.TransferID == right.TransferID {
		if limit == 1 {
			return events[:2]
		}
		return events[:limit-1]
	}
	if left != right || left.TransferID != "" || left.Count < 2 || left.Count > maxHawalaChangeLegs ||
		!ledgerUUID(left.HawalaID) || !ledgerUUID(left.ChangeID) || left.HawalaID == left.ChangeID ||
		a.DeviceID != b.DeviceID || b.ServerSeq != a.ServerSeq+1 {
		return events[:limit]
	}
	matches := func(i int) bool {
		ev := events[i]
		var leg posting
		return ev.EventType == EventEntryCreated && ev.DeviceID == a.DeviceID &&
			ev.ServerSeq == a.ServerSeq+int64(i-limit+1) && json.Unmarshal(ev.Payload, &leg) == nil && leg == left
	}
	start := limit - 1
	for start > 0 && limit-start < left.Count-1 && matches(start-1) {
		start--
	}
	end := start + left.Count
	if end > len(events) {
		return events[:limit]
	}
	for i := limit + 1; i < end; i++ {
		if !matches(i) {
			return events[:limit]
		}
	}
	if start == 0 {
		return events[:end]
	}
	return events[:start]
}

// Validate both signed envelopes, including the numeric JSON representation
// and the metadata old clients ignore. Compare money in exact minor units.
func decodeTransfer(in PushInput) ([2]entryCreatedPayload, bool) {
	var legs [2]entryCreatedPayload
	if len(in.Events) != 2 || in.ReadmissionInviteID != "" || !ledgerUUID(in.VaultID) || !ledgerUUID(in.AccountID) {
		return legs, false
	}
	a, b := in.Events[0], in.Events[1]
	if a.EventID == b.EventID || a.HLC.DeviceID != b.HLC.DeviceID ||
		!ledgerUUID(a.HLC.DeviceID) || derefStr(a.SignerDevicePubkeyB64) != derefStr(b.SignerDevicePubkeyB64) ||
		derefStr(a.ActorAccountID) != derefStr(b.ActorAccountID) {
		return legs, false
	}
	var amounts [2]int64
	for i, ev := range in.Events {
		leg := &legs[i]
		if ev.EventType != EventEntryCreated || ev.SchemaVersion != 1 || !ledgerUUID(ev.EventID) ||
			(ev.ActorAccountID != nil && *ev.ActorAccountID != in.AccountID) ||
			!limitedPayload(ev.Payload, "entry_id", "relationship_id", "type", "amount_afn", "currency", "note",
				"occurred_at_ms", "recorded_at_ms", "transfer_id", "transfer_undo_of", "transfer_side", "balance_exchange") ||
			json.Unmarshal(ev.Payload, leg) != nil || !ledgerUUID(leg.TransferID) ||
			!ledgerUUID(leg.EntryID) || leg.EntryID != derefStr(ev.TargetID) ||
			!ledgerUUID(leg.RelationshipID) || leg.RelationshipID != derefStr(ev.RelationshipID) ||
			!((leg.TransferSide == "from" && leg.Type == "debt") || (leg.TransferSide == "to" && leg.Type == "payment")) ||
			leg.OccurredAtMS <= 0 || leg.OccurredAtMS > 8_640_000_000_000_000 ||
			leg.RecordedAtMS == nil || *leg.RecordedAtMS <= 0 || *leg.RecordedAtMS > 8_640_000_000_000_000 ||
			!credit.ValidCurrency(leg.Currency) || verifiedEventSigner(in.VaultID, &ev) == nil {
			return legs, false
		}
		minor, err := credit.Minor(leg.AmountAFN.String())
		if err != nil || minor <= 0 || minor > 999999999999 {
			return legs, false
		}
		amounts[i] = minor
	}
	x, y := legs[0], legs[1]
	exchange := x.BalanceExchange != "" || y.BalanceExchange != ""
	if exchange {
		if x.RelationshipID != y.RelationshipID || x.Currency == y.Currency || gold.Metal(x.Currency) || gold.Metal(y.Currency) ||
			!((x.BalanceExchange == "source" && y.BalanceExchange == "destination") ||
				(x.BalanceExchange == "destination" && y.BalanceExchange == "source")) {
			return legs, false
		}
	} else if x.RelationshipID == y.RelationshipID {
		return legs, false
	}
	return legs, x.TransferID == y.TransferID && x.TransferUndoOf == y.TransferUndoOf && x.TransferSide != y.TransferSide &&
		x.EntryID != y.EntryID &&
		x.OccurredAtMS == y.OccurredAtMS && *x.RecordedAtMS == *y.RecordedAtMS &&
		(x.Currency != y.Currency || amounts[0] == amounts[1])
}

func rejectTransfer(in PushInput, high int64, rejection RejectedEvent) *PushResponse {
	out := &PushResponse{Accepted: []AcceptedEvent{}, Duplicates: []string{}, VaultServerSeqHigh: high}
	for _, ev := range in.Events {
		rejection.EventID = ev.EventID
		out.Rejected = append(out.Rejected, rejection)
	}
	return out
}

func refuseTransferCredit(ctx context.Context, tx pgx.Tx, in PushInput, high int64, refusedID string, overLimit bool) (*PushResponse, error) {
	if _, err := tx.Exec(ctx, "ROLLBACK TO SAVEPOINT transfer_pair"); err != nil {
		return nil, err
	}
	// Fence both event IDs, but only report the customer whose limit was hit.
	for _, ev := range in.Events {
		if err := recordCreditRefusal(ctx, tx, in.VaultID, ev, in.AccountID, overLimit && ev.EventID == refusedID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return rejectTransfer(in, high, RejectedEvent{Reason: "credit_limit_exceeded"}), nil
}

// Called under the same entry, credit and vault locks as push. Only a retry of
// BOTH original events can succeed after a contact was archived or shared.
func prepareTransfer(ctx context.Context, tx pgx.Tx, in PushInput, role string, high int64, scopes map[string]bool, state *creditProjection) (*PushResponse, error) {
	refuse := func(reason string) (*PushResponse, error) {
		return rejectTransfer(in, high, RejectedEvent{Reason: reason}), nil
	}
	legs, valid := decodeTransfer(in)
	if !valid {
		return refuse(rejectInvalidTransfer)
	}
	// Probe event UUIDs through the primary key separately from the two
	// indexed, book-scoped entry lookups. Include orphan edits and deletes
	// that a backdated transfer could otherwise activate on just one side.
	var used, eventCollision, entryCollision bool
	err := tx.QueryRow(ctx, `SELECT
		EXISTS (SELECT 1 FROM events WHERE vault_id=$1::uuid AND event_type='entry_created'
			AND payload ? 'transfer_id' AND payload->>'transfer_id'=$2),
		EXISTS (SELECT 1 FROM events WHERE event_id IN ($3::uuid,$4::uuid)),
		EXISTS (SELECT 1 FROM events WHERE vault_id=$1::uuid AND redacted_at IS NULL
			AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled','entry_disputed','entry_accepted')
			AND (COALESCE(local_target_id,target_id::text) IN ($5,$6) OR payload->>'entry_id' IN ($5,$6)))`,
		in.VaultID, legs[0].TransferID, in.Events[0].EventID, in.Events[1].EventID,
		legs[0].EntryID, legs[1].EntryID).Scan(&used, &eventCollision, &entryCollision)
	if err != nil {
		return nil, err
	}
	if used {
		for _, ev := range in.Events {
			match, err := creditDuplicateMatches(ctx, tx, in.VaultID, ev)
			if err != nil {
				return nil, err
			}
			if !match {
				return refuse(rejectTransferConflict)
			}
		}
		return &PushResponse{Accepted: []AcceptedEvent{}, Duplicates: []string{in.Events[0].EventID, in.Events[1].EventID},
			Rejected: []RejectedEvent{}, VaultServerSeqHigh: high}, nil
	}
	if eventCollision || entryCollision {
		return refuse(rejectTransferConflict)
	}
	if !CheckEventPermissionByRole(role, EventEntryCreated) {
		return rejectTransfer(in, high, RejectedEvent{Reason: "insufficient_role", CurrentRole: role, RequiredRole: RequiredRoleFor(EventEntryCreated)}), nil
	}
	if scopes[legs[0].RelationshipID] || scopes[legs[1].RelationshipID] {
		return refuse(rejectTransferPrivate)
	}
	p, err := state.load(ctx, tx, in.VaultID)
	if err != nil {
		return nil, err
	}
	if legs[0].TransferUndoOf != "" {
		reason, err := checkTransferUndo(ctx, tx, in.VaultID, p, legs)
		if err != nil {
			return nil, err
		}
		if reason != "" {
			return refuse(reason)
		}
	}
	if legs[0].BalanceExchange != "" {
		enabled, err := explicitBookCurrencies(ctx, tx, in.VaultID)
		if err != nil {
			return nil, err
		}
		if enabled != nil && (!slices.Contains(enabled, legs[0].Currency) || !slices.Contains(enabled, legs[1].Currency)) {
			return refuse(rejectTransferConflict)
		}
	}
	for i, leg := range legs {
		rel := p.Relationships[leg.RelationshipID]
		if rel == nil || p.Users[rel.UserBID] == nil {
			// A parent added offline may still be in the ordinary outbox.
			return refuse(rejectTransferPending)
		}
		if rel.VaultID != in.VaultID || rel.ArchivedAt != nil || !visibleCustomer(p.Users[rel.UserBID]) {
			return refuse(rejectTransferPrivate)
		}
		if i == 1 && leg.BalanceExchange == "" && rel.UserBID == p.Relationships[legs[0].RelationshipID].UserBID {
			return refuse(rejectInvalidTransfer)
		}
		// Closed links permit new private rows. Reject a stale offline row
		// that would fall behind a shared opening and disappear on one side.
		var blocked bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM tab_parties p JOIN tabs t ON t.id=p.tab_id
			WHERE p.vault_id=$1::uuid AND p.relationship_id=$2::uuid AND (
				t.closed_at IS NULL OR CASE WHEN `+tabstate.UnjoinedInvitationSQL+` THEN
					EXISTS (SELECT 1 FROM tab_entries e WHERE e.tab_id=t.id AND e.kind='opening'
					  AND e.status='pending' AND e.voided_by_entry_id IS NULL)
				ELSE t.currency=$3 AND (p.linked_at_ms IS NULL OR p.linked_at_ms >= $4) END))`,
			in.VaultID, leg.RelationshipID, leg.Currency, *leg.RecordedAtMS).Scan(&blocked)
		if err != nil {
			return nil, err
		}
		if blocked {
			return refuse(rejectTransferPrivate)
		}
		if leg.BalanceExchange == "source" {
			balance, err := creditBalanceWithProjection(ctx, tx, in.VaultID, leg.RelationshipID, p, leg.Currency)
			if err != nil {
				return nil, err
			}
			minor, _ := credit.Minor(leg.AmountAFN.String()) // Already validated by decodeTransfer.
			if (leg.Type == "debt" && balance > -minor) || (leg.Type == "payment" && balance < minor) {
				return refuse(rejectTransferConflict)
			}
		}
	}
	return nil, nil
}

// One indexed lookup per ordinary batch, including for legacy callers that
// know nothing about transfers, hawalas or bills. A fresh create cannot overwrite a protected
// entry by reusing its ID in the payload and naming another target.
func linkedEntryGuards(ctx context.Context, tx pgx.Tx, vaultID string, events []PushEvent) ([]string, error) {
	reasons := make([]string, len(events))
	byID := make(map[string][]int)
	for i, ev := range events {
		if !isCreditMutation(ev.EventType) {
			continue
		}
		var payload map[string]json.RawMessage
		_ = json.Unmarshal(ev.Payload, &payload)
		for key, value := range payload {
			if strings.EqualFold(key, "entry_move_id") {
				reasons[i] = "entry_move_required"
			}
			if strings.EqualFold(key, "transfer_id") || strings.EqualFold(key, "transfer_side") || strings.EqualFold(key, "balance_exchange") || strings.EqualFold(key, "hawala_id") ||
				strings.EqualFold(key, "hawala_change_id") || strings.EqualFold(key, "hawala_change_count") {
				reasons[i] = rejectTransferRequired
			}
			// The legacy lock on a hawala is not an independent bill.
			// Give the journal guard precedence regardless of map order.
			if strings.EqualFold(key, "bill_balance") && reasons[i] == "" {
				reasons[i] = "bill_required"
			}
			if strings.EqualFold(key, "entry_id") {
				var id string
				if json.Unmarshal(value, &id) == nil && id != "" {
					byID[id] = append(byID[id], i)
				}
			}
		}
		if id, err := uuid.Parse(derefStr(ev.TargetID)); err == nil {
			byID[id.String()] = append(byID[id.String()], i)
		}
	}
	if len(byID) == 0 {
		return reasons, nil
	}
	ids := make([]string, 0, len(byID))
	for id := range byID {
		ids = append(ids, id)
	}
	rows, err := tx.Query(ctx, `SELECT payload->>'entry_id', payload ? 'bill_balance' AND NOT (payload ? 'hawala_id') FROM events
		WHERE vault_id=$1::uuid AND event_type='entry_created' AND redacted_at IS NULL
		AND (payload ? 'transfer_id' OR payload ? 'hawala_id' OR payload ? 'bill_balance') AND payload->>'entry_id'=ANY($2::text[])`, vaultID, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var bill bool
		if err := rows.Scan(&id, &bill); err != nil {
			return nil, err
		}
		for _, index := range byID[id] {
			if bill {
				reasons[index] = "bill_required"
			} else {
				reasons[index] = rejectTransferEdit
			}
		}
	}
	return reasons, rows.Err()
}
