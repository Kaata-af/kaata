package webpro

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func adminProRouter(s *Service, key string) chi.Router {
	h := NewHandler(s)
	r := chi.NewRouter()
	r.Group(func(r chi.Router) {
		r.Use(httpx.AdminKeyMiddleware(key))
		r.Get("/v1/admin/users/{account_id}/pro", h.AdminStatus)
		r.Post("/v1/admin/users/{account_id}/pro", h.AdminRecordPayment)
	})
	return r
}

func adminProRequest(r http.Handler, method, accountID, key, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/v1/admin/users/"+accountID+"/pro", strings.NewReader(body))
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res := httptest.NewRecorder()
	r.ServeHTTP(res, req)
	return res
}

func TestManualPaymentHTTPRejectsUnauthenticatedAndInvalidRequests(t *testing.T) {
	key := "synthetic-admin-key"
	id := uuid.NewString()
	r := adminProRouter(nil, key)
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		if got := adminProRequest(r, method, id, "normal-session-token", "{}"); got.Code != 401 {
			t.Fatalf("%s accepted a regular session: %d", method, got.Code)
		}
		if got := adminProRequest(adminProRouter(nil, ""), method, id, key, "{}"); got.Code != 404 {
			t.Fatalf("%s exposed disabled operator route: %d", method, got.Code)
		}
		if got := adminProRequest(r, method, "not-an-account", key, "{}"); got.Code != 400 {
			t.Fatalf("%s accepted invalid account ID: %d", method, got.Code)
		}
	}
	for _, body := range []string{
		`{"plan_id":"web_pro_monthly","method":"cash","reference":"CASH-1","amount_minor":1}`,
		`{"plan_id":"web_pro_monthly","method":"atoma_pay","reference":"PAY-1","activation_grant_id":null}`,
		`{"plan_id":"web_pro_monthly","method":"atoma_pay","reference":"PAY-1","activation_grant_id":""}`,
		`{"plan_id":"web_pro_monthly","method":"atoma_pay","reference":"PAY-1","activation_grant_id":"invalid"}`,
		`{"plan_id":"web_pro_monthly","method":"atoma_pay","reference":"PAY-1","activation_grant_id":"00000000-0000-0000-0000-000000000000"}`,
		`{"plan_id":"web_pro_monthly","method":"cash","reference":"CASH-1"} {}`,
		`{"reference":"` + strings.Repeat("x", 2100) + `"}`,
	} {
		if got := adminProRequest(r, http.MethodPost, id, key, body); got.Code != 400 || got.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("invalid payment request was not privately rejected: %d", got.Code)
		}
	}
}

func TestAdminTransferUsesOriginalActivationAndPreservesReceiptOnRetry(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	s := NewService(pool, Config{})
	// January 31 at 00:30 Kabul time. Clamping the UTC date gives the wrong day.
	now := time.Date(2027, 1, 30, 20, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	accountID := seedAccount(t, pool)
	grant := ManualGrantInput{OperationID: uuid.NewString(), ExpiresAt: now.AddDate(0, 3, 0)}
	if _, err := s.GrantManualPro(ctx, accountID, grant); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE gold_sales_contact SET whatsapp_e164='+93700000000'`); err != nil {
		t.Fatal(err)
	}
	key := "synthetic-admin-key"
	r := adminProRouter(s, key)
	request := `{"plan_id":"web_pro_monthly","method":"hesabpay_transfer","reference":"Transfer-1","activation_grant_id":"` + grant.OperationID + `"}`
	now = now.AddDate(0, 0, 4)
	res := adminProRequest(r, http.MethodPost, accountID, key, request)
	var result ManualPaymentResult
	want := time.Date(2027, 2, 27, 20, 0, 0, 0, time.UTC)
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &result) != nil || result.Duplicate ||
		result.Payment.ActivationGrantID == nil || *result.Payment.ActivationGrantID != grant.OperationID ||
		result.Payment.Method != "hesabpay_transfer" || !result.Payment.RecordedAt.Equal(now) ||
		!result.SubscriptionExpiresAt.Equal(want) || result.Payment.SubscriptionExpiresAt == nil || !result.Payment.SubscriptionExpiresAt.Equal(want) {
		t.Fatalf("record direct transfer: %d %s", res.Code, res.Body.String())
	}
	res = adminProRequest(r, http.MethodGet, accountID, key, "")
	var view AdminSubscription
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &view) != nil || view.ManualGrant == nil ||
		!view.ManualGrant.ExpiresAt.Equal(grant.ExpiresAt) || view.PaidExpiresAt == nil || !view.PaidExpiresAt.Equal(want) ||
		len(view.Payments) != 1 || view.Payments[0].ActivationGrantID == nil || *view.Payments[0].ActivationGrantID != grant.OperationID ||
		view.GoldTransferRecipient != (GoldTransferRecipient{Name: "Matiullah Safi", Phone: "+93781696644"}) {
		t.Fatalf("incorrect operator history or transfer destination: %d %s", res.Code, res.Body.String())
	}
	payments, err := s.ListBillingPayments(ctx, accountID, 0, false)
	if err != nil || len(payments.Payments) != 1 || payments.Payments[0].ActivationGrantID == nil || *payments.Payments[0].ActivationGrantID != grant.OperationID {
		t.Fatalf("billing payment history: %+v, %v", payments, err)
	}
	receipt, err := s.IssueReceipt(ctx, accountID, BillingPaymentInput{result.Payment.PaymentID, "manual"})
	if err != nil || receipt.Payment.ActivationGrantID == nil || *receipt.Payment.ActivationGrantID != grant.OperationID ||
		receipt.Payment.SubscriptionExpiresAt == nil || !receipt.Payment.SubscriptionExpiresAt.Equal(want) {
		t.Fatalf("direct transfer receipt: %+v, %v", receipt, err)
	}
	for _, changed := range []string{
		strings.Replace(request, "Transfer-1", "Transfer-2", 1),
		strings.Replace(request, grant.OperationID, uuid.NewString(), 1),
		`{"plan_id":"web_pro_monthly","method":"hesabpay_transfer","reference":"Transfer-1"}`,
	} {
		if res := adminProRequest(r, http.MethodPost, accountID, key, changed); res.Code != 409 {
			t.Fatalf("conflicting transfer: %d %s", res.Code, res.Body.String())
		}
	}
	renewal, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_monthly", "atoma_pay", "Transfer-2"})
	if err != nil || renewal.Payment.ActivationGrantID != nil || !renewal.SubscriptionExpiresAt.Equal(want.AddDate(0, 1, 0)) {
		t.Fatalf("ordinary renewal: %+v, %v", renewal, err)
	}
	now = want.Add(time.Hour)
	res = adminProRequest(r, http.MethodPost, accountID, key, strings.ToLower(request))
	var retry ManualPaymentResult
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &retry) != nil || !retry.Duplicate || retry.Payment.PaymentID != result.Payment.PaymentID ||
		retry.Payment.SubscriptionExpiresAt == nil || !retry.Payment.SubscriptionExpiresAt.Equal(want) || !retry.SubscriptionExpiresAt.Equal(renewal.SubscriptionExpiresAt) {
		t.Fatalf("retry after renewal: %d %s", res.Code, res.Body.String())
	}
	if _, err := pool.Exec(ctx, `DELETE FROM accounts WHERE id=$1::uuid`, accountID); err != nil {
		t.Fatalf("linked grant prevented account cleanup: %v", err)
	}
}

func TestAdminManualPaymentActivatesCustomerStatusWithoutCheckout(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	s := NewService(pool, Config{})
	s.now = func() time.Time { return time.Date(2026, 1, 31, 10, 0, 0, 0, time.UTC) }
	id := seedAccount(t, pool)
	key := "synthetic-admin-key"
	r := adminProRouter(s, key)
	request := `{"plan_id":"web_pro_monthly","method":"cash","reference":"CASH-1042"}`
	res := adminProRequest(r, http.MethodPost, id, key, request)
	if res.Code != 200 || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("record payment: %d %s", res.Code, res.Body.String())
	}
	want := time.Date(2026, 2, 28, 10, 0, 0, 0, time.UTC)
	status, err := s.Status(t.Context(), id)
	if err != nil || status.Status != "active" || status.Access != "trial_open" || status.CheckoutReady || status.SubscriptionExpiresAt == nil || !status.SubscriptionExpiresAt.Equal(want) {
		t.Fatalf("unexpected customer status: %+v, %v", status, err)
	}
	res = adminProRequest(r, http.MethodGet, id, key, "")
	var view AdminSubscription
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &view) != nil || view.Status != "active" || len(view.Payments) != 1 || view.Payments[0].Method != "cash" || view.Payments[0].AmountMinor != 20_000 {
		t.Fatalf("incorrect operator history: %d %s", res.Code, res.Body.String())
	}
	conflicting := strings.Replace(request, "web_pro_monthly", "web_pro_yearly", 1)
	if res = adminProRequest(r, http.MethodPost, id, key, conflicting); res.Code != 409 || !strings.Contains(res.Body.String(), "manual_payment_conflict") {
		t.Fatalf("payment conflict not reported: %d %s", res.Code, res.Body.String())
	}
}
