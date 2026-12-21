package webpro

import (
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestAdminBillingIndexCombinesFullHistories(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	id := seedAccount(t, pool)
	s := NewService(pool, testConfig())
	now := time.Date(2027, 1, 1, 16, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	s.gateway = &fakeGateway{now: now}

	issue := func(due *string) AdminInvoice {
		t.Helper()
		invoice, err := s.IssueInvoice(ctx, id, IssueInvoiceInput{uuid.NewString(), "web_pro_monthly", due})
		if err != nil {
			t.Fatal(err)
		}
		return invoice
	}
	early, next, later := "2027-01-02", "2027-01-08", "2027-01-10"
	toPay, toVoid := issue(&early), issue(&early)
	first := issue(&next)
	issue(&later)
	for range billingPageSize {
		issue(nil)
	}
	if _, err := s.VoidInvoice(ctx, id, toVoid.ID, "Replacement"); err != nil {
		t.Fatal(err)
	}
	manual, err := s.RecordManualPayment(ctx, id, ManualPaymentInput{"web_pro_monthly", "cash", "Synthetic-Billing-1"})
	if err != nil {
		t.Fatal(err)
	}
	cash := BillingPaymentInput{manual.Payment.PaymentID, "manual"}
	if _, err := s.ApplyInvoicePayment(ctx, id, toPay.ID, cash); err != nil {
		t.Fatal(err)
	}
	order, err := s.Checkout(ctx, id, "web_pro_monthly", uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	grantUntil := now.AddDate(0, 3, 0)
	grant, err := s.GrantManualPro(ctx, id, ManualGrantInput{uuid.NewString(), grantUntil, "Synthetic grant"})
	if err != nil {
		t.Fatal(err)
	}
	lastPayment := now
	check := func(activeGrant *time.Time) {
		t.Helper()
		status, err := s.AdminSubscription(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		index, err := s.AdminBillingIndex(ctx)
		want := AdminBillingSummary{
			AccountID: id, PaidExpiresAt: status.PaidExpiresAt, GrantExpiresAt: activeGrant,
			OpenInvoices: billingPageSize + 2, OutstandingMinor: first.AmountMinor * (billingPageSize + 2),
			NextDueOn: &next, LastPaymentAt: &lastPayment, LastActivityAt: &now,
		}
		if err != nil || len(index.Accounts) != 1 || !reflect.DeepEqual(index.Accounts[0], want) {
			t.Fatalf("index = %+v, %v, want %+v", index, err, want)
		}
	}
	check(&grantUntil) // Pending checkout is not a payment.
	now = now.Add(time.Minute)
	if err := s.fulfill(ctx, paymentFor(order, now, "synthetic-index-renewal")); err != nil {
		t.Fatal(err)
	}
	// Fulfillment stamps the database clock. Keep the fixture on the service's test clock.
	if _, err := pool.Exec(ctx, `UPDATE web_pro_orders SET paid_at=$2 WHERE id=$1`, order.ID, now); err != nil {
		t.Fatal(err)
	}
	lastPayment = now
	check(&grantUntil)
	if _, err := pool.Exec(ctx, `INSERT INTO kaata_store_customers(account_id, valid_until) VALUES ($1, $2)`, id, now.AddDate(1, 0, 0)); err != nil {
		t.Fatal(err)
	}
	check(&grantUntil) // The store renewal extends paid access without changing the web payment date.
	now = now.Add(time.Minute)
	if _, err := s.RevokeManualPro(ctx, id, grant.Grant.ID, RevokeManualGrantInput{uuid.NewString(), "Correction"}); err != nil {
		t.Fatal(err)
	}
	check(nil)
	now = now.Add(time.Minute)
	if _, err := s.IssueReceipt(ctx, id, cash); err != nil {
		t.Fatal(err)
	}
	check(nil)
}

func TestAdminBillingIndexStoreAndAccountScope(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	s := NewService(pool, Config{})
	now := time.Date(2027, 1, 1, 16, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	store, grantOnly := seedAccount(t, pool), seedAccount(t, pool)
	disabled, deleting, empty := seedAccount(t, pool), seedAccount(t, pool), seedAccount(t, pool)
	until := now.AddDate(0, 6, 0)
	for _, id := range []string{store, disabled, deleting} {
		if _, err := pool.Exec(ctx, `INSERT INTO kaata_store_customers(account_id, valid_until, checked_ms) VALUES ($1, $2, $3)`, id, until, now.UnixMilli()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO web_pro_subscriptions(account_id, valid_until) VALUES ($1, NULL)`, empty); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE accounts SET disabled_at=NOW() WHERE id=$1`, disabled); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE accounts SET pending_delete_at=NOW() WHERE id=$1`, deleting); err != nil {
		t.Fatal(err)
	}
	granted := now
	if _, err := s.GrantManualPro(ctx, grantOnly, ManualGrantInput{uuid.NewString(), until, "Synthetic grant"}); err != nil {
		t.Fatal(err)
	}
	now = until
	index, err := s.AdminBillingIndex(ctx)
	if err != nil || len(index.Accounts) != 2 {
		t.Fatalf("billing scope: %+v, %v", index, err)
	}
	got := map[string]AdminBillingSummary{}
	for _, summary := range index.Accounts {
		got[summary.AccountID] = summary
	}
	want := map[string]AdminBillingSummary{
		store:     {AccountID: store, PaidExpiresAt: &until},
		grantOnly: {AccountID: grantOnly, LastActivityAt: &granted},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("billing index = %+v, want %+v", got, want)
	}
}
