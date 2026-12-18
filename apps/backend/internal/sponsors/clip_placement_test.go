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
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestClipPlacementAndReporting(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	const admin = "/v1/admin/sponsor-placement"
	const public = "/v1/sponsor-placement"
	router := chi.NewRouter()
	router.Get(admin, h.AdminSponsorPlacement)
	router.Put(admin, h.SaveSponsorPlacement)
	router.Get(public, h.SponsorPlacement)
	_, readPlacement := registerSponsorViewer(t, h, router)
	router.Post("/v1/sponsor-events", h.RecordSponsorEvents)
	request := func(method, path string, data any, want int, into any) {
		t.Helper()
		body, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(method, path, bytes.NewReader(body)))
		if res.Code != want {
			t.Fatalf("%s %s: wanted %d, got %d %s", method, path, want, res.Code, res.Body)
		}
		if into != nil {
			if err := json.Unmarshal(res.Body.Bytes(), into); err != nil {
				t.Fatal(err)
			}
		}
	}
	image, clip := strings.Repeat("a", 64), strings.Repeat("b", 64)
	if _, err := pool.Exec(t.Context(), "INSERT INTO sponsor_images(digest,content_type,artwork) VALUES ($1,'image/png','x')", image); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), "INSERT INTO sponsor_videos(digest,byte_length) VALUES ($1,1)", clip); err != nil {
		t.Fatal(err)
	}
	var saved savedPlacement
	request("GET", admin, nil, 200, &saved)
	post := func(slide placementSlide, capable bool, status int) {
		t.Helper()
		saved.Banner.Enabled = true
		saved.Locales["en"].Slides = []placementSlide{slide}
		var result savedPlacement
		input := map[string]any{
			"locales": saved.Locales, "button": saved.Button, "banner": saved.Banner,
			"expected_updated_at": saved.UpdatedAt, "supports_video": capable,
		}
		request("PUT", admin, input, status, &result)
		if status == 200 {
			saved = result
		}
	}
	cover := placementSlide{ImageURL: sponsorImagePath + image, DestinationURL: "https://wa.me/123456789"}
	post(cover, false, 200)
	original := saved.Locales["en"].Slides[0]
	ad := cover
	for _, invalid := range []string{"https://elsewhere.test/movie.mp4", sponsorVideoPath + image + ".mp4", sponsorVideoPath + clip + ".mp4?x"} {
		ad.VideoURL = invalid
		post(ad, true, 400)
	}
	ad.VideoURL = sponsorVideoPath + clip + ".mp4"
	post(ad, true, 200)
	full := saved.Locales["en"].Slides[0]
	if original.TrackingID == full.TrackingID || full.VideoURL != ad.VideoURL || len(saved.Archived) != 1 || saved.Archived[0].placementSlide != original {
		t.Fatal("adding a video must preserve the previous ad separately")
	}
	post(cover, false, 409) // stale dashboards must not silently detach a clip
	var released sponsorPlacement
	request("GET", public+"?locale=en", nil, 200, &released)
	if !released.Banner.Enabled || len(released.Banner.Slides) != 1 ||
		released.Banner.Slides[0].VideoURL != "" || released.Banner.Slides[0].ImageURL != cover.ImageURL ||
		released.Banner.Slides[0].DestinationURL != cover.DestinationURL {
		t.Fatalf("released client must receive the cover and direct WhatsApp link: %+v", released)
	}
	for _, version := range []string{"", "&motion=1", "&video=1", "&motion=1&video=1"} {
		var p sponsorPlacement
		request("GET", public+"?eligibility=1"+version, nil, 200, &p)
		want := full
		if !strings.Contains(version, "video=1") {
			want.VideoURL = ""
		}
		if len(p.Banner.Slides) != 1 || p.Banner.Slides[0] != want {
			t.Fatalf("unexpected version %s: %+v", version, p)
		}
	}
	var noRules sponsorPlacement
	request("GET", public+"?video=1", nil, 200, &noRules)
	if noRules.Banner.Enabled || len(noRules.Banner.Slides) > 0 {
		t.Fatal("video support cannot bypass eligibility")
	}
	placement := readPlacement("en")
	if !placement.Banner.Enabled || len(placement.Banner.Slides) != 1 || placement.Banner.Slides[0] != full {
		t.Fatalf("expected the clip, cover and destination in the account placement: %+v", placement)
	}
	now := time.Now().UTC().Add(-time.Minute).Truncate(time.Millisecond)
	batch := sponsorEventBatch{ViewerID: uuid.New()}
	for _, kind := range []string{"impression", "video_play", "video_play", "video_complete", "click"} {
		batch.Events = append(batch.Events, sponsorEvent{uuid.New(), full.TrackingID, kind, now})
	}
	for range 2 {
		request("POST", "/v1/sponsor-events", batch, 204, nil)
	}
	post(cover, true, 200)
	if len(saved.Archived) != 1 || saved.Archived[0].placementSlide != full || saved.Locales["en"].Slides[0] != original {
		t.Fatal("video not retained in archive")
	}
	post(saved.Archived[0].placementSlide, true, 200)
	if saved.Locales["en"].Slides[0] != full {
		t.Fatal("restoring the video changed its tracking ID")
	}
	request("POST", "/v1/sponsor-events", sponsorEventBatch{uuid.New(), []sponsorEvent{
		{uuid.New(), full.TrackingID, "video_play", now},
		{uuid.New(), original.TrackingID, "video_play", now},
	}}, 204, nil)
	report, err := h.sponsorAnalytics(t.Context(), 1, now)
	if err != nil {
		t.Fatal(err)
	}
	want := sponsorCounts{Impressions: 1, Clicks: 1, UniqueViewers: 1, UniqueClickers: 1,
		VideoPlays: 3, UniqueVideoViewers: 2, VideoCompletions: 1}
	if report.Totals != want || report.Daily[0].sponsorCounts != want || len(report.Ads) != 1 ||
		report.Ads[0].VideoURL != full.VideoURL || report.Ads[0].sponsorCounts != want {
		t.Fatalf("video tracking must be distinct from link opens and idempotent: %+v", report)
	}
}
