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

// Build a real signed envelope for all four account/cash combinations.
func hawalaRequest(t *testing.T, f *m2Fixture, from, to string) PushInput {
	t.Helper()
	h := &hawalaInput{ID: uuid.NewString(), Number: "002107", Direction: "sent", Origin: "کابل", Destination: "خوست",
		Sender:    hawalaParty{Name: "Ali", Phone: "+93 700 000 000", Relationship: from},
		Recipient: hawalaParty{Name: "Farid", Relationship: to}, AmountMinor: 12345, Currency: "AFN", OccurredAt: f.nextPMS()}
	in := PushInput{VaultID: f.vaultID, AccountID: f.ownerAcct, DeviceID: f.anchorDeviceID, hawala: h, Events: []PushEvent{}}
	stamp := f.nextPMS()
	for i, rel := range []string{from, to} {
		if rel == "" {
			continue
		}
		id := uuid.NewString()
		payload := map[string]any{"hawala_id": h.ID, "entry_id": id, "relationship_id": rel,
			"type": []string{"debt", "payment"}[i], "amount_afn": 123.45, "currency": h.Currency,
			"note": "حواله #" + h.Number, "occurred_at_ms": h.OccurredAt, "recorded_at_ms": stamp}
		if from != "" && to != "" {
			payload["transfer_id"], payload["transfer_side"] = h.ID, []string{"from", "to"}[i]
		} else {
			payload["bill_balance"] = true
		}
		ev := f.membershipEvent(EventEntryCreated, in.DeviceID, in.AccountID, id, payload)
		ev.RelationshipID = &rel
		f.signEvent(t, &ev, f.anchorPriv)
		in.Events = append(in.Events, ev)
	}
	return in
}

func TestHawalaWire(t *testing.T) {
	in := PushInput{VaultID: uuid.NewString(), AccountID: uuid.NewString(), DeviceID: uuid.NewString()}
	h := hawalaInput{ID: uuid.NewString(), Number: "AF-2026/12.21_1", Direction: "received", Destination: "خوست",
		Sender: hawalaParty{Name: "A"}, Recipient: hawalaParty{Name: "B"}, AmountMinor: 1, Currency: "USD", OccurredAt: 100}
	data, _ := json.Marshal(h)
	verify := func(raw string) bool {
		in.hawala = new(hawalaInput)
		return parseHawala([]byte(raw), in.hawala) && validHawalaEnvelope(in)
	}
	if bytes.Contains(data, []byte("father_name")) || !verify(string(data)) {
		t.Fatal("legacy hawala without fathers' names did not round-trip")
	}
	if !verify(strings.Replace(string(data), `"district":""`, `"district":"","address":"`+strings.Repeat("ښ", 240)+`","calendar":"shamsi"`, 1)) ||
		in.hawala.Calendar != "shamsi" || in.hawala.Address != strings.Repeat("ښ", 240) {
		t.Fatal("address or calendar did not round-trip")
	}
	if !verify(strings.Replace(string(data), `"name":"B"`, `"name":"B","father_name":"`+strings.Repeat("ع", 100)+`"`, 1)) {
		t.Fatal("valid 100-character father's name rejected")
	}
	link := uuid.NewString()
	if !verify(strings.Replace(string(data), `"name":"A"`, `"name":"A","settlement":"cash","relationship_id":"`+link+`"`, 1)) ||
		in.hawala.Sender.Relationship != link || !in.hawala.hasLinkedCash() {
		t.Fatal("linked cash customer rejected")
	}
	for _, replace := range [][2]string{
		{`"district":""`, `"address":null`}, {`"district":""`, `"address":"a\nb"`},
		{`"district":""`, `"address":"a\u2067b"`}, {`"district":""`, `"address":"` + strings.Repeat("ښ", 241) + `"`},
		{`"district":""`, `"calendar":null`}, {`"district":""`, `"calendar":""`},
		{`"district":""`, `"calendar":"other"`}, {`"district":""`, `"calendar":"shamsi","calendar":"miladi"`},
		{`"district":""`, `"company":"Private office"`}, {`"district":""`, `"logo":""`},
		{h.Number, "۰۱۲"}, {h.Number, strings.Repeat("1", 33)}, {h.Number, "#12"}, {h.Number, ""}, {h.Number, "1\u202e2"},
		{h.Destination, "  "}, {h.Destination, "city\\nline"}, {h.Destination, "city\\u2028line"}, {h.Destination, "\\uFEFF"},
		{`"name":"A"`, `"name":null`}, {`"phone":""`, `"phone":"invalid"`},
		{`"name":"B"`, `"name":"B","settlement":null`},
		{`"name":"A"`, `"name":"A","settlement":""`},
		{`"name":"A"`, `"name":"A","settlement":true`},
		{`"name":"B"`, `"name":"B","settlement":"credit"`},
		{`"name":"A"`, `"name":"A","settlement":"ledger"`},
		{`"name":"B"`, `"name":"B","settlement":"cash","settlement":"ledger"`},
		{`"name":"A"`, `"name":"A","relationship_id":"` + link + `"`},
		{`"name":"B"`, `"name":"B","settlement":"ledger","relationship_id":"` + link + `"`},
		{`"name":"B"`, `"name":"B","settlement":"cash","relationship_id":"missing"`},
		{`"name":"A"`, `"name":"A","father_name":null`},
		{`"name":"A"`, `"name":"A","father_name":"` + strings.Repeat("ع", 101) + `"`},
		{`"name":"B"`, `"name":"B","father_name":"Ali\nKhan"`},
		{`"name":"B"`, `"name":"B","father_name":" Ali"`},
		{"received", "invalid"}, {"USD", "XAU"}, {"USD", "usd"},
		{`"amount_minor":1`, `"amount_minor":0`}, {`"amount_minor":1`, `"amount_minor":1,"amount_minor":2`},
		{`"amount_minor":1`, `"amount_minor":1000000000000`}, {`"amount_minor":1`, `"amount_minor":1.5`},
		{`"occurred_at_ms":100`, `"occurred_at_ms":0`},
	} {
		if verify(strings.Replace(string(data), replace[0], replace[1], 1)) {
			t.Errorf("accepted %q", replace)
		}
	}
}

func TestHawalaCashHTTPAndAccess(t *testing.T) {
	f := newM2Fixture(t)
	in := hawalaRequest(t, f, "", "")
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Post("/v1/sync/hawala", h.PushHawala)
	router.Get("/v1/vaults/{vault_id}/hawalas", h.Hawalas)
	call := func(actor, path string, status int, contains string) []byte {
		t.Helper()
		method, url := "GET", "/v1/vaults/"+f.vaultID+"/hawalas"+path
		var body []byte
		if path == "post" {
			method, url = "POST", "/v1/sync/hawala"
			body, _ = json.Marshal(map[string]any{"vault_id": in.VaultID, "device_id": in.DeviceID, "events": in.Events, "hawala": in.hawala})
		}
		req := httptest.NewRequest(method, url, bytes.NewReader(body))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, in.DeviceID, "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Hawala", "2")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || !strings.Contains(w.Body.String(), contains) || (status == 200 && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s got %d %s, expected %d %s", path, w.Code, w.Body.String(), status, contains)
		}
		return w.Body.Bytes()
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner := f.ownerAcct
	viewer := f.seedAccount(t, "viewer@example.test")
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES($1,$2,'viewer',$3,NOW())`, f.vaultID, viewer, owner)
	call("", "", 401, "")
	call(owner, "?after=-1", 400, "")
	call(viewer, "", 403, "transaction_forbidden")
	call(owner, "", 200, `"records":[]`)
	for range 2 {
		var res PushResponse
		if err := json.Unmarshal(call(owner, "post", 200, `"accepted":[]`), &res); err != nil || res.Hawala == nil || res.Hawala.Revision != 1 ||
			res.Hawala.hawalaInput != *in.hawala || res.VaultServerSeqHigh != 0 {
			t.Fatalf("cash response %+v %v", res, err)
		}
	}
	in.hawala.AmountMinor++
	call(owner, "post", 409, "hawala_conflict")
	in.hawala.ID = uuid.NewString()
	call(owner, "post", 409, "hawala_number_taken")
	in.hawala.Direction = "received"
	in.hawala.Sender.FatherName = "عبدالله"
	in.hawala.Recipient.FatherName = "محمد عمر"
	call(owner, "post", 200, `"father_name":"عبدالله"`)
	call(owner, "post", 200, `"revision":2`)
	in.hawala.Recipient.FatherName = "احمد"
	call(owner, "post", 409, "hawala_conflict")
	in.hawala.Recipient.FatherName = "محمد عمر"
	var page hawalaPage
	if err := json.Unmarshal(call(owner, "?after=1", 200, `"has_more":false`), &page); err != nil || len(page.Records) != 1 ||
		page.Records[0].hawalaInput != *in.hawala || page.Records[0].Revision != 2 {
		t.Fatalf("journal %+v %v", page, err)
	}
	call(owner, "?after=2", 200, `"records":[]`)
	// The extra row signals that another page exists and must remain
	// readable after the last delivered cursor.
	exec(`INSERT INTO book_hawalas(vault_id,revision,id,data)
		SELECT vault_id,n,id2,data || jsonb_build_object('id',id2,'number',n::text)
		FROM book_hawalas, (SELECT n,gen_random_uuid() id2 FROM generate_series(3,$2::int) n) more
		WHERE vault_id=$1 AND revision=1`, f.vaultID, transactionPageSize+1)
	if err := json.Unmarshal(call(owner, "", 200, `"has_more":true`), &page); err != nil || len(page.Records) != transactionPageSize ||
		page.Records[transactionPageSize-1].Revision != transactionPageSize {
		t.Fatalf("wrong first page (%d rows): %v", len(page.Records), err)
	}
	call(owner, "?after=250", 200, `"revision":251`)
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE account_id=$1`, viewer)
	call(viewer, "", 200, `"revision":1`)
	call(viewer, "post", 403, "transaction_forbidden")
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, f.vaultID)
	call(owner, "", 403, "vault_archived")
	call(owner, "post", 403, "vault_archived")
}

func TestHawalaAccountPostings(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	for index, pair := range [][2]string{{from, ""}, {"", to}, {from, to}} {
		in := hawalaRequest(t, f, pair[0], pair[1])
		in.hawala.Sender.FatherName = "عبدالله"
		in.hawala.Recipient.FatherName = "محمد عمر"
		in.hawala.Number = []string{"002107", "002108", "002109"}[index]
		for i := range in.Events {
			changeTransfer(t, f, &in.Events[i], map[string]any{"note": "حواله #" + in.hawala.Number})
		}
		first := in.Events[0]
		requireRejectedReason(t, f.pushAs(t, f.ownerAcct, first), first.EventID, rejectTransferRequired)
		result, err := f.svc.PushEvents(ctx, in)
		if err != nil || result.Hawala == nil || result.Hawala.Revision != int64(index+1) {
			t.Fatalf("create %+v %v", result, err)
		}
		requireAccepted(t, result, len(in.Events))
		retry, err := f.svc.PushEvents(ctx, in)
		if err != nil || len(retry.Duplicates) != len(in.Events) || retry.Hawala == nil || *retry.Hawala != *result.Hawala {
			t.Fatalf("retry %+v %v", retry, err)
		}
		for _, typ := range []string{EventEntryAmended, EventEntryDeleted} {
			ev := f.membershipEvent(typ, f.anchorDeviceID, f.ownerAcct, *first.TargetID, map[string]any{"changes": map[string]any{"amount_afn": 1}})
			ev.RelationshipID = first.RelationshipID
			requireRejectedReason(t, f.pushAs(t, f.ownerAcct, ev), ev.EventID, rejectTransferEdit)
		}
	}
	view, err := f.svc.WebLedger(ctx, f.ownerAcct, f.anchorDeviceID, f.vaultID)
	if err != nil || len(view.Entries) != 4 {
		t.Fatalf("web projection %+v %v", view, err)
	}
	ledger, err := json.Marshal(view.Entries)
	if err != nil || bytes.Contains(ledger, []byte("father_name")) || bytes.Contains(ledger, []byte("عبدالله")) || bytes.Contains(ledger, []byte("محمد عمر")) {
		t.Fatalf("private party details in account postings: %s %v", ledger, err)
	}
	tx, err := f.pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	for _, entry := range view.Entries {
		if !entry.ReadOnly || entry.HawalaID == "" || entry.Note == nil || !strings.HasPrefix(*entry.Note, "حواله #0021") ||
			(entry.TransferID != "" && entry.TransferID != entry.HawalaID) {
			t.Fatalf("bad ledger row %+v", entry)
		}
		if entry.RelationshipID == to {
			mark := &cashMark{Direction: "in", AmountMinor: 12345, Currency: "AFN", OccurredAt: entry.CreatedAt, Cash: true}
			if err := checkPrivateCashTally(ctx, tx, f.vaultID, entry.ID, mark); !errors.Is(err, errCashbookConflict) {
				t.Fatalf("double-counted cash: %v", err)
			}
		}
	}
	p, err := LoadVaultProjection(ctx, tx, f.vaultID)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range projectEntries(p.Entries) {
		if entry.HawalaID == "" {
			t.Fatal("snapshot lost hawala reference")
		}
	}
	for rel, amount := range map[string]int64{from: 24690, to: -24690} {
		got, err := CreditBalance(ctx, tx, f.vaultID, rel, "AFN")
		if err != nil || got != amount {
			t.Fatalf("amount %d, want %d: %v", got, amount, err)
		}
	}
}

func TestHawalaRefusalsAreAtomic(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	in := hawalaRequest(t, f, from, to)
	invalid := func(in PushInput) {
		t.Helper()
		if _, err := f.svc.PushEvents(ctx, in); !errors.Is(err, errInvalidHawala) {
			t.Fatalf("invalid posting: %v", err)
		}
	}
	bad := in
	bad.Events = in.Events[:1]
	invalid(bad)
	for _, fields := range []map[string]any{
		{"amount_afn": "123.45"}, {"amount_afn": 123.46}, {"type": "debt"}, {"currency": "USD"},
		{"recorded_at_ms": 1}, {"note": "other person"}, {"transfer_id": uuid.NewString()}, {"hawala_id": uuid.NewString()},
		{"transfer_side": "from"}, {"receipt_method": "cash"}, {"backfill_synthetic": true}, {"father_name": "Ali"},
		{"hawala_change_id": uuid.NewString()}, {"hawala_change_count": 2}, {"settlement": "ledger"},
		{"address": "Private address"}, {"calendar": "shamsi"},
	} {
		bad = hawalaRequest(t, f, from, to)
		changeTransfer(t, f, &bad.Events[1], fields)
		invalid(bad)
	}
	bad = hawalaRequest(t, f, from, "")
	bad.Events[0].EventSigB64 = nil
	invalid(bad)
	seq := int64(1)
	in.Events[0].AuthorSeq, in.Events[1].AuthorSeq = &seq, &seq
	requirePairRejected(t, f, in, "seq_conflict", 2)
	in.Events[0].AuthorSeq, in.Events[1].AuthorSeq = nil, nil
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE vault_members SET role='clerk' WHERE vault_id=$1`, f.vaultID)
	if _, err := f.svc.PushEvents(ctx, in); !errors.Is(err, errTransactionDenied) {
		t.Fatalf("clerk grant: %v", err)
	}
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1`, f.vaultID)
	exec(`INSERT INTO customer_credit_limits(vault_id,relationship_id,max_pay_minor,mode,updated_at_ms)
		VALUES ($1,$2,0,'clerk_block',1)`, f.vaultID, to)
	requirePairRejected(t, f, in, "credit_limit_exceeded", 2)
	exec(`DELETE FROM customer_credit_limits WHERE vault_id=$1`, f.vaultID)
	requirePairRejected(t, f, in, "credit_limit_exceeded", 2)
	var n int
	err := f.pool.QueryRow(ctx, `SELECT (SELECT COUNT(*) FROM book_hawalas)+(SELECT COUNT(*) FROM events WHERE event_type='entry_created')`).Scan(&n)
	if err != nil || n != 0 {
		t.Fatalf("partial posting: %d rows %v", n, err)
	}
}

func TestHawalaConcurrentNumberReservation(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	type result struct {
		response *PushResponse
		err      error
	}
	done := make(chan result, 2)
	for range 2 {
		in := hawalaRequest(t, f, from, to)
		go func() {
			got, err := f.svc.PushEvents(t.Context(), in)
			done <- result{got, err}
		}()
	}
	first, second := <-done, <-done
	if first.err != nil {
		first, second = second, first
	}
	if first.err != nil || !errors.Is(second.err, errHawalaNumber) || first.response.Hawala == nil || first.response.Hawala.Revision != 1 {
		t.Fatalf("unexpected concurrent results %+v %+v", first, second)
	}
	requireAccepted(t, first.response, 2)
	var n int
	if err := f.pool.QueryRow(t.Context(), `SELECT COUNT(*) FROM events WHERE event_type='entry_created'`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("same reference posted %d entries: %v", n, err)
	}
}
