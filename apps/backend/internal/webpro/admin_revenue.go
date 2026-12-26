package webpro

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

type AdminRevenueReport struct {
	GeneratedAt   time.Time       `json:"generated_at"`
	Days          int             `json:"days"`
	From          string          `json:"from"`
	Through       string          `json:"through"`
	Currency      string          `json:"currency"`
	PreviousMinor int64           `json:"previous_minor"`
	Records       []RevenueRecord `json:"records"`
	// Payments of this window that were cancelled later. They are in no total.
	CancelledMinor    int64 `json:"cancelled_minor"`
	CancelledPayments int64 `json:"cancelled_payments"`
}

type RevenueRecord struct {
	Day         string `json:"day"`
	Method      string `json:"method"`
	PlanID      string `json:"plan_id"`
	AmountMinor int64  `json:"amount_minor"`
	Payments    int64  `json:"payments"`
}

func (h *Handler) AdminRevenue(w http.ResponseWriter, r *http.Request) {
	privateResponse(w)
	query, err := url.ParseQuery(r.URL.RawQuery)
	values := query["days"]
	if err != nil || len(values) > 1 {
		writeAdminBillingError(w, ErrInvalid)
		return
	}
	days := 30
	if len(values) == 1 {
		days, err = strconv.Atoi(values[0])
		if err != nil {
			writeAdminBillingError(w, ErrInvalid)
			return
		}
	}
	report, err := h.svc.AdminRevenue(r.Context(), days)
	writeAdminBilling(w, report, err)
}

// AdminRevenue measures gross AFN collected from retained Gold payment records.
// Receipts and invoice settlements document those same payments. A grant or
// store entitlement alone provides no evidence of an amount collected.
func (s *Service) AdminRevenue(ctx context.Context, days int) (AdminRevenueReport, error) {
	switch days {
	case 7, 30, 90, 365:
	default:
		return AdminRevenueReport{}, ErrInvalid
	}

	// Both windows include their endpoints. Compare today's partial day only
	// through the same Kabul clock time in the preceding window.
	now := s.now().In(billingKabul)
	from := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, billingKabul).AddDate(0, 0, 1-days)
	report := AdminRevenueReport{
		GeneratedAt: now.UTC(), Days: days, Currency: "AFN",
		From: from.Format(time.DateOnly), Through: now.Format(time.DateOnly),
		Records: []RevenueRecord{},
	}

	rows, err := s.pool.Query(ctx, `
		WITH payments AS (
			SELECT recorded_at, method, plan_id, amount_minor, cancelled_at IS NOT NULL AS cancelled
			FROM web_pro_manual_payments WHERE currency='AFN'
			UNION ALL
			SELECT COALESCE(paid_at, updated_at), 'hesabpay', plan_id, amount_minor, cancelled_at IS NOT NULL
			FROM web_pro_orders WHERE status='paid' AND currency='AFN'
		)
		SELECT to_char(recorded_at AT TIME ZONE 'Asia/Kabul', 'YYYY-MM-DD') AS day,
		       method, plan_id, SUM(amount_minor)::bigint, COUNT(*), cancelled
		FROM payments
		WHERE recorded_at BETWEEN $1 AND $2 OR recorded_at BETWEEN $3 AND $4
		GROUP BY day, method, plan_id, cancelled
		ORDER BY day, method, plan_id
	`, from.AddDate(0, 0, -days), now.AddDate(0, 0, -days), from, now)
	if err != nil {
		return AdminRevenueReport{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var record RevenueRecord
		var cancelled bool
		if err := rows.Scan(&record.Day, &record.Method, &record.PlanID, &record.AmountMinor, &record.Payments, &cancelled); err != nil {
			return AdminRevenueReport{}, err
		}
		switch current := record.Day >= report.From; {
		case cancelled && current:
			report.CancelledMinor += record.AmountMinor
			report.CancelledPayments += record.Payments
		case cancelled:
		case current:
			report.Records = append(report.Records, record)
		default:
			report.PreviousMinor += record.AmountMinor
		}
	}
	return report, rows.Err()
}
