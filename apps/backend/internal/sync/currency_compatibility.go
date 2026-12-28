package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
)

var currencyCodePattern = regexp.MustCompile(`^[A-Z]{3}$`)

const maxJavaScriptSafeInteger int64 = 9007199254740991

// Baselines are optional metadata, so historical values that cannot survive
// the client's numeric representation must be omitted, never rounded/repaired.
func baselineMoneyRepresentable(amount json.Number) bool {
	minor, err := credit.Minor(amount.String())
	if err != nil || minor < 0 || minor > maxJavaScriptSafeInteger {
		return false
	}
	value, err := strconv.ParseFloat(amount.String(), 64)
	if err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return false
	}
	roundTripMinor, err := credit.Minor(strconv.FormatFloat(value, 'f', -1, 64))
	return err == nil && roundTripMinor == minor
}

// Opt-in recovery metadata for devices restored before snapshots carried an
// exact amount clock. Independent fields and pending outbox writes are absent.
type EntryCurrencyBaseline struct {
	ID               string      `json:"id"`
	AmountAFN        json.Number `json:"amount_afn"`
	Currency         string      `json:"currency"`
	OriginalCurrency string      `json:"original_currency,omitempty"`
	AmountHLC        HLC         `json:"amount_hlc"`
	AmountEventID    string      `json:"amount_event_id,omitempty"`
}

func (s *Service) entryCurrencyBaselines(ctx context.Context, vaultID string) ([]EntryCurrencyBaseline, error) {
	projection, err := LoadVaultProjection(ctx, s.pool, vaultID)
	if err != nil {
		return nil, err
	}
	rows := make([]EntryCurrencyBaseline, 0, len(projection.Entries))
	for _, entry := range projection.Entries {
		if entry.IsDeleted || entry.DeletedAt != nil || entry.AmountHLC == nil {
			continue
		}
		if !credit.ValidCurrency(entry.Currency) || (entry.OriginalCurrency != "" && !credit.ValidCurrency(entry.OriginalCurrency)) || !baselineMoneyRepresentable(entry.AmountAFN) {
			continue
		}
		clock := entry.AmountHLC
		if entry.ID == "" || clock.PMS <= 0 || clock.PMS > maxJavaScriptSafeInteger || clock.L < 0 || clock.L > maxJavaScriptSafeInteger || clock.DID == "" {
			continue
		}
		rows = append(rows, EntryCurrencyBaseline{
			ID: entry.ID, AmountAFN: entry.AmountAFN, Currency: entry.Currency,
			OriginalCurrency: entry.OriginalCurrency, AmountHLC: *entry.AmountHLC,
			AmountEventID: entry.amountEventID,
		})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
	return rows, nil
}

func validateEnabledCurrencies(value string) error {
	var codes []string
	if err := json.Unmarshal([]byte(value), &codes); err != nil || len(codes) == 0 || len(codes) > 64 {
		return errors.New("invalid enabled currencies")
	}
	seen := make(map[string]bool, len(codes))
	for _, code := range codes {
		if !currencyCodePattern.MatchString(code) || seen[code] {
			return errors.New("invalid enabled currencies")
		}
		seen[code] = true
	}
	return nil
}

// A nil list means the book has never restricted its legacy currencies.
func explicitBookCurrencies(ctx context.Context, tx pgx.Tx, vault string) ([]string, error) {
	var setting, preferred string
	err := tx.QueryRow(ctx, `SELECT v.default_entry_currency, COALESCE((
		SELECT payload->>'value' FROM events WHERE vault_id=v.vault_id AND redacted_at IS NULL
		AND event_type='vault_setting_set' AND payload->>'key'='enabled_currencies' AND server_seq>COALESCE((SELECT MAX(seq) FROM rial_switches WHERE vault_id=v.vault_id),0)
		ORDER BY hlc_physical_ms DESC,hlc_logical DESC,hlc_device_id DESC,server_seq DESC LIMIT 1),(SELECT payload->>'enabled_currencies' FROM events e WHERE e.vault_id=v.vault_id AND event_type='rial_toman_switched' ORDER BY server_seq DESC LIMIT 1),'')
		FROM vaults v WHERE v.vault_id=$1::uuid`, vault).Scan(&preferred, &setting)
	if err != nil || setting == "" {
		return nil, err
	}
	var enabled []string
	if err := json.Unmarshal([]byte(setting), &enabled); err != nil {
		return nil, err
	}
	return append(enabled, preferred), nil
}

func validateCurrencyPayload(event PushEvent) error {
	if event.EventType == EventPersonDefaultCurrencySet {
		return validatePersonDefaultCurrencyPushEvent(event)
	}
	if event.EventType == EventVaultSettingSet {
		_, err := decodeVaultSetting(event.Payload)
		return err
	}
	if event.EventType != EventEntryCreated && event.EventType != EventEntryAmended && event.EventType != EventEntrySettled {
		return nil
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		return err
	}
	// Go matches struct keys case-insensitively, but JSONB can reorder
	// differently cased fields. Require the same denomination at admission
	// and on every subsequent replay.
	for key := range payload {
		if (key != "currency" && strings.EqualFold(key, "currency")) ||
			(key != "changes" && strings.EqualFold(key, "changes")) {
			return errors.New("invalid currency field")
		}
	}
	if raw, present := payload["receipt_method"]; present && event.EventType == EventEntryCreated {
		method, err := receiptChange(raw)
		var direction string
		if err != nil || (method != nil && (json.Unmarshal(payload["type"], &direction) != nil || direction != "payment" || payload["transfer_id"] != nil)) {
			return errInvalidReceiptMethod
		}
	}
	if event.EventType == EventEntryAmended {
		if _, present := payload["changes"]; !present {
			return nil
		}
		var changes map[string]json.RawMessage
		if err := json.Unmarshal(payload["changes"], &changes); err != nil {
			return err
		}
		for key := range changes {
			if key != "currency" && strings.EqualFold(key, "currency") {
				return errors.New("invalid currency field")
			}
		}
		if raw, present := changes["receipt_method"]; present {
			if _, err := receiptChange(raw); err != nil {
				return err
			}
		}
		if _, present := changes["currency"]; !present {
			return nil // Preserve the validation contract of legacy amendments.
		}
		var typed entryAmendedChanges
		if err := json.Unmarshal(payload["changes"], &typed); err != nil {
			return err
		}
		currency, err := amendedCurrency(typed)
		if err != nil || currency == "" {
			return err
		}
		// json.Number also accepts a quoted JSON string; mobile requires an
		// actual number for this new amount+currency register.
		amount := bytes.TrimSpace(changes["amount_afn"])
		if len(amount) == 0 || amount[0] == '"' {
			return errors.New("currency edits require a numeric amount")
		}
		return nil
	}
	if value, present := payload["currency"]; present {
		var code string
		if json.Unmarshal(value, &code) != nil || !currencyCodePattern.MatchString(code) {
			return fmt.Errorf("invalid entry currency")
		}
	}
	return nil
}

func (h *Handler) CurrencyCapabilities(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]bool{"rial_toman": true, "multi_currency": true, "person_default_currency": true, "person_notes": true, "tally_notes": true, "tally_note_numbers": true, "entry_currency_edit": true, "balance_exchange": true, "notification_only_tallies": true, "one_way_tallies": true, "notification_preferences": true, "multi_currency_tabs": true, "people_discovery": true, "vault_account_invites": true, "vault_admin_invites": true, "people_profiles": true, "friendships": true})
}

const balanceExchangeHeader = "X-Kaata-Balance-Exchange"

func isBalanceExchange(eventType string, raw json.RawMessage) bool {
	if eventType != EventEntryCreated {
		return false
	}
	var p struct {
		Side string `json:"balance_exchange"`
	}
	return json.Unmarshal(raw, &p) == nil && p.Side != ""
}

func requireBalanceExchangeClient(w http.ResponseWriter, r *http.Request) bool {
	if r.Header.Get(balanceExchangeHeader) == "1" {
		return true
	}
	httpx.ErrorCode(w, http.StatusUpgradeRequired, "balance_exchange_upgrade_required",
		"Update Kaata to sync this book's customer balance conversions.")
	return false
}

func isEntryCurrencyEdit(eventType string, raw json.RawMessage) bool {
	if eventType != EventEntryAmended {
		return false
	}
	var payload struct {
		Changes map[string]json.RawMessage `json:"changes"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return false
	}
	_, present := payload.Changes["currency"]
	return present
}

func requireEntryCurrencyEditClient(w http.ResponseWriter, r *http.Request) bool {
	if r.Header.Get("X-Kaata-Entry-Currency-Edit") == "1" {
		return true
	}
	httpx.Error(w, http.StatusUpgradeRequired, "Update Kaata to sync this book's corrected tally currencies. Your records remain on this phone.")
	return false
}

// Check the fetched payload as well as the initial database guard. A first
// correction can commit between that guard and the subsequent data read.
func allowEntryCurrencyEvents(w http.ResponseWriter, r *http.Request, events []PulledEvent) bool {
	if r.Header.Get("X-Kaata-Rial-Toman") != "1" {
		for _, ev := range events {
			if ev.EventType == rialEvent {
				httpx.ErrorCode(w, 426, "rial_upgrade_required", "Update Kaata to sync this book")
				return false
			}
		}
	}
	edit := r.Header.Get("X-Kaata-Entry-Currency-Edit") == "1"
	exchange := r.Header.Get(balanceExchangeHeader) == "1"
	if edit && exchange {
		return true
	}
	for _, event := range events {
		if !edit && isEntryCurrencyEdit(event.EventType, event.Payload) {
			return requireEntryCurrencyEditClient(w, r)
		}
		if !exchange && isBalanceExchange(event.EventType, event.Payload) {
			return requireBalanceExchangeClient(w, r)
		}
	}
	return true
}

func allowEntryCurrencySnapshot(w http.ResponseWriter, r *http.Request, snapshot *SnapshotResponse) bool {
	if snapshot.Rial != nil && r.Header.Get("X-Kaata-Rial-Toman") != "1" {
		httpx.ErrorCode(w, 426, "rial_upgrade_required", "Update Kaata to restore this book")
		return false
	}
	var relationships map[string]string
	if r.Header.Get(balanceExchangeHeader) != "1" {
		relationships = make(map[string]string)
	}
	for _, entry := range snapshot.Entries {
		if entry.OriginalCurrency != "" && r.Header.Get("X-Kaata-Entry-Currency-Edit") != "1" {
			return requireEntryCurrencyEditClient(w, r)
		}
		if relationships != nil && entry.TransferID != "" {
			if relationships[entry.TransferID] == entry.RelationshipID {
				return requireBalanceExchangeClient(w, r)
			}
			relationships[entry.TransferID] = entry.RelationshipID
		}
	}
	return allowEntryCurrencyEvents(w, r, snapshot.Events)
}

// A unit change is one signed amount+currency value, never a bare relabel.
func amendedCurrency(changes entryAmendedChanges) (string, error) {
	if len(changes.Currency) == 0 {
		return "", nil
	}
	var code string
	if json.Unmarshal(changes.Currency, &code) != nil || !currencyCodePattern.MatchString(code) || changes.AmountAFN == nil {
		return "", errors.New("currency edits require a valid currency and amount together")
	}
	minor, err := credit.Minor(changes.AmountAFN.String())
	if err != nil || minor <= 0 || minor > 999999999999 {
		return "", errors.New("invalid currency edit amount")
	}
	return code, nil
}

// Old clients add every amount into one balance. Once a book contains another
// currency, they must upgrade before downloading or replacing its projection.
// Membership remains the ordinary service's responsibility; this query reveals
// no book state to a caller who is not an active member.
func (h *Handler) allowCurrencyClient(w http.ResponseWriter, r *http.Request, vaultID, accountID string) bool {
	return h.allowLedgerClient(w, r, vaultID, accountID, false)
}

// Block limited readers before exposing any compatibility information
// about the full ledger. Only the push handler has its own write admission.
func (h *Handler) allowLedgerClient(w http.ResponseWriter, r *http.Request, vaultID, accountID string, push bool) bool {
	if h.svc == nil || h.svc.pool == nil {
		return true
	}
	var legacy string
	var mixed bool
	var corrected bool
	var limited bool
	var exchanged bool
	err := h.svc.pool.QueryRow(r.Context(), `
		SELECT v.legacy_currency,v.currency <> v.legacy_currency OR EXISTS(SELECT 1 FROM events e WHERE e.vault_id=v.vault_id
		  AND e.event_type IN ('entry_created','entry_settled') AND COALESCE(e.payload->>'currency',v.legacy_currency) <> v.legacy_currency)
		 OR EXISTS(SELECT 1 FROM tab_parties p JOIN tabs t ON t.id=p.tab_id
		  WHERE p.vault_id=v.vault_id AND t.currency <> v.legacy_currency)
		 OR EXISTS(SELECT 1 FROM customer_credit_limits p
		  WHERE p.vault_id=v.vault_id AND p.currency <> v.legacy_currency),
		 EXISTS(SELECT 1 FROM events e WHERE e.vault_id=v.vault_id AND e.event_type='entry_amended'
		   AND e.payload->'changes' ? 'currency'), vault_limited(v.vault_id,$2::uuid),
		 (NOT $3::boolean AND EXISTS(SELECT 1 FROM events e WHERE e.vault_id=v.vault_id
		   AND e.event_type='entry_created' AND e.payload ? 'balance_exchange'))
		FROM vaults v WHERE v.vault_id=$1::uuid AND EXISTS(
		  SELECT 1 FROM vault_members m JOIN accounts a ON a.id=m.account_id
		  WHERE m.vault_id=v.vault_id AND m.account_id=$2::uuid
		  AND m.revoked_at IS NULL AND m.accepted_at IS NOT NULL AND a.pending_delete_at IS NULL)
	`, vaultID, accountID, r.Header.Get(balanceExchangeHeader) == "1").Scan(&legacy, &mixed, &corrected, &limited, &exchanged)
	if errors.Is(err, pgx.ErrNoRows) {
		// Leave missing/inactive membership to the normal service authority.
		// Never reveal this vault's currency or migration state to outsiders.
		return true
	}
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "Could not verify this book's currency support")
		return false
	}
	if limited {
		if !push {
			writeMembershipDenied(w, ErrVisibilityRestricted)
		}
		// A projection client never pulls this book's full log. Do not
		// expose information about its currency edits or linked tabs.
		return push
	}
	if local := r.Header.Get("X-Kaata-Legacy-Currency"); local != "" && local != legacy {
		httpx.ErrorCode(w, http.StatusConflict, "legacy_currency_mismatch",
			"This phone and the server disagree about this book's original currency. Keep this phone's records and contact Kaata support before syncing again.")
		return false
	}
	if corrected && r.Header.Get("X-Kaata-Entry-Currency-Edit") != "1" {
		return requireEntryCurrencyEditClient(w, r)
	}
	if exchanged {
		return requireBalanceExchangeClient(w, r)
	}
	if !h.allowSharedGroupClient(w, r, vaultID) {
		return false
	}
	if r.Header.Get("X-Kaata-Currencies") == "1" {
		return true
	}
	if mixed {
		httpx.Error(w, http.StatusUpgradeRequired, "Update Kaata to open this book's separate currency balances")
		return false
	}
	return true
}
