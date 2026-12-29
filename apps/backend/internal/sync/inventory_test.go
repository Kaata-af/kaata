package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
)

func sampleProduct() inventoryInput {
	return inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{
		inventoryProduct: &inventoryProduct{Name: "Rice", SKU: "Rice-001", Category: "Groceries", Unit: "kg", Currency: "AFN",
			PriceMinor: 15000, CostMinor: 9125, OpeningMilli: 12500, LowMilli: 3000},
	}}
}

func TestInventoryTallyLinksAndLegacyReversals(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, owner := f.vaultID, f.ownerAcct
	clerk, peer := f.seedAccount(t, "inventory-clerk@example.test"), f.seedAccount(t, "inventory-peer@example.test")
	for _, account := range []string{owner, clerk, peer} {
		setGold(t, f, account, true)
	}
	peerBook, productID, private, shared, tab, rel := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Peer','AFN')`, peerBook, peer)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access)
	 VALUES($1,$2,'owner',$2,NOW(),'hidden'),($3,$4,'clerk',$5,NOW(),'use')`, peerBook, peer, book, clerk, owner)
	event := func(seq int64, kind string, fields map[string]any) {
		t.Helper()
		raw, _ := json.Marshal(fields)
		exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,relationship_id,payload,server_seq)
    VALUES($1,$2,$3,0,$4,$4,$5,$6,$7,$8,$9::jsonb,$3)`, uuid.NewString(), book, seq, f.anchorDeviceID, clerk, kind, private, rel, raw)
	}
	write := func(vault, actor, kind, id string, in inventoryInput, want error) inventoryRecord {
		t.Helper()
		out, err := f.svc.inventory(ctx, vault, actor, f.anchorDeviceID, kind, id, 0, &in)
		if !errors.Is(err, want) {
			t.Fatalf("%s write error %v want %v", kind, err, want)
		}
		if err != nil {
			return inventoryRecord{}
		}
		return out.(inventoryRecord)
	}
	read := func(vault, actor string, after int64) []inventoryRecord {
		t.Helper()
		out, err := f.svc.inventory(ctx, vault, actor, f.anchorDeviceID, "", "", after, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(inventoryPage).Records
	}
	write(book, owner, "product", productID, sampleProduct(), nil)
	link := inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{Date: "2026-12-16",
		inventoryTally: &inventoryTally{Direction: "out", Stock: stockLines{{ProductID: productID, Quantity: 1000, UnitMinor: 15000}}}}}
	write(book, clerk, "private", private, link, errInventoryParentMissing)
	event(1, EventEntryCreated, map[string]any{"entry_id": private, "relationship_id": rel, "type": "debt", "amount_afn": 150, "occurred_at_ms": 1})
	link.Direction = "in"
	write(book, clerk, "private", private, link, errInventoryConflict)
	link.Direction = "out"
	for range 2 {
		result := write(book, clerk, "private", private, link, nil)
		if result.Revision != 2 {
			t.Fatalf("duplicate movement %v", result)
		}
	}
	link.BaseRevision = 2
	link.MutationID = uuid.NewString()
	link.Stock[0].Quantity = 1500
	write(book, clerk, "private", private, link, errInventoryDenied)
	write(book, owner, "private", private, link, nil)
	event(2, EventEntryAmended, map[string]any{"changes": map[string]any{"type": "payment"}})
	updated := read(book, clerk, 3)
	if len(updated) != 1 || updated[0].Direction != "in" || updated[0].Voided || updated[0].Stock[0].Quantity != 1500 {
		t.Fatalf("direction change not applied %+v", updated)
	}
	event(3, EventEntryDeleted, map[string]any{})
	write(book, owner, "private", private, link, errInventoryConflict)
	drop := read(book, owner, 4)
	if len(drop) != 1 || !drop[0].Voided || drop[0].ID != private {
		t.Fatalf("private deletion not applied %+v", drop)
	}

	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	for _, p := range []struct{ role, vault, account string }{{"a", book, owner}, {"b", peerBook, peer}} {
		exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
 VALUES($1,$2,$3,$4,$5,$6,NOW(),1,nextval('tab_party_history_order_seq'))`, tab, p.role, uuid.NewString(), p.account, p.vault, uuid.NewString())
	}
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,author_account_id,author_evidence_account_id)
  VALUES($1,$2,1,1,'a','b_to_a',15000,1,'pending',$3,$3)`, shared, tab, owner)
	link.BaseRevision = 0
	link.MutationID = uuid.NewString()
	write(peerBook, peer, "shared", shared, link, errInventoryDenied)
	write(book, owner, "shared", shared, link, errInventoryConflict)
	link.Direction = "in"
	write(book, clerk, "shared", shared, link, errInventoryDenied)
	saved := write(book, owner, "shared", shared, link, nil)
	// Its answer was lost, and the account was closed before the repeat.
	exec(`UPDATE tabs SET closed_at=NOW() WHERE id=$1`, tab)
	if again := write(book, owner, "shared", shared, link, nil); again.Revision != saved.Revision {
		t.Fatalf("a repeat became revision %d, not %d", again.Revision, saved.Revision)
	}
	late := link
	late.BaseRevision, late.MutationID = saved.Revision, uuid.NewString()
	write(book, owner, "shared", shared, late, errInventoryConflict)
	exec(`UPDATE tabs SET closed_at=NULL WHERE id=$1`, tab)
	if got := read(peerBook, peer, 0); len(got) != 0 {
		t.Fatalf("peer saw inventory %+v", got)
	}
	void := uuid.NewString()
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status,kind,voids_entry_id)
 VALUES($1,$2,2,2,'a','a_to_b',15000,2,'accepted','void',$3)`, void, tab, shared)
	exec(`UPDATE tab_entries SET voided_by_entry_id=$2 WHERE id=$1`, shared, void)
	write(book, owner, "shared", shared, link, errInventoryConflict)
	restored := read(book, clerk, saved.Revision)
	if len(restored) != 1 || restored[0].Kind != "shared" || !restored[0].Voided || restored[0].ID != shared {
		t.Fatalf("shared void missed %+v", restored)
	}
}

// Correcting the type of a tally turns its products around in a new revision.
// Whoever changes the products as well only knows the revision before it.
func TestInventoryProductsChangeWithTheTypeOfTheirTally(t *testing.T) {
	f := newM2Fixture(t)
	ctx, book, owner := t.Context(), f.vaultID, f.ownerAcct
	setGold(t, f, owner, true)
	entry, product, rel := uuid.NewString(), uuid.NewString(), uuid.NewString()
	var seq int64
	event := func(kind string, fields map[string]any) {
		t.Helper()
		seq++
		raw, _ := json.Marshal(fields)
		if _, err := f.pool.Exec(ctx, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,relationship_id,payload,server_seq)
			VALUES($1,$2,$3,0,$4,$4,$5,$6,$7,$8,$9::jsonb,$3)`, uuid.NewString(), book, seq, f.anchorDeviceID, owner, kind, entry, rel, raw); err != nil {
			t.Fatal(err)
		}
	}
	turn := func(kind string) { event(EventEntryAmended, map[string]any{"changes": map[string]any{"type": kind}}) }
	write := func(kind, id string, in inventoryInput, want error) int64 {
		t.Helper()
		out, err := f.svc.inventory(ctx, book, owner, f.anchorDeviceID, kind, id, 0, &in)
		if !errors.Is(err, want) {
			t.Fatalf("%s write error %v want %v", kind, err, want)
		}
		if err != nil {
			return 0
		}
		return out.(inventoryRecord).Revision
	}
	link := func(direction string, base, quantity int64) inventoryInput {
		return inventoryInput{BaseRevision: base, MutationID: uuid.NewString(), inventoryFields: inventoryFields{Date: "2026-12-16",
			inventoryTally: &inventoryTally{Direction: direction, Stock: stockLines{{ProductID: product, Quantity: quantity, UnitMinor: 15000}}}}}
	}
	write("product", product, sampleProduct(), nil)
	event(EventEntryCreated, map[string]any{"entry_id": entry, "relationship_id": rel, "type": "debt", "amount_afn": 150, "occurred_at_ms": 1})
	first := write("private", entry, link("out", 0, 1000), nil)
	turn("payment")
	write("private", entry, link("out", first, 2000), errInventoryConflict)
	change := link("in", first, 2000)
	second := write("private", entry, change, nil)
	if again := write("private", entry, change, nil); again != second {
		t.Fatalf("a repeat became revision %d, not %d", again, second)
	}
	// Twice around, and the link looks as it did at first.
	turn("debt")
	turn("payment")
	third := write("private", entry, link("in", second, 3000), nil)
	// Somebody else changed the products as well.
	turn("debt")
	write("private", entry, link("out", second, 4000), errInventoryConflict)
	event(EventEntryDeleted, map[string]any{})
	write("private", entry, link("out", third, 4000), errInventoryConflict)
	var current int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM inventory_records WHERE id=$1 AND is_current`, entry).Scan(&current); err != nil || current != 1 {
		t.Fatalf("%d current links, %v", current, err)
	}
}

func TestInventoryWire(t *testing.T) {
	product := sampleProduct()
	item := uuid.NewString()
	valid := []struct {
		kind string
		in   inventoryInput
	}{
		{"product", product},
		{"adjustment", inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{
			inventoryAdjustment: &inventoryAdjustment{ProductID: item, DeltaMilli: -1, Note: "Spillage"}, Date: "2024-02-29"}}},
		{"private", inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{
			inventoryTally: &inventoryTally{Direction: "out", Stock: stockLines{{ProductID: item, Quantity: 1, UnitMinor: 999999999999}}}, Date: "2025-12-31"}}},
		{"shared", inventoryInput{BaseRevision: 1, MutationID: uuid.NewString(), inventoryFields: inventoryFields{
			inventoryTally: &inventoryTally{Direction: "in", Stock: stockLines{}}, Date: "9999-12-31"}}},
	}
	for _, test := range valid {
		raw, _ := json.Marshal(test.in)
		got, ok := parseInventory(test.kind, raw)
		wire, _ := json.Marshal(got)
		if !ok || !bytes.Equal(raw, wire) {
			t.Fatalf("invalid %s round trip: %s => %s", test.kind, raw, wire)
		}
		if _, ok := parseInventory(test.kind, append(raw, '0')); ok {
			t.Fatal("accepted trailing bytes")
		}
	}
	for _, test := range []struct {
		variant int
		key     string
		value   any
	}{
		{0, "name", " "}, {0, "sku", strings.Repeat("x", 51)}, {0, "unit", nil},
		{0, "opening_milli", -1}, {0, "low_milli", 1000000000}, {0, "price_minor", 0.5}, {0, "cost_minor", 1000000000000},
		{0, "currency", "usd"}, {0, "archived", 1}, {0, "account_id", uuid.NewString()}, {0, "base_revision", -1},
		{1, "delta_milli", 0}, {1, "delta_milli", -1000000000}, {1, "note", "  "}, {1, "date", "2025-02-29"}, {1, "base_revision", 1},
		{2, "direction", "gave"}, {2, "voided", true}, {2, "stock", stockLines{}}, {2, "date", "1899-12-31"},
		{2, "stock", stockLines{{ProductID: item, Quantity: 1, UnitMinor: 1}, {ProductID: item, Quantity: 2, UnitMinor: 1}}},
		{2, "stock", stockLines{{ProductID: item, Quantity: 0, UnitMinor: 1}}},
		{2, "stock", stockLines{{ProductID: item, Quantity: 1, UnitMinor: -1}}},
		{2, "stock", stockLines{{ProductID: item, Quantity: 1000000000, UnitMinor: 1}}},
		{2, "stock", []any{map[string]any{"product_id": item, "qty_milli": 1}}},
		{3, "stock", nil}, {3, "mutation_id", "bad"},
	} {
		example := valid[test.variant]
		raw, _ := json.Marshal(example.in)
		var fields map[string]any
		_ = json.Unmarshal(raw, &fields)
		fields[test.key] = test.value
		raw, _ = json.Marshal(fields)
		if _, ok := parseInventory(example.kind, raw); ok {
			t.Errorf("accepted malformed %s %s", example.kind, raw)
		}
	}

	sale := validTransaction()
	for i := 0; i < 50; i++ {
		sale.Stock = append(sale.Stock, stockLine{ProductID: uuid.NewString(), Quantity: 1})
	}
	raw, _ := json.Marshal(sale)
	if got, ok := parseTransaction(raw); !ok || !slices.Equal(got.Stock, sale.Stock) {
		t.Fatal("valid sale lines rejected")
	}
	if _, ok := parseTransaction(bytes.Replace(raw, []byte(`"qty_milli":1`), []byte(`"qty_milli":2,"qty_milli":1`), 1)); ok {
		t.Fatal("accepted duplicate quantity")
	}
	sale.Stock = append(sale.Stock, stockLine{ProductID: uuid.NewString(), Quantity: 1})
	raw, _ = json.Marshal(sale)
	if _, ok := parseTransaction(raw); ok {
		t.Fatal("accepted too many lines")
	}
	sale.Stock = sale.Stock[:1]
	sale.Kind = "expense"
	raw, _ = json.Marshal(sale)
	if _, ok := parseTransaction(raw); ok {
		t.Fatal("an expense must not consume stock")
	}
}

func TestInventoryWorkspaceGrantScopesOperations(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, owner := f.vaultID, f.ownerAcct
	editor := f.seedAccount(t, "stock-editor@example.test")
	clerk := f.seedAccount(t, "stock-clerk@example.test")
	device, product := uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
 VALUES($1,$2,'editor',$4,NOW()),($1,$3,'clerk',$4,NOW())`, book, editor, clerk, owner)
	grant := func(account, value string) {
		exec("UPDATE vault_members SET inventory_access=$3 WHERE vault_id=$1 AND account_id=$2", book, account, value)
	}
	read := func(account string, want error) inventoryPage {
		t.Helper()
		got, err := f.svc.inventory(ctx, book, account, device, "", "", 0, nil)
		if !errors.Is(err, want) {
			t.Fatalf("inventory read got %v, want %v", err, want)
		}
		if err != nil {
			return inventoryPage{}
		}
		return got.(inventoryPage)
	}
	write := func(account string, in inventoryInput, want error) {
		t.Helper()
		if _, err := f.svc.inventory(ctx, book, account, device, "product", product, 0, &in); !errors.Is(err, want) {
			t.Fatalf("inventory write got %v, want %v", err, want)
		}
	}
	setGold(t, f, editor, true)
	setGold(t, f, clerk, true)
	read(editor, errInventoryDenied)
	draft := sampleProduct()
	write(editor, draft, errInventoryDenied)
	grant(editor, "manage")
	// Catalogue managers do not need permission to amend a customer's tally.
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
 VALUES($1,$2,'Catalogue editor','editor',ARRAY['entry.create'])`, role, book)
	exec("UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2", book, editor, role)
	write(editor, draft, nil)
	if _, err := f.svc.bookTransactions(ctx, book, editor, device, "", 0, nil); !errors.Is(err, errTransactionDenied) {
		t.Fatalf("catalogue management granted financial history: %v", err)
	}
	freeOwner := read(owner, nil)
	if len(freeOwner.Records) != 1 || freeOwner.Records[0].ID != product ||
		!slices.Contains(freeOwner.Permissions, "inventory.read") || slices.Contains(freeOwner.Permissions, "inventory.manage") {
		t.Fatalf("free owner did not receive the saved catalogue with read-only capabilities: %+v", freeOwner)
	}
	draft.BaseRevision, draft.MutationID = freeOwner.Records[0].Revision, uuid.NewString()
	write(owner, draft, gold.ErrRequired)
	grant(clerk, "view")
	read(clerk, nil)
	write(clerk, draft, errInventoryDenied)
	sale := validTransaction()
	sale.Stock = stockLines{{ProductID: product, Quantity: 1000, UnitMinor: 15000}}
	id := uuid.NewString()
	saveSale := func(want error) {
		t.Helper()
		if _, err := f.svc.bookTransactions(ctx, book, clerk, device, id, 0, &sale); !errors.Is(err, want) {
			t.Fatalf("stock sale got %v, want %v", err, want)
		}
	}
	saveSale(errTransactionDenied)
	exec("UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND account_id=$2", book, clerk)
	saveSale(errInventoryDenied)
	grant(clerk, "use")
	saveSale(nil)
	// A committed acknowledgement is safe to replay; a new movement cannot
	// borrow either the editor's Gold or the old clerk capability.
	setGold(t, f, clerk, false)
	saveSale(nil)
	sale.MutationID, id = uuid.NewString(), uuid.NewString()
	saveSale(gold.ErrRequired)
	grant(clerk, "hidden")
	read(clerk, errInventoryDenied)
	saveSale(errInventoryDenied)
}

func TestInventoryCatalogAndTransactionCompatibility(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	owner, book := f.ownerAcct, f.vaultID
	viewer := f.seedAccount(t, "inventory-view@example.test")
	clerk := f.seedAccount(t, "inventory-staff@example.test")
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access)
 VALUES ($1,$2,'viewer',$4,NOW(),NULL),($1,$3,'clerk',$4,NOW(),'use')`, book, viewer, clerk, owner)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/{vault_id}/inventory", h.Inventory)
	router.Put("/{vault_id}/inventory/{kind}/{id}", h.Inventory)
	request := func(want int, actor, path string, body *inventoryInput) []byte {
		t.Helper()
		method := "GET"
		if body != nil {
			method = "PUT"
		}
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/"+book+"/inventory"+path, bytes.NewReader(raw))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, uuid.NewString(), "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s got %d want %d: %s", method, path, w.Code, want, w.Body.String())
		}
		if want == 200 && w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("public inventory cache")
		}
		return w.Body.Bytes()
	}
	product, id := sampleProduct(), uuid.NewString()
	path := "/product/" + id
	request(401, "", "", nil)
	request(400, viewer, "?after=-1", nil)
	request(200, owner, "", nil)
	if body := request(403, owner, path, &product); !bytes.Contains(body, []byte("pro_required")) {
		t.Fatalf("writing inventory should require Gold: %s", body)
	}
	setGold(t, f, owner, true)
	request(403, viewer, "", nil) // Never inherit the owner's Gold.
	setGold(t, f, viewer, true)
	setGold(t, f, clerk, true)
	request(403, viewer, path, &product)
	request(403, clerk, path, &product)
	for range 2 {
		if raw := request(200, owner, path, &product); !bytes.Contains(raw, []byte(`"opening_milli":12500`)) {
			t.Fatalf("flattened product: %s", raw)
		}
	}
	duplicate := sampleProduct()
	setGold(t, f, owner, false)
	request(200, owner, path, &product) // Retry after expiry.
	request(403, owner, "/product/"+uuid.NewString(), &duplicate)
	setGold(t, f, owner, true)
	duplicate.SKU = "RICE-001"
	request(409, owner, "/product/"+uuid.NewString(), &duplicate)
	product.BaseRevision = 1
	product.MutationID = uuid.NewString()
	product.OpeningMilli++
	request(409, owner, path, &product)
	product.OpeningMilli--
	product.Unit = "bag"
	request(409, owner, path, &product)
	product.Unit = "kg"

	adjust := inventoryInput{MutationID: uuid.NewString(), inventoryFields: inventoryFields{
		inventoryAdjustment: &inventoryAdjustment{ProductID: id, Note: "Physical count", DeltaMilli: 500}, Date: "2026-02-12"}}
	adjustPath := "/adjustment/" + uuid.NewString()
	request(403, clerk, adjustPath, &adjust)
	var adjustment, retry struct {
		Recorded int64 `json:"recorded_at_us"`
	}
	if json.Unmarshal(request(200, owner, adjustPath, &adjust), &adjustment) != nil ||
		json.Unmarshal(request(200, owner, adjustPath, &adjust), &retry) != nil ||
		adjustment.Recorded <= 0 || adjustment != retry {
		t.Fatal("adjustment did not retain its recorded time on retry")
	}
	adjust.DeltaMilli = 100
	request(409, owner, adjustPath, &adjust)
	adjust.MutationID = uuid.NewString()
	request(409, owner, adjustPath, &adjust)
	adjust.ProductID = uuid.NewString()
	request(404, owner, "/adjustment/"+uuid.NewString(), &adjust)
	raw := request(200, viewer, "?after=1", nil)
	var page struct {
		Records []struct {
			Kind     string `json:"kind"`
			Revision int64  `json:"revision"`
			Delta    int64  `json:"delta_milli"`
			Recorded int64  `json:"recorded_at_us"`
		} `json:"records"`
		Permissions []string `json:"permissions"`
	}
	if json.Unmarshal(raw, &page) != nil || len(page.Records) != 1 || page.Records[0].Kind != "adjustment" ||
		page.Records[0].Revision != 2 || page.Records[0].Delta != 500 || page.Records[0].Recorded != adjustment.Recorded ||
		!slices.Equal(page.Permissions, []string{"inventory.read"}) {
		t.Fatalf("bad page %s", raw)
	}
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,hide_totals)
 VALUES($1,$2,'Restricted','clerk',ARRAY['entry.create'],true)`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, book, clerk, role)
	request(403, clerk, "", nil)

	txID := uuid.NewString()
	write := func(in transactionInput, want error) bookTransaction {
		t.Helper()
		result, err := f.svc.bookTransactions(ctx, book, owner, f.anchorDeviceID, txID, 0, &in)
		if !errors.Is(err, want) {
			t.Fatalf("transaction error %v want %v", err, want)
		}
		if err != nil {
			return bookTransaction{}
		}
		return result.(bookTransaction)
	}
	sale := validTransaction()
	sale.Stock = stockLines{{ProductID: uuid.NewString(), Quantity: 1500, UnitMinor: 15000}}
	write(sale, errStockProductMissing)
	sale.Stock[0].ProductID = id
	setGold(t, f, owner, false)
	write(sale, gold.ErrRequired)
	setGold(t, f, owner, true)
	posted := write(sale, nil)
	setGold(t, f, owner, false)
	if retried := write(sale, nil); posted.RecordedAtUS <= 0 || posted.RecordedAtUS != retried.RecordedAtUS {
		t.Fatal("sale did not retain its recorded time on retry")
	}
	var hidden struct {
		Stock map[string]int64 `json:"transaction_stock_milli"`
	}
	raw = request(200, viewer, "?after=2", nil)
	if json.Unmarshal(raw, &hidden) != nil || hidden.Stock[id] != -1500 || bytes.Contains(raw, []byte(sale.Note)) || bytes.Contains(raw, []byte("unit_minor")) {
		t.Fatalf("wrong stock or private transaction leaked: %s", raw)
	}
	reverse := sale
	reverse.MutationID, reverse.BaseRevision, reverse.Kind = uuid.NewString(), 1, "purchase"
	write(reverse, gold.ErrRequired)
	reverse.Kind, reverse.Stock = "sale", stockLines{}
	write(reverse, gold.ErrRequired)
	legacy := sale
	legacy.Stock = nil
	legacy.BaseRevision = 1
	legacy.MutationID = uuid.NewString()
	legacy.Kind = "purchase"
	write(legacy, errTransactionConflict)
	legacy.Kind = "sale"
	legacy.Note = "Revised price"
	if saved := write(legacy, nil); saved.Revision != 2 || !slices.Equal(saved.Stock, sale.Stock) {
		t.Fatalf("legacy edit lost stock %+v", saved)
	}
	write(legacy, nil)
	setGold(t, f, owner, true)
	product.Archived = true
	request(200, owner, path, &product)
	edit := legacy
	edit.BaseRevision = 2
	edit.MutationID = uuid.NewString()
	edit.Stock = stockLines{{ProductID: id, Quantity: 1600, UnitMinor: 15000}}
	write(edit, errInventoryConflict)
	edit.Stock[0].Quantity = 1500
	edit.Stock[0].UnitMinor = 14500
	write(edit, nil)
	remove := edit
	remove.Deleted = true
	remove.MutationID = uuid.NewString()
	remove.BaseRevision = 3
	remove.Stock = nil
	setGold(t, f, owner, false)
	write(remove, gold.ErrRequired)
	setGold(t, f, owner, true)
	write(remove, nil)
	write(remove, nil)
	if raw := request(200, viewer, "?after=3", nil); !bytes.Contains(raw, []byte(`"transaction_stock_milli":{}`)) {
		t.Fatalf("deleted movement did not clear net stock: %s", raw)
	}
	result, err := f.svc.bookTransactions(ctx, book, owner, f.anchorDeviceID, "", 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	rows := result.(transactionPage).Transactions
	if len(rows) != 1 || rows[0].Revision != 4 || !rows[0].Deleted || !slices.Equal(rows[0].Stock, edit.Stock) {
		t.Fatalf("an old-client deletion must neutralize the whole movement: %+v", rows)
	}
}
