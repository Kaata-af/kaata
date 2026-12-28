package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestRollingSessionAuthority(t *testing.T) {
	const email = "occasional@shop.af"
	const day = 24 * time.Hour
	b := newDeviceBench(t, email)
	ctx, account := t.Context(), b.login.AccountID
	// A different server gets no local cache invalidation from these actions.
	other := NewSessionAuthenticator(b.svc, emailTestSecret)
	endpoint := other.Middleware()(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	request := func(token string, status int) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		endpoint.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("request returned %d, want %d", w.Code, status)
		}
	}
	password := goodPassword
	login := func(platform string, want time.Duration) GoogleSignInResult {
		t.Helper()
		id := b.install(account, platform, "3.0.1", time.Now())
		res, err := b.svc.EmailSignIn(ctx, id, email, password, SwitchOptions{Platform: "android"})
		if err != nil {
			t.Fatal(err)
		}
		c := sessionOf(t, res)
		var stored time.Time
		if err := b.pool.QueryRow(ctx, `SELECT expires_at FROM auth_credentials WHERE install_id=$1`, id).Scan(&stored); err != nil || !stored.Equal(c.ExpiresAt.Time) || time.Until(stored) < want-time.Minute || time.Until(stored) > want {
			t.Fatalf("%s expiry %v, want %v from now: %v", platform, stored, want, err)
		}
		request(res.SessionJWT, http.StatusNoContent)
		return res
	}
	blocked := func(res GoogleSignInResult) {
		t.Helper()
		request(res.SessionJWT, http.StatusUnauthorized)
		if _, err := b.svc.IssueRefreshJWT(ctx, sessionOf(t, res)); !errors.Is(err, ErrSessionRevoked) {
			t.Fatalf("renewal after revocation: %v", err)
		}
	}
	login("web", 30*day)
	login("unknown", 30*day)
	phone := login("ios", 365*day)
	if err := b.svc.SignOut(ctx, sessionOf(t, phone).InstallID, ProviderEmail); err != nil {
		t.Fatal(err)
	}
	blocked(phone)
	phone = login("android", 365*day)
	b.signOut(`{"others":true}`, http.StatusOK)
	blocked(phone)
	phone = login("android", 365*day)
	signUp(t, b.svc, b.pool, "switch@shop.af", sessionOf(t, phone).InstallID)
	blocked(phone)
	phone = login("ios", 365*day)
	if _, err := b.svc.ChangePassword(ctx, sessionOf(t, b.login), password, otherPassword, "en"); err != nil {
		t.Fatal(err)
	}
	password = otherPassword
	blocked(phone)
	phone = login("android", 365*day)
	ageMailThrottle(t, b.pool)
	if err := b.svc.EmailResetStart(ctx, email, "en", anyClient()); err != nil {
		t.Fatal(err)
	}
	password = "Nw7k-Qp2z-Lm4x"
	if _, err := b.svc.EmailResetVerify(ctx, b.current, email, lastCode(t, b.pool, email), password, "en", SwitchOptions{}); err != nil {
		t.Fatal(err)
	}
	blocked(phone)
	phone = login("ios", 365*day)
	b.run("UPDATE accounts SET disabled_at=NOW() WHERE id=$1", account)
	blocked(phone)
	b.run("UPDATE accounts SET disabled_at=NULL WHERE id=$1", account)
	phone = login("android", 365*day)
	if _, err := b.svc.RequestAccountDeletion(ctx, sessionOf(t, phone)); err != nil {
		t.Fatal(err)
	}
	blocked(phone)
	if err := b.svc.DeleteAccount(ctx, account); err != nil {
		t.Fatal(err)
	}
	blocked(phone)
}
