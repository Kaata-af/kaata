package sync

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	errInvalidHawala  = errors.New("invalid hawala or account posting")
	errHawalaConflict = errors.New("hawala has already been recorded with different details")
	errHawalaNumber   = errors.New("hawala number already used in this direction")
	hawalaPhone       = regexp.MustCompile(`^[0-9 +().-]{0,32}$`)
	hawalaUnsafe      = regexp.MustCompile("[\\p{Cc}\u2028-\u202e\u2066-\u2069]")
)

// Keep a snapshot of the message details even if a contact is later renamed.
// A missing relationship is a cash side and never creates a customer tally.
type hawalaParty struct {
	Name         string `json:"name"`
	FatherName   string `json:"father_name,omitempty"`
	Phone        string `json:"phone"`
	Relationship string `json:"relationship_id,omitempty"`
}

type hawalaInput struct {
	ID          string      `json:"id"`
	Number      string      `json:"number"`
	Direction   string      `json:"direction"`
	Origin      string      `json:"origin"`
	Destination string      `json:"destination"`
	District    string      `json:"district"`
	Sender      hawalaParty `json:"sender"`
	Recipient   hawalaParty `json:"recipient"`
	AmountMinor int64       `json:"amount_minor"`
	Currency    string      `json:"currency"`
	OccurredAt  int64       `json:"occurred_at_ms"`
}

type hawalaRecord struct {
	hawalaInput
	Revision int64 `json:"revision"`
}

type hawalaPage struct {
	Records []hawalaRecord `json:"records"`
	HasMore bool           `json:"has_more"`
}

func (h *Handler) Hawalas(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault := chi.URLParam(r, "vault_id")
	var after int64
	var err error
	if raw := r.URL.Query().Get("after"); raw != "" {
		after, err = strconv.ParseInt(raw, 10, 64)
	}
	if !ledgerUUID(vault) || err != nil || after < 0 || after > maxJavaScriptSafeInteger {
		httpx.Error(w, http.StatusBadRequest, "invalid book or hawala cursor")
		return
	}
	ctx := r.Context()
	result, err := h.svc.withTransactionAccess(ctx, vault, claims.AccountID, claims.InstallID, "", func(tx pgx.Tx, _ []string) (any, bool, error) {
		rows, err := tx.Query(ctx, `SELECT revision,data FROM book_hawalas
			WHERE vault_id=$1::uuid AND revision>$2 ORDER BY revision LIMIT $3`, vault, after, transactionPageSize+1)
		if err != nil {
			return nil, false, err
		}
		defer rows.Close()
		page := hawalaPage{Records: []hawalaRecord{}}
		for rows.Next() {
			if len(page.Records) == transactionPageSize {
				page.HasMore = true
				break
			}
			var record hawalaRecord
			if err := rows.Scan(&record.Revision, &record.hawalaInput); err != nil {
				return nil, false, err
			}
			page.Records = append(page.Records, record)
		}
		return page, false, rows.Err()
	})
	writeTransactionResponse(w, result, err)
}

func parseHawala(raw []byte, h *hawalaInput) bool {
	var sender, recipient json.RawMessage
	decodeParty := func(data []byte, p *hawalaParty) bool {
		return decodeBookObject(data, map[string]any{
			"name": &p.Name, "father_name": &p.FatherName, "phone": &p.Phone, "relationship_id": &p.Relationship,
		}, "father_name", "relationship_id")
	}
	return decodeBookObject(raw, map[string]any{
		"id": &h.ID, "number": &h.Number, "direction": &h.Direction,
		"origin": &h.Origin, "destination": &h.Destination, "district": &h.District,
		"sender": &sender, "recipient": &recipient, "amount_minor": &h.AmountMinor,
		"currency": &h.Currency, "occurred_at_ms": &h.OccurredAt,
	}, "origin", "district") && decodeParty(sender, &h.Sender) && decodeParty(recipient, &h.Recipient)
}

// Use a distinct endpoint so an older server cannot post one side of a
// hawala or acknowledge an empty event list without saving the journal.
func (h *Handler) PushHawala(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	var body json.RawMessage
	in := PushInput{AccountID: claims.AccountID, Session: claims, hawala: new(hawalaInput)}
	if err != nil || !decodeBookObject(raw, map[string]any{
		"vault_id": &in.VaultID, "device_id": &in.DeviceID, "events": &in.Events, "hawala": &body,
	}) || !ledgerUUID(in.VaultID) || in.DeviceID != claims.InstallID || !parseHawala(body, in.hawala) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala", errInvalidHawala.Error())
		return
	}
	if !h.allowLedgerClient(w, r, in.VaultID, claims.AccountID, true) {
		return
	}
	result, err := h.svc.PushEvents(r.Context(), in)
	switch {
	case errors.Is(err, errInvalidHawala):
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala", err.Error())
	case errors.Is(err, errHawalaConflict):
		httpx.ErrorCode(w, http.StatusConflict, "hawala_conflict", err.Error())
	case errors.Is(err, errHawalaNumber):
		httpx.ErrorCode(w, http.StatusConflict, "hawala_number_taken", err.Error())
	default:
		writeTransactionResponse(w, result, err)
	}
}

// Require exactly one signed creation for each account and none for cash.
// Only the reference may appear in the customer-facing note. In particular
// the counterparty's name and phone cannot leak into public statements.
func validHawalaEnvelope(in PushInput) bool {
	h := in.hawala
	text := func(value string, max int, required bool) bool {
		return inventoryText(value, max, required) && strings.TrimSpace(value) == value &&
			strings.Trim(value, "\uFEFF") == value && !hawalaUnsafe.MatchString(value)
	}
	if in.Transfer || in.bill != nil || in.ReadmissionInviteID != "" || !ledgerUUID(in.VaultID) ||
		!ledgerUUID(in.DeviceID) || !ledgerUUID(in.AccountID) || !ledgerUUID(h.ID) ||
		!billNumberPattern.MatchString(h.Number) || strings.ContainsAny(h.Number, "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩") ||
		(h.Direction != "sent" && h.Direction != "received") ||
		!text(h.Origin, 80, false) || !text(h.Destination, 80, true) || !text(h.District, 80, false) ||
		h.AmountMinor < 1 || h.AmountMinor > 999999999999 || !currencyCodePattern.MatchString(h.Currency) || gold.Metal(h.Currency) ||
		h.OccurredAt <= 0 || h.OccurredAt > 8_640_000_000_000_000 {
		return false
	}

	accounts := map[string]string{}
	for kind, p := range map[string]hawalaParty{"debt": h.Sender, "payment": h.Recipient} {
		if !text(p.Name, 100, true) || !text(p.FatherName, 100, false) ||
			strings.TrimSpace(p.Phone) != p.Phone || !hawalaPhone.MatchString(p.Phone) {
			return false
		}
		if p.Relationship != "" {
			if !ledgerUUID(p.Relationship) || accounts[p.Relationship] != "" {
				return false
			}
			accounts[p.Relationship] = kind
		}
	}
	if len(in.Events) != len(accounts) {
		return false
	}
	var recorded int64
	for i, ev := range in.Events {
		if ev.EventType != EventEntryCreated || ev.SchemaVersion != 1 || !ledgerUUID(ev.EventID) ||
			ev.HLC.DeviceID != in.DeviceID || ev.HLC.PhysicalMS <= 0 || ev.HLC.Logical < 0 ||
			derefStr(ev.ActorAccountID) != in.AccountID || (ev.AuthorSeq != nil && *ev.AuthorSeq < 1) {
			return false
		}
		var entry, rel, kind, currency, note, id, transfer, side string
		var date, stamp int64
		var amount json.RawMessage
		fields := map[string]any{"entry_id": &entry, "relationship_id": &rel, "type": &kind,
			"amount_afn": &amount, "currency": &currency, "note": &note, "occurred_at_ms": &date,
			"recorded_at_ms": &stamp, "hawala_id": &id}
		if len(in.Events) == 2 {
			fields["transfer_id"], fields["transfer_side"] = &transfer, &side
		}
		if !decodeBookObject(ev.Payload, fields) || !ledgerUUID(entry) || entry != derefStr(ev.TargetID) ||
			rel != derefStr(ev.RelationshipID) || accounts[rel] == "" || accounts[rel] != kind ||
			id != h.ID || currency != h.Currency || note != "حواله #"+h.Number || date != h.OccurredAt ||
			stamp <= 0 || stamp > 8_640_000_000_000_000 ||
			(i > 0 && (stamp != recorded || ev.EventID == in.Events[0].EventID || entry == derefStr(in.Events[0].TargetID))) {
			return false
		}
		if len(in.Events) == 2 && (transfer != h.ID || (kind == "debt" && side != "from") || (kind == "payment" && side != "to")) {
			return false
		}
		if minor, err := credit.Minor(string(amount)); err != nil || minor != h.AmountMinor {
			return false
		}
		recorded = stamp
		delete(accounts, rel)
	}
	return true
}

// Called under the vault write lock. An exact retry must match both the
// entire journal snapshot and all signed events, even if a party has since
// been archived. A number can be used once per direction within a book.
func prepareHawala(ctx context.Context, tx pgx.Tx, in PushInput, high int64, scopes map[string]bool, state *creditProjection, anchor []byte) (*PushResponse, error) {
	perms, err := bookPermissions(ctx, tx, in.VaultID, in.AccountID, in.DeviceID, true)
	if err != nil {
		return nil, err
	}
	allowed, err := transactionAccess(ctx, tx, in.VaultID, in.AccountID)
	if err != nil {
		return nil, err
	}
	if !allowed || !slices.Contains(perms, rolepolicy.EntryCreate) {
		return nil, errTransactionDenied
	}

	h := in.hawala
	var existing hawalaRecord
	var sameActor bool
	err = tx.QueryRow(ctx, `SELECT revision,data,COALESCE(account_id=$3::uuid,false)
		FROM book_hawalas WHERE vault_id=$1::uuid AND id=$2::uuid`, in.VaultID, h.ID, in.AccountID).
		Scan(&existing.Revision, &existing.hawalaInput, &sameActor)
	if err == nil {
		if !sameActor || existing.hawalaInput != *h {
			return nil, errHawalaConflict
		}
		res := &PushResponse{Hawala: &existing, Accepted: []AcceptedEvent{}, Duplicates: []string{}, Rejected: []RejectedEvent{}, VaultServerSeqHigh: high}
		for _, ev := range in.Events {
			match, err := creditDuplicateMatches(ctx, tx, in.VaultID, ev)
			if err != nil {
				return nil, err
			}
			if !match {
				return nil, errHawalaConflict
			}
			res.Duplicates = append(res.Duplicates, ev.EventID)
		}
		return res, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	var taken bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM book_hawalas
		WHERE vault_id=$1::uuid AND data->>'direction'=$2 AND data->>'number'=$3)`, in.VaultID, h.Direction, h.Number).Scan(&taken)
	if err != nil {
		return nil, err
	}
	if taken {
		return nil, errHawalaNumber
	}
	if len(in.Events) == 0 {
		return nil, nil
	}

	reject := func(reason string) (*PushResponse, error) {
		return rejectTransfer(in, high, RejectedEvent{Reason: reason}), nil
	}
	p, err := state.load(ctx, tx, in.VaultID)
	if err != nil {
		return nil, err
	}
	var previous string
	for _, ev := range in.Events {
		signer := verifiedEventSigner(in.VaultID, &ev)
		if signer == nil {
			return nil, errInvalidHawala
		}
		bound, err := billSignerBound(ctx, tx, uuid.MustParse(in.VaultID), uuid.MustParse(in.AccountID), anchor, signer, &ev)
		if err != nil {
			return nil, err
		}
		if !bound {
			return reject(RejectReasonMembershipUnverified)
		}

		var leg entryCreatedPayload
		if json.Unmarshal(ev.Payload, &leg) != nil {
			return nil, errInvalidHawala
		}
		rel := p.Relationships[leg.RelationshipID]
		if rel == nil || p.Users[rel.UserBID] == nil {
			return reject(rejectTransferPending)
		}
		if scopes[leg.RelationshipID] || rel.VaultID != in.VaultID || rel.ArchivedAt != nil ||
			!visibleCustomer(p.Users[rel.UserBID]) || previous == rel.UserBID {
			return reject(rejectTransferPrivate)
		}
		previous = rel.UserBID
		if err := requirePrivateBillHistory(ctx, tx, in.VaultID, rel.ID, h.Currency, *leg.RecordedAtMS); errors.Is(err, errBillPrivate) {
			return reject(rejectTransferPrivate)
		} else if err != nil {
			return nil, err
		}

		// Also reject orphan edits and deletes that might otherwise take
		// effect only when the new entry is replayed.
		var collision bool
		err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM events WHERE event_id=$1::uuid)
			OR EXISTS (SELECT 1 FROM events WHERE redacted_at IS NULL
				AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled','entry_disputed','entry_accepted')
				AND (COALESCE(local_target_id,target_id::text)=$2 OR payload->>'entry_id'=$2))
			OR EXISTS (SELECT 1 FROM events WHERE vault_id=$3::uuid AND event_type='entry_created'
				AND payload ? 'transfer_id' AND payload->>'transfer_id'=$4)`,
			ev.EventID, leg.EntryID, in.VaultID, h.ID).Scan(&collision)
		if err != nil {
			return nil, err
		}
		if collision {
			return nil, errHawalaConflict
		}
	}
	return nil, nil
}

func saveHawala(ctx context.Context, tx pgx.Tx, in PushInput) (*hawalaRecord, error) {
	row := &hawalaRecord{hawalaInput: *in.hawala}
	err := tx.QueryRow(ctx, `INSERT INTO book_hawalas (vault_id,revision,id,account_id,data)
		VALUES ($1::uuid,(SELECT COALESCE(MAX(revision),0)+1 FROM book_hawalas WHERE vault_id=$1::uuid),
			$2::uuid,$3::uuid,$4::jsonb) RETURNING revision`, in.VaultID, row.ID, in.AccountID, row.hawalaInput).Scan(&row.Revision)
	return row, err
}
