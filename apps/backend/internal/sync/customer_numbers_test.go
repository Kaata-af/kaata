package sync

import (
	"crypto/ed25519"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/tabs"
)

const privateNumber = "947263"

func assertNumberPrivate(t *testing.T, data any) {
	t.Helper()
	b, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "customer_number") || strings.Contains(string(b), privateNumber) {
		t.Fatalf("private number escaped: %s", b)
	}
}

func (f *m2Fixture) numberedCustomer(t *testing.T, number any) PushEvent {
	t.Helper()
	user, rel := uuid.NewString(), uuid.NewString()
	ev := f.membershipEvent(EventPersonAdded, f.anchorDeviceID, f.ownerAcct, user, map[string]any{"user_id": user, "name": "Customer", "relationship_context": "peer", "customer_number": number})
	ev.RelationshipID = &rel
	f.signEvent(t, &ev, f.anchorPriv)
	return ev
}

func TestCustomerNumbersOutOfOrder(t *testing.T) {
	rel := uuid.NewString()
	add := LedgerEvent{EventType: EventPersonAdded, VaultID: "v", RelationshipID: &rel, EventID: "a", HLC: HLC{PMS: 1}, Payload: json.RawMessage(`{"user_id":"u","customer_number":"9"}`), numberVerified: true}

	edit := settingEvent("v", numberPrefix+rel, "25", HLC{PMS: 2})
	edit.EventID, edit.numberVerified = "b", true
	clear := settingEvent("v", numberPrefix+rel, "", edit.HLC)
	clear.EventID, clear.numberVerified = "c", true
	unverified := settingEvent("v", numberPrefix+rel, "999", HLC{PMS: 3})
	for _, events := range [][]LedgerEvent{{clear, edit, add, unverified}, {add, edit, unverified, clear}} {
		p, err := ApplyEvents(events)
		if err != nil {
			t.Fatal(err)
		}
		if n := p.Relationships[rel].Number; n == nil || n.Value != "" || n.ID != "c" {
			t.Fatal("clock tie or legacy write changed clear", n)
		}
	}
}

func TestCustomerNumbersManagerPermission(t *testing.T) {
	f, manager, priv := newManagerFixture(t)
	var device string
	if err := f.pool.QueryRow(t.Context(), `SELECT device_id::text FROM vault_devices WHERE vault_id=$1 AND account_id=$2`, f.vaultID, manager).Scan(&device); err != nil {
		t.Fatal(err)
	}
	change := func() PushEvent {
		ev := f.membershipEvent(EventVaultSettingSet, device, manager, f.vaultID, map[string]any{"key": autoNumbers, "value": "true"})
		f.signEvent(t, &ev, priv)
		return ev
	}
	requireAccepted(t, f.pushAs(t, manager, change()), 1)
	if _, err := f.pool.Exec(t.Context(), `WITH limited AS (
		INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions) VALUES(gen_random_uuid(),$1,'Inventory','manager',ARRAY['entry.create']) RETURNING id)
		UPDATE vault_members SET custom_role_id=limited.id FROM limited WHERE vault_id=$1 AND account_id=$2`, f.vaultID, manager); err != nil {
		t.Fatal(err)
	}
	for _, pusher := range []string{manager, f.ownerAcct} {
		if got := f.pushAs(t, pusher, change()); len(got.Rejected) != 1 || got.Rejected[0].Reason != "insufficient_role" {
			t.Fatal("restricted author changed settings", got)
		}
	}
}

func TestCustomerNumbersCannotBlockAdds(t *testing.T) {
	f, helper, key := newManagerFixture(t)
	ctx := t.Context()
	var device string
	if err := f.pool.QueryRow(ctx, `SELECT device_id::text FROM vault_devices WHERE vault_id=$1 AND account_id=$2`, f.vaultID, helper).Scan(&device); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `WITH add_only AS (
		INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions) VALUES(gen_random_uuid(),$1,'Add only','manager',ARRAY['person.add']) RETURNING id)
		UPDATE vault_members SET custom_role_id=add_only.id FROM add_only WHERE vault_id=$1 AND account_id=$2`, f.vaultID, helper); err != nil {
		t.Fatal(err)
	}
	unsigned := f.numberedCustomer(t, "81")
	unsigned.EventSigB64, unsigned.SignerDevicePubkeyB64 = nil, nil
	wrongKey := f.numberedCustomer(t, "82")
	wrongKey.HLC.DeviceID = device
	f.signEvent(t, &wrongKey, key)
	future := f.numberedCustomer(t, "83")
	future.SchemaVersion = 2
	f.signEvent(t, &future, f.anchorPriv)
	first := f.numberedCustomer(t, nil)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, first), 1)
	second := f.numberedCustomer(t, "84")
	second.TargetID, second.RelationshipID = first.TargetID, first.RelationshipID
	second.HLC.DeviceID, second.ActorAccountID = device, &helper
	second.Payload = json.RawMessage(`{"user_id":"` + *first.TargetID + `","name":"Customer","customer_number":"84"}`)
	f.signEvent(t, &second, key)
	want := map[string]bool{}
	for _, add := range []PushEvent{unsigned, wrongKey, future, second} {
		requireAccepted(t, f.pushAs(t, *add.ActorAccountID, add), 1)
		id, rel := uuid.NewString(), *add.RelationshipID
		entry := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, f.ownerAcct, id, map[string]any{
			"entry_id": id, "relationship_id": rel, "amount_afn": 12, "type": "debt", "occurred_at_ms": f.nextPMS(), "currency": "AFN",
		})
		entry.RelationshipID = &rel
		f.signEvent(t, &entry, f.anchorPriv)
		requireAccepted(t, f.pushAs(t, f.ownerAcct, entry), 1)
		want[rel] = true
	}
	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || view.MaxCustomerNumber != 0 || len(view.People) != 4 || len(view.Entries) != 4 {
		t.Fatal(err, view)
	}
	for _, p := range view.People {
		if !want[p.RelationshipID] || p.CustomerNumber != "" || p.CustomerNumberHLC != nil {
			t.Fatal(p)
		}
	}
	for _, e := range view.Entries {
		delete(want, e.RelationshipID)
	}
	if len(want) != 0 {
		t.Fatal("missing entries", want)
	}
	verified := f.numberedCustomer(t, "25")
	requireAccepted(t, f.pushAs(t, f.ownerAcct, verified), 1)
	page, err := f.svc.PullEvents(ctx, PullInput{AccountID: f.ownerAcct, VaultID: f.vaultID, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	adds := 0
	for _, event := range page.Events {
		if event.EventType == EventPersonAdded {
			adds++
			if event.CustomerNumberVerified != (event.EventID == verified.EventID) {
				t.Fatal("bad verification flag", event)
			}
		}
	}
	if adds != 6 {
		t.Fatal("missing adds", adds)
	}
}

func TestCustomerNumbersSignedRecovery(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	a, b, malformed := f.numberedCustomer(t, "25"), f.numberedCustomer(t, "25"), f.numberedCustomer(t, 17)
	setting := func(key string, value any) PushEvent {
		e := f.membershipEvent(EventVaultSettingSet, f.anchorDeviceID, f.ownerAcct, f.vaultID, map[string]any{"key": key, "value": value})
		f.signEvent(t, &e, f.anchorPriv)
		return e
	}
	key := numberPrefix + *a.RelationshipID
	auto := setting(autoNumbers, "true")
	requireAccepted(t, f.pushAs(t, f.ownerAcct, a, b, malformed, auto), 4)
	if got := f.pushAs(t, f.ownerAcct, a); len(got.Duplicates) != 1 {
		t.Fatal(got)
	}
	view := func(maximum int) map[string]WebLedgerPerson {
		t.Helper()
		v, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
		if err != nil || !v.CustomerNumbersSupported || !v.AutoCustomerNumbers || v.MaxCustomerNumber != maximum || len(v.People) != 3 ||
			v.AutoNumbersHLC == nil || v.AutoNumbersHLC.PMS != auto.HLC.PhysicalMS || v.AutoNumbersEventID != auto.EventID {
			t.Fatalf("ledger: %v %+v", err, v)
		}
		rows := map[string]WebLedgerPerson{}
		for _, r := range v.People {
			rows[r.RelationshipID] = r
		}
		return rows
	}
	rows := view(25)
	if rows[*a.RelationshipID].CustomerNumber != "25" || rows[*b.RelationshipID].CustomerNumber != "25" || rows[*malformed.RelationshipID].CustomerNumber != "" {
		t.Fatal(rows)
	}
	bad := []PushEvent{setting(key, nil), setting(key, "۰۲۵"), setting(key, "025"), setting(key, "0"), setting(key, "1234567"), setting(key, "1.5"), setting(autoNumbers, "yes"), setting(numberPrefix+"invalid", "34")}
	unsigned := setting(key, "40")
	unsigned.EventSigB64 = nil
	_, other, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	forged := setting(key, "41")
	f.signEvent(t, &forged, other)
	bad = append(bad, unsigned, forged)
	if got := f.pushAs(t, f.ownerAcct, bad...); len(got.Rejected) != len(bad) {
		t.Fatalf("bad admission: %+v", got)
	}
	rename := f.membershipEvent(EventPersonRenamed, f.anchorDeviceID, f.ownerAcct, *a.TargetID, map[string]any{"name": "Changed"})
	f.signEvent(t, &rename, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, rename), 1)
	if row := view(25)[*a.RelationshipID]; row.Name != "Changed" || row.CustomerNumber != "25" {
		t.Fatal(row)
	}
	high := setting(key, "9999")
	fix := setting(key, "99")
	stale := setting(key, "123")
	clear := setting(key, "")
	archived := f.membershipEvent(EventPersonArchived, f.anchorDeviceID, f.ownerAcct, *a.TargetID, map[string]any{})
	archived.RelationshipID = a.RelationshipID
	f.signEvent(t, &archived, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, high, archived), 2)
	if view(9999)[*a.RelationshipID].ArchivedAt == nil {
		t.Fatal("missing archived customer")
	}
	requireAccepted(t, f.pushAs(t, f.ownerAcct, fix), 1)
	view(99)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, clear), 1)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, stale), 1)
	if row := view(25)[*a.RelationshipID]; row.CustomerNumber != "" || row.CustomerNumberEventID != clear.EventID || row.CustomerNumberHLC == nil || row.CustomerNumberHLC.PMS != clear.HLC.PhysicalMS {
		t.Fatal(row)
	}
	if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: f.vaultID}); err != nil {
		t.Fatal(err)
	}
	snap, err := f.svc.LatestSnapshot(ctx, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	want := []PushEvent{a, b, auto, high, fix, stale, clear}
	if len(snap.CustomerNumberEvents) != len(want) || len(snap.Events) != 0 {
		t.Fatalf("wrong history: %+v", snap.CustomerNumberEvents)
	}
	for i, row := range snap.CustomerNumberEvents {
		e := want[i]
		e.Payload = row.Payload
		e.EventSigB64 = row.EventSigB64
		e.SignerDevicePubkeyB64 = row.SignerDevicePubkey
		if row.EventID != e.EventID || !row.CustomerNumberVerified || verifiedEventSigner(f.vaultID, &e) == nil {
			t.Fatalf("bad signed history %d", i)
		}
	}
	h := NewHandler(f.svc)
	var cursor int64
	want[5], want[6] = want[6], want[5] // Upgrade stream uses arrival order.
	for i, e := range want {
		rec := numberRequest(t, h.CustomerNumbers, f.ownerAcct, f.anchorDeviceID, "/v1/sync/customer-numbers?vault_id="+f.vaultID+"&limit=1&after_server_seq="+strconv.FormatInt(cursor, 10))
		var page PersonNotesResponse
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &page) != nil || len(page.Events) != 1 || page.Events[0].EventID != e.EventID || page.HasMore != (i+1 < len(want)) || page.NextAfterServerSeq <= cursor {
			t.Fatal(rec.Code, rec.Body)
		}
		cursor = page.NextAfterServerSeq
	}
}

func numberRequest(t *testing.T, serve http.HandlerFunc, account, device, path string) *httptest.ResponseRecorder {
	t.Helper()
	token, err := auth.SignSession(testJWTSecret, account, device, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("GET", path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Kaata-Currencies", "1")
	req.Header.Set("X-Kaata-Entry-Currency-Edit", "1")
	rec := httptest.NewRecorder()
	auth.RequireSession(testJWTSecret)(serve).ServeHTTP(rec, req)
	return rec
}

func TestCustomerNumbersPrivateAcrossTab(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	a := f.numberedCustomer(t, privateNumber)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, a), 1)
	other := f.seedAccount(t, "other@example.test")
	svc := tabs.NewService(f.pool)
	created, err := svc.Create(ctx, tabs.CreateInput{Currency: "AFN", Label: "Shop", VaultID: &f.vaultID, RelationshipID: a.RelationshipID, AccountID: &f.ownerAcct})
	if err != nil {
		t.Fatal(err)
	}
	party, err := svc.PartyByToken(ctx, created.InviteToken, created.Tab.ID)
	if err != nil {
		t.Fatal(err)
	}
	joined, err := svc.Join(ctx, party, tabs.JoinInput{Label: "Customer", AccountID: &other})
	if err != nil {
		t.Fatal(err)
	}
	assertNumberPrivate(t, joined)
	owner, err := svc.PartyByAccount(ctx, created.Tab.ID, f.ownerAcct)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Append(ctx, owner, tabs.AppendInput{ID: uuid.NewString(), Amount: "15", Direction: "a_to_b", OccurredAtMS: 1}); err != nil {
		t.Fatal(err)
	}
	peer, err := svc.PartyByAccount(ctx, created.Tab.ID, other)
	if err != nil {
		t.Fatal(err)
	}
	response, err := svc.Get(ctx, peer, 0)
	if err != nil || len(response.Entries) != 1 {
		t.Fatal(err, response)
	}
	assertNumberPrivate(t, response)
	accepted, err := svc.Accept(ctx, peer, response.Entries[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	assertNumberPrivate(t, accepted)
	mine, err := svc.Mine(ctx, other)
	if err != nil {
		t.Fatal(err)
	}
	assertNumberPrivate(t, mine)
	tokenDevice := uuid.NewString()
	rec := numberRequest(t, tabs.NewHandler(svc, "", "", "").Inbox, other, tokenDevice, "/inbox?locale=en")
	var inbox tabs.InboxPage
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &inbox) != nil || len(inbox.Items) == 0 {
		t.Fatal(rec.Code, rec.Body)
	}
	assertNumberPrivate(t, json.RawMessage(rec.Body.Bytes()))
	denied := numberRequest(t, NewHandler(f.svc).CustomerNumbers, other, tokenDevice, "/v1/sync/customer-numbers?vault_id="+f.vaultID)
	if denied.Code != 403 && denied.Code != 404 {
		t.Fatal(denied.Code, denied.Body)
	}
	v, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(v.People) != 1 || v.People[0].CustomerNumber != privateNumber {
		t.Fatal(err, v)
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	statement, err := ReadLiveStatement(ctx, tx, f.vaultID, *a.RelationshipID, *a.TargetID, true)
	if err != nil || statement.Person != "Customer" || len(statement.Entries) != 1 {
		t.Fatal(err, statement)
	}
	assertNumberPrivate(t, statement)
}
