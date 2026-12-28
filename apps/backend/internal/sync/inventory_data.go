package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	// An ordinary conflict for every client, with a reason for those that read it.
	errInventorySizeLost = fmt.Errorf("the size of a product is missing, open it again and repeat the change: %w", errInventoryConflict)
	errInventorySKU      = errors.New("SKU already in use")
	errInventoryDenied   = errors.New("inventory permission required")
	errInvalidStock      = errors.New("invalid product lines")
)

// Stock uses thousandths of the chosen size (original unit if absent).
// A line price is a
// snapshot in hundredths of the source transaction or tally currency.
// The product's current suggested price never changes an existing line. The
// optional unit cost is in the transaction's settlement currency.
type stockLine struct {
	sizeSnapshot
	CostFactor    int64  `json:"cost_factor,omitempty"`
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
			"unit_cost_minor": &line.UnitCostMinor, "cost_factor": &line.CostFactor,
			"size_id": &line.SizeID, "size": &line.Size, "size_factor": &line.SizeFactor,
		}, "unit_cost_minor", "cost_factor", "size_id", "size", "size_factor") ||
			!ledgerUUID(line.ProductID) || seen[line.ProductID+line.SizeID] || !line.valid(line.Quantity) ||
			(line.CostFactor != 0) != (line.SizeID != "" && line.UnitCostMinor != nil) ||
			line.CostFactor < 0 || line.CostFactor > 1000000 ||
			line.Quantity < 1 || line.Quantity > maxInventoryMilli ||
			line.UnitMinor < 0 || line.UnitMinor > maxInventoryPrice ||
			(line.UnitCostMinor != nil && (*line.UnitCostMinor < 0 || *line.UnitCostMinor > maxInventoryPrice)) {
			return errInvalidStock
		}
		seen[line.ProductID+line.SizeID] = true
	}
	*lines = out
	return nil
}

func (a stockLine) sameMovement(b stockLine) bool {
	return a.sizeSnapshot == b.sizeSnapshot && a.ProductID == b.ProductID && a.Quantity == b.Quantity && a.UnitMinor == b.UnitMinor
}

func (a stockLine) equal(b stockLine) bool {
	if !a.sameMovement(b) || a.CostFactor != b.CostFactor {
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
	costs := make(map[string]stockLine, len(previous))
	for _, line := range previous {
		costs[line.ProductID+line.SizeID] = line
	}
	for i := range result {
		if result[i].UnitCostMinor == nil {
			old := costs[result[i].ProductID+result[i].SizeID]
			result[i].UnitCostMinor = old.UnitCostMinor
			result[i].CostFactor = old.CostFactor
		}
	}
	return result
}

// The same book lock protects catalog edits, tally links and transactions.
// A new line must reference an active product in THIS book. A correction can
// keep or remove an existing archived line. Restore it before changing quantity.
// Negative on-hand stock is permitted: an offline sale is still real money.
func checkStockProducts(ctx context.Context, tx pgx.Tx, vault string, lines, previous stockLines) error {
	_, err := validatedStockProducts(ctx, tx, vault, lines, previous)
	return err
}

func validatedStockProducts(ctx context.Context, tx pgx.Tx, vault string, lines, previous stockLines) (map[string]inventoryProduct, error) {
	if len(lines) == 0 {
		return nil, nil
	}
	ids := make([]string, 0, len(lines))
	for _, line := range lines {
		ids = append(ids, line.ProductID)
	}
	rows, err := tx.Query(ctx, `SELECT id::text,data FROM inventory_records
 WHERE vault_id=$1::uuid AND kind='product' AND is_current AND id=ANY($2::uuid[])`, vault, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	products := make(map[string]inventoryProduct, len(lines))
	for rows.Next() {
		var id string
		var product inventoryProduct
		if err = rows.Scan(&id, &product); err != nil {
			return nil, err
		}
		products[id] = product
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, line := range lines {
		product, exists := products[line.ProductID]
		if !exists {
			return nil, errStockProductMissing
		}
		key := line.ProductID + line.SizeID
		if line.SizeID == "" {
			key += product.original().ID
		}
		if seen[key] {
			return nil, errInventoryConflict
		}
		seen[key] = true
		retained := false
		for _, old := range previous {
			if old.ProductID == line.ProductID && old.sizeSnapshot == line.sizeSnapshot && old.Quantity == line.Quantity {
				retained = true
				break
			}
		}
		if (product.Archived && !retained) || !product.accepts(line, retained) {
			return nil, errInventoryConflict
		}
	}
	return products, nil
}

// Cost is per original catalog unit. Round once to the nearest hundredth,
// just as the size price suggestion does. Both factors are bounded at 1e6.
func firstPurchaseCost(product inventoryProduct, currency string, line stockLine) int64 {
	if product.CostMinor != 0 || product.Currency != currency || line.UnitMinor <= 0 {
		return 0
	}
	cost := line.UnitMinor
	if line.SizeFactor > 0 {
		cost = (cost*product.original().Factor + line.SizeFactor/2) / line.SizeFactor
	}
	if cost > maxInventoryPrice {
		return 0
	}
	return cost
}

// The book write lock serializes purchases and product changes. A new
// inventory revision reaches every client without changing the wire format.
func fillPurchaseCosts(ctx context.Context, tx pgx.Tx, vault, account string, input transactionInput, products map[string]inventoryProduct) error {
	for _, line := range input.Stock {
		cost := firstPurchaseCost(products[line.ProductID], input.Currency, line)
		if cost == 0 {
			continue
		}
		_, err := tx.Exec(ctx, `WITH prior AS (
 UPDATE inventory_records SET is_current=false
 WHERE vault_id=$1::uuid AND kind='product' AND id=$2::uuid AND is_current
   AND data->>'cost_minor'='0' AND data->>'currency'=$3
 RETURNING revision,data
)
INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,account_id,kind,id,data)
 SELECT $1::uuid,next_inventory_revision($1::uuid),revision,gen_random_uuid(),$4::uuid,
        'product',$2::uuid,jsonb_set(data,'{cost_minor}',to_jsonb($5::bigint)) FROM prior`,
			vault, line.ProductID, input.Currency, account, cost)
		if err != nil {
			return err
		}
	}
	return nil
}

type inventoryProduct struct {
	Sizes        []inventorySize `json:"sizes,omitempty"`
	Name         string          `json:"name"`
	SKU          string          `json:"sku"`
	Unit         string          `json:"unit"`
	Category     string          `json:"category"`
	Currency     string          `json:"currency"`
	PriceMinor   int64           `json:"price_minor"`
	CostMinor    int64           `json:"cost_minor"`
	OpeningMilli int64           `json:"opening_milli"`
	LowMilli     int64           `json:"low_milli"`
	Archived     bool            `json:"archived"`
}
type inventoryAdjustment struct {
	sizeSnapshot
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
		return map[string]any{"sizes": &v.Sizes, "name": &v.Name, "sku": &v.SKU, "unit": &v.Unit,
			"category": &v.Category, "currency": &v.Currency, "price_minor": &v.PriceMinor,
			"cost_minor": &v.CostMinor, "opening_milli": &v.OpeningMilli,
			"low_milli": &v.LowMilli, "archived": &v.Archived}
	case "adjustment":
		v.inventoryAdjustment = new(inventoryAdjustment)
		return map[string]any{"product_id": &v.ProductID, "size_id": &v.SizeID, "size": &v.Size, "size_factor": &v.SizeFactor, "delta_milli": &v.DeltaMilli, "note": &v.Note, "date": &v.Date}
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
	if !decodeBookObject(raw, fields, "sizes", "size", "size_id", "size_factor") || !ledgerUUID(in.MutationID) ||
		in.BaseRevision < 0 || in.BaseRevision > maxJavaScriptSafeInteger {
		return in, false
	}
	if kind == "product" {
		return in, in.validSizes() && inventoryText(in.Name, 100, true) && inventoryText(in.SKU, 50, false) &&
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
		return in, in.valid(in.DeltaMilli) && in.BaseRevision == 0 && ledgerUUID(in.ProductID) && in.DeltaMilli != 0 &&
			in.DeltaMilli >= -maxInventoryMilli && in.DeltaMilli <= maxInventoryMilli && inventoryText(in.Note, 250, true)
	}
	// Deletions are generated only by the source record's database trigger.
	return in, !in.Voided && !in.Stock.hasCosts() && (in.Direction == "in" || in.Direction == "out") &&
		(in.BaseRevision > 0 || len(in.Stock) > 0)
}
