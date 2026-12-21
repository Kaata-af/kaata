package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
)

// A web writer must work while signed-in Android and iOS installations
// haven't synced, and after a pre-journal phone returns to the same book.
func TestHawalaLegacyPhoneAndWeb(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	phone := uuid.NewString()
	for id, platform := range map[string]string{phone: "android", uuid.NewString(): "ios", uuid.NewString(): "unknown", f.anchorDeviceID: "web"} {
		if _, err := f.pool.Exec(ctx, "INSERT INTO installs(install_id,account_id,platform) VALUES($1,$2,$3)", id, f.ownerAcct, platform); err != nil {
			t.Fatal(err)
		}
		if _, err := f.pool.Exec(ctx, "INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) VALUES($1,$2,'google',$3)", id, f.ownerAcct, "test-"+id); err != nil {
			t.Fatal(err)
		}
	}
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Get("/v1/sync/pull", h.Pull)
	router.Get("/v1/sync/snapshot", h.Snapshot)
	router.Post("/v1/sync/push", h.Push)
	router.Post("/v1/sync/hawala", h.PushHawala)
	router.Post("/v1/sync/hawala-change", h.PushHawalaChange)
	call := func(path string, body map[string]any, device, journalVersion string, status int) []byte {
		t.Helper()
		token, err := auth.SignSession(testJWTSecret, f.ownerAcct, device, "google", "test-"+device)
		if err != nil {
			t.Fatal(err)
		}
		method := "GET"
		var raw []byte
		if body != nil {
			method = "POST"
			body["device_id"], body["vault_id"] = device, f.vaultID
			raw, err = json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
		} else {
			path += "vault_id=" + f.vaultID
		}
		req := httptest.NewRequest(method, "/v1/sync/"+path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Entry-Currency-Edit", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		if journalVersion != "" {
			req.Header.Set("X-Kaata-Hawala", journalVersion)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s status %d expected %d: %s", path, w.Code, status, w.Body)
		}
		return w.Body.Bytes()
	}
	write := func(in PushInput, revision int64, journalVersion string) {
		t.Helper()
		body := map[string]any{"hawala": in.hawala, "events": in.Events}
		path := "hawala"
		if in.hawalaChange != nil {
			path = "hawala-change"
			body["change"] = in.hawalaChange
		}
		var res PushResponse
		raw := call(path, body, f.anchorDeviceID, journalVersion, 200)
		if err := json.Unmarshal(raw, &res); err != nil || res.Hawala == nil || res.Hawala.Revision != revision || len(res.Accepted) != len(in.Events) {
			t.Fatalf("web write %s %v", raw, err)
		}
	}
	cash := hawalaRequest(t, f, "", "")
	cash.hawala.Number = "1001"
	write(cash, 1, "2")
	// No private cash-only journal data belongs in ordinary ledger sync.
	var page PullResult
	if err := json.Unmarshal(call("pull?", nil, phone, "", 200), &page); err != nil || len(page.Events) != 2 {
		t.Fatalf("cash changed ledger %+v %v", page, err)
	}
	rel := *people[0].RelationshipID
	post := hawalaRequest(t, f, rel, "")
	// Both customers are saved. Only the sender uses their ledger, so the
	// old phone must see exactly one protected posting even after recovery.
	post.hawala.Sender.Settlement = "ledger"
	post.hawala.Recipient.Settlement = "cash"
	post.hawala.Recipient.Relationship = *people[1].RelationshipID
	write(post, 2, "3")
	read := func() []byte { return call("pull?after_server_seq=2&", nil, phone, "", 200) }
	raw := read()
	if !bytes.Contains(raw, []byte(post.Events[0].EventID)) || bytes.Contains(raw, []byte("Farid")) || bytes.Contains(raw, []byte("+93")) {
		t.Fatalf("unsafe ledger response %s", raw)
	}
	if err := generateSnapshotForVault(ctx, f.pool, snapshotCandidate{vaultID: f.vaultID}); err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"", "2", "3", "4", "5", ""} {
		journal := version != ""
		var snapshot SnapshotResponse
		raw = call("snapshot?", nil, phone, version, 200)
		if err := json.Unmarshal(raw, &snapshot); err != nil || len(snapshot.Entries) != 1 || snapshot.Entries[0].HawalaID != post.hawala.ID ||
			snapshot.Entries[0].BillBalance == journal {
			t.Fatalf("wrong snapshot lock %s %v", raw, err)
		}
	}
	// A phone cannot edit a protected posting directly. An ordinary contact
	// in the same upload must still be accepted.
	first := post.Events[0]
	edit := f.membershipEvent(EventEntryAmended, phone, f.ownerAcct, *first.TargetID, map[string]any{"changes": map[string]any{"amount_afn": 1}})
	edit.RelationshipID = first.RelationshipID
	f.signEvent(t, &edit, f.anchorPriv)
	regular := transferContacts(t, f, f.ownerAcct)[0]
	regular.HLC.DeviceID = phone
	f.signEvent(t, &regular, f.anchorPriv)
	raw = call("push", map[string]any{"events": []PushEvent{edit, regular}}, phone, "", 200)
	var pushed PushResponse
	if err := json.Unmarshal(raw, &pushed); err != nil || len(pushed.Accepted) != 1 || pushed.Accepted[0].EventID != regular.EventID ||
		len(pushed.Rejected) != 1 || pushed.Rejected[0].EventID != edit.EventID || pushed.Rejected[0].Reason != rejectTransferEdit {
		t.Fatalf("ordinary push %s %v", raw, err)
	}
	revised := *post.hawala
	revised.AmountMinor += 100
	revised.Address, revised.Calendar = "Private destination", "shamsi"
	correction := hawalaCorrection(t, f, revised, 2, "edit", testHawalaLeg{rel, "AFN", 100})
	write(correction, 3, "4")
	read()
	cancel := hawalaCorrection(t, f, revised, 3, "cancel", testHawalaLeg{rel, "AFN", -revised.AmountMinor})
	write(cancel, 4, "4")
	raw = read()
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Events) != 4 || bytes.Contains(raw, []byte(correction.hawalaChange.Reason)) ||
		bytes.Contains(raw, []byte(revised.Address)) || bytes.Contains(raw, []byte(revised.Calendar)) {
		t.Fatalf("unexpected legacy pull %s %v", raw, err)
	}
	signed := []PushEvent{first, correction.Events[0], cancel.Events[0]}
	var balance int64
	for i, index := range []int{0, 2, 3} {
		got := page.Events[index]
		var leg entryCreatedPayload
		if err := json.Unmarshal(got.Payload, &leg); err != nil || !leg.BillBalance || leg.HawalaID != post.hawala.ID || got.EventID != signed[i].EventID ||
			got.EventSigB64 == nil || *got.EventSigB64 != *signed[i].EventSigB64 {
			t.Fatalf("unprotected or re-signed leg %+v", got)
		}
		copy := signed[i]
		copy.Payload = got.Payload
		if verifiedEventSigner(f.vaultID, &copy) == nil {
			t.Fatal("signed payload changed during sync")
		}
		amount, err := credit.Minor(leg.AmountAFN.String())
		if err != nil {
			t.Fatal(err)
		}
		if leg.Type == "payment" {
			amount = -amount
		}
		balance += amount
		if balance != []int64{12345, 12445, 0}[i] {
			t.Fatalf("incorrect legacy balance %d", balance)
		}
	}
	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) != 3 {
		t.Fatalf("wrong web entries %+v %v", view, err)
	}
	for _, e := range view.Entries {
		if e.BillBalance || !e.ReadOnly || e.HawalaID != post.hawala.ID {
			t.Fatalf("hawala treated as a sale %+v", e)
		}
	}
	// Only the opt-in recovery extension needs a journal-aware caller.
	call("pull?after_server_seq=3&hawala_baselines=1&", nil, phone, "", 426)
	for _, version := range []string{"2", "3", "4", "5"} {
		recovery := string(call("pull?after_server_seq=3&hawala_baselines=1&", nil, phone, version, 200))
		if !strings.Contains(recovery, first.EventID) || strings.Contains(recovery, "Farid") || strings.Contains(recovery, "+93") {
			t.Fatalf("unsafe recovery %s", recovery)
		}
	}
	if bytes.Contains(call("pull?after_server_seq=3&", nil, phone, "", 200), []byte("hawala_baselines")) {
		t.Fatal("recovery leaked into cached response")
	}
	// The journal is versioned separately from account sync. An old phone
	// still needs both signed sides, even if a fee makes the amounts differ.
	pair := hawalaRequest(t, f, rel, *people[1].RelationshipID)
	pair.hawala.Number = "1900"
	pair.hawala.CommissionMinor, pair.hawala.CommissionPayer = 55, "sender"
	for i := range pair.Events {
		changeTransfer(t, f, &pair.Events[i], map[string]any{"note": "حواله #1900"})
	}
	changeTransfer(t, f, &pair.Events[0], map[string]any{"amount_afn": 124})
	write(pair, 5, "5")
	for _, version := range []string{"", "2", "3", "4", "5"} {
		raw = call("pull?after_server_seq=6&limit=1&", nil, phone, version, 200)
		if err := json.Unmarshal(raw, &page); err != nil || page.NextAfterServerSeq != 8 ||
			bytes.Contains(raw, []byte("commission")) {
			t.Fatalf("unexpected commissioned pull %s %v", raw, err)
		}
		assertPreservedSignedEvents(t, f.vaultID, pair.Events, page.Events)
	}
}

func TestHawalaLegacyLockValidation(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	rel := *people[0].RelationshipID
	for _, bad := range []any{false, nil, 1, "true"} {
		in := hawalaRequest(t, f, rel, "")
		changeTransfer(t, f, &in.Events[0], map[string]any{"bill_balance": bad})
		if validHawalaEnvelope(in) {
			t.Fatalf("accepted invalid compatibility lock %v", bad)
		}
	}
	pair := hawalaRequest(t, f, rel, *people[1].RelationshipID)
	changeTransfer(t, f, &pair.Events[0], map[string]any{"bill_balance": true})
	if validHawalaEnvelope(pair) {
		t.Fatal("ambiguous transfer and bill markers")
	}
	old := hawalaRequest(t, f, rel, "")
	var p map[string]any
	if err := json.Unmarshal(old.Events[0].Payload, &p); err != nil {
		t.Fatal(err)
	}
	delete(p, "bill_balance")
	old.Events[0].Payload, _ = json.Marshal(p)
	f.signEvent(t, &old.Events[0], f.anchorPriv)
	if _, err := f.svc.PushEvents(t.Context(), old); !errors.Is(err, errHawalaWriter) {
		t.Fatalf("unlocked posting %v", err)
	}
}
