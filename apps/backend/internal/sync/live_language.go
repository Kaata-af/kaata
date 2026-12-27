package sync

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// LiveLanguage is the language a bill for this customer has: the customer's own
// one, then the kaata's. "Automatic" and "ask" mean the language of the shop's
// app on the phone, so there the owner's app decides. The browser of the reader
// is not asked, because phones in Afghanistan are often set to English while
// their owners read Dari. "" says that the shop never told.
func LiveLanguage(ctx context.Context, tx pgx.Tx, vault, user string) (string, error) {
	rows, err := tx.Query(ctx, `SELECT hlc_physical_ms,hlc_logical,hlc_device_id::text,payload FROM events
	 WHERE vault_id=$1 AND event_type='vault_setting_set' AND redacted_at IS NULL
	 AND payload->>'key' IN ('bill_language',$2) ORDER BY server_seq`, vault, customerBillLanguagePrefix+user)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var events []LedgerEvent
	for rows.Next() {
		e := LedgerEvent{VaultID: vault, EventType: "vault_setting_set"}
		if err := rows.Scan(&e.HLC.PMS, &e.HLC.L, &e.HLC.DID, &e.Payload); err != nil {
			return "", err
		}
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	p, err := ApplyEvents(events)
	if err != nil {
		return "", err
	}
	for _, key := range []string{customerBillLanguagePrefix + user, "bill_language"} {
		switch language := p.VaultSettings[key]; language {
		case "en", "fa", "ps":
			return language, nil
		}
	}
	var language string
	err = tx.QueryRow(ctx, `SELECT COALESCE((SELECT i.app_locale FROM vaults v JOIN installs i ON i.account_id=v.owner_account_id
	 WHERE v.vault_id=$1 AND i.app_locale<>'' ORDER BY i.last_seen_at DESC NULLS LAST LIMIT 1),'')`, vault).Scan(&language)
	return language, err
}
