package webpro

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	billingPageSize             = 20
	providerAdminPaymentColumns = `id::text, plan_id, amount_minor, currency, 'hesabpay' AS method, NULL AS reference,
	  COALESCE(paid_at, updated_at) AS recorded_at, subscription_expires_at, NULL::text AS activation_grant_id`
	cancelledColumns = `, cancelled_at, cancel_kind, cancel_note`
	// Reprints use the term saved with this payment, even after a renewal.
	invoiceColumns = `id::text, number, plan_id, amount_minor, currency,
	  CASE WHEN paid_at IS NOT NULL THEN 'paid' WHEN voided_at IS NOT NULL THEN 'void' ELSE 'unpaid' END,
	  bill_to_name, bill_to_email, issued_at, to_char(due_on, 'YYYY-MM-DD'),
	  COALESCE(manual_payment_id, provider_order_id)::text,
	  CASE WHEN manual_payment_id IS NOT NULL THEN 'manual' WHEN provider_order_id IS NOT NULL THEN 'hesabpay' END,
	  paid_at, voided_at, void_reason,
	  CASE
	    WHEN manual_payment_id IS NOT NULL THEN
	      (SELECT p.subscription_expires_at FROM web_pro_manual_payments p
	       WHERE p.account_id=web_pro_invoices.account_id AND p.id=web_pro_invoices.manual_payment_id)
	    WHEN provider_order_id IS NOT NULL THEN
	      (SELECT o.subscription_expires_at FROM web_pro_orders o
	       WHERE o.account_id=web_pro_invoices.account_id AND o.id=web_pro_invoices.provider_order_id)
	  END`
)

var billingKabul = time.FixedZone("Asia/Kabul", 4*60*60+30*60)

type AdminInvoice struct {
	ID                    string     `json:"invoice_id"`
	Number                string     `json:"invoice_number"`
	PlanID                string     `json:"plan_id"`
	AmountMinor           int64      `json:"amount_minor"`
	Currency              string     `json:"currency"`
	Status                string     `json:"status"`
	BillToName            string     `json:"bill_to_name"`
	BillToEmail           string     `json:"bill_to_email"`
	IssuedAt              time.Time  `json:"issued_at"`
	DueOn                 *string    `json:"due_on"`
	PaymentID             *string    `json:"payment_id"`
	PaymentSource         *string    `json:"payment_source"`
	PaidAt                *time.Time `json:"paid_at"`
	VoidedAt              *time.Time `json:"voided_at"`
	VoidReason            *string    `json:"void_reason"`
	SubscriptionExpiresAt *time.Time `json:"subscription_expires_at,omitempty"`
}

type AdminInvoicePage struct {
	Invoices   []AdminInvoice `json:"invoices"`
	NextOffset *int           `json:"next_offset"`
}

type AdminBillingPaymentPage struct {
	Payments   []AdminBillingPayment `json:"payments"`
	NextOffset *int                  `json:"next_offset"`
}

type AdminBillingPayment struct {
	AdminPayment
	LinkedInvoiceNumber *string    `json:"linked_invoice_number,omitempty"`
	CancelledAt         *time.Time `json:"cancelled_at,omitempty"`
	CancelKind          *string    `json:"cancel_kind,omitempty"`
	CancelNote          *string    `json:"cancel_note,omitempty"`
}

type AdminReceipt struct {
	ID                  string       `json:"receipt_id"`
	Number              string       `json:"receipt_number"`
	BillToName          string       `json:"bill_to_name"`
	BillToEmail         string       `json:"bill_to_email"`
	IssuedAt            time.Time    `json:"issued_at"`
	Payment             AdminPayment `json:"payment"`
	LinkedInvoiceNumber *string      `json:"linked_invoice_number,omitempty"`
}

type IssueInvoiceInput struct {
	RequestID string  `json:"request_id"`
	PlanID    string  `json:"plan_id"`
	DueOn     *string `json:"due_on"`
}

type BillingPaymentInput struct {
	ID     string `json:"payment_id"`
	Source string `json:"payment_source"`
}

type billingAccount struct {
	ID    string
	Name  string
	Email string
}

func scanInvoice(row pgx.Row) (AdminInvoice, error) {
	var invoice AdminInvoice
	err := row.Scan(&invoice.ID, &invoice.Number, &invoice.PlanID, &invoice.AmountMinor, &invoice.Currency, &invoice.Status,
		&invoice.BillToName, &invoice.BillToEmail, &invoice.IssuedAt, &invoice.DueOn, &invoice.PaymentID,
		&invoice.PaymentSource, &invoice.PaidAt, &invoice.VoidedAt, &invoice.VoidReason, &invoice.SubscriptionExpiresAt)
	invoice.SubscriptionExpiresAt = utcTime(invoice.SubscriptionExpiresAt)
	return invoice, err
}

// beginBilling keeps each document operation scoped to a live account. Writes
// serialize on the account row, the same first lock used by offline payments.
func (s *Service) beginBilling(ctx context.Context, accountID string, write bool) (pgx.Tx, billingAccount, error) {
	id, err := uuid.Parse(accountID)
	if err != nil || id == uuid.Nil {
		return nil, billingAccount{}, ErrInvalid
	}
	query := `SELECT id::text, COALESCE(NULLIF(BTRIM(display_name),''), NULLIF(BTRIM(name),''), ''), email
		FROM accounts WHERE id=$1::uuid AND disabled_at IS NULL AND pending_delete_at IS NULL`
	var opts pgx.TxOptions
	if write {
		query += ` FOR NO KEY UPDATE`
	} else {
		opts = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, billingAccount{}, err
	}
	var account billingAccount
	if err := tx.QueryRow(ctx, query, id.String()).Scan(&account.ID, &account.Name, &account.Email); err != nil {
		_ = tx.Rollback(ctx)
		return nil, billingAccount{}, billingMissing(err)
	}
	return tx, account, nil
}

func billingMissing(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func (s *Service) ListInvoices(ctx context.Context, accountID string, offset int) (AdminInvoicePage, error) {
	if offset < 0 {
		return AdminInvoicePage{}, ErrInvalid
	}
	tx, account, err := s.beginBilling(ctx, accountID, false)
	if err != nil {
		return AdminInvoicePage{}, err
	}
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, `SELECT `+invoiceColumns+` FROM web_pro_invoices WHERE account_id=$1::uuid
		ORDER BY issued_at DESC, id DESC LIMIT $2 OFFSET $3`, account.ID, billingPageSize+1, offset)
	if err != nil {
		return AdminInvoicePage{}, err
	}
	invoices, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (AdminInvoice, error) { return scanInvoice(row) })
	if err != nil {
		return AdminInvoicePage{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminInvoicePage{}, err
	}
	invoices, next := trimBillingPage(invoices, offset)
	return AdminInvoicePage{Invoices: invoices, NextOffset: next}, nil
}

// ListBillingPayments lists the payments that count, or the cancelled ones.
func (s *Service) ListBillingPayments(ctx context.Context, accountID string, offset int, cancelled bool) (AdminBillingPaymentPage, error) {
	if offset < 0 {
		return AdminBillingPaymentPage{}, ErrInvalid
	}
	tx, account, err := s.beginBilling(ctx, accountID, false)
	if err != nil {
		return AdminBillingPaymentPage{}, err
	}
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, `WITH payments AS (
			SELECT `+adminPaymentColumns+cancelledColumns+` FROM web_pro_manual_payments
			WHERE account_id=$1::uuid AND (cancelled_at IS NOT NULL)=$4
			UNION ALL SELECT `+providerAdminPaymentColumns+cancelledColumns+` FROM web_pro_orders
			WHERE account_id=$1::uuid AND status='paid' AND (cancelled_at IS NOT NULL)=$4
			ORDER BY recorded_at DESC, id DESC, method DESC LIMIT $2 OFFSET $3
		)
		SELECT p.*, i.number FROM payments p LEFT JOIN web_pro_invoices i ON i.account_id=$1::uuid AND (
			(p.method <> 'hesabpay' AND i.manual_payment_id=p.id::uuid) OR (p.method = 'hesabpay' AND i.provider_order_id=p.id::uuid)
		)
		ORDER BY p.recorded_at DESC, p.id DESC, p.method DESC`, account.ID, billingPageSize+1, offset, cancelled)
	if err != nil {
		return AdminBillingPaymentPage{}, err
	}
	payments, err := pgx.CollectRows(rows, scanBillingPayment)
	if err != nil {
		return AdminBillingPaymentPage{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminBillingPaymentPage{}, err
	}
	payments, next := trimBillingPage(payments, offset)
	return AdminBillingPaymentPage{Payments: payments, NextOffset: next}, nil
}

func scanBillingPayment(row pgx.CollectableRow) (AdminBillingPayment, error) {
	var payment AdminBillingPayment
	err := row.Scan(&payment.PaymentID, &payment.PlanID, &payment.AmountMinor, &payment.Currency, &payment.Method,
		&payment.Reference, &payment.RecordedAt, &payment.SubscriptionExpiresAt, &payment.ActivationGrantID,
		&payment.CancelledAt, &payment.CancelKind, &payment.CancelNote, &payment.LinkedInvoiceNumber)
	payment.RecordedAt = payment.RecordedAt.UTC()
	payment.SubscriptionExpiresAt = utcTime(payment.SubscriptionExpiresAt)
	payment.CancelledAt = utcTime(payment.CancelledAt)
	return payment, err
}

func trimBillingPage[T any](page []T, offset int) ([]T, *int) {
	if len(page) > billingPageSize {
		next := offset + billingPageSize
		return page[:billingPageSize], &next
	}
	return page, nil
}

func (s *Service) IssueInvoice(ctx context.Context, accountID string, input IssueInvoiceInput) (AdminInvoice, error) {
	requestID, err := uuid.Parse(input.RequestID)
	plan, ok := planByID(input.PlanID)
	if err != nil || requestID == uuid.Nil || !ok {
		return AdminInvoice{}, ErrInvalid
	}
	if input.DueOn != nil {
		date, err := time.Parse(time.DateOnly, *input.DueOn)
		if err != nil || date.Year() < 1 || date.Format(time.DateOnly) != *input.DueOn {
			return AdminInvoice{}, ErrInvalid
		}
	}
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return AdminInvoice{}, err
	}
	defer tx.Rollback(ctx)
	invoice, err := scanInvoice(tx.QueryRow(ctx, `SELECT `+invoiceColumns+` FROM web_pro_invoices
		WHERE account_id=$1::uuid AND request_id=$2::uuid`, account.ID, requestID.String()))
	if errors.Is(err, pgx.ErrNoRows) {
		now := s.now().UTC().Truncate(time.Microsecond)
		if input.DueOn != nil && *input.DueOn < now.In(billingKabul).Format(time.DateOnly) {
			return AdminInvoice{}, ErrInvalid
		}
		invoice, err = scanInvoice(tx.QueryRow(ctx, `INSERT INTO web_pro_invoices
			(id, account_id, request_id, plan_id, amount_minor, currency, bill_to_name, bill_to_email, issued_at, due_on)
			VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::text::date) RETURNING `+invoiceColumns,
			uuid.NewString(), account.ID, requestID.String(), plan.ID, plan.AmountMinor, plan.Currency, account.Name, account.Email, now, input.DueOn))
	} else if err == nil && (invoice.PlanID != plan.ID || !sameDueDate(invoice.DueOn, input.DueOn)) {
		return AdminInvoice{}, ErrConflict
	}
	if err != nil {
		return AdminInvoice{}, err
	}
	return invoice, tx.Commit(ctx)
}

func sameDueDate(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

type billingPaymentRef struct {
	manual   *string
	provider *string
}

func parseBillingPayment(input BillingPaymentInput) (billingPaymentRef, error) {
	id, err := uuid.Parse(input.ID)
	if err != nil || id == uuid.Nil {
		return billingPaymentRef{}, ErrInvalid
	}
	key := id.String()
	switch input.Source {
	case "manual":
		return billingPaymentRef{manual: &key}, nil
	case "hesabpay":
		return billingPaymentRef{provider: &key}, nil
	default:
		return billingPaymentRef{}, ErrInvalid
	}
}

func (ref billingPaymentRef) id() string {
	if ref.manual != nil {
		return *ref.manual
	}
	return *ref.provider
}

func (ref billingPaymentRef) source() string {
	if ref.manual != nil {
		return "manual"
	}
	return "hesabpay"
}

func (ref billingPaymentRef) table() string {
	if ref.manual != nil {
		return "web_pro_manual_payments"
	}
	return "web_pro_orders"
}

// recorded finds a payment whether or not it was cancelled.
func (ref billingPaymentRef) recorded(ctx context.Context, tx pgx.Tx, accountID string) (AdminBillingPayment, error) {
	columns, paid := adminPaymentColumns, ""
	if ref.provider != nil {
		columns, paid = providerAdminPaymentColumns, " AND status='paid'"
	}
	rows, err := tx.Query(ctx, `SELECT `+columns+cancelledColumns+`,
		(SELECT number FROM web_pro_invoices i WHERE i.account_id=$1::uuid AND (i.manual_payment_id=$3::uuid OR i.provider_order_id=$4::uuid))
		FROM `+ref.table()+` WHERE account_id=$1::uuid AND id=$2::uuid`+paid, accountID, ref.id(), ref.manual, ref.provider)
	if err != nil {
		return AdminBillingPayment{}, err
	}
	payment, err := pgx.CollectExactlyOneRow(rows, scanBillingPayment)
	return payment, billingMissing(err)
}

// confirmed is a payment that counts. Only those can settle an invoice or have
// a receipt.
func (ref billingPaymentRef) confirmed(ctx context.Context, tx pgx.Tx, accountID string) (AdminPayment, error) {
	payment, err := ref.recorded(ctx, tx, accountID)
	if err != nil {
		return AdminPayment{}, err
	}
	if payment.CancelledAt != nil {
		return AdminPayment{}, ErrNotFound
	}
	return payment.AdminPayment, nil
}

// PayInvoice records a manual payment and links it in one transaction. An
// existing matching payment can settle the invoice without extending Gold again.
func (s *Service) PayInvoice(ctx context.Context, accountID, invoiceID string, details ManualPaymentDetails) (AdminInvoice, error) {
	details.Reference = strings.TrimSpace(details.Reference)
	if !details.valid() {
		return AdminInvoice{}, ErrInvalid
	}
	return s.settleInvoice(ctx, accountID, invoiceID, "manual", func(tx pgx.Tx, account string, invoice AdminInvoice) (AdminPayment, error) {
		automatic := details.Reference == ""
		if automatic {
			details.Reference = invoice.Number
		}
		if invoice.Status == "paid" {
			// A retry can only read the original payment. Never create a new
			// one on an already settled invoice, even after a price change.
			payment, err := details.existing(ctx, tx, account, invoice.PlanID)
			if errors.Is(err, pgx.ErrNoRows) {
				return AdminPayment{}, ErrConflict
			}
			return payment, err
		}
		if !automatic && strings.HasPrefix(strings.ToUpper(details.Reference), "KPRO-I-") {
			return AdminPayment{}, ErrInvalid
		}
		plan, ok := planByID(invoice.PlanID)
		if !ok || invoice.AmountMinor != plan.AmountMinor || invoice.Currency != plan.Currency {
			return AdminPayment{}, ErrConflict
		}
		result, err := s.recordManualPaymentTx(ctx, tx, account, plan, details)
		// An automatic reference is only a retry if this invoice was already
		// settled above. Never claim a standalone payment with a copied number.
		if automatic && result.Duplicate {
			return AdminPayment{}, ErrConflict
		}
		return result.Payment, err
	})
}

func (s *Service) ApplyInvoicePayment(ctx context.Context, accountID, invoiceID string, input BillingPaymentInput) (AdminInvoice, error) {
	ref, err := parseBillingPayment(input)
	if err != nil {
		return AdminInvoice{}, err
	}
	return s.settleInvoice(ctx, accountID, invoiceID, input.Source, func(tx pgx.Tx, account string, _ AdminInvoice) (AdminPayment, error) {
		return ref.confirmed(ctx, tx, account)
	})
}

func (s *Service) settleInvoice(ctx context.Context, accountID, invoiceID, source string,
	resolve func(pgx.Tx, string, AdminInvoice) (AdminPayment, error),
) (AdminInvoice, error) {
	id, err := uuid.Parse(invoiceID)
	if err != nil || id == uuid.Nil {
		return AdminInvoice{}, ErrInvalid
	}
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return AdminInvoice{}, err
	}
	defer tx.Rollback(ctx)
	invoice, err := scanInvoice(tx.QueryRow(ctx, `SELECT `+invoiceColumns+` FROM web_pro_invoices WHERE account_id=$1::uuid AND id=$2::uuid`, account.ID, id.String()))
	if err != nil {
		return AdminInvoice{}, billingMissing(err)
	}
	if invoice.Status == "void" || (invoice.Status == "paid" && *invoice.PaymentSource != source) {
		return AdminInvoice{}, ErrConflict
	}
	payment, err := resolve(tx, account.ID, invoice)
	if err != nil {
		return AdminInvoice{}, err
	}
	if invoice.PlanID != payment.PlanID || invoice.AmountMinor != payment.AmountMinor || invoice.Currency != payment.Currency {
		return AdminInvoice{}, ErrConflict
	}
	if invoice.Status == "paid" {
		if *invoice.PaymentID != payment.PaymentID {
			return AdminInvoice{}, ErrConflict
		}
		return invoice, tx.Commit(ctx)
	}
	ref, err := parseBillingPayment(BillingPaymentInput{ID: payment.PaymentID, Source: source})
	if err != nil {
		return AdminInvoice{}, err
	}
	invoice, err = scanInvoice(tx.QueryRow(ctx, `UPDATE web_pro_invoices
		SET manual_payment_id=$3::uuid, provider_order_id=$4::uuid, paid_at=$5 WHERE account_id=$1::uuid AND id=$2::uuid
		AND paid_at IS NULL AND voided_at IS NULL
		RETURNING `+invoiceColumns, account.ID, id.String(), ref.manual, ref.provider, payment.RecordedAt))
	var constraint *pgconn.PgError
	if errors.Is(err, pgx.ErrNoRows) || (errors.As(err, &constraint) && constraint.Code == "23505") {
		return AdminInvoice{}, ErrConflict
	}
	if err != nil {
		return AdminInvoice{}, err
	}
	return invoice, tx.Commit(ctx)
}

func (s *Service) VoidInvoice(ctx context.Context, accountID, invoiceID, reason string) (AdminInvoice, error) {
	id, err := uuid.Parse(invoiceID)
	reason = strings.TrimSpace(reason)
	if err != nil || id == uuid.Nil || reason == "" || utf8.RuneCountInString(reason) > 240 || strings.ContainsFunc(reason, unicode.IsControl) {
		return AdminInvoice{}, ErrInvalid
	}
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return AdminInvoice{}, err
	}
	defer tx.Rollback(ctx)
	invoice, err := scanInvoice(tx.QueryRow(ctx, `SELECT `+invoiceColumns+` FROM web_pro_invoices WHERE account_id=$1::uuid AND id=$2::uuid`, account.ID, id.String()))
	if err != nil {
		return AdminInvoice{}, billingMissing(err)
	}
	if invoice.Status == "void" && *invoice.VoidReason == reason {
		return invoice, tx.Commit(ctx)
	}
	if invoice.Status != "unpaid" {
		return AdminInvoice{}, ErrConflict
	}
	invoice, err = scanInvoice(tx.QueryRow(ctx, `UPDATE web_pro_invoices SET voided_at=$3, void_reason=$4
		WHERE account_id=$1::uuid AND id=$2::uuid RETURNING `+invoiceColumns, account.ID, id.String(), s.now().UTC(), reason))
	if err != nil {
		return AdminInvoice{}, err
	}
	return invoice, tx.Commit(ctx)
}

func (s *Service) IssueReceipt(ctx context.Context, accountID string, input BillingPaymentInput) (AdminReceipt, error) {
	ref, err := parseBillingPayment(input)
	if err != nil {
		return AdminReceipt{}, err
	}
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return AdminReceipt{}, err
	}
	defer tx.Rollback(ctx)
	payment, err := ref.confirmed(ctx, tx, account.ID)
	if err != nil {
		return AdminReceipt{}, err
	}
	receipt := AdminReceipt{Payment: payment}
	// A receipt can predate its invoice link. Read the current link by
	// account and payment source without changing the original receipt.
	const columns = `id::text, number, bill_to_name, bill_to_email, issued_at,
		(SELECT i.number FROM web_pro_invoices i WHERE i.account_id=web_pro_receipts.account_id AND
			(i.manual_payment_id=web_pro_receipts.manual_payment_id OR i.provider_order_id=web_pro_receipts.provider_order_id))`
	fields := []any{&receipt.ID, &receipt.Number, &receipt.BillToName, &receipt.BillToEmail, &receipt.IssuedAt, &receipt.LinkedInvoiceNumber}
	err = tx.QueryRow(ctx, `SELECT `+columns+` FROM web_pro_receipts
		WHERE account_id=$1::uuid AND (manual_payment_id=$2::uuid OR provider_order_id=$3::uuid)`, account.ID, ref.manual, ref.provider).Scan(fields...)
	if errors.Is(err, pgx.ErrNoRows) {
		err = tx.QueryRow(ctx, `INSERT INTO web_pro_receipts (id, account_id, bill_to_name, bill_to_email, issued_at, manual_payment_id, provider_order_id)
			VALUES($1::uuid,$2::uuid,$3,$4,$5,$6::uuid,$7::uuid) RETURNING `+columns,
			uuid.NewString(), account.ID, account.Name, account.Email, s.now().UTC(), ref.manual, ref.provider).Scan(fields...)
	}
	if err != nil {
		return AdminReceipt{}, err
	}
	return receipt, tx.Commit(ctx)
}
