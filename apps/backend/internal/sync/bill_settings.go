package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const billMessageMaxLength = 1000

// One independent clock per customer, including a tombstone ("default")
// when returning to the Kaata language. A local user ID may predate UUIDs.
// It can also arrive before the person's offline creation event.
const customerBillLanguagePrefix = "bill_language:"
const customerBillLanguagePattern = "^" + customerBillLanguagePrefix + "[A-Za-z0-9_-]{1,64}$"

var customerBillLanguageKey = regexp.MustCompile(customerBillLanguagePattern)
var errInvalidBillSetting = errors.New("invalid bill setting")

func customerBillLanguageOverride(value string) string {
	switch value {
	case "en", "fa", "ps", "ask":
		return value
	}
	return ""
}

// These keys have no unsigned legacy history. Keep the existing
// share_bill_links admission rules for older clients.
func isBillTextSetting(key string) bool {
	switch key {
	case "bill_language", "bill_message_en", "bill_message_fa", "bill_message_ps":
		return true
	}
	return strings.HasPrefix(key, customerBillLanguagePrefix)
}

// A relayed setting or numbered add must be signed by the author whose
// permissions are checked. Otherwise the web could show data a phone rejects.
func admitSignedMetadata(ctx context.Context, tx pgx.Tx, vaultID, author uuid.UUID, anchor []byte, ev *PushEvent) (*RejectedEvent, error) {
	signer := verifiedEventSigner(vaultID.String(), ev)
	if signer == nil || (ev.EventType == EventVaultSettingSet && (derefStr(ev.TargetID) != vaultID.String() || ev.RelationshipID != nil)) {
		return &RejectedEvent{EventID: ev.EventID, Reason: "invalid_payload"}, nil
	}
	bound, err := billSignerBound(ctx, tx, vaultID, author, anchor, signer, ev)
	if err != nil {
		return nil, err
	}
	if !bound {
		return &RejectedEvent{EventID: ev.EventID, Reason: RejectReasonMembershipUnverified}, nil
	}
	return nil, nil
}

// Bill settings and itemized sales both need to survive verification on
// other phones. A valid signature alone does not identify the author's key.
func billSignerBound(ctx context.Context, tx pgx.Tx, vaultID, author uuid.UUID, anchor, signer []byte, ev *PushEvent) (bool, error) {
	bound, err := signingDeviceBound(ctx, tx, vaultID, author, ev.HLC.DeviceID, signer)
	if err != nil {
		return false, err
	}
	// The first owner can sign offline before the installation is registered.
	// Accept that original trust anchor only for its owner and never override
	// a later transfer, explicit device binding or removal.
	if !bound && bytes.Equal(signer, anchor) {
		guard, err := requiresCurrentMembershipAuthority(ctx, tx, vaultID.String(), ev.EventID)
		if err != nil {
			return false, err
		}
		if !guard {
			err := tx.QueryRow(ctx, `SELECT EXISTS (
				SELECT 1 FROM vaults WHERE vault_id=$1 AND owner_account_id=$2
				  AND NOT EXISTS (SELECT 1 FROM vault_devices WHERE vault_id=$1
				                  AND (device_id=$3::uuid OR device_pubkey=$4))
			)`, vaultID, author, ev.HLC.DeviceID, signer).Scan(&bound)
			if err != nil {
				return false, err
			}
		}
	}
	return bound, nil
}

// encoding/json replaces a lone surrogate with U+FFFD, but the original
// payload would fail the PostgreSQL JSONB insert and abort the entire batch.
// Match escaped backslashes and complete pairs first so literal text and
// valid escaped emoji are never mistaken for isolated surrogate escapes.
var billMessageEscapes = regexp.MustCompile(`(?i)\\\\|\\ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}|\\ud[89a-f][0-9a-f]{2}`)

// Preserve the author's text, including line breaks and template tokens.
// Only an explicit empty string can clear a template. In particular, JSON
// null unmarshalled into a Go string would otherwise look like a reset.
func decodeVaultSetting(raw json.RawMessage) (vaultSettingSetPayload, error) {
	var setting vaultSettingSetPayload
	err := json.Unmarshal(raw, &setting)
	if !isBillTextSetting(setting.Key) {
		if err == nil && setting.Key == "enabled_currencies" {
			err = validateEnabledCurrencies(setting.Value)
		}
		return setting, err
	}
	if err != nil || !decodeBookObject(raw, map[string]any{"key": &setting.Key, "value": &setting.Value}) {
		return setting, errInvalidBillSetting
	}
	if strings.HasPrefix(setting.Key, customerBillLanguagePrefix) {
		if !customerBillLanguageKey.MatchString(setting.Key) ||
			(setting.Value != "default" && customerBillLanguageOverride(setting.Value) == "") {
			return setting, errInvalidBillSetting
		}
		return setting, nil
	}
	if setting.Key == "bill_language" {
		switch setting.Value {
		case "auto", "ask", "en", "fa", "ps":
			return setting, nil
		default:
			return setting, errInvalidBillSetting
		}
	}
	if strings.ContainsRune(setting.Value, 0) || utf8.RuneCountInString(setting.Value) > billMessageMaxLength {
		return setting, errInvalidBillSetting
	}
	if strings.ContainsRune(setting.Value, utf8.RuneError) {
		for _, escape := range billMessageEscapes.FindAll(raw, -1) {
			if len(escape) == 6 {
				return setting, errInvalidBillSetting
			}
		}
	}
	return setting, nil
}
