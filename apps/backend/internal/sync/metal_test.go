package sync

import (
	"testing"

	"github.com/google/uuid"
)

func setGold(t *testing.T, f *m2Fixture, account string, active bool) {
	t.Helper()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO web_pro_subscriptions (account_id,valid_until)
	 VALUES ($1, NOW() + CASE WHEN $2 THEN INTERVAL '1 month' ELSE INTERVAL '-1 day' END)
	 ON CONFLICT (account_id) DO UPDATE SET valid_until=EXCLUDED.valid_until`, account, active); err != nil {
		t.Fatal(err)
	}
}

func TestMetalAccountsAreFree(t *testing.T) {
	f := newM2Fixture(t)
	owner, id := f.ownerAcct, uuid.NewString()
	contact := transferContacts(t, f, owner)[0]
	requireAccepted(t, f.pushAs(t, owner, contact), 1)
	event := func(kind, target string, fields map[string]any) PushEvent {
		e := f.membershipEvent(kind, f.anchorDeviceID, owner, target, fields)
		if kind != EventVaultSettingSet {
			e.RelationshipID = contact.RelationshipID
		}
		f.signEvent(t, &e, f.anchorPriv)
		return e
	}
	setting := event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "enabled_currencies", "value": `["AFN","XAU","XAG","AUM","AGM"]`})
	requireAccepted(t, f.pushAs(t, owner, setting), 1)
	for _, code := range []string{"XAU", "XAG", "AUM", "AGM"} {
		id = uuid.NewString()
		create := event(EventEntryCreated, id, map[string]any{
			"entry_id": id, "relationship_id": *contact.RelationshipID, "type": "debt", "currency": code, "amount_afn": 1, "occurred_at_ms": 1,
		})
		requireAccepted(t, f.pushAs(t, owner, create), 1)
		requireAccepted(t, f.pushAs(t, owner,
			event(EventPersonDefaultCurrencySet, *contact.RelationshipID, map[string]any{"currency": code}),
			event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "default_entry_currency", "value": code}),
			event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"currency": code, "amount_afn": 2}}),
			event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"amount_afn": 3}})), 4)
		sale := validTransaction()
		sale.Currency = code
		if _, err := f.svc.bookTransactions(t.Context(), f.vaultID, owner, f.anchorDeviceID, uuid.NewString(), 0, &sale); err != nil {
			t.Fatalf("new metal sale %s: %v", code, err)
		}
	}
	remove := event(EventEntryDeleted, id, map[string]any{})
	requireAccepted(t, f.pushAs(t, owner, remove), 1)
}

func TestAmbiguousMetalDenomination(t *testing.T) {
	for _, raw := range []string{
		`{"currency":"AGM","Currency":"USD"}`,
		`{"changes":{"amount_afn":1,"currency":"XAU","Currency":"AFN"}}`,
		`{"changes":{"currency":"AGM","amount_afn":3},"Changes":{"currency":"AFN","amount_afn":4}}`,
	} {
		if err := validateCurrencyPayload(PushEvent{EventType: EventEntryAmended, Payload: []byte(raw)}); err == nil {
			t.Fatalf("ambiguous metal denomination accepted: %s", raw)
		}
	}
}
