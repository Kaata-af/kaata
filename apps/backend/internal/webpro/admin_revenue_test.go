package webpro

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

const revenuePath = "/v1/admin/pro/revenue"

func revenueTestRouter(s *Service, key string) http.Handler {
	r := chi.NewRouter()
	r.Use(httpx.AdminKeyMiddleware(key))
	r.Get(revenuePath, NewHandler(s).AdminRevenue)
	return r
}

func TestAdminRevenueAccessAndQuery(t *testing.T) {
	const key = "synthetic-operator-key"
	r := revenueTestRouter(nil, key)
	for _, token := range []string{"", "regular-account-token"} {
		if got := adminBillingRequest(r, http.MethodGet, revenuePath, token, ""); got.Code != http.StatusUnauthorized {
			t.Fatalf("non-admin revenue request: %d", got.Code)
		}
	}
	if got := adminBillingRequest(revenueTestRouter(nil, ""), http.MethodGet, revenuePath, key, ""); got.Code != http.StatusNotFound {
		t.Fatalf("revenue exposed without an admin key: %d", got.Code)
	}
	for _, q := range []string{"", "0", "31", "-30", "9000", "month", "7&days=7", "%ZZ"} {
		got := adminBillingRequest(r, http.MethodGet, revenuePath+"?days="+q, key, "")
		if got.Code != http.StatusBadRequest || got.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("invalid range %q: %d, %v", q, got.Code, got.Header())
		}
	}
}

func TestAdminRevenueKabulWindows(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	s := NewService(pool, testConfig())
	id := seedAccount(t, pool)
	ctx := t.Context()
	const key = "synthetic-operator-key"
	r := revenueTestRouter(s, key)
	// January 8 at 00:10 in Kabul. Neither the host nor UTC sets these dates.
	now := time.Date(2027, 1, 7, 19, 40, 0, 123456000, time.UTC)
	s.now = func() time.Time { return now.In(time.FixedZone("west", -8*3600)) }
	for _, tc := range []struct {
		query string
		days  int
	}{{"", 30}, {"?days=7", 7}, {"?days=30", 30}, {"?days=90", 90}, {"?days=365", 365}} {
		got := adminBillingRequest(r, http.MethodGet, revenuePath+tc.query, key, "")
		if got.Code != http.StatusOK || got.Header().Get("Cache-Control") != "no-store" || got.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("revenue response: %d, %v", got.Code, got.Header())
		}
		var empty AdminRevenueReport
		want := AdminRevenueReport{
			GeneratedAt: now, Days: tc.days, Currency: "AFN", Records: []RevenueRecord{},
			From: time.Date(2027, 1, 8, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 1-tc.days).Format(time.DateOnly), Through: "2027-01-08",
		}
		if err := json.Unmarshal(got.Body.Bytes(), &empty); err != nil || !reflect.DeepEqual(empty, want) {
			t.Fatalf("empty %q: %s, %v", tc.query, got.Body.String(), err)
		}
	}

	from := time.Date(2027, 1, 1, 19, 30, 0, 0, time.UTC)
	prevFrom, prevThrough := from.AddDate(0, 0, -7), now.AddDate(0, 0, -7)
	for i, stamp := range []time.Time{
		prevFrom.Add(-time.Microsecond), prevFrom, prevThrough, prevThrough.Add(time.Microsecond),
		from.Add(-time.Microsecond), from, now, now.Add(time.Microsecond),
	} {
		s.now = func() time.Time { return stamp }
		if _, err := s.RecordManualPayment(ctx, id, ManualPaymentInput{"web_pro_monthly", "cash", "test-" + strconv.Itoa(i)}); err != nil {
			t.Fatal(err)
		}
	}
	s.now = func() time.Time { return now }
	want := AdminRevenueReport{
		GeneratedAt: now, Days: 7, From: "2027-01-02", Through: "2027-01-08", Currency: "AFN",
		PreviousMinor: 40000,
		Records: []RevenueRecord{
			{Day: "2027-01-02", Method: "cash", PlanID: "web_pro_monthly", AmountMinor: 20000, Payments: 1},
			{Day: "2027-01-08", Method: "cash", PlanID: "web_pro_monthly", AmountMinor: 20000, Payments: 1},
		},
	}
	got, err := s.AdminRevenue(ctx, 7)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("window boundaries: %+v, %v, want %+v", got, err, want)
	}
}

func TestAdminRevenueCountsOnlyRecordedPayments(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	s := NewService(pool, testConfig())
	ctx := t.Context()
	id, other := seedAccount(t, pool), seedAccount(t, pool)
	now := time.Date(2027, 1, 2, 19, 29, 59, 0, time.UTC)
	s.now = func() time.Time { return now }
	s.gateway = &fakeGateway{now: now}
	monthly, yearly := "web_pro_monthly", "web_pro_yearly"

	invoice, err := s.IssueInvoice(ctx, id, IssueInvoiceInput{uuid.NewString(), monthly, nil})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.IssueInvoice(ctx, id, IssueInvoiceInput{uuid.NewString(), yearly, nil}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GrantManualPro(ctx, id, ManualGrantInput{uuid.NewString(), now.AddDate(0, 1, 0), "Synthetic grant"}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO kaata_store_customers(account_id,valid_until) VALUES($1,$2)`, other, now.AddDate(1, 0, 0)); err != nil {
		t.Fatal(err)
	}
	order, err := s.Checkout(ctx, id, yearly, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if got, err := s.AdminRevenue(ctx, 30); err != nil || len(got.Records) != 0 || got.PreviousMinor != 0 {
		t.Fatalf("unpaid invoices, pending checkout or access counted as money: %+v, %v", got, err)
	}

	cash := ManualPaymentInput{monthly, "cash", "Synthetic-001"}
	manual, err := s.RecordManualPayment(ctx, id, cash)
	if err != nil {
		t.Fatal(err)
	}
	if retry, err := s.RecordManualPayment(ctx, id, cash); err != nil || !retry.Duplicate {
		t.Fatalf("expected duplicate receipt: %+v, %v", retry, err)
	}
	linked := BillingPaymentInput{manual.Payment.PaymentID, "manual"}
	if _, err := s.ApplyInvoicePayment(ctx, id, invoice.ID, linked); err != nil {
		t.Fatal(err)
	}
	if _, err := s.IssueReceipt(ctx, id, linked); err != nil {
		t.Fatal(err)
	}

	if err := s.fulfill(ctx, paymentFor(order, now, "synthetic-revenue")); err != nil {
		t.Fatal(err)
	}
	// The provider uses the database clock. Put its confirmation in the fixture window.
	if _, err := pool.Exec(ctx, `UPDATE web_pro_orders SET paid_at=$2 WHERE id=$1`, order.ID, now); err != nil {
		t.Fatal(err)
	}
	for _, input := range []ManualPaymentInput{
		{monthly, "cash", "Synthetic-002"},
		{yearly, "cash", "Synthetic-003"},
		{monthly, "bank_transfer", "Synthetic-004"},
	} {
		if _, err := s.RecordManualPayment(ctx, other, input); err != nil {
			t.Fatal(err)
		}
	}
	now = now.Add(time.Second) // Next Kabul date.
	if _, err := s.RecordManualPayment(ctx, other, ManualPaymentInput{monthly, "other", "Synthetic-005"}); err != nil {
		t.Fatal(err)
	}
	// Historical amounts can differ from today's plan prices. Customer state
	// changes do not retroactively remove money already recorded.
	if _, err := pool.Exec(ctx, `UPDATE web_pro_manual_payments SET amount_minor=20555 WHERE reference='Synthetic-005'`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE accounts SET disabled_at=NOW() WHERE id=$1`, other); err != nil {
		t.Fatal(err)
	}

	const key = "synthetic-operator-key"
	res := adminBillingRequest(revenueTestRouter(s, key), http.MethodGet, revenuePath, key, "")
	body := res.Body.String()
	for _, private := range []string{id, other, "Synthetic-", invoice.ID, manual.Payment.PaymentID, order.ID, "@example.test"} {
		if strings.Contains(body, private) {
			t.Fatalf("unexpected customer or transaction details: %s", body)
		}
	}
	var got AdminRevenueReport
	want := []RevenueRecord{
		{"2027-01-02", "bank_transfer", monthly, 20000, 1},
		{"2027-01-02", "cash", monthly, 40000, 2},
		{"2027-01-02", "cash", yearly, 200000, 1},
		{"2027-01-02", "hesabpay", yearly, 200000, 1},
		{"2027-01-03", "other", monthly, 20555, 1},
	}
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil || !reflect.DeepEqual(got.Records, want) || got.PreviousMinor != 0 {
		t.Fatalf("grouped payments: %s, %v, want %v", body, err, want)
	}

	// Use the same timestamp as the payment history for a paid order that
	// lacks a dedicated paid_at, even if the two clocks span Kabul midnight.
	if _, err := pool.Exec(ctx, `UPDATE web_pro_orders SET paid_at=NULL,updated_at=$2 WHERE id=$1`, order.ID, now); err != nil {
		t.Fatal(err)
	}
	want[3].Day = "2027-01-03"
	got, err = s.AdminRevenue(ctx, 30)
	if err != nil || !reflect.DeepEqual(got.Records, want) {
		t.Fatalf("legacy payment timestamp: %+v, %v, want %v", got.Records, err, want)
	}
}
