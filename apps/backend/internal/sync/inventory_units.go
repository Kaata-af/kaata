package sync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

type inventorySize struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Factor  int64  `json:"factor"`
	Price   *int64 `json:"price_minor,omitempty"`
	Retired bool   `json:"retired,omitempty"`
}

func (s *inventorySize) UnmarshalJSON(raw []byte) error {
	if !decodeBookObject(raw, map[string]any{"id": &s.ID, "name": &s.Name, "factor": &s.Factor,
		"price_minor": &s.Price, "retired": &s.Retired}, "price_minor", "retired") ||
		!ledgerUUID(s.ID) || !inventoryText(s.Name, 20, true) || strings.TrimSpace(s.Name) != s.Name ||
		s.Factor < 1 || s.Factor > 1000000 || (s.Price != nil && (*s.Price < 0 || *s.Price > maxInventoryPrice)) {
		return errInvalidStock
	}
	return nil
}

func (p inventoryProduct) original() inventorySize {
	for _, s := range p.Sizes {
		if !s.Retired && s.Name == p.Unit {
			return s
		}
	}
	return inventorySize{Factor: 1}
}
func (p inventoryProduct) validSizes() bool {
	if p.Sizes == nil {
		return true
	}
	if len(p.Sizes) < 1 || len(p.Sizes) > 12 {
		return false
	}
	seen, labels := map[string]bool{}, map[string]bool{}
	var last int64
	retired := false
	for _, s := range p.Sizes {
		if seen[s.ID] {
			return false
		}
		seen[s.ID] = true
		if s.Retired {
			retired = true
			continue
		}
		name := strings.ToLower(s.Name)
		if retired || labels[name] || (last == 0 && s.Factor != 1) || (last != 0 && (s.Factor <= last || s.Factor%last != 0)) {
			return false
		}
		last = s.Factor
		labels[name] = true
	}
	original := p.original()
	return len(labels) >= 1 && original.ID != "" && original.Price == nil && p.OpeningMilli*original.Factor%1000 == 0
}

type sizeSnapshot struct {
	SizeID     string `json:"size_id,omitempty"`
	Size       string `json:"size,omitempty"`
	SizeFactor int64  `json:"size_factor,omitempty"`
}

func (s sizeSnapshot) valid(q int64) bool {
	return s == (sizeSnapshot{}) || (ledgerUUID(s.SizeID) && inventoryText(s.Size, 20, true) && strings.TrimSpace(s.Size) == s.Size && s.SizeFactor >= 1 && s.SizeFactor <= 1000000 && q%1000 == 0)
}
func (p inventoryProduct) accepts(l stockLine, retained bool) bool {
	if l.SizeID == "" {
		return len(p.Sizes) == 0 || l.Quantity*p.original().Factor%1000 == 0
	}
	for _, s := range p.Sizes {
		if s.ID == l.SizeID && s.Factor == l.SizeFactor && (!s.Retired || retained) &&
			(l.CostFactor == 0 || l.CostFactor == p.original().Factor) {
			return true
		}
	}
	return false
}

// A page from before the sizes sends a purchase of two trays back as "2", which
// means two of the original unit. The amount can't be trusted then, because the
// page also showed it that way, so the change is refused instead of guessed. An
// amount without a size stays fine where one is stored already, or where every
// size of the product is still there.
func (lines stockLines) loseSizes(previous stockLines) bool {
	has := func(all stockLines, product, size string) bool {
		return slices.ContainsFunc(all, func(l stockLine) bool { return l.ProductID == product && l.SizeID == size })
	}
	for _, line := range lines {
		if line.SizeID != "" || has(previous, line.ProductID, "") {
			continue
		}
		for _, old := range previous {
			if old.ProductID == line.ProductID && !has(lines, old.ProductID, old.SizeID) {
				return true
			}
		}
	}
	return false
}

// Product edits and movement admissions serialize on the book lock. Include
// all prior revisions so a reversal or deletion cannot unlock a conversion.
func checkSizeChange(ctx context.Context, tx pgx.Tx, vault, id string, old, next *inventoryProduct) error {
	if old == nil {
		if len(next.Sizes) == 1 || len(next.Sizes) > 0 && next.Sizes[1].Retired {
			return errInventoryConflict
		}
		return nil
	}
	if old.Sizes == nil && next.Sizes == nil {
		return nil
	}
	if old.Sizes != nil && next.Sizes == nil {
		return errInventorySizeLost
	}
	if old.Sizes == nil && (len(next.Sizes) < 2 || next.Sizes[1].Retired) {
		return errInventoryConflict
	}
	changed := old.Sizes == nil || old.original().ID != next.original().ID
	byID := map[string]inventorySize{}
	for _, s := range next.Sizes {
		byID[s.ID] = s
	}
	for _, s := range old.Sizes {
		if byID[s.ID].Factor != s.Factor {
			changed = true
		}
	}
	if !changed {
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT COALESCE(size_id,''),bool_or(milli*$3::bigint%1000<>0)
 FROM inventory_size_history($1,$2) GROUP BY size_id`, vault, id, next.original().Factor)
	if err != nil {
		return err
	}
	defer rows.Close()
	used := map[string]bool{}
	for rows.Next() {
		var key string
		var fractional bool
		if err := rows.Scan(&key, &fractional); err != nil {
			return err
		}
		if key == "" && fractional {
			return errInventoryConflict
		}
		used[key] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if old.Sizes != nil && (len(used) > 0 || old.OpeningMilli != 0) && (old.original().ID != next.original().ID || old.original().Factor != next.original().Factor) {
		return errInventoryConflict
	}
	for _, s := range old.Sizes {
		if used[s.ID] && byID[s.ID].Factor != s.Factor {
			return errInventoryConflict
		}
	}
	return nil
}

// The first size in a book can't be taken back and closes Inventory on every
// member's older phone, so only the owner may add it. After that, anyone who
// manages the goods may. The caller holds the book lock.
func checkSizesAllowed(ctx context.Context, tx pgx.Tx, vault, account string) error {
	var allowed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_records WHERE vault_id=$1 AND is_current AND kind='product' AND data ? 'sizes')
 OR EXISTS(SELECT 1 FROM vault_members WHERE vault_id=$1 AND account_id=$2 AND role='owner' AND accepted_at IS NOT NULL AND revoked_at IS NULL)`,
		vault, account).Scan(&allowed)
	if err == nil && !allowed {
		return errInventoryConflict
	}
	return err
}

type legacyUnitsKey struct{}
type legacyWriteKey struct{}
type browserKey struct{}

var errLegacyUnitVisibility = errors.New("update Kaata to view this book with inventory sizes")
var errLegacyUnitsWrite = errors.New("update Kaata to sync inventory sizes")
var errOldPageUnits = fmt.Errorf("reload this page to save here: %w", errLegacyUnitsWrite)

// An old phone keeps its work and tries again. So does an old page, and with
// 426 it also offers to reload, which is all it needs.
func writeUnitsUpgrade(w http.ResponseWriter, err error) {
	status := http.StatusServiceUnavailable
	if errors.Is(err, errOldPageUnits) {
		status = http.StatusUpgradeRequired
	}
	httpx.ErrorCode(w, status, "inventory_upgrade_required", err.Error())
}

func unitsContext(r *http.Request) context.Context {
	ctx := context.WithValue(r.Context(), legacyWriteKey{}, r.Method != "GET")
	ctx = context.WithValue(ctx, browserKey{}, r.Header.Get("Origin") != "")
	return context.WithValue(ctx, legacyUnitsKey{}, !httpx.KnowsInventorySizes(r))
}
func checkLegacyUnits(ctx context.Context, tx pgx.Tx, vault string, denial error) error {
	if ctx.Value(legacyUnitsKey{}) != true {
		return nil
	}
	var enabled bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_records WHERE vault_id=$1 AND is_current AND kind='product' AND data ? 'sizes')`, vault).Scan(&enabled)
	if err != nil {
		return err
	}
	if enabled {
		// If another phone activated sizes between GET and PUT, a permanent
		// rejection would mark an unsent sale as blocked. Ask for a retry.
		if ctx.Value(legacyWriteKey{}) == true {
			if ctx.Value(browserKey{}) == true {
				return errOldPageUnits
			}
			return errLegacyUnitsWrite
		}
		return denial
	}
	return nil
}

// Offer the owner a preflight without exposing device IDs or credentials.
type unitDevice struct {
	Account  string `json:"account_id"`
	Platform string `json:"platform"`
	Version  string `json:"version"`
}

func (s *Service) unitDevices(ctx context.Context, vault, account, device string) ([]unitDevice, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	role, _, err := activeBookSeat(ctx, tx, vault, account, device, false)
	if err != nil {
		return nil, err
	}
	if role != "owner" {
		return nil, errInventoryDenied
	}
	rows, err := tx.Query(ctx, `SELECT m.account_id::text,COALESCE(i.platform,''),COALESCE(i.app_version,'')
 FROM vault_members m LEFT JOIN installs i ON i.account_id=m.account_id AND i.account_deleted_at IS NULL
 AND i.platform IN ('ios','android') AND EXISTS(SELECT 1 FROM auth_credentials c
 WHERE c.install_id=i.install_id AND c.account_id=i.account_id AND c.revoked_at IS NULL)
 WHERE m.vault_id=$1 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
 ORDER BY m.account_id,i.platform,i.app_version`, vault)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	devices := []unitDevice{}
	for rows.Next() {
		var d unitDevice
		if err = rows.Scan(&d.Account, &d.Platform, &d.Version); err != nil {
			return nil, err
		}
		devices = append(devices, d)
	}
	return devices, rows.Err()
}
