package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/gold"
)

func billSale() transactionInput {
	in := validTransaction()
	in.PaymentMethod = "cash"
	// Half a unit of each rounds up separately. 2 + 28 - 1 = 29.
	in.Bill = &transactionBill{Customer: "", DiscountMinor: 1, PaidMinor: 10,
		Items: []billItem{{Name: "Tea", Quantity: 500, UnitMinor: 3}, {Name: "چای", Quantity: 500, UnitMinor: 55}}}
	return in
}

func TestBillNumberAndDiscountRate(t *testing.T) {
	in := billSale()
	in.Bill.Number, in.Bill.DiscountBPS = "INV-۱۲/۳", 333
	raw, _ := json.Marshal(in)
	out, ok := parseTransaction(raw)
	if !ok || !out.transactionChange.equal(in.transactionChange) {
		t.Fatalf("bill fields lost: %s", raw)
	}
	in.Bill.Number = "B-2"
	if out.transactionChange.equal(in.transactionChange) {
		t.Fatal("different references compared equal")
	}
	for _, pair := range [][2]string{
		{"INV-۱۲/۳", ""}, {"INV-۱۲/۳", "#1"}, {"INV-۱۲/۳", strings.Repeat("x", 33)},
		{`"discount_bps":333`, `"discount_bps":0`}, {`"discount_bps":333`, `"discount_bps":10000`}, {`"discount_bps":333`, `"discount_bps":500`}, {`"discount_bps":333`, `"discount_bps":-1`},
	} {
		modified := bytes.Replace(raw, []byte(pair[0]), []byte(pair[1]), 1)
		if _, ok := parseTransaction(modified); ok {
			t.Errorf("accepted invalid number or discount %s", modified)
		}
	}
}

func TestTransactionBillWire(t *testing.T) {
	for _, paid := range []int64{0, 10, 29} {
		for _, method := range []string{"", "cash", "bank", "other"} {
			in := billSale()
			in.PaymentMethod, in.Bill.PaidMinor = method, paid
			raw, _ := json.Marshal(in)
			out, ok := parseTransaction(raw)
			if !ok || !out.transactionChange.equal(in.transactionChange) {
				t.Fatalf("bill did not round-trip: %s", raw)
			}
		}
	}
	raw, _ := json.Marshal(billSale())
	for _, pair := range [][2]string{
		{`"sale"`, `"expense"`}, {`"sale"`, `"purchase"`},
		{`"cash"`, `""`}, {`"cash"`, `null`}, {`"cash"`, `"card"`},
		{`"Tea"`, `" "`}, {`"Tea"`, `"` + strings.Repeat("🍚", 101) + `"`},
		{`"customer":""`, `"customer":null`}, {`"customer":"",`, ``},
		{`"qty_milli":500`, `"qty_milli":0`}, {`"unit_minor":3`, `"unit_minor":0`},
		{`"unit_minor":3`, `"unit_minor":3,"unit_minor":3`},
		{`"paid_minor":10`, `"paid_minor":30`}, {`"paid_minor":10`, `"paid_minor":-1`},
		{`"discount_minor":1`, `"discount_minor":-1`}, {`"amount_minor":29`, `"amount_minor":28`},
	} {
		modified := bytes.Replace(raw, []byte(pair[0]), []byte(pair[1]), 1)
		if _, ok := parseTransaction(modified); ok || bytes.Equal(modified, raw) {
			t.Errorf("did not reject invalid bill %s", modified)
		}
	}
	for _, items := range [][]billItem{
		{}, {{Name: "Overflow", Quantity: 999999999, UnitMinor: 999999999999}},
		{{Name: "Too much", Quantity: 1000, UnitMinor: 999999999999}, {Name: "Extra", Quantity: 1000, UnitMinor: 1}},
		slices.Repeat([]billItem{{Name: "Rice", Quantity: 1000, UnitMinor: 1}}, 51),
	} {
		in := billSale()
		in.Bill.Items = items
		in.Bill.PaidMinor, in.Bill.DiscountMinor, in.AmountMinor = 0, 0, 51
		raw, _ := json.Marshal(in)
		if _, ok := parseTransaction(raw); ok {
			t.Fatal("accepted bad bill totals or line count")
		}
	}
}

func TestTransactionBillLegacyEditsAndStockClassification(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	id := uuid.NewString()
	save := func(in transactionInput, want error) bookTransaction {
		t.Helper()
		result, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, id, 0, &in)
		if !errors.Is(err, want) {
			t.Fatalf("save error %v, want %v", err, want)
		}
		if err != nil {
			return bookTransaction{}
		}
		return result.(bookTransaction)
	}
	in := billSale()
	save(in, errInvalidBill)
	in.Bill.PaidMinor = in.AmountMinor
	save(in, nil)
	if row := save(in, nil); row.Revision != 1 || !row.Bill.equal(in.Bill) {
		t.Fatalf("retry created another sale: %+v", row)
	}
	in.Bill.PaidMinor++
	save(in, errTransactionConflict)
	in.Bill.PaidMinor--
	edit := in
	edit.BaseRevision, edit.MutationID, edit.Bill, edit.PaymentMethod = 1, uuid.NewString(), nil, ""
	edit.AmountMinor++
	save(edit, errTransactionConflict)
	edit.AmountMinor--
	edit.Currency = "USD"
	save(edit, errTransactionConflict)
	edit.Currency, edit.Note = "AFN", "Updated"
	saved := save(edit, nil)
	if saved.Revision != 2 || !saved.Bill.equal(in.Bill) || saved.PaymentMethod != "cash" {
		t.Fatalf("legacy edit erased bill or method: %+v", saved)
	}
	remove := edit
	remove.Deleted, remove.BaseRevision, remove.MutationID = true, 2, uuid.NewString()
	remove.PaymentMethod = "bank"
	save(remove, errTransactionConflict)
	remove.PaymentMethod = ""
	save(remove, nil)
	result, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, "", 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	page := result.(transactionPage)
	if !page.SupportsCashbook || !page.SupportsBillLinks || !page.SupportsBillDetails {
		t.Fatal("client cannot send itemized bills without cash book capability")
	}
	row := page.Transactions[0]
	if !row.Deleted || !row.Bill.equal(in.Bill) || row.PaymentMethod != "cash" {
		t.Fatalf("bad bill tombstone: %+v", row)
	}

	// Correcting how money moved does not require changing stock.
	setGold(t, f, f.ownerAcct, true)
	product := sampleProduct()
	productID := uuid.NewString()
	if _, err := f.svc.inventory(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, "product", productID, 0, &product); err != nil {
		t.Fatal(err)
	}
	id = uuid.NewString()
	sale := validTransaction()
	sale.Stock = stockLines{{ProductID: productID, Quantity: 1000, UnitMinor: 29}}
	sold := save(sale, nil)
	setGold(t, f, f.ownerAcct, false)
	sale.BaseRevision, sale.MutationID, sale.PaymentMethod = sold.Revision, uuid.NewString(), "bank"
	withMethod := save(sale, nil)
	if !slices.Equal(withMethod.Stock, sale.Stock) || withMethod.PaymentMethod != "bank" {
		t.Fatal("classification lost stock or payment method")
	}
	sale.BaseRevision, sale.MutationID, sale.Stock = withMethod.Revision, uuid.NewString(), stockLines{}
	save(sale, gold.ErrRequired)
}

func TestBillPriceQuote(t *testing.T) {
	in := billSale()
	in.Currency = "AFN"
	in.Bill.Items[0].ProductID = uuid.NewString()
	in.Bill.Items[0].PriceQuote = "USD:1/64.50"
	in.Stock = in.Bill.stock()
	raw, _ := json.Marshal(in)
	out, ok := parseTransaction(raw)
	if !ok || !out.transactionChange.equal(in.transactionChange) {
		t.Fatalf("lost quote: %s", raw)
	}
	for _, invalid := range []string{"", "USD:0", "USD:1/0.00", "AFN:64", "USD:1e9", "usd:2", "USD:1/2/3", "USD:1.1234567890123"} {
		if _, ok := parseTransaction(bytes.Replace(raw, []byte("USD:1/64.50"), []byte(invalid), 1)); ok {
			t.Fatalf("accepted %q", invalid)
		}
	}
}
