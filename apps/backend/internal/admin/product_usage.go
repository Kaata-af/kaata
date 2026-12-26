package admin

import (
	"context"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// Who uses Inventory, Roznamcha and Hawala, so the operator can follow up. It
// counts what people wrote: it knows how often and when, never what is in a
// record. No amounts, product names or customers leave the database here.

var products = []string{"inventory", "roznamcha", "hawala"}

const (
	usageDays  = 90
	usageWeeks = 12
)

// productRecordsCTE is one row for each time somebody saved something. A new
// record says what it was, and a change to an old one is an "edit". A sale of
// products belongs to both the inventory and the roznamcha.
const productRecordsCTE = `
	eligible_vaults AS (
	  SELECT vault_id FROM vaults
	  WHERE purged_at IS NULL AND vault_id::text NOT IN (SELECT id FROM outreach_exclusions WHERE kind = 'vault')
	), eligible_accounts AS (
	  SELECT id FROM accounts
	  WHERE disabled_at IS NULL AND pending_delete_at IS NULL
	    AND id::text NOT IN (SELECT id FROM report_excluded_accounts)
	), product_records AS (
	  SELECT r.* FROM (
	    SELECT 'roznamcha' AS product, account_id, vault_id, recorded_at,
	      CASE WHEN base_revision = 0 THEN kind ELSE 'edit' END AS what
	    FROM book_transactions
	    UNION ALL
	    SELECT 'roznamcha', account_id, vault_id, recorded_at,
	      CASE WHEN base_revision > 0 THEN 'edit' WHEN kind = 'day' THEN 'count' WHEN kind = 'exchange' THEN 'exchange' ELSE 'cash' END
	    FROM cashbook_records
	    UNION ALL
	    SELECT 'inventory', account_id, vault_id, recorded_at,
	      CASE WHEN base_revision > 0 THEN 'edit' WHEN kind = 'product' THEN 'product' ELSE 'stock' END
	    FROM inventory_records
	    UNION ALL
	    SELECT 'inventory', account_id, vault_id, recorded_at,
	      CASE WHEN base_revision = 0 THEN 'stock_' || kind ELSE 'edit' END
	    FROM book_transactions WHERE stock <> '[]'::jsonb
	    UNION ALL
	    SELECT 'hawala', account_id, vault_id, recorded_at,
	      CASE WHEN action = 'create' THEN data->>'direction' ELSE action END
	    FROM book_hawala_history
	  ) r
	  JOIN eligible_accounts a ON a.id = r.account_id
	  JOIN eligible_vaults v ON v.vault_id = r.vault_id
	)`

// ProductUsageRow is one customer in one product.
type ProductUsageRow struct {
	AccountID     string         `json:"account_id"`
	Product       string         `json:"product"`
	Stage         string         `json:"stage"`
	FirstAt       string         `json:"first_at"`
	LastAt        string         `json:"last_at"`
	Days          int            `json:"days"`
	Records       int            `json:"records"`
	Days30        int            `json:"days_30"`
	Records30     int            `json:"records_30"`
	RecordsBefore int            `json:"records_before"` // the 30 days before those
	Weeks         []int          `json:"weeks"`          // records per seven days, oldest first
	Parts         map[string]int `json:"parts"`          // what they saved in the last 90 days
	Kaatas        []string       `json:"kaatas"`
}

type ProductTotals struct {
	Product string `json:"product"`
	// Customers who saved something in each period, and in the one before it.
	Active7        int            `json:"active_7"`
	Active7Before  int            `json:"active_7_before"`
	Active30       int            `json:"active_30"`
	Active30Before int            `json:"active_30_before"`
	New30          int            `json:"new_30"`
	Ever           int            `json:"ever"`
	Stages         map[string]int `json:"stages"`
	// Customers per day for 90 days. Today is not over yet.
	Daily []int `json:"daily"`
}

type ProductUsage struct {
	GeneratedAt string                    `json:"generated_at"`
	Today       string                    `json:"today"`
	Products    []ProductTotals           `json:"products"`
	Rows        []ProductUsageRow         `json:"rows"`
	People      map[string]CustomerPerson `json:"people"`
}

// usageStage says in one word where a customer stands with a product. quiet is
// how many days ago they last saved something.
func usageStage(days, sinceFirst, quiet int) string {
	switch {
	case quiet > 7 && days <= 2:
		return "tried" // looked at it and never came back
	case quiet > 30:
		return "stopped"
	case quiet > 7:
		return "quiet" // the ones worth a message today
	case sinceFirst <= 14:
		return "new"
	}
	return "active"
}

// usageDay is one day a customer used a product: how many days ago, and how much.
type usageDay struct{ back, records int }

// readProductUsage reads every customer's use of every product, or of one
// customer when account is set.
func (s *Service) readProductUsage(ctx context.Context, tx pgx.Tx, now time.Time, account string) ([]ProductUsageRow, [][]usageDay, error) {
	rows, err := tx.Query(ctx, `
		WITH `+reportExclusionCTEs+`, `+productRecordsCTE+`
		SELECT product, account_id::text, $2::date - day, what, (SELECT name FROM vaults v WHERE v.vault_id = r.vault_id),
		  GROUPING(day), GROUPING(what), COUNT(*), MIN(recorded_at), MAX(recorded_at)
		FROM (
		  SELECT product, account_id, vault_id, recorded_at, (recorded_at AT TIME ZONE 'Asia/Kabul')::date AS day,
		    CASE WHEN recorded_at > $3::timestamptz - INTERVAL '90 days' THEN what END AS what
		  FROM product_records WHERE $4 = '' OR account_id::text = $4
		) r
		WHERE day <= $2::date
		GROUP BY GROUPING SETS ((product, account_id, day), (product, account_id, what), (product, account_id, vault_id))
		ORDER BY 2, 1, 6, 7, 8 DESC, 5
	`, s.operatorAccountIDs, now.In(kabul).Format(time.DateOnly), now, account)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	type usage struct {
		row         ProductUsageRow
		first, last time.Time
		days        []usageDay
	}
	var list []*usage
	for rows.Next() {
		var product, id string
		var back *int
		var what, kaata *string
		var notDay, notWhat, records int
		var first, last time.Time
		if err := rows.Scan(&product, &id, &back, &what, &kaata, &notDay, &notWhat, &records, &first, &last); err != nil {
			return nil, nil, err
		}
		if n := len(list); n == 0 || list[n-1].row.AccountID != id || list[n-1].row.Product != product {
			list = append(list, &usage{first: first, last: last, row: ProductUsageRow{
				AccountID: id, Product: product, Weeks: make([]int, usageWeeks), Parts: map[string]int{}, Kaatas: []string{},
			}})
		}
		u := list[len(list)-1]
		switch {
		case notDay == 0:
			u.row.Days++
			u.row.Records += records
			if first.Before(u.first) {
				u.first = first
			}
			if last.After(u.last) {
				u.last = last
			}
			if *back < 30 {
				u.row.Days30++
				u.row.Records30 += records
			} else if *back < 60 {
				u.row.RecordsBefore += records
			}
			if week := usageWeeks - 1 - *back/7; week >= 0 {
				u.row.Weeks[week] += records
			}
			u.days = append(u.days, usageDay{*back, records})
		case notWhat == 0:
			if what != nil {
				u.row.Parts[*what] = records
			}
		case kaata != nil:
			u.row.Kaatas = append(u.row.Kaatas, *kaata)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	slices.SortStableFunc(list, func(a, b *usage) int { return b.last.Compare(a.last) })
	out, days := make([]ProductUsageRow, len(list)), make([][]usageDay, len(list))
	for i, u := range list {
		sinceFirst, quiet := 0, u.days[0].back
		for _, day := range u.days {
			sinceFirst, quiet = max(sinceFirst, day.back), min(quiet, day.back)
		}
		u.row.FirstAt, u.row.LastAt = isoTime(&u.first), isoTime(&u.last)
		u.row.Stage = usageStage(u.row.Days, sinceFirst, quiet)
		out[i], days[i] = u.row, u.days
	}
	return out, days, nil
}

func (s *Service) GetProductUsage(ctx context.Context) (ProductUsage, error) {
	now := s.now()
	out := ProductUsage{GeneratedAt: now.UTC().Format(time.RFC3339), Today: now.In(kabul).Format(time.DateOnly)}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var days [][]usageDay
	if out.Rows, days, err = s.readProductUsage(ctx, tx, now, ""); err != nil {
		return out, err
	}
	out.Products = make([]ProductTotals, len(products))
	for i, product := range products {
		out.Products[i] = ProductTotals{Product: product, Stages: map[string]int{}, Daily: make([]int, usageDays)}
	}
	seen := map[string]bool{}
	ids := []string{}
	for i, row := range out.Rows {
		if !seen[row.AccountID] {
			seen[row.AccountID] = true
			ids = append(ids, row.AccountID)
		}
		total := &out.Products[slices.Index(products, row.Product)]
		total.Ever++
		total.Stages[row.Stage]++
		first, used := 0, [4]bool{}
		for _, day := range days[i] {
			first = max(first, day.back)
			used[0] = used[0] || day.back < 7
			used[1] = used[1] || (day.back >= 7 && day.back < 14)
			used[2] = used[2] || day.back < 30
			used[3] = used[3] || (day.back >= 30 && day.back < 60)
			if day.back < usageDays {
				total.Daily[usageDays-1-day.back]++
			}
		}
		for j, count := range []*int{&total.Active7, &total.Active7Before, &total.Active30, &total.Active30Before} {
			if used[j] {
				*count++
			}
		}
		if first < 30 {
			total.New30++
		}
	}
	out.People, err = s.customerPeople(ctx, tx, now, ids)
	return out, err
}

// ProductUsage — GET /v1/admin/product-usage.
func (h *Handler) ProductUsage(w http.ResponseWriter, r *http.Request) {
	usage, err := h.svc.GetProductUsage(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "product usage query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, usage)
}
