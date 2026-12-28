package webpro

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type GoldTransferRecipient struct {
	Name  string `json:"name"`
	Phone string `json:"phone"`
}

type AdminSubscription struct {
	AccountID             string                `json:"account_id"`
	Status                string                `json:"status"`
	SubscriptionExpiresAt *time.Time            `json:"subscription_expires_at"`
	PaidExpiresAt         *time.Time            `json:"paid_expires_at"`
	ManualGrant           *ManualGrant          `json:"manual_grant"`
	GrantHistory          []ManualGrant         `json:"grant_history"`
	BillingDocuments      bool                  `json:"billing_documents_available"`
	Plans                 []Plan                `json:"plans"`
	PendingCheckout       bool                  `json:"pending_checkout"`
	Checkouts             []AdminCheckout       `json:"checkouts"`
	Payments              []AdminPayment        `json:"payments"`
	CancelledPayments     int                   `json:"cancelled_payments"`
	GoldTransferRecipient GoldTransferRecipient `json:"gold_transfer_recipient"`
	// The page offers only what this server accepts, whichever is deployed first.
	ManualPaymentMethods []string `json:"manual_payment_methods"`
}

// Migration 174 holds the same list for the table.
var manualPaymentMethods = []string{"cash", "bank_transfer", "hesabpay_transfer", "atoma_pay", "me2u", "other"}

type AdminPayment struct {
	PaymentID             string     `json:"payment_id"`
	PlanID                string     `json:"plan_id"`
	AmountMinor           int64      `json:"amount_minor"`
	Currency              string     `json:"currency"`
	Method                string     `json:"method"`
	Reference             *string    `json:"reference,omitempty"`
	RecordedAt            time.Time  `json:"recorded_at"`
	SubscriptionExpiresAt *time.Time `json:"subscription_expires_at,omitempty"`
	ActivationGrantID     *string    `json:"activation_grant_id,omitempty"`
}

// AdminCheckout is a HesabPay checkout the customer started and has not paid.
type AdminCheckout struct {
	OrderID     string    `json:"order_id"`
	PlanID      string    `json:"plan_id"`
	AmountMinor int64     `json:"amount_minor"`
	Currency    string    `json:"currency"`
	StartedAt   time.Time `json:"started_at"`
	// Open means the customer may still be on its payment page.
	Open bool `json:"open"`
}

type ManualPaymentInput struct {
	PlanID    string `json:"plan_id"`
	Method    string `json:"method"`
	Reference string `json:"reference"`
}

// Invoice payments derive their plan and price from the stored invoice.
type ManualPaymentDetails struct {
	Method            string
	Reference         string
	ActivationGrantID *string
}

type ManualPaymentResult struct {
	Payment               AdminPayment `json:"payment"`
	SubscriptionExpiresAt time.Time    `json:"subscription_expires_at"`
	Duplicate             bool         `json:"duplicate"`
}

const adminPaymentColumns = `id::text, plan_id, amount_minor, currency, method, reference, recorded_at, subscription_expires_at, activation_grant_id::text`

var manualReference = regexp.MustCompile(`^[A-Za-z0-9._/-]{3,64}$`)

func scanAdminPayment(row pgx.Row) (AdminPayment, error) {
	var payment AdminPayment
	if err := row.Scan(&payment.PaymentID, &payment.PlanID, &payment.AmountMinor, &payment.Currency,
		&payment.Method, &payment.Reference, &payment.RecordedAt, &payment.SubscriptionExpiresAt, &payment.ActivationGrantID); err != nil {
		return AdminPayment{}, err
	}
	payment.RecordedAt = payment.RecordedAt.UTC()
	if payment.SubscriptionExpiresAt != nil {
		until := payment.SubscriptionExpiresAt.UTC()
		payment.SubscriptionExpiresAt = &until
	}
	return payment, nil
}

func (s *Service) AdminSubscription(ctx context.Context, accountID string) (AdminSubscription, error) {
	id, err := uuid.Parse(accountID)
	if err != nil {
		return AdminSubscription{}, ErrInvalid
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return AdminSubscription{}, err
	}
	defer tx.Rollback(ctx)

	out := AdminSubscription{
		BillingDocuments: true, Payments: []AdminPayment{}, Checkouts: []AdminCheckout{},
		// The payment recipient is independent of the public WhatsApp contact.
		GoldTransferRecipient: GoldTransferRecipient{Name: "Matiullah Safi", Phone: "+93781696644"},
		ManualPaymentMethods:  manualPaymentMethods,
	}
	err = tx.QueryRow(ctx, `
		SELECT a.id::text, GREATEST(s.valid_until, sc.valid_until),
		  (SELECT COUNT(*) FROM web_pro_orders o WHERE o.account_id=a.id AND o.cancelled_at IS NOT NULL) +
		  (SELECT COUNT(*) FROM web_pro_manual_payments p WHERE p.account_id=a.id AND p.cancelled_at IS NOT NULL)
		FROM accounts a LEFT JOIN web_pro_subscriptions s ON s.account_id=a.id
		LEFT JOIN kaata_store_customers sc ON sc.account_id=a.id
		WHERE a.id=$1::uuid AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
	`, id.String()).Scan(&out.AccountID, &out.PaidExpiresAt, &out.CancelledPayments)
	if errors.Is(err, pgx.ErrNoRows) {
		return AdminSubscription{}, ErrNotFound
	}
	if err != nil {
		return AdminSubscription{}, err
	}
	now := s.now()
	out.PaidExpiresAt = utcTime(out.PaidExpiresAt)
	// An expired checkout link can still have a late payment, so keep the
	// warning until the operator puts the unpaid orders away.
	unpaid, err := tx.Query(ctx, `SELECT id::text, plan_id, amount_minor, currency, created_at, `+openCheckout+`
		FROM web_pro_orders WHERE account_id=$1::uuid AND status IN ('creating','pending')
		ORDER BY created_at DESC, id DESC LIMIT 20`, out.AccountID, now)
	if err != nil {
		return AdminSubscription{}, err
	}
	out.Checkouts, err = pgx.AppendRows(out.Checkouts, unpaid, func(row pgx.CollectableRow) (AdminCheckout, error) {
		var checkout AdminCheckout
		err := row.Scan(&checkout.OrderID, &checkout.PlanID, &checkout.AmountMinor, &checkout.Currency,
			&checkout.StartedAt, &checkout.Open)
		checkout.StartedAt = checkout.StartedAt.UTC()
		return checkout, err
	})
	if err != nil {
		return AdminSubscription{}, err
	}
	out.PendingCheckout = len(out.Checkouts) != 0
	out.GrantHistory, out.ManualGrant, err = adminGrantHistory(ctx, tx, out.AccountID, now)
	if err != nil {
		return AdminSubscription{}, err
	}
	out.SubscriptionExpiresAt = out.PaidExpiresAt
	if out.ManualGrant != nil {
		out.SubscriptionExpiresAt = effectiveProExpiry(out.PaidExpiresAt, &out.ManualGrant.ExpiresAt)
	}
	status := statusAt(out.SubscriptionExpiresAt, false, now)
	out.Status, out.Plans = status.Status, status.Plans

	rows, err := tx.Query(ctx, `
		SELECT `+adminPaymentColumns+` FROM web_pro_manual_payments WHERE account_id=$1::uuid AND cancelled_at IS NULL
		UNION ALL
		SELECT `+providerAdminPaymentColumns+`
		FROM web_pro_orders WHERE account_id=$1::uuid AND status='paid' AND cancelled_at IS NULL
		ORDER BY recorded_at DESC, id DESC LIMIT 20
	`, out.AccountID)
	if err != nil {
		return AdminSubscription{}, err
	}
	defer rows.Close()
	for rows.Next() {
		payment, err := scanAdminPayment(rows)
		if err != nil {
			return AdminSubscription{}, err
		}
		out.Payments = append(out.Payments, payment)
	}
	if err := rows.Err(); err != nil {
		return AdminSubscription{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminSubscription{}, err
	}
	return out, nil
}

func (s *Service) RecordManualPayment(ctx context.Context, accountID string, input ManualPaymentInput) (ManualPaymentResult, error) {
	return s.recordManualPayment(ctx, accountID, input, nil)
}

func (d ManualPaymentDetails) valid() bool {
	if d.Reference != "" && !manualReference.MatchString(d.Reference) {
		return false
	}
	if d.ActivationGrantID != nil {
		grant, err := uuid.Parse(*d.ActivationGrantID)
		if err != nil || grant == uuid.Nil || !strings.EqualFold(grant.String(), *d.ActivationGrantID) {
			return false
		}
	}
	return slices.Contains(manualPaymentMethods, d.Method)
}

func (s *Service) recordManualPayment(ctx context.Context, accountID string, input ManualPaymentInput, activationGrantID *string) (ManualPaymentResult, error) {
	plan, ok := planByID(input.PlanID)
	details := ManualPaymentDetails{Method: input.Method, Reference: strings.TrimSpace(input.Reference), ActivationGrantID: activationGrantID}
	id, err := uuid.Parse(accountID)
	if err != nil || id == uuid.Nil || !ok || details.Reference == "" || !details.valid() {
		return ManualPaymentResult{}, ErrInvalid
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ManualPaymentResult{}, err
	}
	defer tx.Rollback(ctx)
	accountID = id.String()
	if err := lockActiveAdminAccount(ctx, tx, accountID); err != nil {
		return ManualPaymentResult{}, err
	}
	result, err := s.recordManualPaymentTx(ctx, tx, accountID, plan, details)
	if err != nil {
		return ManualPaymentResult{}, err
	}
	return result, tx.Commit(ctx)
}

func (d ManualPaymentDetails) existing(ctx context.Context, tx pgx.Tx, accountID, planID string) (AdminPayment, error) {
	return scanAdminPayment(tx.QueryRow(ctx, `SELECT `+adminPaymentColumns+`
		FROM web_pro_manual_payments
		WHERE LOWER(reference)=$1 AND account_id=$2::uuid AND plan_id=$3 AND method=$4
		  AND activation_grant_id IS NOT DISTINCT FROM $5::uuid AND cancelled_at IS NULL
	`, strings.ToLower(d.Reference), accountID, planID, d.Method, d.ActivationGrantID))
}

// The caller owns the transaction and holds the live account lock. When
// settling an invoice the payment and entitlement commit with its link.
func (s *Service) recordManualPaymentTx(ctx context.Context, tx pgx.Tx, accountID string, plan Plan, details ManualPaymentDetails) (ManualPaymentResult, error) {
	until, err := lockSubscription(ctx, tx, accountID)
	if err != nil {
		return ManualPaymentResult{}, err
	}
	// Check for a retry under the account lock before testing eligibility.
	// A later renewal or a newer grant cannot invalidate an earlier receipt.
	payment, err := details.existing(ctx, tx, accountID, plan.ID)
	if err == nil {
		if until == nil {
			return ManualPaymentResult{}, errors.New("recorded manual payment has no subscription expiry")
		}
		return ManualPaymentResult{Payment: payment, SubscriptionExpiresAt: until.UTC(), Duplicate: true}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return ManualPaymentResult{}, err
	}
	now := s.now().UTC().Truncate(time.Microsecond)
	var next time.Time
	if details.ActivationGrantID != nil {
		next, err = activationExpiry(ctx, tx, accountID, *details.ActivationGrantID, now, until, plan.DurationMonths)
		if err != nil {
			return ManualPaymentResult{}, err
		}
	} else {
		next = renewalExpiry(now, until, plan.DurationMonths)
	}
	payment, err = scanAdminPayment(tx.QueryRow(ctx, `
		INSERT INTO web_pro_manual_payments(id,account_id,plan_id,amount_minor,currency,duration_months,
		  method,reference,recorded_at,previous_subscription_expires_at,subscription_expires_at,activation_grant_id)
		VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::uuid)
		ON CONFLICT DO NOTHING RETURNING `+adminPaymentColumns,
		uuid.NewString(), accountID, plan.ID, plan.AmountMinor, plan.Currency, plan.DurationMonths,
		details.Method, details.Reference, now, until, next, details.ActivationGrantID))
	if errors.Is(err, pgx.ErrNoRows) {
		return ManualPaymentResult{}, ErrConflict
	}
	if err != nil {
		return ManualPaymentResult{}, err
	}
	_, err = tx.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=$2,updated_at=NOW() WHERE account_id=$1::uuid`, accountID, next)
	if err != nil {
		return ManualPaymentResult{}, err
	}
	return ManualPaymentResult{Payment: payment, SubscriptionExpiresAt: next}, nil
}

// The account and web subscription are already locked. The latest grant
// may have ended while awaiting the transfer. Its original start still
// determines the purchased period, without altering the grant itself.
func activationExpiry(ctx context.Context, tx pgx.Tx, accountID, grantID string, now time.Time, paidUntil *time.Time, months int) (time.Time, error) {
	var grantedAt time.Time
	var storeUntil *time.Time
	err := tx.QueryRow(ctx, `
		SELECT granted_at, (SELECT valid_until FROM kaata_store_customers WHERE account_id=$1::uuid FOR NO KEY UPDATE)
		FROM web_pro_manual_grants
		WHERE account_id=$1::uuid AND id=$2::uuid AND id=(
			SELECT id FROM web_pro_manual_grants WHERE account_id=$1::uuid
			ORDER BY granted_at DESC, (revoked_at IS NULL AND expires_at>$3) DESC, id DESC LIMIT 1
		)`, accountID, grantID, now).Scan(&grantedAt, &storeUntil)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, ErrConflict
	}
	if err != nil {
		return time.Time{}, err
	}
	if grantedAt.After(now) || (paidUntil != nil && paidUntil.After(grantedAt)) || (storeUntil != nil && storeUntil.After(grantedAt)) {
		return time.Time{}, ErrConflict
	}
	end := addCalendarMonths(grantedAt.In(billingKabul), months).UTC()
	if !end.After(now) {
		return time.Time{}, ErrConflict
	}
	return end, nil
}
