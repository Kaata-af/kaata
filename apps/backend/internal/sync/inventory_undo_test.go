package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestUndoInventoryAdjustment(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	owner, book, device := f.ownerAcct, f.vaultID, f.anchorDeviceID
	setGold(t, f, owner, true)
	viewer := f.seedAccount(t, "undo-stock-viewer@example.test")
	_, err := f.pool.Exec(ctx, `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access)
	 VALUES($1,$2,'viewer',$3,NOW(),'view')`, book, viewer, owner)
	if err != nil {
		t.Fatal(err)
	}
	write := func(kind, id string, input inventoryInput) inventoryRecord {
		t.Helper()
		record, err := f.svc.inventory(ctx, book, owner, device, kind, id, 0, &input)
		if err != nil {
			t.Fatal(err)
		}
		return record.(inventoryRecord)
	}
	item := uuid.NewString()
	product := sampleProduct()
	product.OpeningMilli = 1000
	write("product", item, product)
	adjust := func(delta int64, date string) inventoryRecord {
		return write("adjustment", uuid.NewString(), inventoryInput{
			MutationID: uuid.NewString(), inventoryFields: inventoryFields{
				inventoryAdjustment: &inventoryAdjustment{ProductID: item, DeltaMilli: delta, Note: "Stock count"},
				Date:                date,
			},
		})
	}
	original := adjust(500, "2026-04-10")
	input := adjustmentUndoInput{ExpectedRevision: original.Revision, MutationID: uuid.NewString()}
	if _, err := f.svc.undoInventoryAdjustment(ctx, book, viewer, device, original.ID, input); !errors.Is(err, errInventoryDenied) {
		t.Fatalf("viewer may not reverse stock: %v", err)
	}
	if _, err := f.svc.undoInventoryAdjustment(ctx, book, owner, device, item, input); !errors.Is(err, errNotAdjustment) {
		t.Fatalf("product is not an adjustment: %v", err)
	}
	if _, err := f.svc.undoInventoryAdjustment(ctx, book, owner, device, original.ID, adjustmentUndoInput{
		ExpectedRevision: original.Revision + 1, MutationID: input.MutationID,
	}); !errors.Is(err, errInventoryConflict) {
		t.Fatalf("revision guard: %v", err)
	}

	// The earlier sale used some of the counted stock. A later receipt
	// restores today's quantity but cannot hide the short day from undo.
	saleID := uuid.NewString()
	sale := validTransaction()
	sale.Date = "2026-04-11"
	sale.Stock = stockLines{{ProductID: item, UnitMinor: 50, Quantity: 1250}}
	written, err := f.svc.bookTransactions(ctx, book, owner, device, saleID, 0, &sale)
	if err != nil {
		t.Fatal(err)
	}
	adjust(3000, "2026-04-12")
	if _, err := f.svc.undoInventoryAdjustment(ctx, book, owner, device, original.ID, input); !errors.Is(err, errUndoNegativeStock) {
		t.Fatalf("negative closing stock should refuse: %v", err)
	}
	sale.BaseRevision = written.(bookTransaction).Revision
	sale.MutationID = uuid.NewString()
	sale.Deleted = true
	if _, err := f.svc.bookTransactions(ctx, book, owner, device, saleID, 0, &sale); err != nil {
		t.Fatal(err)
	}

	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	handler := NewHandler(f.svc)
	router.Put("/{vault_id}/inventory/adjustment/{id}/undo", handler.UndoInventoryAdjustment)
	router.Get("/{vault_id}/inventory", handler.Inventory)
	token, err := auth.SignSession(testJWTSecret, owner, device, "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, path string, body any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/"+book+"/inventory"+path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		result := httptest.NewRecorder()
		router.ServeHTTP(result, req)
		return result
	}
	path := "/adjustment/" + original.ID + "/undo"
	if body := request(http.MethodPut, path, map[string]any{
		"expected_revision": original.Revision, "mutation_id": input.MutationID, "delta_milli": 1,
	}); body.Code != 400 {
		t.Fatalf("the client may not supply a delta: %d %s", body.Code, body.Body.String())
	}
	// Concurrent attempts with separate mutation IDs cannot both compensate.
	responses := make(chan *httptest.ResponseRecorder, 2)
	go func() { responses <- request(http.MethodPut, path, input) }()
	go func() {
		responses <- request(http.MethodPut, path, adjustmentUndoInput{
			ExpectedRevision: original.Revision, MutationID: uuid.NewString(),
		})
	}()
	first, second := <-responses, <-responses
	if first.Code != 200 {
		first, second = second, first
	}
	if first.Code != 200 || second.Code != 409 {
		t.Fatalf("concurrent undo outcomes: %d %s / %d %s", first.Code, first.Body, second.Code, second.Body)
	}
	var saved struct {
		ID                 string `json:"id"`
		Revision           int64  `json:"revision"`
		MutationID         string `json:"mutation_id"`
		UndoesAdjustmentID string `json:"undoes_adjustment_id"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &saved); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(first.Body.Bytes(), []byte(`"delta_milli":-500`)) ||
		!bytes.Contains(first.Body.Bytes(), []byte(`"date":"2026-04-10"`)) ||
		saved.UndoesAdjustmentID != original.ID ||
		!bytes.Contains(second.Body.Bytes(), []byte(`"reversal_id":"`+saved.ID+`"`)) {
		t.Fatalf("invalid reversal receipt: %s / %s", first.Body, second.Body)
	}
	retry := request(http.MethodPut, path, adjustmentUndoInput{
		ExpectedRevision: original.Revision, MutationID: saved.MutationID,
	})
	if retry.Code != 200 || retry.Body.String() != first.Body.String() {
		t.Fatalf("lost response retry: %d %s", retry.Code, retry.Body)
	}
	if undoOfUndo := request(http.MethodPut, "/adjustment/"+saved.ID+"/undo", adjustmentUndoInput{
		ExpectedRevision: saved.Revision, MutationID: uuid.NewString(),
	}); undoOfUndo.Code != 409 || !bytes.Contains(undoOfUndo.Body.Bytes(), []byte("is_adjustment_undo")) {
		t.Fatalf("undo of undo: %d %s", undoOfUndo.Code, undoOfUndo.Body)
	}
	pulled := request(http.MethodGet, "", nil)
	if pulled.Code != 200 || !bytes.Contains(pulled.Body.Bytes(), []byte(`"supports_adjustment_undo":true`)) ||
		!bytes.Contains(pulled.Body.Bytes(), []byte(`"undoes_adjustment_id":"`+original.ID+`"`)) {
		t.Fatalf("inventory pull must expose the reversal: %d %s", pulled.Code, pulled.Body)
	}
	// A client whose legacy feed advanced past the link can try a new mutation.
	if late := request(http.MethodPut, path, adjustmentUndoInput{
		ExpectedRevision: original.Revision, MutationID: uuid.NewString(),
	}); late.Code != 409 || !bytes.Contains(late.Body.Bytes(), []byte(`"error_code":"adjustment_already_undone"`)) ||
		!bytes.Contains(late.Body.Bytes(), []byte(`"reversal_id":"`+saved.ID+`"`)) {
		t.Fatalf("late second undo: %d %s", late.Code, late.Body)
	}
	var quantity int64
	if err := f.pool.QueryRow(ctx, `SELECT SUM((data->>'delta_milli')::bigint) FROM inventory_records
	 WHERE vault_id=$1 AND kind='adjustment' AND (id=$2 OR id IN (
	   SELECT reversal_id FROM inventory_adjustment_undos WHERE vault_id=$1 AND original_id=$2
	 ))`, book, original.ID).Scan(&quantity); err != nil || quantity != 0 {
		t.Fatalf("compensated stock: %d %v", quantity, err)
	}
}
