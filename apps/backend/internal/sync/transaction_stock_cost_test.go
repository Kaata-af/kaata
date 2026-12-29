package sync

import (
	"bytes"
	"encoding/json"
	"errors"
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
	noCost(write(owner, typed, nil))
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
	old := &transactionBill{Items: []billItem{{Name: "Box", Quantity: 1000, UnitCostMinor: newCost(5000)}}}
	for _, tc := range []struct {
		name  string
		items []billItem
		want  int64
	}{
		{"quantity edit", []billItem{{Name: "Box", Quantity: 2000}}, 5000},
		{"renamed", []billItem{{Name: "Bag", Quantity: 1000}}, -1},
		{"now stocked", []billItem{{Name: "Box", ProductID: uuid.NewString()}}, -1},
		{"explicit clear", []billItem{{Name: "Box", UnitCostMinor: newCost(0)}}, 0},
		{"ambiguous", []billItem{{Name: "Box"}, {Name: "Box"}}, -1},
	} {
		next := &transactionBill{Items: tc.items}
		if err := next.keepCosts(old, false); err != nil {
			t.Fatal(err)
		}
		for _, item := range next.Items {
			c := item.UnitCostMinor
			if (c == nil) != (tc.want == -1) || c != nil && *c != tc.want {
				t.Errorf("wrong cost after %s", tc.name)
			}
		}
	}
	old.Items[0].UnitCostMinor = newCost(maxInventoryPrice)
	if err := (&transactionBill{Items: []billItem{{Name: "Box", Quantity: 2000}}}).keepCosts(old, false); err == nil {
		t.Fatal("inherited cost exceeds supported range")
	}
}
