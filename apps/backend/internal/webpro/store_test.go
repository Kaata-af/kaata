package webpro

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/testutil"
)

type storeRead func(*http.Request) (*http.Response, error)

func (f storeRead) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestStoreMembership(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	owner, other := seedAccount(t, pool), seedAccount(t, pool)
	cfg := testConfig()
	cfg.Store = StoreConfig{Secret: "sk_" + strings.Repeat("v", 32), WebhookToken: strings.Repeat("w", 40)}
	svc := NewService(pool, cfg)
	h := NewHandler(svc)
	request := func(want int, account string, handler http.HandlerFunc, secret, payload string) []byte {
		t.Helper()
		r := httptest.NewRequest("POST", "/", strings.NewReader(payload))
		w := httptest.NewRecorder()
		if account != "" {
			jwt, err := auth.SignSession("store-test-only", account, uuid.NewString(), "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			r.Header.Set("Authorization", "Bearer "+jwt)
			auth.RequireSession("store-test-only")(handler).ServeHTTP(w, r)
		} else {
			r.Header.Set("Authorization", "Bearer "+secret)
			handler(w, r)
		}
		if w.Code != want {
			t.Fatalf("status %v, want %v. %s", w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}
	customer := func(id string) string {
		var v struct {
			ID string `json:"customer_id"`
		}
		if err := json.Unmarshal(request(200, id, h.StoreCustomer, "", "{}"), &v); err != nil || !ledgerCustomerID(v.ID) {
			t.Fatal("opaque ID required")
		}
		return v.ID
	}
	request(401, "", h.StoreCustomer, "", "")
	id := customer(owner)
	if id == owner || id == customer(other) || customer(owner) != id {
		t.Fatal("unstable or shared customer")
	}
	stamp := int64(100)
	expiry := time.Now().UTC().Add(24 * time.Hour).Truncate(time.Second).Format(time.RFC3339)
	refunded := "null"
	calls := 0
	svc.storeClient = &http.Client{Transport: storeRead(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Header.Get("Authorization") != "Bearer "+cfg.Store.Secret || req.URL.String() != "https://api.revenuecat.com/v1/subscribers/"+id {
			t.Fatal("wrong verification request")
		}
		data := fmt.Sprintf(`{"request_date_ms":%d,"subscriber":{"original_app_user_id":%q,"entitlements":{"kaata_pro":{"product_identifier":"kaata_pro_yearly:annual","expires_date":%q}},"subscriptions":{"kaata_pro_yearly:annual":{"store":"play_store","is_sandbox":false,"expires_date":%q,"refunded_at":%s}}}}`, stamp, id, expiry, expiry, refunded)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(data))}, nil
	})}
	check := func(account, expected string) {
		t.Helper()
		status, err := svc.Status(ctx, account)
		if err != nil || status.Status != expected || !status.StoreReady {
			t.Fatalf("status %+v %v", status, err)
		}
		var member bool
		if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM active_kaata_pro WHERE account_id=$1::uuid)`, account).Scan(&member); err != nil || member != (expected == "active") {
			t.Fatal("membership mismatch", err)
		}
	}
	check(owner, "trial")
	reservation, err := svc.reserveStore(ctx, owner, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = svc.reserveStore(ctx, owner, ""); !errors.Is(err, ErrConflict) {
		t.Fatal("parallel store checkout allowed")
	}
	if _, err = svc.Checkout(ctx, owner, "web_pro_monthly", uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatal("concurrent web checkout allowed")
	}
	request(200, other, h.CancelStore, "", fmt.Sprintf(`{"checkout_id":%q}`, reservation))
	if _, err = svc.reserveStore(ctx, owner, ""); !errors.Is(err, ErrConflict) {
		t.Fatal("wrong account released checkout")
	}
	request(200, owner, h.CancelStore, "", fmt.Sprintf(`{"checkout_id":%q}`, reservation))
	if _, err = svc.reserveStore(ctx, owner, ""); err != nil {
		t.Fatal(err)
	}
	event := fmt.Sprintf(`{"event":{"app_user_id":%q,"original_app_user_id":%q,"expiration_at_ms":0}}`, id, id)
	request(401, "", h.StoreWebhook, "invalid", event)
	if calls != 0 {
		t.Fatal("untrusted event reached provider")
	}
	request(200, owner, h.RefreshStore, "", `{"account_id":"ignored"}`)
	check(owner, "active")
	check(other, "trial")
	if _, err := svc.Checkout(ctx, owner, "web_pro_monthly", uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("overlap: %v", err)
	}
	refunded = fmt.Sprintf("%q", expiry)
	stamp--
	request(200, "", h.StoreWebhook, cfg.Store.WebhookToken, event)
	check(owner, "active")
	stamp += 2
	request(200, "", h.StoreWebhook, cfg.Store.WebhookToken, event)
	check(owner, "trial")
	if calls != 3 {
		t.Fatalf("got %d checks", calls)
	}
	if _, err := pool.Exec(ctx, `UPDATE web_pro_subscriptions SET valid_until=NOW()+INTERVAL '2 days' WHERE account_id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	request(200, "", h.StoreWebhook, cfg.Store.WebhookToken, event)
	check(owner, "active")
}

func TestStoreValidation(t *testing.T) {
	var snapshot storeResponse
	data := `{"request_date_ms":1,"subscriber":{"original_app_user_id":"original","entitlements":{"kaata_pro":{"product_identifier":"kaata_pro_monthly","expires_date":"2028-01-01T00:00:00Z"}},"subscriptions":{"kaata_pro_monthly":{"is_sandbox":true,"store":"app_store","expires_date":"2028-01-01T00:00:00Z"}}}}`
	if err := json.Unmarshal([]byte(data), &snapshot); err != nil {
		t.Fatal(err)
	}
	if _, until, _ := snapshot.entitlement("original", false); until != nil {
		t.Fatal("granted sandbox in production")
	}
	if _, until, _ := snapshot.entitlement("alias", true); until != nil {
		t.Fatal("granted another account's purchase")
	}
	if store, until, err := snapshot.entitlement("original", true); err != nil || until == nil || *store != "app_store" {
		t.Fatal("valid test entitlement rejected")
	}
	item := snapshot.Subscriber.Subscriptions["kaata_pro_monthly"]
	grace := item.Expiry.Add(72 * time.Hour)
	item.Grace = &grace
	snapshot.Subscriber.Subscriptions["kaata_pro_monthly"] = item
	if _, until, err := snapshot.entitlement("original", true); err != nil || !until.Equal(grace) {
		t.Fatal("store grace period ignored")
	}
	item.Refunded = item.Expiry
	snapshot.Subscriber.Subscriptions["kaata_pro_monthly"] = item
	if _, until, _ := snapshot.entitlement("original", true); until != nil {
		t.Fatal("refund should end grace period")
	}
	snapshot.Subscriber.Subscriptions = nil
	if _, _, err := snapshot.entitlement("original", true); err == nil {
		t.Fatal("invalid snapshot must not change entitlement")
	}
}
