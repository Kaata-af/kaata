package sync

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/gold"
)

func setGold(t *testing.T, f *m2Fixture, account string, active bool) {
	t.Helper()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO web_pro_subscriptions (account_id,valid_until)
	 VALUES ($1, NOW() + CASE WHEN $2 THEN INTERVAL '1 month' ELSE INTERVAL '-1 day' END)
	 ON CONFLICT (account_id) DO UPDATE SET valid_until=EXCLUDED.valid_until`, account, active); err != nil {
		t.Fatal(err)
	}
}

func TestMetalRequiresGoldAtAdmission(t *testing.T) {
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
	deny := func(e PushEvent) {
		t.Helper()
		requireRejectedReason(t, f.pushAs(t, owner, e), e.EventID, "pro_required")
	}
	var create PushEvent
	for _, code := range []string{"XAU", "XAG", "AUM", "AGM"} {
		create = event(EventEntryCreated, id, map[string]any{
			"entry_id": id, "relationship_id": *contact.RelationshipID, "type": "debt", "currency": code, "amount_afn": 1, "occurred_at_ms": 1,
		})
		deny(create)
		deny(event(EventPersonDefaultCurrencySet, *contact.RelationshipID, map[string]any{"currency": code}))
		deny(event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "default_entry_currency", "value": code}))
		deny(event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"currency": code, "amount_afn": 2}}))
		sale := validTransaction()
		sale.Currency = code
		if _, err := f.svc.bookTransactions(t.Context(), f.vaultID, owner, f.anchorDeviceID, uuid.NewString(), 0, &sale); !errors.Is(err, gold.ErrRequired) {
			t.Fatalf("new metal sale %s: %v", code, err)
		}
	}
	setting := event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "enabled_currencies", "value": `["AFN","AGM"]`})
	deny(setting)
	setGold(t, f, owner, true)
	metalDefault := event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "default_entry_currency", "value": "AGM"})
	requireAccepted(t, f.pushAs(t, owner, create, setting, metalDefault), 3)
	setGold(t, f, owner, false)
	if retry := f.pushAs(t, owner, create); len(retry.Duplicates) != 1 {
		t.Fatalf("duplicate after expiry: %+v", retry)
	}
	edit := event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"amount_afn": 3}})
	deny(edit)
	sameDefault := event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "default_entry_currency", "value": "AGM"})
	addEUR := event(EventVaultSettingSet, f.vaultID, map[string]any{"key": "enabled_currencies", "value": `["AFN","AGM","EUR"]`})
	requireAccepted(t, f.pushAs(t, owner, sameDefault, addEUR), 2)
	// A legacy edit can restore a metal denomination without naming it.
	setGold(t, f, owner, true)
	changeUnit := event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"currency": "AFN", "amount_afn": 4}})
	requireAccepted(t, f.pushAs(t, owner, changeUnit), 1)
	setGold(t, f, owner, false)
	deny(event(EventEntryAmended, id, map[string]any{"changes": map[string]any{"amount_afn": 5}}))
	remove := event(EventEntryDeleted, id, map[string]any{})
	requireAccepted(t, f.pushAs(t, owner, remove), 1)
}

func TestLegacyMetalDenomination(t *testing.T) {
	for _, raw := range []string{
		`{"currency":"AGM","Currency":"USD"}`,
		`{"changes":{"amount_afn":1,"currency":"XAU","Currency":"AFN"}}`,
		`{"changes":{"currency":"AGM","amount_afn":3},"Changes":{"currency":"AFN","amount_afn":4}}`,
	} {
		if err := validateCurrencyPayload(PushEvent{EventType: EventEntryAmended, Payload: []byte(raw)}); err == nil {
			t.Fatalf("ambiguous metal denomination accepted: %s", raw)
		}
	}
	for _, code := range []string{"AUM", "AGM", "XAU", "XAG", "USD", "AFN"} {
		metal, err := usesMetal(t.Context(), nil, "", code, PushEvent{EventType: EventEntryCreated, Payload: []byte(`{"amount_afn":2}`)}, vaultSettingSetPayload{})
		if err != nil || metal != gold.Metal(code) {
			t.Fatalf("legacy %s: %v %v", code, metal, err)
		}
	}
}
