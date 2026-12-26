package webpro

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// CancelPaymentInput takes a payment out of Gold, revenue and invoices: a test
// checkout, a refund, the same money recorded twice. The record stays, and no
// money moves. Preview answers with what would change and changes nothing.
type CancelPaymentInput struct {
	OperationID string `json:"operation_id"`
	PaymentID   string `json:"payment_id"`
	Source      string `json:"payment_source"`
	Kind        string `json:"kind"`
	Note        string `json:"note"`
	// Invoice says what happens to the invoice this payment settled: "void"
	// closes it, "reopen" makes it unpaid again.
	Invoice string `json:"invoice"`
	Preview bool   `json:"preview"`
}

type RestorePaymentInput struct {
	OperationID string `json:"operation_id"`
	PaymentID   string `json:"payment_id"`
	Source      string `json:"payment_source"`
	Preview     bool   `json:"preview"`
}

// PaymentChange reports a payment that was cancelled or put back. The dates are
// the end of the customer's Gold from every source, the way the app reads it.
type PaymentChange struct {
	Payment         AdminBillingPayment   `json:"payment"`
	GoldUntilBefore *time.Time            `json:"gold_until_before"`
	GoldUntilAfter  *time.Time            `json:"gold_until_after"`
	MovedPayments   int                   `json:"moved_payments"`
	Invoice         *PaymentChangeInvoice `json:"invoice"`
	Preview         bool                  `json:"preview"`
	Duplicate       bool                  `json:"duplicate"`
}

type PaymentChangeInvoice struct {
	ID     string `json:"invoice_id"`
	Number string `json:"invoice_number"`
	// Action is "void", "reopen", "settle", or "keep" when the invoice changed
	// after the payment was cancelled. A preview leaves it empty until the
	// operator has chosen.
	Action string `json:"action"`
}

const (
	paymentCancel  = "cancel"
	paymentRestore = "restore"
	// Printed on the invoice.
	cancelledPaymentReason = "Payment cancelled"
)

func validCancelKind(kind string) bool {
	switch kind {
	case "test", "refunded", "duplicate", "mistake", "other":
		return true
	}
	return false
}

// paidTerm is the stretch of Gold one payment bought.
type paidTerm struct {
	source    string
	id        string
	paidAt    time.Time
	grantedAt *time.Time // the activation this payment was matched to
	months    int
	base      *time.Time // the end it was added to, saved with offline payments
	until     *time.Time // the end it gave, unknown on the oldest checkouts
	cancelled bool
}

// from is when this payment's time starts if Gold already runs until end.
func (t paidTerm) from(end *time.Time) time.Time {
	start := t.paidAt
	if t.grantedAt != nil {
		start = *t.grantedAt
	}
	if end != nil && end.After(start) {
		return *end
	}
	return start
}

func (t paidTerm) endFrom(end *time.Time) time.Time {
	start := t.from(end)
	if t.grantedAt != nil && start.Equal(*t.grantedAt) {
		return addCalendarMonths(start.In(billingKabul), t.months).UTC()
	}
	return addMonths(start, t.months)
}

// changedTerm is a payment to save again. Moved means a later payment's Gold
// now ends on another day.
type changedTerm struct {
	paidTerm
	newBase  *time.Time
	newUntil time.Time
	moved    bool
}

func sameEnd(a, b *time.Time) bool {
	return a == b || (a != nil && b != nil && a.Equal(*b))
}

// replayTerms follows the payments in the order they arrived, once as they
// count today and once with one of them cancelled or put back. A payment keeps
// the end it was given unless the time it was added to has moved, so nobody's
// dates shift for another reason.
func replayTerms(terms []paidTerm, source, id string, cancel bool) ([]changedTerm, *time.Time) {
	var was, now *time.Time
	if len(terms) != 0 {
		// Time from before the first payment on record.
		was, now = terms[0].base, terms[0].base
	}
	var changed []changedTerm
	for _, term := range terms {
		target := term.source == source && term.id == id
		counted := !term.cancelled
		given := term.until
		if given == nil {
			end := term.endFrom(was)
			given = &end
		}
		if (target && !cancel) || (!target && counted) {
			end := *given
			if target || !term.from(was).Equal(term.from(now)) {
				end = term.endFrom(now)
			}
			moved := !end.Equal(*given)
			if target || moved || (term.source == "manual" && !sameEnd(was, now)) {
				changed = append(changed, changedTerm{paidTerm: term, newBase: now, newUntil: end, moved: moved && !target})
			}
			now = &end
		}
		if counted {
			was = given
		}
	}
	return changed, now
}

// changedUntil respects a saved end that was once corrected by hand: cancelling
// never adds time, and putting a payment back never takes any away.
func changedUntil(until, end *time.Time, cancel bool) *time.Time {
	if cancel {
		if until == nil || end == nil {
			return nil
		}
		if until.Before(*end) {
			return until
		}
		return end
	}
	if end == nil || (until != nil && until.After(*end)) {
		return until
	}
	return end
}

func paidTerms(ctx context.Context, tx pgx.Tx, accountID string) ([]paidTerm, error) {
	rows, err := tx.Query(ctx, `
		SELECT 'manual', p.id::text, p.recorded_at, g.granted_at, p.duration_months,
		       p.previous_subscription_expires_at, p.subscription_expires_at, p.cancelled_at IS NOT NULL
		FROM web_pro_manual_payments p
		LEFT JOIN web_pro_manual_grants g ON g.account_id=p.account_id AND g.id=p.activation_grant_id
		WHERE p.account_id=$1::uuid
		UNION ALL
		SELECT 'hesabpay', id::text, COALESCE(paid_at, updated_at), NULL, duration_months,
		       NULL, subscription_expires_at, cancelled_at IS NOT NULL
		FROM web_pro_orders WHERE account_id=$1::uuid AND status='paid'
		ORDER BY 3, 2`, accountID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (paidTerm, error) {
		var term paidTerm
		err := row.Scan(&term.source, &term.id, &term.paidAt, &term.grantedAt, &term.months,
			&term.base, &term.until, &term.cancelled)
		return term, err
	})
}

func (s *Service) CancelPayment(ctx context.Context, accountID string, input CancelPaymentInput) (PaymentChange, error) {
	note, ok := grantReason(input.Note)
	if !ok || !validCancelKind(input.Kind) || (input.Invoice != "" && input.Invoice != "void" && input.Invoice != "reopen") {
		return PaymentChange{}, ErrInvalid
	}
	return s.changePayment(ctx, accountID, paymentChangeRequest{
		operation: input.OperationID, payment: BillingPaymentInput{ID: input.PaymentID, Source: input.Source},
		action: paymentCancel, kind: input.Kind, note: note, invoice: input.Invoice, preview: input.Preview,
	})
}

// RestorePayment puts a cancelled payment back. It settles its invoice again if
// that invoice has not changed since.
func (s *Service) RestorePayment(ctx context.Context, accountID string, input RestorePaymentInput) (PaymentChange, error) {
	return s.changePayment(ctx, accountID, paymentChangeRequest{
		operation: input.OperationID, payment: BillingPaymentInput{ID: input.PaymentID, Source: input.Source},
		action: paymentRestore, preview: input.Preview,
	})
}

type paymentChangeRequest struct {
	operation, action, kind, note, invoice string
	payment                                BillingPaymentInput
	preview                                bool
}

func (s *Service) changePayment(ctx context.Context, accountID string, request paymentChangeRequest) (PaymentChange, error) {
	ref, err := parseBillingPayment(request.payment)
	operation, operationErr := uuid.Parse(request.operation)
	if err != nil || operationErr != nil || operation == uuid.Nil {
		return PaymentChange{}, ErrInvalid
	}
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return PaymentChange{}, err
	}
	defer tx.Rollback(ctx)
	// The same lock as a new payment, a renewal and a HesabPay webhook.
	until, err := lockSubscription(ctx, tx, account.ID)
	if err != nil {
		return PaymentChange{}, err
	}
	if change, done, err := repeatedPaymentChange(ctx, tx, account.ID, operation.String(), ref, request.action); err != nil || done {
		return change, err
	}
	payment, err := ref.recorded(ctx, tx, account.ID)
	if err != nil {
		return PaymentChange{}, err
	}
	cancel := request.action == paymentCancel
	if (payment.CancelledAt == nil) != cancel {
		return PaymentChange{}, ErrConflict
	}
	now := s.now().UTC().Truncate(time.Microsecond)
	invoice, err := changeSettledInvoice(ctx, tx, account.ID, ref, payment, request, now)
	if err != nil {
		return PaymentChange{}, err
	}

	terms, err := paidTerms(ctx, tx, account.ID)
	if err != nil {
		return PaymentChange{}, err
	}
	changed, end := replayTerms(terms, ref.source(), ref.id(), cancel)
	end = changedUntil(until, end, cancel)
	change := PaymentChange{Invoice: invoice, Preview: request.preview}
	change.GoldUntilBefore, change.GoldUntilAfter, err = goldUntil(ctx, tx, account.ID, until, end, now)
	if err != nil {
		return PaymentChange{}, err
	}

	var cancelledAt *time.Time
	var kind, note *string
	if cancel {
		cancelledAt, kind = &now, &request.kind
		if request.note != "" {
			note = &request.note
		}
	}
	// updated_at stays: it is the payment date of the oldest paid checkouts.
	_, err = tx.Exec(ctx, `UPDATE `+ref.table()+` SET cancelled_at=$3, cancel_kind=$4, cancel_note=$5
		WHERE account_id=$1::uuid AND id=$2::uuid`, account.ID, payment.PaymentID, cancelledAt, kind, note)
	var constraint *pgconn.PgError
	if errors.As(err, &constraint) && constraint.Code == "23505" {
		// The reference or the activation has been used for another payment.
		return PaymentChange{}, ErrConflict
	}
	if err != nil {
		return PaymentChange{}, err
	}
	for _, term := range changed {
		if term.moved {
			change.MovedPayments++
		}
		if term.source == "manual" {
			_, err = tx.Exec(ctx, `UPDATE web_pro_manual_payments
				SET previous_subscription_expires_at=$3, subscription_expires_at=$4
				WHERE account_id=$1::uuid AND id=$2::uuid`, account.ID, term.id, term.newBase, term.newUntil)
		} else {
			_, err = tx.Exec(ctx, `UPDATE web_pro_orders SET subscription_expires_at=$3
				WHERE account_id=$1::uuid AND id=$2::uuid`, account.ID, term.id, term.newUntil)
		}
		if err != nil {
			return PaymentChange{}, err
		}
	}
	if _, err = tx.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=$2, updated_at=NOW() WHERE account_id=$1::uuid`, account.ID, end); err != nil {
		return PaymentChange{}, err
	}
	if change.Payment, err = ref.recorded(ctx, tx, account.ID); err != nil {
		return PaymentChange{}, err
	}
	if request.preview {
		return change, nil
	}
	var invoiceID, invoiceAction *string
	if invoice != nil {
		invoiceID, invoiceAction = &invoice.ID, &invoice.Action
	}
	_, err = tx.Exec(ctx, `INSERT INTO web_pro_payment_changes(operation_id, account_id, payment_id, payment_source,
		  action, kind, note, invoice_id, invoice_action, gold_until_before, gold_until_after, moved_payments, changed_at)
		VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8::uuid,$9,$10,$11,$12,$13)`,
		operation.String(), account.ID, payment.PaymentID, request.payment.Source, request.action, kind, note,
		invoiceID, invoiceAction, change.GoldUntilBefore, change.GoldUntilAfter, change.MovedPayments, now)
	if errors.As(err, &constraint) && constraint.Code == "23505" {
		// This operation ID belongs to another account.
		return PaymentChange{}, ErrConflict
	}
	if err != nil {
		return PaymentChange{}, err
	}
	return change, tx.Commit(ctx)
}

// repeatedPaymentChange answers a retry with what the first request did.
func repeatedPaymentChange(ctx context.Context, tx pgx.Tx, accountID, operation string, ref billingPaymentRef, action string) (PaymentChange, bool, error) {
	var change PaymentChange
	var paymentID, source, done string
	var invoiceID, invoiceNumber, invoiceAction *string
	err := tx.QueryRow(ctx, `SELECT c.payment_id::text, c.payment_source, c.action, c.gold_until_before, c.gold_until_after,
		  c.moved_payments, c.invoice_id::text, i.number, c.invoice_action
		FROM web_pro_payment_changes c
		LEFT JOIN web_pro_invoices i ON i.account_id=c.account_id AND i.id=c.invoice_id
		WHERE c.operation_id=$1::uuid AND c.account_id=$2::uuid`, operation, accountID).
		Scan(&paymentID, &source, &done, &change.GoldUntilBefore, &change.GoldUntilAfter,
			&change.MovedPayments, &invoiceID, &invoiceNumber, &invoiceAction)
	if errors.Is(err, pgx.ErrNoRows) {
		return PaymentChange{}, false, nil
	}
	if err != nil {
		return PaymentChange{}, false, err
	}
	if paymentID != ref.id() || source != ref.source() || done != action {
		return PaymentChange{}, false, ErrConflict
	}
	if change.Payment, err = ref.recorded(ctx, tx, accountID); err != nil {
		return PaymentChange{}, false, err
	}
	if invoiceID != nil && invoiceNumber != nil {
		change.Invoice = &PaymentChangeInvoice{ID: *invoiceID, Number: *invoiceNumber, Action: *invoiceAction}
	}
	change.GoldUntilBefore, change.GoldUntilAfter = utcTime(change.GoldUntilBefore), utcTime(change.GoldUntilAfter)
	change.Duplicate = true
	return change, true, nil
}

// changeSettledInvoice frees the invoice a cancelled payment settled, or settles
// it again when the payment is put back.
func changeSettledInvoice(ctx context.Context, tx pgx.Tx, accountID string, ref billingPaymentRef,
	payment AdminBillingPayment, request paymentChangeRequest, now time.Time,
) (*PaymentChangeInvoice, error) {
	var invoice PaymentChangeInvoice
	if request.action == paymentCancel {
		err := tx.QueryRow(ctx, `SELECT id::text, number FROM web_pro_invoices
			WHERE account_id=$1::uuid AND (manual_payment_id=$2::uuid OR provider_order_id=$3::uuid)`,
			accountID, ref.manual, ref.provider).Scan(&invoice.ID, &invoice.Number)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		if request.invoice == "" {
			if request.preview {
				return &invoice, nil
			}
			return nil, ErrInvalid
		}
		invoice.Action = request.invoice
		var voidedAt *time.Time
		var reason *string
		if request.invoice == "void" {
			text := cancelledPaymentReason
			voidedAt, reason = &now, &text
		}
		_, err = tx.Exec(ctx, `UPDATE web_pro_invoices
			SET manual_payment_id=NULL, provider_order_id=NULL, paid_at=NULL, voided_at=$3, void_reason=$4
			WHERE account_id=$1::uuid AND id=$2::uuid`, accountID, invoice.ID, voidedAt, reason)
		return &invoice, err
	}

	var untouched bool
	err := tx.QueryRow(ctx, `SELECT i.id::text, i.number, CASE last.invoice_action
			WHEN 'void' THEN i.voided_at=last.changed_at
			ELSE i.paid_at IS NULL AND i.voided_at IS NULL END
		FROM (SELECT invoice_id, invoice_action, changed_at FROM web_pro_payment_changes
			WHERE account_id=$1::uuid AND payment_id=$2::uuid AND payment_source=$3 AND action='cancel'
			ORDER BY id DESC LIMIT 1) last
		JOIN web_pro_invoices i ON i.account_id=$1::uuid AND i.id=last.invoice_id`,
		accountID, payment.PaymentID, ref.source()).Scan(&invoice.ID, &invoice.Number, &untouched)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	invoice.Action = "keep"
	if untouched {
		invoice.Action = "settle"
		_, err = tx.Exec(ctx, `UPDATE web_pro_invoices
			SET manual_payment_id=$3::uuid, provider_order_id=$4::uuid, paid_at=$5, voided_at=NULL, void_reason=NULL
			WHERE account_id=$1::uuid AND id=$2::uuid`, accountID, invoice.ID, ref.manual, ref.provider, payment.RecordedAt)
	}
	return &invoice, err
}

// goldUntil adds what the App Store, Google Play and complimentary access give
// to both dates. Neither is touched by a payment that is cancelled here.
func goldUntil(ctx context.Context, tx pgx.Tx, accountID string, before, after *time.Time, now time.Time) (*time.Time, *time.Time, error) {
	var store, granted *time.Time
	err := tx.QueryRow(ctx, `SELECT
		(SELECT valid_until FROM kaata_store_customers WHERE account_id=$1::uuid),
		(SELECT MAX(expires_at) FROM web_pro_manual_grants WHERE account_id=$1::uuid AND revoked_at IS NULL AND expires_at>$2)`,
		accountID, now).Scan(&store, &granted)
	if err != nil {
		return nil, nil, err
	}
	other := effectiveProExpiry(store, granted)
	return utcTime(effectiveProExpiry(before, other)), utcTime(effectiveProExpiry(after, other)), nil
}

// DismissedCheckouts counts the unfinished checkouts that were put away.
type DismissedCheckouts struct {
	Dismissed int64 `json:"dismissed"`
}

// DismissCheckouts puts away the checkouts a customer started and never paid.
// One whose payment page may still be open stays. A payment that arrives late
// is still honoured, whatever the checkout's status says by then.
func (s *Service) DismissCheckouts(ctx context.Context, accountID string) (DismissedCheckouts, error) {
	tx, account, err := s.beginBilling(ctx, accountID, true)
	if err != nil {
		return DismissedCheckouts{}, err
	}
	defer tx.Rollback(ctx)
	if _, err := lockSubscription(ctx, tx, account.ID); err != nil {
		return DismissedCheckouts{}, err
	}
	tag, err := tx.Exec(ctx, `UPDATE web_pro_orders SET status='expired', updated_at=NOW()
		WHERE account_id=$1::uuid AND status IN ('creating','pending') AND NOT (`+openCheckout+`)`, account.ID, s.now())
	if err != nil {
		return DismissedCheckouts{}, err
	}
	return DismissedCheckouts{Dismissed: tag.RowsAffected()}, tx.Commit(ctx)
}
