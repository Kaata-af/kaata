package auth

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/db"
	"github.com/matee/kaata-backend/internal/testutil"
)

// deviceBench is one signed-up account with a real handler in front of it.
type deviceBench struct {
	t       *testing.T
	pool    *pgxpool.Pool
	svc     *Service
	auth    *SessionAuthenticator
	h       *Handler
	login   GoogleSignInResult
	current string
	closed  []string
}

func newDeviceBench(t *testing.T, email string) *deviceBench {
	t.Helper()
	pool := testutil.ConnectTestDB(t)
	svc := newEmailService(t, pool)
	b := &deviceBench{t: t, pool: pool, svc: svc, current: uuid.NewString()}
	b.login = signUp(t, svc, pool, email, b.current)
	b.auth = NewSessionAuthenticator(svc, emailTestSecret)
	b.h = NewHandler(svc)
	b.h.SetAuthenticator(b.auth)
	b.h.SetLiveSessions(b)
	return b
}

// EndLive stands in for the live sockets: every install of the account has one.
func (b *deviceBench) EndLive(accountID string, ended func(string) bool) {
	rows, err := b.pool.Query(b.t.Context(), `SELECT install_id::text FROM installs WHERE account_id=$1::uuid ORDER BY install_id`, accountID)
	if err != nil {
		b.t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			b.t.Fatal(err)
		}
		if ended(id) {
			b.closed = append(b.closed, id)
		}
	}
}

func (b *deviceBench) run(query string, args ...any) {
	b.t.Helper()
	if _, err := b.pool.Exec(b.t.Context(), query, args...); err != nil {
		b.t.Fatal(err)
	}
}

func (b *deviceBench) install(owner, platform, version string, seen time.Time) string {
	b.t.Helper()
	id := uuid.NewString()
	b.run(`INSERT INTO installs(install_id,account_id,platform,app_version,last_seen_at)
		VALUES ($1,$2,$3,$4,$5)`, id, owner, platform, version, seen)
	return id
}

func (b *deviceBench) link(id, owner, provider string, signedIn time.Time) {
	b.t.Helper()
	b.run(`INSERT INTO auth_credentials (install_id,account_id,provider,provider_sub,last_used_at)
		VALUES ($1,$2,$3,'private-sub',$4)`, id, owner, provider, signedIn)
}

// call sends one request with this session and returns the list in the answer.
func (b *deviceBench) call(method, path, token, body string, handler http.HandlerFunc, status int) []accountDevice {
	b.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	b.auth.Middleware()(handler).ServeHTTP(w, req)
	if w.Code != status {
		b.t.Fatalf("%s %s: status %d, want %d: %s", method, path, w.Code, status, w.Body.String())
	}
	if status != http.StatusOK {
		if strings.Contains(w.Body.String(), "devices") {
			b.t.Fatalf("a refused request returned devices: %s", w.Body.String())
		}
		return nil
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		b.t.Fatalf("the list may be cached: %q", w.Header().Get("Cache-Control"))
	}
	var out struct {
		Devices []accountDevice `json:"devices"`
	}
	decoder := json.NewDecoder(w.Body)
	decoder.DisallowUnknownFields() // no account, installation, credential or telemetry identifiers
	if err := decoder.Decode(&out); err != nil {
		b.t.Fatal(err)
	}
	return out.Devices
}

func (b *deviceBench) list() []accountDevice {
	b.t.Helper()
	return b.call(http.MethodGet, "/v1/account/devices", b.login.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
}

func (b *deviceBench) signOut(body string, status int) []accountDevice {
	b.t.Helper()
	return b.call(http.MethodPost, "/v1/account/devices/sign-out", b.login.SessionJWT, body, b.h.SignOutDevices, status)
}

// withoutIDs checks that exactly the other rows carry a handle, and drops them.
func withoutIDs(t *testing.T, devices []accountDevice) []accountDevice {
	t.Helper()
	out, seen := slices.Clone(devices), map[string]bool{}
	for i := range out {
		if (out[i].ID == "") != out[i].Current || (out[i].ID != "" && (len(out[i].ID) != 22 || seen[out[i].ID])) {
			t.Fatalf("row %d has the handle %q: %+v", i, out[i].ID, out[i])
		}
		seen[out[i].ID] = true
		out[i].ID = ""
	}
	return out
}

func TestAccountDevicesListsOnlyLinkedInstallations(t *testing.T) {
	b := newDeviceBench(t, "devices@shop.af")
	account := b.login.AccountID
	other := seedGoogleAccount(t, b.pool, "unrelated@shop.af", "unrelated")
	start := time.Now().Add(-48 * time.Hour).Truncate(time.Millisecond)
	at := func(minutes int) time.Time { return start.Add(time.Duration(minutes) * time.Minute) }
	ms := func(minutes int) int64 { return at(minutes).UnixMilli() }

	b.run(`UPDATE installs SET platform='ios',app_version='2.4.0',last_seen_at=$2 WHERE install_id=$1`, b.current, at(-1))
	b.run(`UPDATE auth_credentials SET last_used_at=$2 WHERE install_id=$1`, b.current, at(0))
	// A legacy second credential must not duplicate the installation or replace
	// the provider of the session making this request.
	b.link(b.current, account, "apple", at(1))
	android := b.install(account, "android", "2.3.1", at(9))
	b.link(android, account, "email", at(2))
	b.link(android, account, "google", at(3))
	b.link(b.install(account, "unknown", "web", at(9)), account, "apple", at(6))
	b.link(b.install(account, "private-device-label", "private-version", at(8)), account, "email", at(4))
	b.link(b.install(account, "ios", "2.0.0\nprivate", at(7)), account, "apple", at(5))
	b.install(account, "android", "3.0.0", at(0)) // signed out
	b.link(b.install(other, "ios", "3.0.0", at(0)), other, "google", at(0))
	b.link(b.install(other, "web", "web", at(0)), account, "email", at(0))
	b.link(b.install(account, "web", "web", at(0)), other, "email", at(0))
	revoked := b.install(account, "ios", "3.0.0", at(0))
	b.link(revoked, account, "apple", at(0))
	b.run(`UPDATE auth_credentials SET revoked_at=NOW() WHERE install_id=$1`, revoked)
	retired := b.install(account, "ios", "3.0.0", at(0))
	b.link(retired, account, "apple", at(0))
	b.run(`UPDATE installs SET account_deleted_at=NOW() WHERE install_id=$1`, retired)

	got := b.call(http.MethodGet, "/v1/account/devices?account_id="+other+"&install_id="+android, b.login.SessionJWT, "",
		b.h.AccountDevices, http.StatusOK)
	want := []accountDevice{
		{Platform: "ios", Provider: "email", Current: true, LastSeenAtMS: ms(0), LastSignInAtMS: ms(0), AppVersion: "2.4.0"},
		{Platform: "web", Provider: "apple", LastSeenAtMS: ms(9), LastSignInAtMS: ms(6)},
		{Platform: "android", Provider: "google", LastSeenAtMS: ms(9), LastSignInAtMS: ms(3), AppVersion: "2.3.1"},
		{Platform: "unknown", Provider: "email", LastSeenAtMS: ms(8), LastSignInAtMS: ms(4)},
		{Platform: "ios", Provider: "apple", LastSeenAtMS: ms(7), LastSignInAtMS: ms(5)},
	}
	if rows := withoutIDs(t, got); !reflect.DeepEqual(rows, want) {
		t.Fatalf("unexpected linked devices: %+v", rows)
	}
	// A live install and a cached middleware verdict are not sufficient once
	// this exact credential has gone, even if a second provider remains.
	b.run(`DELETE FROM auth_credentials WHERE install_id=$1 AND provider='email'`, b.current)
	b.call(http.MethodGet, "/v1/account/devices", b.login.SessionJWT, "", b.h.AccountDevices, http.StatusUnauthorized)
}

// The report behind this: fifteen devices for someone signed in on three.
func TestAccountDevicesLeavesOutEndedSessionsAndCountsADeviceOnce(t *testing.T) {
	b := newDeviceBench(t, "fifteen@shop.af")
	account, now := b.login.AccountID, time.Now()
	ago := func(d time.Duration) time.Time { return now.Add(-d).Truncate(time.Millisecond) }
	day := 24 * time.Hour
	b.run(`UPDATE installs SET platform='web',app_version='web',browser='chrome',system='windows' WHERE install_id=$1`, b.current)

	// Sign-ins whose token ran out. The phone still checks in without a session,
	// which must not bring it back.
	for _, platform := range []string{"web", "web", "web", "android"} {
		id := b.install(account, platform, "3.1.0", ago(time.Minute))
		b.link(id, account, "google", ago(80*day))
		b.run(`UPDATE auth_credentials SET expires_at=NOW()-INTERVAL '1 second' WHERE install_id=$1`, id)
	}
	// One phone, installed three times.
	phone := strings.Repeat("ab", 32)
	for i, model := range []string{"Xiaomi 2201117TG", "", ""} {
		id := b.install(account, "android", "3.1."+string(rune('1'-min(i, 1))), ago(time.Duration(i+1)*day))
		b.link(id, account, "google", ago(time.Duration(i+1)*day))
		b.run(`UPDATE installs SET device_id_hash=$2,device_id_kind='android_id',device_model=NULLIF($3,'') WHERE install_id=$1`, id, phone, model)
	}
	// Four browser sessions from before browsers named themselves.
	for i := range 4 {
		b.link(b.install(account, "web", "web", ago(time.Duration(i+2)*day)), account, "email", ago(time.Duration(i+2)*day))
	}
	// A nameless one in use right now is not hidden among them.
	b.link(b.install(account, "web", "web", ago(time.Minute)), account, "google", ago(time.Minute))
	// Another browser, twice through a race.
	key := b.svc.browserKey(account, strings.Repeat("b", 40))
	for i := range 2 {
		id := b.install(account, "web", "web", ago(time.Duration(i+3)*time.Hour))
		b.link(id, account, "apple", ago(time.Duration(i+3)*time.Hour))
		b.run(`UPDATE installs SET browser='safari',system='iphone',browser_key=$2 WHERE install_id=$1`, id, key)
	}

	type row struct {
		platform, browser, system, model, version string
		sessions                                  int
		current                                   bool
	}
	var got []row
	devices := b.list()
	for _, d := range withoutIDs(t, devices) {
		got = append(got, row{d.Platform, d.Browser, d.System, d.Model, d.AppVersion, d.Sessions, d.Current})
	}
	want := []row{
		{"web", "chrome", "windows", "", "", 0, true},
		{"web", "", "", "", "", 0, false},
		{"web", "safari", "iphone", "", "", 2, false},
		{"android", "", "", "Xiaomi 2201117TG", "3.1.1", 3, false},
		{"web", "", "", "", "", 4, false},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("rows:\n%+v\nwant:\n%+v", got, want)
	}

	// Signing out one row ends everything the row stands for, and only that.
	left := b.signOut(`{"id":"`+devices[3].ID+`"}`, http.StatusOK)
	if len(left) != 4 || len(b.closed) != 3 || slices.ContainsFunc(left, func(d accountDevice) bool { return d.Platform == "android" }) {
		t.Fatalf("after signing out the phone: closed %d, left %+v", len(b.closed), left)
	}
	// Asking again is not an error; what was asked for is already true.
	if again := b.signOut(`{"id":"`+devices[3].ID+`"}`, http.StatusOK); !reflect.DeepEqual(again, left) {
		t.Fatalf("a repeated sign-out changed the list: %+v", again)
	}
	// "Everywhere else" also ends what the list leaves out.
	left = b.signOut(`{"others":true}`, http.StatusOK)
	if len(left) != 1 || !left[0].Current {
		t.Fatalf("after signing out everywhere else: %+v", left)
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials WHERE account_id=$1::uuid`, account); n != 1 {
		t.Fatalf("%d credentials are left", n)
	}
	if !reflect.DeepEqual(b.list(), left) {
		t.Fatal("the answer and the next list differ")
	}
}

func TestSignOutDevicesEndsThatSessionAtOnce(t *testing.T) {
	b := newDeviceBench(t, "lost-phone@shop.af")
	phone := uuid.NewString()
	lost, err := b.svc.EmailSignIn(t.Context(), phone, "lost-phone@shop.af", goodPassword, SwitchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	stranger := signUp(t, b.svc, b.pool, "stranger@shop.af", uuid.NewString())
	// Warm the middleware's cached verdict of the phone.
	b.call(http.MethodGet, "/v1/account/devices", lost.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
	id := b.list()[1].ID

	// Not by another account, not with nonsense, and never the current one.
	b.call(http.MethodPost, "/v1/account/devices/sign-out", stranger.SessionJWT, `{"id":"`+id+`"}`, b.h.SignOutDevices, http.StatusOK)
	for _, body := range []string{``, `{}`, `{"id":"","others":false}`, `{"id":"` + id + `","others":true}`, `{"id":"` + strings.Repeat("a", 65) + `"}`} {
		b.signOut(body, http.StatusBadRequest)
	}
	own := b.svc.sessionHandle(b.login.AccountID, b.current, sessionOf(t, b.login).Epoch)
	b.signOut(`{"id":"`+own+`"}`, http.StatusConflict)
	b.signOut(`{"id":"`+phone+`"}`, http.StatusOK) // an install id is not a handle
	if len(b.closed) != 0 || len(b.list()) != 2 {
		t.Fatalf("a refused sign-out ended something: closed %v", b.closed)
	}

	// A later sign-in on that phone is another session: the old handle is void.
	again, err := b.svc.EmailSignIn(t.Context(), phone, "lost-phone@shop.af", goodPassword, SwitchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	b.auth.InvalidateInstall(phone)
	if left := b.signOut(`{"id":"`+id+`"}`, http.StatusOK); len(left) != 2 {
		t.Fatalf("an old page signed out a newer sign-in: %+v", left)
	}

	b.call(http.MethodGet, "/v1/account/devices", again.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
	if left := b.signOut(`{"id":"`+b.list()[1].ID+`"}`, http.StatusOK); len(left) != 1 {
		t.Fatalf("the phone is still listed: %+v", left)
	}
	if !slices.Equal(b.closed, []string{phone}) {
		t.Fatalf("closed live sockets of %v, want only the phone", b.closed)
	}
	b.call(http.MethodGet, "/v1/account/devices", again.SessionJWT, "", b.h.AccountDevices, http.StatusUnauthorized)
	// The phone keeps its link, exactly like an ordinary sign-out.
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM installs WHERE install_id=$1 AND account_id=$2::uuid`, phone, b.login.AccountID); n != 1 {
		t.Fatal("signing out unlinked the install")
	}
}

// Every web sign-in gets a new install id, so one browser used to add a new
// device each time.
func TestSigningInAgainReplacesTheSameBrowsersSession(t *testing.T) {
	const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36"
	const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"
	b := newDeviceBench(t, "browser@shop.af")
	laptop, iphone := strings.Repeat("c", 43), strings.Repeat("d", 43)
	web := func(email, browserID, agent string) GoogleSignInResult {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"install_id": uuid.NewString(), "platform": "web", "identifier": email,
			"password": goodPassword, "browser_id": browserID})
		req := httptest.NewRequest(http.MethodPost, "/v1/auth/email/signin", strings.NewReader(string(body)))
		req.Header.Set("User-Agent", agent)
		w := httptest.NewRecorder()
		b.h.EmailSignIn(w, req)
		var res GoogleSignInResult
		if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil || w.Code != http.StatusOK || strings.Contains(w.Body.String(), "replaced") {
			t.Fatalf("web sign-in: %d %s", w.Code, w.Body.String())
		}
		return res
	}
	names := func() []string {
		t.Helper()
		var out []string
		for _, d := range b.list() {
			out = append(out, d.Platform+" "+d.Browser+" "+d.System)
		}
		slices.Sort(out)
		return out
	}
	first := web("browser@shop.af", laptop, chrome)
	b.call(http.MethodGet, "/v1/account/devices", first.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
	web("browser@shop.af", iphone, safari)
	second := web("browser@shop.af", laptop, chrome)
	if got := names(); !slices.Equal(got, []string{"unknown  ", "web chrome windows", "web safari iphone"}) {
		t.Fatalf("two browsers and a phone are listed as %v", got)
	}
	b.call(http.MethodGet, "/v1/account/devices", first.SessionJWT, "", b.h.AccountDevices, http.StatusUnauthorized)
	b.call(http.MethodGet, "/v1/account/devices", second.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
	if !slices.Equal(b.closed, []string{sessionOf(t, first).InstallID}) {
		t.Fatalf("closed %v", b.closed)
	}

	// Another account in the same browser is another person: nothing is ended.
	signUp(t, b.svc, b.pool, "neighbour@shop.af", uuid.NewString())
	web("neighbour@shop.af", laptop, chrome)
	b.call(http.MethodGet, "/v1/account/devices", second.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
	if n := dbCount(t, b.pool, `SELECT COUNT(DISTINCT browser_key) FROM installs WHERE browser_key IS NOT NULL`); n != 3 {
		t.Fatalf("%d browser keys, want one per browser and account", n)
	}

	// A session from before this release takes the browser's number with its
	// next heartbeat, so the sign-in after that replaces it.
	old := uuid.NewString()
	legacy, err := b.svc.EmailSignIn(t.Context(), old, "browser@shop.af", goodPassword, SwitchOptions{Platform: "web"})
	if err != nil {
		t.Fatal(err)
	}
	tablet := strings.Repeat("e", 43)
	req := httptest.NewRequest(http.MethodPost, "/v1/account/web-activity", strings.NewReader(`{"locale":"fa","browser_id":"`+tablet+`"}`))
	req.Header.Set("User-Agent", strings.ReplaceAll(safari, "iPhone; CPU iPhone", "iPad; CPU"))
	req.Header.Set("Authorization", "Bearer "+legacy.SessionJWT)
	w := httptest.NewRecorder()
	b.auth.Middleware()(http.HandlerFunc(b.h.WebActivity)).ServeHTTP(w, req)
	if w.Code != http.StatusNoContent {
		t.Fatalf("heartbeat: %d %s", w.Code, w.Body.String())
	}
	if got := names(); !slices.Contains(got, "web safari ipad") {
		t.Fatalf("the heartbeat did not name the browser: %v", got)
	}
	web("browser@shop.af", tablet, safari)
	b.call(http.MethodGet, "/v1/account/devices", legacy.SessionJWT, "", b.h.AccountDevices, http.StatusUnauthorized)

	// A phone never becomes a browser because a request says so.
	b.run(`UPDATE installs SET platform='android',app_version='3.1.1' WHERE install_id=$1`, b.current)
	if _, err := b.svc.EmailSignIn(t.Context(), b.current, "browser@shop.af", goodPassword,
		SwitchOptions{Platform: "web", BrowserID: laptop, UserAgent: chrome}); err != nil {
		t.Fatal(err)
	}
	if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM installs WHERE install_id=$1 AND platform='android' AND browser IS NULL AND browser_key IS NULL`, b.current); n != 1 {
		t.Fatal("a phone was named as a browser")
	}
	b.auth.InvalidateInstall(sessionOf(t, second).InstallID)
	b.call(http.MethodGet, "/v1/account/devices", second.SessionJWT, "", b.h.AccountDevices, http.StatusOK)
}

func TestSessionEndMovesWithEveryRenewal(t *testing.T) {
	b := newDeviceBench(t, "renewal@shop.af")
	ctx, claims := t.Context(), sessionOf(t, b.login)
	moves := func(what string, renew func() error) {
		t.Helper()
		b.run(`UPDATE auth_credentials SET expires_at=NOW()+INTERVAL '1 day' WHERE install_id=$1`, b.current)
		if err := renew(); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		var at time.Time
		if err := b.pool.QueryRow(ctx, `SELECT expires_at FROM auth_credentials WHERE install_id=$1`, b.current).Scan(&at); err != nil {
			t.Fatal(err)
		}
		if left := time.Until(at); left < SessionLifetime-time.Minute || left > SessionLifetime {
			t.Fatalf("after %s the session ends in %s", what, left)
		}
	}
	moves("a refresh", func() error {
		_, err := b.svc.IssueRefreshJWT(ctx, claims)
		return err
	})
	moves("a password change", func() error {
		_, err := b.svc.ChangePassword(ctx, claims, goodPassword, otherPassword, "en")
		return err
	})
	moves("a sign-in", func() error {
		_, err := b.svc.EmailSignIn(ctx, b.current, "renewal@shop.af", otherPassword, SwitchOptions{})
		return err
	})
	// The first token now belongs to an earlier session, which stays ended.
	if _, err := b.svc.IssueRefreshJWT(ctx, claims); !errors.Is(err, ErrSessionRevoked) {
		t.Fatalf("a replaced session was renewed: %v", err)
	}
}

// Sessions from before the migration keep working and stay listed exactly as
// long as one of their tokens can still be valid.
func TestSessionEndOfExistingSessionsFollowsTheLastSignOfLife(t *testing.T) {
	b := newDeviceBench(t, "existing@shop.af")
	account, day := b.login.AccountID, 24*time.Hour
	used, left, signedIn := b.install(account, "web", "web", time.Now().Add(-29*day)), b.install(account, "web", "web", time.Now().Add(-31*day)),
		b.install(account, "android", "3.1.1", time.Now().Add(-90*day))
	b.link(used, account, "google", time.Now().Add(-200*day))
	b.link(left, account, "google", time.Now().Add(-200*day))
	b.link(signedIn, account, "google", time.Now().Add(-day)) // signed in, not checked in yet
	b.run(`DELETE FROM schema_migrations WHERE name='145_account_sessions.sql';
		ALTER TABLE auth_credentials DROP COLUMN expires_at;
		ALTER TABLE installs DROP COLUMN browser, DROP COLUMN system, DROP COLUMN device_model, DROP COLUMN browser_key;`)
	if err := db.Migrate(t.Context(), b.pool); err != nil {
		t.Fatal(err)
	}
	b.pool.Reset() // the connections remember the old columns
	for id, want := range map[string]bool{b.current: true, used: true, left: false, signedIn: true} {
		if live := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials WHERE install_id=$1 AND expires_at>NOW()`, id) == 1; live != want {
			t.Errorf("session %s: listed=%v, want %v", id, live, want)
		}
	}
	if devices := b.list(); len(devices) != 3 {
		t.Fatalf("listed: %+v", devices)
	}
}

func TestAccountDevicesRejectsStaleSessions(t *testing.T) {
	b := newDeviceBench(t, "old-device@shop.af")
	claims := sessionOf(t, b.login)
	other := seedGoogleAccount(t, b.pool, "other-device@shop.af", "other-device")
	second := b.install(claims.AccountID, "ios", "3.0.1", time.Now())
	b.link(second, claims.AccountID, "email", time.Now())
	check := func(t *testing.T, token string, status int) {
		t.Helper()
		b.call(http.MethodGet, "/v1/account/devices", token, "", b.h.AccountDevices, status)
	}
	check(t, "", http.StatusUnauthorized)
	check(t, b.login.SessionJWT, http.StatusOK) // warm the middleware's credential cache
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
				if _, err := b.pool.Exec(t.Context(), sql, args...); err != nil {
					t.Fatal(err)
				}
			}
			restore := claims.AccountID
			if tc.name == "subject" {
				restore = claims.ProviderSub
			}
			exec(tc.change, other)
			check(t, b.login.SessionJWT, http.StatusUnauthorized)
			// A session that has ended cannot end the others either.
			b.call(http.MethodPost, "/v1/account/devices/sign-out", b.login.SessionJWT, `{"others":true}`, b.h.SignOutDevices, http.StatusUnauthorized)
			if n := dbCount(t, b.pool, `SELECT COUNT(*) FROM auth_credentials WHERE install_id=$1`, second); n != 1 {
				t.Fatal("an ended session signed another device out")
			}
			exec(tc.restore, restore)
			check(t, b.login.SessionJWT, http.StatusOK)
		})
	}
}
