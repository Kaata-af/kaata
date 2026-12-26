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

func adminBillingTestRouter(s *Service, key string) chi.Router {
	h := NewHandler(s)
	r := chi.NewRouter()
	r.Use(httpx.AdminKeyMiddleware(key))
	r.Get("/v1/admin/pro/billing-index", h.AdminBillingIndex)
	r.Route("/v1/admin/users/{account_id}/pro", func(r chi.Router) {
		r.Get("/invoices", h.AdminListInvoices)
		r.Get("/payments", h.AdminListBillingPayments)
		r.Post("/invoices", h.AdminIssueInvoice)
		r.Post("/invoices/{invoice_id}/pay", h.AdminPayInvoice)
		r.Post("/invoices/{invoice_id}/apply-payment", h.AdminApplyInvoicePayment)
		r.Post("/invoices/{invoice_id}/void", h.AdminVoidInvoice)
		r.Post("/receipts", h.AdminIssueReceipt)
	})
	return r
}

func adminBillingRequest(r http.Handler, method, path, key, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if key != "" {
		request.Header.Set("Authorization", "Bearer "+key)
	}
	response := httptest.NewRecorder()
	r.ServeHTTP(response, request)
	return response
}

func TestAdminBillingHTTPProtectsEveryRoute(t *testing.T) {
	key := "synthetic-operator-key"
	prefix := "/v1/admin/users/" + uuid.NewString() + "/pro"
	invoice := "/invoices/" + uuid.NewString()
	r := adminBillingTestRouter(nil, key)
	for _, token := range []string{"", "regular-user-token"} {
		if got := adminBillingRequest(r, http.MethodGet, "/v1/admin/pro/billing-index", token, ""); got.Code != http.StatusUnauthorized {
			t.Fatalf("billing index accepted a non-admin: %d", got.Code)
		}
	}
	if got := adminBillingRequest(adminBillingTestRouter(nil, ""), http.MethodGet, "/v1/admin/pro/billing-index", key, ""); got.Code != http.StatusNotFound {
		t.Fatalf("billing index exposed without an admin key: %d", got.Code)
	}
	for _, route := range []struct{ method, suffix string }{
		{http.MethodGet, "/invoices"}, {http.MethodGet, "/payments"}, {http.MethodPost, "/invoices"},
		{http.MethodPost, invoice + "/pay"}, {http.MethodPost, invoice + "/apply-payment"},
		{http.MethodPost, invoice + "/void"}, {http.MethodPost, "/receipts"},
	} {
		for _, token := range []string{"", "regular-user-token"} {
			if got := adminBillingRequest(r, route.method, prefix+route.suffix, token, "{}"); got.Code != http.StatusUnauthorized {
				t.Fatalf("%s %s accepted a non-admin: %d", route.method, route.suffix, got.Code)
			}
		}
	}
	for _, query := range []string{"?offset=-1", "?offset=1&offset=2", "?offset=too-far"} {
		got := adminBillingRequest(r, http.MethodGet, prefix+"/payments"+query, key, "")
		if got.Code != http.StatusBadRequest || got.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("bad offset was not privately rejected: %d", got.Code)
		}
	}
	for _, body := range []string{`{"amount_minor":1}`, `{} {}`, `{"reason":"` + strings.Repeat("x", 2100) + `"}`} {
		got := adminBillingRequest(r, http.MethodPost, prefix+"/invoices", key, body)
		if got.Code != http.StatusBadRequest || got.Header().Get("Cache-Control") != "no-store" || !strings.Contains(got.Body.String(), "pro_billing_invalid") {
			t.Fatalf("invalid invoice request was not privately rejected: %d %s", got.Code, got.Body.String())
		}
	}
	for _, body := range []string{
		`{"method":"cash","reference":"Paid-1","amount_minor":1}`,
		`{"method":"cash","reference":"Paid-1","plan_id":"web_pro_yearly"}`,
		`{"method":"cash","reference":"Paid-1","activation_grant_id":null}`,
		`{"method":"cash","reference":"Paid-1","activation_grant_id":"invalid"}`,
		`{"method":"hesabpay","reference":"Paid-1"}`,
		`{"method":"cash","reference":null}`,
		`{"method":"cash","reference":123}`,
		`{"method":"cash","reference":"12"}`,
		`{"method":"cash","reference":"bad reference"}`,
	} {
		got := adminBillingRequest(r, http.MethodPost, prefix+invoice+"/pay", key, body)
		if got.Code != http.StatusBadRequest || got.Header().Get("Cache-Control") != "no-store" || !strings.Contains(got.Body.String(), "pro_billing_invalid") {
			t.Fatalf("invalid invoice payment was not privately rejected: %d %s", got.Code, got.Body.String())
		}
	}
}

func TestAdminPayInvoiceDefaultsToInvoiceNumberExactlyOnce(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	account := seedAccount(t, pool)
	s := NewService(pool, Config{})
	now := time.Date(2028, 4, 8, 10, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	invoice, err := s.IssueInvoice(ctx, account, IssueInvoiceInput{uuid.NewString(), "web_pro_monthly", nil})
	if err != nil {
		t.Fatal(err)
	}
	key := "synthetic-operator-key"
	r := adminBillingTestRouter(s, key)
	url := "/v1/admin/users/" + account + "/pro/invoices/" + invoice.ID + "/pay"
	start, results := make(chan struct{}), make(chan *httptest.ResponseRecorder, 2)
	for _, body := range []string{`{"method":"cash"}`, `{"method":"cash","reference":""}`} {
		go func() {
			<-start
			results <- adminBillingRequest(r, http.MethodPost, url, key, body)
		}()
	}
	close(start)
	first, second := <-results, <-results
	var paid AdminInvoice
	if first.Code != 200 || second.Code != 200 || first.Body.String() != second.Body.String() ||
		json.Unmarshal(first.Body.Bytes(), &paid) != nil || paid.Status != "paid" || paid.PaymentID == nil {
		t.Fatalf("concurrent payments: %d %s, %d %s", first.Code, first.Body.String(), second.Code, second.Body.String())
	}
	if retry := adminBillingRequest(r, http.MethodPost, url, key, `{"method":"cash","reference":"  "}`); retry.Code != 200 || retry.Body.String() != first.Body.String() {
		t.Fatalf("blank-reference replay: %d %s", retry.Code, retry.Body.String())
	}
	status, err := s.AdminSubscription(ctx, account)
	if err != nil || len(status.Payments) != 1 || status.Payments[0].Reference == nil || *status.Payments[0].Reference != invoice.Number ||
		status.PaidExpiresAt == nil || !status.PaidExpiresAt.Equal(now.AddDate(0, 1, 0)) {
		t.Fatalf("automatic payment reference or term: %+v, %v", status, err)
	}
	receipt, err := s.IssueReceipt(ctx, account, BillingPaymentInput{*paid.PaymentID, "manual"})
	if err != nil || receipt.LinkedInvoiceNumber == nil || *receipt.LinkedInvoiceNumber != invoice.Number || !billingNumberMatchesID(receipt.Number, "KPRO-R-", receipt.ID) {
		t.Fatalf("automatic payment receipt: %+v, %v", receipt, err)
	}
}

func TestAdminPayInvoiceUsesSelectedActivationAndRetriesAfterRenewal(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	accountID := seedAccount(t, pool)
	s := NewService(pool, Config{})
	now := time.Date(2027, 1, 30, 20, 0, 0, 0, time.UTC) // January 31 in Kabul.
	s.now = func() time.Time { return now }
	grant := ManualGrantInput{OperationID: uuid.NewString(), ExpiresAt: now.AddDate(0, 0, 7)}
	if _, err := s.GrantManualPro(ctx, accountID, grant); err != nil {
		t.Fatal(err)
	}
	invoice, err := s.IssueInvoice(ctx, accountID, IssueInvoiceInput{uuid.NewString(), "web_pro_monthly", nil})
	if err != nil {
		t.Fatal(err)
	}
	now = now.AddDate(0, 0, 3)
	key := "synthetic-operator-key"
	r := adminBillingTestRouter(s, key)
	url := "/v1/admin/users/" + accountID + "/pro/invoices/" + invoice.ID + "/pay"
	body := `{"method":"atoma_pay","reference":"Atoma-123","activation_grant_id":"` + grant.OperationID + `"}`
	res := adminBillingRequest(r, http.MethodPost, url, key, body)
	var paid AdminInvoice
	want := time.Date(2027, 2, 27, 20, 0, 0, 0, time.UTC)
	if res.Code != 200 || res.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(res.Body.Bytes(), &paid) != nil ||
		paid.ID != invoice.ID || paid.Status != "paid" || paid.PaymentID == nil || paid.PaymentSource == nil || *paid.PaymentSource != "manual" ||
		paid.PaidAt == nil || !paid.PaidAt.Equal(now) || paid.SubscriptionExpiresAt == nil || !paid.SubscriptionExpiresAt.Equal(want) {
		t.Fatalf("mark paid: %d %s", res.Code, res.Body.String())
	}
	history, err := s.ListBillingPayments(ctx, accountID, 0, false)
	if err != nil || len(history.Payments) != 1 {
		t.Fatalf("payment history: %+v, %v", history, err)
	}
	payment := history.Payments[0]
	if payment.PaymentID != *paid.PaymentID || payment.Method != "atoma_pay" || payment.AmountMinor != invoice.AmountMinor ||
		payment.ActivationGrantID == nil || *payment.ActivationGrantID != grant.OperationID ||
		payment.LinkedInvoiceNumber == nil || *payment.LinkedInvoiceNumber != invoice.Number {
		t.Fatalf("unlinked invoice or wrong payment: %+v", payment)
	}
	renewal, err := s.RecordManualPayment(ctx, accountID, ManualPaymentInput{"web_pro_yearly", "cash", "Later-123"})
	if err != nil {
		t.Fatal(err)
	}
	retry := adminBillingRequest(r, http.MethodPost, url, key, strings.ToLower(body))
	if retry.Code != 200 || retry.Body.String() != res.Body.String() {
		t.Fatalf("retry changed the paid invoice: %d %s", retry.Code, retry.Body.String())
	}
	for _, changed := range []string{
		`{"method":"atoma_pay","reference":"Atoma-123"}`,
		strings.Replace(body, "atoma_pay", "cash", 1),
		strings.Replace(body, "Atoma-123", "Another-Ref", 1),
	} {
		res := adminBillingRequest(r, http.MethodPost, url, key, changed)
		if res.Code != 409 || !strings.Contains(res.Body.String(), "pro_billing_conflict") {
			t.Fatalf("payment changed on retry: %d %s", res.Code, res.Body.String())
		}
	}
	status, err := s.AdminSubscription(ctx, accountID)
	if err != nil || len(status.Payments) != 2 || status.PaidExpiresAt == nil || !status.PaidExpiresAt.Equal(renewal.SubscriptionExpiresAt) {
		t.Fatalf("invoice retry extended subscription again: %+v, %v", status, err)
	}
}

func TestAdminBillingIndexHTTP(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	accountID := seedAccount(t, pool)
	key := "synthetic-operator-key"
	s := NewService(pool, Config{})
	r := adminBillingTestRouter(s, key)
	get := func() string {
		t.Helper()
		response := adminBillingRequest(r, http.MethodGet, "/v1/admin/pro/billing-index", key, "")
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" || response.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("billing index response: %d %v", response.Code, response.Header())
		}
		return response.Body.String()
	}
	if got := strings.TrimSpace(get()); got != `{"accounts":[]}` {
		t.Fatalf("empty billing index: %s", got)
	}
	invoice, err := s.IssueInvoice(t.Context(), accountID, IssueInvoiceInput{uuid.NewString(), "web_pro_monthly", nil})
	if err != nil {
		t.Fatal(err)
	}
	// Only summary fields belong here, never document numbers, contact details or payment references.
	var index struct {
		Accounts []map[string]any `json:"accounts"`
	}
	body := get()
	if err := json.Unmarshal([]byte(body), &index); err != nil || len(index.Accounts) != 1 {
		t.Fatalf("billing index: %s, %v", body, err)
	}
	row := index.Accounts[0]
	if len(row) != 8 || row["account_id"] != accountID || row["open_invoices"] != float64(1) ||
		row["outstanding_minor"] != float64(invoice.AmountMinor) || row["last_activity_at"] == nil {
		t.Fatalf("invoice-only summary: %v", row)
	}
	for _, field := range []string{"paid_expires_at", "grant_expires_at", "next_due_on", "last_payment_at"} {
		if value, ok := row[field]; !ok || value != nil {
			t.Fatalf("%s should be null: %v", field, row)
		}
	}
}

func TestAdminBillingHTTPIssuesAndListsDocuments(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	accountID := seedAccount(t, pool)
	key := "synthetic-operator-key"
	prefix := "/v1/admin/users/" + accountID + "/pro"
	s := NewService(pool, Config{})
	r := adminBillingTestRouter(s, key)
	invoiceRequest := `{"request_id":"` + uuid.NewString() + `","plan_id":"web_pro_monthly"}`
	response := adminBillingRequest(r, http.MethodPost, prefix+"/invoices", key, invoiceRequest)
	var invoice AdminInvoice
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &invoice) != nil || invoice.Status != "unpaid" || invoice.DueOn != nil ||
		response.Header().Get("Cache-Control") != "no-store" || response.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("issue invoice response: %d %s", response.Code, response.Body.String())
	}
	response = adminBillingRequest(r, http.MethodGet, prefix+"/invoices", key, "")
	var page AdminInvoicePage
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &page) != nil || len(page.Invoices) != 1 || page.Invoices[0].ID != invoice.ID || page.NextOffset != nil {
		t.Fatalf("list invoices response: %d %s", response.Code, response.Body.String())
	}
	payment, err := s.RecordManualPayment(t.Context(), accountID, ManualPaymentInput{"web_pro_monthly", "cash", "Synthetic-Receipt-1"})
	if err != nil {
		t.Fatal(err)
	}
	paymentRequest := `{"payment_id":"` + payment.Payment.PaymentID + `","payment_source":"manual"}`
	response = adminBillingRequest(r, http.MethodPost, prefix+"/receipts", key, paymentRequest)
	var receipt AdminReceipt
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &receipt) != nil || !billingNumberMatchesID(receipt.Number, "KPRO-R-", receipt.ID) ||
		receipt.Payment.PaymentID != payment.Payment.PaymentID || strings.Contains(response.Body.String(), "linked_invoice_number") {
		t.Fatalf("issue receipt response: %d %s", response.Code, response.Body.String())
	}
	response = adminBillingRequest(r, http.MethodPost, prefix+"/invoices/"+invoice.ID+"/apply-payment", key, paymentRequest)
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &invoice) != nil || invoice.Status != "paid" {
		t.Fatalf("apply payment response: %d %s", response.Code, response.Body.String())
	}
	response = adminBillingRequest(r, http.MethodPost, prefix+"/receipts", key, paymentRequest)
	var reprint AdminReceipt
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &reprint) != nil ||
		reprint.Number != receipt.Number || reprint.ID != receipt.ID || reprint.LinkedInvoiceNumber == nil || *reprint.LinkedInvoiceNumber != invoice.Number {
		t.Fatalf("reprint after linking: %d %s", response.Code, response.Body.String())
	}
}
