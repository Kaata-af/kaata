package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestPurchaseFillsOnlyEmptyCost(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, owner, device := f.vaultID, f.ownerAcct, f.anchorDeviceID
	setGold(t, f, owner, true)
	product := uuid.NewString()
	draft := sampleProduct()
	draft.CostMinor = 0
	if _, err := f.svc.inventory(ctx, book, owner, device, "product", product, 0, &draft); err != nil {
		t.Fatal(err)
	}
	check := func(want int64, revisions int) {
		t.Helper()
		var got int64
		var n int
		if err := f.pool.QueryRow(ctx, `SELECT max((data->>'cost_minor')::bigint) FILTER (WHERE is_current),count(*) FROM inventory_records WHERE vault_id=$1 AND id=$2`, book, product).Scan(&got, &n); err != nil || got != want || n != revisions {
			t.Fatalf("cost %d, revisions %d, expected %d and %d, err %v", got, n, want, revisions, err)
		}
	}
	in := validTransaction()
	in.Kind = "purchase"
	in.Stock = stockLines{{ProductID: product, Quantity: 1000, UnitMinor: 29}}
	save := func(id string) bookTransaction {
		t.Helper()
		in.MutationID = uuid.NewString()
		out, err := f.svc.bookTransactions(ctx, book, owner, device, id, 0, &in)
		if err != nil {
			t.Fatal(err)
		}
		return out.(bookTransaction)
	}
	in.Currency = "USD"
	save(uuid.NewString())
	check(0, 1)
	in.Currency = "AFN"
	id := uuid.NewString()
	first := save(id)
	check(29, 2)
	in.AmountMinor = 44
	in.Stock[0].UnitMinor = 44
	save(uuid.NewString())
	check(29, 2)
	in.BaseRevision = first.Revision
	changed := save(id)
	in.BaseRevision = changed.Revision
	in.Deleted = true
	save(id)
	check(29, 2)
}

func TestConcurrentFirstPurchases(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, owner := f.vaultID, f.ownerAcct
	setGold(t, f, owner, true)
	product := uuid.NewString()
	draft := sampleProduct()
	draft.CostMinor = 0
	if _, err := f.svc.inventory(ctx, book, owner, f.anchorDeviceID, "product", product, 0, &draft); err != nil {
		t.Fatal(err)
	}
	type result struct {
		revision, price int64
		err             error
	}
	results := make(chan result, 2)
	for i, device := range []string{f.anchorDeviceID, uuid.NewString()} {
		go func() {
			in := validTransaction()
			price := int64(30 + i)
			in.Kind, in.AmountMinor, in.MutationID = "purchase", price, uuid.NewString()
			in.Stock = stockLines{{ProductID: product, Quantity: 1000, UnitMinor: price}}
			out, err := f.svc.bookTransactions(ctx, book, owner, device, uuid.NewString(), 0, &in)
			saved, _ := out.(bookTransaction)
			results <- result{saved.Revision, price, err}
		}()
	}
	a, b := <-results, <-results
	if a.err != nil || b.err != nil {
		t.Fatalf("purchases: %v, %v", a.err, b.err)
	}
	if b.revision < a.revision {
		a = b
	}
	var cost int64
	var revisions int
	err := f.pool.QueryRow(ctx, `SELECT max((data->>'cost_minor')::bigint) FILTER (WHERE is_current),count(*)
 FROM inventory_records WHERE vault_id=$1 AND id=$2`, book, product).Scan(&cost, &revisions)
	if err != nil || cost != a.price || revisions != 2 {
		t.Fatalf("cost %d, first purchase %d, revisions %d: %v", cost, a.price, revisions, err)
	}
}

func TestFirstPurchaseSizes(t *testing.T) {
	product := inventoryProduct{Currency: "AFN", Unit: "piece", Sizes: []inventorySize{{Name: "piece", Factor: 1}, {Name: "carton", Factor: 12}}}
	for _, tc := range []struct {
		unit                string
		factor, price, want int64
	}{
		{"piece", 12, 1206, 101}, {"carton", 1, 100, 1200}, {"carton", 0, 99, 99}, {"carton", 1, maxInventoryPrice, 0},
	} {
		product.Unit = tc.unit
		got := firstPurchaseCost(product, "AFN", stockLine{UnitMinor: tc.price, sizeSnapshot: sizeSnapshot{SizeFactor: tc.factor}})
		if got != tc.want {
			t.Errorf("%+v: got %d", tc, got)
		}
	}
}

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
}
