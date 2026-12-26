package webpro

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func cancelInput(id, source, kind string) CancelPaymentInput {
	return CancelPaymentInput{OperationID: uuid.NewString(), PaymentID: id, Source: source, Kind: kind}
}

// goldEnds reads what every payment gives and where the web Gold ends.
func goldEnds(t *testing.T, pool *pgxpool.Pool, accountID string) (map[string]string, *time.Time) {
	t.Helper()
	ends := map[string]string{}
	rows, err := pool.Query(t.Context(), `
		SELECT id::text, concat_ws('|', previous_subscription_expires_at, subscription_expires_at, cancelled_at IS NOT NULL)
		FROM web_pro_manual_payments WHERE account_id=$1::uuid
		UNION ALL SELECT id::text, concat_ws('|', subscription_expires_at, paid_at, cancelled_at IS NOT NULL)
		FROM web_pro_orders WHERE account_id=$1::uuid AND status='paid'`, accountID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id, end string
		if err := rows.Scan(&id, &end); err != nil {
			t.Fatal(err)
		}
		ends[id] = end
	}
	var until *time.Time
	if err := pool.QueryRow(t.Context(), `SELECT valid_until FROM web_pro_subscriptions WHERE account_id=$1::uuid`, accountID).Scan(&until); err != nil {
		t.Fatal(err)
	}
	return ends, until
}

func paidCheckout(t *testing.T, s *Service, accountID, plan, txn string) Order {
	t.Helper()
	order, err := s.Checkout(t.Context(), accountID, plan, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if err := s.fulfill(t.Context(), paymentFor(order, s.now(), txn)); err != nil {
		t.Fatal(err)
	}
	return order
}

func TestCancelledTestCheckoutLeavesNoTrace(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	now := time.Date(2027, 1, 31, 10, 30, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	gateway := &fakeGateway{now: now}
	s.gateway = gateway
	accountID, other := seedAccount(t, pool), seedAccount(t, pool)
	order := paidCheckout(t, s, accountID, "web_pro_yearly", "synthetic-test-checkout")
	if _, err := s.IssueReceipt(ctx, accountID, BillingPaymentInput{order.ID, "hesabpay"}); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	gateway.now = now
	end := time.Date(2028, 1, 31, 10, 30, 0, 0, time.UTC)

	// A preview answers with the same change and leaves everything alone.
	input := cancelInput(order.ID, "hesabpay", "test")
	input.Note = "  My own test  "
	input.Preview = true
	before, _ := goldEnds(t, pool, accountID)
	preview, err := s.CancelPayment(ctx, accountID, input)
	if err != nil || !preview.Preview || preview.Duplicate || !sameEnd(preview.GoldUntilBefore, &end) || preview.GoldUntilAfter != nil ||
		preview.MovedPayments != 0 || preview.Invoice != nil || preview.Payment.PaymentID != order.ID {
		t.Fatalf("preview = %+v, %v", preview, err)
	}
	if after, until := goldEnds(t, pool, accountID); after[order.ID] != before[order.ID] || !sameEnd(until, &end) {
		t.Fatalf("preview changed the payment: %v, %v", after, until)
	}

	if _, err := s.CancelPayment(ctx, other, cancelInput(order.ID, "hesabpay", "test")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cancelled another customer's payment: %v", err)
	}
	if _, err := s.CancelPayment(ctx, accountID, cancelInput(order.ID, "manual", "test")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cancelled a payment from the wrong source: %v", err)
	}
	input.Preview = false
	done, err := s.CancelPayment(ctx, accountID, input)
	if err != nil || done.Preview || done.GoldUntilAfter != nil || done.Payment.CancelledAt == nil || !done.Payment.CancelledAt.Equal(now) ||
		*done.Payment.CancelKind != "test" || *done.Payment.CancelNote != "My own test" {
		t.Fatalf("cancelled payment = %+v, %v", done, err)
	}
	retry, err := s.CancelPayment(ctx, accountID, input)
	if err != nil || !retry.Duplicate || !sameEnd(retry.GoldUntilBefore, &end) || retry.GoldUntilAfter != nil {
		t.Fatalf("retry = %+v, %v", retry, err)
	}
	if _, err := s.CancelPayment(ctx, accountID, cancelInput(order.ID, "hesabpay", "test")); !errors.Is(err, ErrConflict) {
		t.Fatalf("cancelled twice: %v", err)
	}

	status, err := s.Status(ctx, accountID)
	if err != nil || status.Status != "trial" || status.SubscriptionExpiresAt != nil {
		t.Fatalf("Gold survived the cancelled payment: %+v, %v", status, err)
	}
	var gold bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM active_kaata_pro WHERE account_id=$1::uuid)`, accountID).Scan(&gold); err != nil || gold {
		t.Fatalf("the apps still see Gold: %v, %v", gold, err)
	}
	admin, err := s.AdminSubscription(ctx, accountID)
	if err != nil || len(admin.Payments) != 0 || admin.CancelledPayments != 1 || admin.PendingCheckout {
		t.Fatalf("admin status = %+v, %v", admin, err)
	}
	counted, err := s.ListBillingPayments(ctx, accountID, 0, false)
	if err != nil || len(counted.Payments) != 0 {
		t.Fatalf("payments = %+v, %v", counted, err)
	}
	cancelled, err := s.ListBillingPayments(ctx, accountID, 0, true)
	if err != nil || len(cancelled.Payments) != 1 || cancelled.Payments[0].CancelledAt == nil {
		t.Fatalf("cancelled payments = %+v, %v", cancelled, err)
	}
	index, err := s.AdminBillingIndex(ctx)
	if err != nil || len(index.Accounts) != 0 {
		t.Fatalf("billing list kept the test checkout: %+v, %v", index, err)
	}
	revenue, err := s.AdminRevenue(ctx, 30)
	if err != nil || len(revenue.Records) != 0 || revenue.CancelledPayments != 1 || revenue.CancelledMinor != 200000 {
		t.Fatalf("revenue = %+v, %v", revenue, err)
	}
	if _, err := s.IssueReceipt(ctx, accountID, BillingPaymentInput{order.ID, "hesabpay"}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("receipt for a cancelled payment: %v", err)
	}
	if seen, err := s.GetOrder(ctx, accountID, order.ID); err != nil || seen.Status != "failed" || !seen.CanStartNewCheckout {
		t.Fatalf("the customer's old link = %+v, %v", seen, err)
	}

	// HesabPay can deliver the same payment again.
	if err := s.fulfill(ctx, paymentFor(order, now, "synthetic-test-checkout")); err != nil {
		t.Fatal(err)
	}
	if _, until := goldEnds(t, pool, accountID); until != nil {
		t.Fatalf("a repeated delivery gave the Gold back: %v", until)
	}
	// The customer can still buy Gold.
	paidCheckout(t, s, accountID, "web_pro_monthly", "synthetic-real-checkout")
	if status, err := s.Status(ctx, accountID); err != nil || status.Status != "active" {
		t.Fatalf("status after a real payment = %+v, %v", status, err)
	}
}

func TestCancellingMovesOnlyTheTimeThatDependedOnIt(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	now := time.Date(2027, 1, 31, 10, 30, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	gateway := &fakeGateway{now: now}
	s.gateway = gateway
	at := func(moment time.Time) { now, gateway.now = moment, moment }
	accountID := seedAccount(t, pool)
	record := func(plan, reference string) string {
		t.Helper()
		result, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{plan, "cash", reference})
		if err != nil {
			t.Fatal(err)
		}
		return result.Payment.PaymentID
	}
	old := record("web_pro_monthly", "old-month") // to 28 February
	at(time.Date(2027, 3, 10, 8, 0, 0, 0, time.UTC))
	year := record("web_pro_yearly", "wrong-year") // a new start, to 10 March 2028
	at(time.Date(2027, 3, 20, 8, 0, 0, 0, time.UTC))
	month := paidCheckout(t, s, accountID, "web_pro_monthly", "synthetic-month").ID // to 10 April 2028
	at(time.Date(2027, 4, 2, 8, 0, 0, 0, time.UTC))
	last := record("web_pro_monthly", "last-month") // to 10 May 2028
	original, until := goldEnds(t, pool, accountID)
	if want := time.Date(2028, 5, 10, 8, 0, 0, 0, time.UTC); !sameEnd(until, &want) {
		t.Fatalf("Gold ends %v, want %v", until, want)
	}

	// Without the first month nothing else moves: the year started afresh.
	first := cancelInput(old, "manual", "refunded")
	change, err := s.CancelPayment(ctx, accountID, first)
	if err != nil || change.MovedPayments != 0 || !sameEnd(change.GoldUntilAfter, until) {
		t.Fatalf("cancelled month = %+v, %v", change, err)
	}
	ends, _ := goldEnds(t, pool, accountID)
	for _, id := range []string{year, month, last} {
		// Only the note of what came before the year is gone.
		if !strings.HasSuffix(original[id], ends[id]) {
			t.Fatalf("a later payment moved: %q, was %q", ends[id], original[id])
		}
	}

	// Without the year, the HesabPay month starts the day it was paid and the
	// last month follows it.
	change, err = s.CancelPayment(ctx, accountID, cancelInput(year, "manual", "mistake"))
	want := time.Date(2027, 5, 20, 8, 0, 0, 0, time.UTC)
	if err != nil || change.MovedPayments != 2 || !sameEnd(change.GoldUntilBefore, until) || !sameEnd(change.GoldUntilAfter, &want) {
		t.Fatalf("cancelled year = %+v, %v", change, err)
	}
	var monthEnd, lastBase, lastEnd time.Time
	if err := pool.QueryRow(ctx, `SELECT o.subscription_expires_at, p.previous_subscription_expires_at, p.subscription_expires_at
		FROM web_pro_orders o, web_pro_manual_payments p WHERE o.id=$1::uuid AND p.id=$2::uuid`, month, last).Scan(&monthEnd, &lastBase, &lastEnd); err != nil {
		t.Fatal(err)
	}
	april := time.Date(2027, 4, 20, 8, 0, 0, 0, time.UTC)
	if !monthEnd.Equal(april) || !lastBase.Equal(april) || !lastEnd.Equal(want) {
		t.Fatalf("moved ends = %v, %v, %v", monthEnd, lastBase, lastEnd)
	}

	// The same receipt number can be used for the right plan now.
	at(time.Date(2027, 4, 3, 8, 0, 0, 0, time.UTC))
	again, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_monthly", "cash", "WRONG-year"})
	if err != nil || again.Duplicate || !again.SubscriptionExpiresAt.Equal(time.Date(2027, 6, 20, 8, 0, 0, 0, time.UTC)) {
		t.Fatalf("payment recorded again = %+v, %v", again, err)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), year, "manual", false}); !errors.Is(err, ErrConflict) {
		t.Fatalf("restored a payment whose receipt number is in use: %v", err)
	}
	if _, err := s.CancelPayment(ctx, accountID, cancelInput(again.Payment.PaymentID, "manual", "mistake")); err != nil {
		t.Fatal(err)
	}

	// Putting both back returns every payment to the exact dates it had.
	restored, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), year, "manual", false})
	if err != nil || restored.MovedPayments != 2 || !sameEnd(restored.GoldUntilAfter, until) || restored.Payment.CancelledAt != nil || restored.Payment.CancelKind != nil {
		t.Fatalf("restored year = %+v, %v", restored, err)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), old, "manual", false}); err != nil {
		t.Fatal(err)
	}
	ends, final := goldEnds(t, pool, accountID)
	for _, id := range []string{old, year, month, last} {
		if ends[id] != original[id] {
			t.Fatalf("restored payment = %q, was %q", ends[id], original[id])
		}
	}
	if !sameEnd(final, until) {
		t.Fatalf("Gold ends %v after everything was put back, was %v", final, until)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), year, "manual", false}); !errors.Is(err, ErrConflict) {
		t.Fatalf("restored a payment that counts: %v", err)
	}
}

func TestCancellingFreesTheInvoiceAndActivation(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	now := time.Date(2027, 1, 10, 6, 0, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	accountID := seedAccount(t, pool)
	invoice := func() AdminInvoice {
		t.Helper()
		issued, err := s.IssueInvoice(ctx, accountID, IssueInvoiceInput{uuid.NewString(), "web_pro_monthly", nil})
		if err != nil {
			t.Fatal(err)
		}
		return issued
	}
	read := func(id string) AdminInvoice {
		t.Helper()
		page, err := s.ListInvoices(ctx, accountID, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range page.Invoices {
			if item.ID == id {
				return item
			}
		}
		t.Fatalf("invoice %s is gone", id)
		return AdminInvoice{}
	}

	// Gold was given while the transfer was on its way, then paid.
	grant, err := s.GrantManualPro(ctx, accountID, ManualGrantInput{uuid.NewString(), now.AddDate(0, 0, 7), "Waiting for the transfer"})
	if err != nil {
		t.Fatal(err)
	}
	now = now.AddDate(0, 0, 3)
	issued := invoice()
	paid, err := s.PayInvoice(ctx, accountID, issued.ID, ManualPaymentDetails{Method: "cash", ActivationGrantID: &grant.Grant.ID})
	end := time.Date(2027, 2, 10, 6, 0, 0, 0, time.UTC)
	if err != nil || paid.Status != "paid" || !sameEnd(paid.SubscriptionExpiresAt, &end) {
		t.Fatalf("paid invoice = %+v, %v", paid, err)
	}

	input := cancelInput(*paid.PaymentID, "manual", "mistake")
	if _, err := s.CancelPayment(ctx, accountID, input); !errors.Is(err, ErrInvalid) {
		t.Fatalf("cancelled without deciding about the invoice: %v", err)
	}
	input.Preview = true
	preview, err := s.CancelPayment(ctx, accountID, input)
	graceEnd := grant.Grant.ExpiresAt
	if err != nil || preview.Invoice == nil || preview.Invoice.Number != issued.Number || preview.Invoice.Action != "" ||
		!sameEnd(preview.GoldUntilBefore, &end) || !sameEnd(preview.GoldUntilAfter, &graceEnd) {
		t.Fatalf("preview = %+v, %v", preview, err)
	}
	input.Preview, input.Invoice = false, "reopen"
	change, err := s.CancelPayment(ctx, accountID, input)
	if err != nil || change.Invoice.Action != "reopen" || read(issued.ID).Status != "unpaid" {
		t.Fatalf("reopened invoice = %+v, %v", change, err)
	}

	// The same invoice and the same activation can be paid properly.
	paidAgain, err := s.PayInvoice(ctx, accountID, issued.ID, ManualPaymentDetails{Method: "hesabpay_transfer", ActivationGrantID: &grant.Grant.ID})
	if err != nil || paidAgain.Status != "paid" || !sameEnd(paidAgain.SubscriptionExpiresAt, &end) || *paidAgain.PaymentID == *paid.PaymentID {
		t.Fatalf("paid again = %+v, %v", paidAgain, err)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), *paid.PaymentID, "manual", false}); !errors.Is(err, ErrConflict) {
		t.Fatalf("one activation paid twice: %v", err)
	}

	// A void invoice stays void until its payment is put back.
	void := cancelInput(*paidAgain.PaymentID, "manual", "refunded")
	void.Invoice = "void"
	if _, err := s.CancelPayment(ctx, accountID, void); err != nil {
		t.Fatal(err)
	}
	if got := read(issued.ID); got.Status != "void" || *got.VoidReason != "Payment cancelled" || got.PaymentID != nil {
		t.Fatalf("void invoice = %+v", got)
	}
	restored, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), *paidAgain.PaymentID, "manual", false})
	if err != nil || restored.Invoice == nil || restored.Invoice.Action != "settle" {
		t.Fatalf("restored payment = %+v, %v", restored, err)
	}
	if got := read(issued.ID); got.Status != "paid" || *got.PaymentID != *paidAgain.PaymentID || !got.PaidAt.Equal(paidAgain.PaidAt.UTC()) {
		t.Fatalf("settled invoice = %+v", got)
	}

	// An invoice that was paid another way in the meantime stays as it is.
	reopened := cancelInput(*paidAgain.PaymentID, "manual", "duplicate")
	reopened.Invoice = "reopen"
	if _, err := s.CancelPayment(ctx, accountID, reopened); err != nil {
		t.Fatal(err)
	}
	other, err := s.PayInvoice(ctx, accountID, issued.ID, ManualPaymentDetails{Method: "cash"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), *paidAgain.PaymentID, "manual", false}); !errors.Is(err, ErrConflict) {
		t.Fatalf("restored a payment whose reference is in use: %v", err)
	}
	if got := read(issued.ID); *got.PaymentID != *other.PaymentID {
		t.Fatalf("invoice changed hands: %+v", got)
	}
}

func TestCancelledPaymentKeepsStoreAndGivenGold(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	now := time.Date(2027, 1, 10, 6, 0, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	accountID := seedAccount(t, pool)
	paid, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_yearly", "cash", "cash-year"})
	if err != nil {
		t.Fatal(err)
	}
	store := now.AddDate(0, 2, 0)
	if _, err := pool.Exec(ctx, `INSERT INTO kaata_store_customers(account_id,valid_until) VALUES($1,$2)`, accountID, store); err != nil {
		t.Fatal(err)
	}
	change, err := s.CancelPayment(ctx, accountID, cancelInput(paid.Payment.PaymentID, "manual", "refunded"))
	if err != nil || !sameEnd(change.GoldUntilBefore, &paid.SubscriptionExpiresAt) || !sameEnd(change.GoldUntilAfter, &store) {
		t.Fatalf("change = %+v, %v", change, err)
	}

	// An end that was shortened by hand never grows by cancelling something,
	// and a longer one is not cut by putting something back.
	first, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_yearly", "cash", "cash-two"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_monthly", "cash", "cash-three"})
	if err != nil {
		t.Fatal(err)
	}
	short := now.AddDate(0, 0, 5)
	if _, err := pool.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=$2 WHERE account_id=$1::uuid`, accountID, short); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CancelPayment(ctx, accountID, cancelInput(second.Payment.PaymentID, "manual", "other")); err != nil {
		t.Fatal(err)
	}
	if _, until := goldEnds(t, pool, accountID); !sameEnd(until, &short) {
		t.Fatalf("cancelling added time: %v", until)
	}
	long := first.SubscriptionExpiresAt.AddDate(5, 0, 0)
	if _, err := pool.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=$2 WHERE account_id=$1::uuid`, accountID, long); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestorePayment(ctx, accountID, RestorePaymentInput{uuid.NewString(), second.Payment.PaymentID, "manual", false}); err != nil {
		t.Fatal(err)
	}
	if _, until := goldEnds(t, pool, accountID); !sameEnd(until, &long) {
		t.Fatalf("putting a payment back took time away: %v", until)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM accounts WHERE id=$1::uuid`, accountID); err != nil {
		t.Fatalf("the change history blocked deletion: %v", err)
	}
}

func TestCompetingCancellationsActOnce(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	s := NewService(pool, testConfig())
	accountID := seedAccount(t, pool)
	paid, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_monthly", "cash", "cash-once"})
	if err != nil {
		t.Fatal(err)
	}
	var group sync.WaitGroup
	results := make([]error, 6)
	for i := range results {
		group.Add(1)
		go func() {
			defer group.Done()
			_, results[i] = s.CancelPayment(ctx, accountID, cancelInput(paid.Payment.PaymentID, "manual", "duplicate"))
		}()
	}
	group.Wait()
	done := 0
	for _, err := range results {
		if err == nil {
			done++
		} else if !errors.Is(err, ErrConflict) {
			t.Fatal(err)
		}
	}
	var changes int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM web_pro_payment_changes`).Scan(&changes); err != nil || done != 1 || changes != 1 {
		t.Fatalf("%d cancellations, %d records, %v", done, changes, err)
	}
}

func TestDismissingUnfinishedCheckouts(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	now := time.Date(2027, 1, 31, 10, 30, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	gateway := &fakeGateway{now: now}
	s.gateway = gateway
	accountID, other := seedAccount(t, pool), seedAccount(t, pool)
	order, err := s.Checkout(ctx, accountID, "web_pro_yearly", uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Checkout(ctx, other, "web_pro_monthly", uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	admin, err := s.AdminSubscription(ctx, accountID)
	if err != nil || !admin.PendingCheckout || len(admin.Checkouts) != 1 || !admin.Checkouts[0].Open ||
		admin.Checkouts[0].OrderID != order.ID || admin.Checkouts[0].AmountMinor != 200000 || !admin.Checkouts[0].StartedAt.Equal(now) {
		t.Fatalf("open checkout = %+v, %v", admin.Checkouts, err)
	}
	if got, err := s.DismissCheckouts(ctx, accountID); err != nil || got.Dismissed != 0 {
		t.Fatalf("put away a checkout the customer may be paying: %+v, %v", got, err)
	}
	now = now.Add(16 * time.Minute)
	if admin, err = s.AdminSubscription(ctx, accountID); err != nil || admin.Checkouts[0].Open {
		t.Fatalf("ended checkout = %+v, %v", admin.Checkouts, err)
	}
	if got, err := s.DismissCheckouts(ctx, accountID); err != nil || got.Dismissed != 1 {
		t.Fatalf("dismissed = %+v, %v", got, err)
	}
	if admin, err = s.AdminSubscription(ctx, accountID); err != nil || admin.PendingCheckout || admin.Checkouts == nil || len(admin.Checkouts) != 0 {
		t.Fatalf("status after dismissing = %+v, %v", admin, err)
	}
	if left, err := s.AdminSubscription(ctx, other); err != nil || !left.PendingCheckout {
		t.Fatalf("dismissed another customer's checkout: %+v, %v", left, err)
	}
	if status, err := s.Status(ctx, accountID); err != nil || status.PendingOrderID != nil {
		t.Fatalf("customer status = %+v, %v", status, err)
	}
	// The money can still arrive.
	if err := s.fulfill(ctx, paymentFor(order, now, "synthetic-late")); err != nil {
		t.Fatal(err)
	}
	if status, err := s.Status(ctx, accountID); err != nil || status.Status != "active" {
		t.Fatalf("late payment = %+v, %v", status, err)
	}
}

func TestReplayWithoutSavedDates(t *testing.T) {
	day := func(month time.Month, day int) time.Time { return time.Date(2027, month, day, 8, 0, 0, 0, time.UTC) }
	ptr := func(at time.Time) *time.Time { return &at }
	// Checkouts from before the end was saved, on top of time whose payment is
	// no longer on record.
	terms := []paidTerm{
		{source: "manual", id: "first", paidAt: day(1, 5), months: 1, base: ptr(day(1, 20)), until: ptr(day(2, 20))},
		{source: "hesabpay", id: "second", paidAt: day(2, 1), months: 1},
		{source: "hesabpay", id: "third", paidAt: day(6, 1), months: 1},
	}
	changed, end := replayTerms(terms, "manual", "first", true)
	if len(changed) != 1 || changed[0].id != "second" || !changed[0].moved || !changed[0].newUntil.Equal(day(3, 1)) || !end.Equal(day(7, 1)) {
		t.Fatalf("changed = %+v, end %v", changed, end)
	}
	// The unrecorded time stays, whatever is cancelled.
	if _, end := replayTerms(terms[:1], "manual", "first", true); !end.Equal(day(1, 20)) {
		t.Fatalf("lost earlier time: %v", end)
	}
	if changed, end := replayTerms(terms, "hesabpay", "third", true); len(changed) != 0 || !end.Equal(day(3, 20)) {
		t.Fatalf("changed = %+v, end %v", changed, end)
	}
	// The same ID in the other table is another payment.
	if changed, _ := replayTerms(terms, "hesabpay", "first", true); len(changed) != 0 {
		t.Fatalf("changed = %+v", changed)
	}
}

func TestPaymentChangeHTTP(t *testing.T) {
	key := "synthetic-operator-key"
	router := func(s *Service) http.Handler {
		h := NewHandler(s)
		r := chi.NewRouter()
		r.Use(httpx.AdminKeyMiddleware(key))
		r.Route("/v1/admin/users/{account_id}/pro", func(r chi.Router) {
			r.Get("/payments", h.AdminListBillingPayments)
			r.Post("/payments/cancel", h.AdminCancelPayment)
			r.Post("/payments/restore", h.AdminRestorePayment)
			r.Post("/checkouts/dismiss", h.AdminDismissCheckouts)
		})
		return r
	}
	prefix := func(account string) string { return "/v1/admin/users/" + account + "/pro" }
	closed := router(nil)
	for _, suffix := range []string{"/payments/cancel", "/payments/restore", "/checkouts/dismiss"} {
		for _, token := range []string{"", "regular-user-token"} {
			if got := adminBillingRequest(closed, http.MethodPost, prefix(uuid.NewString())+suffix, token, "{}"); got.Code != http.StatusUnauthorized {
				t.Fatalf("%s accepted a non-admin: %d", suffix, got.Code)
			}
		}
		if got := adminBillingRequest(closed, http.MethodPost, prefix(uuid.NewString())+suffix, key, `{"amount_minor":1}`); got.Code != http.StatusBadRequest {
			t.Fatalf("%s accepted an unknown field: %d", suffix, got.Code)
		}
	}
	id, op := uuid.NewString(), uuid.NewString()
	for _, body := range []string{
		`{}`,
		`{"operation_id":"` + op + `","payment_id":"` + id + `","payment_source":"hesabpay","kind":"unknown"}`,
		`{"operation_id":"` + op + `","payment_id":"` + id + `","payment_source":"store","kind":"test"}`,
		`{"operation_id":"no","payment_id":"` + id + `","payment_source":"manual","kind":"test"}`,
		`{"operation_id":"` + op + `","payment_id":"` + id + `","payment_source":"manual","kind":"test","invoice":"delete"}`,
		`{"operation_id":"` + op + `","payment_id":"` + id + `","payment_source":"manual","kind":"test","note":"` + strings.Repeat("x", 241) + `"}`,
	} {
		if got := adminBillingRequest(router(NewService(nil, testConfig())), http.MethodPost, prefix(id)+"/payments/cancel", key, body); got.Code != http.StatusBadRequest {
			t.Fatalf("invalid cancellation accepted: %d %s", got.Code, body)
		}
	}

	pool := testutil.ConnectTestDB(t)
	s := NewService(pool, testConfig())
	accountID := seedAccount(t, pool)
	paid, err := s.RecordManualPayment(t.Context(), accountID, ManualPaymentInput{"web_pro_monthly", "cash", "cash-http"})
	if err != nil {
		t.Fatal(err)
	}
	body := `{"operation_id":"` + op + `","payment_id":"` + paid.Payment.PaymentID + `","payment_source":"manual","kind":"test","note":"","invoice":"","preview":false}`
	got := adminBillingRequest(router(s), http.MethodPost, prefix(accountID)+"/payments/cancel", key, body)
	var change PaymentChange
	if err := json.Unmarshal(got.Body.Bytes(), &change); err != nil || got.Code != http.StatusOK || got.Header().Get("Cache-Control") != "no-store" ||
		change.Payment.CancelledAt == nil || !strings.Contains(got.Body.String(), `"gold_until_after":null`) {
		t.Fatalf("cancelled over HTTP = %d %s, %v", got.Code, got.Body.String(), err)
	}
	if list := adminBillingRequest(router(s), http.MethodGet, prefix(accountID)+"/payments", key, ""); strings.Contains(list.Body.String(), paid.Payment.PaymentID) {
		t.Fatalf("the list still shows it: %s", list.Body.String())
	}
	if list := adminBillingRequest(router(s), http.MethodGet, prefix(accountID)+"/payments?cancelled=1", key, ""); !strings.Contains(list.Body.String(), `"cancel_kind":"test"`) {
		t.Fatalf("the cancelled list = %s", list.Body.String())
	}
	if got := adminBillingRequest(router(s), http.MethodPost, prefix(accountID)+"/checkouts/dismiss", key, "{}"); got.Code != http.StatusOK || strings.TrimSpace(got.Body.String()) != `{"dismissed":0}` {
		t.Fatalf("dismissed = %d %s", got.Code, got.Body.String())
	}
}
