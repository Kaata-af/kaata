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
	"time"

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
	errInvalidHawala    = errors.New("invalid hawala or account posting")
	errHawalaWriter     = errors.New("refresh this client before posting linked hawala balances")
	errHawalaSettlement = errors.New("Refresh or update Kaata to view or change a cash hawala linked to a customer.")
	errHawalaCommission = errors.New("Refresh or update Kaata to view or change a hawala with a commission.")
	errHawalaSlip       = errors.New("Refresh or update Kaata before changing a hawala with an address or calendar.")
	errHawalaConflict   = errors.New("hawala has already been recorded with different details")
	errHawalaNumber     = errors.New("hawala number already used in this direction")
	hawalaPhone         = regexp.MustCompile(`^[0-9 +().-]{0,32}$`)
	hawalaUnsafe        = regexp.MustCompile("[\\p{Cc}\u2028-\u202e\u2066-\u2069]")
)

// A hawala without postings has no event to reject. Its reason still tells
// whether it can be sent again, which a plain conflict cannot.
type hawalaRefusal string

func (r hawalaRefusal) Error() string { return "hawala refused: " + string(r) }
func (r hawalaRefusal) Unwrap() error { return errHawalaConflict }

// Keep a snapshot of the message details even if a contact is later renamed.
// A linked customer can settle in cash without creating a customer tally.
type hawalaParty struct {
	Name         string `json:"name"`
	FatherName   string `json:"father_name,omitempty"`
	Phone        string `json:"phone"`
	Relationship string `json:"relationship_id,omitempty"`
	Settlement   string `json:"settlement,omitempty"`
}

func (p hawalaParty) method() string {
	if p.Settlement != "" {
		return p.Settlement
	}
	if p.Relationship != "" {
		return "ledger"
	}
	return "cash"
}

type hawalaInput struct {
	ID              string      `json:"id"`
	Number          string      `json:"number"`
	Direction       string      `json:"direction"`
	Origin          string      `json:"origin"`
	Destination     string      `json:"destination"`
	District        string      `json:"district"`
	Address         string      `json:"address,omitempty"`
	Calendar        string      `json:"calendar,omitempty"`
	Sender          hawalaParty `json:"sender"`
	Recipient       hawalaParty `json:"recipient"`
	AmountMinor     int64       `json:"amount_minor"`
	CommissionMinor int64       `json:"commission_minor,omitempty"`
	CommissionPayer string      `json:"commission_payer,omitempty"`
	Currency        string      `json:"currency"`
	OccurredAt      int64       `json:"occurred_at_ms"`
}

type hawalaRecord struct {
	hawalaInput
	Revision  int64 `json:"revision"`
	Cancelled bool  `json:"cancelled,omitempty"`
}

// Preserve the actual wire shape in history, but compare the meaning when
// a newer client retries, edits or cancels a pre-settlement record.
func (h hawalaInput) withSettlementDefaults() hawalaInput {
	h.Sender.Settlement = h.Sender.method()
	h.Recipient.Settlement = h.Recipient.method()
	return h
}

const maxHawalaMinor int64 = 999999999999

// The face value is independent of which party pays the commission. Check
// both sides even if they settle in cash and no ledger event is required.
func (h hawalaInput) sideAmounts() (sender, recipient int64, valid bool) {
	base, fee := h.AmountMinor, h.CommissionMinor
	if base < 1 || base > maxHawalaMinor || fee < 0 || fee > maxHawalaMinor {
		return 0, 0, false
	}
	if fee == 0 {
		return base, base, h.CommissionPayer == ""
	}
	switch h.CommissionPayer {
	case "sender":
		return base + fee, base, base+fee <= maxHawalaMinor
	case "recipient":
		return base, base - fee, fee < base
	default:
		return 0, 0, false
	}
}

func (h hawalaInput) hasLinkedCash() bool {
	return (h.Sender.Relationship != "" && h.Sender.Settlement == "cash") ||
		(h.Recipient.Relationship != "" && h.Recipient.Settlement == "cash")
}

// A client that can only display the face value would calculate the wrong
// amount for one party. Apply this check only to affected journal records.
// Internal service calls have no header. HTTP handlers require one before
// reading or accepting journal data.
func (h hawalaInput) checkJournalVersion(version string) error {
	if h.CommissionMinor != 0 && version != "5" && version != "" {
		return errHawalaCommission
	}
	if version == "2" && h.hasLinkedCash() {
		return errHawalaSettlement
	}
	return nil
}

type hawalaNumber struct {
	Direction string `json:"direction"`
	Number    string `json:"number"`
}

type hawalaListRecord struct {
	hawalaRecord
	PreviousNumbers []hawalaNumber `json:"previous_numbers,omitempty"`
}

type hawalaPage struct {
	Records []hawalaListRecord `json:"records"`
	HasMore bool               `json:"has_more"`
	// The next number follows from the journal and this rule together.
	Numbering          hawalaNumbering `json:"numbering"`
	CanManageNumbering bool            `json:"can_manage_numbering,omitempty"`
	Notes              *hawalaNoteList `json:"notes,omitempty"`
}

func supportsHawalaJournal(r *http.Request) bool {
	version := r.Header.Get("X-Kaata-Hawala")
	return version == "2" || version == "3" || version == "4" || version == "5"
}

func requireHawalaJournalClient(w http.ResponseWriter, r *http.Request) bool {
	if supportsHawalaJournal(r) {
		return true
	}
	httpx.ErrorCode(w, http.StatusUpgradeRequired, "hawala_upgrade_required", "Update Kaata to view or record hawalas.")
	return false
}

func (h *Handler) Hawalas(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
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
		page := hawalaPage{Records: []hawalaListRecord{}}
		if page.Numbering, err = readHawalaNumbering(ctx, tx, vault); err != nil {
			return nil, false, err
		}
		if page.CanManageNumbering, err = managesVaultSettings(ctx, tx, vault, claims.AccountID); err != nil {
			return nil, false, err
		}
		// Search old printed slips without exposing audit details. The history
		// lookup uses the (vault_id, id, revision) index for each page row.
		rows, err := tx.Query(ctx, `SELECT h.revision,h.data,h.cancelled,
			(SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
				'direction',p.data->>'direction','number',p.data->>'number')), '[]'::jsonb)
			 FROM book_hawala_history p
			 WHERE p.vault_id=h.vault_id AND p.id=h.id AND p.revision<h.revision
			 AND (p.data->>'direction',p.data->>'number') <> (h.data->>'direction',h.data->>'number'))
			FROM book_hawalas h WHERE h.vault_id=$1::uuid AND h.revision>$2
			ORDER BY h.revision LIMIT $3`, vault, after, transactionPageSize+1)
		if err != nil {
			return nil, false, err
		}
		defer rows.Close()
		for rows.Next() {
			if len(page.Records) == transactionPageSize {
				page.HasMore = true
				break
			}
			var record hawalaListRecord
			if err := rows.Scan(&record.Revision, &record.hawalaInput, &record.Cancelled, &record.PreviousNumbers); err != nil {
				return nil, false, err
			}
			if err := record.checkJournalVersion(r.Header.Get("X-Kaata-Hawala")); err != nil {
				return nil, false, err
			}
			page.Records = append(page.Records, record)
		}
		if err := rows.Err(); err != nil || page.HasMore || !r.URL.Query().Has("notes") {
			return page, false, err
		}
		rows.Close()
		page.Notes, err = changedHawalaNotes(ctx, tx, vault, r.URL.Query().Get("notes"))
		return page, false, err
	})
	writeHawalaResponse(w, result, err)
}

func parseHawala(raw []byte, h *hawalaInput) bool {
	var sender, recipient json.RawMessage
	var calendar *string
	var commission *int64
	var payer *string
	decodeParty := func(data []byte, p *hawalaParty) bool {
		var settlement *string
		if !decodeBookObject(data, map[string]any{
			"name": &p.Name, "father_name": &p.FatherName, "phone": &p.Phone, "relationship_id": &p.Relationship,
			"settlement": &settlement,
		}, "father_name", "relationship_id", "settlement") {
			return false
		}
		if settlement != nil {
			if *settlement == "" {
				return false
			}
			p.Settlement = *settlement
		}
		return true
	}
	if !decodeBookObject(raw, map[string]any{
		"id": &h.ID, "number": &h.Number, "direction": &h.Direction,
		"origin": &h.Origin, "destination": &h.Destination, "district": &h.District,
		"address": &h.Address, "calendar": &calendar,
		"sender": &sender, "recipient": &recipient, "amount_minor": &h.AmountMinor,
		"commission_minor": &commission, "commission_payer": &payer,
		"currency": &h.Currency, "occurred_at_ms": &h.OccurredAt,
	}, "origin", "district", "address", "calendar", "commission_minor", "commission_payer") {
		return false
	}
	if commission != nil || payer != nil {
		if commission == nil || *commission <= 0 || payer == nil {
			return false
		}
		h.CommissionMinor, h.CommissionPayer = *commission, *payer
	}
	if calendar != nil {
		if !validHawalaCalendar(*calendar) {
			return false
		}
		h.Calendar = *calendar
	}
	return decodeParty(sender, &h.Sender) && decodeParty(recipient, &h.Recipient)
}

// Use a distinct endpoint so an older server cannot post one side of a
// hawala or acknowledge an empty event list without saving the journal.
func (h *Handler) PushHawala(w http.ResponseWriter, r *http.Request) {
	h.pushHawala(w, r, false)
}

func (h *Handler) PushHawalaChange(w http.ResponseWriter, r *http.Request) {
	h.pushHawala(w, r, true)
}

func (h *Handler) pushHawala(w http.ResponseWriter, r *http.Request, changing bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	var body, change json.RawMessage
	in := PushInput{AccountID: claims.AccountID, Session: claims, hawala: new(hawalaInput)}
	in.hawalaVersion = r.Header.Get("X-Kaata-Hawala")
	fields := map[string]any{
		"vault_id": &in.VaultID, "device_id": &in.DeviceID, "events": &in.Events, "hawala": &body,
	}
	var optional []string
	if changing {
		fields["change"] = &change
		in.hawalaChange = new(hawalaChange)
	} else {
		fields["offline"] = &in.hawalaOffline
		optional = append(optional, "offline")
	}
	if err != nil || !decodeBookObject(raw, fields, optional...) || !ledgerUUID(in.VaultID) || in.DeviceID != claims.InstallID ||
		!parseHawala(body, in.hawala) || (changing && !parseHawalaChange(change, in.hawalaChange)) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala", errInvalidHawala.Error())
		return
	}
	if !h.allowLedgerClient(w, r, in.VaultID, claims.AccountID, true) {
		return
	}
	result, err := h.svc.PushEvents(r.Context(), in)
	writeHawalaResponse(w, result, err)
}

func writeHawalaResponse(w http.ResponseWriter, result any, err error) {
	var refusal hawalaRefusal
	switch {
	case errors.As(err, &refusal):
		httpx.ErrorCode(w, http.StatusConflict, string(refusal), err.Error())
	case errors.Is(err, errHawalaWriter), errors.Is(err, errHawalaSettlement), errors.Is(err, errHawalaSlip), errors.Is(err, errHawalaCommission):
		httpx.ErrorCode(w, http.StatusUpgradeRequired, "hawala_upgrade_required", err.Error())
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

func validHawalaCalendar(calendar string) bool {
	return calendar == "shamsi" || calendar == "miladi"
}

func hawalaText(value string, max int, required bool) bool {
	return inventoryText(value, max, required) && strings.TrimSpace(value) == value &&
		strings.Trim(value, "\uFEFF") == value && !hawalaUnsafe.MatchString(value)
}

// Require exactly one signed creation for each ledger side and none for cash.
// Phones write a note that holds only the reference. The web suggests one with
// the names and the place too, and the person recording the hawala can write
// their own words, because that customer sees the note on a statement.
func validHawalaEnvelope(in PushInput) bool {
	h := in.hawala
	_, _, validAmounts := h.sideAmounts()
	if in.Transfer || in.bill != nil || in.ReadmissionInviteID != "" || !ledgerUUID(in.VaultID) ||
		!ledgerUUID(in.DeviceID) || !ledgerUUID(in.AccountID) || !ledgerUUID(h.ID) ||
		!billNumberPattern.MatchString(h.Number) || strings.ContainsAny(h.Number, persianDigits) ||
		(h.Direction != "sent" && h.Direction != "received") ||
		!hawalaText(h.Origin, 80, false) || !hawalaText(h.Destination, 80, true) || !hawalaText(h.District, 80, false) ||
		!hawalaText(h.Address, 240, false) || (h.Calendar != "" && !validHawalaCalendar(h.Calendar)) ||
		!validAmounts || !currencyCodePattern.MatchString(h.Currency) || gold.Metal(h.Currency) ||
		h.OccurredAt <= 0 || h.OccurredAt > 8_640_000_000_000_000 {
		return false
	}

	for _, p := range []hawalaParty{h.Sender, h.Recipient} {
		if !hawalaText(p.Name, 100, true) || !hawalaText(p.FatherName, 100, false) || strings.TrimSpace(p.Phone) != p.Phone ||
			!hawalaPhone.MatchString(p.Phone) || (p.Relationship != "" && !ledgerUUID(p.Relationship)) {
			return false
		}
		if p.Settlement != "" && p.Settlement != "cash" && (p.Settlement != "ledger" || p.Relationship == "") {
			return false
		}
	}
	if h.Sender.Relationship != "" && h.Sender.Relationship == h.Recipient.Relationship {
		return false
	}
	if c := in.hawalaChange; c != nil {
		if !ledgerUUID(c.ID) || c.ID == h.ID || c.ExpectedRevision <= 0 || c.ExpectedRevision > maxJavaScriptSafeInteger ||
			!hawalaText(c.Reason, 240, true) || len(in.Events) > maxHawalaChangeLegs ||
			(c.Action != "edit" && c.Action != "cancel") {
			return false
		}
	}
	pair := in.hawalaChange == nil && len(in.Events) == 2
	var recorded int64
	seenEvents, seenEntries := map[string]bool{}, map[string]bool{}
	for i, ev := range in.Events {
		if ev.EventType != EventEntryCreated || ev.SchemaVersion != 1 || !ledgerUUID(ev.EventID) ||
			ev.HLC.DeviceID != in.DeviceID || ev.HLC.PhysicalMS <= 0 || ev.HLC.Logical < 0 ||
			derefStr(ev.ActorAccountID) != in.AccountID || (ev.AuthorSeq != nil && *ev.AuthorSeq < 1) {
			return false
		}
		var entry, rel, kind, currency, note, id, transfer, side, changeID string
		var legacyLock *bool
		var changeCount int
		var date, stamp int64
		var amount json.RawMessage
		fields := map[string]any{"entry_id": &entry, "relationship_id": &rel, "type": &kind,
			"amount_afn": &amount, "currency": &currency, "note": &note, "occurred_at_ms": &date,
			"recorded_at_ms": &stamp, "hawala_id": &id}
		if pair {
			fields["transfer_id"], fields["transfer_side"] = &transfer, &side
		} else {
			// Store releases already protect balances linked to an external
			// record. Sign that lock on standalone postings, never on pairs.
			fields["bill_balance"] = &legacyLock
		}
		// Clients may receive a correction across multiple pull pages. Each
		// signed leg must identify the complete group before it can be applied.
		if in.hawalaChange != nil {
			fields["hawala_change_id"], fields["hawala_change_count"] = &changeID, &changeCount
		}
		if !decodeBookObject(ev.Payload, fields, "bill_balance") || (legacyLock != nil && !*legacyLock) ||
			!ledgerUUID(entry) || entry != derefStr(ev.TargetID) ||
			!ledgerUUID(rel) || rel != derefStr(ev.RelationshipID) || (kind != "debt" && kind != "payment") ||
			!currencyCodePattern.MatchString(currency) || gold.Metal(currency) ||
			id != h.ID || !hawalaText(note, maxHawalaNote, true) || date != h.OccurredAt || stamp <= 0 || stamp > 8_640_000_000_000_000 ||
			(i > 0 && stamp != recorded) || seenEvents[ev.EventID] || seenEntries[entry] {
			return false
		}
		if pair && (transfer != h.ID || (kind == "debt" && side != "from") || (kind == "payment" && side != "to")) {
			return false
		}
		if c := in.hawalaChange; c != nil && (changeID != c.ID || changeCount != len(in.Events)) {
			return false
		}
		if minor, err := credit.Minor(string(amount)); err != nil || minor <= 0 || minor > maxHawalaMinor {
			return false
		}
		seenEvents[ev.EventID], seenEntries[entry] = true, true
		recorded = stamp
	}
	// Changes must be checked against the prior revision under the vault lock.
	return in.hawalaChange != nil || validHawalaDeltas(in, nil)
}

// Called under the vault write lock. An exact retry must match both the
// entire journal snapshot and all signed events, even if a party has since
// been archived.
func prepareHawala(ctx context.Context, tx pgx.Tx, in PushInput, high int64, scopes map[string]bool, state *creditProjection, anchor []byte) (*PushResponse, error) {
	perms, err := bookPermissions(ctx, tx, in.VaultID, in.AccountID, in.DeviceID, true)
	if err != nil {
		return nil, err
	}
	if err := in.hawala.checkJournalVersion(in.hawalaVersion); err != nil {
		return nil, err
	}
	// Somebody can lose access between a save and its lost answer. Tell them
	// that their own hawala arrived, or it is recorded a second time.
	// Whatever is not theirs waits for the usual checks.
	retry, conflict := hawalaRetry(ctx, tx, in, high)
	if conflict != nil && !errors.Is(conflict, errHawalaConflict) || retry != nil {
		return retry, conflict
	}
	allowed, err := transactionAccess(ctx, tx, in.VaultID, in.AccountID)
	if err != nil {
		return nil, err
	}
	required := rolepolicy.EntryCreate
	if change := in.hawalaChange; change != nil {
		required = rolepolicy.EntryAmend
		if change.Action == "cancel" {
			required = rolepolicy.EntryDelete
		}
	}
	if !allowed || !slices.Contains(perms, rolepolicy.EntryCreate) || !slices.Contains(perms, required) {
		return nil, errTransactionDenied
	}
	if conflict != nil {
		return nil, conflict
	}
	// Pre-lock requests may retry an already committed mutation above. Only
	// the writer of a new posting needs to know how to sign the lock. Other
	// sessions and offline devices never determine the book's writability.
	for _, ev := range in.Events {
		var leg entryCreatedPayload
		if json.Unmarshal(ev.Payload, &leg) != nil {
			return nil, errInvalidHawala
		}
		if leg.TransferID == "" && !leg.BillBalance {
			return nil, errHawalaWriter
		}
	}

	h := in.hawala
	var old *hawalaInput
	if change := in.hawalaChange; change != nil {
		var head hawalaRecord
		err = tx.QueryRow(ctx, `SELECT data,revision,cancelled FROM book_hawalas
			WHERE vault_id=$1::uuid AND id=$2::uuid`, in.VaultID, h.ID).
			Scan(&head.hawalaInput, &head.Revision, &head.Cancelled)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errHawalaConflict
		}
		if err != nil {
			return nil, err
		}
		// A stale tab can still be editing the last ledger version of a
		// customer who now settled in cash. It cannot safely reload the head.
		if err := head.checkJournalVersion(in.hawalaVersion); err != nil {
			return nil, err
		}
		// Old clients can read the journal but their full replacements
		// would discard slip details that they don't know about.
		if (in.hawalaVersion == "2" || in.hawalaVersion == "3") && (head.Address != "" || head.Calendar != "") {
			return nil, errHawalaSlip
		}
		if head.Revision != change.ExpectedRevision || head.Cancelled {
			return nil, errHawalaConflict
		}
		old = &head.hawalaInput
		if (change.Action == "cancel") != (old.withSettlementDefaults() == h.withSettlementDefaults()) || !validHawalaDeltas(in, old) {
			return nil, errInvalidHawala
		}
	}
	// Two people can hand out the same number while one of them has no internet.
	// Both slips are real, so both hawalas are kept and can be corrected later.
	if !in.hawalaOffline {
		if taken, err := hawalaNumberTaken(ctx, tx, in.VaultID, h, old); err != nil {
			return nil, err
		} else if taken {
			return nil, errHawalaNumber
		}
	}

	reject := func(reason string) (*PushResponse, error) {
		if len(in.Events) == 0 {
			return nil, hawalaRefusal(reason)
		}
		return rejectTransfer(in, high, RejectedEvent{Reason: reason}), nil
	}
	// Also verify accounts whose financial amount did not change, including
	// purely descriptive edits. Only active private customers are eligible.
	accounts := hawalaAccounts(h, old)
	if len(accounts) == 0 {
		return nil, nil
	}
	p, err := state.load(ctx, tx, in.VaultID)
	if err != nil {
		return nil, err
	}
	stamp := time.Now().UnixMilli()
	if len(in.Events) > 0 {
		var leg entryCreatedPayload
		if json.Unmarshal(in.Events[0].Payload, &leg) != nil || leg.RecordedAtMS == nil {
			return nil, errInvalidHawala
		}
		stamp = *leg.RecordedAtMS
	}
	seen := map[string]string{}
	for key := range accounts {
		rel := p.Relationships[key.relationship]
		if rel == nil || p.Users[rel.UserBID] == nil {
			return reject(rejectTransferPending)
		}
		if scopes[key.relationship] || rel.VaultID != in.VaultID || rel.ArchivedAt != nil ||
			!visibleCustomer(p.Users[rel.UserBID]) || (seen[rel.UserBID] != "" && seen[rel.UserBID] != key.relationship) {
			return reject(rejectTransferPrivate)
		}
		seen[rel.UserBID] = key.relationship
		if err := requirePrivateBillHistory(ctx, tx, in.VaultID, rel.ID, key.currency, stamp); errors.Is(err, errBillPrivate) {
			return reject(rejectTransferPrivate)
		} else if err != nil {
			return nil, err
		}
	}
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

		// Also reject orphan edits and deletes that might otherwise take
		// effect only when the new entry is replayed.
		var collision bool
		err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM events WHERE event_id=$1::uuid)
			OR EXISTS (SELECT 1 FROM events WHERE redacted_at IS NULL
				AND event_type IN ('entry_created','entry_amended','entry_deleted','entry_settled','entry_disputed','entry_accepted')
				AND (COALESCE(local_target_id,target_id::text)=$2 OR payload->>'entry_id'=$2))
			OR ($5 AND EXISTS (SELECT 1 FROM events WHERE vault_id=$3::uuid AND event_type='entry_created'
				AND payload ? 'transfer_id' AND payload->>'transfer_id'=$4))`,
			ev.EventID, derefStr(ev.TargetID), in.VaultID, h.ID, in.hawalaChange == nil).Scan(&collision)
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
	if in.hawalaChange != nil {
		return saveHawalaChange(ctx, tx, in, row)
	}
	err := tx.QueryRow(ctx, `INSERT INTO book_hawalas (vault_id,revision,id,account_id,data)
		VALUES ($1::uuid,(SELECT COALESCE(MAX(revision),0)+1 FROM book_hawalas WHERE vault_id=$1::uuid),
			$2::uuid,$3::uuid,$4::jsonb) RETURNING revision`, in.VaultID, row.ID, in.AccountID, row.hawalaInput).Scan(&row.Revision)
	return row, err
}
