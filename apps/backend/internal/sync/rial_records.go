package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"math/big"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	rt "github.com/matee/kaata-backend/internal/redenomination"
)

// Read every independent revision stream in the same transaction. Identifiers
// and JSON remain untouched except for explicitly enumerated monetary fields.
const rialRowsSQL = `
SELECT 'sale',kind,id::text,revision,to_jsonb(t) FROM book_transactions t WHERE vault_id=$1 AND is_current
UNION ALL SELECT 'inventory',kind,id::text,revision,data FROM inventory_records WHERE vault_id=$1 AND is_current
UNION ALL SELECT 'cash',kind,id,revision,data FROM cashbook_records WHERE vault_id=$1 AND is_current
UNION ALL SELECT 'hawala','',id::text,revision,data||jsonb_build_object('cancelled',cancelled) FROM book_hawalas WHERE vault_id=$1
UNION ALL SELECT 'limit',currency,relationship_id::text,updated_at_ms,to_jsonb(l) FROM customer_credit_limits l WHERE vault_id=$1
UNION ALL SELECT 'alert','',relationship_id::text,updated_at_ms,jsonb_build_object('groups',groups) FROM customer_credit_alerts WHERE vault_id=$1
UNION ALL SELECT 'rates','','',revision,data FROM exchange_rate_settings WHERE vault_id=$1
ORDER BY 1,2,3`

// Event-backed units come from the projection we already have in memory.
const rialUsedSQL = `SELECT EXISTS (SELECT 1 FROM book_transactions WHERE vault_id=$1 AND currency='IRR')
 OR EXISTS (SELECT 1 FROM book_hawalas WHERE vault_id=$1 AND data->>'currency'='IRR')
 OR EXISTS (SELECT 1 FROM cashbook_records WHERE vault_id=$1 AND (id LIKE 'IRR-%' OR data->>'currency'='IRR' OR data->>'from_currency'='IRR' OR data->>'to_currency'='IRR'))
 OR EXISTS (SELECT 1 FROM inventory_records WHERE vault_id=$1 AND data->>'currency'='IRR')
 OR EXISTS (SELECT 1 FROM customer_credit_limits WHERE vault_id=$1 AND currency='IRR')
 OR EXISTS (SELECT 1 FROM customer_credit_alerts WHERE vault_id=$1 AND groups @> '[{"conditions":[{"currency":"IRR"}]}]')
 OR EXISTS (SELECT 1 FROM tabs t JOIN tab_parties p ON p.tab_id=t.id WHERE p.vault_id=$1 AND t.currency='IRR')`

type rialRow struct {
	Source, Kind, ID string
	Revision         int64
	Data             map[string]any
}

func (r rialRow) key() string { return r.Source + "/" + r.Kind + "/" + r.ID }
func rialRows(ctx context.Context, tx pgx.Tx, vault string) ([]rialRow, error) {
	rows, err := tx.Query(ctx, rialRowsSQL, vault)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []rialRow
	for rows.Next() {
		var r rialRow
		var data []byte
		if err := rows.Scan(&r.Source, &r.Kind, &r.ID, &r.Revision, &data); err != nil {
			return nil, err
		}
		d := json.NewDecoder(bytes.NewReader(data))
		d.UseNumber()
		if err := d.Decode(&r.Data); err != nil {
			return nil, err
		}
		list = append(list, r)
	}
	return list, rows.Err()
}
func number(v any) int64 {
	switch x := v.(type) {
	case json.Number:
		n, err := x.Int64()
		if err != nil {
			return -1
		}
		return n
	case int64:
		return x
	}
	return 0
}
func objects(v any) []map[string]any {
	a, _ := v.([]any)
	out := make([]map[string]any, 0, len(a))
	for _, x := range a {
		m, _ := x.(map[string]any)
		out = append(out, m)
	}
	return out
}
func str(v any) string { s, _ := v.(string); return s }
func rialDay(ms int64, offset int) string {
	return time.UnixMilli(ms).UTC().Add(time.Duration(offset) * time.Minute).Format("2006-01-02")
}

type rialWork struct {
	Rows    []rialRow
	Before  []rialRow
	Changed map[string]bool
	Preview *rialPreview
	From    string
	Offset  int
}

func (w *rialWork) block(id, reason string) {
	if slices.Contains(w.Preview.Blocks, rt.Block{ID: id, Reason: reason}) {
		return
	}
	w.Preview.Blocks = append(w.Preview.Blocks, rt.Block{ID: id, Reason: reason})
}

// Removed records retain their original amount and unit for history and undo.
func (r rialRow) removed() bool {
	return r.Data["deleted"] == true || r.Data["voided"] == true || r.Data["cancelled"] == true
}

func (w *rialWork) convertRows(p *Projection) {
	to := rt.Other(w.From)
	for i := range w.Rows {
		r := &w.Rows[i]
		if r.removed() {
			continue
		}
		if r.Source == "cash" && r.Kind == "private" {
			if e := p.Entries[r.ID]; e != nil && (e.IsDeleted || e.DeletedAt != nil) {
				continue
			}
		}
		key := r.key()
		m := r.Data
		unit := str(m["currency"])
		if r.Source == "cash" && r.Kind == "day" {
			unit, _, _ = strings.Cut(r.ID, "-")
		}
		if r.Source == "inventory" && r.Kind == "private" {
			if x := p.Entries[r.ID]; x != nil {
				unit = x.Currency
			} else {
				w.block(key, "link")
			}
		}
		change := func(m map[string]any, fields ...string) {
			w.Changed[key] = true
			for _, k := range fields {
				if m[k] == nil {
					continue
				}
				n, reason := rt.Scale(w.From, number(m[k]))
				if reason != "" {
					w.block(key+"/"+k, reason)
					continue
				}
				m[k] = n
			}
		}
		if r.Kind == "exchange" && r.Source == "cash" {
			for _, side := range []string{"from", "to"} {
				if m[side+"_currency"] == w.From {
					change(m, side+"_minor")
					m[side+"_currency"] = to
				}
			}
			if m["from_currency"] == m["to_currency"] {
				w.block(key, "exchange")
			}
			continue
		}
		if r.Source == "alert" {
			for _, g := range objects(m["groups"]) {
				seen := map[string]bool{}
				for _, cond := range objects(g["conditions"]) {
					if cond["currency"] == w.From {
						change(cond, "threshold_minor")
						cond["currency"] = to
					}
					u := str(cond["currency"])
					if seen[u] {
						w.block(key, "policy")
					}
					seen[u] = true
				}
			}
			continue
		}
		if unit != w.From {
			continue
		}
		w.Changed[key] = true
		if m["currency"] != nil {
			m["currency"] = to
		}
		switch r.Source {
		case "limit":
			change(m, "max_collect_minor", "max_pay_minor")
			r.Kind = to
		case "rates": // pair keys already use Toman
		case "hawala":
			change(m, "amount_minor", "commission_minor")
			var h hawalaInput
			b, _ := json.Marshal(m)
			if json.Unmarshal(b, &h) != nil {
				w.block(key, "link")
			}
			if _, _, ok := h.sideAmounts(); !ok {
				w.block(key, "range")
			}
		case "inventory":
			change(m, "price_minor", "cost_minor")
			for _, s := range objects(m["sizes"]) {
				change(s, "price_minor")
			}
		case "sale":
			change(m, "amount_minor")
			if b, ok := m["bill"].(map[string]any); ok {
				change(b, "paid_minor", "discount_minor")
				for _, l := range objects(b["items"]) {
					change(l, "unit_minor", "unit_cost_minor")
					delete(l, "price_quote") // The printed quote used the previous bill currency.
				}
				raw, _ := json.Marshal(b)
				var bill transactionBill
				if json.Unmarshal(raw, &bill) != nil || !bill.matches(number(m["amount_minor"])) {
					w.block(key, "bill")
				}
			}
		case "cash":
			change(m, "opening_minor", "counted_minor", "amount_minor")
			if r.Kind == "day" {
				r.ID = to + strings.TrimPrefix(r.ID, w.From)
			}
		}
		for _, s := range objects(m["stock"]) {
			change(s, "unit_minor", "unit_cost_minor")
		}
	}
	seen := map[string]bool{}
	for _, r := range w.Rows {
		if seen[r.key()] {
			w.block(r.key(), "collision")
		}
		seen[r.key()] = true
	}
}

func (w *rialWork) atoms(p *Projection, rows []rialRow) []rt.Atom {
	var out []rt.Atom
	add := func(id, unit, side, group string, n int64) {
		if rt.Other(unit) != "" {
			out = append(out, rt.Atom{ID: id, Unit: unit, Minor: n, Group: group, Side: side})
		}
	}
	marks := map[string]map[string]any{}
	stock := map[string]bool{}
	transfers := map[string][]string{}
	onhand := map[string]int64{}
	factor := map[string]int64{}
	for _, r := range rows {
		m := r.Data
		if !r.removed() && r.Source == "inventory" && r.Kind == "product" {
			var product inventoryProduct
			b, _ := json.Marshal(m)
			if json.Unmarshal(b, &product) != nil {
				w.block(r.key(), "stock")
				continue
			}
			factor[r.ID] = product.original().Factor
			onhand[r.ID] = product.OpeningMilli * factor[r.ID]
		}
	}
	for _, r := range rows {
		m := r.Data
		if r.removed() {
			continue
		}
		id := r.key()
		u := str(m["currency"])
		switch r.Source {
		case "inventory", "sale":
			if r.Source == "inventory" && r.Kind == "private" {
				stock[r.ID] = true
			}
			if r.Kind == "adjustment" {
				k := str(m["product_id"])
				f := number(m["size_factor"])
				if f == 0 {
					f = factor[k]
				}
				onhand[k] += number(m["delta_milli"]) * f
			}
			for idx, l := range objects(m["stock"]) {
				k := str(l["product_id"])
				if r.Source == "sale" && r.Kind == "sale" && l["unit_cost_minor"] != nil {
					// A fractional cost can change the rounding of a sale even
					// when the unit cost is exactly representable.
					n := new(big.Int).Mul(big.NewInt(number(l["qty_milli"])), big.NewInt(number(l["unit_cost_minor"])))
					den := big.NewInt(1000)
					if size := number(l["size_factor"]); size > 0 {
						div := number(l["cost_factor"])
						if div < 1 {
							w.block(id, "stock")
							continue
						}
						n.Mul(n, big.NewInt(size))
						den.Mul(den, big.NewInt(div))
					}
					n.Add(n, new(big.Int).Quo(den, big.NewInt(2)))
					n.Quo(n, den)
					if !n.IsInt64() {
						w.block(id, "range")
						continue
					}
					add(id, u, "cost", fmt.Sprintf("%s/%d", id, idx), n.Int64())
				}
				f := number(l["size_factor"])
				if f == 0 {
					f = factor[k]
				}
				q := number(l["qty_milli"]) * f
				if r.Kind == "sale" || m["direction"] == "out" {
					q = -q
				}
				onhand[k] += q
			}
			if r.Source != "sale" {
				continue
			}
			n := number(m["amount_minor"])
			if b, ok := m["bill"].(map[string]any); ok {
				paid := number(b["paid_minor"])
				if k := str(b["entry_id"]); k != "" {
					e := p.Entries[k]
					if e == nil || e.Currency != u || !e.BillBalance || e.IsDeleted || e.RelationshipID != b["relationship_id"] {
						w.block(id, "link")
					} else if v, err := credit.Minor(e.AmountAFN.String()); err != nil || v != n-paid {
						w.block(id, "link")
					}
				}
				n = paid
				for j, l := range objects(b["items"]) {
					q, price := number(l["qty_milli"]), number(l["unit_minor"])
					if price <= 0 || q > (rt.Max*1000+499)/price {
						w.block(id, "bill")
						continue
					}
					if cost := number(l["unit_cost_minor"]); cost > 0 {
						if q > (rt.Max*1000+499)/cost {
							w.block(id, "bill")
							continue
						}
						add(id, u, "cost", fmt.Sprintf("%s/manual/%d", id, j), (q*cost+500)/1000)
					}
					add(fmt.Sprintf("%s/%d", id, j), u, "line", fmt.Sprintf("%s/%d", id, j), (q*price+500)/1000)
				}
			}
			if m["payment_method"] == "cash" && n != 0 {
				side := "out"
				if r.Kind == "sale" || r.Kind == "income" {
					side = "in"
				}
				add(id, u, side, str(m["occurred_on"]), n)
			}
		case "cash":
			switch r.Kind {
			case "private":
				marks[r.ID] = m
			case "day":
				u, d, _ := strings.Cut(r.ID, "-")
				for _, k := range []string{"opening", "counted"} {
					if m[k+"_minor"] != nil {
						add(id, u, k, d, number(m[k+"_minor"]))
					}
				}
			case "exchange":
				if m["voided"] != true {
					add(id, str(m["from_currency"]), "out", str(m["date"]), number(m["from_minor"]))
					add(id, str(m["to_currency"]), "in", str(m["date"]), number(m["to_minor"]))
				}
			}
		case "hawala":
			var h hawalaInput
			b, _ := json.Marshal(m)
			if json.Unmarshal(b, &h) != nil {
				w.block(id, "link")
				continue
			}
			a, z, ok := h.sideAmounts()
			if !ok {
				w.block(id, "range")
				continue
			}
			d := rialDay(h.OccurredAt, w.Offset)
			if h.Sender.method() == "cash" {
				add(id, u, "in", d, a)
			}
			if h.Recipient.method() == "cash" {
				add(id, u, "out", d, z)
			}
		}
	}
	for _, r := range rows {
		if r.removed() || r.Source != "inventory" || r.Kind != "product" || r.Data["archived"] == true || onhand[r.ID] <= 0 || factor[r.ID] <= 0 {
			continue
		}
		v := new(big.Int).Mul(big.NewInt(onhand[r.ID]), big.NewInt(number(r.Data["cost_minor"])))
		den := big.NewInt(factor[r.ID] * 1000)
		v.Add(v, big.NewInt(factor[r.ID]*500))
		v.Quo(v, den)
		if !v.IsInt64() {
			w.block(r.key(), "range")
			continue
		}
		add(r.ID, str(r.Data["currency"]), "value", r.ID, v.Int64())
	}
	for _, id := range slices.Sorted(maps.Keys(p.Entries)) {
		x := p.Entries[id]
		if x.IsDeleted || x.DeletedAt != nil {
			continue
		}
		n, err := credit.Minor(x.AmountAFN.String())
		if err != nil {
			w.block(id, "range")
			continue
		}
		side := "give"
		dir := "out"
		if x.Type == "payment" {
			side = "receive"
			dir = "in"
		}
		if x.DisputedAt != nil {
			side = ""
		}
		add(id, x.Currency, side, x.RelationshipID, n)
		if side == "" {
			continue
		}
		if x.TransferID != "" {
			if x.BalanceExchange != "" {
				transfers[x.TransferID] = append(transfers[x.TransferID], x.Currency)
			}
			continue
		}
		if x.BillBalance || x.HawalaID != "" || stock[id] {
			continue
		}
		m := marks[id]
		if derefStr(x.ReceiptMethod) == "cash" || m["cash"] == true && m["direction"] == dir && m["currency"] == x.Currency && number(m["amount_minor"]) == n && number(m["occurred_at_ms"]) == x.CreatedAt {
			add(id, x.Currency, dir, rialDay(x.CreatedAt, w.Offset), n)
		}
	}
	for id, pair := range transfers {
		if len(pair) != 2 || pair[0] == pair[1] {
			w.block(id, "exchange")
		}
	}
	return out
}
