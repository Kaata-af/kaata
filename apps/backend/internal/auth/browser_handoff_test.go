package auth

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type browserHandoffBench struct {
	*deviceBench
	router http.Handler
}

func newBrowserHandoffBench(t *testing.T) browserHandoffBench {
	t.Helper()
	b := newDeviceBench(t, "handoff@shop.af")
	b.h.SetWebBaseURL("https://kaata.af")
	b.run(`UPDATE installs SET platform='android' WHERE install_id=$1`, b.current)
	b.run(`UPDATE accounts SET display_name='Kaata Test Shop',account_number=11223344 WHERE id=$1`, b.login.AccountID)
	router := chi.NewRouter()
	router.With(b.auth.Middleware()).Post("/v1/auth/browser-handoff", b.h.CreateBrowserHandoff)
	router.Post("/v1/auth/browser-handoff/identify", b.h.IdentifyBrowserHandoff)
	router.Post("/v1/auth/browser-handoff/redeem", b.h.RedeemBrowserHandoff)
	return browserHandoffBench{b, router}
}

func (b browserHandoffBench) request(suffix, origin, session string, body map[string]string) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	request := httptest.NewRequest(http.MethodPost, "/v1/auth/browser-handoff"+suffix, bytes.NewReader(raw))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", origin)
	if session != "" {
		request.Header.Set("Authorization", "Bearer "+session)
	}
	response := httptest.NewRecorder()
	b.router.ServeHTTP(response, request)
	return response
}

func (b browserHandoffBench) mint() string {
	b.t.Helper()
	response := b.request("", "", b.login.SessionJWT, map[string]string{})
	var body map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || response.Code != http.StatusOK ||
		len(body) != 1 || response.Header().Get("Cache-Control") != "no-store" {
		b.t.Fatalf("unexpected mint response: %d (%v)", response.Code, err)
	}
	if _, ok := browserHandoffDigest(body["code"]); !ok {
		b.t.Fatal("mint returned an invalid code")
	}
	return body["code"]
}

func TestBrowserHandoffSingleUseAndBrowserSignIn(t *testing.T) {
	b := newBrowserHandoffBench(t)
	tokenless := b.request("", "", "", map[string]string{})
	if tokenless.Code != http.StatusUnauthorized {
		t.Fatal("anonymous request could mint a browser handoff")
	}
	previousCode := b.mint()
	code := b.mint()
	if previousCode == code {
		t.Fatal("mint reused a code")
	}
	if response := b.request("/identify", "https://kaata.af", "", map[string]string{"code": previousCode}); response.Code != http.StatusUnauthorized {
		t.Fatal("older handoff from this phone remained live")
	}
	if response := b.request("/identify", "https://other.invalid", "", map[string]string{"code": code}); response.Code != http.StatusUnauthorized {
		t.Fatal("a third-party browser origin could identify the handoff")
	}
	identity := b.request("/identify", "https://kaata.af", "", map[string]string{"code": code})
	var fields map[string]string
	if err := json.Unmarshal(identity.Body.Bytes(), &fields); err != nil || identity.Code != http.StatusOK ||
		len(fields) != 2 || fields["account_id"] != b.login.AccountID || fields["label"] != "Kaata Test Shop · 1122 3344" ||
		identity.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("unexpected account preview: %d (%v)", identity.Code, err)
	}
	browserID := strings.Repeat("b", 43)
	previousBrowser, err := b.svc.EmailSignIn(t.Context(), uuid.NewString(),
		"handoff@shop.af", goodPassword, SwitchOptions{Platform: "web", BrowserID: browserID})
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() {
			results <- b.request("/redeem", "https://kaata.af", "", map[string]string{"code": code, "browser_id": browserID})
		}()
	}
	var browser GoogleSignInResult
	var successes int
	for range 2 {
		response := <-results
		if response.Code == http.StatusOK {
			successes++
			if err := json.Unmarshal(response.Body.Bytes(), &browser); err != nil {
				t.Fatal(err)
			}
		} else if response.Code != http.StatusUnauthorized || !strings.Contains(response.Body.String(), "browser_handoff_unavailable") {
			t.Fatalf("unexpected duplicate redemption status: %d", response.Code)
		}
	}
	if successes != 1 {
		t.Fatalf("successful redemptions: %d", successes)
	}
	claims := sessionOf(t, browser)
	if browser.AccountID != b.login.AccountID || browser.InstallID != claims.InstallID ||
		browser.InstallID == b.current || browser.User.Name != "Kaata Test Shop" || browser.User.Email != "handoff@shop.af" {
		t.Fatal("handoff returned an incorrect browser session")
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM installs WHERE install_id=$1 AND platform='web' AND browser_key IS NOT NULL`, browser.InstallID); n != 1 {
		t.Fatal("handoff did not label the new web install")
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials WHERE install_id=$1 AND revoked_at IS NULL`, b.current); n != 1 {
		t.Fatal("handoff ended the app session")
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials WHERE install_id=$1 AND revoked_at IS NULL`, sessionOf(t, previousBrowser).InstallID); n != 0 {
		t.Fatal("handoff did not replace the previous session for the same browser")
	}
	if response := b.request("", "", browser.SessionJWT, map[string]string{}); response.Code != http.StatusUnauthorized {
		t.Fatal("browser session minted an app handoff")
	}
	if response := b.request("/identify", "https://kaata.af", "", map[string]string{"code": code}); response.Code != http.StatusUnauthorized {
		t.Fatal("used handoff could still identify its account")
	}
}

func TestBrowserHandoffExpiredRevokedAndMFACredentials(t *testing.T) {
	b := newBrowserHandoffBench(t)
	check := func(code string, status int, errorCode string) {
		t.Helper()
		response := b.request("/redeem", "https://kaata.af", "", map[string]string{"code": code, "browser_id": strings.Repeat("b", 43)})
		if response.Code != status || !strings.Contains(response.Body.String(), errorCode) {
			t.Fatalf("redeem status %d, expected %d and %s", response.Code, status, errorCode)
		}
	}
	expired := b.mint()
	b.run(`UPDATE browser_handoffs SET expires_at=NOW()-INTERVAL '1 second' WHERE source_install_id=$1`, b.current)
	check(expired, http.StatusUnauthorized, "browser_handoff_unavailable")

	mfa := b.mint()
	b.run(`INSERT INTO account_mfa(account_id,secret,enabled_at) VALUES ($1,$2,NOW())`, b.login.AccountID, []byte("unused authenticator fixture"))
	check(mfa, http.StatusForbidden, "mfa_required")
	b.run(`DELETE FROM account_mfa WHERE account_id=$1`, b.login.AccountID)
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM installs WHERE account_id=$1 AND platform='web'`, b.login.AccountID); n != 0 {
		t.Fatal("MFA refusal left a browser session")
	}

	stale := b.mint()
	b.run(`UPDATE auth_credentials SET session_epoch=session_epoch+1 WHERE install_id=$1`, b.current)
	check(stale, http.StatusUnauthorized, "browser_handoff_unavailable")
	if response := b.request("/identify", "https://kaata.af", "", map[string]string{"code": stale}); response.Code != http.StatusUnauthorized {
		t.Fatal("a handoff for a replaced credential still disclosed its account")
	}
	// This handler authenticated earlier requests with the same JWT. Its cached
	// verdict cannot bypass the live checks when issuing a new handoff.
	if response := b.request("", "", b.login.SessionJWT, map[string]string{}); response.Code != http.StatusUnauthorized {
		t.Fatal("a cached mobile credential minted a new handoff")
	}
}
