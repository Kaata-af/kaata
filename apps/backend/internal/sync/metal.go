package sync

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/gold"
)

// Validate the actual denomination, including the frozen unit on legacy
// events. Viewing, deleting or settling existing history stays available.
func usesMetal(ctx context.Context, tx pgx.Tx, vault, legacy string, ev PushEvent, setting vaultSettingSetPayload) (bool, error) {
	switch ev.EventType {
	case EventEntryCreated:
		var entry struct {
			Currency string `json:"currency"`
		}
		if err := json.Unmarshal(ev.Payload, &entry); err != nil {
			return false, nil // Opaque legacy payloads are not amounts.
		}
		if entry.Currency == "" {
			entry.Currency = legacy
		}
		return gold.Metal(entry.Currency), nil
	case EventEntryAmended:
		var edit entryAmendedPayload
		if json.Unmarshal(ev.Payload, &edit) != nil {
			return false, nil
		}
		code, _ := amendedCurrency(edit.Changes)
		if gold.Metal(code) {
			return true, nil
		}
		return editsMetal(ctx, tx, vault, legacy, derefStr(ev.TargetID), code == "" && edit.Changes.AmountAFN != nil)
	case EventPersonDefaultCurrencySet:
		code, _ := decodePersonDefaultCurrency(ev.Payload)
		return code != nil && gold.Metal(*code), nil
	case EventVaultSettingSet:
		switch setting.Key {
		case "currency", "default_entry_currency":
			if !gold.Metal(setting.Value) {
				return false, nil
			}
			// Mobile re-emits the current default with each currency edit.
			var changed bool
			err := tx.QueryRow(ctx, `SELECT
			  (CASE WHEN $2='currency' THEN currency ELSE default_entry_currency END) IS DISTINCT FROM $3
			  FROM vaults WHERE vault_id=$1::uuid`, vault, setting.Key, setting.Value).Scan(&changed)
			return changed, err
		case "enabled_currencies":
			// A free member can still enable a regular currency in a book
			// that already has metal balances, or remove an old unit.
			var next, previous []string
			_ = json.Unmarshal([]byte(setting.Value), &next) // already validated
			if !slices.ContainsFunc(next, gold.Metal) {
				return false, nil
			}
			var prior, defaultCode string
			err := tx.QueryRow(ctx, `SELECT v.default_entry_currency, COALESCE((
			 SELECT payload->>'value' FROM events WHERE vault_id=$1::uuid AND redacted_at IS NULL
			 AND event_type='vault_setting_set' AND payload->>'key'='enabled_currencies'
			 ORDER BY hlc_physical_ms DESC,hlc_logical DESC,hlc_device_id DESC,server_seq DESC LIMIT 1),'[]')
			 FROM vaults v WHERE vault_id=$1::uuid`, vault).Scan(&defaultCode, &prior)
			if err != nil {
				return false, err
			}
			_ = json.Unmarshal([]byte(prior), &previous)
			for _, code := range next {
				if gold.Metal(code) && code != defaultCode && !slices.Contains(previous, code) {
					return true, nil
				}
			}
		}
	}
	return false, nil
}

// Fold only this entry's indexed history using the same amount/denomination
// rules as a snapshot. An amount-only edit reverts to the original unit.
func editsMetal(ctx context.Context, tx pgx.Tx, vault, legacy, id string, resetsUnit bool) (bool, error) {
	rows, err := tx.Query(ctx, `SELECT event_type, payload, hlc_physical_ms, hlc_logical, hlc_device_id::text
	 FROM events WHERE vault_id=$1::uuid AND redacted_at IS NULL AND (
	   (event_type='entry_created' AND payload->>'entry_id'=$2) OR
	   (event_type IN ('entry_amended','entry_deleted') AND COALESCE(local_target_id,target_id::text)=$2))
	 ORDER BY hlc_physical_ms,hlc_logical,hlc_device_id,server_seq`, vault, id)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	p := NewProjection()
	for rows.Next() {
		e := LedgerEvent{VaultID: vault, TargetID: id, LegacyCurrency: legacy}
		if err := rows.Scan(&e.EventType, &e.Payload, &e.HLC.PMS, &e.HLC.L, &e.HLC.DID); err != nil {
			return false, err
		}
		_ = applyOne(&p, &e) // Like the normal projection, skip malformed legacy records.
	}
	entry := p.Entries[id]
	return entry != nil && (gold.Metal(entry.Currency) || resetsUnit && gold.Metal(entry.OriginalCurrency)), rows.Err()
}
