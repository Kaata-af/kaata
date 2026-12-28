package sync

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

const (
	numberPrefix = "customer_number:"
	autoNumbers  = "auto_customer_numbers"
	numberFilter = "customer_number_verified IS TRUE"
)

var canonicalCustomerNumber = regexp.MustCompile("^[1-9][0-9]{0,5}$")

// CustomerNumbers repairs an upgrade after a snapshot taken by an older phone.
// The normal ledger cursor can already be past every one of these events.
func (h *Handler) CustomerNumbers(w http.ResponseWriter, r *http.Request) {
	h.noteHistory(w, r, numberFilter)
}

func numberSetting(key string) bool {
	return key == autoNumbers || strings.HasPrefix(key, numberPrefix)
}

func validNumberSetting(raw json.RawMessage) bool {
	var key, value string
	if !decodeBookObject(raw, map[string]any{"key": &key, "value": &value}) {
		return false
	}
	if key == autoNumbers {
		return value == "true" || value == "false"
	}
	id, ok := strings.CutPrefix(key, numberPrefix)
	return ok && ledgerUUID(id) && (value == "" || canonicalCustomerNumber.MatchString(value))
}

// Decode independently so a bad optional value cannot break a customer add.
func initialNumber(raw json.RawMessage) string {
	var fields map[string]json.RawMessage
	var value string
	if json.Unmarshal(raw, &fields) != nil || json.Unmarshal(fields["customer_number"], &value) != nil || !canonicalCustomerNumber.MatchString(value) {
		return ""
	}
	return value
}

// An add-only helper must not be able to change a number by sending another
// creation for an existing relationship. Push holds the vault row lock.
// Failure to prove the optional label never changes admission of the customer.
func verifyNumberedAdd(ctx context.Context, tx pgx.Tx, vault, author uuid.UUID, anchor []byte, ev *PushEvent) (bool, error) {
	var person personAddedPayload
	if !ledgerUUID(derefStr(ev.RelationshipID)) || json.Unmarshal(ev.Payload, &person) != nil ||
		!ledgerUUID(person.UserID) || person.UserID != derefStr(ev.TargetID) {
		return false, nil
	}
	if refusal, err := admitSignedMetadata(ctx, tx, vault, author, anchor, ev); err != nil || refusal != nil {
		return false, err
	}
	if allowed, err := rolepolicy.Allows(ctx, tx, vault.String(), author.String(), rolepolicy.PersonAdd); err != nil || !allowed {
		return false, err
	}
	var verified bool
	err := tx.QueryRow(ctx, `SELECT NOT vault_limited($1,$4) AND NOT EXISTS (
		SELECT 1 FROM events WHERE vault_id=$1 AND relationship_id=$2::uuid
		AND event_type='person_added' AND redacted_at IS NULL AND event_id<>$3::uuid)`,
		vault, *ev.RelationshipID, ev.EventID, author).Scan(&verified)
	return verified, err
}

type numberWrite struct {
	Value string `json:"value"`
	Clock HLC    `json:"hlc"`
	ID    string `json:"event_id"`
}

func (n *numberWrite) newer(e *LedgerEvent, value string) *numberWrite {
	if n != nil {
		cmp := CompareHLC(e.HLC, n.Clock)
		if cmp < 0 || (cmp == 0 && e.EventID <= n.ID) {
			return n
		}
	}
	return &numberWrite{Value: value, Clock: e.HLC, ID: e.EventID}
}

// Fold after creating relationships so a setting can arrive before the add.
// Compare clocks even across Rial switch boundaries. Empty is a real clear.
func applyCustomerNumbers(p *Projection, events []LedgerEvent) {
	for i := range events {
		e := &events[i]
		if !e.numberVerified {
			continue
		}
		var id, value string
		switch e.EventType {
		case EventPersonAdded:
			id, value = derefStr(e.RelationshipID), initialNumber(e.Payload)
			if value == "" {
				continue
			}
		case EventVaultSettingSet:
			var setting vaultSettingSetPayload
			if json.Unmarshal(e.Payload, &setting) != nil {
				continue
			}
			if setting.Key == autoNumbers {
				p.AutoNumbers = p.AutoNumbers.newer(e, setting.Value)
				continue
			}
			id, value = strings.TrimPrefix(setting.Key, numberPrefix), setting.Value
		default:
			continue
		}
		if rel := p.Relationships[id]; rel != nil && rel.VaultID == e.VaultID {
			rel.Number = rel.Number.newer(e, value)
		}
	}
}

// Only the full, private ledger calls this. Include archived relationships
// even when they aren't displayed and compute the maximum from current values.
func populateCustomerNumbers(view *WebLedger, p *Projection) {
	// Let a new page distinguish an untouched book from an older server.
	view.CustomerNumbersSupported = true
	if n := p.AutoNumbers; n != nil {
		view.AutoCustomerNumbers = n.Value == "true"
		view.AutoNumbersHLC, view.AutoNumbersEventID = &n.Clock, n.ID
	}
	for _, rel := range p.Relationships {
		if rel.Number != nil {
			value, _ := strconv.Atoi(rel.Number.Value)
			view.MaxCustomerNumber = max(view.MaxCustomerNumber, value)
		}
	}
	for i := range view.People {
		person := &view.People[i]
		if rel := p.Relationships[person.RelationshipID]; rel != nil && rel.Number != nil {
			person.CustomerNumber = rel.Number.Value
			person.CustomerNumberHLC = &rel.Number.Clock
			person.CustomerNumberEventID = rel.Number.ID
		}
	}
}
