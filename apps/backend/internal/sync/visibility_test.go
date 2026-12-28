package sync

import (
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

func TestLimitedLedgerUsesCreatorAndVisibleActivity(t *testing.T) {
	account, other, note := "clerk", "other member", "private customer note"
	rel := "customer"
	p := NewProjection()
	p.Users["u"] = &UserProjection{ID: "u", DisplayName: "Amin"}
	p.Relationships[rel] = &RelationshipProjection{ID: rel, UserBID: "u", Note: &note}
	p.Relationships["linked"] = &RelationshipProjection{ID: "linked", UserBID: "u"}
	add := func(id, relationship string, actor *string, date int64) {
		t.Helper()
		payload, _ := json.Marshal(entryCreatedPayload{EntryID: id, RelationshipID: relationship,
			Type: "debt", AmountAFN: "50", OccurredAtMS: date, Currency: "AFN"})
		if err := applyEntryCreated(&p, &LedgerEvent{VaultID: "book", EventID: id, ActorAccountID: actor,
			HLC: HLC{PMS: date}, Payload: payload}); err != nil {
			t.Fatal(err)
		}
	}
	add("mine", rel, &account, 1)
	add("theirs", rel, &other, 2)
	add("unknown", rel, nil, 3)
	add("shared", "linked", &account, 4)
	for id, actor := range map[string]*string{"mine": &other, "theirs": &account} {
		if err := applyEntryAmended(&p, &LedgerEvent{VaultID: "book", TargetID: id, ActorAccountID: actor,
			HLC: HLC{PMS: 5}, Payload: json.RawMessage(`{"changes":{"amount_afn":42}}`)}); err != nil {
			t.Fatal(err)
		}
	}
	events := []LedgerEvent{{EventType: EventEntrySettled, RelationshipID: &rel, HLC: HLC{PMS: 99, DID: other},
		Payload: json.RawMessage(`{"settled_at_ms":30,"currency":"AFN"}`)}}
	project := func(visibility rolepolicy.Visibility) WebLedger {
		t.Helper()
		view := WebLedger{Visibility: &visibility, ServerSeq: 90, DefaultEntryCurrency: "AFN"}
		if err := populateLimitedLedger(&view, &p, events, map[string]bool{"linked": true}, account, "install"); err != nil {
			t.Fatal(err)
		}
		if len(view.People) != 1 || view.People[0].Note != nil || view.HLCLast.DID != "install" ||
			view.ServerSeq != 0 || view.CreditBalancesComplete || view.BillLinksEnabled {
			t.Fatalf("leaked full-ledger metadata: %+v", view)
		}
		return view
	}
	view := project(rolepolicy.Visibility{OwnEntriesOnly: true, HideTotals: true, HideMembers: true})
	if len(view.Entries) != 1 || view.Entries[0].ID != "mine" || view.Entries[0].AmountAFN != "42" ||
		!view.Entries[0].ReadOnly || view.People[0].LastEntryAt == nil || *view.People[0].LastEntryAt != 1 ||
		view.People[0].IsSettled != nil || len(view.People[0].SettledThrough) != 0 || view.Entries[0].SettledAt != nil {
		t.Fatalf("own projection included other activity or lost amendment: %+v", view)
	}
	full := project(rolepolicy.Visibility{HideMembers: true})
	if len(full.Entries) != 3 || full.People[0].SettledThrough["AFN"] != 30 || full.Entries[0].SettledAt == nil {
		t.Fatalf("hiding members changed private statement: %+v", full)
	}
}

func TestLimitedClerkCannotReadRawLedgerOrWriteAsAnotherDevice(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	clerk := f.seedAccount(t, "limited-clerk@example.test")
	device, roleID := uuid.NewString(), uuid.NewString()
	public, private, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO installs(install_id,account_id) VALUES($1,$2)`, device, clerk)
	exec(`INSERT INTO auth_credentials(install_id,provider,provider_sub,account_id) VALUES($1,'google','limited-clerk',$2)`, device, clerk)
	exec(`INSERT INTO device_keys(install_id,ed25519_pubkey) VALUES($1,$2)`, device, []byte(public))
	exec(`INSERT INTO vault_members(vault_id,account_id,role,accepted_at) VALUES($1,$2,'clerk',NOW())`, f.vaultID, clerk)
	pull := PullInput{VaultID: f.vaultID, AccountID: clerk}
	if _, err := f.svc.PullEvents(ctx, pull); err != nil {
		t.Fatal(err)
	}
	sub, err := f.svc.live.subscribe(clerk, "", []string{f.vaultID, liveAccountKey(clerk)})
	if err != nil {
		t.Fatal(err)
	}
	defer f.svc.live.unsubscribe(sub)
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals,hide_members)
		VALUES($1,$2,'Private clerk','clerk',$3,true,true,true)`, roleID, f.vaultID, []string{rolepolicy.EntryCreate, rolepolicy.PersonAdd})
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, f.vaultID, clerk, roleID)
	if _, err := f.svc.PullEvents(ctx, pull); !errors.Is(err, ErrVisibilityRestricted) {
		t.Fatalf("warm pull bypassed downgrade: %v", err)
	}
	f.svc.InvalidateMembership(f.vaultID, clerk)
	f.svc.NotifyLive(f.vaultID)
	if len(sub.ch) != 1 {
		t.Fatal("expected a membership hint but no further vault activity")
	}
	token, err := auth.SignSession(testJWTSecret, clerk, device, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	h := NewHandler(f.svc)
	for name, serve := range map[string]http.HandlerFunc{
		"pull": h.Pull, "snapshot": h.Snapshot, "vector": h.Vector, "notes": h.PersonNotes, "tally": h.TallyNotes,
		"customer numbers": h.CustomerNumbers,
		"credit":           h.CreditLimits, "alerts": h.CreditAlerts, "thresholds": h.CreditLimitNotifications,
		"refusals": h.CreditRefusals, "push": h.CreditAlertNotifications,
	} {
		req := httptest.NewRequest(http.MethodGet, "/?vault_id="+f.vaultID, strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(serve).ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "visibility_restricted") {
			t.Errorf("%s exposed restricted access: %d %s", name, rec.Code, rec.Body)
		}
	}
	push := func(events ...PushEvent) (*PushResponse, error) {
		return f.svc.PushEvents(ctx, PushInput{AccountID: clerk, VaultID: f.vaultID, DeviceID: device, Events: events,
			Session: &auth.SessionClaims{AccountID: clerk, InstallID: device}})
	}
	member := f.membershipEvent(EventVaultMemberAdded, device, clerk, clerk, map[string]any{
		"account_id": clerk, "role": "clerk", "witness": f.memberWitness(t, clerk, f.ownerAcct, "clerk", f.pms),
	})
	bind := f.membershipEvent(EventVaultDeviceAdded, device, clerk, device, map[string]any{
		"account_id": clerk, "device_id": device, "device_pubkey": b64pub(private),
		"witness": f.deviceWitness(t, clerk, device, b64pub(private), f.pms),
	})
	user, rel, id := uuid.NewString(), uuid.NewString(), uuid.NewString()
	person := f.membershipEvent(EventPersonAdded, device, clerk, user, map[string]any{
		"user_id": user, "name": "Amin", "relationship_context": "peer",
	})
	person.RelationshipID = &rel
	entry := f.membershipEvent(EventEntryCreated, device, clerk, id, map[string]any{
		"entry_id": id, "relationship_id": rel, "currency": "AFN", "type": "debt", "amount_afn": 42, "occurred_at_ms": f.pms,
	})
	entry.RelationshipID = &rel
	for _, event := range []*PushEvent{&member, &bind, &person, &entry} {
		f.signEvent(t, event, private)
	}
	result, err := push(member, bind, person, entry)
	if err != nil {
		t.Fatal(err)
	}
	requireAccepted(t, result, 4)
	if result.VaultServerSeqHigh != 0 || result.Accepted[0].ServerSeq != 0 {
		t.Fatal("push leaked raw cursor")
	}
	retry, err := push(person, entry)
	if err != nil || len(retry.Duplicates) != 2 {
		t.Fatalf("lost signed retry: %+v %v", retry, err)
	}
	for key, value := range map[string]string{numberPrefix + rel: privateNumber, autoNumbers: "true"} {
		e := f.membershipEvent(EventVaultSettingSet, f.anchorDeviceID, f.ownerAcct, f.vaultID, map[string]any{"key": key, "value": value})
		f.signEvent(t, &e, f.anchorPriv)
		requireAccepted(t, f.pushAs(t, f.ownerAcct, e), 1)
	}
	view, err := f.svc.WebLedger(ctx, clerk, device, f.vaultID)
	assertNumberPrivate(t, view)
	if err != nil || view.Visibility == nil || !view.Visibility.OwnEntriesOnly || !view.Visibility.HideTotals ||
		view.MemberRegistered == nil || !*view.MemberRegistered || !view.DeviceRegistered || len(view.Entries) != 1 ||
		view.Permissions == nil || len(*view.Permissions) != 2 {
		t.Fatalf("unexpected limited ledger: %+v %v", view, err)
	}
	for _, mutate := range []func(*PushEvent){
		func(e *PushEvent) { e.EventType = EventEntryDeleted },
		func(e *PushEvent) { e.ActorAccountID = &f.ownerAcct },
		func(e *PushEvent) { e.ActorAccountID = nil },
		func(e *PushEvent) { e.HLC.DeviceID = f.anchorDeviceID },
		func(e *PushEvent) { e.EventID = uuid.NewString() }, // reuse a row with a new event
	} {
		bad := entry
		mutate(&bad)
		f.signEvent(t, &bad, private)
		if _, err := push(bad); !errors.Is(err, ErrVisibilityRestricted) {
			t.Errorf("unsafe event admitted: %+v %v", bad, err)
		}
	}
	forged := entry
	f.signEvent(t, &forged, f.anchorPriv)
	if _, err := push(forged); !errors.Is(err, ErrVisibilityRestricted) {
		t.Errorf("wrong signing key accepted: %v", err)
	}
}
