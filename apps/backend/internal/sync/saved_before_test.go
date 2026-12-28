package sync

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

// A device records something without internet and never gets the answer. By the
// time it asks again, somebody else has changed the record.
func TestRepeatOfAChangedRecordSaysItWasSaved(t *testing.T) {
	f := newM2Fixture(t)
	owner := f.ownerAcct
	setGold(t, f, owner, true)
	colleague := f.seedAccount(t, "colleague@example.test")
	setGold(t, f, colleague, true)
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,can_access_transactions,inventory_access)
		VALUES($1,$2,'manager',$3,NOW(),true,'manage')`, f.vaultID, colleague, owner); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	router.Put("/{vault_id}/inventory/{kind}/{id}", h.Inventory)
	router.Put("/{vault_id}/cashbook/{kind}/{id}", h.Cashbook)
	put := func(actor, path string, body any, status int) (code string, saved, revision int64) {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPut, "/"+f.vaultID+path, bytes.NewReader(raw))
		token, err := auth.SignSession(testJWTSecret, actor, uuid.NewString(), "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s got %d, want %d: %s", path, rec.Code, status, rec.Body)
		}
		var answer struct {
			Code     string `json:"error_code"`
			Saved    int64  `json:"saved_revision"`
			Revision int64  `json:"revision"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
			t.Fatal(err)
		}
		return answer.Code, answer.Saved, answer.Revision
	}

	for _, kind := range []struct {
		name, path, conflict string
		// The body of a save with this mutation, base and amount.
		body func(mutation string, base, amount int64) any
	}{
		{"sale", "/transactions/" + uuid.NewString(), "transaction_conflict", func(mutation string, base, amount int64) any {
			in := validTransaction()
			in.MutationID, in.BaseRevision, in.AmountMinor = mutation, base, amount
			return in
		}},
		{"product", "/inventory/product/" + uuid.NewString(), "inventory_conflict", func(mutation string, base, amount int64) any {
			in := sampleProduct()
			in.MutationID, in.BaseRevision, in.PriceMinor = mutation, base, amount
			return in
		}},
		{"cash", "/cashbook/day/AFN-2026-12-17", "cashbook_conflict", func(mutation string, base, amount int64) any {
			return cashbookInput{MutationID: mutation, BaseRevision: base, cashbookData: cashbookData{cashDay: &cashDay{Opening: &amount}}}
		}},
	} {
		t.Run(kind.name, func(t *testing.T) {
			first := kind.body(uuid.NewString(), 0, 1200)
			_, _, created := put(owner, kind.path, first, 200)
			if _, _, again := put(owner, kind.path, first, 200); again != created {
				t.Fatalf("repeat moved from revision %d to %d", created, again)
			}
			put(colleague, kind.path, kind.body(uuid.NewString(), created, 1500), 200)

			if code, saved, _ := put(owner, kind.path, first, 409); code != kind.conflict || saved != created {
				t.Fatalf("repeat after a change answered %q, saved %d, want %d", code, saved, created)
			}
			// Nobody else learns about it, and new work stays an ordinary conflict.
			if code, saved, _ := put(colleague, kind.path, first, 409); code != kind.conflict || saved != 0 {
				t.Fatalf("another person got %q, saved %d", code, saved)
			}
			if code, saved, _ := put(owner, kind.path, kind.body(uuid.NewString(), created, 900), 409); code != kind.conflict || saved != 0 {
				t.Fatalf("a different save got %q, saved %d", code, saved)
			}
			if kind.name != "product" {
				return
			}
			// Stock needs Gold. When that ended, the old save still arrived.
			setGold(t, f, owner, false)
			defer setGold(t, f, owner, true)
			if code, saved, _ := put(owner, kind.path, first, 409); code != kind.conflict || saved != created {
				t.Fatalf("repeat without Gold answered %q, saved %d, want %d", code, saved, created)
			}
			if code, _, _ := put(owner, kind.path, kind.body(uuid.NewString(), created, 900), 403); code != gold.RequiredCode {
				t.Fatalf("new work without Gold got %q", code)
			}
		})
	}
}

// A sale got lost on its way, and its product left the list before it was sent
// again. It has to be clear that nothing was stored, or the page that sells
// keeps asking for the same sale and never opens again.
func TestRefusedRepeatSaysItWasNotSaved(t *testing.T) {
	f := newM2Fixture(t)
	setGold(t, f, f.ownerAcct, true)
	person := transferContacts(t, f, f.ownerAcct)[0]
	requireAccepted(t, f.pushAs(t, f.ownerAcct, person), 1)
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	router.Put("/{vault_id}/transactions/{id}/bill", h.LinkedBill)
	router.Post("/{vault_id}/transactions/checkouts/{checkout_id}", h.BookCheckout)
	router.Put("/{vault_id}/inventory/{kind}/{id}", h.Inventory)
	send := func(method, path string, body any, status int) (code string, saved int64, absent bool) {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/"+f.vaultID+path, bytes.NewReader(raw))
		token, err := auth.SignSession(testJWTSecret, f.ownerAcct, f.anchorDeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		req.Header.Set("X-Kaata-Inventory-Units", "2")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s got %d, want %d: %s", path, rec.Code, status, rec.Body)
		}
		var answer struct {
			Code   string `json:"error_code"`
			Saved  int64  `json:"saved_revision"`
			Absent bool   `json:"not_saved"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
			t.Fatal(err)
		}
		return answer.Code, answer.Saved, answer.Absent
	}
	lost := func(method, path string, body any, conflict string) {
		t.Helper()
		if code, saved, absent := send(method, path, body, 409); code != conflict || saved != 0 || !absent {
			t.Fatalf("%s answered %q, saved %d, not saved %v", path, code, saved, absent)
		}
	}

	save := func(id string, revision int64, product inventoryInput) int64 {
		t.Helper()
		product.MutationID, product.BaseRevision = uuid.NewString(), revision
		got, err := f.svc.inventory(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", id, 0, &product)
		if err != nil {
			t.Fatal(err)
		}
		return got.(inventoryRecord).Revision
	}
	riceID, teaID, eggsID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	rice, tea, eggs := sampleProduct(), sampleProduct(), sampleProduct()
	tea.Name, tea.SKU, tea.Currency = "Tea", "Tea-001", "USD"
	piece, tray, carton := uuid.NewString(), uuid.NewString(), uuid.NewString()
	eggs.Name, eggs.SKU, eggs.Unit = "Eggs", "Eggs-001", "carton"
	eggs.Sizes = []inventorySize{{ID: piece, Name: "piece", Factor: 1}, {ID: tray, Name: "tray", Factor: 30}, {ID: carton, Name: "carton", Factor: 180}}
	riceRevision, eggsRevision := save(riceID, 0, rice), save(eggsID, 0, eggs)
	save(teaID, 0, tea)
	sale := func(line stockLine) transactionInput {
		in := validTransaction()
		line.Quantity, line.UnitMinor = 1000, in.AmountMinor
		in.Stock = stockLines{line}
		return in
	}
	arrived, first := "/transactions/"+uuid.NewString(), sale(stockLine{ProductID: riceID})
	send(http.MethodPut, arrived, first, 200)
	edit := sale(stockLine{ProductID: riceID})
	edit.Note = "Paid in cash"
	if err := f.pool.QueryRow(t.Context(), `SELECT revision FROM book_transactions WHERE mutation_id=$1`, first.MutationID).Scan(&edit.BaseRevision); err != nil {
		t.Fatal(err)
	}
	send(http.MethodPut, arrived, edit, 200)

	rice.Archived = true
	save(riceID, riceRevision, rice)
	eggs.Sizes = slices.Clone(eggs.Sizes)
	eggs.Sizes[1].Retired = true
	save(eggsID, eggsRevision, eggs)

	lost(http.MethodPut, "/transactions/"+uuid.NewString(), sale(stockLine{ProductID: riceID}), "transaction_conflict")
	lost(http.MethodPut, "/transactions/"+uuid.NewString(), sale(stockLine{ProductID: eggsID, sizeSnapshot: sizeSnapshot{tray, "tray", 30}}), "transaction_conflict")
	checkout := uuid.NewString()
	lost(http.MethodPost, "/transactions/checkouts/"+checkout, map[string]any{
		"changes": []checkoutChange{checkoutSale(checkout, "USD", teaID), checkoutSale(checkout, "AFN", riceID)},
	}, "transaction_conflict")
	owed := linkedSale(person)
	owed.Bill.Items[0].ProductID = riceID
	owed.Stock = owed.Bill.stock()
	event := billEvent(t, f, owed, EventEntryCreated, owed.Bill.EntryID)
	lost(http.MethodPut, "/transactions/"+uuid.NewString()+"/bill", map[string]any{"transaction": owed, "event": event}, "transaction_conflict")
	lost(http.MethodPut, "/inventory/adjustment/"+uuid.NewString(), map[string]any{
		"base_revision": 0, "mutation_id": uuid.NewString(), "product_id": riceID, "delta_milli": -1000, "note": "Broken", "date": "2026-12-28",
	}, "inventory_conflict")

	// This one did arrive, and somebody changed it since. It is never called lost.
	if code, saved, absent := send(http.MethodPut, arrived, first, 409); code != "transaction_conflict" || saved == 0 || absent {
		t.Fatalf("a sale that arrived answered %q, saved %d, not saved %v", code, saved, absent)
	}
}

// Two counters write hawala 002107 while one of them has no internet. Both
// customers hold a slip with that number.
func TestOfflineHawalaKeepsItsNumber(t *testing.T) {
	f := newM2Fixture(t)
	people := transferContacts(t, f, f.ownerAcct)
	requireAccepted(t, f.pushAs(t, f.ownerAcct, people...), 2)
	router, call := hawalaTestAPI(t, f)
	from, to := *people[0].RelationshipID, *people[1].RelationshipID
	send := func(in PushInput, path string, extra map[string]any, want int) *hawalaRecord {
		t.Helper()
		body := map[string]any{"vault_id": f.vaultID, "device_id": f.anchorDeviceID, "events": in.Events, "hawala": in.hawala}
		if in.hawalaChange != nil {
			body["change"] = in.hawalaChange
		}
		for key, value := range extra {
			body[key] = value
		}
		raw, _ := json.Marshal(body)
		token, err := auth.SignSession(testJWTSecret, f.ownerAcct, f.anchorDeviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Kaata-Hawala", "5")
		req.Header.Set("X-Kaata-Currencies", "1")
		req.Header.Set("X-Kaata-Tab-Group", "1")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s got %d, want %d: %s", path, rec.Code, want, rec.Body)
		}
		var answer PushResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &answer)
		return answer.Hawala
	}
	const path = "/v1/sync/hawala"
	offline := map[string]any{"offline": true}
	first, second := hawalaRequest(t, f, "", ""), hawalaRequest(t, f, from, to)
	send(first, path, nil, 200)
	send(second, path, nil, 409)
	send(second, path, map[string]any{"offline": false}, 409)
	send(second, path, map[string]any{"offline": "yes"}, 400)
	saved := send(second, path, offline, 200)
	if saved == nil || saved.Number != first.hawala.Number || saved.Revision != 2 {
		t.Fatalf("offline hawala %+v", saved)
	}
	// The repeat may come with or without the word, and never posts again.
	for _, extra := range []map[string]any{offline, nil} {
		if again := send(second, path, extra, 200); again == nil || again.Revision != 2 {
			t.Fatalf("repeat %+v", again)
		}
	}
	var entries int
	if err := f.pool.QueryRow(t.Context(), `SELECT COUNT(*) FROM events WHERE event_type='entry_created'`).Scan(&entries); err != nil || entries != 2 {
		t.Fatalf("%d entries, %v", entries, err)
	}
	// Either one can still get a number of its own, but a correction never
	// takes a number that is in use.
	next := *first.hawala
	next.Number = "002108"
	change := hawalaCorrection(t, f, next, 1, "edit")
	send(change, "/v1/sync/hawala-change", offline, 400)
	send(change, "/v1/sync/hawala-change", nil, 200)

	// The history tells the device which change was its own.
	var history struct {
		Records []struct {
			MutationID string `json:"mutation_id"`
		} `json:"records"`
	}
	raw := call(f.ownerAcct, "/v1/vaults/"+f.vaultID+"/hawalas/"+next.ID+"/history", nil, "5", 200)
	if err := json.Unmarshal(raw, &history); err != nil || len(history.Records) != 2 ||
		history.Records[0].MutationID != next.ID || history.Records[1].MutationID != change.hawalaChange.ID {
		t.Fatalf("history %s, %v", raw, err)
	}
}

func TestSavedHawalaIsConfirmedAfterAccessEnds(t *testing.T) {
	f := newM2Fixture(t)
	in := hawalaRequest(t, f, "", "")
	saveTestHawala(t, f, in, 1)
	_, call := hawalaTestAPI(t, f)
	const path = "/v1/sync/hawala"
	// The person who saved it lost the right to record in the meantime.
	role := uuid.NewString()
	for _, query := range []string{
		`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions) VALUES($1::uuid,$2::uuid,'Reader','manager',ARRAY['` + rolepolicy.PersonAdd + `'])`,
		`UPDATE vault_members SET role='manager', custom_role_id=$1::uuid WHERE vault_id=$2::uuid AND account_id='` + f.ownerAcct + `'::uuid`,
	} {
		if _, err := f.pool.Exec(t.Context(), query, role, f.vaultID); err != nil {
			t.Fatal(err)
		}
	}
	if raw := call(f.ownerAcct, path, &in, "5", 200); !bytes.Contains(raw, []byte(in.hawala.ID)) {
		t.Fatalf("own hawala not confirmed: %s", raw)
	}
	other := hawalaRequest(t, f, "", "")
	other.hawala.Number = "9"
	call(f.ownerAcct, path, &other, "5", 403)
}

func TestWebLedgerAnswersOnlyWhenSomethingChanged(t *testing.T) {
	f := newM1Fixture(t)
	rel := seedCreditContact(t, f)
	f.push(t, creditEntry(f, rel, "debt", "700"))
	h := NewHandler(f.svc)
	read := func(etag string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/v1/sync/ledger?vault_id="+f.vaultID, nil)
		token, err := auth.SignSession(testJWTSecret, f.accountID, f.deviceID, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(http.HandlerFunc(h.Ledger)).ServeHTTP(rec, req)
		if rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("a ledger must never be kept by a cache on the way")
		}
		return rec
	}
	first := read("")
	etag := first.Header().Get("ETag")
	if first.Code != 200 || etag == "" || first.Header().Get("Access-Control-Expose-Headers") != "ETag" ||
		first.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("first read %d %v", first.Code, first.Header())
	}
	// Maps have no order in Go. Read often enough to notice.
	for range 5 {
		if same := read(etag); same.Code != http.StatusNotModified || same.Body.Len() != 0 {
			t.Fatalf("unchanged ledger answered %d with %d bytes", same.Code, same.Body.Len())
		}
	}
	f.push(t, creditEntry(f, rel, "debt", "300"))
	changed := read(etag)
	if changed.Code != 200 || changed.Header().Get("ETag") == etag || !bytes.Contains(changed.Body.Bytes(), []byte(`"300"`)) {
		t.Fatalf("changed ledger answered %d", changed.Code)
	}
}
