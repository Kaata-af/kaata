package sync

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/tabstate"
)

var (
	errBillPending         = errors.New("bill cannot sync yet")
	errBillPrivate         = errors.New("bill requires a private customer")
	errBillCustomerMissing = errors.New("customer has not synced yet")
	errBillRejected        = errors.New("bill balance was not accepted")
)

// One private sale revision and one signed ledger change share an admission
// transaction. Only the ordinary debt and its short reference reach readers
// of the customer ledger. No item, stock, price or payment details are copied.
type billWrite struct {
	id               string
	input            transactionInput
	previous         bookTransaction
	saved            bookTransaction
	canReadInventory bool
}

func (h *Handler) LinkedBill(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault, id := chi.URLParam(r, "vault_id"), chi.URLParam(r, "id")
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 72<<10))
	var body json.RawMessage
	var event PushEvent
	if err != nil || !ledgerUUID(vault) || !ledgerUUID(id) ||
		!decodeBookObject(raw, map[string]any{"transaction": &body, "event": &event}) {
		writeTransactionResponse(w, nil, errInvalidBill)
		return
	}
	input, ok := parseTransaction(body)
	if !ok || input.Bill == nil {
		writeTransactionResponse(w, nil, errInvalidBill)
		return
	}
	if !h.allowLedgerClient(w, r, vault, claims.AccountID, true) {
		return
	}
	write := &billWrite{id: id, input: input}
	in := PushInput{AccountID: claims.AccountID, Session: claims, VaultID: vault, DeviceID: claims.InstallID,
		Events: []PushEvent{event}, bill: write}
	result, err := h.svc.PushEvents(unitsContext(r), in)
	if err == nil && write.saved.Revision == 0 {
		err = errBillRejected
		if len(result.Rejected) > 0 {
			switch result.Rejected[0].Reason {
			case RejectReasonFutureHLC:
				err = errBillPending
			case "credit_limit_exceeded":
				err = credit.ErrLimit
			case "insufficient_role":
				err = errTransactionDenied
			case RejectReasonSharedTallyRequired:
				err = errBillPrivate
			}
		}
	}
	writeTransactionResponse(w, write.saved.withVisibleCosts(write.canReadInventory), err)
}

func validBillEnvelope(in PushInput) bool {
	if len(in.Events) != 1 || in.Transfer || in.ReadmissionInviteID != "" || in.bill.input.Bill == nil {
		return false
	}
	ev := in.Events[0]
	return ev.SchemaVersion == 1 && ev.EventID == in.bill.input.MutationID && ledgerUUID(ev.EventID) &&
		(ev.EventType == EventEntryCreated || ev.EventType == EventEntryAmended || ev.EventType == EventEntryDeleted) &&
		ledgerUUID(derefStr(ev.TargetID)) && ledgerUUID(derefStr(ev.RelationshipID)) &&
		ledgerUUID(in.DeviceID) && ev.HLC.DeviceID == in.DeviceID && ev.HLC.PhysicalMS > 0 && ev.HLC.Logical >= 0 &&
		derefStr(ev.ActorAccountID) == in.AccountID && ev.AuthorSeq == nil
}

func prepareLinkedBill(ctx context.Context, tx pgx.Tx, in PushInput, state *creditProjection, anchor []byte) (bool, error) {
	b := in.bill
	ev := &in.Events[0]
	perms, err := bookPermissions(ctx, tx, in.VaultID, in.AccountID, in.DeviceID, true)
	if err != nil {
		return false, err
	}
	allowed, err := transactionAccess(ctx, tx, in.VaultID, in.AccountID)
	if err != nil {
		return false, err
	}
	if !allowed || !slices.Contains(perms, transactionPermission(&b.input)) || !slices.Contains(perms, customRolePermission(ev.EventType)) {
		return false, errTransactionDenied
	}
	signer := verifiedEventSigner(in.VaultID, ev)
	if signer == nil {
		return false, errInvalidBill
	}
	b.canReadInventory, err = transactionInventoryRead(ctx, tx, in.VaultID, in.AccountID)
	if err != nil {
		return false, err
	}
	previous, changed, err := prepareTransaction(ctx, tx, in.VaultID, in.AccountID, b.id, &b.input, b.canReadInventory, false)
	if err != nil {
		return false, err
	}
	if !changed {
		// A retry has to match both the original actor and the complete signed
		// payload. It need not re-check the customer's later status or stock.
		same, err := creditDuplicateMatches(ctx, tx, in.VaultID, *ev)
		if err != nil {
			return false, err
		}
		if !same {
			// After a new sign-in the answer to the first request can still be
			// missing. The new signature differs, but it is the same sale.
			return false, savedBeforeError{error: errTransactionConflict, revision: previous.Revision}
		}
		b.saved = previous
		return true, nil
	}
	vault, _ := uuid.Parse(in.VaultID)
	actor, _ := uuid.Parse(in.AccountID)
	bound, err := billSignerBound(ctx, tx, vault, actor, anchor, signer, ev)
	if err != nil {
		return false, err
	}
	if !bound {
		return false, errBillPending
	}
	b.previous = previous
	return false, checkBillChange(ctx, tx, in.VaultID, previous, b.input, ev, state)
}

func billNoon(date string) int64 {
	day, _ := time.Parse(time.DateOnly, date)
	return day.Add(12 * time.Hour).UnixMilli()
}

// Financial changes require the dedicated route. Harmless edits by old
// clients preserve the original links. Historical outstanding bills without
// a ledger posting remain unlinked until an explicit, signed change.
func checkBillChange(ctx context.Context, tx pgx.Tx, vault string, old bookTransaction, next transactionInput, ev *PushEvent, state *creditProjection) error {
	b := next.Bill
	if b == nil {
		if ev != nil {
			return errInvalidBill
		}
		return nil
	}
	if !slices.EqualFunc(b.stock(), next.Stock, stockLine.sameMovement) {
		if old.Bill == nil || !slices.EqualFunc(old.Stock, next.Stock, stockLine.sameMovement) || !slices.EqualFunc(old.Bill.Items, b.Items, billItem.equal) {
			return errInvalidBill
		}
	}
	linked := old.Bill != nil && old.Bill.EntryID != ""
	due := next.AmountMinor - b.PaidMinor
	if linked && (b.CustomerID != old.Bill.CustomerID || b.RelationshipID != old.Bill.RelationshipID || next.Currency != old.Currency) {
		return errTransactionConflict
	}
	if !next.Deleted && due > 0 && b.EntryID == "" {
		if linked || old.Bill == nil || old.AmountMinor-old.Bill.PaidMinor != due ||
			old.Currency != next.Currency || old.Date != next.Date || b.CustomerID != "" {
			return errInvalidBill
		}
	}
	if !next.Deleted && due == 0 && b.EntryID != "" {
		return errInvalidBill
	}
	entryID := b.EntryID
	var required string
	switch {
	case linked && (next.Deleted || due == 0):
		entryID = old.Bill.EntryID
		required = EventEntryDeleted
	case linked:
		if entryID != old.Bill.EntryID {
			return errTransactionConflict
		}
		if due != old.AmountMinor-old.Bill.PaidMinor || next.Date != old.Date {
			required = EventEntryAmended
		}
	case !next.Deleted && entryID != "":
		required = EventEntryCreated
	}
	if required == "" {
		if ev != nil {
			return errTransactionConflict
		}
		if next.Deleted || b.CustomerID == "" || (old.Bill != nil && old.Bill.CustomerID == b.CustomerID && old.Bill.RelationshipID == b.RelationshipID) {
			return nil
		}
		// A fully paid sale can name a customer without posting debt.
		state = &creditProjection{}
	} else if ev == nil || ev.EventType != required || derefStr(ev.TargetID) != entryID || derefStr(ev.RelationshipID) != b.RelationshipID {
		return errTransactionConflict
	}
	p, err := state.load(ctx, tx, vault)
	if err != nil {
		return err
	}
	rel := p.Relationships[b.RelationshipID]
	if rel == nil || p.Users[rel.UserBID] == nil {
		return errBillCustomerMissing
	}
	if rel.VaultID != vault || rel.ArchivedAt != nil || rel.UserBID != b.CustomerID || !visibleCustomer(p.Users[rel.UserBID]) {
		return errBillPrivate
	}
	if ev == nil {
		return nil
	}
	if gold.Metal(next.Currency) {
		return errInvalidBill
	}
	recorded, err := billEventPayload(*ev, next, entryID, due)
	if err != nil {
		return err
	}
	if linked {
		entry := p.Entries[entryID]
		if !matchesBillEntry(entry, old.transactionChange) {
			return errTransactionConflict
		}
		recorded = entry.RecordedAtMS
	} else {
		// A fresh posting may not overwrite an unrelated customer or revive a
		// deleted entry. The global entry lock is already held by PushEvents.
		var collision bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE redacted_at IS NULL
			AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled','entry_disputed','entry_accepted')
			AND (COALESCE(local_target_id,target_id::text)=$1 OR payload->>'entry_id'=$1))`, entryID).Scan(&collision)
		if err != nil {
			return err
		}
		if collision {
			return errTransactionConflict
		}
	}
	if err := requirePrivateBillHistory(ctx, tx, vault, b.RelationshipID, next.Currency, recorded); err != nil {
		return err
	}
	// A stale signed HLC could otherwise save a changed bill while a previous
	// ledger amount still wins the replay on all other phones.
	candidate, err := state.proposed(ctx, tx, vault, *ev)
	if err != nil {
		return err
	}
	entry := candidate.Entries[entryID]
	if required == EventEntryDeleted {
		if entry == nil || !entry.IsDeleted {
			return errTransactionConflict
		}
	} else if !matchesBillEntry(entry, next.transactionChange) {
		return errTransactionConflict
	}
	return nil
}

func matchesBillEntry(entry *EntryProjection, sale transactionChange) bool {
	if entry == nil || !entry.BillBalance || entry.HawalaID != "" || entry.IsDeleted || entry.IsSettled || entry.SettledAt != nil || entry.DisputedAt != nil || entry.Type != "debt" ||
		entry.RelationshipID != sale.Bill.RelationshipID || entry.Currency != sale.Currency || entry.CreatedAt != billNoon(sale.Date) {
		return false
	}
	value, err := credit.Minor(entry.AmountAFN.String())
	return err == nil && value == sale.AmountMinor-sale.Bill.PaidMinor
}

func requirePrivateBillHistory(ctx context.Context, tx pgx.Tx, vault, rel, currency string, recorded int64) error {
	var blocked bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(
		SELECT 1 FROM tab_parties p JOIN tabs t ON t.id=p.tab_id
		WHERE p.vault_id=$1::uuid AND p.relationship_id=$2::uuid AND (
			t.closed_at IS NULL OR CASE WHEN `+tabstate.UnjoinedInvitationSQL+` THEN
				EXISTS (SELECT 1 FROM tab_entries e WHERE e.tab_id=t.id AND e.kind='opening'
					AND e.status='pending' AND e.voided_by_entry_id IS NULL)
			ELSE t.currency=$3 AND (p.linked_at_ms IS NULL OR p.linked_at_ms >= $4) END))
		OR EXISTS(SELECT 1 FROM events e JOIN vaults v ON v.vault_id=e.vault_id
			WHERE e.vault_id=$1::uuid AND (e.relationship_id=$2::uuid OR e.target_id=$2::uuid) AND e.event_type='entry_settled'
			AND e.redacted_at IS NULL AND current_period_unit(e.vault_id,e.event_id,COALESCE(NULLIF(e.payload->>'currency',''),v.legacy_currency))=$3
			AND CASE WHEN e.payload->>'settled_at_ms' ~ '^[0-9]{1,16}$' THEN (e.payload->>'settled_at_ms')::bigint END >= $4)`, vault, rel, currency, recorded).Scan(&blocked)
	if err != nil {
		return err
	}
	if blocked {
		return errBillPrivate
	}
	return nil
}

func billEventPayload(ev PushEvent, next transactionInput, id string, due int64) (int64, error) {
	var marker bool
	var amount json.RawMessage
	var date, recorded int64
	switch ev.EventType {
	case EventEntryCreated:
		var entry, relationship, kind, currency, note string
		if !decodeBookObject(ev.Payload, map[string]any{"bill_balance": &marker, "entry_id": &entry,
			"relationship_id": &relationship, "type": &kind, "amount_afn": &amount, "currency": &currency,
			"occurred_at_ms": &date, "recorded_at_ms": &recorded, "note": &note}) ||
			entry != id || relationship != next.Bill.RelationshipID || kind != "debt" || currency != next.Currency ||
			recorded <= 0 || recorded > ev.HLC.PhysicalMS || !inventoryText(note, 64, true) {
			return 0, errInvalidBill
		}
	case EventEntryAmended:
		var changes json.RawMessage
		if !decodeBookObject(ev.Payload, map[string]any{"bill_balance": &marker, "changes": &changes}) ||
			!decodeBookObject(changes, map[string]any{"amount_afn": &amount, "occurred_at_ms": &date}) {
			return 0, errInvalidBill
		}
	case EventEntryDeleted:
		if !decodeBookObject(ev.Payload, map[string]any{"bill_balance": &marker}) || !marker {
			return 0, errInvalidBill
		}
		return 0, nil
	default:
		return 0, errInvalidBill
	}
	minor, err := credit.Minor(string(amount))
	if !marker || date <= 0 || date != billNoon(next.Date) || err != nil || minor != due {
		return 0, errInvalidBill
	}
	return recorded, nil
}
