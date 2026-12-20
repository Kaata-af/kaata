package webpro

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestGoldSalesContactHTTP(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, Config{}))
	router := chi.NewRouter()
	const publicPath, adminPath = "/v1/pro/sales-contact", "/v1/admin/pro/sales-contact"
	const key = "test-admin-key"
	router.Get(publicPath, h.SalesContact)
	router.Group(func(r chi.Router) {
		r.Use(httpx.AdminKeyMiddleware(key))
		r.Get(adminPath, h.AdminSalesContact)
		r.Put(adminPath, h.SaveSalesContact)
	})
	request := func(method, path, token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		return res
	}
	checkPublic := func(want SalesContact) {
		t.Helper()
		res := request(http.MethodGet, publicPath, "", "")
		var body map[string]string
		if res.Code != http.StatusOK || res.Header().Get("Cache-Control") != "no-store" ||
			json.Unmarshal(res.Body.Bytes(), &body) != nil || len(body) != 2 ||
			body["whatsapp_e164"] != want.WhatsAppE164 || body["message"] != want.Message {
			t.Fatalf("public sales contact = %d %s", res.Code, res.Body)
		}
	}
	checkPublic(SalesContact{WhatsAppE164: "+93781696644"})

	res := request(http.MethodGet, adminPath, key, "")
	var initial adminSalesContact
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &initial) != nil || initial.Revision != 1 {
		t.Fatalf("initial admin settings = %d %s", res.Code, res.Body)
	}
	const update = `{"whatsapp_e164":"+12025550123","message":"سلام\nI’d like Kaata Gold.","revision":1}`
	for _, args := range []struct{ method, path, token string }{
		{http.MethodGet, adminPath, ""},
		{http.MethodPut, adminPath, "customer-token"},
	} {
		if res := request(args.method, args.path, args.token, update); res.Code != http.StatusUnauthorized {
			t.Fatalf("%s accepted non-admin credentials: %d", args.method, res.Code)
		}
	}
	if res := request(http.MethodPut, publicPath, "", update); res.Code != http.StatusMethodNotAllowed {
		t.Fatalf("public mutation returned %d", res.Code)
	}
	for _, body := range []string{
		strings.Replace(update, "+12025550123", "+0123456789", 1),
		strings.Replace(update, "+12025550123", "+1234567", 1),
		strings.Replace(update, "+12025550123", "+12025550123?text=other", 1),
		strings.Replace(update, "سلام", strings.Repeat("ش", 501), 1),
		strings.Replace(update, "سلام", `\ud800`, 1),
		strings.Replace(update, "سلام", string([]byte{0xff}), 1),
		strings.Replace(update, "سلام", `\u0000`, 1),
		update + " {}",
	} {
		if res := request(http.MethodPut, adminPath, key, body); res.Code != http.StatusBadRequest {
			t.Fatalf("malformed sales settings = %d %s", res.Code, res.Body)
		}
	}
	res = request(http.MethodPut, adminPath, key, update)
	var saved adminSalesContact
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &saved) != nil || saved.Revision != initial.Revision+1 {
		t.Fatalf("saved admin settings = %d %s", res.Code, res.Body)
	}
	if res := request(http.MethodPut, adminPath, key, strings.Replace(update, "+12025550123", "+12025550124", 1)); res.Code != http.StatusConflict {
		t.Fatalf("stale admin editor = %d %s", res.Code, res.Body)
	}
	checkPublic(SalesContact{WhatsAppE164: "+12025550123", Message: "سلام\nI’d like Kaata Gold."})
	if res := request(http.MethodPut, adminPath, key, `{"whatsapp_e164":"+12025550123","message":"","revision":2}`); res.Code != http.StatusOK {
		t.Fatalf("reset message = %d %s", res.Code, res.Body)
	}
	checkPublic(SalesContact{WhatsAppE164: "+12025550123"})
}
