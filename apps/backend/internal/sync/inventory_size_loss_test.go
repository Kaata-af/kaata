package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

// The website of 28 December could not show sizes. It sent a purchase of two
// trays back as "2", and two of the original unit are two cartons. Such a page
// stays open for days, and its unsent work even longer.
func TestSavingAgainNeverLosesASize(t *testing.T) {
	f := newM2Fixture(t)
	ctx, book, owner := t.Context(), f.vaultID, f.ownerAcct
	setGold(t, f, owner, true)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/{vault_id}/inventory", h.Inventory)
	router.Put("/{vault_id}/inventory/{kind}/{id}", h.Inventory)
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	token, err := auth.SignSession(testJWTSecret, owner, f.anchorDeviceID, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	// A page of today, unless the test asks for another client.
	send := func(method, path string, body any, client ...string) *httptest.ResponseRecorder {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/"+book+"/"+path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		units, origin := "2", "https://kaata.af"
		if len(client) == 2 {
			units, origin = client[0], client[1]
		}
		req.Header.Set("X-Kaata-Inventory-Units", units)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	type fields = map[string]any
	saved := func(w *httptest.ResponseRecorder) int64 {
		t.Helper()
		var row struct{ Revision int64 }
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &row) != nil {
			t.Fatalf("not saved, %d: %s", w.Code, w.Body)
		}
		return row.Revision
	}
	refused := func(what, code string, w *httptest.ResponseRecorder) {
		t.Helper()
		var answer struct {
			Code   string `json:"error_code"`
			Reason string `json:"reason"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &answer)
		if w.Code != http.StatusConflict || answer.Code != code || answer.Reason != "size_conflict" {
			t.Errorf("%s: got %d %s", what, w.Code, w.Body)
		}
	}

	eggs := uuid.NewString()
	piece, tray, carton := uuid.NewString(), uuid.NewString(), uuid.NewString()
	sizes := []fields{
		{"id": piece, "name": "piece", "factor": 1},
		{"id": tray, "name": "tray", "factor": 30},
		{"id": carton, "name": "carton", "factor": 180},
	}
	product := func(base int64, with []fields) fields {
		body := fields{"base_revision": base, "mutation_id": uuid.NewString(), "name": "Eggs", "sku": "", "unit": "carton",
			"category": "", "currency": "AFN", "price_minor": 180000, "cost_minor": 162000, "opening_milli": 0,
			"low_milli": 0, "archived": false}
		if with != nil {
			body["sizes"] = with
		}
		return body
	}
	first := saved(send("PUT", "inventory/product/"+eggs, product(0, sizes)))
	line := func(milli int64, size string) fields {
		out := fields{"product_id": eggs, "qty_milli": milli, "unit_minor": 27000}
		for _, s := range sizes {
			if s["id"] == size {
				out["size_id"], out["size"], out["size_factor"] = s["id"], s["name"], s["factor"]
			}
		}
		return out
	}
	entry := func(kind string, base int64, note string, stock ...fields) fields {
		return fields{"base_revision": base, "mutation_id": uuid.NewString(), "kind": kind, "amount_minor": 54000,
			"currency": "AFN", "date": "2026-12-28", "category": "", "note": note, "deleted": false, "stock": append([]fields{}, stock...)}
	}
	pieces := func() int64 {
		t.Helper()
		var net int64
		if err := f.pool.QueryRow(ctx, `SELECT COALESCE(SUM(net),0)::bigint FROM inventory_transaction_totals($1) WHERE product=$2`,
			book, eggs).Scan(&net); err != nil {
			t.Fatal(err)
		}
		return net / 1000
	}

	bought := "transactions/" + uuid.NewString()
	base := saved(send("PUT", bought, entry("purchase", 0, "", line(2000, tray))))
	if got := pieces(); got != 60 {
		t.Fatalf("two trays are %d pieces", got)
	}
	old := entry("purchase", base, "From the market", line(2000, ""))
	refused("a purchase of two trays, only its note changed", "transaction_conflict", send("PUT", bought, old))
	if got := pieces(); got != 60 {
		t.Errorf("the note made %d pieces of 60", got)
	}
	refused("the same work again", "transaction_conflict", send("PUT", bought, old))
	refused("two trays became three", "transaction_conflict",
		send("PUT", bought, entry("purchase", base, "", line(3000, ""))))
	refused("the purchase became a sale", "transaction_conflict",
		send("PUT", bought, entry("sale", base, "", line(2000, ""))))
	gone := entry("purchase", base, "", line(2000, ""))
	gone["deleted"] = true
	refused("the purchase was deleted", "transaction_conflict", send("PUT", bought, gone))

	// Whoever knows sizes can still do all of this.
	base = saved(send("PUT", bought, entry("purchase", base, "From the market", line(2000, tray))))
	base = saved(send("PUT", bought, entry("purchase", base, "", line(1000, carton), line(3000, piece))))
	if got := pieces(); got != 183 {
		t.Errorf("one carton and three pieces are %d pieces", got)
	}
	refused("one of two sizes got lost", "transaction_conflict",
		send("PUT", bought, entry("purchase", base, "", line(1000, carton), line(3000, ""))))
	base = saved(send("PUT", bought, entry("purchase", base, "")))
	// A line from before the sizes counts in the original unit, and may stay so.
	base = saved(send("PUT", bought, entry("purchase", base, "", line(2000, ""))))
	base = saved(send("PUT", bought, entry("purchase", base, "", line(3000, ""), line(1000, tray))))
	base = saved(send("PUT", bought, entry("purchase", base, "", line(4000, ""))))
	saved(send("PUT", bought, entry("purchase", base, "", line(2000, tray))))

	// The products of a tally.
	tally := uuid.NewString()
	raw, _ := json.Marshal(fields{"entry_id": tally, "relationship_id": uuid.NewString(), "type": "debt", "amount_afn": 540, "occurred_at_ms": 1})
	if _, err := f.pool.Exec(ctx, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,payload,server_seq)
 VALUES($1,$2,1,0,$3,$3,$4,$5,$6,$7::jsonb,1)`, uuid.NewString(), book, f.anchorDeviceID, owner, EventEntryCreated, tally, raw); err != nil {
		t.Fatal(err)
	}
	link := func(base int64, date string, stock ...fields) fields {
		return fields{"base_revision": base, "mutation_id": uuid.NewString(), "direction": "out", "date": date,
			"voided": false, "stock": append([]fields{}, stock...)}
	}
	path := "inventory/private/" + tally
	linked := saved(send("PUT", path, link(0, "2026-12-28", line(2000, tray))))
	refused("a tally with two trays, only its day changed", "inventory_conflict",
		send("PUT", path, link(linked, "2026-12-27", line(2000, ""))))
	saved(send("PUT", path, link(linked, "2026-12-27", line(2000, tray))))

	// A form that doesn't know the sizes of a product must not take them away.
	refused("an edited product without its sizes", "inventory_conflict",
		send("PUT", "inventory/product/"+eggs, product(first, nil)))
	saved(send("PUT", "inventory/product/"+eggs, product(first, sizes)))

	// What each client may do in a book with sizes. A page of today sent "1" and
	// is treated like an old phone, and with 426 it offers to reload. Its unsent
	// work waits, so nothing is lost.
	const website = "https://kaata.af"
	for _, client := range []struct {
		units, origin string
		read, write   int
	}{
		{"2", website, http.StatusOK, http.StatusOK},
		{"1", "", http.StatusOK, http.StatusOK},
		{"1", website, http.StatusForbidden, http.StatusUpgradeRequired},
		{"", website, http.StatusForbidden, http.StatusUpgradeRequired},
		{"", "", http.StatusForbidden, http.StatusServiceUnavailable},
	} {
		if w := send("GET", "inventory", nil, client.units, client.origin); w.Code != client.read {
			t.Errorf("client %+v reads: %d %s", client, w.Code, w.Body)
		}
		w := send("PUT", "transactions/"+uuid.NewString(), entry("sale", 0, "", line(1000, tray)), client.units, client.origin)
		if w.Code != client.write || (w.Code != http.StatusOK && !strings.Contains(w.Body.String(), "inventory_upgrade_required")) {
			t.Errorf("client %+v writes: %d %s", client, w.Code, w.Body)
		}
	}
}

func TestBillNeverLosesASize(t *testing.T) {
	f := newM2Fixture(t)
	setGold(t, f, f.ownerAcct, true)
	eggs, tray := uuid.NewString(), uuid.NewString()
	product := sampleProduct()
	product.Unit, product.OpeningMilli = "carton", 0
	product.Sizes = []inventorySize{{ID: uuid.NewString(), Name: "piece", Factor: 1}, {ID: tray, Name: "tray", Factor: 30},
		{ID: uuid.NewString(), Name: "carton", Factor: 180}}
	if _, err := f.svc.inventory(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", eggs, 0, &product); err != nil {
		t.Fatal(err)
	}
	// Two trays, with or without their size.
	sale := func(size sizeSnapshot) transactionInput {
		in := billSale()
		in.MutationID = uuid.NewString()
		in.Bill = &transactionBill{PaidMinor: 54000, Items: []billItem{
			{ProductID: eggs, Name: "Eggs", Quantity: 2000, UnitMinor: 27000, sizeSnapshot: size}}}
		in.AmountMinor = 54000
		in.Stock = in.Bill.stock()
		return in
	}
	sized := sizeSnapshot{SizeID: tray, Size: "tray", SizeFactor: 30}
	put := func(id string, in transactionInput, want error) bookTransaction {
		t.Helper()
		raw, _ := json.Marshal(in)
		parsed, ok := parseTransaction(raw)
		if !ok {
			t.Fatalf("invalid bill %s", raw)
		}
		got, err := f.svc.bookTransactions(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, id, 0, &parsed)
		if !errors.Is(err, want) {
			t.Fatalf("expected %v, got %v", want, err)
		}
		if err != nil {
			return bookTransaction{}
		}
		return got.(bookTransaction)
	}
	id := uuid.NewString()
	bill := put(id, sale(sized), nil)

	edit := sale(sizeSnapshot{})
	edit.BaseRevision, edit.Note = bill.Revision, "Paid in cash"
	put(id, edit, errInventorySizeLost)
	copied := sale(sizeSnapshot{})
	copied.Replacement = &billReplacementSource{ID: id, Revision: bill.Revision, MutationID: bill.MutationID}
	put(uuid.NewString(), copied, errInventorySizeLost)

	edit = sale(sized)
	edit.BaseRevision, edit.Note = bill.Revision, "Paid in cash"
	bill = put(id, edit, nil)
	copied = sale(sized)
	copied.Replacement = &billReplacementSource{ID: id, Revision: bill.Revision, MutationID: bill.MutationID}
	put(uuid.NewString(), copied, nil)
}
