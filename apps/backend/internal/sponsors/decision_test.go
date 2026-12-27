package sponsors

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestAdDecisions(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	h := NewHandler(pool)
	router := chi.NewRouter()
	account, read := registerSponsorViewer(t, h, router)
	const key = "ad-settings-admin"
	const guestPath = "/v1/guest/sponsor-placement"
	const placementPath = "/v1/admin/sponsor-placement"
	settingsPath := "/v1/admin/users/" + account + "/ads"
	router.Get("/v1/sponsor-placement", h.SponsorPlacement)
	router.Post(guestPath, h.GuestSponsorPlacement)
	router.Group(func(admin chi.Router) {
		admin.Use(httpx.AdminKeyMiddleware(key))
		admin.Get("/v1/admin/users/{account_id}/ads", h.AdminAccountAds)
		admin.Put("/v1/admin/users/{account_id}/ads", h.SaveAccountAds)
		admin.Get(placementPath, h.AdminSponsorPlacement)
		admin.Put(placementPath, h.SaveSponsorPlacement)
	})

	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	request := func(method, path, token string, input any, status int, target any) {
		t.Helper()
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.Code, status, res.Body)
		}
		if target != nil {
			if res.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("cacheable response on %s", path)
			}
			if err := json.Unmarshal(res.Body.Bytes(), target); err != nil {
				t.Fatal(err)
			}
		}
	}
	// Use the actual admin write path so stable IDs, archive metadata and
	// protection against old editors are exercised together.
	var placement savedPlacement
	request("GET", placementPath, key, nil, 200, &placement)
	digest := strings.Repeat("a", 64)
	exec(`INSERT INTO sponsor_images(digest, content_type, artwork) VALUES ($1,'image/png','x')`, digest)
	public := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.org/general"}
	restricted := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.org/selected", SelectedOnly: true}
	save := func(slides []placementSlide, supportsAudience bool, status int) {
		t.Helper()
		placement.Locales["en"].Slides = slides
		var next savedPlacement
		request("PUT", placementPath, key, map[string]any{
			"banner": placement.Banner, "button": placement.Button, "locales": placement.Locales,
			"legacy_enabled":      placement.LegacyEnabled,
			"expected_updated_at": placement.UpdatedAt, "supports_audience": supportsAudience,
		}, status, &next)
		if status == 200 {
			placement = next
		}
	}
	placement.Banner.Enabled = true
	placement.Locales["fa"].Slides = []placementSlide{public}
	save([]placementSlide{public, restricted}, true, 200)
	privateID := placement.Locales["en"].Slides[1].TrackingID
	publicID := placement.Locales["en"].Slides[0].TrackingID
	save([]placementSlide{public}, false, 409)

	assertDecision := func(got sponsorPlacement, button bool, ids ...string) {
		t.Helper()
		var actual []string
		for _, slide := range got.Banner.Slides {
			actual = append(actual, slide.TrackingID)
			if slide.SelectedOnly {
				t.Fatal("leaked admin settings")
			}
		}
		if got.Button.Enabled != button || got.Banner.Enabled != (len(ids) > 0) || got.Banner.Slides == nil || !slices.Equal(actual, ids) {
			t.Fatalf("want button=%v and banners=%v, got %+v", button, ids, got)
		}
	}
	assertDecision(read("en"), true, publicID)
	// Only general banners are eligible for the anonymous feed, even if a
	// caller supplies a known account ID. Retiring it leaves new apps alone.
	legacy := func(suffix string) sponsorPlacement {
		t.Helper()
		var got sponsorPlacement
		request("GET", "/v1/sponsor-placement"+suffix, "", nil, 200, &got)
		return got
	}
	assertDecision(legacy(""), true, publicID)
	assertDecision(legacy("?locale=en&eligibility=1&motion=1&video=1&account_id="+account), true, publicID)
	placement.LegacyEnabled = false
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(legacy(""), false)
	assertDecision(legacy("?locale=en&eligibility=1&motion=1&video=1"), false)
	assertDecision(read("en"), true, publicID)
	placement.LegacyEnabled = true
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(legacy(""), true, publicID)
	request("GET", accountPlacementPath+"?locale=en&account_id="+account, "", nil, 401, nil)
	request("GET", settingsPath, "", nil, 401, nil)
	request("PUT", settingsPath, "", nil, 401, nil)
	request("GET", "/v1/admin/users/not-an-account/ads", key, nil, 400, nil)
	request("GET", "/v1/admin/users/"+uuid.NewString()+"/ads", key, nil, 404, nil)
	var settings accountAds
	request("GET", settingsPath, key, nil, 200, &settings)
	if settings.Mode != "default" || settings.UpdatedAt != nil || settings.TrackingIDs == nil || settings.Pro {
		t.Fatalf("unexpected initial settings: %+v", settings)
	}
	set := func(mode string, status int, ids ...string) {
		t.Helper()
		var saved accountAds
		request("PUT", settingsPath, key, accountAdsInput{Mode: mode, TrackingIDs: ids, ExpectedUpdatedAt: settings.UpdatedAt}, status, &saved)
		if status == 200 {
			if saved.Mode != mode || !slices.Equal(saved.TrackingIDs, ids) || saved.UpdatedAt == nil ||
				(settings.UpdatedAt != nil && !saved.UpdatedAt.After(*settings.UpdatedAt)) {
				t.Fatalf("incorrect save: %+v", saved)
			}
			settings = saved
		}
	}
	set("unknown", 400)
	set("off", 400, publicID)
	set("selected", 400)
	set("selected", 400, "malformed")
	set("selected", 400, publicID, publicID)
	set("selected", 409, strings.Repeat("0", 64))
	set("selected", 200, privateID)
	request("PUT", settingsPath, key, accountAdsInput{Mode: "off"}, 409, nil)
	assertDecision(read("en"), true, privateID)
	assertDecision(read("fa"), true)
	// Another device on the same account follows the same choice. Neither
	// guest requests nor a forged query parameter can get the private ad.
	install := uuid.NewString()
	exec(`INSERT INTO installs(install_id,platform,has_onboarded,first_seen_at,usage_entries_created)
		VALUES($1,'android',true,NOW()-INTERVAL '4 days',5)`, install)
	exec(`INSERT INTO install_active_days(install_id,active_date,had_usage)
		SELECT $1, (NOW() AT TIME ZONE 'UTC')::date-n, n<>1 FROM unnest(ARRAY[0,1,366]) n`, install)
	guest := func() sponsorPlacement {
		t.Helper()
		var got sponsorPlacement
		request("POST", guestPath, "", map[string]string{"install_id": install, "locale": "en"}, 200, &got)
		return got
	}
	assertDecision(guest(), true)
	exec(`UPDATE install_active_days SET had_usage=true WHERE install_id=$1`, install)
	assertDecision(guest(), true, publicID)
	exec(`UPDATE installs SET usage_entries_created=4 WHERE install_id=$1`, install)
	assertDecision(guest(), true)
	exec(`UPDATE installs SET usage_entries_created=5,first_seen_at=NOW() WHERE install_id=$1`, install)
	assertDecision(guest(), true)
	exec(`UPDATE installs SET usage_entries_created=0 WHERE install_id=$1`, install)
	exec(`DELETE FROM install_active_days WHERE install_id=$1`, install)
	minimums := placement.Banner.Eligibility
	placement.Banner.Eligibility = bannerEligibility{MinTallies: 1}
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(guest(), true)
	placement.Banner.Eligibility = bannerEligibility{}
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(guest(), true, publicID)
	placement.Banner.Eligibility = minimums
	placement.Banner.RequirementsEnabled = false
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(guest(), true, publicID)
	placement.Banner.Enabled = false
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(guest(), true)
	placement.Banner.Enabled = true
	save([]placementSlide{public, restricted}, true, 200)
	exec(`UPDATE installs SET has_onboarded=false WHERE install_id=$1`, install)
	assertDecision(guest(), false)
	exec(`UPDATE installs SET has_onboarded=true WHERE install_id=$1`, install)
	request("POST", guestPath, "", map[string]string{"account_id": account, "install_id": install, "locale": "en"}, 400, nil)
	request("POST", guestPath, "bad-token", map[string]string{"install_id": install, "locale": "en"}, 400, nil)
	exec(`UPDATE installs SET account_id=$2 WHERE install_id=$1`, install, account)
	assertDecision(guest(), false)
	token, err := auth.SignSession("sponsor-placement-test-only", account, install, "google", account)
	if err != nil {
		t.Fatal(err)
	}
	secondPhone := func() sponsorPlacement {
		t.Helper()
		var got sponsorPlacement
		request("GET", accountPlacementPath+"?locale=en&account_id="+uuid.NewString(), token, nil, 200, &got)
		return got
	}
	assertDecision(secondPhone(), true, privateID)
	placement.Banner.RequirementsEnabled = true
	save([]placementSlide{public, restricted}, true, 200)
	if placement.Banner.Eligibility != minimums {
		t.Fatalf("switching requirements back on changed the thresholds: %+v", placement.Banner.Eligibility)
	}
	assertDecision(secondPhone(), true)
	placement.Banner.RequirementsEnabled = false
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(secondPhone(), true, privateID)
	// A paid grant overrides even an operator's selected-only placement.
	exec(`INSERT INTO kaata_store_customers(account_id,store,valid_until) VALUES ($1,'app_store',NOW()+INTERVAL '1 day')`, account)
	assertDecision(read("en"), false)
	assertDecision(secondPhone(), false)
	request("GET", settingsPath, key, nil, 200, &settings)
	if !settings.Pro || settings.Mode != "selected" {
		t.Fatalf("wrong Pro state: %+v", settings)
	}
	exec(`UPDATE kaata_store_customers SET valid_until=NOW() WHERE account_id=$1`, account)
	assertDecision(read("en"), true, privateID)
	exec(`INSERT INTO web_pro_manual_grants(id,account_id,granted_at,expires_at,reason)
		VALUES(gen_random_uuid(),$1,NOW(),NOW()+INTERVAL '1 day','test')`, account)
	assertDecision(secondPhone(), false)
	exec(`UPDATE web_pro_manual_grants SET revoked_at=NOW(),revoke_reason='test',revoke_operation_id=gen_random_uuid() WHERE account_id=$1`, account)
	save([]placementSlide{public}, true, 200)
	assertDecision(read("en"), true)
	if len(placement.Archived) != 1 || !placement.Archived[0].SelectedOnly {
		t.Fatal("archive lost the audience restriction")
	}
	set("selected", 409, privateID)
	save([]placementSlide{public, placement.Archived[0].placementSlide}, true, 200)
	assertDecision(read("en"), true, privateID)
	set("selected", 200, privateID, publicID)
	assertDecision(read("en"), true, publicID, privateID)
	placement.Banner.Enabled = false
	save([]placementSlide{public, restricted}, true, 200)
	assertDecision(read("en"), true)
	placement.Banner.Enabled = true
	save([]placementSlide{public, restricted}, true, 200)
	stale := settings.UpdatedAt
	set("off", 200)
	assertDecision(read("en"), false)
	assertDecision(secondPhone(), false)
	request("PUT", settingsPath, key, accountAdsInput{Mode: "default", ExpectedUpdatedAt: stale}, 409, nil)
	set("default", 200)
	assertDecision(read("en"), true, publicID)
	assertDecision(secondPhone(), true, publicID)

	// A phone that lost its session asks as a guest while its account link and
	// even its credential are still here. It sees the general banners only.
	exec(`INSERT INTO auth_credentials(install_id,provider,provider_sub,account_id,expires_at)
		VALUES($1,'google',$2,$3,NOW()+INTERVAL '20 days')`, install, account, account)
	assertDecision(guest(), true, publicID)
	set("selected", 200, privateID)
	assertDecision(guest(), false)
	set("off", 200)
	assertDecision(guest(), false)
	set("default", 200)
	assertDecision(guest(), true, publicID)
	exec(`UPDATE kaata_store_customers SET valid_until=NOW()+INTERVAL '1 day' WHERE account_id=$1`, account)
	assertDecision(guest(), false)
	exec(`UPDATE kaata_store_customers SET valid_until=NOW() WHERE account_id=$1`, account)
	exec(`UPDATE accounts SET pending_delete_at=NOW() WHERE id=$1`, account)
	assertDecision(guest(), false)
	exec(`UPDATE accounts SET pending_delete_at=NULL WHERE id=$1`, account)
	assertDecision(guest(), true, publicID)

	exec(`UPDATE installs SET account_id=NULL WHERE install_id=$1`, install)
	assertDecision(secondPhone(), false)
	assertDecision(guest(), false) // A credential without a linked account proves nothing.
}
