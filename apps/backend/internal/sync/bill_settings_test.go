package sync

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

func TestBillSettingsValidateAndProject(t *testing.T) {
	for _, value := range []string{"auto", "ask", "en", "fa", "ps"} {
		e := settingEvent("book", "bill_language", value, HLC{})
		if err := validateCurrencyPayload(PushEvent{EventType: e.EventType, Payload: e.Payload}); err != nil {
			t.Fatalf("language %q: %v", value, err)
		}
	}
	for _, value := range []string{"default", "ask", "en", "fa", "ps"} {
		for _, id := range []string{uuid.NewString(), "legacy_ID-12", strings.Repeat("a", 64)} {
			e := settingEvent("book", "bill_language:"+id, value, HLC{})
			if _, err := decodeVaultSetting(e.Payload); err != nil {
				t.Fatalf("customer language %q: %v", value, err)
			}
		}
	}
	limit := strings.Repeat("🙂", 1000)
	p := NewProjection()
	full := settingEvent("book", "bill_message_ps", limit, HLC{})
	if err := applyVaultSettingSet(&p, &full); err != nil {
		t.Fatal(err)
	}
	valid := json.RawMessage(`{"key":"bill_message_ps","value":"\ufffd\ud83d\ude00\\ud800"}`)
	if _, err := decodeVaultSetting(valid); err != nil {
		t.Fatalf("rejected valid escaped text: %v", err)
	}
	for _, raw := range []string{
		`{"key":"bill_language","value":"fr"}`, `{"key":"bill_language","value":""}`,
		`{"key":"bill_language","value":"default"}`,
		`{"key":"bill_language:","value":"fa"}`,
		`{"key":"bill_language:a:b","value":"fa"}`,
		`{"key":"bill_language:a b","value":"fa"}`,
		`{"key":"bill_language:` + strings.Repeat("a", 65) + `","value":"fa"}`,
		`{"key":"bill_language:a","value":"auto"}`,
		`{"key":"bill_language:a","value":"de"}`,
		`{"key":"bill_language:a","value":null}`,
		`{"key":"bill_language:a","value":"ask","value":"ps"}`,
		`{"key":"bill_message_ps"}`, `{"key":"bill_message_ps","value":null}`,
		`{"key":"bill_message_ps","value":false}`, `{"key":"bill_message_ps","value":"a\u0000b"}`,
		`{"key":"bill_message_ps","value":"\ud800"}`, `{"key":"bill_message_ps","value":"\udfff"}`,
		`{"key":"bill_message_ps","value":"` + limit + `a"}`,
	} {
		event := PushEvent{EventType: EventVaultSettingSet, Payload: json.RawMessage(raw)}
		if !errors.Is(validateCurrencyPayload(event), errInvalidBillSetting) ||
			!errors.Is(applyVaultSettingSet(&p, &LedgerEvent{Payload: event.Payload}), errInvalidBillSetting) {
			t.Fatalf("accepted malformed setting: %.80s", raw)
		}
	}
	if len(p.VaultSettings) != 1 || p.VaultSettings["bill_message_ps"] != limit {
		t.Fatal("an invalid write replaced the saved template")
	}
}

func TestCustomerBillLanguageOverrides(t *testing.T) {
	events := []LedgerEvent{
		settingEvent("book", "bill_language", "fa", HLC{PMS: 8}),
		settingEvent("book", "bill_language:one", "ps", HLC{PMS: 3}),
		settingEvent("book", "bill_language:two", "ask", HLC{PMS: 4}),
		settingEvent("book", "bill_language:three", "default", HLC{PMS: 6}),
		settingEvent("book", "bill_language:three", "en", HLC{PMS: 5}),
	}
	p, err := ApplyEvents(events)
	if err != nil {
		t.Fatal(err)
	}
	for relID, userID := range map[string]string{"a": "one", "b": "two", "c": "three", "d": "four"} {
		p.Users[userID] = &UserProjection{ID: userID, DisplayName: userID}
		p.Relationships[relID] = &RelationshipProjection{ID: relID, UserBID: userID}
	}
	view := WebLedger{VaultID: "book", DefaultEntryCurrency: "AFN"}
	if err := populateWebLedger(&view, &p, events, map[string]bool{"a": true}); err != nil {
		t.Fatal(err)
	}
	if view.BillLanguage != "fa" || len(view.People) != 4 ||
		view.People[0].BillLanguage != "ps" || view.People[1].BillLanguage != "ask" ||
		view.People[2].BillLanguage != "" || view.People[3].BillLanguage != "" {
		t.Fatalf("mixed up customers or resurrected a reset preference: %+v", view)
	}
	limited := WebLedger{VaultID: "book", Visibility: &rolepolicy.Visibility{HideMembers: true}}
	if err := populateLimitedLedger(&limited, &p, events, nil, "staff", "device"); err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(limited)
	if err != nil || len(limited.People) != 4 || strings.Contains(string(wire), "bill_language") {
		t.Fatalf("restricted projection leaked bill languages: %s %v", wire, err)
	}
}

func TestBillSettingBeforeDeviceRegistration(t *testing.T) {
	f := newM2Fixture(t)
	ev := f.membershipEvent(EventVaultSettingSet, f.anchorDeviceID, "", f.vaultID,
		map[string]any{"key": "bill_language", "value": "ps"})
	f.signEvent(t, &ev, f.anchorPriv)
	binding := f.membershipEvent(EventAccountBound, f.anchorDeviceID, f.ownerAcct, uuid.NewString(), map[string]any{
		"account_id": f.ownerAcct, "retroactive_through_event_id": ev.EventID, "from_user_id": uuid.NewString(),
	})
	f.signEvent(t, &binding, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, binding), 1)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, ev), 1)
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_devices(vault_id, device_id, device_pubkey, account_id, added_at_ms, removed_at_ms)
		VALUES ($1,$2,$3,$4,0,1)`, f.vaultID, f.anchorDeviceID, []byte(f.anchorPub), f.ownerAcct); err != nil {
		t.Fatal(err)
	}
	removed := f.membershipEvent(EventVaultSettingSet, f.anchorDeviceID, f.ownerAcct, f.vaultID,
		map[string]any{"key": "bill_language", "value": "en"})
	f.signEvent(t, &removed, f.anchorPriv)
	got := f.pushAs(t, f.ownerAcct, removed)
	if len(got.Rejected) != 1 || got.Rejected[0].Reason != RejectReasonMembershipUnverified {
		t.Fatalf("removed device changed bill language: %+v", got)
	}
}

func TestBillSettingsWebVisibility(t *testing.T) {
	events := []LedgerEvent{
		settingEvent("book", "bill_language", "ask", HLC{PMS: 5}),
		settingEvent("book", "bill_language", "auto", HLC{PMS: 1}),
		settingEvent("book", "bill_message_fa", "سلام {name}\n{balances}", HLC{PMS: 2}),
		settingEvent("book", "bill_message_en", "", HLC{PMS: 4}),
		settingEvent("book", "bill_message_en", "old", HLC{PMS: 3}),
		settingEvent("book", "bill_message_other", "never share", HLC{PMS: 6}),
	}
	p, err := ApplyEvents(events)
	if err != nil {
		t.Fatal(err)
	}
	view := WebLedger{VaultID: "book", DefaultEntryCurrency: "AFN"}
	if err := populateWebLedger(&view, &p, events, nil); err != nil {
		t.Fatal(err)
	}
	if !view.BillLinksEnabled || view.BillLanguage != "ask" || len(view.BillMessages) != 1 ||
		view.BillMessages["fa"] != "سلام {name}\n{balances}" {
		t.Fatalf("wrong full bill preferences: %+v", view)
	}
	view.Visibility = &rolepolicy.Visibility{HideMembers: true}
	view.CanManageBillSettings = true
	if err := populateLimitedLedger(&view, &p, events, nil, "staff", "device"); err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	if view.BillLinksEnabled || strings.Contains(string(wire), "can_manage_bill_settings") ||
		strings.Contains(string(wire), "bill_language") || strings.Contains(string(wire), "bill_messages") {
		t.Fatalf("limited ledger exposed bill settings: %s", wire)
	}
}

func TestBillSettingsSignedWebRecovery(t *testing.T) {
	f := newWebUsageFixture(t)
	ctx := t.Context()
	clock := int64(0)
	setting := func(key, value string) PushEvent {
		t.Helper()
		clock++
		e := f.event(nil)
		e.EventType, e.TargetID, e.HLC.Logical = EventVaultSettingSet, &f.vaultID, clock
		e.Payload = settingEvent(f.vaultID, key, value, HLC{}).Payload
		return f.signed(t, e, f.key)
	}
	customer, relationship := uuid.NewString(), uuid.NewString()
	bills := []PushEvent{
		setting("share_bill_links", "false"), setting("bill_language", "fa"),
		setting("bill_message_en", "Hello"), setting("bill_message_fa", "سلام\n{balances}"),
		setting("bill_message_ps", "سلام"), setting("bill_message_en", ""),
		setting("bill_language:legacy", "fa"), setting("bill_language:legacy", "default"),
		setting("bill_language:"+customer, "en"),
	}
	// An offline customer may reach the server after their bill preference.
	person := f.event(nil)
	person.EventType, person.TargetID, person.RelationshipID = EventPersonAdded, &customer, &relationship
	person.Payload = json.RawMessage(`{"user_id":"` + customer + `","name":"Customer","relationship_context":"peer"}`)
	batch := append(bills, setting("other", "private"), f.signed(t, person, f.key))
	handler := auth.RequireSession(testJWTSecret)(http.HandlerFunc(NewHandler(f.svc).Push))
	push := func(events ...PushEvent) *PushResponse {
		t.Helper()
		body, err := json.Marshal(pushRequest{VaultID: f.vaultID, DeviceID: f.deviceID, Events: events})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/v1/sync/push", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+f.token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Entry-Currency-Edit", "1")
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		var result PushResponse
		if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &result) != nil {
			t.Fatalf("push failed: %d %s", res.Code, res.Body.String())
		}
		return &result
	}
	requireAccepted(t, push(batch...), len(batch))
	if got := push(batch...); len(got.Duplicates) != len(batch) {
		t.Fatalf("retry did not deduplicate: %+v", got)
	}
	wrong := setting("bill_language", "ask")
	wrong.TargetID = &f.deviceID
	unsigned := setting("bill_message_fa", "")
	unsigned.EventSigB64, unsigned.SignerDevicePubkeyB64 = nil, nil
	unsignedCustomer := setting("bill_language:"+customer, "ps")
	unsignedCustomer.EventSigB64, unsignedCustomer.SignerDevicePubkeyB64 = nil, nil
	_, other, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	unbound := f.signed(t, setting("bill_language", "auto"), other)
	if got := push(wrong, unsigned, unbound, unsignedCustomer); len(got.Rejected) != 4 || len(got.Accepted) != 0 {
		t.Fatalf("accepted unverifiable bill settings: %+v", got)
	}
	var audits int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM vault_audit_log
		WHERE vault_id=$1 AND actor_id=$2 AND kind='vault_settings_updated' AND payload - 'key' = '{}'::jsonb
		  AND position(':' in payload->>'key') = 0`,
		f.vaultID, f.accountID).Scan(&audits); err != nil || audits != len(bills) {
		t.Fatalf("field-only audit count = %d, err = %v", audits, err)
	}
	ledger, err := f.svc.WebLedger(ctx, f.accountID, f.deviceID, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	if !ledger.CanManageBillSettings || ledger.BillLanguage != "fa" || ledger.BillLinksEnabled || len(ledger.BillMessages) != 2 ||
		!ledger.CanManageCustomerBillLanguages || len(ledger.People) != 1 || ledger.People[0].BillLanguage != "en" ||
		ledger.BillMessages["fa"] != "سلام\n{balances}" || ledger.BillMessages["ps"] != "سلام" {
		t.Fatalf("incorrect ledger after reset: %+v", ledger)
	}
	if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: f.vaultID}); err != nil {
		t.Fatal(err)
	}
	snapshot, err := f.svc.LatestSnapshot(ctx, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.BillLinkEvents) != len(bills) || len(snapshot.Events) != 0 {
		t.Fatalf("recovery missing bill history or included unrelated keys: %+v", snapshot.BillLinkEvents)
	}
	for i, restored := range snapshot.BillLinkEvents {
		expected := bills[i]
		expected.Payload = restored.Payload
		if restored.EventID != expected.EventID || derefStr(restored.EventSigB64) != derefStr(expected.EventSigB64) ||
			derefStr(restored.SignerDevicePubkey) != derefStr(expected.SignerDevicePubkeyB64) ||
			verifiedEventSigner(f.vaultID, &expected) == nil {
			t.Fatalf("signed event %d did not survive recovery", i)
		}
	}
}

func TestBillSettingsManagerPermissions(t *testing.T) {
	f, manager, private := newManagerFixture(t)
	ctx := t.Context()
	var device string
	if err := f.pool.QueryRow(ctx, `SELECT device_id::text FROM vault_devices WHERE vault_id=$1 AND account_id=$2`,
		f.vaultID, manager).Scan(&device); err != nil {
		t.Fatal(err)
	}
	setting := func(key string) PushEvent {
		ev := f.membershipEvent(EventVaultSettingSet, device, manager, f.vaultID, map[string]any{"key": key, "value": "ps"})
		f.signEvent(t, &ev, private)
		return ev
	}
	checkEditAccess := func(want bool) {
		t.Helper()
		view, err := f.svc.WebLedger(ctx, manager, device, f.vaultID)
		if err != nil {
			t.Fatal(err)
		}
		if view.CanManageBillSettings != want || view.CanManageCustomerBillLanguages != want || view.BillLanguage != "ps" {
			t.Fatalf("expected can_manage_bill_settings=%t with read access, got %+v", want, view)
		}
	}
	requireAccepted(t, f.pushAs(t, manager, setting("bill_language"), setting("bill_language:customer")), 2)
	checkEditAccess(true)
	id := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
		VALUES($1,$2,'Inventory only','manager',$3)`, id, f.vaultID, []string{rolepolicy.EntryCreate}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`,
		f.vaultID, manager, id); err != nil {
		t.Fatal(err)
	}
	checkEditAccess(false)
	for _, pusher := range []string{manager, f.ownerAcct} {
		got := f.pushAs(t, pusher, setting("bill_language"), setting("bill_language:customer"))
		if len(got.Rejected) != 2 || got.Rejected[0].Reason != "insufficient_role" || got.Rejected[1].Reason != "insufficient_role" {
			t.Fatalf("manager bypassed custom permission: %+v", got)
		}
	}
}
