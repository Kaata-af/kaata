package sync

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const (
	maxInventoryMilli = 999999999
	maxInventoryPrice = 999999999999
	maxStockLines     = 50
)

var (
	errStockProductMissing    = errors.New("product not found")
	errInventoryParentMissing = errors.New("tally not found")
	errInventoryConflict      = errors.New("inventory changed, refresh before trying again")
	errInventorySKU           = errors.New("SKU already in use")
	errInventoryDenied        = errors.New("inventory permission required")
	errInvalidStock           = errors.New("invalid product lines")
)

// Stock uses thousandths of a product's fixed unit. A line price is a
// snapshot in hundredths of the source transaction or tally currency.
// The product's current suggested price never changes an existing line. The
// optional unit cost is in the transaction's settlement currency.
type stockLine struct {
	ProductID     string `json:"product_id"`
	Quantity      int64  `json:"qty_milli"`
	UnitMinor     int64  `json:"unit_minor"`
	UnitCostMinor *int64 `json:"unit_cost_minor,omitempty"`
}

type stockLines []stockLine

func (lines *stockLines) UnmarshalJSON(raw []byte) error {
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil || items == nil || len(items) > maxStockLines {
		return errInvalidStock
	}
	seen := make(map[string]bool, len(items))
	out := make(stockLines, len(items))
	for i, item := range items {
		line := &out[i]
		if !decodeBookObject(item, map[string]any{
			"product_id": &line.ProductID, "qty_milli": &line.Quantity, "unit_minor": &line.UnitMinor,
			"unit_cost_minor": &line.UnitCostMinor,
		}, "unit_cost_minor") || !ledgerUUID(line.ProductID) || seen[line.ProductID] ||
			line.Quantity < 1 || line.Quantity > maxInventoryMilli ||
			line.UnitMinor < 0 || line.UnitMinor > maxInventoryPrice ||
			(line.UnitCostMinor != nil && (*line.UnitCostMinor < 0 || *line.UnitCostMinor > maxInventoryPrice)) {
			return errInvalidStock
		}
		seen[line.ProductID] = true
	}
	*lines = out
	return nil
}

func (a stockLine) sameMovement(b stockLine) bool {
	return a.ProductID == b.ProductID && a.Quantity == b.Quantity && a.UnitMinor == b.UnitMinor
}

func (a stockLine) equal(b stockLine) bool {
	if !a.sameMovement(b) {
		return false
	}
	if a.UnitCostMinor == nil || b.UnitCostMinor == nil {
		return a.UnitCostMinor == b.UnitCostMinor
	}
	return *a.UnitCostMinor == *b.UnitCostMinor
}

func (lines stockLines) hasCosts() bool {
	return slices.ContainsFunc(lines, func(line stockLine) bool { return line.UnitCostMinor != nil })
}

// Old clients echo the movement after dropping optional fields. Retain a
// snapshot for the same product when the transaction kind and currency agree.
func (lines stockLines) withPreviousCosts(previous stockLines) stockLines {
	if !previous.hasCosts() {
		return lines
	}
	result := slices.Clone(lines)
	costs := make(map[string]*int64, len(previous))
	for _, line := range previous {
		costs[line.ProductID] = line.UnitCostMinor
	}
	for i := range result {
		if result[i].UnitCostMinor == nil {
			result[i].UnitCostMinor = costs[result[i].ProductID]
		}
	}
	return result
}

// The same book lock protects catalog edits, tally links and transactions.
// A new line must reference an active product in THIS book. A correction can
// keep or remove an existing archived line. Restore it before changing quantity.
// Negative on-hand stock is permitted: an offline sale is still real money.
func checkStockProducts(ctx context.Context, tx pgx.Tx, vault string, lines, previous stockLines) error {
	if len(lines) == 0 {
		return nil
	}
	ids := make([]string, 0, len(lines))
	for _, line := range lines {
		ids = append(ids, line.ProductID)
	}
	rows, err := tx.Query(ctx, `SELECT id::text,(data->>'archived')::boolean FROM inventory_records
 WHERE vault_id=$1::uuid AND kind='product' AND is_current AND id=ANY($2::uuid[])`, vault, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	products := make(map[string]bool, len(lines))
	for rows.Next() {
		var id string
		var archived bool
		if err = rows.Scan(&id, &archived); err != nil {
			return err
		}
		products[id] = archived
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, line := range lines {
		archived, exists := products[line.ProductID]
		if !exists {
			return errStockProductMissing
		}
		if archived {
			retained := false
			for _, old := range previous {
				if old.ProductID == line.ProductID && old.Quantity == line.Quantity {
					retained = true
					break
				}
			}
			if !retained {
				return errInventoryConflict
			}
		}
	}
	return nil
}

type inventoryProduct struct {
	Name         string `json:"name"`
	SKU          string `json:"sku"`
	Unit         string `json:"unit"`
	Category     string `json:"category"`
	Currency     string `json:"currency"`
	PriceMinor   int64  `json:"price_minor"`
	CostMinor    int64  `json:"cost_minor"`
	OpeningMilli int64  `json:"opening_milli"`
	LowMilli     int64  `json:"low_milli"`
	Archived     bool   `json:"archived"`
}
type inventoryAdjustment struct {
	ProductID  string `json:"product_id"`
	DeltaMilli int64  `json:"delta_milli"`
	Note       string `json:"note"`
}
type inventoryTally struct {
	Direction string     `json:"direction"`
	Stock     stockLines `json:"stock"`
	Voided    bool       `json:"voided"`
}

type inventoryFields struct {
	*inventoryProduct
	*inventoryAdjustment
	*inventoryTally
	Date string `json:"date,omitempty"`
}

type inventoryInput struct {
	BaseRevision int64  `json:"base_revision"`
	MutationID   string `json:"mutation_id"`
	inventoryFields
}

type inventoryRecord struct {
	ID                 string   `json:"id"`
	Kind               string   `json:"kind"`
	Revision           int64    `json:"revision"`
	MutationID         string   `json:"mutation_id"`
	Permissions        []string `json:"permissions,omitempty"`
	UndoesAdjustmentID string   `json:"undoes_adjustment_id,omitempty"`
	inventoryFields
}

// Initialize exactly one variant. Identity, revision and source kind are
// supplied by the authenticated URL and server, never accepted in the body.
func (v *inventoryFields) fields(kind string) map[string]any {
	switch kind {
	case "product":
		v.inventoryProduct = new(inventoryProduct)
		return map[string]any{"name": &v.Name, "sku": &v.SKU, "unit": &v.Unit,
			"category": &v.Category, "currency": &v.Currency, "price_minor": &v.PriceMinor,
			"cost_minor": &v.CostMinor, "opening_milli": &v.OpeningMilli,
			"low_milli": &v.LowMilli, "archived": &v.Archived}
	case "adjustment":
		v.inventoryAdjustment = new(inventoryAdjustment)
		return map[string]any{"product_id": &v.ProductID, "delta_milli": &v.DeltaMilli, "note": &v.Note, "date": &v.Date}
	case "private", "shared":
		v.inventoryTally = new(inventoryTally)
		return map[string]any{"direction": &v.Direction, "stock": &v.Stock, "date": &v.Date, "voided": &v.Voided}
	default:
		return nil
	}
}

func inventoryText(s string, max int, required bool) bool {
	return (!required || strings.TrimSpace(s) != "") && !strings.ContainsRune(s, 0) && utf8.RuneCountInString(s) <= max
}

func parseInventory(kind string, raw []byte) (inventoryInput, bool) {
	var in inventoryInput
	fields := in.fields(kind)
	if fields == nil {
		return in, false
	}
	fields["base_revision"] = &in.BaseRevision
	fields["mutation_id"] = &in.MutationID
	if !decodeBookObject(raw, fields) || !ledgerUUID(in.MutationID) ||
		in.BaseRevision < 0 || in.BaseRevision > maxJavaScriptSafeInteger {
		return in, false
	}
	if kind == "product" {
		return in, inventoryText(in.Name, 100, true) && inventoryText(in.SKU, 50, false) &&
			strings.TrimSpace(in.SKU) == in.SKU && inventoryText(in.Unit, 20, true) && inventoryText(in.Category, 60, false) &&
			currencyCodePattern.MatchString(in.Currency) && in.PriceMinor >= 0 && in.PriceMinor <= maxInventoryPrice &&
			in.CostMinor >= 0 && in.CostMinor <= maxInventoryPrice &&
			in.OpeningMilli >= 0 && in.OpeningMilli <= maxInventoryMilli &&
			in.LowMilli >= 0 && in.LowMilli <= maxInventoryMilli
	}
	date, err := time.Parse(time.DateOnly, in.Date)
	if err != nil || date.Year() < 1900 {
		return in, false
	}
	if kind == "adjustment" {
		return in, in.BaseRevision == 0 && ledgerUUID(in.ProductID) && in.DeltaMilli != 0 &&
			in.DeltaMilli >= -maxInventoryMilli && in.DeltaMilli <= maxInventoryMilli && inventoryText(in.Note, 250, true)
	}
	// Deletions are generated only by the source record's database trigger.
	return in, !in.Voided && !in.Stock.hasCosts() && (in.Direction == "in" || in.Direction == "out") &&
		(in.BaseRevision > 0 || len(in.Stock) > 0)
}
