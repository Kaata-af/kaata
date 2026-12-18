package sponsors

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/matee/kaata-backend/internal/testutil"
)

// Small sparse frames on a larger canvas exercise the logical pixel budget
// without having to construct a large compressed file.
func motionFixture(t *testing.T, width, height, frames int) []byte {
	t.Helper()
	palette := color.Palette{color.Transparent, color.RGBA{R: 255, A: 255}}
	g := gif.GIF{Config: image.Config{Width: width, Height: height, ColorModel: palette}, LoopCount: 3}
	for i := range frames {
		frame := image.NewPaletted(image.Rect(1, 1, 3, 2), palette)
		frame.Pix[i%2] = 1
		g.Image = append(g.Image, frame)
		g.Delay = append(g.Delay, i*8)
		g.Disposal = append(g.Disposal, gif.DisposalPrevious)
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, &g); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestNormalizeMotion(t *testing.T) {
	raw := motionFixture(t, 600, 100, 2)
	// Put block marker bytes in a comment and append junk after the trailer.
	comment := []byte{0x21, 0xfe, 4, 0x2c, 0x21, 0x3b, 0x2c, 0, 0x3b}
	raw = append(raw[:len(raw)-1], comment...)
	raw = append(raw, []byte("discard-me")...)
	art, err := normalizeArtwork(raw)
	if err != nil || art.contentType != "image/gif" || art.aspectRatio != 6 ||
		bytes.Contains(art.data, comment) || bytes.Contains(art.data, []byte("discard-me")) {
		t.Fatalf("unexpected normalized GIF: %s, %v", art.contentType, err)
	}
	g, err := gif.DecodeAll(bytes.NewReader(art.data))
	if err != nil || len(g.Image) != 2 || g.Delay[0] != 5 || g.Delay[1] != 8 || g.LoopCount != 0 ||
		g.Disposal[0] != gif.DisposalPrevious || g.Image[1].Bounds() != image.Rect(1, 1, 3, 2) {
		t.Fatalf("lost frame data: %+v, %v", g, err)
	}
	poster, err := png.Decode(bytes.NewReader(art.posterPNG))
	if err != nil || poster.Bounds() != image.Rect(0, 0, 600, 100) {
		t.Fatalf("incorrect poster dimensions: %v", err)
	}
	for _, view := range []image.Image{poster, g.Image[0]} {
		if r, _, _, a := view.At(1, 1).RGBA(); r != 0xffff || a != 0xffff {
			t.Fatal("missing offset red pixel")
		}
		if _, _, _, a := view.At(2, 1).RGBA(); a != 0 {
			t.Fatal("lost frame transparency")
		}
	}
	if _, _, _, a := poster.At(0, 0).RGBA(); a != 0 {
		t.Fatal("unexpected background behind transparent partial frame")
	}
	still, err := normalizeArtwork(motionFixture(t, 600, 100, 1))
	if err != nil || still.contentType != "image/png" || still.posterPNG != nil || !bytes.Equal(still.data, art.posterPNG) {
		t.Fatal("a one-frame GIF should produce an ordinary still")
	}
}

func TestMotionLimits(t *testing.T) {
	raw := motionFixture(t, 500, 200, 120)
	if _, err := normalizeArtwork(raw); err != nil {
		t.Fatalf("exact 12 million pixel budget should fit: %v", err)
	}
	for _, invalid := range [][]byte{
		motionFixture(t, 1025, 100, 2),
		motionFixture(t, 1024, 513, 2),
		motionFixture(t, 499, 250, 2),
		motionFixture(t, 501, 200, 120),
		motionFixture(t, 400, 100, 121),
		raw[:len(raw)-1],
		raw[:20],
		append(bytes.Clone(raw), make([]byte, maxGIFBytes)...),
	} {
		if _, err := normalizeArtwork(invalid); err == nil {
			t.Fatalf("accepted invalid GIF of length %d", len(invalid))
		}
	}
}

func TestMotionLifecycle(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	const public = "/v1/sponsor-placement"
	const admin = "/v1/admin/sponsor-placement"
	router := chi.NewRouter()
	router.Get(public, h.SponsorPlacement)
	_, readPlacement := registerSponsorViewer(t, h, router)
	router.Get(admin, h.AdminSponsorPlacement)
	router.Put(admin, h.SaveSponsorPlacement)
	router.Post("/upload", h.UploadSponsorImage)
	router.Get(sponsorImagePath+"{digest}", h.ServeSponsorImage)
	request := func(req *http.Request, status int, into any) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", req.Method, req.RequestURI, w.Code, status, w.Body)
		}
		if into != nil {
			if err := json.Unmarshal(w.Body.Bytes(), into); err != nil {
				t.Fatal(err)
			}
		}
		return w
	}
	upload := func(data []byte, status int) sponsorArtwork {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, err := form.CreateFormFile("image", "misleading.png")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(data); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("POST", "/upload", &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		var result sponsorArtwork
		request(req, status, &result)
		return result
	}
	raw := motionFixture(t, 640, 100, 3)
	upload(append(bytes.Clone(raw), make([]byte, maxGIFBytes)...), 413)
	upload([]byte("GIF89a"), 400)
	art := upload(append(bytes.Clone(raw), make([]byte, maxImageBytes)...), 201)
	if art.PosterURL == "" || art.ImageURL == art.PosterURL || art.AspectRatio != 6.4 || upload(raw, 201) != art {
		t.Fatalf("expected two stable image paths: %+v", art)
	}
	for path, mime := range map[string]string{art.ImageURL: "image/gif", art.PosterURL: "image/png"} {
		res := request(httptest.NewRequest("GET", path, nil), 200, nil)
		if res.Header().Get("Content-Type") != mime || !validImageDigest(strings.TrimPrefix(path, sponsorImagePath)) {
			t.Fatalf("wrong delivery type for %s", path)
		}
		if path == art.PosterURL {
			upload(append(res.Body.Bytes(), make([]byte, maxImageBytes)...), 413)
		}
	}
	var placement savedPlacement
	request(httptest.NewRequest("GET", admin, nil), 200, &placement)
	save := func(slide placementSlide) {
		t.Helper()
		placement.Banner.Enabled = true
		placement.Locales["en"].Slides = []placementSlide{slide}
		body, err := json.Marshal(map[string]any{
			"button": placement.Button, "banner": placement.Banner, "locales": placement.Locales,
			"expected_updated_at": placement.UpdatedAt,
		})
		if err != nil {
			t.Fatal(err)
		}
		placement = savedPlacement{}
		request(httptest.NewRequest("PUT", admin, bytes.NewReader(body)), 200, &placement)
	}
	save(placementSlide{ImageURL: art.ImageURL, PosterURL: "https://untrusted.test/", DestinationURL: "https://example.test"})
	ad := placement.Locales["en"].Slides[0]
	if ad.PosterURL != art.PosterURL || ad.TrackingID == "" {
		t.Fatalf("poster must come from stored artwork: %+v", ad)
	}
	legacyURL := public + "?eligibility=1"
	motionURL := legacyURL + "&motion=1"
	var still, motion, ineligible sponsorPlacement
	res := request(httptest.NewRequest("GET", legacyURL, nil), 200, &still)
	legacy := ad
	legacy.ImageURL, legacy.PosterURL = art.PosterURL, ""
	if len(still.Banner.Slides) != 1 || still.Banner.Slides[0] != legacy || strings.Contains(res.Body.String(), "poster_url") {
		t.Fatalf("legacy client did not receive the still only: %s", res.Body)
	}
	var released sponsorPlacement
	request(httptest.NewRequest("GET", public+"?locale=en", nil), 200, &released)
	if !released.Banner.Enabled || len(released.Banner.Slides) != 1 || released.Banner.Slides[0] != legacy {
		t.Fatalf("released client must get the PNG with the original destination: %+v", released)
	}
	req := httptest.NewRequest("GET", motionURL, nil)
	req.Header.Set("If-None-Match", res.Header().Get("ETag"))
	res = request(req, 200, &motion)
	if len(motion.Banner.Slides) != 1 || motion.Banner.Slides[0] != ad {
		t.Fatalf("motion client received incorrect slide: %+v", motion)
	}
	req.Header.Set("If-None-Match", res.Header().Get("ETag"))
	request(req, 304, nil)
	request(httptest.NewRequest("GET", public+"?motion=1", nil), 200, &ineligible)
	if ineligible.Banner.Enabled || len(ineligible.Banner.Slides) != 0 {
		t.Fatal("motion flag bypassed eligibility")
	}
	motion = readPlacement("en")
	if !motion.Banner.Enabled || len(motion.Banner.Slides) != 1 || motion.Banner.Slides[0] != ad {
		t.Fatalf("expected the animation and its poster in the account placement: %+v", motion)
	}
	report, err := h.sponsorAnalytics(t.Context(), 7, time.Now())
	if err != nil || len(report.Ads) != 1 || report.Ads[0].PosterURL != art.PosterURL || report.Ads[0].TrackingID != ad.TrackingID {
		t.Fatalf("incorrect motion analytics: %+v, %v", report, err)
	}
	save(placementSlide{ImageURL: art.PosterURL, PosterURL: art.ImageURL, DestinationURL: ad.DestinationURL})
	if len(placement.Archived) != 1 || placement.Archived[0].placementSlide != ad || placement.Locales["en"].Slides[0].PosterURL != "" {
		t.Fatalf("incorrect motion archive or static replacement: %+v", placement)
	}
	restore := placement.Archived[0].placementSlide
	restore.PosterURL = ""
	save(restore)
	if placement.Locales["en"].Slides[0] != ad {
		t.Fatal("restoring the animation must retain the original poster and analytics identity")
	}
}
