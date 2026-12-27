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
)

// A middleman keeps two partners' accounts straight by writing the end
// recipient into the note of the partner who pays them.
func TestHawalaOwnNotes(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID

	const mine = "برای احمد خان، ولد محمد عمر · Order 14/7 (1,500) £ + 𞤀"
	in := hawalaRequest(t, f, from, to)
	changeTransfer(t, f, &in.Events[1], map[string]any{"note": mine})
	saveTestHawala(t, f, in, 1)

	h := *in.hawala
	h.AmountMinor = 10000
	edit := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{from, "AFN", -2345}, testHawalaLeg{to, "AFN", 2345})
	changeTransfer(t, f, &edit.Events[1], map[string]any{"note": "Correction: " + mine})
	saveTestHawala(t, f, edit, 2)
	cancel := hawalaCorrection(t, f, h, 2, "cancel", testHawalaLeg{from, "AFN", -10000}, testHawalaLeg{to, "AFN", 10000})
	changeTransfer(t, f, &cancel.Events[1], map[string]any{"note": strings.Repeat("ښ", 240)})
	saveTestHawala(t, f, cancel, 3)

	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || !view.HawalaNotes || len(view.Entries) != 6 {
		t.Fatalf("ledger %+v %v", view, err)
	}
	want := map[string]string{
		*in.Events[0].TargetID:     "حواله #" + h.Number,
		*in.Events[1].TargetID:     mine,
		*edit.Events[0].TargetID:   "اصلاح حواله #" + h.Number,
		*edit.Events[1].TargetID:   "Correction: " + mine,
		*cancel.Events[0].TargetID: "لغو حواله #" + h.Number,
		*cancel.Events[1].TargetID: strings.Repeat("ښ", 240),
	}
	for _, entry := range view.Entries {
		if entry.Note == nil || *entry.Note != want[entry.ID] || !entry.ReadOnly {
			t.Fatalf("entry %+v, want note %q", entry, want[entry.ID])
		}
	}

	// The wording is free, but it is still one plain line that every client
	// can print: never blank, padded, broken over lines or reordered.
	for _, note := range []any{"", " ", " Ahmad", "Ahmad ", "Ahmad\nKhan", "Ahmad\tKhan", "a\u202eb", "a\u2067b", "\uFEFFAhmad",
		strings.Repeat("a", 241), nil, 14, []string{"Ahmad"}} {
		bad := hawalaRequest(t, f, from, to)
		bad.hawala.Number = "9001"
		changeTransfer(t, f, &bad.Events[0], map[string]any{"note": note})
		if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
			t.Fatalf("note %q accepted: %v", note, err)
		}
	}
}

func TestHawalaNoteEdits(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	in := hawalaRequest(t, f, from, to)
	saveTestHawala(t, f, in, 1)
	automatic := "حواله #" + in.hawala.Number
	first, second := *in.Events[0].TargetID, *in.Events[1].TargetID
	plain := f.membershipEvent(EventEntryCreated, f.anchorDeviceID, f.ownerAcct, uuid.NewString(), nil)
	plain.Payload, _ = json.Marshal(map[string]any{"entry_id": *plain.TargetID, "relationship_id": from, "type": "debt",
		"amount_afn": 5, "currency": "AFN", "note": "Tea", "occurred_at_ms": f.nextPMS()})
	plain.RelationshipID = &from
	f.signEvent(t, &plain, f.anchorPriv)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, plain), 1)

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Put("/v1/vaults/{vault_id}/hawala-notes/{entry_id}", NewHandler(f.svc).HawalaNote)
	put := func(actor, vault, entry, body string, status int, contains string) {
		t.Helper()
		req := httptest.NewRequest("PUT", "/v1/vaults/"+vault+"/hawala-notes/"+entry, bytes.NewReader([]byte(body)))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, f.anchorDeviceID, "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if contains != "hawala_upgrade_required" {
			req.Header.Set("X-Kaata-Hawala", "5")
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || !strings.Contains(w.Body.String(), contains) ||
			(actor != "" && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s got %d %s, expected %d %s", body, w.Code, w.Body.String(), status, contains)
		}
	}
	body := func(note, previous string) string {
		raw, _ := json.Marshal(map[string]string{"note": note, "previous": previous})
		return string(raw)
	}
	notes := func(account string) map[string]string {
		t.Helper()
		view, err := f.svc.WebLedger(ctx, account, f.anchorDeviceID, f.vaultID)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]string{}
		for _, entry := range append(view.Entries, view.SharedPrivateEntries...) {
			got[entry.ID] = *entry.Note
		}
		return got
	}
	owner := f.ownerAcct
	// A phone keeps its own copy and names the version that it has.
	router.Get("/v1/vaults/{vault_id}/hawalas", NewHandler(f.svc).Hawalas)
	phone := func(query string) *hawalaNoteList {
		t.Helper()
		token, err := auth.SignSession(testJWTSecret, owner, f.anchorDeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", "/v1/vaults/"+f.vaultID+"/hawalas?after=0"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Hawala", "5")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		var page struct {
			Records []json.RawMessage `json:"records"`
			Notes   *hawalaNoteList   `json:"notes"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil || w.Code != 200 || len(page.Records) != 1 {
			t.Fatalf("journal %d %s: %v", w.Code, w.Body.String(), err)
		}
		return page.Notes
	}
	unedited := phone("&notes=")
	if unedited == nil || len(unedited.Notes) != 0 || phone("&notes="+unedited.Version) != nil || phone("") != nil {
		t.Fatalf("notes before any edit: %+v", unedited)
	}
	const mine = "برای احمد خان"
	put("", f.vaultID, second, body(mine, automatic), 401, "")
	put(owner, f.vaultID, second, body(mine, automatic), 426, "hawala_upgrade_required")
	for _, bad := range []string{``, `{}`, `null`, `{"note":"a"}`, `{"previous":"a"}`, `{"note":null,"previous":"a"}`,
		`{"note":"a","previous":"b","amount_afn":5}`, `{"note":"a","note":"c","previous":"b"}`, body("", automatic), body(" a", automatic),
		body("a\nb", automatic), body("a\u202eb", automatic), body(strings.Repeat("ښ", 241), automatic),
		`{"note":"a","previous":"` + strings.Repeat("b", 9000) + `"}`} {
		put(owner, f.vaultID, second, bad, 400, "invalid_hawala_note")
	}
	put(owner, "book", second, body(mine, automatic), 400, "invalid_hawala_note")
	put(owner, f.vaultID, "entry", body(mine, automatic), 400, "invalid_hawala_note")
	put(owner, f.vaultID, uuid.NewString(), body(mine, automatic), 404, "hawala_note_missing")
	// An ordinary tally already has its own signed edit.
	put(owner, f.vaultID, *plain.TargetID, body(mine, "Tea"), 404, "hawala_note_missing")
	put(owner, uuid.NewString(), second, body(mine, automatic), 403, "vault_unknown")

	// The first edit, its retry, someone else's stale tab, and a second edit.
	live := func() int64 {
		var high int64
		if err := f.pool.QueryRow(ctx, `SELECT COALESCE(MAX(server_seq),0) FROM events WHERE vault_id=$1`, f.vaultID).Scan(&high); err != nil {
			t.Fatal(err)
		}
		return high
	}
	before := live()
	put(owner, f.vaultID, second, body(mine, automatic), 200, mine)
	put(owner, f.vaultID, second, body(mine, automatic), 200, mine)
	put(owner, f.vaultID, second, body("Someone else", automatic), 409, "hawala_note_conflict")
	if got := notes(owner); got[second] != mine || got[first] != automatic || got[*plain.TargetID] != "Tea" {
		t.Fatalf("notes %+v", got)
	}
	put(owner, f.vaultID, second, body(strings.Repeat("ښ", 240), mine), 200, "")
	put(owner, f.vaultID, second, body(mine, strings.Repeat("ښ", 240)), 200, mine)
	if live() != before {
		t.Fatal("a note edit became a ledger event")
	}
	edited := phone("&notes=" + unedited.Version)
	if edited == nil || len(edited.Notes) != 1 || edited.Notes[second] != mine || phone("&notes="+edited.Version) != nil {
		t.Fatalf("notes after an edit: %+v", edited)
	}
	put(owner, f.vaultID, second, body("Again", mine), 200, "Again")
	if again := phone("&notes=" + edited.Version); again == nil || again.Notes[second] != "Again" {
		t.Fatalf("notes after a second edit: %+v", again)
	}
	put(owner, f.vaultID, second, body(mine, "Again"), 200, mine)

	// The signed entry, and so every phone, keeps its original reference.
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	p, err := LoadVaultProjection(ctx, tx, f.vaultID)
	_ = tx.Rollback(ctx)
	if err != nil || p.Entries[second].Note == nil || *p.Entries[second].Note != automatic {
		t.Fatalf("signed note changed: %+v %v", p.Entries[second], err)
	}
	// An exact retry of the hawala itself still matches its signed entry.
	if retry, err := f.svc.PushEvents(ctx, in); err != nil || len(retry.Duplicates) != 2 {
		t.Fatalf("retry after a note edit: %+v %v", retry, err)
	}

	// Reading needs an account seat. Writing also needs the journal and the
	// right to change entries.
	viewer := f.seedAccount(t, "note-viewer@example.test")
	put(viewer, f.vaultID, second, body("Viewer", mine), 403, "")
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES($1,$2,'viewer',$3,NOW())`, f.vaultID, viewer, owner)
	if got := notes(viewer); got[second] != mine {
		t.Fatalf("viewer reads an old note: %+v", got)
	}
	put(viewer, f.vaultID, second, body("Viewer", mine), 403, "transaction_forbidden")
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE account_id=$1`, viewer)
	put(viewer, f.vaultID, second, body("Viewer", mine), 403, "transaction_forbidden")
	exec(`UPDATE vault_members SET role='manager',can_access_transactions=false WHERE account_id=$1`, viewer)
	put(viewer, f.vaultID, second, body("Manager", mine), 403, "transaction_forbidden")
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE account_id=$1`, viewer)
	put(viewer, f.vaultID, second, body("Manager", mine), 200, "Manager")
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals)
		VALUES($1,$2,'No totals','clerk',ARRAY['entry.create'],true)`, role, f.vaultID)
	exec(`UPDATE vault_members SET role='clerk',custom_role_id=$2 WHERE account_id=$1`, viewer, role)
	if got := notes(viewer); got[second] != "Manager" {
		t.Fatalf("limited seat reads an old note: %+v", got)
	}
	put(viewer, f.vaultID, second, body("Limited", "Manager"), 403, "")

	// Entries recorded before a customer shared a tab stay private rows.
	tab := uuid.NewString()
	exec(`INSERT INTO tabs(id,currency,closed_at,closed_by) VALUES($1,'AFN',NOW(),'a')`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id)
		VALUES ($1,'a',$2,$3,$4,$5)`, tab, uuid.NewString(), owner, f.vaultID, to)
	if got := notes(owner); got[second] != "Manager" {
		t.Fatalf("shared private row lost its note: %+v", got)
	}

	// Another book cannot reach this entry even with the same owner.
	other := uuid.NewString()
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Other','AFN')`, other, owner)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,accepted_at) VALUES($1,$2,'owner',NOW())
		ON CONFLICT DO NOTHING`, other, owner)
	put(owner, other, second, body("Other book", "Manager"), 404, "hawala_note_missing")
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, f.vaultID)
	put(owner, f.vaultID, second, body("Archived", "Manager"), 403, "vault_archived")
	if got := notes(owner); got[second] != "Manager" {
		t.Fatalf("archived book lost a note: %+v", got)
	}
}

func TestHawalaNoteConcurrentEdits(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	in := hawalaRequest(t, f, *people[0].RelationshipID, "")
	saveTestHawala(t, f, in, 1)
	entry, automatic := *in.Events[0].TargetID, "حواله #"+in.hawala.Number
	errs := make(chan error, 6)
	for i := range 6 {
		go func() {
			tx, err := f.pool.Begin(t.Context())
			if err != nil {
				errs <- err
				return
			}
			defer tx.Rollback(t.Context())
			if _, _, err = activeBookSeat(t.Context(), tx, f.vaultID, f.ownerAcct, f.anchorDeviceID, true); err == nil {
				_, err = saveHawalaNote(t.Context(), tx, f.vaultID, entry, f.ownerAcct, strings.Repeat("a", i+1), automatic)
			}
			if err == nil {
				err = tx.Commit(t.Context())
			}
			errs <- err
		}()
	}
	saved, conflicts := 0, 0
	for range 6 {
		switch err := <-errs; {
		case err == nil:
			saved++
		case errors.Is(err, errHawalaNoteConflict):
			conflicts++
		default:
			t.Fatal(err)
		}
	}
	if saved != 1 || conflicts != 5 {
		t.Fatalf("%d saved and %d conflicts", saved, conflicts)
	}
}
