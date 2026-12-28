package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestInventorySizesAcrossVersions(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	owner, book, device := f.ownerAcct, f.vaultID, f.anchorDeviceID
	setGold(t, f, owner, true)
	viewer := f.seedAccount(t, "stockonly@example.test")
	if _, err := f.pool.Exec(ctx, `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access)
 VALUES ($1,$2,'viewer',$3,NOW(),'view')`, book, viewer, owner); err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/{vault_id}/inventory", h.Inventory)
	router.Get("/{vault_id}/transactions", h.BookTransactions)
	get := func(actor, path string, modern bool, status int) []byte {
		t.Helper()
		req := httptest.NewRequest("GET", "/"+book+"/"+path, nil)
		token, err := auth.SignSession(testJWTSecret, actor, device, "google", "test")
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		if modern {
			req.Header.Set("X-Kaata-Inventory-Units", "1")
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %d: %s", path, w.Code, w.Body)
		}
		return w.Body.Bytes()
	}
	id := uuid.NewString()
	p := sampleProduct()
	p.Unit = "carton"
	p.OpeningMilli = 3000
	saveProduct := func(want error) {
		t.Helper()
		p.MutationID = uuid.NewString()
		raw, _ := json.Marshal(p)
		parsed, valid := parseInventory("product", raw)
		if !valid {
			t.Fatalf("invalid product %s", raw)
		}
		saved, err := f.svc.inventory(ctx, book, owner, device, "product", id, 0, &parsed)
		if !errors.Is(err, want) {
			t.Fatalf("got %v want %v", err, want)
		}
		if err == nil {
			p.BaseRevision = saved.(inventoryRecord).Revision
		}
	}
	saveProduct(nil)
	get(owner, "inventory", false, 200)
	get(owner, "transactions", false, 200)
	get(viewer, "inventory?unit_check=1", true, 403)
	phone := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO installs(install_id,account_id,platform,app_version) VALUES($1,$2,'android','3.1.1')`, phone, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO auth_credentials(install_id,account_id,provider,provider_sub) VALUES($1,$2,'google',$3)`, phone, owner, "test-"+phone); err != nil {
		t.Fatal(err)
	}
	preflight := get(owner, "inventory?unit_check=1", true, 200)
	if !bytes.Contains(preflight, []byte(viewer)) || !bytes.Contains(preflight, []byte("3.1.1")) || bytes.Contains(preflight, []byte(phone)) {
		t.Fatalf("expected version and unknown member, without install identifiers: %s", preflight)
	}
	legacy := validTransaction()
	legacy.Stock = stockLines{{ProductID: id, Quantity: 1000, UnitMinor: 29}}
	if _, err := f.svc.bookTransactions(ctx, book, owner, device, uuid.NewString(), 0, &legacy); err != nil {
		t.Fatal(err)
	}
	piece := inventorySize{ID: uuid.NewString(), Name: "piece", Factor: 1}
	tray := inventorySize{ID: uuid.NewString(), Name: "tray", Factor: 20}
	carton := inventorySize{ID: uuid.NewString(), Name: "carton", Factor: 180}
	p.Sizes = []inventorySize{piece, tray, carton}
	// Whoever manages the goods can add sizes, but not the first in the book.
	manager := f.seedAccount(t, "goods@example.test")
	setGold(t, f, manager, true)
	if _, err := f.pool.Exec(ctx, `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access)
 VALUES ($1,$2,'editor',$3,NOW(),'manage')`, book, manager, owner); err != nil {
		t.Fatal(err)
	}
	managerSaves := func(want error) {
		t.Helper()
		q := sampleProduct()
		q.SKU, q.Unit, q.MutationID = "", "carton", uuid.NewString()
		q.Sizes = []inventorySize{{ID: uuid.NewString(), Name: "piece", Factor: 1}, {ID: uuid.NewString(), Name: "carton", Factor: 12}}
		raw, _ := json.Marshal(q)
		parsed, valid := parseInventory("product", raw)
		if !valid {
			t.Fatalf("invalid product %s", raw)
		}
		if _, err := f.svc.inventory(ctx, book, manager, device, "product", uuid.NewString(), 0, &parsed); !errors.Is(err, want) {
			t.Fatalf("manager: got %v want %v", err, want)
		}
	}
	managerSaves(errInventoryConflict)
	saveProduct(nil)
	managerSaves(nil)
	for _, r := range []struct{ path, code string }{{"inventory", "inventory_forbidden"}, {"transactions", "visibility_restricted"}} {
		if !bytes.Contains(get(owner, r.path, false, 403), []byte(r.code)) {
			t.Fatal("old phone did not get access denial")
		}
		get(owner, r.path, true, 200)
	}
	stale := validTransaction()
	stale.Stock = legacy.Stock
	staleCtx := unitsContext(httptest.NewRequestWithContext(ctx, "PUT", "/", nil))
	if _, err := f.svc.bookTransactions(staleCtx, book, owner, device, uuid.NewString(), 0, &stale); !errors.Is(err, errLegacyUnitsWrite) {
		t.Fatalf("old phone writing between pull and upgrade must retry: %v", err)
	}
	p.Sizes[1].Factor = 30
	saveProduct(nil)
	p.Sizes[2].Factor = 150
	saveProduct(errInventoryConflict)
	p.Sizes[2] = carton
	cost := int64(10001)
	makeSale := func() transactionInput {
		sale := validTransaction()
		sale.AmountMinor = 33
		sale.Stock = stockLines{
			{ProductID: id, Quantity: 1000, UnitMinor: 30, UnitCostMinor: &cost, CostFactor: 180, sizeSnapshot: sizeSnapshot{tray.ID, "tray", 30}},
			{ProductID: id, Quantity: 3000, UnitMinor: 1, UnitCostMinor: &cost, CostFactor: 180, sizeSnapshot: sizeSnapshot{piece.ID, "piece", 1}}}
		sale.Bill = &transactionBill{PaidMinor: 33}
		for _, l := range sale.Stock {
			sale.Bill.Items = append(sale.Bill.Items, billItem{Name: "Eggs", ProductID: id, Quantity: l.Quantity, UnitMinor: l.UnitMinor, sizeSnapshot: l.sizeSnapshot})
		}
		raw, _ := json.Marshal(sale)
		parsed, ok := parseTransaction(raw)
		if !ok {
			t.Fatalf("invalid mixed bill %s", raw)
		}
		return parsed
	}
	// Two offline queues flush independently and retry the same mutations.
	done := make(chan error, 2)
	for range 2 {
		sale := makeSale()
		go func() {
			saleID := uuid.NewString()
			for range 2 {
				if _, err := f.svc.bookTransactions(ctx, book, owner, device, saleID, 0, &sale); err != nil {
					done <- err
					return
				}
			}
			done <- nil
		}()
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	raw := get(viewer, "inventory", true, 200)
	var page map[string]json.RawMessage
	var net map[string]int64
	if json.Unmarshal(raw, &page) != nil || json.Unmarshal(page["transaction_stock_milli"], &net) != nil || net[id] != -246000 || bytes.Contains(raw, []byte("unit_cost_minor")) {
		t.Fatalf("wrong private totals %s", raw)
	}
	raw = get(owner, "transactions", true, 200)
	if !bytes.Contains(raw, []byte(`"cost_factor":180`)) || !bytes.Contains(raw, []byte(tray.ID)) {
		t.Fatalf("lost snapshots %s", raw)
	}
	bad := makeSale()
	bad.Stock[0].CostFactor = 1
	if _, err := f.svc.bookTransactions(ctx, book, owner, device, uuid.NewString(), 0, &bad); !errors.Is(err, errInventoryConflict) {
		t.Fatalf("forged divisor %v", err)
	}
	p.Sizes[1].Factor = 20
	saveProduct(errInventoryConflict)
	p.Sizes = []inventorySize{piece, carton}
	saveProduct(errInventoryConflict)
	tray.Factor = 30
	tray.Retired = true
	p.Sizes = []inventorySize{piece, {ID: uuid.NewString(), Name: "tray", Factor: 20}, carton, tray}
	saveProduct(nil)
	rejected := makeSale()
	if _, err := f.svc.bookTransactions(ctx, book, owner, device, uuid.NewString(), 0, &rejected); !errors.Is(err, errInventoryConflict) {
		t.Fatalf("retired size %v", err)
	}
	adjustment := inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{Date: "2026-01-01", inventoryAdjustment: &inventoryAdjustment{ProductID: id, DeltaMilli: 3000, Note: "Found", sizeSnapshot: sizeSnapshot{piece.ID, piece.Name, 1}}}}
	adj := uuid.NewString()
	saved, err := f.svc.inventory(ctx, book, owner, device, "adjustment", adj, 0, &adjustment)
	if err != nil {
		t.Fatal(err)
	}
	reversal, err := f.svc.undoInventoryAdjustment(ctx, book, owner, device, adj, adjustmentUndoInput{ExpectedRevision: saved.(inventoryRecord).Revision, MutationID: uuid.NewString()})
	if err != nil || reversal.DeltaMilli != -3000 || reversal.SizeID != piece.ID {
		t.Fatalf("reversal %+v: %v", reversal, err)
	}
}
