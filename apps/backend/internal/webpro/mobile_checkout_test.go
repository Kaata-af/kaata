package webpro

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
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

const (
	handoffID    = "f81d4fae-7dec-41d0-a765-00a0c91e6bf6"
	handoffURL   = "https://developers.hesab.com/checkout/f81d4fae-7dec-41d0-a765-00a0c91e6bf6?data=fake%2B1%3D"
	handoffProof = "b65470eebfc178fc2fb43f2a6a9cc80f92d373d4a1ceddaf3c2e060aa2cbc41f"
	handoffPath  = "/v1/web-pro/mobile-checkout"
)

func handoffBody(id, proof string) string {
	return fmt.Sprintf(`{"proof":%q,"order_id":%q}`, proof, id)
}

func TestMobileCheckoutCrossClientProof(t *testing.T) {
	now := time.Now().UTC()
	until, session, url := now.Add(time.Minute), "synthetic-session", handoffURL
	order := Order{
		ID: handoffID, PlanID: "web_pro_monthly", AmountMinor: 20000,
		Currency: "AFN", durationMonths: 1, Status: "pending", sessionID: &session,
		CheckoutURL: &url, CreatedAt: now, ExpiresAt: &until,
	}
	verify := func(o Order, proof string) bool {
		_, ok := verifyMobileHandoff(o, proof, testConfig().CheckoutHosts, now)
		return ok
	}
	if !verify(order, handoffProof) {
		t.Fatal("mobile test vector did not verify")
	}
	for _, proof := range []string{"", strings.ToUpper(handoffProof), strings.Repeat("0", 64), handoffProof[:63], handoffProof + "0"} {
		if verify(order, proof) {
			t.Fatal("invalid proof accepted")
		}
	}
	for name, change := range map[string]func(*Order){
		"another order":  func(o *Order) { o.ID = uuid.NewString() },
		"wrong plan":     func(o *Order) { o.PlanID = "foreign" },
		"wrong price":    func(o *Order) { o.AmountMinor++ },
		"wrong period":   func(o *Order) { o.durationMonths = 12 },
		"wrong currency": func(o *Order) { o.Currency = "USD" },
		"creating":       func(o *Order) { o.Status = "creating" },
		"paid":           func(o *Order) { o.Status = "paid" },
		"failed":         func(o *Order) { o.Status = "failed" },
		"expired":        func(o *Order) { o.ExpiresAt = &now },
		"no expiry":      func(o *Order) { o.ExpiresAt = nil },
		"no session":     func(o *Order) { o.sessionID = nil },
		"no URL":         func(o *Order) { o.CheckoutURL = nil },
		"URL changed": func(o *Order) {
			different := strings.ReplaceAll(url, "%2B", "+")
			o.CheckoutURL = &different
		},
	} {
		other := order
		change(&other)
		if verify(other, handoffProof) {
			t.Errorf("accepted %s", name)
		}
	}
	for _, target := range []string{"https://other.test/pay", "http://developers.hesab.com/pay", "https://developers.hesab.com:8080/pay", "https://user@developers.hesab.com/pay"} {
		other := order
		other.CheckoutURL = &target
		proof := fmt.Sprintf("%x", sha256.Sum256([]byte("kaata.pro.handoff.v1\n"+handoffID+"\n"+target)))
		if verify(other, proof) {
			t.Fatal("accepted invalid destination with matching digest")
		}
	}
}

func TestMobileCheckoutHTTP(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := context.Background()
	now := time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC)
	s := NewService(pool, testConfig())
	s.now = func() time.Time { return now }
	gateway := &fakeGateway{now: now}
	s.gateway = gateway
	accountID := seedAccount(t, pool)
	_, err := pool.Exec(ctx, `INSERT INTO web_pro_orders
		(id,account_id,request_id,plan_id,amount_minor,currency,duration_months,item_name,return_origin,status,provider_session_id,checkout_url,checkout_expires_at,created_at)
		VALUES ($1,$2,$3,'web_pro_yearly',200000,'AFN',12,'Kaata Gold - 1 year','https://kaata.af','pending','synthetic',$4,$5,$6)`,
		handoffID, accountID, uuid.NewString(), handoffURL, now.Add(time.Minute), now)
	if err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	router.Use(httpx.Logger, httpx.CORS)
	router.Post(handoffPath, NewHandler(s).MobileCheckout)
	var logs bytes.Buffer
	prior := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(prior)
	request := func(method, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, handoffPath, strings.NewReader(body))
		req.Header.Set("Origin", "https://kaata.af")
		if method == http.MethodOptions {
			req.Header.Set("Access-Control-Request-Method", "POST")
			req.Header.Set("Access-Control-Request-Headers", "content-type")
		} else {
			req.Header.Set("Content-Type", "application/json")
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if allow := res.Header().Get("Access-Control-Allow-Origin"); allow != "*" && allow != "https://kaata.af" {
			t.Fatal("kaata.af could not access handoff")
		}
		if method == http.MethodPost && (res.Header().Get("Cache-Control") != "no-store" || res.Header().Get("Referrer-Policy") != "no-referrer") {
			t.Fatal("checkout response missing privacy headers")
		}
		return res
	}
	preflight := request(http.MethodOptions, "")
	if preflight.Code != 204 || !strings.Contains(preflight.Header().Get("Access-Control-Allow-Methods"), "POST") ||
		!strings.Contains(strings.ToLower(preflight.Header().Get("Access-Control-Allow-Headers")), "content-type") {
		t.Fatal("kaata.af POST preflight failed")
	}
	valid := handoffBody(handoffID, handoffProof)
	for range 2 {
		res := request(http.MethodPost, valid)
		var fields map[string]any
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &fields) != nil || len(fields) != 5 ||
			fields["order_id"] != handoffID || fields["plan_id"] != "web_pro_yearly" || fields["checkout_url"] != handoffURL ||
			fields["amount_minor"] != float64(200000) || fields["currency"] != "AFN" {
			t.Fatal("incorrect or excessive handoff response")
		}
	}
	baseline := request(http.MethodPost, "{}")
	if baseline.Code != 404 || !strings.Contains(baseline.Body.String(), "mobile_checkout_unavailable") {
		t.Fatal("expected generic unavailable response")
	}
	reject := func(body string) {
		t.Helper()
		res := request(http.MethodPost, body)
		if res.Code != baseline.Code || res.Body.String() != baseline.Body.String() {
			t.Fatal("rejection differed from generic unavailable response")
		}
	}
	for _, body := range []string{
		"", "null", "[]", valid + "{}", strings.Repeat(" ", 1100) + valid,
		handoffBody(uuid.NewString(), handoffProof), handoffBody("invalid", handoffProof),
		handoffBody(handoffID, ""), handoffBody(handoffID, strings.Repeat("0", 64)),
		handoffBody(handoffID, strings.ToUpper(handoffProof)),
		`{"order_id":"` + handoffID + `"}`, `{"proof":"` + handoffProof + `"}`,
		`{"proof":"duplicate",` + valid[1:], `{"checkout_url":"https://other.test/pay",` + valid[1:],
	} {
		reject(body)
	}
	s.cfg.WebhookReady = false
	reject(valid)
	s.cfg.WebhookReady = true
	now = now.Add(time.Minute)
	reject(valid)
	now = now.Add(-time.Minute)
	var pending, paid int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FILTER (WHERE status='pending'), COUNT(*) FILTER (WHERE status='paid') FROM web_pro_orders WHERE account_id=$1`, accountID).Scan(&pending, &paid); err != nil || pending != 1 || paid != 0 || gateway.createCalls != 0 || gateway.verifyCalls != 0 {
		t.Fatal("lookup affected order or contacted a provider")
	}
	if _, err := pool.Exec(ctx, `UPDATE web_pro_orders SET status='paid' WHERE id=$1`, handoffID); err != nil {
		t.Fatal(err)
	}
	reject(valid)
	for _, secret := range []string{handoffProof, handoffID, handoffURL, accountID} {
		if strings.Contains(logs.String(), secret) {
			t.Fatal("checkout credentials or account details appeared in logs")
		}
	}
}
