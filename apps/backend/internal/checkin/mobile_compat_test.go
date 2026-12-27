package checkin

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/testutil"
)

func mobileCheckIn(t *testing.T, handler http.HandlerFunc, req Request) Response {
	t.Helper()
	payload, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/v1/check-in", bytes.NewReader(payload))
	w := httptest.NewRecorder()
	handler(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("check-in got %d: %s", w.Code, w.Body.String())
	}
	var resp Response
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestMobileCheckInMissingSessionHint(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	const secret = "check-in-test-only-0123456789abcdef"
	authSvc := auth.NewService(pool, "", secret)
	h := NewHandler(NewService(pool, "", nil), authSvc)
	handle := auth.NewSessionAuthenticator(authSvc, secret).OptionalMiddleware()(http.HandlerFunc(h.CheckIn))
	account, install := seedCheckInAccount(t, pool), uuid.NewString()
	digest, kind, onboarded := strings.Repeat("a", 64), "android_id", true
	req := Request{InstallID: install, Platform: "android", AppVersion: "3.1.1", AppLocale: "fa",
		HasOnboarded: &onboarded, DeviceIDHash: &digest, DeviceIDKind: &kind}
	noHint := func(why string, r Response) {
		t.Helper()
		if r.Announcement != nil && *r.Announcement != (Announcement{}) {
			t.Errorf("%s: unexpected notice %+v", why, r.Announcement)
		}
	}
	check := func(req Request) Response {
		t.Helper()
		r := mobileCheckIn(t, handle.ServeHTTP, req)
		if r.SessionJWTRefresh != nil {
			t.Fatal("anonymous check-in received a session")
		}
		return r
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	noHint("local only", check(req))
	exec("UPDATE installs SET account_id=$2 WHERE install_id=$1", install, account)
	noHint("signed out", check(req))
	exec(`INSERT INTO auth_credentials(install_id,provider,provider_sub,account_id,last_used_at,expires_at)
		VALUES ($1,'google','test-user',$2,now()-interval '90 days',now()-interval '60 days')`, install, account)
	for _, lang := range []struct{ locale, word string }{{"fa", "حساب"}, {"ps", "حساب"}, {"en", "account"}} {
		req.AppLocale = lang.locale
		a := check(req).Announcement
		if a == nil || a.ID != -1 || a.Title == "" || !strings.Contains(a.Body, lang.word) ||
			a.CTAURL != nil || a.CTALabel != nil || strings.Contains(a.Body, account) {
			t.Errorf("%s: missing or unsafe sign-in hint %+v", lang.locale, a)
		}
	}
	other := req
	otherDigest := strings.Repeat("b", 64)
	other.DeviceIDHash = &otherDigest
	noHint("different phone", check(other))
	other.DeviceIDHash = nil
	noHint("no device estimate", check(other))
	other = req
	other.HasOnboarded = nil
	noHint("setup", check(other))
	other = req
	other.AppVersion = "3.3.0"
	noHint("future version", check(other))

	exec("UPDATE auth_credentials SET revoked_at=now() WHERE install_id=$1", install)
	if a := check(req).Announcement; a == nil || *a != (Announcement{}) {
		t.Errorf("revocation must withdraw any previous hint, got %+v", a)
	}
	exec("UPDATE auth_credentials SET revoked_at=NULL, last_used_at=now(), expires_at=now()+interval '30 days' WHERE install_id=$1", install)
	noHint("check-in racing sign-in", check(req))
	exec("UPDATE auth_credentials SET last_used_at=now()-interval '90 days' WHERE install_id=$1", install)
	exec("UPDATE accounts SET disabled_at=now() WHERE id=$1", account)
	noHint("disabled", check(req))
	exec("UPDATE accounts SET disabled_at=NULL, pending_delete_at=now() WHERE id=$1", account)
	noHint("pending deletion", check(req))
	exec("UPDATE accounts SET pending_delete_at=NULL WHERE id=$1", account)
	exec("UPDATE installs SET device_id_hash=NULL, device_id_kind=NULL WHERE install_id=$1", install)
	noHint("no previous device estimate", check(req))
	if a := check(req).Announcement; a == nil || a.ID != -1 {
		t.Error("a surviving credential row does not mean this phone still holds a token")
	}
	token, err := auth.SignSession(secret, account, install, "google", "test-user")
	if err != nil {
		t.Fatal(err)
	}
	withToken := func(value string) Response {
		return mobileCheckIn(t, func(w http.ResponseWriter, r *http.Request) {
			r.Header.Set("Authorization", "Bearer "+value)
			handle.ServeHTTP(w, r)
		}, req)
	}
	noHint("unverified bearer", withToken("invalid"))
	if a := withToken(token).Announcement; a == nil || *a != (Announcement{}) {
		t.Errorf("a restored session must explicitly clear the cached hint, got %+v", a)
	}
	exec("INSERT INTO announcements (title,body) VALUES ('Notice','Details')")
	for _, r := range []Response{check(req), withToken(token)} {
		if a := r.Announcement; a == nil || a.ID <= 0 || a.Title != "Notice" {
			t.Errorf("did not preserve the active announcement: %+v", a)
		}
	}
	exec("DELETE FROM announcements")
	exec("INSERT INTO app_releases (platform,version,min_supported_version) VALUES ('android','3.3.0','3.2.0')")
	if r := check(req); !r.ForceUpdate || r.Update == nil || r.Update.Version != "3.3.0" || r.Announcement != nil {
		t.Errorf("minimum supported release must take priority, got %+v", r)
	}
}

func TestMobileCheckInWithdrawsObsoleteUpdate(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	handler := NewHandler(NewService(pool, "", nil), nil).CheckIn
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO app_releases (platform,version,min_supported_version,play_store_url,release_notes)
		VALUES ('android','1.0.2','0.9.0','https://play.google.com/store','July')`); err != nil {
		t.Fatal(err)
	}
	check := func(platform, version string) Response {
		return mobileCheckIn(t, handler, Request{InstallID: uuid.NewString(), AppVersion: version, Platform: platform})
	}
	for _, tc := range []struct{ platform, installed string }{
		{"android", "3.1.1"}, {"android", "1.0.2"}, {"android", "2.3.6"},
		{"ios", "3.0.1"}, // no release configured
	} {
		r := check(tc.platform, tc.installed)
		// Store builds only write latest_known_version inside if (resp.update).
		// A null update leaves an old banner on Home forever.
		if r.ForceUpdate || r.Update == nil || *r.Update != (UpdateInfo{}) || r.LatestVersion != tc.installed {
			t.Errorf("%s %s did not clear the old offer: latest=%q update=%+v force=%t", tc.platform, tc.installed, r.LatestVersion, r.Update, r.ForceUpdate)
		}
	}
	for _, tc := range []struct{ platform, installed string }{
		{"web", "3.1.1"}, {"ios", "web"}, {"ios", "3.10.0"}, {"android", "3.1.1-beta"},
	} {
		if r := check(tc.platform, tc.installed); r.Update != nil {
			t.Errorf("unexpected compatibility response for %s %s: %+v", tc.platform, tc.installed, r.Update)
		}
	}
	for _, installed := range []string{"0.8.0", "1.0.1"} {
		r := check("android", installed)
		if r.ForceUpdate != (installed == "0.8.0") || r.LatestVersion != "1.0.2" || r.Update == nil ||
			r.Update.Version != "1.0.2" || r.Update.ReleaseNotes == nil || *r.Update.ReleaseNotes != "July" ||
			r.Update.PlayStoreURL == nil || *r.Update.PlayStoreURL != "https://play.google.com/store" {
			t.Errorf("lost a real update for %s: %+v", installed, r)
		}
	}
}
