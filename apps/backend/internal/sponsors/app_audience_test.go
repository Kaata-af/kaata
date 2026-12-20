package sponsors

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestSelectSlidesForAppAudience(t *testing.T) {
	slides := []placementSlide{
		{TrackingID: "both"},
		{TrackingID: "older", AppAudience: legacyAppAudience},
		{TrackingID: "updated", AppAudience: modernAppAudience, VideoURL: "clip", HideAdIndicator: true},
		{TrackingID: "account", SelectedOnly: true},
		{TrackingID: "updated-account", AppAudience: modernAppAudience, SelectedOnly: true},
	}
	for _, tc := range []struct {
		name     string
		audience appAudience
		mode     string
		selected []string
		want     []string
	}{
		{"anonymous", legacyAppAudience, "default", nil, []string{"both", "older"}},
		{"updated defaults", modernAppAudience, "default", nil, []string{"both", "updated"}},
		{"updated selection", modernAppAudience, "selected", []string{"account", "older", "updated-account", "updated"}, []string{"updated", "account", "updated-account"}},
		{"outdated selection", modernAppAudience, "selected", []string{"older"}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var ids []string
			for _, slide := range selectSlides(slides, tc.audience, tc.mode, tc.selected) {
				ids = append(ids, slide.TrackingID)
				if slide.AppAudience != "" || slide.SelectedOnly {
					t.Fatalf("app feed leaked the slide's audience settings: %+v", slide)
				}
				if slide.TrackingID == "updated" && (slide.VideoURL != "clip" || !slide.HideAdIndicator) {
					t.Fatalf("app feed lost the clip or ad indicator preference: %+v", slide)
				}
			}
			if !slices.Equal(ids, tc.want) {
				t.Fatalf("want %v, got %v", tc.want, ids)
			}
		})
	}
}

func TestSponsorAppAudienceLifecycle(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	router := chi.NewRouter()
	account, readAccount := registerSponsorViewer(t, h, router)
	const (
		adminPath  = "/v1/admin/sponsor-placement"
		legacyPath = "/v1/sponsor-placement?locale=en"
		guestPath  = "/v1/guest/sponsor-placement"
		key        = "test-app-audience"
	)
	settingsPath := "/v1/admin/users/" + account + "/ads"
	router.Get("/v1/sponsor-placement", h.SponsorPlacement)
	router.Post(guestPath, h.GuestSponsorPlacement)
	router.Group(func(admin chi.Router) {
		admin.Use(httpx.AdminKeyMiddleware(key))
		admin.Get(adminPath, h.AdminSponsorPlacement)
		admin.Put(adminPath, h.SaveSponsorPlacement)
		admin.Put("/v1/admin/users/{account_id}/ads", h.SaveAccountAds)
	})
	request := func(method, path string, input any, status int, out any) {
		t.Helper()
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(body))
		if strings.HasPrefix(path, "/v1/admin/") {
			req.Header.Set("Authorization", "Bearer "+key)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.Code, status, res.Body)
		}
		if _, isAppFeed := out.(*sponsorPlacement); isAppFeed && strings.Contains(res.Body.String(), `"app_audience":`) {
			t.Fatalf("%s leaked admin-only app audience: %s", path, res.Body)
		}
		if out != nil {
			if err := json.Unmarshal(res.Body.Bytes(), out); err != nil {
				t.Fatal(err)
			}
		}
	}
	var placement savedPlacement
	request(http.MethodGet, adminPath, nil, http.StatusOK, &placement)
	if !placement.SupportsAppAudience {
		t.Fatal("admin GET did not advertise app audience support")
	}
	guest := uuid.NewString()
	digest := strings.Repeat("c", 64)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO sponsor_images(digest, content_type, artwork) VALUES ($1, 'image/png', 'x')`, digest)
	exec(`INSERT INTO installs(install_id, platform, has_onboarded, first_seen_at, usage_entries_created)
		VALUES ($1, 'android', true, NOW()-INTERVAL '4 days', 5)`, guest)
	exec(`INSERT INTO install_active_days(install_id, active_date, had_usage)
		SELECT $1, (NOW() AT TIME ZONE 'UTC')::date-n, true FROM generate_series(0, 1) n`, guest)

	save := func(supportsAppAudience bool, status int, slides ...placementSlide) {
		t.Helper()
		placement.Locales["en"].Slides = slides
		var next savedPlacement
		request(http.MethodPut, adminPath, map[string]any{
			"button": placement.Button, "banner": placement.Banner, "locales": placement.Locales,
			"legacy_enabled": placement.LegacyEnabled, "expected_updated_at": placement.UpdatedAt,
			"supports_app_audience": supportsAppAudience,
		}, status, &next)
		if status == http.StatusOK {
			if !next.SupportsAppAudience {
				t.Fatal("admin PUT did not advertise app audience support")
			}
			placement = next
		}
	}
	assertFeed := func(feed sponsorPlacement, want ...string) {
		t.Helper()
		var ids []string
		for _, slide := range feed.Banner.Slides {
			ids = append(ids, slide.TrackingID)
		}
		if !slices.Equal(ids, want) || feed.Banner.Slides == nil {
			t.Fatalf("want banners %v, got %+v", want, feed)
		}
	}
	legacyFeed := func() sponsorPlacement {
		t.Helper()
		var feed sponsorPlacement
		request(http.MethodGet, legacyPath, nil, http.StatusOK, &feed)
		return feed
	}
	guestFeed := func() sponsorPlacement {
		t.Helper()
		var feed sponsorPlacement
		request(http.MethodPost, guestPath, map[string]string{"locale": "en", "install_id": guest}, http.StatusOK, &feed)
		return feed
	}
	older := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.test/older"}
	updated := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.test/updated"}
	both := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.test/both", AppAudience: "all"}
	placement.Banner.Enabled = true
	save(false, http.StatusOK, older, updated, both)
	saved := placement.Locales["en"].Slides
	olderID, updatedID, bothID := saved[0].TrackingID, saved[1].TrackingID, saved[2].TrackingID
	if saved[2].AppAudience != "" {
		t.Fatal("explicit all was not normalized to the backwards-compatible default")
	}
	assertFeed(legacyFeed(), olderID, updatedID, bothID)
	assertFeed(guestFeed(), olderID, updatedID, bothID)
	assertFeed(readAccount("en"), olderID, updatedID, bothID)

	older.AppAudience = legacyAppAudience
	updated.AppAudience = modernAppAudience
	bad := older
	bad.AppAudience = "3.0.0"
	save(true, http.StatusBadRequest, bad, updated, both)
	bad = older
	bad.SelectedOnly = true
	save(true, http.StatusBadRequest, bad, updated, both)
	bad = older
	bad.AppAudience = modernAppAudience
	save(true, http.StatusBadRequest, older, bad, updated, both)
	save(true, http.StatusOK, older, updated, both)
	request(http.MethodGet, adminPath, nil, http.StatusOK, &placement)
	if saved := placement.Locales["en"].Slides; saved[0].AppAudience != legacyAppAudience || saved[1].AppAudience != modernAppAudience {
		t.Fatalf("admin reload lost app audiences: %+v", saved)
	}
	save(false, http.StatusConflict, older, both)
	assertFeed(legacyFeed(), olderID, bothID)
	assertFeed(guestFeed(), updatedID, bothID)
	assertFeed(readAccount("en"), updatedID, bothID)

	request(http.MethodPut, settingsPath, accountAdsInput{Mode: "selected", TrackingIDs: []string{olderID}}, http.StatusConflict, nil)
	request(http.MethodPut, settingsPath, accountAdsInput{Mode: "selected", TrackingIDs: []string{updatedID}}, http.StatusOK, nil)
	assertFeed(readAccount("en"), updatedID)
	updated.AppAudience = legacyAppAudience
	save(true, http.StatusOK, older, updated, both)
	assertFeed(readAccount("en"))
	assertFeed(guestFeed(), bothID)
	assertFeed(legacyFeed(), olderID, updatedID, bothID)
	updated.AppAudience = modernAppAudience
	save(true, http.StatusOK, older, updated, both)
	assertFeed(readAccount("en"), updatedID)

	older.AppAudience = ""
	save(true, http.StatusOK, older, both)
	if len(placement.Archived) != 1 || placement.Archived[0].AppAudience != modernAppAudience || placement.Archived[0].TrackingID != updatedID {
		t.Fatalf("archive lost the app audience or tracking ID: %+v", placement.Archived)
	}
	archived := placement.Archived[0].placementSlide
	save(false, http.StatusConflict, older, both, archived)
	save(true, http.StatusOK, older, both, archived)
	assertFeed(readAccount("en"), updatedID)
	assertFeed(guestFeed(), olderID, bothID, updatedID)
	assertFeed(legacyFeed(), olderID, bothID)

	save(true, http.StatusOK, archived)
	legacy := legacyFeed()
	assertFeed(legacy)
	if legacy.Banner.Enabled || !legacy.Button.Enabled {
		t.Fatalf("filtering the last legacy slide must hide only the banner: %+v", legacy)
	}
	assertFeed(guestFeed(), updatedID)
	placement.LegacyEnabled = false
	save(true, http.StatusOK, older, archived)
	legacy = legacyFeed()
	assertFeed(legacy)
	if legacy.Button.Enabled || legacy.Banner.Enabled {
		t.Fatalf("the legacy switch must still turn off anonymous placement: %+v", legacy)
	}
	assertFeed(guestFeed(), olderID, updatedID)
}
