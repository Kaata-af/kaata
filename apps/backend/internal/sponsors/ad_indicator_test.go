package sponsors

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestSponsorAdIndicatorWireDefault(t *testing.T) {
	var slide placementSlide
	for _, data := range []string{`{}`, `{"hide_ad_indicator":false}`} {
		if err := json.Unmarshal([]byte(data), &slide); err != nil || slide.HideAdIndicator {
			t.Fatalf("existing or explicit default must display the indicator: %s (%v)", data, err)
		}
		encoded, err := json.Marshal(slide)
		if err != nil || bytes.Contains(encoded, []byte(`"hide_ad_indicator"`)) {
			t.Fatalf("default must retain the existing wire format: %s (%v)", encoded, err)
		}
	}
	if err := json.Unmarshal([]byte(`{"hide_ad_indicator":true}`), &slide); err != nil || !slide.HideAdIndicator {
		t.Fatalf("indicator opt-out was not parsed: %+v (%v)", slide, err)
	}
	slide.SelectedOnly = true
	slide.TrackingID = "selected"
	selected := selectSlides([]placementSlide{slide}, modernAppAudience, "selected", []string{"selected"})
	if len(selected) != 1 || !selected[0].HideAdIndicator || selected[0].SelectedOnly {
		t.Fatalf("decision did not preserve the indicator preference independently of audience: %+v", selected)
	}
}

func TestSponsorAdIndicatorLifecycle(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	router := chi.NewRouter()
	_, read := registerSponsorViewer(t, h, router)
	const (
		adminPath = "/v1/admin/sponsor-placement"
		public    = "/v1/sponsor-placement"
		key       = "test-ad-indicator"
	)
	router.Get(public, h.SponsorPlacement)
	router.Group(func(admin chi.Router) {
		admin.Use(httpx.AdminKeyMiddleware(key))
		admin.Get(adminPath, h.AdminSponsorPlacement)
		admin.Put(adminPath, h.SaveSponsorPlacement)
	})
	request := func(method, path string, body any, status int, out any) {
		t.Helper()
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		if path == adminPath {
			req.Header.Set("Authorization", "Bearer "+key)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.Code, status, res.Body)
		}
		if out != nil {
			if err := json.Unmarshal(res.Body.Bytes(), out); err != nil {
				t.Fatal(err)
			}
		}
	}
	var placement savedPlacement
	request(http.MethodGet, adminPath, nil, 200, &placement)
	digest := strings.Repeat("d", 64)
	if _, err := pool.Exec(t.Context(), `INSERT INTO sponsor_images(digest, content_type, artwork) VALUES ($1,'image/png','x')`, digest); err != nil {
		t.Fatal(err)
	}
	first := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://kaata.af/gold"}
	second := placementSlide{ImageURL: sponsorImagePath + digest, DestinationURL: "https://example.org"}
	save := func(slides []placementSlide, supportsAdIndicator bool, status int) {
		t.Helper()
		placement.Locales["en"].Slides = slides
		input := map[string]any{
			"button":              placement.Button,
			"banner":              placement.Banner,
			"locales":             placement.Locales,
			"expected_updated_at": placement.UpdatedAt,
		}
		if supportsAdIndicator {
			input["supports_ad_indicator"] = true
		}
		var next savedPlacement
		request(http.MethodPut, adminPath, input, status, &next)
		if status == http.StatusOK {
			placement = next
		}
	}
	placement.Banner.Enabled = true
	save([]placementSlide{first, second}, false, 200)
	firstID, secondID := placement.Locales["en"].Slides[0].TrackingID, placement.Locales["en"].Slides[1].TrackingID
	assertFeed := func(ids []string, hidden ...bool) {
		t.Helper()
		legacy := sponsorPlacement{}
		request(http.MethodGet, public, nil, 200, &legacy)
		for _, got := range []sponsorPlacement{read("en"), legacy} {
			if len(got.Banner.Slides) != len(hidden) {
				t.Fatalf("wrong slides: %+v", got.Banner.Slides)
			}
			for i, slide := range got.Banner.Slides {
				if slide.HideAdIndicator != hidden[i] || slide.TrackingID != ids[i] {
					t.Fatalf("slide %d: want hidden=%v and ID=%s, got %+v", i, hidden[i], ids[i], slide)
				}
			}
		}
	}
	assertFeed([]string{firstID, secondID}, false, false)
	first.HideAdIndicator = true
	// Conflicting settings for duplicates sharing one stable creative are not
	// representable in the archive and must be rejected.
	duplicate := first
	duplicate.HideAdIndicator = false
	save([]placementSlide{first, duplicate}, true, 400)
	save([]placementSlide{first, second}, true, 200)
	assertFeed([]string{firstID, secondID}, true, false)
	request(http.MethodGet, adminPath, nil, 200, &placement)
	if !placement.Locales["en"].Slides[0].HideAdIndicator {
		t.Fatal("admin GET lost the saved indicator setting")
	}
	// An older open dashboard cannot accidentally restore the disclosure.
	save([]placementSlide{duplicate, second}, false, 409)
	assertFeed([]string{firstID, secondID}, true, false)
	save([]placementSlide{second, first}, true, 200)
	assertFeed([]string{secondID, firstID}, false, true)
	save([]placementSlide{second}, true, 200)
	if len(placement.Archived) != 1 || !placement.Archived[0].HideAdIndicator || placement.Archived[0].TrackingID != firstID {
		t.Fatalf("archive lost the creative's setting or identity: %+v", placement.Archived)
	}
	// Also protect archived settings from older dashboards.
	save([]placementSlide{second, duplicate}, false, 409)
	save([]placementSlide{second, placement.Archived[0].placementSlide}, true, 200)
	assertFeed([]string{secondID, firstID}, false, true)
	first.HideAdIndicator = false
	save([]placementSlide{first, second}, true, 200)
	assertFeed([]string{firstID, secondID}, false, false)
	// The original fixture and legacy admin can still save normally once
	// all indicator preferences are at their backwards-compatible defaults.
	save([]placementSlide{first, second}, false, 200)
}
