package sync

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func checkoutSale(checkout, currency, product string) checkoutChange {
	in := validTransaction()
	in.Currency, in.PaymentMethod = currency, "cash"
	in.Bill = &transactionBill{
		Number: "B-24", CheckoutID: checkout, CheckoutSize: 2, PaidMinor: in.AmountMinor,
		Items: []billItem{{Name: "Rice", ProductID: product, Quantity: 1000, UnitMinor: in.AmountMinor}},
	}
	in.Stock = in.Bill.stock()
	return checkoutChange{ID: uuid.NewString(), transactionInput: in}
}

func TestBookCheckoutWire(t *testing.T) {
	checkout := uuid.NewString()
	for _, test := range []struct {
		name   string
		change func(*checkoutChange, checkoutChange)
	}{
		{name: "valid"},
		{name: "different checkout", change: func(second *checkoutChange, _ checkoutChange) { second.Bill.CheckoutID = uuid.NewString() }},
		{name: "wrong row count", change: func(second *checkoutChange, _ checkoutChange) { second.Bill.CheckoutSize++ }},
		{name: "duplicate currency", change: func(second *checkoutChange, first checkoutChange) { second.Currency = first.Currency }},
		{name: "duplicate mutation", change: func(second *checkoutChange, first checkoutChange) { second.MutationID = first.MutationID }},
		{name: "duplicate sale", change: func(second *checkoutChange, first checkoutChange) { second.ID = first.ID }},
		{name: "different bill number", change: func(second *checkoutChange, _ checkoutChange) { second.Bill.Number = "B-25" }},
		{name: "balance due", change: func(second *checkoutChange, _ checkoutChange) { second.Bill.PaidMinor-- }},
		{name: "not a create", change: func(second *checkoutChange, _ checkoutChange) { second.BaseRevision++ }},
		{name: "not a stock item", change: func(second *checkoutChange, _ checkoutChange) {
			second.Bill.Items[0].ProductID = ""
		}},
		{name: "missing stock movement", change: func(second *checkoutChange, _ checkoutChange) {
			second.Stock = nil
		}},
		{name: "duplicate product", change: func(second *checkoutChange, first checkoutChange) {
			second.Bill.Items[0].ProductID, second.Stock[0].ProductID = first.Bill.Items[0].ProductID, first.Bill.Items[0].ProductID
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			sales := []checkoutChange{checkoutSale(checkout, "AFN", uuid.NewString()), checkoutSale(checkout, "USD", uuid.NewString())}
			if test.change != nil {
				test.change(&sales[1], sales[0])
			}
			body, err := json.Marshal(map[string]any{"changes": sales})
			if err != nil {
				t.Fatal(err)
			}
			parsed, ok := parseBookCheckout(body, checkout)
			if ok != (test.change == nil) {
				t.Fatalf("parse result %v for %s", ok, body)
			}
			if ok && (len(parsed) != 2 || parsed[1].ID != sales[1].ID || !parsed[1].transactionChange.equal(sales[1].transactionChange)) {
				t.Fatalf("invalid parsed checkout %+v", parsed)
			}
		})
	}
}

func TestBookCheckoutAtomicRetryAndLegacyEdits(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	setGold(t, f, f.ownerAcct, true)
	checkout, firstProduct, secondProduct := uuid.NewString(), uuid.NewString(), uuid.NewString()
	sales := []checkoutChange{checkoutSale(checkout, "AFN", firstProduct), checkoutSale(checkout, "USD", secondProduct)}
	seed := func(productID, currency string) {
		t.Helper()
		product := sampleProduct()
		product.Currency, product.SKU = currency, "Rice-"+currency
		if _, err := f.svc.inventory(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", productID, 0, &product); err != nil {
			t.Fatal(err)
		}
	}
	checkoutSave := func(changes []checkoutChange, want error) []bookTransaction {
		t.Helper()
		result, err := f.svc.bookCheckout(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, checkout, changes)
		if !errors.Is(err, want) {
			t.Fatalf("checkout error %v, want %v", err, want)
		}
		if err != nil {
			return nil
		}
		return result.(checkoutResponse).Transactions
	}
	writeSingle := func(id string, input transactionInput, want error) bookTransaction {
		t.Helper()
		result, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, id, 0, &input)
		if !errors.Is(err, want) {
			t.Fatalf("single write error %v, want %v", err, want)
		}
		if err != nil {
			return bookTransaction{}
		}
		return result.(bookTransaction)
	}
	sales[0].Bill.Items[0].PriceQuote = "USD:1/64.50"
	seed(firstProduct, "AFN")
	writeSingle(sales[0].ID, sales[0].transactionInput, errInvalidBill)
	checkoutSave(sales, errStockProductMissing)
	var count int
	if err := f.pool.QueryRow(ctx, `SELECT count(*) FROM book_transactions WHERE vault_id=$1`, f.vaultID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed checkout left %d rows: %v", count, err)
	}
	seed(secondProduct, "USD")
	saved := checkoutSave(sales, nil)
	if len(saved) != 2 || saved[0].Revision != 1 || saved[1].Revision != 2 || saved[0].Currency != "AFN" || saved[1].Currency != "USD" {
		t.Fatalf("unexpected checkout rows: %+v", saved)
	}
	mixed := []checkoutChange{sales[0], checkoutSale(checkout, "USD", secondProduct)}
	checkoutSave(mixed, errTransactionConflict)

	edit := sales[0].transactionInput
	legacyBill := *edit.Bill
	legacyBill.Items = append([]billItem(nil), legacyBill.Items...)
	legacyBill.Items[0].PriceQuote = ""
	legacyBill.CheckoutID, legacyBill.CheckoutSize = "", 0
	edit.Bill = &legacyBill
	edit.BaseRevision, edit.MutationID, edit.Note = saved[0].Revision, uuid.NewString(), "Corrected note"
	edited := writeSingle(saved[0].ID, edit, nil)
	expected := *saved[0].Bill
	if expected.Items[0].PriceQuote != "USD:1/64.50" {
		t.Fatal("missing quote before legacy edit")
	}
	expected.Items = legacyBill.Items
	if edited.Revision != 3 || !edited.Bill.equal(&expected) {
		t.Fatalf("legacy edit lost checkout metadata: %+v", edited)
	}
	edit.BaseRevision, edit.MutationID, edit.Deleted = edited.Revision, uuid.NewString(), true
	deleted := writeSingle(saved[0].ID, edit, nil)
	if !deleted.Deleted || !deleted.Bill.equal(&expected) {
		t.Fatalf("legacy deletion lost checkout metadata: %+v", deleted)
	}
	if replayed := checkoutSave(sales, nil); replayed[0].Revision != saved[0].Revision || replayed[1].Revision != saved[1].Revision {
		t.Fatalf("checkout retry changed revisions: %+v", replayed)
	}
}
