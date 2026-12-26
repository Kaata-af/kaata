package auth

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// codeNow is what the authenticator app shows. It is accepted for 30 seconds
// more at least, whenever a test asks for it.
func codeNow(secret []byte) string { return totpAt(secret, time.Now().Unix()/totpPeriod) }

// freshCode forgets which code was used last, so a test need not wait for the
// next one.
func (b *securityBench) freshCode(secret []byte) string {
	b.t.Helper()
	b.run(`UPDATE account_mfa SET last_step = 0`)
	return codeNow(secret)
}

func (b *securityBench) setup(session string) []byte {
	b.t.Helper()
	reply := b.send(session, http.MethodPost, "/v1/account/mfa/setup", nil, http.StatusOK, "")
	secret, err := base32Secret.DecodeString(reply["secret"].(string))
	if err != nil || len(secret) != mfaSecretBytes {
		b.t.Fatalf("secret %v: %v", reply["secret"], err)
	}
	return secret
}

func recoveryCodes(a answer) []string {
	var out []string
	for _, c := range a["recovery_codes"].([]any) {
		out = append(out, c.(string))
	}
	return out
}

// turnOn sets two-step verification up like the Security page does.
func (b *securityBench) turnOn(session string) ([]byte, []string) {
	b.t.Helper()
	secret := b.setup(session)
	return secret, recoveryCodes(b.send(session, http.MethodPost, "/v1/account/mfa/enable",
		map[string]string{"code": codeNow(secret), "lang": "en"}, http.StatusOK, ""))
}

func (b *securityBench) confirm(session string, body map[string]string, status int, refusal string) {
	b.t.Helper()
	b.send(session, http.MethodPost, "/v1/account/confirm", body, status, refusal)
}

// twoStep is what the account's owner sees: on or off, and the codes left.
func (b *securityBench) twoStep(session string) (bool, float64) {
	b.t.Helper()
	state := b.send(session, http.MethodGet, "/v1/account/me", nil, http.StatusOK, "")["mfa"].(map[string]any)
	return state["enabled"].(bool), state["recovery_codes_left"].(float64)
}

func (b *securityBench) password(install, mfaCode string) (GoogleSignInResult, error) {
	return b.svc.EmailSignIn(b.t.Context(), install, "owner@shop.af", goodPassword, SwitchOptions{MFACode: mfaCode})
}

func (b *securityBench) google(install, mfaCode string) (GoogleSignInResult, error) {
	return b.svc.signInWithProof(b.t.Context(), install,
		providerProof{provider: ProviderGoogle, sub: "g-1", email: "owner@shop.af", emailVerified: true}, nil, SwitchOptions{MFACode: mfaCode})
}

func want(t *testing.T, what string, err, expected error) {
	t.Helper()
	if !errors.Is(err, expected) {
		t.Fatalf("%s: %v, want %v", what, err, expected)
	}
}

func TestAuthenticatorCodes(t *testing.T) {
	secret := []byte("12345678901234567890")
	// RFC 6238, Appendix B (SHA-1), the last six of its eight digits.
	for at, code := range map[int64]string{
		59: "287082", 1111111109: "081804", 1111111111: "050471", 1234567890: "005924", 2000000000: "279037", 20000000000: "353130",
	} {
		if got := totpAt(secret, at/totpPeriod); got != code {
			t.Errorf("code at %d is %s, want %s", at, got, code)
		}
	}
	// A phone's clock may be one step off, not two.
	now := time.Unix(1111111111, 0)
	for offset, ok := range map[int64]bool{-2: false, -1: true, 0: true, 1: true, 2: false} {
		step := now.Unix()/totpPeriod + offset
		if got, matched := matchTOTP(secret, totpAt(secret, step), now); matched != ok || (ok && got != step) {
			t.Errorf("offset %d: step %d %v, want %d %v", offset, got, matched, step, ok)
		}
	}
	for typed, code := range map[string]string{
		"AB12-CD34": "AB12CD34", " ab12 cd34 ": "AB12CD34", "oi1l-0000": "01110000", "۱۲۳۴-۵۶۷۸": "12345678",
		"AB12-CD3": "", "AB12-CD345": "", "AB12-CD3U": "", "AB12-CD3é": "", "": "",
	} {
		if got := normalizeRecoveryCode(typed); got != code {
			t.Errorf("%q is read as %q, want %q", typed, got, code)
		}
	}
	// The stored secret opens only for its own account and this server's secret.
	s := &Service{sessionSecret: "one"}
	sealed, err := s.sealSecret("account-a", secret)
	if err != nil || bytes.Contains(sealed, secret) {
		t.Fatalf("sealed %x: %v", sealed, err)
	}
	if opened, err := s.openSecret("account-a", sealed); err != nil || !bytes.Equal(opened, secret) {
		t.Fatalf("opened %x: %v", opened, err)
	}
	if _, err := s.openSecret("account-b", sealed); err == nil {
		t.Error("another account opens the secret")
	}
	if _, err := (&Service{sessionSecret: "two"}).openSecret("account-a", sealed); err == nil || !isServerSideFailure(err) {
		t.Errorf("another server secret: %v", err)
	}
}

func TestTurningTwoStepVerificationOn(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session := b.login.SessionJWT
	enable := func(code string, status int, refusal string) answer {
		t.Helper()
		return b.send(session, http.MethodPost, "/v1/account/mfa/enable", map[string]string{"code": code, "lang": "en"}, status, refusal)
	}
	enable("123456", http.StatusConflict, "mfa_off")
	b.longAgo()
	b.send(session, http.MethodPost, "/v1/account/mfa/setup", nil, http.StatusForbidden, "confirm_required")
	b.confirmByMail(session, "owner@shop.af")

	first, second := b.setup(session), b.setup(session)
	enable("12 34", http.StatusBadRequest, "invalid_code_format")
	enable(codeNow(first), http.StatusForbidden, "mfa_invalid_code") // the second setup replaced it
	if on, left := b.twoStep(session); on || left != 0 {
		t.Fatalf("a setup alone turned it on: %v, %v codes", on, left)
	}
	if _, err := b.password(uuid.NewString(), ""); err != nil {
		t.Fatalf("sign-in asks before the setup is finished: %v", err)
	}
	b.run(`UPDATE account_mfa SET created_at = created_at - INTERVAL '61 minutes'`)
	enable(codeNow(second), http.StatusConflict, "mfa_off") // started and left

	reply := b.send(session, http.MethodPost, "/v1/account/mfa/setup", nil, http.StatusOK, "")
	if want := "otpauth://totp/Kaata:owner@shop.af?issuer=Kaata&secret=" + reply["secret"].(string); reply["link"] != want {
		t.Fatalf("link %v, want %s", reply["link"], want)
	}
	secret, _ := base32Secret.DecodeString(reply["secret"].(string))
	codes := recoveryCodes(enable(codeNow(secret), http.StatusOK, ""))
	slices.Sort(codes)
	if len(slices.Compact(codes)) != recoveryCodeCount {
		t.Fatalf("recovery codes: %v", codes)
	}
	for _, code := range codes {
		if !regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`).MatchString(code) {
			t.Errorf("recovery code %q", code)
		}
	}
	if on, left := b.twoStep(session); !on || left != recoveryCodeCount {
		t.Fatalf("after turning it on: %v, %v codes", on, left)
	}
	if got := subjects(b, "owner@shop.af"); !slices.Contains(got, "Two-step verification is on for your Kaata account") {
		t.Fatalf("no notice: %v", got)
	}
	enable(codeNow(secret), http.StatusConflict, "mfa_on")
	b.send(session, http.MethodPost, "/v1/account/mfa/setup", nil, http.StatusConflict, "mfa_on")
	var stored []byte
	if err := b.pool.QueryRow(t.Context(), `SELECT secret FROM account_mfa`).Scan(&stored); err != nil || bytes.Contains(stored, secret) {
		t.Fatalf("the secret is stored readable (%v)", err)
	}
	// A code that was used here opens nothing else.
	_, err := b.password(uuid.NewString(), codeNow(secret))
	if step := time.Now().Unix() / totpPeriod; dbCount(t, b.pool, `SELECT COUNT(*) FROM account_mfa WHERE last_step = $1`, step) == 1 {
		want(t, "the code that turned it on", err, ErrMFACode)
	}
}

func TestEveryWayToSignInTakesTheSecondStep(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	account := b.login.AccountID
	b.connect(b.login.SessionJWT, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")
	secret, _ := b.turnOn(b.login.SessionJWT)
	ageMailThrottle(t, b.pool)
	if err := b.svc.EmailResetStart(t.Context(), "owner@shop.af", "en", anyClient()); err != nil {
		t.Fatal(err)
	}
	resetCode := lastCode(t, b.pool, "owner@shop.af")

	type way struct {
		name   string
		signIn func(install, mfaCode string) (GoogleSignInResult, error)
	}
	for _, w := range []way{
		{"password", b.password},
		{"Google, which this address opens for the first time", b.google},
		{"Apple", func(install, mfaCode string) (GoogleSignInResult, error) {
			return b.svc.signInWithProof(t.Context(), install,
				providerProof{provider: ProviderApple, sub: "a-1", email: "owner@icloud.com", emailVerified: true}, nil, SwitchOptions{MFACode: mfaCode})
		}},
		{"a new password by mail", func(install, mfaCode string) (GoogleSignInResult, error) {
			return b.svc.EmailResetVerify(t.Context(), install, "owner@shop.af", resetCode, otherPassword, "en", SwitchOptions{MFACode: mfaCode})
		}},
	} {
		written := func() []int {
			return []int{
				dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials`), dbCount(t, b.pool, `SELECT COUNT(*) FROM installs`),
				dbCount(t, b.pool, `SELECT COUNT(*) FROM account_identities`), dbCount(t, b.pool, `SELECT COUNT(*) FROM email_outbox`),
				dbCount(t, b.pool, `SELECT COUNT(*) FROM email_codes WHERE consumed_at IS NULL`),
			}
		}
		before, install, code := written(), uuid.NewString(), b.freshCode(secret)
		_, err := w.signIn(install, "")
		want(t, w.name+" without a code", err, ErrMFARequired)
		_, err = w.signIn(install, wrongCodeFor(code))
		want(t, w.name+" with a wrong code", err, ErrMFACode)
		_, err = w.signIn(install, "ZZZZ-ZZZZ")
		want(t, w.name+" with a wrong recovery code", err, ErrMFACode)
		if after := written(); !reflect.DeepEqual(after, before) {
			t.Fatalf("%s: a refused sign-in wrote something: %v, before %v", w.name, after, before)
		}
		res, err := w.signIn(install, code)
		if err != nil || res.AccountID != account {
			t.Fatalf("%s with the code: %s, %v", w.name, res.AccountID, err)
		}
	}

	// The first step alone does not stop a deletion either.
	res, err := b.google(uuid.NewString(), b.freshCode(secret))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.svc.RequestAccountDeletion(t.Context(), sessionOf(t, res)); err != nil {
		t.Fatal(err)
	}
	pending := func() int {
		return dbCount(t, b.pool, `SELECT COUNT(*) FROM accounts WHERE id = $1::uuid AND pending_delete_at IS NOT NULL`, account)
	}
	if _, err = b.google(uuid.NewString(), ""); !errors.Is(err, ErrMFARequired) || pending() != 1 {
		t.Fatalf("%v, pending %d", err, pending())
	}
	if res, err = b.google(uuid.NewString(), b.freshCode(secret)); err != nil || !res.DeletionCancelled || pending() != 0 {
		t.Fatalf("cancelled %v, pending %d: %v", res.DeletionCancelled, pending(), err)
	}
}

func TestSecondStepCodesWorkOnce(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	secret, recovery := b.turnOn(b.login.SessionJWT)
	here, there := uuid.NewString(), uuid.NewString()
	signIn := func(what, install, code string, expected error) {
		t.Helper()
		_, err := b.password(install, code)
		want(t, what, err, expected)
	}
	code := b.freshCode(secret)
	signIn("a code", here, code, nil)
	signIn("the retry of a sign-in whose reply was lost", here, code, nil)
	signIn("the same code elsewhere", there, code, ErrMFACode)
	b.run(`UPDATE account_mfa SET last_step = last_step + 2`)
	signIn("an older code", here, code, ErrMFACode)

	signIn("a recovery code", here, recovery[0], nil)
	signIn("its retry", here, recovery[0], nil)
	signIn("the same recovery code elsewhere", there, recovery[0], ErrMFACode)
	b.run(`UPDATE account_recovery_codes SET used_at = used_at - INTERVAL '16 minutes' WHERE used_at IS NOT NULL`)
	signIn("the same recovery code later", here, recovery[0], ErrMFACode)
	signIn("a recovery code as people type it", there, strings.ToLower(strings.ReplaceAll(recovery[1], "-", " ")), nil)
	if on, left := b.twoStep(b.login.SessionJWT); !on || left != recoveryCodeCount-2 {
		t.Fatalf("%v with %v codes left", on, left)
	}
}

// A phone that holds another account's records asks before it leaves them. The
// question names the account and "start fresh" erases the phone, so it comes
// only once the sign-in is sure to work, and it uses no code up.
func TestSecondStepComesBeforeTheDifferentAccountQuestion(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	secret, recovery := b.turnOn(b.login.SessionJWT)
	other := signUp(t, b.svc, b.pool, "other@shop.af", uuid.NewString()).AccountID
	signIn := func(install string, sw SwitchOptions) error {
		_, err := b.svc.EmailSignIn(t.Context(), install, "owner@shop.af", goodPassword, sw)
		return err
	}
	fromApp := func() string { return b.freshCode(secret) }
	for _, c := range []struct {
		name  string
		code  func() string
		fresh bool
	}{
		{"an app's code, keeping the records", fromApp, false},
		{"an app's code, starting fresh", fromApp, true},
		{"a recovery code, keeping the records", func() string { return recovery[0] }, false},
		{"a recovery code, starting fresh", func() string { return recovery[1] }, true},
	} {
		phone := uuid.NewString()
		if _, err := b.svc.EmailSignIn(t.Context(), phone, "other@shop.af", goodPassword, SwitchOptions{}); err != nil {
			t.Fatal(err)
		}
		ask := func(code string) error {
			return signIn(phone, SwitchOptions{CurrentAccountID: other, MFACode: code})
		}
		want(t, c.name+": without a code", ask(""), ErrMFARequired)
		want(t, c.name+": with a wrong one", ask(wrongCodeFor(b.freshCode(secret))), ErrMFACode)
		code := c.code()
		var different *DifferentAccountError
		if err := ask(code); !errors.As(err, &different) || different.Email != "owner@shop.af" {
			t.Fatalf("%s: %v", c.name, err)
		}
		if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials
			WHERE install_id = $1::uuid AND account_id = $2::uuid AND revoked_at IS NULL`, phone, other); n != 1 {
			t.Fatalf("%s: the question alone changed the phone's account", c.name)
		}
		answer := SwitchOptions{CurrentAccountID: other, AllowSwitch: true, MFACode: code}
		if c.fresh {
			phone, answer = uuid.NewString(), SwitchOptions{MFACode: code}
		}
		want(t, c.name+": the same code after the question", signIn(phone, answer), nil)
	}
	if _, left := b.twoStep(b.login.SessionJWT); left != recoveryCodeCount-2 {
		t.Fatalf("%v recovery codes left", left)
	}
}

func TestSecondStepTriesAreLimited(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	secret, _ := b.turnOn(b.login.SessionJWT)
	if _, err := b.google(uuid.NewString(), codeNow(secret)); err != nil && !errors.Is(err, ErrMFACode) {
		t.Fatal(err)
	}
	b.run(`DELETE FROM auth_throttle_events`)
	refused := func(what string, longerThan time.Duration) {
		t.Helper()
		_, err := b.google(uuid.NewString(), b.freshCode(secret))
		var attempts *AttemptsError
		if !errors.As(err, &attempts) || attempts.RetryAfter <= longerThan {
			t.Fatalf("%s: %+v (%v)", what, attempts, err)
		}
	}
	for round := range 3 {
		for range loginMaxAttempts {
			_, err := b.google(uuid.NewString(), wrongCodeFor(b.freshCode(secret)))
			want(t, "a wrong code", err, ErrMFACode)
			_, err = b.google(uuid.NewString(), "")
			want(t, "no code is not a try", err, ErrMFARequired)
		}
		if round < 2 {
			refused("after ten wrong codes", time.Minute)
		} else {
			refused("after thirty in a day", 22*time.Hour)
		}
		b.run(`UPDATE auth_throttle_events SET created_at = created_at - INTERVAL '16 minutes'`)
	}
	// Whoever knows one way to sign in cannot spend the tries of another.
	if _, err := b.password(uuid.NewString(), b.freshCode(secret)); err != nil {
		t.Fatalf("the password's own tries: %v", err)
	}
	b.run(`UPDATE auth_throttle_events SET created_at = created_at - INTERVAL '1 day'`)
	if _, err := b.google(uuid.NewString(), b.freshCode(secret)); err != nil {
		t.Fatal(err)
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_throttle_events WHERE scope = 'mfa'`); n != 0 {
		t.Fatalf("%d tries are still counted after a success", n)
	}
}

func TestConfirmingWithTheSecondStep(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session := b.login.SessionJWT
	secret, recovery := b.turnOn(session)
	b.longAgo()
	ask := b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusForbidden, "confirm_required")
	if !reflect.DeepEqual(ask["methods"], []any{"authenticator"}) || ask["email"] != nil {
		t.Fatalf("how to confirm: %+v", ask)
	}
	// The password and the mailbox are only the first step.
	b.confirm(session, map[string]string{"password": goodPassword}, http.StatusForbidden, "mfa_required")
	b.send(session, http.MethodPost, "/v1/account/confirm/start", map[string]string{"lang": "en"}, http.StatusForbidden, "mfa_required")
	code := b.freshCode(secret)
	b.confirm(session, map[string]string{"mfa_code": wrongCodeFor(code)}, http.StatusForbidden, "mfa_invalid_code")
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusForbidden, "confirm_required")
	b.confirm(session, map[string]string{"mfa_code": code}, http.StatusOK, "")
	b.connect(session, ProviderApple, "a-1", "owner@icloud.com", http.StatusOK, "")

	b.longAgo()
	b.send(session, http.MethodPost, "/v1/account/mfa/recovery-codes", nil, http.StatusForbidden, "confirm_required")
	b.confirm(session, map[string]string{"mfa_code": recovery[0]}, http.StatusOK, "")
	renewed := recoveryCodes(b.send(session, http.MethodPost, "/v1/account/mfa/recovery-codes", nil, http.StatusOK, ""))
	if on, left := b.twoStep(session); !on || left != recoveryCodeCount || slices.Contains(renewed, recovery[1]) {
		t.Fatalf("new recovery codes: %v, %v left, %v", on, left, renewed)
	}
	_, err := b.password(uuid.NewString(), recovery[1])
	want(t, "an old recovery code", err, ErrMFACode)
	_, err = b.password(uuid.NewString(), renewed[1])
	want(t, "a new recovery code", err, nil)

	for range loginMaxAttempts {
		b.confirm(session, map[string]string{"mfa_code": "ZZZZ-ZZZZ"}, http.StatusForbidden, "mfa_invalid_code")
	}
	b.confirm(session, map[string]string{"mfa_code": b.freshCode(secret)}, http.StatusTooManyRequests, "too_many_attempts")
}

func TestTurningTwoStepVerificationOff(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	session, account := b.login.SessionJWT, b.login.AccountID
	secret, _ := b.turnOn(session)
	b.longAgo()
	b.send(session, http.MethodDelete, "/v1/account/mfa?lang=en", nil, http.StatusForbidden, "confirm_required")
	b.confirm(session, map[string]string{"mfa_code": b.freshCode(secret)}, http.StatusOK, "")
	for range 2 { // the second is the retry of a request whose reply was lost
		me := b.send(session, http.MethodDelete, "/v1/account/mfa?lang=en", nil, http.StatusOK, "")
		if state := me["mfa"].(map[string]any); state["enabled"] != false || state["recovery_codes_left"] != float64(0) {
			t.Fatalf("after turning it off: %v", state)
		}
	}
	b.send(session, http.MethodPost, "/v1/account/mfa/recovery-codes", nil, http.StatusConflict, "mfa_off")
	if got := subjects(b, "owner@shop.af"); got[len(got)-1] != "Two-step verification is off for your Kaata account" {
		t.Fatalf("no notice: %v", got)
	}
	_, err := b.password(uuid.NewString(), "")
	want(t, "signing in afterwards", err, nil)

	// The operator, for someone who lost their phone and their recovery codes.
	b.confirmByMail(session, "owner@shop.af")
	b.turnOn(session)
	b.run(`DELETE FROM auth_throttle_events`)
	b.run(`UPDATE installs SET app_locale = 'fa' WHERE account_id = $1::uuid`, account)
	r := chi.NewRouter()
	r.Post("/v1/admin/users/{account_id}/mfa/off", b.h.AdminResetMFA)
	reset := func(id string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/v1/admin/users/"+id+"/mfa/off", nil))
		if w.Code != status {
			t.Fatalf("reset %s: %d %s", id, w.Code, w.Body.String())
		}
		return strings.TrimSpace(w.Body.String())
	}
	reset("someone", http.StatusBadRequest)
	reset(uuid.NewString(), http.StatusNotFound)
	if got := reset(account, http.StatusOK); got != `{"was_on":true}` {
		t.Fatalf("reset: %s", got)
	}
	if got := reset(account, http.StatusOK); got != `{"was_on":false}` {
		t.Fatalf("a second reset: %s", got)
	}
	if got := subjects(b, "owner@shop.af"); got[len(got)-1] != "تأیید دو مرحله‌ای حساب کاتای شما خاموش شد" {
		t.Fatalf("the owner is told in their own language: %v", got)
	}
	_, err = b.password(uuid.NewString(), "")
	want(t, "signing in after the operator's help", err, nil)
}

// What the sign-in endpoints answer, with Google's and Apple's tokens checked.
func TestSecondStepAnswers(t *testing.T) {
	b := newSecurityBench(t, "owner@shop.af")
	secret, _ := b.turnOn(b.login.SessionJWT)
	post := func(handler http.HandlerFunc, body map[string]string, status int, refusal string) http.Header {
		t.Helper()
		body["install_id"] = uuid.NewString()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		handler(w, httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(raw)))
		var out answer
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if got, _ := out["error_code"].(string); w.Code != status || got != refusal || (status == http.StatusOK) != (out["session_jwt"] != nil) {
			t.Fatalf("%d %s, want %d %q", w.Code, w.Body.String(), status, refusal)
		}
		return w.Header()
	}
	google, apple := b.browserToken(ProviderGoogle, "g-1", "owner@shop.af"), b.browserToken(ProviderApple, "a-1", "owner@shop.af")
	for name, request := range map[string]struct {
		handler http.HandlerFunc
		body    map[string]string
	}{
		"google": {b.h.GoogleSignIn, map[string]string{"id_token": google["token"], "nonce": google["nonce"], "platform": "web"}},
		"apple":  {b.h.AppleSignIn, map[string]string{"identity_token": apple["token"], "nonce": apple["nonce"], "platform": "web"}},
		"email":  {b.h.EmailSignIn, map[string]string{"identifier": "owner@shop.af", "password": goodPassword}},
	} {
		t.Run(name, func(t *testing.T) {
			post(request.handler, request.body, http.StatusForbidden, "mfa_required")
			code := b.freshCode(secret)
			request.body["mfa_code"] = wrongCodeFor(code)
			post(request.handler, request.body, http.StatusForbidden, "mfa_invalid_code")
			request.body["mfa_code"] = code
			post(request.handler, request.body, http.StatusOK, "")

			// Another server secret cannot read the authenticator's: our fault.
			b.svc.sessionSecret = "another secret for this test"
			post(request.handler, request.body, http.StatusServiceUnavailable, map[string]string{"email": "unavailable"}[name])
			b.svc.sessionSecret = emailTestSecret

			request.body["mfa_code"] = "ZZZZ-ZZZZ"
			for range loginMaxAttempts {
				if name == "email" { // the password's own limit would come first
					b.run(`DELETE FROM auth_throttle_events WHERE scope = 'login'`)
				}
				post(request.handler, request.body, http.StatusForbidden, "mfa_invalid_code")
			}
			if name == "email" {
				b.run(`DELETE FROM auth_throttle_events WHERE scope = 'login'`)
			}
			if header := post(request.handler, request.body, http.StatusTooManyRequests, "too_many_attempts"); header.Get("Retry-After") == "" {
				t.Fatal("the wait is not told")
			}
		})
	}
}
