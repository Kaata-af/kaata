package sync

import (
	"encoding/json"
	"errors"
	"slices"
)

type billItem struct {
	Name      string `json:"name"`
	Quantity  int64  `json:"qty_milli"`
	UnitMinor int64  `json:"unit_minor"`
}

// A snapshot of the printed lines, independent of the optional stock links.
type transactionBill struct {
	Customer      string     `json:"customer"`
	Items         []billItem `json:"items"`
	DiscountMinor int64      `json:"discount_minor"`
	PaidMinor     int64      `json:"paid_minor"`
}

func (b *transactionBill) equal(other *transactionBill) bool {
	if b == nil || other == nil {
		return b == other
	}
	return b.Customer == other.Customer && b.DiscountMinor == other.DiscountMinor &&
		b.PaidMinor == other.PaidMinor && slices.Equal(b.Items, other.Items)
}

var errInvalidBill = errors.New("invalid transaction bill")

func (b *transactionBill) UnmarshalJSON(raw []byte) error {
	var lines []json.RawMessage
	if !decodeBookObject(raw, map[string]any{
		"customer": &b.Customer, "items": &lines, "discount_minor": &b.DiscountMinor, "paid_minor": &b.PaidMinor,
	}) || len(lines) < 1 || len(lines) > maxStockLines || !inventoryText(b.Customer, 100, false) ||
		b.DiscountMinor < 0 || b.PaidMinor < 0 {
		return errInvalidBill
	}
	b.Items = make([]billItem, len(lines))
	for i, raw := range lines {
		line := &b.Items[i]
		if !decodeBookObject(raw, map[string]any{
			"name": &line.Name, "qty_milli": &line.Quantity, "unit_minor": &line.UnitMinor,
		}) || !inventoryText(line.Name, 100, true) || line.Quantity < 1 || line.Quantity > maxInventoryMilli ||
			line.UnitMinor < 1 || line.UnitMinor > maxInventoryPrice {
			return errInvalidBill
		}
	}
	return nil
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
	return amount == subtotal-b.DiscountMinor && b.PaidMinor <= amount
}
