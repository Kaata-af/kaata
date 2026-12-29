package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestTransactionStockCostWire(t *testing.T) {
	in := validTransaction()
	in.Stock = stockLines{{ProductID: uuid.NewString(), Quantity: 1000, UnitMinor: 29}}
	for _, cost := range []*int64{nil, new(int64), newCost(maxInventoryPrice)} {
		in.Stock[0].UnitCostMinor = cost
		raw, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		out, ok := parseTransaction(raw)
		if !ok || !out.transactionChange.equal(in.transactionChange) ||
			bytes.Contains(raw, []byte(`"unit_cost_minor"`)) != (cost != nil) {
			t.Fatalf("optional cost did not round-trip: %s", raw)
		}
	}
	in.Stock[0].UnitCostMinor = new(int64)
	raw, _ := json.Marshal(in)
	for _, invalid := range []string{"-1", "1000000000000", "0.5", `"0"`, `null`, `0,"unit_cost_minor":0`} {
		altered := bytes.Replace(raw, []byte(`"unit_cost_minor":0`), []byte(`"unit_cost_minor":`+invalid), 1)
		if _, ok := parseTransaction(altered); ok {
			t.Errorf("accepted invalid optional cost %s", invalid)
		}
	}
	tally := inventoryInput{MutationID: in.MutationID, inventoryFields: inventoryFields{
		inventoryTally: &inventoryTally{Direction: "out", Stock: in.Stock}, Date: in.Date,
	}}
	tallyJSON, _ := json.Marshal(tally)
	for _, kind := range []string{"private", "shared"} {
		if _, ok := parseInventory(kind, tallyJSON); ok {
			t.Errorf("accepted transaction cost on a %s inventory link", kind)
		}
	}
}

func newCost(cost int64) *int64 { return &cost }

func TestTransactionStockCostsPreserveLegacyEditsAndAccess(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	owner, book, device := f.ownerAcct, f.vaultID, f.anchorDeviceID
	clerk, product, id := f.seedAccount(t, "stock-costs@example.test"), uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access,can_access_transactions)
 VALUES($1,$2,'editor',$3,NOW(),'hidden',true)`, book, clerk, owner)
	setGold(t, f, owner, true)
	draft := sampleProduct()
	if _, err := f.svc.inventory(ctx, book, owner, device, "product", product, 0, &draft); err != nil {
		t.Fatal(err)
	}
	write := func(account string, in transactionInput, want error) bookTransaction {
		t.Helper()
		// Exercise the decoder and create new cost pointers on every retry.
		raw, _ := json.Marshal(in)
		decoded, ok := parseTransaction(raw)
		if !ok {
			t.Fatalf("invalid test transaction: %s", raw)
		}
		out, err := f.svc.bookTransactions(ctx, book, account, device, id, 0, &decoded)
		if !errors.Is(err, want) {
			t.Fatalf("transaction write got %v, want %v", err, want)
		}
		if err != nil {
			return bookTransaction{}
		}
		return out.(bookTransaction)
	}
	read := func(account string, after int64, inventory bool) transactionPage {
		t.Helper()
		out, err := f.svc.bookTransactions(ctx, book, account, device, "", after, nil)
		if err != nil {
			t.Fatal(err)
		}
		page := out.(transactionPage)
		if !page.SupportsStockCosts || page.CanReadInventory != inventory {
			t.Fatalf("wrong stock cost capabilities: %+v", page)
		}
		return page
	}
	checkCost := func(row bookTransaction, want *int64) {
		t.Helper()
		if len(row.Stock) != 1 || !row.Stock[0].equal(stockLine{ProductID: product, Quantity: 1000, UnitMinor: 29, UnitCostMinor: want}) {
			t.Fatalf("wrong stock line for %s at revision %d: %+v", row.ID, row.Revision, row.Stock)
		}
	}
	in := validTransaction()
	in.Stock = stockLines{{ProductID: product, Quantity: 1000, UnitMinor: 29}}
	historical := write(owner, in, nil)
	checkCost(historical, nil)
	checkCost(read(owner, 0, true).Transactions[0], nil)
	in.BaseRevision, in.MutationID = historical.Revision, uuid.NewString()
	in.Stock[0].UnitCostMinor = newCost(17)
	annotated := write(owner, in, nil)
	checkCost(annotated, in.Stock[0].UnitCostMinor)
	checkCost(write(owner, in, nil), in.Stock[0].UnitCostMinor)
	checkCost(read(owner, historical.Revision, true).Transactions[0], in.Stock[0].UnitCostMinor)
	checkCost(read(clerk, 0, false).Transactions[0], nil)

	legacy := in
	legacy.BaseRevision, legacy.MutationID, legacy.Note = annotated.Revision, uuid.NewString(), "Edited by legacy client"
	write(clerk, legacy, errInventoryDenied)
	legacy.Stock = stockLines{{ProductID: product, Quantity: 1000, UnitMinor: 29}}
	edited := write(clerk, legacy, nil)
	checkCost(edited, nil)
	if replay := write(clerk, legacy, nil); replay.Revision != edited.Revision {
		t.Fatal("legacy retry wrote another revision")
	} else {
		checkCost(replay, nil)
	}
	checkCost(read(clerk, annotated.Revision, false).Transactions[0], nil)
	if page := read(owner, annotated.Revision, true); len(page.Transactions) != 1 || page.Transactions[0].Note != legacy.Note {
		t.Fatalf("missing legacy edit: %+v", page)
	} else {
		checkCost(page.Transactions[0], in.Stock[0].UnitCostMinor)
	}
	exec("UPDATE vault_members SET inventory_access='view' WHERE vault_id=$1 AND account_id=$2", book, clerk)
	checkCost(read(clerk, 0, true).Transactions[0], in.Stock[0].UnitCostMinor)

	converted := legacy
	converted.BaseRevision, converted.MutationID, converted.Currency = edited.Revision, uuid.NewString(), "USD"
	checkCost(write(owner, converted, nil), nil)
	checkCost(read(owner, edited.Revision, true).Transactions[0], nil)

	id = uuid.NewString()
	exec("UPDATE vault_members SET inventory_access='hidden' WHERE vault_id=$1 AND account_id=$2", book, clerk)
	typed := billSale()
	typed.Bill.PaidMinor = typed.AmountMinor
	typed.Bill.Items[0].UnitCostMinor = newCost(1234567)
	write(clerk, typed, errInventoryDenied)
	first := write(owner, typed, nil)
	if write(owner, typed, nil).Revision != first.Revision {
		t.Fatal("typed retry was not idempotent")
	}
	noCost := func(v any) {
		t.Helper()
		raw, _ := json.Marshal(v)
		if bytes.Contains(raw, []byte("unit_cost_minor")) || bytes.Contains(raw, []byte("1234567")) {
			t.Fatal("cost leaked to reader without inventory access")
		}
	}
	noCost(read(clerk, converted.BaseRevision+1, false))
	typed.BaseRevision, typed.MutationID = first.Revision, uuid.NewString()
	typed.Bill.Items[0].UnitCostMinor = nil
	typed.Bill.Items[0], typed.Bill.Items[1] = typed.Bill.Items[1], typed.Bill.Items[0]
	noCost(write(clerk, typed, nil))
	noCost(write(clerk, typed, nil))
	page := read(owner, first.Revision, true)
	if !page.SupportsBillCosts || len(page.Transactions) != 1 {
		t.Fatal("missing typed sale")
	}
	lines := page.Transactions[0].Bill.Items
	if lines[0].UnitCostMinor != nil || lines[1].UnitCostMinor == nil || *lines[1].UnitCostMinor != 1234567 {
		t.Fatal("legacy reorder lost or moved a cost")
	}
	typed.BaseRevision, typed.MutationID = page.Transactions[0].Revision, uuid.NewString()
	typed.Bill.Items[0].Name = typed.Bill.Items[1].Name
	noCost(write(clerk, typed, nil))
	lines = read(owner, typed.BaseRevision, true).Transactions[0].Bill.Items
	if lines[0].UnitCostMinor != nil || lines[1].UnitCostMinor == nil || *lines[1].UnitCostMinor != 1234567 {
		t.Fatal("a second line with the same name took or removed the cost")
	}
}

// A bill for another customer is a new sale that replaces the old one, which is deleted next.
func TestReplacedBillKeepsCosts(t *testing.T) {
	f := newM2Fixture(t)
	ctx, product := t.Context(), uuid.NewString()
	setGold(t, f, f.ownerAcct, true)
	draft := sampleProduct()
	draft.OpeningMilli = 5000
	if _, err := f.svc.inventory(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", product, 0, &draft); err != nil {
		t.Fatal(err)
	}
	save := func(id string, in transactionInput) bookTransaction {
		t.Helper()
		raw, _ := json.Marshal(in)
		decoded, ok := parseTransaction(raw)
		if !ok {
			t.Fatalf("invalid test transaction: %s", raw)
		}
		out, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, id, 0, &decoded)
		if err != nil {
			t.Fatal(err)
		}
		return out.(bookTransaction)
	}
	in := billSale()
	in.Bill.PaidMinor, in.Bill.Items[1].ProductID = in.AmountMinor, product
	in.Bill.Items[0].UnitCostMinor = newCost(2)
	in.Stock = in.Bill.stock()
	in.Stock[0].UnitCostMinor = newCost(40)
	first := save(uuid.NewString(), in)

	// From an app that doesn't know the costs yet. The second time, as if the answer was lost.
	in.MutationID, in.Bill.Customer = uuid.NewString(), "Ahmad"
	in.Bill.Items[0].UnitCostMinor, in.Stock[0].UnitCostMinor = nil, nil
	in.Replacement = &billReplacementSource{ID: first.ID, Revision: first.Revision, MutationID: first.MutationID}
	id := uuid.NewString()
	for range 2 {
		row := save(id, in)
		if !row.Bill.hasCosts() || *row.Bill.Items[0].UnitCostMinor != 2 || !row.Stock.hasCosts() || *row.Stock[0].UnitCostMinor != 40 {
			t.Fatalf("the replacement lost its costs: %+v %+v", row.Bill, row.Stock)
		}
	}
}

// Whoever may not see a cost gets the same answer whatever it is. Any difference could be
// narrowed down to the cost itself, one try after the other.
func TestHiddenCostNeverChangesTheAnswer(t *testing.T) {
	f := newM2Fixture(t)
	clerk := f.seedAccount(t, "hidden-costs@example.test")
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at,inventory_access,can_access_transactions)
 VALUES($1,$2,'editor',$3,NOW(),'hidden',true)`, f.vaultID, clerk, f.ownerAcct); err != nil {
		t.Fatal(err)
	}
	for _, cost := range []*int64{nil, newCost(1), newCost(maxInventoryPrice)} {
		id, in := uuid.NewString(), billSale()
		in.Bill.PaidMinor, in.Bill.Items[0].UnitCostMinor = in.AmountMinor, cost
		if _, err := f.svc.bookTransactions(t.Context(), f.vaultID, f.ownerAcct, f.anchorDeviceID, id, 0, &in); err != nil {
			t.Fatal(err)
		}
		var revision int64
		if err := f.pool.QueryRow(t.Context(), `SELECT revision FROM book_transactions WHERE vault_id=$1 AND id=$2 AND is_current`,
			f.vaultID, id).Scan(&revision); err != nil {
			t.Fatal(err)
		}
		in.BaseRevision, in.MutationID = revision, uuid.NewString()
		in.Bill.Items = []billItem{{Name: "Tea", Quantity: maxInventoryMilli, UnitMinor: 1}}
		in.AmountMinor, in.Bill.DiscountMinor = maxInventoryMilli/1000, 0
		in.Bill.PaidMinor = in.AmountMinor
		if _, err := f.svc.bookTransactions(t.Context(), f.vaultID, clerk, f.anchorDeviceID, id, 0, &in); err != nil {
			t.Fatalf("the answer depends on the cost: %v", err)
		}
	}
}

// An app keeps a sale that an older server refused, and sends it again later.
func TestInvalidSaleSaysWhatIsKnown(t *testing.T) {
	for _, err := range []error{errInvalidBill, fmt.Errorf("wrapped: %w", errInvalidBill)} {
		rec := httptest.NewRecorder()
		writeTransactionResponse(rec, nil, err)
		var body map[string]any
		if rec.Code != 400 || json.Unmarshal(rec.Body.Bytes(), &body) != nil || body["error_code"] != "invalid_transaction" ||
			body["supports_bill_costs"] != true || body["supports_bill_quotes"] != true {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
	}
	f := newM2Fixture(t)
	putBill(t, f, uuid.NewString(), transactionInput{}, nil, 400, `"supports_bill_costs":true`)
}

func TestManualBillCostWire(t *testing.T) {
	in := billSale()
	in.Bill.Items[0].UnitCostMinor = newCost(10)
	raw, _ := json.Marshal(in)
	for _, invalid := range []string{"-1", "1000000000000", "0.5", "null", `10,"unit_cost_minor":20`} {
		if _, ok := parseTransaction(bytes.Replace(raw, []byte(`"unit_cost_minor":10`), []byte(`"unit_cost_minor":`+invalid), 1)); ok {
			t.Fatalf("accepted %s", invalid)
		}
	}
	in.Bill.Items[0].ProductID = uuid.NewString()
	raw, _ = json.Marshal(in)
	if _, ok := parseTransaction(raw); ok {
		t.Fatal("two possible costs for stock")
	}
}

func TestHandwrittenCostLegacyMatching(t *testing.T) {
	line := func(name string, quantity, price int64, cost ...int64) billItem {
		item := billItem{Name: name, Quantity: quantity, UnitMinor: price}
		if len(cost) > 0 {
			item.UnitCostMinor = &cost[0]
		}
		return item
	}
	lines := func(items ...billItem) []billItem { return items }
	one := lines(line("Box", 1000, 90, 50))
	for _, tc := range []struct {
		name     string
		old, now []billItem
		want     []int64 // -1: without a cost
	}{
		{"new quantity", one, lines(line("Box", 2000, 90)), []int64{50}},
		{"new price", one, lines(line("Box", 1000, 95)), []int64{50}},
		{"corrected name", one, lines(line("Boxes", 1000, 90)), []int64{50}},
		{"another item", one, lines(line("Bag", 2000, 30)), []int64{-1}},
		{"now stocked", one, lines(billItem{Name: "Box", ProductID: uuid.NewString(), Quantity: 1000, UnitMinor: 90}), []int64{-1}},
		{"explicit clear", one, lines(line("Box", 1000, 90, 0)), []int64{0}},
		{"new cost", one, lines(line("Box", 1000, 90, 60)), []int64{60}},
		{"same line added", one, lines(line("Box", 1000, 90), line("Box", 1000, 90)), []int64{50, -1}},
		{"name added at another price", one, lines(line("Box", 1000, 20), line("Box", 1000, 90)), []int64{-1, 50}},
		{"line added above", one, lines(line("Bag", 1000, 90), line("Box", 1000, 90)), []int64{-1, 50}},
		{"corrected name and line added", one, lines(line("Boxes", 1000, 90), line("Bag", 1000, 90)), []int64{-1, -1}},
		{"same name, two prices", lines(line("Box", 1000, 90, 50), line("Box", 1000, 70, 40)),
			lines(line("Box", 1000, 70), line("Box", 3000, 90)), []int64{40, 50}},
		{"equal lines", lines(line("Box", 1000, 90, 50), line("Box", 1000, 90, 40)),
			lines(line("Box", 1000, 90), line("Box", 1000, 90)), []int64{50, 40}},
		{"one of two equal lines left", lines(line("Box", 1000, 90, 50), line("Box", 1000, 90, 50)),
			lines(line("Box", 1000, 90)), []int64{50}},
		{"one of two costs left", lines(line("Box", 1000, 90, 50), line("Box", 1000, 90, 40)),
			lines(line("Box", 1000, 90)), []int64{-1}},
	} {
		next := &transactionBill{Items: tc.now}
		next.keepCosts(&transactionBill{Items: tc.old})
		for i, item := range next.Items {
			got := int64(-1)
			if item.UnitCostMinor != nil {
				got = *item.UnitCostMinor
			}
			if got != tc.want[i] {
				t.Errorf("%s: line %d has cost %d, want %d", tc.name, i, got, tc.want[i])
			}
		}
	}
}
