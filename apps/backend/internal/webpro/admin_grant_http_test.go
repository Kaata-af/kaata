package webpro

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestAdminGrantHTTP(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, Config{})
	now := time.Now().UTC().Truncate(time.Second)
	expiry := now.Add(24 * time.Hour)
	account := seedAccount(t, pool)
	handler := NewHandler(svc)
	router := chi.NewRouter()
	key := "synthetic-admin-key"
	router.Group(func(r chi.Router) {
		r.Use(httpx.AdminKeyMiddleware(key))
		r.Post("/v1/admin/users/{account_id}/pro/grants", handler.AdminGrant)
		r.Post("/v1/admin/users/{account_id}/pro/grants/{grant_id}/revoke", handler.AdminRevokeGrant)
	})
	// Keep one signed-in session throughout. A complimentary grant can be
	// restored while both checkout and store purchases are unavailable.
	const secret = "gold-session-test-only"
	router.With(auth.RequireSession(secret)).Get("/v1/web-pro", handler.Status)
	token, err := auth.SignSession(secret, account, uuid.NewString(), "google", "test")
	if err != nil {
		t.Fatal(err)
	}
	checkGold := func(want string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/v1/web-pro", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		var status Status
		if res.Code != http.StatusOK || res.Header().Get("Cache-Control") != "no-store" ||
			json.Unmarshal(res.Body.Bytes(), &status) != nil || status.Status != want ||
			status.PaidExpiresAt != nil || status.StoreReady || status.CheckoutReady || status.CheckoutHosts == nil {
			t.Fatalf("expected %s membership without billing, got %d %s", want, res.Code, res.Body.String())
		}
		err := gold.Require(t.Context(), pool, account)
		if want == "active" {
			if err != nil || status.SubscriptionExpiresAt == nil || !status.SubscriptionExpiresAt.Equal(expiry) {
				t.Fatalf("expected active grant through %v, got %+v, %v", expiry, status, err)
			}
		} else if !errors.Is(err, gold.ErrRequired) || status.SubscriptionExpiresAt != nil {
			t.Fatalf("unexpected Gold access: %+v, %v", status, err)
		}
	}
	request := func(suffix, auth, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/admin/users/"+account+"/pro/grants"+suffix, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+auth)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		return res
	}
	grantID := uuid.NewString()
	grantBody := `{"operation_id":"` + grantID + `","expires_at":"` + expiry.Format(time.RFC3339) + `"}`
	revokeURL := "/" + grantID + "/revoke"
	revokeBody := `{"operation_id":"` + uuid.NewString() + `"}`
	for _, route := range []string{"", revokeURL} {
		if res := request(route, "customer-token", "{}"); res.Code != 401 {
			t.Fatalf("grant route accepted customer credentials: %d", res.Code)
		}
	}
	if res := request("", key, grantBody+` {}`); res.Code != 400 || res.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("malformed grant request = %d %s", res.Code, res.Body.String())
	}
	past := strings.Replace(grantBody, expiry.Format(time.RFC3339), now.Add(-time.Hour).Format(time.RFC3339), 1)
	if res := request("", key, past); res.Code != 400 || !strings.Contains(res.Body.String(), "manual_grant_invalid") {
		t.Fatalf("past expiry = %d %s", res.Code, res.Body.String())
	}
	if res := request("", key, grantBody); res.Code != 200 || res.Header().Get("Cache-Control") != "no-store" || strings.Contains(res.Body.String(), "reason") {
		t.Fatalf("grant request = %d %s", res.Code, res.Body.String())
	}
	var replay ManualGrantResult
	if res := request("", key, grantBody); res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &replay) != nil || !replay.Duplicate || replay.Grant.ID != grantID {
		t.Fatalf("grant retry = %d %s", res.Code, res.Body.String())
	}
	checkGold("active")
	if res := request(revokeURL, key, revokeBody); res.Code != 200 || strings.Contains(res.Body.String(), "reason") {
		t.Fatalf("revoke request = %d %s", res.Code, res.Body.String())
	}
	checkGold("trial")
	// A fresh operation may restore the same expiry. A delayed retry of
	// the original revocation must never cancel this replacement grant.
	replacement := strings.Replace(grantBody, grantID, uuid.NewString(), 1)
	if res := request("", key, replacement); res.Code != http.StatusOK {
		t.Fatalf("replacement grant = %d %s", res.Code, res.Body.String())
	}
	checkGold("active")
	res := request(revokeURL, key, revokeBody)
	var retry ManualGrantResult
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &retry) != nil || !retry.Duplicate || retry.Grant.ID != grantID || retry.Grant.RevokedAt == nil {
		t.Fatalf("revoke retry = %d %s", res.Code, res.Body.String())
	}
	checkGold("active")
}
