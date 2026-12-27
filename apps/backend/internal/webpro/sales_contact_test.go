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
			json.Unmarshal(res.Body.Bytes(), &body) != nil || len(body) != 7 ||
			body["whatsapp_e164"] != want.WhatsAppE164 || body["message"] != want.Message ||
			body["destination"] != want.Destination || body["telegram_username"] != want.TelegramUsername ||
			body["help_message"] != want.HelpMessage || body["monthly_message"] != want.MonthlyMessage ||
			body["yearly_message"] != want.YearlyMessage {
			t.Fatalf("public sales contact = %d %s", res.Code, res.Body)
		}
	}
	checkPublic(SalesContact{WhatsAppE164: "+93781696644", Destination: "website"})

	res := request(http.MethodGet, adminPath, key, "")
	var initial adminSalesContact
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &initial) != nil ||
		initial.Revision != 1 || initial.Destination != "website" {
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
	withUpdate := func(fields string) string {
		return strings.TrimSuffix(update, "}") + "," + fields + "}"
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
		withUpdate(`"destination":"https://not-kaata.example"`),
		withUpdate(`"destination":"telegram"`),
		withUpdate(`"destination":null`),
		withUpdate(`"telegram_username":"handle?text=other"`),
		withUpdate(`"telegram_username":"@"`),
		withUpdate(`"telegram_username":"handle/../../share"`),
		withUpdate(`"telegram_username":null`),
		withUpdate(`"help_message":123`),
		withUpdate(`"help_message":null`),
		withUpdate(`"help_message":"\u0000"`),
		withUpdate(`"help_message":"` + strings.Repeat("ش", 501) + `"`),
		withUpdate(`"monthly_message":null`),
		withUpdate(`"monthly_message":"` + strings.Repeat("ش", 501) + `"`),
		withUpdate(`"yearly_message":123`),
		withUpdate(`"yearly_message":"\u0000"`),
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
	checkPublic(SalesContact{
		WhatsAppE164: "+12025550123", Message: "سلام\nI’d like Kaata Gold.", Destination: "website",
	})

	const telegram = `{"whatsapp_e164":"+12025550123","message":"Please help me subscribe.","destination":"telegram","telegram_username":"@KaataGold","help_message":"سلام\nPlease help me with Gold.","monthly_message":"  Please send me a monthly invoice.  ","yearly_message":"Please send me a yearly invoice.","revision":2}`
	res = request(http.MethodPut, adminPath, key, telegram)
	if res.Code != http.StatusOK || json.Unmarshal(res.Body.Bytes(), &saved) != nil ||
		saved.Revision != 3 || saved.Destination != "telegram" || saved.TelegramUsername != "KaataGold" {
		t.Fatalf("save Telegram contact = %d %s", res.Code, res.Body)
	}
	want := SalesContact{
		WhatsAppE164: "+12025550123", Message: "Please help me subscribe.", Destination: "telegram",
		TelegramUsername: "KaataGold", HelpMessage: "سلام\nPlease help me with Gold.",
		MonthlyMessage: "Please send me a monthly invoice.", YearlyMessage: "Please send me a yearly invoice.",
	}
	if saved.SalesContact != want {
		t.Fatalf("saved sales settings = %#v, want %#v", saved.SalesContact, want)
	}
	checkPublic(want)

	// The previous Admin interface can still edit the shared fields.
	if res := request(http.MethodPut, adminPath, key, `{"whatsapp_e164":"+12025550123","message":"","revision":3}`); res.Code != http.StatusOK {
		t.Fatalf("legacy update = %d %s", res.Code, res.Body)
	}
	want.Message = ""
	checkPublic(want)

	if res := request(http.MethodPut, adminPath, key, `{"whatsapp_e164":"+12025550123","message":"","telegram_username":"","revision":4}`); res.Code != http.StatusBadRequest {
		t.Fatalf("removed active Telegram username = %d %s", res.Code, res.Body)
	}
	checkPublic(want)

	if res := request(http.MethodPut, adminPath, key, `{"whatsapp_e164":"+12025550123","message":"","destination":"whatsapp","telegram_username":"","help_message":"","monthly_message":"","revision":4}`); res.Code != http.StatusOK {
		t.Fatalf("switch to WhatsApp and clear optional settings = %d %s", res.Code, res.Body)
	}
	checkPublic(SalesContact{WhatsAppE164: "+12025550123", Destination: "whatsapp", YearlyMessage: want.YearlyMessage})

	if res := request(http.MethodPut, adminPath, key, `{"whatsapp_e164":"+12025550123","message":"","yearly_message":"","revision":5}`); res.Code != http.StatusOK {
		t.Fatalf("clear yearly message = %d %s", res.Code, res.Body)
	}
	checkPublic(SalesContact{WhatsAppE164: "+12025550123", Destination: "whatsapp"})
}
