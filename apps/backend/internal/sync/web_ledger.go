package sync

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var errLedgerAccountUnavailable = errors.New("ledger account unavailable")
var errLedgerAmountUnsupported = errors.New("ledger amount cannot be represented exactly")

var webMoneyPattern = regexp.MustCompile(`^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$`)

// canonicalWebMoney expands valid JSON number notation without passing through
// float64 or narrowing legacy integers to int64. Redundant zeroes do not change
// precision; a non-zero fraction of a hundredth is refused rather than rounded.
func canonicalWebMoney(amount json.Number) (string, error) {
	parts := webMoneyPattern.FindStringSubmatch(amount.String())
	if parts == nil {
		return "", errLedgerAmountUnsupported
	}
	coefficient := parts[2] + parts[3]
	digits := strings.TrimLeft(coefficient, "0")
	if digits == "" {
		return "0", nil
	}
	exponent := 0
	if parts[4] != "" {
		var err error
		exponent, err = strconv.Atoi(parts[4])
		// Bound expansion to PostgreSQL NUMERIC's maximum integer digits. This
		// also avoids arithmetic overflow or an allocation from a hostile exponent.
		if err != nil || exponent < -131072 || exponent > 131072 {
			return "", errLedgerAmountUnsupported
		}
	}
	point := len(parts[2]) + exponent - (len(coefficient) - len(digits))
	digits = strings.TrimRight(digits, "0")
	if point > 131072 || len(digits)-point > 2 {
		return "", errLedgerAmountUnsupported
	}
	var plain string
	switch {
	case point <= 0:
		plain = "0." + strings.Repeat("0", -point) + digits
	case point >= len(digits):
		plain = digits + strings.Repeat("0", point-len(digits))
	default:
		plain = digits[:point] + "." + digits[point:]
	}
	return parts[1] + plain, nil
}

// WebLedger is a current, read-only view of the same event log used by mobile.
// Browser writes still use signed events through Push, including its role and
// credit admission checks. There is no second browser ledger or write authority.
type WebLedger struct {
	// Internal only. A limited response must not disclose the full cursor.
	observedSeq              int64
	CustomerNumbersSupported bool   `json:"customer_numbers_supported,omitempty"`
	AutoCustomerNumbers      bool   `json:"auto_customer_numbers,omitempty"`
	AutoNumbersHLC           *HLC   `json:"auto_customer_numbers_hlc,omitempty"`
	AutoNumbersEventID       string `json:"auto_customer_numbers_event_id,omitempty"`
	MaxCustomerNumber        int    `json:"max_customer_number,omitempty"`

	RialVersion            int64                  `json:"rial_version,omitempty"`
	HasRial                bool                   `json:"has_rial,omitempty"`
	Visibility             *rolepolicy.Visibility `json:"visibility,omitempty"`
	Permissions            *[]string              `json:"permissions,omitempty"`
	MemberRegistered       *bool                  `json:"member_registered,omitempty"`
	VaultID                string                 `json:"vault_id"`
	Name                   string                 `json:"name"`
	Role                   string                 `json:"role"`
	Currency               string                 `json:"currency"`
	LegacyCurrency         string                 `json:"legacy_currency"`
	DefaultEntryCurrency   string                 `json:"default_entry_currency"`
	EnabledCurrencies      []string               `json:"enabled_currencies"`
	ArchivedAtMS           *int64                 `json:"archived_at_ms"`
	ServerSeq              int64                  `json:"server_seq"`
	HLCLast                HLC                    `json:"hlc_last"`
	DeviceRegistered       bool                   `json:"device_registered"`
	DevicePubkey           *string                `json:"device_pubkey"`
	People                 []WebLedgerPerson      `json:"people"`
	CustomerGroups         []WebCustomerGroup     `json:"customer_groups"`
	BillLinksEnabled       bool                   `json:"bill_links_enabled"`
	CanManageBillSettings  bool                   `json:"can_manage_bill_settings,omitempty"`
	BillLanguage           string                 `json:"bill_language,omitempty"`
	BillMessages           map[string]string      `json:"bill_messages,omitempty"`
	Entries                []WebLedgerEntry       `json:"entries"`
	SharedPrivateEntries   []WebLedgerEntry       `json:"shared_private_entries"`
	IncompletePeople       int                    `json:"incomplete_people"`
	CreditBalancesComplete bool                   `json:"credit_balances_complete"`
	ObservedLifecycle      bool                   `json:"observed_lifecycle"`
	// An older server refuses a hawala posting with the user's own note.
	HawalaNotes bool `json:"hawala_notes"`
	// Which rates this kaata follows, so that the web asks for them only then.
	// An older server says nothing.
	ExchangeRates *webRateChoice `json:"exchange_rates,omitempty"`

	// An older server can't distinguish a missing override from one it
	// doesn't know how to read. Only offer edits when explicitly supported.
	CanManageCustomerBillLanguages bool `json:"can_manage_customer_bill_languages,omitempty"`
}

type webRateChoice struct {
	Revision int64  `json:"revision"`
	Source   string `json:"source"`
}

type WebLedgerPerson struct {
	CustomerNumber        string `json:"customer_number,omitempty"`
	CustomerNumberHLC     *HLC   `json:"customer_number_hlc,omitempty"`
	CustomerNumberEventID string `json:"customer_number_event_id,omitempty"`

	RelationshipID       string           `json:"relationship_id"`
	UserID               string           `json:"user_id"`
	Name                 string           `json:"name"`
	CreatedAt            int64            `json:"created_at"`
	LastEntryAt          *int64           `json:"last_entry_at"`
	IsSettled            *bool            `json:"is_settled"`
	PhoneE164            *string          `json:"phone_e164"`
	ReleasedPhoneE164    *string          `json:"released_phone_e164,omitempty"`
	BillLanguage         string           `json:"bill_language,omitempty"`
	DefaultEntryCurrency *string          `json:"default_entry_currency"`
	Note                 *string          `json:"note,omitempty"`
	NoteHLC              *HLC             `json:"note_hlc"`
	NoteEventID          *string          `json:"note_event_id"`
	ArchivedAt           *int64           `json:"archived_at"`
	ReadOnly             bool             `json:"read_only"`
	ReadOnlyReason       *string          `json:"read_only_reason"`
	SettledThrough       map[string]int64 `json:"settled_through"`
	GroupIDs             []string         `json:"group_ids"`
	Shared               *WebSharedPerson `json:"shared"`
}

type WebCustomerGroup struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type webDeletionHistory struct {
	EditedByAccountID  *string `json:"edited_by_account_id"`
	EditedAtMS         *int64  `json:"edited_at_ms"`
	DeletedByAccountID *string `json:"deleted_by_account_id"`
	DeletedAtMS        int64   `json:"deleted_at_ms"`
}

type WebLedgerEntry struct {
	HawalaID       string  `json:"hawala_id,omitempty"`
	ReceiptMethod  *string `json:"receipt_method,omitempty"`
	TransferID     string  `json:"transfer_id,omitempty"`
	BillBalance    bool    `json:"bill_balance,omitempty"`
	TransferSide   string  `json:"transfer_side,omitempty"`
	ID             string  `json:"id"`
	RelationshipID string  `json:"relationship_id"`
	Type           string  `json:"type"`
	// Strings preserve historical decimal amounts without JavaScript rounding.
	AmountAFN      string  `json:"amount_afn"`
	Currency       string  `json:"currency"`
	Note           *string `json:"note"`
	CreatedAt      int64   `json:"created_at"`
	RecordedAtMS   int64   `json:"recorded_at_ms,omitempty"`
	UpdatedAt      int64   `json:"updated_at"`
	CurrentEventID string  `json:"current_event_id"`
	IsDeleted      bool    `json:"is_deleted"`
	ReadOnly       bool    `json:"read_only"`
	SettledAt      *int64  `json:"settled_at"`
	DisputedAt     *int64  `json:"disputed_at"`

	DeletionHistory *webDeletionHistory `json:"deletion_history,omitempty"`

	// Private web-only display data. Note is the wording a customer can see.
	HawalaDescription *WebHawalaDescription `json:"hawala_description,omitempty"`
}

// Ledger — GET /v1/sync/ledger?vault_id=<uuid> (PROTECTED).
func (h *Handler) Ledger(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vaultID := r.URL.Query().Get("vault_id")
	if _, err := uuid.Parse(vaultID); err != nil {
		httpx.Error(w, http.StatusBadRequest, "vault_id must be a uuid")
		return
	}
	view, err := h.svc.WebLedger(r.Context(), claims.AccountID, claims.InstallID, vaultID)
	if err != nil {
		switch {
		case errors.Is(err, errLedgerAccountUnavailable):
			httpx.Error(w, http.StatusUnauthorized, "account is unavailable")
		case errors.Is(err, errLedgerAmountUnsupported):
			httpx.ErrorCode(w, http.StatusUnprocessableEntity, "ledger_amount_unsupported",
				"This kaata contains an amount the web app cannot display exactly. Open it in the mobile app.")
		case errors.Is(err, ErrNotMember), errors.Is(err, ErrVaultNotFound), errors.Is(err, ErrVaultArchived):
			writeMembershipDenied(w, err)
		default:
			log.Printf("web ledger read failed: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load kaata")
		}
		return
	}
	if view.Visibility != nil {
		h.svc.noteRialPull(r, vaultID, claims.AccountID, claims.InstallID, view.observedSeq)
	}
	writeWebLedger(w, r, view)
}

// An open page asks for its ledger every half minute. If nothing changed it
// gets an empty 304. A limited view has the time of the request in it, so it is
// always sent in full.
func writeWebLedger(w http.ResponseWriter, r *http.Request, view *WebLedger) {
	if view.Visibility != nil {
		httpx.JSON(w, http.StatusOK, view)
		return
	}
	body, err := json.Marshal(view)
	if err != nil {
		log.Printf("web ledger encoding failed: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load kaata")
		return
	}
	// Weak, because the answer may be compressed on its way.
	etag := fmt.Sprintf(`W/"%x"`, sha256.Sum256(body))
	w.Header().Set("ETag", etag)
	w.Header().Set("Access-Control-Expose-Headers", "ETag")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// WebLedger reads authorization, metadata, event history and tab bindings in one
// database snapshot. A cached snapshot cannot serve this endpoint: its arrays
// may be 24 hours old and would need the mobile tail applier to become current.
func (s *Service) WebLedger(ctx context.Context, accountID, installID, vaultID string) (*WebLedger, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var active bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id=$1::uuid AND pending_delete_at IS NULL AND disabled_at IS NULL)`, accountID).Scan(&active); err != nil {
		return nil, err
	}
	if !active {
		return nil, errLedgerAccountUnavailable
	}
	view := &WebLedger{VaultID: vaultID, People: []WebLedgerPerson{}, Entries: []WebLedgerEntry{}, ObservedLifecycle: true, HawalaNotes: true}
	var archivedAt *time.Time
	err = tx.QueryRow(ctx, `
		SELECT name, currency, legacy_currency, default_entry_currency, archived_at
		FROM vaults WHERE vault_id=$1::uuid`, vaultID).
		Scan(&view.Name, &view.Currency, &view.LegacyCurrency, &view.DefaultEntryCurrency, &archivedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrVaultNotFound
	}
	if err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, `SELECT role FROM vault_members WHERE vault_id=$1::uuid AND account_id=$2::uuid
		AND accepted_at IS NOT NULL AND revoked_at IS NULL`, vaultID, accountID).Scan(&view.Role)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotMember
	}
	if err != nil {
		return nil, err
	}
	if archivedAt != nil {
		if view.Role != "owner" {
			return nil, ErrVaultArchived
		}
		ms := archivedAt.UnixMilli()
		view.ArchivedAtMS = &ms
	}
	if err := checkReadmittedDevice(ctx, tx, vaultID, accountID, installID); err != nil {
		return nil, err
	}
	visibility, err := rolepolicy.ReadVisibility(ctx, tx, vaultID, accountID)
	if err != nil {
		return nil, err
	}
	if visibility.Limited() {
		view.Visibility = &visibility
	}
	permissions := []string{}
	if archivedAt == nil {
		events := []string{EventEntryCreated, EventPersonAdded}
		if !visibility.Limited() {
			events = append(events, EventEntryAmended, EventEntryDeleted, EventPersonRenamed,
				EventGroupCreated, EventVaultSettingSet)
		}
		for _, event := range events {
			if (visibility.Limited() && view.Role != "clerk") || !CheckEventPermissionByRole(view.Role, event) {
				continue
			}
			permission := customRolePermission(event)
			allowed, err := rolepolicy.Allows(ctx, tx, vaultID, accountID, permission)
			if err != nil {
				return nil, err
			}
			if allowed {
				permissions = append(permissions, permission)
			}
		}
	}
	view.Permissions = &permissions
	if err := tx.QueryRow(ctx, `SELECT (SELECT encode(device_pubkey,'base64') FROM vault_devices WHERE vault_id=$1::uuid
		AND device_id=$2::uuid AND account_id=$3::uuid AND removed_at_ms IS NULL)`, vaultID, installID, accountID).Scan(&view.DevicePubkey); err != nil {
		return nil, err
	}
	view.DeviceRegistered = view.DevicePubkey != nil
	events, high, err := loadVaultEvents(ctx, tx, vaultID)
	if err != nil {
		return nil, err
	}
	projection, err := ApplyEvents(events)
	if err != nil {
		return nil, fmt.Errorf("project web ledger: %w", err)
	}
	view.ServerSeq = high
	if projection.Rial != nil {
		view.RialVersion = projection.Rial.Seq
	}
	view.HasRial = view.Currency == "IRR" || view.LegacyCurrency == "IRR" || view.DefaultEntryCurrency == "IRR" || projection.hasRial()
	if !view.HasRial && !visibility.Limited() {
		if err := tx.QueryRow(ctx, rialUsedSQL, vaultID).Scan(&view.HasRial); err != nil {
			return nil, err
		}
	}
	linked := map[string]bool{}
	rows, err := tx.Query(ctx, `SELECT DISTINCT relationship_id::text FROM tab_parties
		WHERE vault_id=$1::uuid AND relationship_id IS NOT NULL`, vaultID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var relationshipID string
		if err := rows.Scan(&relationshipID); err != nil {
			rows.Close()
			return nil, err
		}
		linked[relationshipID] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	view.SharedPrivateEntries = []WebLedgerEntry{}
	if visibility.Limited() {
		if err := populateLimitedLedger(view, &projection, events, linked, accountID, installID); err != nil {
			return nil, err
		}
	} else {
		// Full access can still carry a custom manager role that forbids
		// settings changes. Advertise editing only when the push gate allows it.
		view.CanManageBillSettings = archivedAt == nil && view.Role == "owner"
		if archivedAt == nil && view.Role == "manager" {
			view.CanManageBillSettings, err = rolepolicy.Allows(ctx, tx, vaultID, accountID, rolepolicy.VaultSettings)
			if err != nil {
				return nil, err
			}
		}
		view.CanManageCustomerBillLanguages = view.CanManageBillSettings
		exchange, err := readRateSettings(ctx, tx, vaultID)
		if err != nil {
			return nil, err
		}
		view.ExchangeRates = &webRateChoice{Revision: exchange.Revision, Source: exchange.Source}
		if err := populateWebLedger(view, &projection, events, linked); err != nil {
			return nil, err
		}
		populateCustomerNumbers(view, &projection)
		if err := populateWebSharedLedger(ctx, tx, view, &projection); err != nil {
			return nil, err
		}
		if err := populateWebHawalaDescriptions(ctx, tx, view, accountID, events); err != nil {
			return nil, err
		}
	}
	if err := populateEditedNotes(ctx, tx, view); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return view, nil
}

// Project an allowlisted subset before deriving activity. Never pass a
// limited reader the shared-tab projection, internal notes, or the full
// vault's server cursor and most recent author's device ID.
func populateLimitedLedger(view *WebLedger, p *Projection, events []LedgerEvent, linked map[string]bool, accountID, installID string) error {
	member := p.Members[accountID]
	registered := member != nil && member.RemovedAt == nil
	view.MemberRegistered = &registered
	view.observedSeq = view.ServerSeq
	view.ServerSeq = 0
	view.ObservedLifecycle = false
	visible := NewProjection()
	visible.PeriodUnits = p.PeriodUnits
	visible.VaultSettings["enabled_currencies"] = p.VaultSettings["enabled_currencies"]
	for id, rel := range p.Relationships {
		user := p.Users[rel.UserBID]
		if linked[id] || rel.ArchivedAt != nil || !visibleCustomer(user) {
			continue
		}
		visible.Users[user.ID] = user
		visible.Relationships[id] = &RelationshipProjection{
			ID: id, UserBID: user.ID, DefaultEntryCurrency: rel.DefaultEntryCurrency,
		}
	}
	for id, entry := range p.Entries {
		if visible.Relationships[entry.RelationshipID] == nil || entry.IsDeleted || entry.DeletedAt != nil ||
			(view.Visibility.OwnEntriesOnly && (entry.creatorAccountID == "" || entry.creatorAccountID != accountID)) {
			continue
		}
		visible.Entries[id] = entry
	}
	// A seat hiding only the member list still sees complete balances on
	// private accounts. Keep settlement boundaries for those accounts.
	showTotals := !view.Visibility.OwnEntriesOnly && !view.Visibility.HideTotals
	var settlements []LedgerEvent
	if showTotals {
		for _, e := range events {
			if e.EventType == EventEntrySettled && visible.Relationships[derefStr(e.RelationshipID)] != nil {
				settlements = append(settlements, e)
			}
		}
	}
	if err := populateWebLedger(view, &visible, settlements, nil); err != nil {
		return err
	}
	view.HLCLast = HLC{PMS: time.Now().UnixMilli(), DID: installID}
	view.CreditBalancesComplete = false
	view.BillLinksEnabled = false
	view.CanManageBillSettings = false
	view.CanManageCustomerBillLanguages = false
	if !showTotals {
		for i := range view.People {
			view.People[i].IsSettled = nil
		}
	}
	for i := range view.Entries {
		view.Entries[i].ReadOnly = true
		if !showTotals {
			view.Entries[i].SettledAt = nil
		}
	}
	return nil
}

func populateWebLedger(view *WebLedger, p *Projection, events []LedgerEvent, linked map[string]bool) error {
	// Private rows include every field needed for exact credit exposure. Linked
	// accounts still explicitly carry shared_tab and must not be treated as zero.
	view.CreditBalancesComplete = true
	view.BillLinksEnabled = p.VaultSettings["share_bill_links"] != "false"
	view.BillLanguage = p.VaultSettings["bill_language"]
	view.BillMessages = nil
	for _, language := range []string{"en", "fa", "ps"} {
		if template := p.VaultSettings["bill_message_"+language]; strings.TrimSpace(template) != "" {
			if view.BillMessages == nil {
				view.BillMessages = make(map[string]string)
			}
			view.BillMessages[language] = template
		}
	}
	view.CustomerGroups = []WebCustomerGroup{}
	activeGroups := make(map[string]bool, len(p.CustomerGroups))
	for _, group := range p.CustomerGroups {
		if group.ArchivedAt == nil && group.VaultID == view.VaultID {
			activeGroups[group.ID] = true
			view.CustomerGroups = append(view.CustomerGroups, WebCustomerGroup{ID: group.ID, Name: group.Name})
		}
	}
	sort.Slice(view.CustomerGroups, func(i, j int) bool {
		a, b := view.CustomerGroups[i], view.CustomerGroups[j]
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID < b.ID
	})
	view.EnabledCurrencies = []string{view.DefaultEntryCurrency}
	if raw := p.VaultSettings["enabled_currencies"]; validateEnabledCurrencies(raw) == nil {
		_ = json.Unmarshal([]byte(raw), &view.EnabledCurrencies)
	}
	// The book default is always a usable choice, including older clients that
	// changed their default without updating the separate choices setting.
	hasDefault := false
	for _, code := range view.EnabledCurrencies {
		hasDefault = hasDefault || code == view.DefaultEntryCurrency
	}
	if !hasDefault {
		view.EnabledCurrencies = append([]string{view.DefaultEntryCurrency}, view.EnabledCurrencies...)
	}
	type boundary struct {
		at       int64
		currency string
	}
	settlements := map[string][]boundary{}
	released := releasedPhones(view, p, events)
	noteWinners := map[string]*string{}
	for _, event := range events {
		if CompareHLC(event.HLC, view.HLCLast) > 0 {
			view.HLCLast = event.HLC
		}
		if event.EventType == EventPersonNoteSet && event.RelationshipID != nil && event.TargetID == *event.RelationshipID {
			rel := p.Relationships[event.TargetID]
			if rel != nil && rel.NoteFieldHLC != nil && CompareHLC(event.HLC, *rel.NoteFieldHLC) == 0 {
				// Equal-clock competing events have no trustworthy winning UUID.
				if _, seen := noteWinners[rel.ID]; seen {
					noteWinners[rel.ID] = nil
				} else {
					id := event.EventID
					noteWinners[rel.ID] = &id
				}
			}
		}
		if event.EventType != EventEntrySettled || event.RelationshipID == nil {
			continue
		}
		var payload struct {
			SettledAtMS int64  `json:"settled_at_ms"`
			Currency    string `json:"currency"`
		}
		if json.Unmarshal(event.Payload, &payload) != nil || payload.SettledAtMS <= 0 {
			continue
		}
		if unit := p.PeriodUnits[event.EventID]; unit != "" {
			payload.Currency = unit
		}
		if payload.Currency == "" {
			payload.Currency = view.LegacyCurrency
		}
		settlements[*event.RelationshipID] = append(settlements[*event.RelationshipID], boundary{payload.SettledAtMS, payload.Currency})
	}
	for _, rel := range p.Relationships {
		user := p.Users[rel.UserBID]
		if user == nil {
			continue
		}
		person := WebLedgerPerson{RelationshipID: rel.ID, UserID: user.ID, Name: user.DisplayName, CreatedAt: user.CreatedAt,
			PhoneE164: user.PhoneE164, DefaultEntryCurrency: rel.DefaultEntryCurrency, ArchivedAt: rel.ArchivedAt,
			BillLanguage:   customerBillLanguageOverride(p.VaultSettings[customerBillLanguagePrefix+user.ID]),
			Note:           rel.Note,
			NoteHLC:        rel.NoteFieldHLC,
			NoteEventID:    noteWinners[rel.ID],
			SettledThrough: map[string]int64{}, GroupIDs: []string{}}
		if rel.ArchivedAt != nil {
			person.ReleasedPhoneE164 = released[user.ID]
		}
		for _, id := range relationshipGroupIDs(rel) {
			if activeGroups[id] {
				person.GroupIDs = append(person.GroupIDs, id)
			}
		}
		for _, closed := range settlements[rel.ID] {
			if closed.at > person.SettledThrough[closed.currency] {
				person.SettledThrough[closed.currency] = closed.at
			}
		}
		if linked[rel.ID] {
			reason := "shared_tab"
			person.ReadOnly, person.ReadOnlyReason = true, &reason
			if rel.ArchivedAt == nil {
				view.IncompletePeople++
			}
		} else if rel.ArchivedAt != nil || view.ArchivedAtMS != nil {
			reason := "archived"
			person.ReadOnly, person.ReadOnlyReason = true, &reason
		}
		view.People = append(view.People, person)
	}
	privatePeople := map[string]*WebLedgerPerson{}
	for i := range view.People {
		person := &view.People[i]
		if !linked[person.RelationshipID] {
			privatePeople[person.RelationshipID] = person
		}
	}
	for _, entry := range p.Entries {
		rel := p.Relationships[entry.RelationshipID]
		if rel == nil {
			continue
		}
		currency := entry.Currency
		if currency == "" {
			currency = view.LegacyCurrency
		}
		amount, err := canonicalWebMoney(entry.AmountAFN)
		if err != nil {
			return fmt.Errorf("entry %s: %w", entry.ID, err)
		}
		recordedAt := entry.RecordedAtMS
		if recordedAt == 0 {
			recordedAt = entry.CreatedAt // Older snapshots predate editable business dates.
		}
		row := WebLedgerEntry{ID: entry.ID, RelationshipID: entry.RelationshipID, Type: entry.Type,
			HawalaID:      entry.HawalaID,
			ReceiptMethod: entry.ReceiptMethod,
			TransferID:    entry.TransferID, TransferSide: entry.TransferSide,
			BillBalance: entry.BillBalance,
			AmountAFN:   amount, Currency: currency, Note: entry.Note,
			CreatedAt: entry.CreatedAt, RecordedAtMS: recordedAt, UpdatedAt: entry.UpdatedAt, CurrentEventID: entry.CurrentEventID,
			IsDeleted: entry.IsDeleted || entry.DeletedAt != nil, SettledAt: entry.SettledAt, DisputedAt: entry.DisputedAt,
			ReadOnly: entry.BillBalance || entry.HawalaID != "" || entry.TransferID != "" || entry.IsSettled || entry.SettledAt != nil || entry.DisputedAt != nil || rel.ArchivedAt != nil || view.ArchivedAtMS != nil}
		for _, closed := range settlements[entry.RelationshipID] {
			if closed.currency == currency && recordedAt <= closed.at {
				row.ReadOnly = true
				if row.SettledAt == nil || closed.at < *row.SettledAt {
					at := closed.at
					row.SettledAt = &at
				}
			}
		}
		// Keep the same private settlement boundaries on both paths. A
		// shared customer's private rows alone cannot determine the balance.
		if linked[entry.RelationshipID] {
			row.ReadOnly = true
			view.SharedPrivateEntries = append(view.SharedPrivateEntries, row)
		} else {
			row.DeletionHistory = entry.deletionHistory
			view.Entries = append(view.Entries, row)
		}
	}
	if err := setWebPersonActivity(privatePeople, view.Entries); err != nil {
		return err
	}
	sort.Slice(view.People, func(i, j int) bool { return view.People[i].RelationshipID < view.People[j].RelationshipID })
	sort.Slice(view.Entries, func(i, j int) bool {
		if view.Entries[i].CreatedAt != view.Entries[j].CreatedAt {
			return view.Entries[i].CreatedAt > view.Entries[j].CreatedAt
		}
		return view.Entries[i].ID < view.Entries[j].ID
	})
	return nil
}

// Mobile's unified customer list uses the latest non-deleted business date,
// falling back to the user's creation date when there are no tallies. An amount
// or note edit does not become recent activity; date amendments and deletions
// change the current maximum. Explicitly settled customers sort after open
// ones, and a merely-zero balance is not an explicit settlement.
func setWebPersonActivity(people map[string]*WebLedgerPerson, entries []WebLedgerEntry) error {
	type currencyActivity struct {
		latest         int64
		recordedLatest int64
		balance        *big.Int
	}
	activity := map[string]map[string]*currencyActivity{}
	for _, entry := range entries {
		if entry.IsDeleted || people[entry.RelationshipID] == nil {
			continue
		}
		currencies := activity[entry.RelationshipID]
		if currencies == nil {
			currencies = map[string]*currencyActivity{}
			activity[entry.RelationshipID] = currencies
		}
		current := currencies[entry.Currency]
		if current == nil {
			current = &currencyActivity{latest: entry.CreatedAt, balance: new(big.Int)}
			currencies[entry.Currency] = current
		}
		if entry.CreatedAt > current.latest {
			current.latest = entry.CreatedAt
		}
		recordedAt := entry.RecordedAtMS
		if recordedAt == 0 {
			recordedAt = entry.CreatedAt
		}
		if recordedAt > current.recordedLatest {
			current.recordedLatest = recordedAt
		}
		// Every row has already passed canonicalWebMoney: at most two decimal
		// places, no exponent, and no narrowing of large historical amounts.
		whole, fraction, _ := strings.Cut(entry.AmountAFN, ".")
		minor, ok := new(big.Int).SetString(whole+fraction+strings.Repeat("0", 2-len(fraction)), 10)
		if !ok {
			return errLedgerAmountUnsupported
		}
		if entry.Type == "debt" {
			current.balance.Add(current.balance, minor)
		} else if entry.Type == "payment" {
			current.balance.Sub(current.balance, minor)
		}
	}
	for _, person := range people {
		person.LastEntryAt = nil
		currencies := activity[person.RelationshipID]
		settled := len(currencies) > 0
		for currency, current := range currencies {
			if person.LastEntryAt == nil || current.latest > *person.LastEntryAt {
				latest := current.latest
				person.LastEntryAt = &latest
			}
			boundary, explicit := person.SettledThrough[currency]
			if current.balance.Sign() != 0 || !explicit || boundary < current.recordedLatest {
				settled = false
			}
		}
		person.IsSettled = &settled
	}
	return nil
}
