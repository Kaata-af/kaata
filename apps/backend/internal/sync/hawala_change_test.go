package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

type testHawalaLeg struct {
	rel, code string
	minor     int64
}

// The test specifies each expected amount independently of the server.
func hawalaCorrection(t *testing.T, f *m2Fixture, h hawalaInput, rev int64, action string, legs ...testHawalaLeg) PushInput {
	t.Helper()
	change := &hawalaChange{ID: uuid.NewString(), Action: action, ExpectedRevision: rev, Reason: "اصلاح اشتباه"}
	in := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, hawala: &h, hawalaChange: change, Events: []PushEvent{}}
	stamp := f.nextPMS()
	note := "اصلاح حواله #" + h.Number
	if action == "cancel" {
		note = "لغو حواله #" + h.Number
	}
	for _, leg := range legs {
		id := uuid.NewString()
		kind := "debt"
		if leg.minor < 0 {
			kind = "payment"
			leg.minor = -leg.minor
		}
		ev := f.membershipEvent(EventEntryCreated, in.DeviceID, in.AccountID, id, map[string]any{
			"entry_id": id, "relationship_id": leg.rel, "currency": leg.code, "amount_afn": float64(leg.minor) / 100,
			"type": kind, "note": note, "occurred_at_ms": h.OccurredAt, "recorded_at_ms": stamp, "hawala_id": h.ID,
			"hawala_change_id": change.ID, "hawala_change_count": len(legs), "bill_balance": true,
		})
		ev.RelationshipID = &leg.rel
		f.signEvent(t, &ev, f.anchorPriv)
		in.Events = append(in.Events, ev)
	}
	return in
}

func saveTestHawala(t *testing.T, f *m2Fixture, in PushInput, revision int64) *hawalaRecord {
	t.Helper()
	res, err := f.svc.PushEvents(t.Context(), in)
	if err != nil || res.Hawala == nil || res.Hawala.Revision != revision || res.Hawala.hawalaInput != *in.hawala {
		t.Fatalf("expected revision %d, got %+v %v", revision, res, err)
	}
	requireAccepted(t, res, len(in.Events))
	return res.Hawala
}

func hawalaTestAPI(t *testing.T, f *m2Fixture) (http.Handler, func(string, string, *PushInput, string, int) []byte) {
	t.Helper()
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Get("/v1/vaults/{vault_id}/hawalas", h.Hawalas)
	router.Get("/v1/vaults/{vault_id}/hawalas/{hawala_id}/history", h.HawalaHistory)
	router.Post("/v1/sync/hawala", h.PushHawala)
	router.Post("/v1/sync/hawala-change", h.PushHawalaChange)
	call := func(actor, path string, in *PushInput, cap string, want int) []byte {
		t.Helper()
		var data []byte
		method := "GET"
		if in != nil {
			method = "POST"
			body := map[string]any{"vault_id": f.vaultID, "device_id": f.anchorDeviceID, "events": in.Events, "hawala": in.hawala}
			if in.hawalaChange != nil {
				body["change"] = in.hawalaChange
			}
			data, _ = json.Marshal(body)
		}
		tok, err := auth.SignSession(testJWTSecret, actor, f.anchorDeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("X-Kaata-Hawala", cap)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want || rec.Header().Get("Cache-Control") != "private, no-store" ||
			(want == 426 && !strings.Contains(rec.Body.String(), "hawala_upgrade_required")) {
			t.Fatalf("%s %d expected %d: %s", path, rec.Code, want, rec.Body.String())
		}
		return rec.Body.Bytes()
	}
	return router, call
}

func TestHawalaChangeHTTPAndPrivateHistory(t *testing.T) {
	f := newM2Fixture(t)
	creation := hawalaRequest(t, f, "", "")
	original := saveTestHawala(t, f, creation, 1)
	router, call := hawalaTestAPI(t, f)
	journal := "/v1/vaults/" + f.vaultID + "/hawalas"
	history := journal + "/" + original.ID + "/history"
	const changePath = "/v1/sync/hawala-change"
	owner := f.ownerAcct
	call(owner, journal, nil, "", 426)
	if raw := call(owner, journal, nil, "2", 200); bytes.Contains(raw, []byte("previous_numbers")) {
		t.Fatalf("unexpected previous number on creation: %s", raw)
	}
	call(owner, history, nil, "1", 426)
	call(owner, "/v1/sync/hawala", &creation, "", 426)
	call(owner, changePath, &creation, "", 426)
	call(owner, changePath, &creation, "2", 400)
	next := original.hawalaInput
	next.Number = "B-27"
	next.Destination = "هرات"
	next.Sender.FatherName = "عبدالله"
	edit := hawalaCorrection(t, f, next, 1, "edit")
	call(owner, "/v1/sync/hawala", &edit, "2", 400)
	edit.hawalaChange.Reason = " "
	call(owner, changePath, &edit, "2", 400)
	edit.hawalaChange.Reason = strings.Repeat("ب", 241)
	call(owner, changePath, &edit, "2", 400)
	edit.hawalaChange.Reason = "Corrected destination"
	call(owner, changePath, &edit, "2", 200)
	call(owner, changePath, &edit, "2", 200)
	edit.hawalaChange.Reason = "Changed retry"
	call(owner, changePath, &edit, "2", 409)
	edit.hawalaChange.Reason = "Corrected destination"
	// Old printed numbers remain reserved for this same hawala only.
	dup := hawalaRequest(t, f, "", "")
	if _, err := f.svc.PushEvents(t.Context(), dup); !errors.Is(err, errHawalaNumber) {
		t.Fatalf("number reused: %v", err)
	}
	stale := hawalaCorrection(t, f, next, 1, "cancel")
	call(owner, changePath, &stale, "2", 409)
	revert := hawalaCorrection(t, f, original.hawalaInput, 2, "edit")
	call(owner, changePath, &revert, "2", 200)
	bad := hawalaCorrection(t, f, next, 3, "cancel")
	call(owner, changePath, &bad, "2", 400)
	cancel := hawalaCorrection(t, f, original.hawalaInput, 3, "cancel")
	call(owner, changePath, &cancel, "2", 200)
	call(owner, changePath, &cancel, "2", 200)
	after := hawalaCorrection(t, f, next, 4, "edit")
	call(owner, changePath, &after, "2", 409)
	// Lost acknowledgements of prior revisions do not overwrite the head.
	call(owner, changePath, &edit, "2", 200)
	call(owner, "/v1/sync/hawala", &creation, "2", 200)
	var page hawalaPage
	raw := call(owner, journal+"?after=1", nil, "2", 200)
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Records) != 1 || !page.Records[0].Cancelled || page.Records[0].Revision != 4 ||
		len(page.Records[0].PreviousNumbers) != 1 || page.Records[0].PreviousNumbers[0] != (hawalaNumber{Direction: next.Direction, Number: next.Number}) ||
		bytes.Contains(raw, []byte("reason")) || bytes.Contains(raw, []byte(next.Sender.FatherName)) {
		t.Fatalf("unexpected head %s %v", raw, err)
	}
	var audit struct {
		Records []hawalaHistoryRecord `json:"records"`
	}
	raw = call(owner, history, nil, "2", 200)
	if err := json.Unmarshal(raw, &audit); err != nil || len(audit.Records) != 4 {
		t.Fatalf("history %s %v", raw, err)
	}
	for i, action := range []string{"create", "edit", "edit", "cancel"} {
		r := audit.Records[i]
		if r.ID != original.ID || r.Action != action || r.Revision != int64(i+1) || r.Actor != "T" || r.RecordedAt <= 0 ||
			r.Cancelled != (i == 3) || (r.Reason == "") != (i == 0) {
			t.Fatalf("bad audit row %+v", r)
		}
	}
	if audit.Records[1].hawalaInput != next || audit.Records[1].Reason != edit.hawalaChange.Reason {
		t.Fatal("lost edit snapshot")
	}
	// Two earlier revisions of a different hawala share one printed number.
	// A direction change alone reserves that number in both directions.
	second := hawalaRequest(t, f, "", "")
	second.hawala.Number = "007"
	other := saveTestHawala(t, f, second, 5).hawalaInput
	other.District = "اول"
	saveTestHawala(t, f, hawalaCorrection(t, f, other, 5, "edit"), 6)
	other.Direction = "received"
	saveTestHawala(t, f, hawalaCorrection(t, f, other, 6, "edit"), 7)
	raw = call(owner, journal+"?after=4", nil, "2", 200)
	page = hawalaPage{}
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Records) != 1 || page.Records[0].ID != other.ID ||
		len(page.Records[0].PreviousNumbers) != 1 || page.Records[0].PreviousNumbers[0] != (hawalaNumber{Direction: "sent", Number: "007"}) {
		t.Fatalf("unexpected prior slip numbers %s %v", raw, err)
	}
	viewer := f.seedAccount(t, "historyviewer@example.test")
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES ($1,$2,'viewer',$3,NOW())`, f.vaultID, viewer, owner); err != nil {
		t.Fatal(err)
	}
	call(viewer, history, nil, "2", 403)
	out := httptest.NewRecorder()
	httpx.CORS(router).ServeHTTP(out, httptest.NewRequest(http.MethodOptions, changePath, nil))
	if !strings.Contains(out.Header().Get("Access-Control-Allow-Headers"), "X-Kaata-Hawala") {
		t.Fatal("missing preflight capability")
	}
}

func TestHawalaAddressAndCalendar(t *testing.T) {
	f := newM2Fixture(t)
	_, call := hawalaTestAPI(t, f)
	owner := f.ownerAcct
	create := hawalaRequest(t, f, "", "")
	create.hawala.Address = "خوست، ښار، دویم پلورنځی"
	const createPath, changePath = "/v1/sync/hawala", "/v1/sync/hawala-change"
	journal := "/v1/vaults/" + f.vaultID + "/hawalas"
	for range 2 {
		var res PushResponse
		raw := call(owner, createPath, &create, "4", 200)
		if err := json.Unmarshal(raw, &res); err != nil || res.Hawala == nil || res.Hawala.Revision != 1 || res.Hawala.Address != create.hawala.Address {
			t.Fatalf("address missing from receipt: %s %v", raw, err)
		}
	}
	create.hawala.Address += "2"
	call(owner, createPath, &create, "4", 409)
	next := *create.hawala
	next.Address = ""
	next.District = "اول"
	for i, calendar := range []string{"shamsi", "miladi", ""} {
		revision := int64(i + 1)
		// A v2/v3 client can still sync, but its replacement omits either
		// the original address or the new calendar choice.
		stale := next
		stale.Calendar = ""
		stale.Origin = "هرات"
		for _, version := range []string{"2", "3"} {
			call(owner, journal, nil, version, 200)
			change := hawalaCorrection(t, f, stale, revision, "edit")
			call(owner, changePath, &change, version, 426)
		}
		next.Calendar = calendar
		edit := hawalaCorrection(t, f, next, revision, "edit")
		call(owner, changePath, &edit, "4", 200)
		call(owner, changePath, &edit, "4", 200)
		edit.hawala.Calendar = "shamsi"
		if calendar == "shamsi" {
			edit.hawala.Calendar = "miladi"
		}
		call(owner, changePath, &edit, "4", 409)
	}
	// Once both optional fields are removed, older writers work again.
	cancel := hawalaCorrection(t, f, next, 4, "cancel")
	call(owner, changePath, &cancel, "3", 200)
	var audit struct {
		Records []hawalaHistoryRecord `json:"records"`
	}
	raw := call(owner, journal+"/"+create.hawala.ID+"/history", nil, "4", 200)
	if err := json.Unmarshal(raw, &audit); err != nil || len(audit.Records) != 5 ||
		audit.Records[0].Address != "خوست، ښار، دویم پلورنځی" || audit.Records[1].Address != "" ||
		audit.Records[1].Calendar != "shamsi" || audit.Records[2].Calendar != "miladi" ||
		audit.Records[3].Calendar != "" || !audit.Records[4].Cancelled {
		t.Fatalf("private slip history: %s %v", raw, err)
	}
}

func TestHawalaSignedCorrectionsAndReversal(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	original := hawalaRequest(t, f, a, b)
	h := saveTestHawala(t, f, original, 1).hawalaInput
	check := func(afn, usd int64, entries int) {
		t.Helper()
		tx, err := f.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		for _, leg := range []testHawalaLeg{{a, "AFN", afn}, {b, "AFN", -afn}, {a, "USD", usd}, {b, "USD", -usd}} {
			got, err := CreditBalance(ctx, tx, f.vaultID, leg.rel, leg.code)
			if err != nil || got != leg.minor {
				t.Fatalf("expected %+v, got %d %v", leg, got, err)
			}
		}
		var n int
		err = tx.QueryRow(ctx, `SELECT count(*) FROM events WHERE payload ? 'hawala_id'`).Scan(&n)
		if err != nil || n != entries {
			t.Fatalf("posting count %d want %d %v", n, entries, err)
		}
	}
	h.AmountMinor += 10
	edit := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", 10}, testHawalaLeg{b, "AFN", -10})
	bad := edit
	bad.Events = bad.Events[:1]
	if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
		t.Fatalf("partial change %v", err)
	}
	bad = hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", 11}, testHawalaLeg{b, "AFN", -10})
	if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
		t.Fatalf("wrong amount %v", err)
	}
	for _, fields := range []map[string]any{
		{"transfer_id": h.ID}, {"hawala_change_id": uuid.NewString()}, {"hawala_change_id": nil},
		{"hawala_change_count": 1}, {"hawala_change_count": "2"}, {"hawala_change_count": nil},
	} {
		bad = hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", 10}, testHawalaLeg{b, "AFN", -10})
		changeTransfer(t, f, &bad.Events[1], fields)
		if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
			t.Fatalf("correction with invalid metadata %+v: %v", fields, err)
		}
	}
	saveTestHawala(t, f, edit, 2)
	check(12355, 0, 4)
	h.Currency = "USD"
	h.AmountMinor = 2500
	four := hawalaCorrection(t, f, h, 2, "edit", testHawalaLeg{b, "USD", -2500}, testHawalaLeg{a, "AFN", -12355},
		testHawalaLeg{b, "AFN", 12355}, testHawalaLeg{a, "USD", 2500})
	seq := int64(1)
	four.Events[2].AuthorSeq, four.Events[3].AuthorSeq = &seq, &seq
	res, err := f.svc.PushEvents(ctx, four)
	if err != nil || len(res.Rejected) != 4 || res.Hawala != nil {
		t.Fatalf("partial four-leg refusal %+v %v", res, err)
	}
	check(12355, 0, 4)
	four.Events[2].AuthorSeq, four.Events[3].AuthorSeq = nil, nil
	saveTestHawala(t, f, four, 3)
	check(0, 2500, 8)
	four.Events[0], four.Events[3] = four.Events[3], four.Events[0]
	if res, err = f.svc.PushEvents(ctx, four); err != nil || len(res.Duplicates) != 4 || res.Hawala.Revision != 3 {
		t.Fatalf("reordered retry %+v %v", res, err)
	}
	bad = four
	bad.Events = nil
	if _, err = f.svc.PushEvents(ctx, bad); !errors.Is(err, errHawalaConflict) {
		t.Fatalf("missing retry evidence: %v", err)
	}
	h.District = "اول"
	saveTestHawala(t, f, hawalaCorrection(t, f, h, 3, "edit"), 4)
	check(0, 2500, 8)
	cancel := hawalaCorrection(t, f, h, 4, "cancel", testHawalaLeg{a, "USD", -2500}, testHawalaLeg{b, "USD", 2500})
	if !saveTestHawala(t, f, cancel, 5).Cancelled {
		t.Fatal("active after cancellation")
	}
	check(0, 0, 10)
	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) != 10 {
		t.Fatalf("web view %v", err)
	}
	for _, entry := range view.Entries {
		if entry.HawalaID != h.ID || !entry.ReadOnly || entry.Note == nil || strings.Contains(*entry.Note, edit.hawalaChange.Reason) {
			t.Fatalf("unsafe entry %+v", entry)
		}
	}
}

func TestHawalaHistoryMigration(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	// Re-run the relevant releases in an isolated schema, with an actual
	// pre-upgrade journal row between them.
	if _, err := tx.Exec(ctx, `CREATE SCHEMA prior_hawala; SET LOCAL search_path=prior_hawala,public`); err != nil {
		t.Fatal(err)
	}
	migrate := func(file string) {
		t.Helper()
		raw, err := os.ReadFile("../db/migrations/" + file)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, string(raw)); err != nil {
			t.Fatal(err)
		}
	}
	migrate("132_book_hawalas.sql")
	old := hawalaRequest(t, f, "", "")
	if _, err := tx.Exec(ctx, `INSERT INTO book_hawalas(vault_id,id,revision,account_id,data) VALUES($1,$2,7,$3,$4)`, f.vaultID, old.hawala.ID, f.ownerAcct, *old.hawala); err != nil {
		t.Fatal(err)
	}
	migrate("133_hawala_history.sql")
	var row hawalaInput
	if err := tx.QueryRow(ctx, `SELECT data FROM book_hawala_history WHERE revision=7 AND base_revision=0
		AND mutation_id=id AND account_id=$1 AND action='create' AND reason=''`, f.ownerAcct).Scan(&row); err != nil || row != *old.hawala {
		t.Fatalf("missing backfill %+v %v", row, err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM book_hawalas WHERE vault_id=$1`, f.vaultID); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM book_hawala_history`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("orphan history %d %v", count, err)
	}
}

func TestHawalaEditPermissionsAndCreditRollback(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	a, b := *people[0].RelationshipID, *people[1].RelationshipID
	h := saveTestHawala(t, f, hawalaRequest(t, f, a, ""), 1).hawalaInput
	cancel := hawalaCorrection(t, f, h, 1, "cancel", testHawalaLeg{a, "AFN", -12345})
	for _, missing := range []string{"hawala_change_id", "hawala_change_count"} {
		bad := hawalaCorrection(t, f, h, 1, "cancel", testHawalaLeg{a, "AFN", -12345})
		ev := &bad.Events[0]
		var payload map[string]any
		if err := json.Unmarshal(ev.Payload, &payload); err != nil {
			t.Fatal(err)
		}
		delete(payload, missing)
		ev.Payload, _ = json.Marshal(payload)
		f.signEvent(t, ev, f.anchorPriv)
		if _, err := f.svc.PushEvents(ctx, bad); !errors.Is(err, errInvalidHawala) {
			t.Fatalf("cancellation missing %s: %v", missing, err)
		}
		// Neither grouping field can be injected through an ordinary create.
		delete(payload, "hawala_id")
		ev.Payload, _ = json.Marshal(payload)
		f.signEvent(t, ev, f.anchorPriv)
		requireRejectedReason(t, f.pushAs(t, f.ownerAcct, *ev), ev.EventID, rejectTransferRequired)
	}
	h.Sender.Relationship = b
	move := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", -12345}, testHawalaLeg{b, "AFN", 12345})
	denied := func(in PushInput, want error) {
		t.Helper()
		if _, err := f.svc.PushEvents(ctx, in); !errors.Is(err, want) {
			t.Fatalf("want %v got %v", want, err)
		}
	}
	exec(`UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, f.vaultID)
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1`, f.vaultID)
	denied(move, errTransactionDenied)
	denied(cancel, errTransactionDenied)
	limited := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals)
		VALUES($1,$2,'Limited','clerk',ARRAY['entry.create'],true)`, limited, f.vaultID)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE vault_id=$2`, limited, f.vaultID)
	denied(move, ErrVisibilityRestricted)
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
		VALUES($1,$2,'Correction clerk','editor',ARRAY['entry.create','entry.amend'])`, role, f.vaultID)
	exec(`UPDATE vault_members SET role='editor' WHERE vault_id=$1`, f.vaultID)
	exec(`UPDATE vault_members SET custom_role_id=$1 WHERE vault_id=$2`, role, f.vaultID)
	denied(cancel, errTransactionDenied)
	exec(`UPDATE vault_custom_roles SET permissions=ARRAY['entry.amend','entry.delete'] WHERE id=$1`, role)
	cosmetic := *cancel.hawala
	cosmetic.District = "اول"
	denied(hawalaCorrection(t, f, cosmetic, 1, "edit"), errTransactionDenied)
	exec(`UPDATE vault_custom_roles SET permissions=ARRAY['entry.create','entry.amend'] WHERE id=$1`, role)
	exec(`INSERT INTO customer_credit_limits(vault_id,relationship_id,max_collect_minor,mode,updated_at_ms,restrict_editors)
		VALUES($1,$2,0,'clerk_block',1,true)`, f.vaultID, b)
	requirePairRejected(t, f, move, "credit_limit_exceeded", 3)
	exec(`DELETE FROM customer_credit_limits WHERE vault_id=$1`, f.vaultID)
	requirePairRejected(t, f, move, "credit_limit_exceeded", 3)
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT COUNT(*) FROM book_hawala_history`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("failed edit added history %d %v", count, err)
	}
	// A new, separately reviewed move succeeds after lifting the limit.
	approved := hawalaCorrection(t, f, h, 1, "edit", testHawalaLeg{a, "AFN", -12345}, testHawalaLeg{b, "AFN", 12345})
	saveTestHawala(t, f, approved, 2)
	// A newly shared account remains ineligible even if an edit removes it.
	tab := uuid.NewString()
	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		VALUES($1,'a',$2,$3,$4,$5,NOW(),0,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), f.ownerAcct, f.vaultID, b)
	h.District = "2"
	denied(hawalaCorrection(t, f, h, 2, "edit"), errHawalaConflict)
	h.Sender.Relationship = a
	requirePairRejected(t, f, hawalaCorrection(t, f, h, 2, "edit", testHawalaLeg{a, "AFN", 12345}, testHawalaLeg{b, "AFN", -12345}), rejectTransferPrivate, 5)
}

func TestHawalaConcurrentRevision(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	h := saveTestHawala(t, f, hawalaRequest(t, f, "", ""), 1).hawalaInput
	other := hawalaRequest(t, f, "", "")
	other.hawala.Number = "3201"
	saveTestHawala(t, f, other, 2)
	cancel := hawalaCorrection(t, f, h, 1, "cancel")
	h.Origin = "بلخ"
	edit := hawalaCorrection(t, f, h, 1, "edit")
	done := make(chan error, 2)
	for _, in := range []PushInput{edit, cancel} {
		go func() {
			got, err := f.svc.PushEvents(ctx, in)
			if err == nil && (got.Hawala == nil || got.Hawala.Revision != 3) {
				err = errors.New("incorrect next book revision")
			}
			done <- err
		}()
	}
	a, b := <-done, <-done
	if a != nil {
		a, b = b, a
	}
	if a != nil || !errors.Is(b, errHawalaConflict) {
		t.Fatalf("concurrent changes: %v %v", a, b)
	}
}
