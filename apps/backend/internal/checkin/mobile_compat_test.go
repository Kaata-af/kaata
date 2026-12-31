package checkin

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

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
			a.CTAURL == nil || *a.CTAURL != "kaata://sign-in" || a.CTALabel == nil || strings.Contains(a.Body, account) {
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

func TestSignedOutHomeAd(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, "", nil), nil)
	account := seedCheckInAccount(t, pool)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	const destination = "https://wa.me/123456789?text=Test"
	image := "/v1/sponsor-images/" + strings.Repeat("b", 64)
	locales := map[string]any{}
	for lang, creative := range studyAds {
		// Saving the placement assigns IDs in the database. Seed the
		// published creative identities with a fictional test destination.
		exec(`INSERT INTO sponsor_banner_ads(tracking_id,locale,image_url,destination_url,active)
			VALUES($1,$2,$3,$4,false)`, creative.trackingID, lang, image, destination)
		locales[lang] = map[string]any{"button_label": "", "slides": []any{map[string]any{
			"image_url": image, "destination_url": destination,
		}}}
	}
	settings, err := json.Marshal(locales)
	if err != nil {
		t.Fatal(err)
	}
	exec("UPDATE sponsor_placement SET banner_enabled=true,banner_requirements_enabled=false,locale_settings=$1", settings)
	digest, kind, onboarded := strings.Repeat("c", 64), "android_id", true
	req := Request{InstallID: uuid.NewString(), Platform: "android", AppVersion: "3.1.1", AppLocale: "en",
		HasOnboarded: &onboarded, DeviceIDHash: &digest, DeviceIDKind: &kind}
	check := func(why string, id int) *Announcement {
		t.Helper()
		r := mobileCheckIn(t, h.CheckIn, req)
		a := r.Announcement
		if r.SessionJWTRefresh != nil || a == nil || a.ID != id {
			t.Fatalf("%s: expected %d, got %+v", why, id, a)
		}
		switch id {
		case 0:
			if *a != (Announcement{}) {
				t.Fatalf("%s: failed to clear stale notice: %+v", why, a)
			}
		case -1:
			if a.CTAURL == nil || *a.CTAURL != "kaata://sign-in" {
				t.Fatal("recovery must replace a cached ad button")
			}
		case -2:
			creative := studyAds[req.AppLocale]
			if a.Title != creative.title || a.Body != creative.body || a.CTALabel == nil || *a.CTALabel != "WhatsApp" ||
				a.CTAURL == nil || *a.CTAURL != destination || strings.Contains(a.Body, account) {
				t.Fatalf("%s: wrong text, language or destination %+v", why, a)
			}
		}
		return a
	}
	for _, platform := range []string{"android", "ios"} {
		req.Platform, req.InstallID = platform, uuid.NewString()
		if platform == "ios" {
			kind = "ios_idfv"
		}
		check("new Ninja install", 0)
		check("returning Ninja already has the image", 0)
		exec("UPDATE installs SET account_id=$2 WHERE install_id=$1", req.InstallID, account)
		for _, version := range []string{"3.0.0", "3.0.1", "3.1.0", "3.1.1"} {
			req.AppVersion = version
			for _, lang := range []string{"en", "fa", "ps"} {
				req.AppLocale = lang
				check("linked phone without credentials", -2)
			}
		}
	}
	for _, version := range []string{"2.3.6", "3.2.0"} {
		req.AppVersion = version
		check("native banner, no duplicate", 0)
	}
	req.AppVersion, req.AppLocale = "3.1.1", "en"
	other := strings.Repeat("e", 64)
	req.DeviceIDHash = &other
	check("different device", 0)
	req.DeviceIDHash = &digest
	exec("UPDATE sponsor_placement SET banner_enabled=false")
	check("paused campaign", 0)
	exec("UPDATE sponsor_placement SET banner_enabled=true,banner_requirements_enabled=true,banner_min_days=10")
	check("eligibility rules", 0)
	exec("UPDATE sponsor_placement SET banner_requirements_enabled=false")
	exec("INSERT INTO sponsor_account_ads(account_id,mode) VALUES($1,'off')", account)
	check("operator opted out", 0)
	exec("UPDATE sponsor_account_ads SET mode='selected',tracking_ids=ARRAY[$1::text]", studyAds["en"].trackingID)
	check("account-specific ads need authentication", 0)
	exec("DELETE FROM sponsor_account_ads")
	exec("INSERT INTO kaata_store_customers(account_id,store,valid_until) VALUES ($1,'app_store',now()+interval '1 day')", account)
	check("Gold", 0)
	exec("DELETE FROM kaata_store_customers")
	exec(`UPDATE sponsor_placement SET locale_settings=jsonb_set(locale_settings,'{en,slides,0,destination_url}','"https://wa.me/234567890"')`)
	check("different campaign", 0)
	exec(`UPDATE sponsor_placement SET locale_settings=jsonb_set($1::jsonb,'{en,slides,0,selected_only}','true')`, settings)
	check("private creative", 0)
	exec(`UPDATE sponsor_placement SET locale_settings=jsonb_set($1::jsonb,'{en,slides,0,destination_url}','"https://wa.me.example.org/123"')`, settings)
	check("unrelated link", 0)
	exec("UPDATE sponsor_placement SET locale_settings=$1", settings)
	check("active again", -2)
	exec(`INSERT INTO auth_credentials(install_id,provider,provider_sub,account_id,last_used_at,expires_at)
		VALUES ($1,'apple','test',$2,now()-interval '40 days',now()-interval '10 days')`, req.InstallID, account)
	check("lost session gets recovery first", -1)
	check("rapid foreground does not hide recovery", -1)
	h.recoverySince.Add(req.InstallID, time.Now().Add(-2*time.Hour))
	check("later check-in while signed out", -2)
	exec("INSERT INTO announcements(title,body) VALUES ('Kaata notice','Details')")
	a := mobileCheckIn(t, h.CheckIn, req).Announcement
	if a == nil || a.ID <= 0 || a.Title != "Kaata notice" || a.CTAURL == nil || *a.CTAURL != "https://kaata.af" ||
		a.CTALabel == nil || *a.CTALabel != "Kaata" {
		t.Fatalf("an ordinary notice inherited an ad button: %+v", a)
	}
	exec("UPDATE announcements SET cta_url='https://kaata.af/app',cta_label='Read'")
	a = mobileCheckIn(t, h.CheckIn, req).Announcement
	if a == nil || a.CTAURL == nil || *a.CTAURL != "https://kaata.af/app" || a.CTALabel == nil || *a.CTALabel != "Read" {
		t.Fatal("ordinary announcement lost its button")
	}
	exec("DELETE FROM announcements")
	resp := Response{}
	h.applyMobileNotice(t.Context(), req, &resp, clearNotice)
	if resp.Announcement == nil || *resp.Announcement != (Announcement{}) || h.recoverySince.Contains(req.InstallID) {
		t.Fatal("sign-in did not withdraw the ad and reset the recovery window")
	}
	check("a subsequent loss gets its own warning", -1)
	exec("DELETE FROM auth_credentials")
	check("explicit sign-out has no warning", -2)
	exec("INSERT INTO app_releases(platform,version,min_supported_version) VALUES ('ios','3.2.0','3.0.0')")
	check("update wins", 0)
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

// The app translates the alert's title and button. Its line of text comes from
// the release row, in the language Kaata runs in on that phone.
func TestUpdateTextFollowsTheAppLanguage(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	handler := NewHandler(NewService(pool, "", nil), nil).CheckIn
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO app_releases (platform,version,min_supported_version,play_store_url,release_notes,release_notes_fa,release_notes_ps)
		VALUES ('android','3.3.7','0.1.0','https://play.google.com/store','English','دری','پښتو'),
		       ('ios','3.3.7','0.1.0','https://apps.apple.com','English','',NULL)`); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ platform, version, locale, want string }{
		{"android", "3.3.6", "fa", "دری"},
		{"android", "3.1.1", "ps", "پښتو"},
		{"android", "2.3.6", "en", "English"},
		{"android", "1.0.9", "", "English"},   // older phones don't say which language they use
		{"android", "3.3.6", "de", "English"}, // not a language of the app
		{"ios", "3.0.1", "fa", "English"},     // empty and missing translations fall back
		{"ios", "3.0.1", "ps", "English"},
	} {
		r := mobileCheckIn(t, handler, Request{InstallID: uuid.NewString(), AppVersion: tc.version, Platform: tc.platform, AppLocale: tc.locale})
		if r.ForceUpdate || r.Update == nil || r.Update.Version != "3.3.7" || r.Update.ReleaseNotes == nil || *r.Update.ReleaseNotes != tc.want {
			t.Errorf("%s %s in %q: got %+v force=%t, want %q", tc.platform, tc.version, tc.locale, r.Update, r.ForceUpdate, tc.want)
		}
	}
	if r := mobileCheckIn(t, handler, Request{InstallID: uuid.NewString(), AppVersion: "3.3.7", Platform: "android", AppLocale: "fa"}); r.Update != nil {
		t.Errorf("a phone on the newest version still gets the alert: %+v", r.Update)
	}
}
