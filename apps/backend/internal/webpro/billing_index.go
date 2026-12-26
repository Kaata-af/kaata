package webpro

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type AdminBillingIndex struct {
	Accounts []AdminBillingSummary `json:"accounts"`
}

type AdminBillingSummary struct {
	AccountID        string     `json:"account_id"`
	PaidExpiresAt    *time.Time `json:"paid_expires_at"`
	GrantExpiresAt   *time.Time `json:"grant_expires_at"`
	OpenInvoices     int64      `json:"open_invoices"`
	OutstandingMinor int64      `json:"outstanding_minor"`
	NextDueOn        *string    `json:"next_due_on"`
	LastPaymentAt    *time.Time `json:"last_payment_at"`
	LastActivityAt   *time.Time `json:"last_activity_at"`
}

// AdminBillingIndex returns only billing facts needed to join the user directory.
// Aggregate each history before joining so invoices count once, regardless of
// how many payments or grants the account has. Store sync supplies an expiry
// but no transaction dates. A sync check is not a payment or billing event.
func (s *Service) AdminBillingIndex(ctx context.Context) (AdminBillingIndex, error) {
	rows, err := s.pool.Query(ctx, `
		WITH invoices AS (
			SELECT account_id,
				COUNT(*) FILTER (WHERE is_open) AS open_invoices,
				SUM(amount_minor) FILTER (WHERE is_open) AS outstanding_minor,
				MIN(due_on) FILTER (WHERE is_open) AS next_due_on,
				MAX(GREATEST(issued_at, paid_at, voided_at)) AS last_activity_at
			FROM (
				SELECT account_id, amount_minor, due_on, issued_at, paid_at, voided_at,
					paid_at IS NULL AND voided_at IS NULL AS is_open
				FROM web_pro_invoices
			) i
			GROUP BY account_id
		), grants AS (
			SELECT account_id,
				MAX(expires_at) FILTER (WHERE revoked_at IS NULL AND expires_at > $1) AS active_until,
				MAX(GREATEST(granted_at, revoked_at)) AS last_activity_at
			FROM web_pro_manual_grants GROUP BY account_id
		), payments AS (
			SELECT account_id, MAX(recorded_at) AS last_payment_at FROM (
				SELECT account_id, recorded_at FROM web_pro_manual_payments WHERE cancelled_at IS NULL
				UNION ALL
				SELECT account_id, COALESCE(paid_at, updated_at) FROM web_pro_orders
				WHERE status='paid' AND cancelled_at IS NULL
			) p GROUP BY account_id
		), receipts AS (
			-- A receipt for a cancelled payment is no longer billing history.
			SELECT r.account_id, MAX(r.issued_at) AS last_issued_at
			FROM web_pro_receipts r
			LEFT JOIN web_pro_manual_payments p ON p.account_id=r.account_id AND p.id=r.manual_payment_id
			LEFT JOIN web_pro_orders o ON o.account_id=r.account_id AND o.id=r.provider_order_id
			WHERE p.cancelled_at IS NULL AND o.cancelled_at IS NULL
			GROUP BY r.account_id
		)
		SELECT a.id::text, GREATEST(s.valid_until, sc.valid_until), g.active_until,
			COALESCE(i.open_invoices, 0), COALESCE(i.outstanding_minor, 0)::bigint,
			to_char(i.next_due_on, 'YYYY-MM-DD'), p.last_payment_at,
			GREATEST(p.last_payment_at, i.last_activity_at, g.last_activity_at, r.last_issued_at)
		-- Start with accounts having billing history, including invoice-only
		-- or grant-only accounts. A checkout can create an empty subscription.
		FROM (SELECT account_id, valid_until FROM web_pro_subscriptions WHERE valid_until IS NOT NULL) s
		FULL JOIN (SELECT account_id, valid_until FROM kaata_store_customers WHERE valid_until IS NOT NULL) sc USING (account_id)
		FULL JOIN grants g USING (account_id)
		FULL JOIN invoices i USING (account_id)
		FULL JOIN payments p USING (account_id)
		FULL JOIN receipts r USING (account_id)
		JOIN accounts a ON a.id=account_id
		WHERE a.disabled_at IS NULL AND a.pending_delete_at IS NULL
		ORDER BY a.id
	`, s.now())
	if err != nil {
		return AdminBillingIndex{}, err
	}
	accounts, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (AdminBillingSummary, error) {
		var account AdminBillingSummary
		err := row.Scan(&account.AccountID, &account.PaidExpiresAt, &account.GrantExpiresAt,
			&account.OpenInvoices, &account.OutstandingMinor, &account.NextDueOn,
			&account.LastPaymentAt, &account.LastActivityAt)
		account.PaidExpiresAt = utcTime(account.PaidExpiresAt)
		account.GrantExpiresAt = utcTime(account.GrantExpiresAt)
		account.LastPaymentAt = utcTime(account.LastPaymentAt)
		account.LastActivityAt = utcTime(account.LastActivityAt)
		return account, err
	})
	return AdminBillingIndex{Accounts: accounts}, err
}
