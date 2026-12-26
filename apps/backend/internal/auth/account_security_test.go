package auth

import (
	"crypto/rsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/db"
)

// securityBench sends one account's requests through the session routes, with
// Google and Apple tokens that the real verifiers check.
type securityBench struct {
	*deviceBench
	key    *rsa.PrivateKey
	routes http.Handler
}

func newSecurityBench(t *testing.T, email string) *securityBench {
	t.Helper()
	b := &securityBench{deviceBench: newDeviceBench(t, email), key: browserProviderKey(t)}
	b.svc.SetAppleClientID("af.kaata.app")
	b.svc.SetAppleServicesID("af.kaata.auth")
	r := chi.NewRouter()
	r.Use(b.auth.Middleware())
	r.Get("/v1/account/me", b.h.AccountMe)
	r.Post("/v1/account/confirm/start", b.h.ConfirmStart)
	r.Post("/v1/account/confirm", b.h.Confirm)
	r.Post("/v1/account/identities/{provider}", b.h.ConnectIdentity)
	r.Delete("/v1/account/identities/{provider}", b.h.DisconnectIdentity)
	r.Post("/v1/account/password/setup/start", b.h.PasswordSetupStart)
	r.Post("/v1/account/mfa/setup", b.h.MFASetup)
	r.Post("/v1/account/mfa/enable", b.h.EnableMFA)
	r.Post("/v1/account/mfa/recovery-codes", b.h.NewRecoveryCodes)
	r.Delete("/v1/account/mfa", b.h.DisableMFA)
	b.routes = r
	return b
}

type answer map[string]any

// send checks the status and, for a refusal, its error code.
func (b *securityBench) send(session, method, path string, body any, status int, code string) answer {
	b.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		b.t.Fatal(err)
	}
	req := httptest.NewRequest(method, path, strings.NewReader(string(raw)))
	req.Header.Set("Authorization", "Bearer "+session)
	w := httptest.NewRecorder()
	b.routes.ServeHTTP(w, req)
	var out answer
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		b.t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
	}
	if got, _ := out["error_code"].(string); w.Code != status || got != code {
		b.t.Fatalf("%s %s: %d %q, want %d %q: %s", method, path, w.Code, got, status, code, w.Body.String())
	}
	return out
}

// browserToken is what a browser sends to connect a Google or Apple account.
func (b *securityBench) browserToken(provider, sub, email string) map[string]string {
	b.t.Helper()
	audience := "af.kaata.auth"
	if provider == ProviderGoogle {
		audience = "test-client-id"
	}
	token := browserIdentityToken(b.t, b.key, provider, audience, browserTestNonce, func(c jwt.MapClaims) {
		c["sub"], c["email"] = sub, email
	})
	return map[string]string{"token": token, "nonce": browserTestNonce, "platform": "web", "lang": "en"}
}

func (b *securityBench) connect(session, provider, sub, email string, status int, code string) answer {
	b.t.Helper()
	return b.send(session, http.MethodPost, "/v1/account/identities/"+provider, b.browserToken(provider, sub, email), status, code)
}

func (b *securityBench) disconnect(session, provider string, status int, code string) answer {
	b.t.Helper()
	return b.send(session, http.MethodDelete, "/v1/account/identities/"+provider+"?lang=en", nil, status, code)
}

// signInWith signs a new browser in the way /v1/auth/google and /apple do.
func (b *securityBench) signInWith(provider, sub, email string) GoogleSignInResult {
	b.t.Helper()
	res, err := b.svc.signInWithProof(b.t.Context(), uuid.NewString(),
		providerProof{provider: provider, sub: sub, email: email, emailVerified: true}, nil, SwitchOptions{Platform: "web"})
	if err != nil {
		b.t.Fatalf("sign in with %s: %v", provider, err)
	}
	return res
}

// confirmByMail confirms with a code from the account's mailbox.
func (b *securityBench) confirmByMail(session, address string) {
	b.t.Helper()
	ageMailThrottle(b.t, b.pool)
	b.send(session, http.MethodPost, "/v1/account/confirm/start", map[string]string{"lang": "en"}, http.StatusOK, "")
	b.send(session, http.MethodPost, "/v1/account/confirm", map[string]string{"code": lastCode(b.t, b.pool, address)}, http.StatusOK, "")
}

// longAgo makes every sign-in and confirmation too old to open a change.
func (b *securityBench) longAgo() {
	b.t.Helper()
	b.run(`UPDATE email_codes SET consumed_at = consumed_at - INTERVAL '11 minutes'`)
	b.run(`UPDATE auth_credentials SET last_used_at = last_used_at - INTERVAL '11 minutes', confirmed_at = confirmed_at - INTERVAL '11 minutes'`)
}

func (b *securityBench) address(accountID string) string {
	b.t.Helper()
	var email string
	var verified bool
	if err := b.pool.QueryRow(b.t.Context(), `SELECT email, email_verified FROM accounts WHERE id = $1::uuid`, accountID).Scan(&email, &verified); err != nil {
		b.t.Fatal(err)
	}
	if verified != (email != "") {
		b.t.Fatalf("address %q has email_verified=%v", email, verified)
	}
	return email
}

func methodsOf(a answer) []string {
	var out []string
	for _, m := range a["sign_in_methods"].([]any) {
		method := m.(map[string]any)
		email, _ := method["email"].(string)
		out = append(out, method["provider"].(string)+" "+email)
	}
	return out
}

func subjects(b *securityBench, to string) []string {
	var out []string
	for _, m := range mailsTo(b.t, b.pool, to) {
		out = append(out, m.subject)
	}
	return out
}

func TestConnectingAndDisconnectingGoogle(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session, account := b.login.SessionJWT, b.login.AccountID
	b.longAgo()

	// A session that was left open is not enough.
	b.connect(session, ProviderGoogle, "g-1", "owner@gmail.com", http.StatusForbidden, "confirm_required")
	b.confirmByMail(session, "owner@shop.af")

	me := b.connect(session, ProviderGoogle, "g-1", "owner@gmail.com", http.StatusOK, "")
	if got := methodsOf(me); !reflect.DeepEqual(got, []string{"email owner@shop.af", "google owner@gmail.com"}) || me["session_provider"] != "email" {
		t.Fatalf("after connecting: %v, session %v", got, me["session_provider"])
	}
	// The same again is the retry of a request whose reply was lost.
	b.connect(session, ProviderGoogle, "g-1", "owner@gmail.com", http.StatusOK, "")
	b.connect(session, ProviderGoogle, "g-2", "second@gmail.com", http.StatusConflict, "provider_connected")
	if got := subjects(b, "owner@shop.af"); !slices.Contains(got, "Google was connected to your Kaata account") || len(subjects(b, "owner@gmail.com")) != 0 {
		t.Fatalf("the notice goes to the address the account had: %v", got)
	}

	google := b.signInWith(ProviderGoogle, "g-1", "owner@gmail.com")
	if google.AccountID != account || b.address(account) != "owner@shop.af" {
		t.Fatalf("Google opens %s with the address %s", google.AccountID, b.address(account))
	}
	// Each session can only remove the other way.
	b.disconnect(google.SessionJWT, ProviderGoogle, http.StatusConflict, "session_method")
	b.longAgo()
	ask := b.disconnect(session, ProviderGoogle, http.StatusForbidden, "confirm_required")
	if !reflect.DeepEqual(ask["methods"], []any{"password", "email"}) || ask["email"] != "o***@shop.af" {
		t.Fatalf("how to confirm: %+v", ask)
	}
	b.send(session, http.MethodPost, "/v1/account/confirm", map[string]string{"password": "not the password"}, http.StatusForbidden, "wrong_password")
	b.disconnect(session, ProviderGoogle, http.StatusForbidden, "confirm_required")
	b.send(session, http.MethodPost, "/v1/account/confirm", map[string]string{"password": goodPassword}, http.StatusOK, "")
	b.closed = nil
	me = b.disconnect(session, ProviderGoogle, http.StatusOK, "")
	if got := methodsOf(me); !reflect.DeepEqual(got, []string{"email owner@shop.af"}) {
		t.Fatalf("after disconnecting: %v", got)
	}
	if install := sessionOf(t, google).InstallID; !reflect.DeepEqual(b.closed, []string{install}) {
		t.Fatalf("closed %v, want the Google session %s", b.closed, install)
	}
	b.send(google.SessionJWT, http.MethodGet, "/v1/account/me", nil, http.StatusUnauthorized, "")
	b.disconnect(session, ProviderGoogle, http.StatusOK, "") // nothing left to do
	if got := subjects(b, "owner@shop.af"); !slices.Contains(got, "Google was disconnected from your Kaata account") {
		t.Fatalf("no notice: %v", got)
	}
	if again := b.signInWith(ProviderGoogle, "g-1", "owner@gmail.com"); again.AccountID == account {
		t.Fatal("the disconnected Google account still opens this account")
	}
}

// The way that is removed must not find its way back in through the address it
// had given to the account.
func TestDisconnectingMovesTheAccountsAddress(t *testing.T) {
	b := newSecurityBench(t, "someone@shop.af")
	google := b.signInWith(ProviderGoogle, "g-shop", "shop@gmail.com")
	b.connect(google.SessionJWT, ProviderApple, "a-shop", "owner@icloud.com", http.StatusOK, "")
	apple := b.signInWith(ProviderApple, "a-shop", "owner@icloud.com")
	if apple.AccountID != google.AccountID || b.address(google.AccountID) != "shop@gmail.com" {
		t.Fatalf("Apple opens %s with the address %s", apple.AccountID, b.address(google.AccountID))
	}
	// A code on its way to the old address must stop working too.
	if err := b.svc.PasswordSetupStart(t.Context(), google.AccountID, "", "en"); err != nil {
		t.Fatal(err)
	}
	b.disconnect(apple.SessionJWT, ProviderGoogle, http.StatusOK, "")
	if got := b.address(google.AccountID); got != "owner@icloud.com" {
		t.Fatalf("the account's address is still %q", got)
	}
	if got := subjects(b, "shop@gmail.com"); got[len(got)-1] != "Google was disconnected from your Kaata account" {
		t.Fatalf("the removed address is told: %v", got)
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM email_codes WHERE account_id = $1::uuid AND consumed_at IS NULL`, google.AccountID); n != 0 {
		t.Fatalf("%d codes are still live", n)
	}
	if again := b.signInWith(ProviderGoogle, "g-shop", "shop@gmail.com"); again.AccountID == google.AccountID {
		t.Fatal("the disconnected Google account still opens this account")
	}
	b.disconnect(apple.SessionJWT, ProviderApple, http.StatusConflict, "session_method")

	// The same for a password: its address was the account's own.
	b.connect(b.login.SessionJWT, ProviderApple, "a-someone", "someone@icloud.com", http.StatusOK, "")
	if err := b.svc.RemovePassword(t.Context(), b.login.AccountID, ProviderApple, "en"); err != nil {
		t.Fatal(err)
	}
	if got := b.address(b.login.AccountID); got != "someone@icloud.com" {
		t.Fatalf("after removing the password the address is %q", got)
	}
}

func TestConfirmingWithAMailedCode(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session := b.login.SessionJWT
	b.longAgo()
	ageMailThrottle(t, b.pool)
	sent := b.send(session, http.MethodPost, "/v1/account/confirm/start", map[string]string{"lang": "en"}, http.StatusOK, "")
	if sent["email"] != "o***@shop.af" || sent["status"] != "sent" {
		t.Fatalf("start: %+v", sent)
	}
	code := lastCode(t, b.pool, "owner@shop.af")
	confirm := func(code string, status int, refusal string) {
		t.Helper()
		b.send(session, http.MethodPost, "/v1/account/confirm", map[string]string{"code": code}, status, refusal)
	}
	confirm("12 34", http.StatusBadRequest, "invalid_code_format")
	confirm(wrongCodeFor(code), http.StatusBadRequest, "invalid_code") // never 401: that ends the session
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusForbidden, "confirm_required")
	confirm(code, http.StatusOK, "")
	confirm(code, http.StatusOK, "") // its reply was lost
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")

	// It opens these changes for ten minutes, once.
	b.longAgo()
	b.disconnect(session, ProviderApple, http.StatusForbidden, "confirm_required")
	confirm(code, http.StatusBadRequest, "invalid_code")

	// Only this account's confirmation codes count.
	other := signUp(t, b.svc, b.pool, "other@shop.af", uuid.NewString())
	ageMailThrottle(t, b.pool)
	b.send(other.SessionJWT, http.MethodPost, "/v1/account/confirm/start", map[string]string{"lang": "en"}, http.StatusOK, "")
	confirm(lastCode(t, b.pool, "other@shop.af"), http.StatusBadRequest, "invalid_code")
	if err := b.svc.EmailResetStart(t.Context(), "owner@shop.af", "en", anyClient()); err != nil {
		ageMailThrottle(t, b.pool)
		if err := b.svc.EmailResetStart(t.Context(), "owner@shop.af", "en", anyClient()); err != nil {
			t.Fatal(err)
		}
	}
	confirm(lastCode(t, b.pool, "owner@shop.af"), http.StatusBadRequest, "invalid_code")
}

// Someone who only knows the password must not get a way in that a new password
// doesn't close, or a second step that the owner doesn't have.
func TestAPasswordAloneDoesNotShutTheOwnerOut(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	b.longAgo()
	guest, err := b.password(uuid.NewString(), "")
	if err != nil {
		t.Fatal(err)
	}
	connect := func(session string, status int, refusal string) answer {
		t.Helper()
		return b.connect(session, ProviderGoogle, "g-guest", "guest@gmail.com", status, refusal)
	}
	setup := func(session string, status int, refusal string) answer {
		t.Helper()
		return b.send(session, http.MethodPost, "/v1/account/mfa/setup", nil, status, refusal)
	}
	for _, change := range []func(string, int, string) answer{connect, setup} {
		for _, confirmed := range []bool{false, true} { // the sign-in is new either way
			if confirmed {
				b.confirm(guest.SessionJWT, map[string]string{"password": goodPassword}, http.StatusOK, "")
			}
			ask := change(guest.SessionJWT, http.StatusForbidden, "confirm_required")
			if !reflect.DeepEqual(ask["methods"], []any{"email"}) || ask["email"] != "o***@shop.af" {
				t.Fatalf("how to confirm: %+v", ask)
			}
		}
	}

	// The owner's mailbox opens both, only in the session that used its code.
	b.confirmByMail(b.login.SessionJWT, "owner@shop.af")
	connect(guest.SessionJWT, http.StatusForbidden, "confirm_required")
	setup(b.login.SessionJWT, http.StatusOK, "")
	b.longAgo()
	setup(b.login.SessionJWT, http.StatusForbidden, "confirm_required")

	// So does a new password by mail, and Google needs no mailbox.
	ageMailThrottle(t, b.pool)
	if err := b.svc.EmailResetStart(t.Context(), "owner@shop.af", "en", anyClient()); err != nil {
		t.Fatal(err)
	}
	reset, err := b.svc.EmailResetVerify(t.Context(), uuid.NewString(), "owner@shop.af", lastCode(t, b.pool, "owner@shop.af"), goodPassword, "en", SwitchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	setup(reset.SessionJWT, http.StatusOK, "")
	google, err := b.google(uuid.NewString(), "")
	if err != nil {
		t.Fatal(err)
	}
	setup(google.SessionJWT, http.StatusOK, "")

	// Without mail there is only the password.
	b.longAgo()
	b.svc.outbox = nil
	setup(reset.SessionJWT, http.StatusForbidden, "confirm_required")
	b.confirm(reset.SessionJWT, map[string]string{"password": goodPassword}, http.StatusOK, "")
	setup(reset.SessionJWT, http.StatusOK, "")
}

func TestConfirmingWithThePasswordIsLimited(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	try := func(password string, status int, refusal string) {
		t.Helper()
		b.send(b.login.SessionJWT, http.MethodPost, "/v1/account/confirm", map[string]string{"password": password}, status, refusal)
	}
	for range loginMaxAttempts {
		try("wrong password", http.StatusForbidden, "wrong_password")
	}
	try(goodPassword, http.StatusTooManyRequests, "too_many_attempts")
}

// An Apple account that hides its address and has nothing else: we cannot reach
// its owner, so only a new sign-in confirms.
func TestConfirmingWithoutAPasswordOrAddress(t *testing.T) {
	b := newSecurityBench(t, "someone@shop.af")
	hidden := b.signInWith(ProviderApple, "a-hidden", "x7@privaterelay.appleid.com")
	b.connect(hidden.SessionJWT, ProviderGoogle, "g-hidden", "hidden@gmail.com", http.StatusOK, "") // just signed in
	google := b.signInWith(ProviderGoogle, "g-hidden", "hidden@gmail.com")
	b.disconnect(google.SessionJWT, ProviderApple, http.StatusOK, "")

	again := b.signInWith(ProviderApple, "a-hidden", "x7@privaterelay.appleid.com")
	if again.AccountID == hidden.AccountID {
		t.Fatal("the disconnected Apple account still opens the account")
	}
	b.longAgo()
	ask := b.connect(again.SessionJWT, ProviderGoogle, "g-new", "new@gmail.com", http.StatusForbidden, "confirm_required")
	if methods, _ := ask["methods"].([]any); methods == nil || len(methods) != 0 || ask["email"] != nil {
		t.Fatalf("how to confirm: %+v", ask)
	}
	b.send(again.SessionJWT, http.MethodPost, "/v1/account/confirm/start", map[string]string{"lang": "en"}, http.StatusConflict, "confirm_unavailable")

	// An address the user names for a first password is a new way in as well.
	setup := func(body map[string]any, status int, refusal string) {
		t.Helper()
		b.send(again.SessionJWT, http.MethodPost, "/v1/account/password/setup/start", body, status, refusal)
	}
	setup(map[string]any{"email": "thief@shop.af", "lang": "en"}, http.StatusForbidden, "confirm_required")
	b.run(`UPDATE installs SET platform = 'ios' WHERE install_id = $1::uuid`, sessionOf(t, again).InstallID)
	setup(map[string]any{"email": "mine@shop.af", "lang": "en", "can_confirm": true}, http.StatusForbidden, "confirm_required")
	setup(map[string]any{"email": "mine@shop.af", "lang": "en"}, http.StatusOK, "") // a phone app that cannot ask yet
}

// Signing in with the wrong button once makes an empty account. Connecting that
// Google or Apple account later takes it over; an account in use is never touched.
func TestConnectingTakesOverOnlyAnUnusedAccount(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session, account := b.login.SessionJWT, b.login.AccountID
	mistake := b.signInWith(ProviderApple, "a-1", "owner@icloud.com")
	vault := seedVaultOwnedBy(t, b.pool, mistake.AccountID) // the kaata every new account gets
	event := func(kind string) string {
		t.Helper()
		id := uuid.NewString()
		b.run(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,target_id,event_type,payload,server_seq)
			VALUES ($1::uuid,$2::uuid,10,0,$3::uuid,$3::uuid,$4::uuid,$5::uuid,$6,'{}',(SELECT COUNT(*)+1 FROM events))`,
			id, vault, uuid.NewString(), mistake.AccountID, uuid.NewString(), kind)
		return id
	}
	event("vault_member_added")
	event("shop_profile_updated")

	refused := func(why string) {
		t.Helper()
		b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusConflict, "identity_in_use")
		if owner, err := identityOwner(t.Context(), b.pool, ProviderApple, "a-1"); err != nil || owner != mistake.AccountID {
			t.Fatalf("%s: the identity moved to %s (%v)", why, owner, err)
		}
		b.send(mistake.SessionJWT, http.MethodGet, "/v1/account/me", nil, http.StatusOK, "")
	}
	customer := event("person_added")
	refused("a customer")
	b.run(`DELETE FROM events WHERE event_id = $1::uuid`, customer)
	b.run(`INSERT INTO vault_members (vault_id, account_id, role, invited_at, accepted_at, invited_by) VALUES ($1::uuid, $2::uuid, 'viewer', NOW(), NOW(), $2::uuid)`,
		vault, seedAccount(t, b.pool, "member@shop.af"))
	refused("another member")
	b.run(`DELETE FROM vault_members WHERE vault_id = $1::uuid AND role = 'viewer'`, vault)
	b.run(`UPDATE accounts SET disabled_at = NOW() WHERE id = $1::uuid`, mistake.AccountID)
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusConflict, "identity_in_use")
	b.run(`UPDATE accounts SET disabled_at = NULL, username = 'owner_shop' WHERE id = $1::uuid`, mistake.AccountID)

	b.closed = nil
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")
	b.send(mistake.SessionJWT, http.MethodGet, "/v1/account/me", nil, http.StatusUnauthorized, "")
	if install := sessionOf(t, mistake).InstallID; !reflect.DeepEqual(b.closed, []string{install}) {
		t.Fatalf("closed %v, want %s", b.closed, install)
	}
	if next := b.signInWith(ProviderApple, "a-1", "owner@icloud.com"); next.AccountID != account {
		t.Fatal("Apple does not open the owner's account")
	}
	if got := b.address(mistake.AccountID); got != "" {
		t.Fatalf("the empty account still has the address %q", got)
	}
	if name, err := b.svc.SetUsername(t.Context(), account, "owner_shop"); err != nil || name != "owner_shop" {
		t.Fatalf("the username of the empty account is free again: %q %v", name, err)
	}
}

func TestConnectChecksTheToken(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session := b.login.SessionJWT
	for name, change := range map[string]func(map[string]string){
		"no token":        func(r map[string]string) { r["token"] = "" },
		"not a token":     func(r map[string]string) { r["token"] = "abc" },
		"no nonce":        func(r map[string]string) { r["nonce"] = "" },
		"another nonce":   func(r map[string]string) { r["nonce"] = strings.Repeat("c", 64) },
		"another app's":   func(r map[string]string) { r["token"] = b.browserToken(ProviderGoogle, "g", "g@gmail.com")["token"] },
		"changed content": func(r map[string]string) { r["token"] = r["token"][:len(r["token"])-6] + "AAAAAA" },
	} {
		t.Run(name, func(t *testing.T) {
			body := b.browserToken(ProviderApple, "a-1", "owner@icloud.com")
			change(body)
			b.send(session, http.MethodPost, "/v1/account/identities/apple", body, http.StatusBadRequest, "invalid_token")
		})
	}
	for _, provider := range []string{"email", "facebook"} {
		b.send(session, http.MethodPost, "/v1/account/identities/"+provider, b.browserToken(ProviderApple, "a-1", "owner@icloud.com"), http.StatusNotFound, "")
		b.send(session, http.MethodDelete, "/v1/account/identities/"+provider, nil, http.StatusNotFound, "")
	}
	// The account's own address opens it anyway, so it needs no confirmation.
	b.longAgo()
	b.connect(session, ProviderGoogle, "g-own", "Owner@shop.af", http.StatusOK, "")
	// A phone's token has no nonce and the app's own audience.
	phone := browserIdentityToken(t, b.key, ProviderApple, "af.kaata.app", "", func(c jwt.MapClaims) { c["sub"], c["email"] = "a-phone", "owner@shop.af" })
	b.send(session, http.MethodPost, "/v1/account/identities/apple", map[string]string{"token": phone, "lang": "fa"}, http.StatusOK, "")
}

// accounts.email is one of the addresses an account signs in with. It must not
// jump between them, and it follows its own when that one changes.
func TestAccountAddressStaysWithItsWayToSignIn(t *testing.T) {
	b := newSecurityBench(t, "someone@shop.af")
	google := b.signInWith(ProviderGoogle, "g-1", "shop@gmail.com")
	b.connect(google.SessionJWT, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")
	account := google.AccountID
	for _, step := range []struct {
		provider, sub string
		profile       AccountProfile
		want          string
	}{
		{ProviderApple, "a-1", appleProfile("owner@icloud.com", true, "Owner"), "shop@gmail.com"},
		{ProviderApple, "a-1", appleProfile("new.owner@icloud.com", true, "Owner"), "shop@gmail.com"},
		{ProviderGoogle, "g-1", googleProfile("new.shop@gmail.com", "Shop"), "new.shop@gmail.com"},
		{ProviderApple, "a-1", appleProfile("", false, ""), "new.shop@gmail.com"},
		{ProviderApple, "a-1", appleProfile("typed@evil.af", false, ""), "new.shop@gmail.com"},
	} {
		if got, _ := resolveInTx(t, b.pool, step.provider, step.sub, step.profile); got != account || b.address(account) != step.want {
			t.Fatalf("%s as %q: account %s, address %q, want %q", step.provider, step.profile.Email, got, b.address(account), step.want)
		}
	}
	me, err := b.svc.AccountMe(t.Context(), account)
	want := []signInMethod{{ProviderApple, "new.owner@icloud.com"}, {ProviderGoogle, "new.shop@gmail.com"}}
	if err != nil || !reflect.DeepEqual(me.SignInMethods, want) {
		t.Fatalf("methods %+v, want %+v (%v)", me.SignInMethods, want, err)
	}
	// An unverified address never replaces a verified one, also as the only one.
	only := b.signInWith(ProviderApple, "a-2", "only@icloud.com")
	resolveInTx(t, b.pool, ProviderApple, "a-2", appleProfile("typed@evil.af", false, ""))
	if got := b.address(only.AccountID); got != "only@icloud.com" {
		t.Fatalf("an unverified address replaced it: %q", got)
	}
}

// Signing up with an address that one of the ways to sign in has tells its owner
// to use that one, instead of making a second account.
func TestAConnectedAddressHasAnOwner(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	b.connect(b.login.SessionJWT, ProviderGoogle, "g-1", "shop@gmail.com", http.StatusOK, "")
	if err := b.svc.EmailSignUpStart(t.Context(), "Shop@gmail.com", "en", anyClient()); err != nil {
		t.Fatal(err)
	}
	if got := subjects(b, "shop@gmail.com"); !reflect.DeepEqual(got, []string{"How you sign in to Kaata"}) {
		t.Fatalf("the owner of that address got %v", got)
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM email_codes WHERE email_key = 'shop@gmail.com'`); n != 0 {
		t.Fatal("a sign-up code was made for an address that has an account")
	}
	b.disconnect(b.login.SessionJWT, ProviderGoogle, http.StatusOK, "")
	ageMailThrottle(t, b.pool)
	if signUp(t, b.svc, b.pool, "shop@gmail.com", uuid.NewString()).AccountID == b.login.AccountID {
		t.Fatal("a disconnected address signs up anew")
	}
}

// Accounts from before each way to sign in had its own address.
func TestSignInMethodAddressesAreFilledIn(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	google := b.signInWith(ProviderGoogle, "g-1", "shop@gmail.com")
	quiet := seedGoogleAccount(t, b.pool, "quiet@gmail.com", "g-quiet") // signed out everywhere
	b.connect(b.login.SessionJWT, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")
	b.run(`DELETE FROM schema_migrations WHERE name = '147_sign_in_methods.sql';
		ALTER TABLE account_identities DROP COLUMN email;
		ALTER TABLE auth_credentials DROP COLUMN confirmed_at;`)
	if err := db.Migrate(t.Context(), b.pool); err != nil {
		t.Fatal(err)
	}
	b.pool.Reset() // the connections remember the old columns
	for account, want := range map[string][]signInMethod{
		b.login.AccountID: {{ProviderApple, ""}, {ProviderEmail, "owner@shop.af"}}, // Apple's is not known until its next sign-in
		google.AccountID:  {{ProviderGoogle, "shop@gmail.com"}},
		quiet:             {{ProviderGoogle, "quiet@gmail.com"}},
	} {
		if got, err := signInMethods(t.Context(), b.pool, account); err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("methods %+v, want %+v (%v)", got, want, err)
		}
	}
	// While one address is unknown it may be the account's own, so removing
	// another way leaves the account's address alone.
	apple := b.signInWith(ProviderApple, "a-1", "")
	if err := b.svc.RemovePassword(t.Context(), apple.AccountID, ProviderApple, "en"); err != nil {
		t.Fatal(err)
	}
	if got := b.address(b.login.AccountID); got != "owner@shop.af" {
		t.Fatalf("the address moved to %q", got)
	}
}
