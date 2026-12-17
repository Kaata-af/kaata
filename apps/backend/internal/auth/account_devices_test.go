package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestAccountDevicesListsOnlyLinkedInstallations(t *testing.T) {
	ctx := t.Context()
	pool := testutil.ConnectTestDB(t)
	svc := newEmailService(t, pool)
	current := uuid.NewString()
	login := signUp(t, svc, pool, "devices@shop.af", current)
	account := login.AccountID
	other := seedGoogleAccount(t, pool, "unrelated@shop.af", "unrelated")
	run := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	device := func(owner, platform, version string, seen int64) string {
		t.Helper()
		id := uuid.NewString()
		run(`INSERT INTO installs(install_id,account_id,platform,app_version,last_seen_at)
			VALUES ($1,$2,$3,$4,$5)`, id, owner, platform, version, time.UnixMilli(seen))
		return id
	}
	link := func(id, owner, provider string, signedIn int64) {
		t.Helper()
		run(`INSERT INTO auth_credentials (install_id,account_id,provider,provider_sub,last_used_at)
			VALUES ($1,$2,$3,'private-sub',$4)`, id, owner, provider, time.UnixMilli(signedIn))
	}
	const at int64 = 1760000000000
	run(`UPDATE installs SET platform='ios',app_version='2.4.0',last_seen_at=$2 WHERE install_id=$1`, current, time.UnixMilli(at-1))
	run(`UPDATE auth_credentials SET last_used_at=$2 WHERE install_id=$1`, current, time.UnixMilli(at))
	// A legacy second credential must not duplicate the installation or replace
	// the provider of the session making this request.
	link(current, account, "apple", at+1)
	android := device(account, "android", "2.3.1", at+9)
	link(android, account, "email", at+2)
	link(android, account, "google", at+3)
	// A linked browser can still be listed after its session might have expired.
	link(device(account, "unknown", "web", at+9), account, "apple", at+6)
	link(device(account, "private-device-label", "private-version", at+8), account, "email", at+4)
	link(device(account, "ios", "2.0.0\nprivate", at+7), account, "apple", at+5)
	device(account, "android", "3.0.0", at) // signed out
	link(device(other, "ios", "3.0.0", at), other, "google", at)
	link(device(other, "web", "web", at), account, "email", at)
	link(device(account, "web", "web", at), other, "email", at)
	revoked := device(account, "ios", "3.0.0", at)
	link(revoked, account, "apple", at)
	run(`UPDATE auth_credentials SET revoked_at=NOW() WHERE install_id=$1`, revoked)
	retired := device(account, "ios", "3.0.0", at)
	link(retired, account, "apple", at)
	run(`UPDATE installs SET account_deleted_at=NOW() WHERE install_id=$1`, retired)

	auth := NewSessionAuthenticator(svc, emailTestSecret)
	handler := auth.Middleware()(http.HandlerFunc(NewHandler(svc).AccountDevices))
	req := httptest.NewRequest(http.MethodGet, "/v1/account/devices?account_id="+other+"&install_id="+android, nil)
	req.Header.Set("Authorization", "Bearer "+login.SessionJWT)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("device response status=%d cache=%q", w.Code, w.Header().Get("Cache-Control"))
	}
	var body struct {
		Devices []accountDevice `json:"devices"`
	}
	decoder := json.NewDecoder(w.Body)
	decoder.DisallowUnknownFields() // no account, installation, credential or telemetry identifiers
	if err := decoder.Decode(&body); err != nil {
		t.Fatal(err)
	}
	want := []accountDevice{
		{Platform: "ios", Provider: "email", Current: true, LastSeenAtMS: at, LastSignInAtMS: at, AppVersion: "2.4.0"},
		{Platform: "web", Provider: "apple", LastSeenAtMS: at + 9, LastSignInAtMS: at + 6},
		{Platform: "android", Provider: "google", LastSeenAtMS: at + 9, LastSignInAtMS: at + 3, AppVersion: "2.3.1"},
		{Platform: "unknown", Provider: "email", LastSeenAtMS: at + 8, LastSignInAtMS: at + 4},
		{Platform: "ios", Provider: "apple", LastSeenAtMS: at + 7, LastSignInAtMS: at + 5},
	}
	if !reflect.DeepEqual(body.Devices, want) {
		t.Fatalf("unexpected linked devices: %+v", body.Devices)
	}
	// A live install and a cached middleware verdict are not sufficient once
	// this exact credential has gone, even if a second provider remains.
	run(`DELETE FROM auth_credentials WHERE install_id=$1 AND provider='email'`, current)
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized || strings.Contains(w.Body.String(), "devices") {
		t.Fatalf("cached session returned device data after sign-out: status=%d", w.Code)
	}
}

func TestAccountDevicesRejectsStaleSessions(t *testing.T) {
	ctx := t.Context()
	pool := testutil.ConnectTestDB(t)
	svc := newEmailService(t, pool)
	login := signUp(t, svc, pool, "old-device@shop.af", uuid.NewString())
	claims := sessionOf(t, login)
	other := seedGoogleAccount(t, pool, "other-device@shop.af", "other-device")
	auth := NewSessionAuthenticator(svc, emailTestSecret)
	handler := auth.Middleware()(http.HandlerFunc(NewHandler(svc).AccountDevices))
	check := func(t *testing.T, token string, status int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/v1/account/devices", nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != status || (status != http.StatusOK && strings.Contains(w.Body.String(), "devices")) {
			t.Fatalf("expected %d, got %d", status, w.Code)
		}
	}
	check(t, "", http.StatusUnauthorized)
	check(t, login.SessionJWT, http.StatusOK) // warm the middleware's credential cache
	for _, tc := range []struct {
		name, change, restore string
	}{
		{"revoked", "UPDATE auth_credentials SET revoked_at=NOW()", "UPDATE auth_credentials SET revoked_at=NULL"},
		{"epoch", "UPDATE auth_credentials SET session_epoch=session_epoch+1", "UPDATE auth_credentials SET session_epoch=session_epoch-1"},
		{"subject", "UPDATE auth_credentials SET provider_sub='other'", "UPDATE auth_credentials SET provider_sub=$1"},
		{"retired", "UPDATE installs SET account_deleted_at=NOW()", "UPDATE installs SET account_deleted_at=NULL"},
		{"pending deletion", "UPDATE accounts SET pending_delete_at=NOW()", "UPDATE accounts SET pending_delete_at=NULL"},
		{"disabled", "UPDATE accounts SET disabled_at=NOW()", "UPDATE accounts SET disabled_at=NULL"},
		{"install switched", "UPDATE installs SET account_id=$1", "UPDATE installs SET account_id=$1"},
		{"credential switched", "UPDATE auth_credentials SET account_id=$1", "UPDATE auth_credentials SET account_id=$1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			exec := func(sql, value string) {
				t.Helper()
				var args []any
				if strings.Contains(sql, "$1") {
					args = []any{value}
				}
				if _, err := pool.Exec(ctx, sql, args...); err != nil {
					t.Fatal(err)
				}
			}
			restore := claims.AccountID
			if tc.name == "subject" {
				restore = claims.ProviderSub
			}
			exec(tc.change, other)
			check(t, login.SessionJWT, http.StatusUnauthorized)
			exec(tc.restore, restore)
			check(t, login.SessionJWT, http.StatusOK)
		})
	}
}
