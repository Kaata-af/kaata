package sync

import (
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
)

type billItem struct {
	sizeSnapshot
	Name      string `json:"name"`
	ProductID string `json:"product_id,omitempty"`
	Quantity  int64  `json:"qty_milli"`
	UnitMinor int64  `json:"unit_minor"`
	// Private cost for a handwritten line. Products keep costs in stock.
	UnitCostMinor *int64 `json:"unit_cost_minor,omitempty"`
	PriceQuote    string `json:"price_quote,omitempty"`
}

// A snapshot of the printed lines, independent of the optional stock links.
type transactionBill struct {
	Number         string     `json:"number,omitempty"`
	CheckoutID     string     `json:"checkout_id,omitempty"`
	CheckoutSize   int        `json:"checkout_size,omitempty"`
	DiscountBPS    int64      `json:"discount_bps,omitempty"`
	Customer       string     `json:"customer"`
	CustomerID     string     `json:"customer_id,omitempty"`
	RelationshipID string     `json:"relationship_id,omitempty"`
	EntryID        string     `json:"entry_id,omitempty"`
	Items          []billItem `json:"items"`
	DiscountMinor  int64      `json:"discount_minor"`
	PaidMinor      int64      `json:"paid_minor"`
}

func (b *transactionBill) equal(other *transactionBill) bool {
	if b == nil || other == nil {
		return b == other
	}
	return b.Number == other.Number && b.CheckoutID == other.CheckoutID && b.CheckoutSize == other.CheckoutSize &&
		b.DiscountBPS == other.DiscountBPS &&
		b.Customer == other.Customer && b.CustomerID == other.CustomerID &&
		b.RelationshipID == other.RelationshipID && b.EntryID == other.EntryID && b.DiscountMinor == other.DiscountMinor &&
		b.PaidMinor == other.PaidMinor && slices.EqualFunc(b.Items, other.Items, billItem.equal)
}

func (a billItem) equal(b billItem) bool {
	x, y := a.UnitCostMinor, b.UnitCostMinor
	a.UnitCostMinor, b.UnitCostMinor = nil, nil
	return a == b && (x == y || x != nil && y != nil && *x == *y)
}

func (b *transactionBill) hasCosts() bool {
	return b != nil && slices.ContainsFunc(b.Items, func(i billItem) bool { return i.UnitCostMinor != nil })
}

func (b *transactionBill) withoutCosts() *transactionBill {
	if !b.hasCosts() {
		return b
	}
	copy := *b
	copy.Items = slices.Clone(b.Items)
	for i := range copy.Items {
		copy.Items[i].UnitCostMinor = nil
	}
	return &copy
}

// Old editors and readers without inventory access omit cost. Match only
// unique handwritten descriptions on both sides, never array positions.
// A zero explicitly clears an earlier cost. Deletion echoes are checked
// field-for-field below, so identical lines can safely be restored there.
func (b *transactionBill) keepCosts(old *transactionBill, deleting bool) error {
	if b == nil || !old.hasCosts() {
		return nil
	}
	count := func(lines []billItem, name string) int {
		n := 0
		for _, item := range lines {
			if item.ProductID == "" && item.Name == name {
				n++
			}
		}
		return n
	}
	for i, line := range b.Items {
		if line.ProductID != "" || line.UnitCostMinor != nil {
			continue
		}
		if deleting && len(b.Items) == len(old.Items) {
			b.Items[i].UnitCostMinor = old.Items[i].UnitCostMinor
			continue
		}
		if count(b.Items, line.Name) != 1 || count(old.Items, line.Name) != 1 {
			continue
		}
		for _, previous := range old.Items {
			if previous.ProductID == "" && previous.Name == line.Name {
				if c := previous.UnitCostMinor; c != nil && *c > 0 && line.Quantity > (maxInventoryPrice*1000+499) / *c {
					return errInvalidBill
				}
				b.Items[i].UnitCostMinor = previous.UnitCostMinor
			}
		}
	}
	return nil
}

// Source currency and the exact sale quote per bill unit, never a cost quote.
var priceQuotePattern = regexp.MustCompile(`^[A-Z]{3}:(1/)?[0-9]{1,12}(\.[0-9]{1,12})?$`)
var nonzeroDigit = regexp.MustCompile(`[1-9]`)

func validPriceQuote(value string) bool {
	if !priceQuotePattern.MatchString(value) {
		return false
	}
	return nonzeroDigit.MatchString(strings.TrimPrefix(value[4:], "1/"))
}

var billNumberPattern = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,31}$`)

var errInvalidBill = errors.New("invalid transaction bill")

func (b *transactionBill) UnmarshalJSON(raw []byte) error {
	var lines []json.RawMessage
	var customer, relationship, entry, number, checkout *string
	var size *int
	var bps *int64
	if !decodeBookObject(raw, map[string]any{
		"number": &number, "discount_bps": &bps,
		"checkout_id": &checkout, "checkout_size": &size,
		"customer": &b.Customer, "items": &lines, "discount_minor": &b.DiscountMinor, "paid_minor": &b.PaidMinor,
		"customer_id": &customer, "relationship_id": &relationship, "entry_id": &entry,
	}, "customer_id", "relationship_id", "entry_id", "number", "discount_bps", "checkout_id", "checkout_size") ||
		(number != nil && !billNumberPattern.MatchString(*number)) ||
		(checkout == nil) != (size == nil) ||
		(checkout != nil && (!ledgerUUID(*checkout) || *size < 2 || *size > maxStockLines || number == nil || entry != nil)) ||
		(bps != nil && (*bps <= 0 || *bps >= 10000)) ||
		(customer == nil) != (relationship == nil) ||
		(customer != nil && (!ledgerUUID(*customer) || !ledgerUUID(*relationship))) ||
		(entry != nil && (customer == nil || !ledgerUUID(*entry))) ||
		len(lines) < 1 || len(lines) > maxStockLines || !inventoryText(b.Customer, 100, false) ||
		b.DiscountMinor < 0 || b.PaidMinor < 0 {
		return errInvalidBill
	}
	b.Number, b.DiscountBPS = derefStr(number), 0
	b.CheckoutID, b.CheckoutSize = derefStr(checkout), 0
	if size != nil {
		b.CheckoutSize = *size
	}
	if bps != nil {
		b.DiscountBPS = *bps
	}
	b.CustomerID, b.RelationshipID, b.EntryID = derefStr(customer), derefStr(relationship), derefStr(entry)
	b.Items = make([]billItem, len(lines))
	seen := make(map[string]bool)
	for i, raw := range lines {
		line := &b.Items[i]
		var product, quote *string
		if !decodeBookObject(raw, map[string]any{
			"name": &line.Name, "qty_milli": &line.Quantity, "unit_minor": &line.UnitMinor,
			"unit_cost_minor": &line.UnitCostMinor, "price_quote": &quote, "product_id": &product, "size": &line.Size, "size_id": &line.SizeID, "size_factor": &line.SizeFactor,
		}, "unit_cost_minor", "price_quote", "product_id", "size", "size_id", "size_factor") || !line.valid(line.Quantity) || (product == nil && line.SizeID != "") || !inventoryText(line.Name, 100, true) || line.Quantity < 1 || line.Quantity > maxInventoryMilli ||
			line.UnitMinor < 1 || line.UnitMinor > maxInventoryPrice {
			return errInvalidBill
		}
		if c := line.UnitCostMinor; c != nil && (product != nil || *c < 0 || *c > maxInventoryPrice ||
			(*c > 0 && line.Quantity > (maxInventoryPrice*1000+499) / *c)) {
			return errInvalidBill
		}
		if quote != nil {
			if product == nil || !validPriceQuote(*quote) {
				return errInvalidBill
			}
			line.PriceQuote = *quote
		}
		if product != nil {
			if !ledgerUUID(*product) || seen[*product+line.SizeID] {
				return errInvalidBill
			}
			seen[*product+line.SizeID] = true
			line.ProductID = *product
		}
	}
	return nil
}

func (b *transactionBill) stock() stockLines {
	var lines stockLines
	for _, line := range b.Items {
		if line.ProductID != "" {
			lines = append(lines, stockLine{sizeSnapshot: line.sizeSnapshot, ProductID: line.ProductID, Quantity: line.Quantity, UnitMinor: line.UnitMinor})
		}
	}
	return lines
}

func (b *transactionBill) matches(amount int64) bool {
	var subtotal int64
	for _, item := range b.Items {
		// Bound the product before multiplication, then round each line half
		// up just as on the phone. The raw product can exceed int64.
		if item.Quantity > (maxInventoryPrice*1000+499)/item.UnitMinor {
			return false
		}
		subtotal += (item.Quantity*item.UnitMinor + 500) / 1000
		if subtotal > maxInventoryPrice {
			return false
		}
	}
	if b.DiscountBPS > 0 && (subtotal*b.DiscountBPS+5000)/10000 != b.DiscountMinor {
		return false
	}
	return amount == subtotal-b.DiscountMinor && b.PaidMinor <= amount &&
		(b.CheckoutID == "" || b.PaidMinor == amount)
}
