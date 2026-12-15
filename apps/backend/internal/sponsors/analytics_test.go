package sponsors

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestSponsorBannerAnalytics(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	const reportPath = "/v1/admin/sponsor-analytics"
	router := chi.NewRouter()
	router.Post("/v1/sponsor-events", h.RecordSponsorEvents)
	router.Get("/v1/sponsor-placement", h.SponsorPlacement)
	router.With(httpx.AdminKeyMiddleware("secret")).Get(reportPath, h.AdminSponsorAnalytics)
	request := func(method, path, body string, admin bool, want int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if admin {
			req.Header.Set("Authorization", "Bearer secret")
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("%s %s returned %d, want %d: %s", method, path, res.Code, want, res.Body)
		}
		return res.Body.Bytes()
	}
	report := func(suffix string) sponsorAnalytics {
		t.Helper()
		body := request("GET", reportPath+suffix, "", true, 200)
		var got sponsorAnalytics
		if err := json.Unmarshal(body, &got); err != nil || got.Ads == nil || len(got.Daily) != got.Days ||
			bytes.Contains(body, []byte("viewer_id")) || bytes.Contains(body, []byte("viewer_hash")) {
			t.Fatalf("invalid dashboard response: %s (%v)", body, err)
		}
		return got
	}
	request("GET", reportPath, "", false, 401)
	request("GET", reportPath+"?days=5", "", true, 400)
	if got := report(""); got.Days != 30 || len(got.Ads) != 0 || got.Totals != (sponsorCounts{}) {
		t.Fatalf("expected empty default report, got %+v", got)
	}
	save := func(enabled bool, en, fa []placementSlide) {
		t.Helper()
		placements := map[string]localizedPlacement{
			"en": {Slides: en}, "fa": {Slides: fa}, "ps": {Slides: []placementSlide{}},
		}
		if _, err := pool.Exec(t.Context(), `UPDATE sponsor_placement SET banner_enabled=$1, locale_settings=$2`, enabled, placements); err != nil {
			t.Fatal(err)
		}
	}
	slides := func(locale string) []placementSlide {
		t.Helper()
		body := request("GET", "/v1/sponsor-placement?eligibility=1&locale="+locale, "", false, 200)
		var placement sponsorPlacement
		if err := json.Unmarshal(body, &placement); err != nil {
			t.Fatal(err)
		}
		return placement.Banner.Slides
	}
	first := placementSlide{ImageURL: sponsorImagePath + strings.Repeat("a", 64), DestinationURL: "https://example.org"}
	second := first
	second.DestinationURL += "/offer"
	save(true, []placementSlide{first, second}, []placementSlide{first})
	en1, en2, fa := slides("en")[0].TrackingID, slides("en")[1].TrackingID, slides("fa")[0].TrackingID
	if en1 == en2 || en1 == fa || !validImageDigest(en1) || !validImageDigest(en2) || !validImageDigest(fa) {
		t.Fatalf("bad tracking IDs for localized slides: %q, %q, %q", en1, en2, fa)
	}
	save(true, []placementSlide{second, first}, []placementSlide{first})
	if reordered := slides("en"); reordered[0].TrackingID != en2 || reordered[1].TrackingID != en1 {
		t.Fatal("moving a slide lost its tracking ID")
	}
	if got := report("?days=90"); got.Days != 90 || len(got.Ads) != 3 || got.Ads[0].TrackingID != en2 ||
		!got.Ads[0].Active || got.Ads[0].ImageURL != second.ImageURL || got.Ads[0].DestinationURL != second.DestinationURL {
		t.Fatalf("missing active slides without activity: %+v", got.Ads)
	}

	now := time.Now().UTC().Truncate(time.Millisecond)
	event := func(id, kind string, offset time.Duration) sponsorEvent {
		return sponsorEvent{uuid.New(), id, kind, now.Add(offset)}
	}
	send := func(viewer uuid.UUID, status int, events ...sponsorEvent) {
		t.Helper()
		body, err := json.Marshal(sponsorEventBatch{viewer, events})
		if err != nil {
			t.Fatal(err)
		}
		request("POST", "/v1/sponsor-events", string(body), false, status)
	}
	viewer := uuid.New()
	firstView := event(en1, "impression", 0)
	send(uuid.Nil, 400, firstView)
	send(viewer, 400)
	send(viewer, 400, make([]sponsorEvent, 51)...)
	send(viewer, 400, firstView, event(en1, "unrecognized", 0))
	send(viewer, 400, event("bad ID", "impression", 0))
	request("POST", "/v1/sponsor-events", `{"email":"unexpected"}`, false, 400)
	if got := report("?days=1"); got.Days != 1 || got.Totals != (sponsorCounts{}) {
		t.Fatal("invalid batch recorded events")
	}
	batch := []sponsorEvent{
		firstView, event(en1, "click", 0), event(en1, "impression", -24*time.Hour), event(en1, "click", -24*time.Hour),
		event(fa, "impression", 0), event(fa, "click", 0), event(en2, "impression", -8*24*time.Hour),
		event(en2, "click", time.Hour), event(strings.Repeat("f", 64), "impression", 0),
	}
	send(viewer, 204, batch...)
	send(viewer, 204, batch...)
	send(uuid.New(), 204, event(en1, "impression", 0))
	got := report("?days=7")
	if got.Totals != (sponsorCounts{Impressions: 4, Clicks: 3, UniqueViewers: 2, UniqueClickers: 1}) || got.Ads[0].sponsorCounts != (sponsorCounts{}) ||
		got.Ads[1].sponsorCounts != (sponsorCounts{Impressions: 3, Clicks: 2, UniqueViewers: 2, UniqueClickers: 1}) ||
		got.Ads[2].sponsorCounts != (sponsorCounts{Impressions: 1, Clicks: 1, UniqueViewers: 1, UniqueClickers: 1}) {
		t.Fatalf("incorrect counts across days, locales, viewers and retries: %+v", got)
	}
	// A queued click from before removal must still count. A never-published
	// slide or an expired placement must not receive new events.
	third := first
	third.ImageURL = sponsorImagePath + strings.Repeat("b", 64)
	third.TrackingID = en1
	save(false, []placementSlide{third}, []placementSlide{})
	paused := report("")
	if len(paused.Ads) != 3 || paused.Ads[0].Active || paused.Ads[0].TrackingID == en1 || paused.Ads[1].Active {
		t.Fatalf("incorrect paused or historical ads: %+v", paused.Ads)
	}
	if _, err := pool.Exec(t.Context(), `UPDATE sponsor_banner_ads SET stopped_at = NOW() - INTERVAL '1 day' WHERE tracking_id=$1`, fa); err != nil {
		t.Fatal(err)
	}
	send(viewer, 204, event(en1, "click", -time.Minute), event(fa, "click", 0), event(paused.Ads[0].TrackingID, "impression", 0))
	if after := report(""); after.Totals != (sponsorCounts{Impressions: 4, Clicks: 4, UniqueViewers: 2, UniqueClickers: 1}) {
		t.Fatalf("incorrect offline counts: %+v", after)
	}
	save(true, []placementSlide{first}, []placementSlide{})
	if slides("en")[0].TrackingID != en1 {
		t.Fatal("re-enabling a slide lost its historical identity")
	}
}

func TestSponsorAnalyticsKabulDays(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	_, err := pool.Exec(t.Context(), `
		WITH ad AS (
			INSERT INTO sponsor_banner_ads(locale, image_url, destination_url, active)
			VALUES ('en', 'image', 'url', FALSE) RETURNING id
		)
		INSERT INTO sponsor_banner_events(event_id, ad_id, viewer_hash, kind, occurred_at)
		SELECT gen_random_uuid(), ad.id, sha256('viewer'::bytea), 'impression', stamp
		FROM ad, unnest(ARRAY[
			'2026-10-31T19:29:59Z', '2026-10-31T19:30:00Z',
			'2026-11-06T19:29:59Z', '2026-11-06T19:30:00Z', '2026-11-06T19:30:01Z'
		]::timestamptz[]) stamp`)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 6, 19, 30, 0, 0, time.UTC)
	got, err := h.sponsorAnalytics(t.Context(), 7, now)
	if err != nil {
		t.Fatal(err)
	}
	if got.Daily[0].Date != "2026-11-01" || got.Daily[6].Date != "2026-11-07" ||
		got.Daily[0].Impressions != 1 || got.Daily[1].Impressions != 0 || got.Daily[5].Impressions != 1 ||
		got.Daily[6].Impressions != 1 || got.Totals != (sponsorCounts{Impressions: 3, UniqueViewers: 1}) || len(got.Ads) != 1 {
		t.Fatalf("incorrect Kabul dates or counts: %+v", got)
	}
}
