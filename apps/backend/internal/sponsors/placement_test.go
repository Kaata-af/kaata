package sponsors

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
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

const accountPlacementPath = "/v1/account/sponsor-placement"

// Exercise the same signed-in viewer through placement edits. Their check-in
// history meets even the highest thresholds the admin form accepts.
func registerSponsorViewer(t *testing.T, h *Handler, router chi.Router) (string, func(string) sponsorPlacement) {
	t.Helper()
	const secret = "sponsor-placement-test-only"
	account, install := uuid.NewString(), uuid.NewString()
	if _, err := h.pool.Exec(t.Context(), `
		WITH viewer AS (
			INSERT INTO accounts(id, google_sub, email, created_at)
			VALUES ($1::uuid, $1::uuid::text, $1::uuid::text || '@example.test', NOW() - INTERVAL '366 days')
			RETURNING id
		), device AS (
			INSERT INTO installs(install_id, account_id, platform, has_onboarded, first_seen_at, usage_entries_created)
			SELECT $2::uuid, id, 'ios', TRUE, NOW() - INTERVAL '366 days', 10000 FROM viewer
			RETURNING install_id
		)
		INSERT INTO install_active_days(install_id, active_date, had_usage)
		SELECT device.install_id, (NOW() AT TIME ZONE 'UTC')::date - days.n, TRUE
		FROM device CROSS JOIN generate_series(0, 364) days(n)`, account, install); err != nil {
		t.Fatal(err)
	}
	token, err := auth.SignSession(secret, account, install, "google", account)
	if err != nil {
		t.Fatal(err)
	}
	router.With(auth.RequireSession(secret)).Get(accountPlacementPath, h.AccountSponsorPlacement)
	return account, func(locale string) sponsorPlacement {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, accountPlacementPath+"?locale="+locale, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("ETag") != "" {
			t.Fatalf("unexpected placement response: %d %v %s", w.Code, w.Header(), w.Body)
		}
		var p sponsorPlacement
		if err := json.Unmarshal(w.Body.Bytes(), &p); err != nil || p.Banner.Slides == nil ||
			strings.Contains(w.Body.String(), `"eligibility":`) || strings.Contains(w.Body.String(), `"archived":`) ||
			strings.Contains(w.Body.String(), `"selected_only":`) || strings.Contains(w.Body.String(), `"app_audience":`) {
			t.Fatalf("invalid account placement: %s (%v)", w.Body, err)
		}
		return p
	}
}

func TestNormalizeArtwork(t *testing.T) {
	const injected = "<script>alert(1)</script>"
	var raw bytes.Buffer
	if err := jpeg.Encode(&raw, image.NewRGBA(image.Rect(0, 0, 640, 100)), nil); err != nil {
		t.Fatal(err)
	}
	raw.WriteString(injected)
	art, err := normalizeArtwork(raw.Bytes())
	if err != nil || art.contentType != "image/jpeg" || art.aspectRatio != legacyArtworkRatio || bytes.Contains(art.data, []byte(injected)) {
		t.Fatalf("JPEG validation or cleanup failed: %s, %v", art.contentType, err)
	}
	for _, size := range []image.Point{{X: 728, Y: 90}, {X: 640, Y: 250}, {X: 2048, Y: 1024}} {
		raw.Reset()
		if err := png.Encode(&raw, image.NewRGBA(image.Rectangle{Max: size})); err != nil {
			t.Fatal(err)
		}
		art, err := normalizeArtwork(raw.Bytes())
		if err != nil || art.contentType != "image/png" || art.aspectRatio != float64(size.X)/float64(size.Y) {
			t.Fatalf("failed to normalize %s PNG: %v", size, err)
		}
	}
	for _, size := range []image.Point{{X: 640, Y: 321}, {X: 2049, Y: 120}, {X: 2048, Y: 1025}} {
		raw.Reset()
		if err := png.Encode(&raw, image.NewRGBA(image.Rectangle{Max: size})); err != nil {
			t.Fatal(err)
		}
		if _, err := normalizeArtwork(raw.Bytes()); err == nil {
			t.Fatalf("accepted invalid artwork dimensions %s", size)
		}
	}
	for _, invalid := range [][]byte{[]byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), make([]byte, maxImageBytes+1)} {
		if _, err := normalizeArtwork(invalid); err == nil {
			t.Fatal("accepted invalid or oversized image")
		}
	}
}

func TestSponsorPlacementLifecycle(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(pool)
	const (
		publicRoute = "/v1/sponsor-placement"
		publicPath  = publicRoute + "?eligibility=1"
		adminPath   = "/v1/admin/sponsor-placement"
		uploadPath  = "/v1/admin/sponsor-images"
		key         = "test-admin-key"
	)
	router := chi.NewRouter()
	router.Use(httpx.CORS)
	router.Get(publicRoute, h.SponsorPlacement)
	router.Get(sponsorImagePath+"{digest}", h.ServeSponsorImage)
	router.Head(sponsorImagePath+"{digest}", h.ServeSponsorImage)
	router.Group(func(admin chi.Router) {
		admin.Use(httpx.AdminKeyMiddleware(key))
		admin.Get(adminPath, h.AdminSponsorPlacement)
		admin.Put(adminPath, h.SaveSponsorPlacement)
		admin.Post(uploadPath, h.UploadSponsorImage)
	})
	request := func(req *http.Request, wantStatus int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != wantStatus {
			t.Fatalf("%s %s: status %d, want %d: %s", req.Method, req.URL, w.Code, wantStatus, w.Body)
		}
		return w
	}
	read := func(path, authKey string, into any) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if authKey != "" {
			req.Header.Set("Authorization", "Bearer "+authKey)
		}
		res := request(req, http.StatusOK)
		if err := json.Unmarshal(res.Body.Bytes(), into); err != nil || res.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("invalid or cacheable response: %s (%v)", res.Body, err)
		}
	}
	readAdmin := func() savedPlacement {
		t.Helper()
		var placement savedPlacement
		read(adminPath, key, &placement)
		if placement.Archived == nil {
			t.Fatal("admin GET must return an archive, even when empty")
		}
		return placement
	}
	readPublic := func(path string) sponsorPlacement {
		t.Helper()
		var placement sponsorPlacement
		read(path, "", &placement)
		return placement
	}
	readPublicTag := func(path, etag string, wantStatus int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		res := request(req, wantStatus)
		tag := res.Header().Get("ETag")
		if tag == "" || res.Header().Get("Cache-Control") != "no-store" || res.Header().Get("Access-Control-Expose-Headers") != "ETag" {
			t.Fatalf("missing revalidation headers: %v", res.Header())
		}
		if wantStatus == http.StatusNotModified && (res.Body.Len() != 0 || tag != etag) {
			t.Fatalf("unchanged placement returned body %q or a different tag %q", res.Body.String(), tag)
		}
		return tag
	}
	upload := func(width, height int, authKey string, wantStatus int) string {
		t.Helper()
		var form bytes.Buffer
		writer := multipart.NewWriter(&form)
		part, err := writer.CreateFormFile("image", "banner.png")
		if err != nil {
			t.Fatal(err)
		}
		if err := png.Encode(part, image.NewRGBA(image.Rect(0, 0, width, height))); err != nil {
			t.Fatal(err)
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, uploadPath, &form)
		req.Header.Set("Authorization", "Bearer "+authKey)
		req.Header.Set("Content-Type", writer.FormDataContentType())
		res := request(req, wantStatus)
		if wantStatus != http.StatusCreated {
			return ""
		}
		var uploaded struct {
			ImageURL    string  `json:"image_url"`
			AspectRatio float64 `json:"aspect_ratio"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &uploaded); err != nil || !strings.HasPrefix(uploaded.ImageURL, sponsorImagePath) || uploaded.AspectRatio != float64(width)/float64(height) {
			t.Fatalf("invalid image response: %s (%v)", res.Body, err)
		}
		return uploaded.ImageURL
	}
	saveWithBanner := func(placement savedPlacement, banner any, wantStatus int) savedPlacement {
		t.Helper()
		body, err := json.Marshal(map[string]any{
			"button":              placement.Button,
			"banner":              banner,
			"locales":             placement.Locales,
			"expected_updated_at": placement.UpdatedAt,
		})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPut, adminPath, bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+key)
		res := request(req, wantStatus)
		var saved savedPlacement
		if wantStatus == http.StatusOK {
			if err := json.Unmarshal(res.Body.Bytes(), &saved); err != nil || saved.Archived == nil {
				t.Fatalf("admin PUT must return the updated archive: %s (%v)", res.Body, err)
			}
		}
		return saved
	}
	save := func(placement savedPlacement, wantStatus int) savedPlacement {
		t.Helper()
		return saveWithBanner(placement, placement.Banner, wantStatus)
	}

	request(httptest.NewRequest(http.MethodGet, adminPath, nil), http.StatusUnauthorized)
	upload(320, 50, "wrong-key", http.StatusUnauthorized)
	upload(320, 161, key, http.StatusBadRequest)
	initial := readPublic(publicPath)
	if !initial.Button.Enabled || initial.Button.Label != "" || initial.Banner.Enabled || initial.Banner.RotationSeconds != 6 || initial.Banner.Slides == nil {
		t.Fatalf("unexpected initial public settings: %+v", initial)
	}
	defaults := bannerEligibility{MinDays: 3, MinTallies: 5, MinActiveDays: 2}
	initialAdmin := readAdmin()
	if initial.Banner.Eligibility == nil || *initial.Banner.Eligibility != defaults ||
		initialAdmin.Banner.Eligibility != defaults || !initialAdmin.Banner.RequirementsEnabled {
		t.Fatal("unexpected initial eligibility requirements")
	}
	preflight := request(httptest.NewRequest(http.MethodOptions, publicPath, nil), http.StatusNoContent)
	if !strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), "If-None-Match") {
		t.Fatal("browser revalidation is blocked by CORS")
	}
	initialTag := readPublicTag(publicPath, "", http.StatusOK)
	readPublicTag(publicPath, initialTag, http.StatusNotModified)
	first := upload(320, 50, key, http.StatusCreated)
	if retry := upload(320, 50, key, http.StatusCreated); retry != first {
		t.Fatalf("duplicate upload changed its immutable URL: %s -> %s", first, retry)
	}
	second := upload(960, 300, key, http.StatusCreated)
	imageResponse := request(httptest.NewRequest(http.MethodGet, first, nil), http.StatusOK)
	art, format, err := image.DecodeConfig(bytes.NewReader(imageResponse.Body.Bytes()))
	if err != nil || art.Width != 320 || art.Height != 50 || format != "png" || imageResponse.Header().Get("Content-Type") != "image/png" || imageResponse.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("invalid hosted artwork: %+v, %s, %v", art, format, err)
	}
	head := request(httptest.NewRequest(http.MethodHead, first, nil), http.StatusOK)
	if head.Body.Len() != 0 || head.Header().Get("Content-Length") == "" {
		t.Fatal("image HEAD did not return headers without bytes")
	}
	conditional := httptest.NewRequest(http.MethodGet, first, nil)
	conditional.Header.Set("If-None-Match", imageResponse.Header().Get("ETag"))
	request(conditional, http.StatusNotModified)

	edit := readAdmin()
	edit.Button.Enabled = false
	edit.Banner.Enabled = true
	edit.Banner.RotationSeconds = 8
	save(edit, http.StatusBadRequest)
	edit.Locales["en"] = &localizedPlacement{
		ButtonLabel: "  Work with Kaata  ",
		Slides: []placementSlide{
			{ImageURL: second, DestinationURL: " https://example.test/second ", AspectRatio: 99},
			{ImageURL: first, DestinationURL: "http://example.test/first"},
		},
	}
	edit.Locales["fa"] = &localizedPlacement{ButtonLabel: "همکاری با کاته"}
	edit.Locales["ps"] = &localizedPlacement{ButtonLabel: "له کاټه سره کار"}
	edit.Locales["fa"].Slides = []placementSlide{{ImageURL: first, DestinationURL: "javascript:alert(1)"}}
	save(edit, http.StatusBadRequest)
	edit.Locales["fa"].Slides[0] = placementSlide{ImageURL: sponsorImagePath + strings.Repeat("0", 64), DestinationURL: "https://example.test"}
	save(edit, http.StatusBadRequest)
	edit.Locales["fa"].Slides[0] = placementSlide{ImageURL: first, DestinationURL: "https://example.test/dari"}
	delete(edit.Locales, "ps")
	save(edit, http.StatusBadRequest)
	edit.Locales["ps"] = &localizedPlacement{ButtonLabel: "له کاټه سره کار"}
	save(edit, http.StatusOK)
	save(edit, http.StatusConflict)
	published := readPublic(publicPath)
	if published.Button.Enabled || published.Button.Label != "Work with Kaata" || !published.Banner.Enabled || published.Banner.RotationSeconds != 8 || len(published.Banner.Slides) != 2 || published.Banner.Slides[0].ImageURL != second || published.Banner.Slides[0].DestinationURL != "https://example.test/second" || published.Banner.Slides[1].ImageURL != first {
		t.Fatalf("expected independently enabled banner in admin order: %+v", published)
	}
	if published.Banner.Slides[0].AspectRatio != 3.2 || published.Banner.Slides[1].AspectRatio != legacyArtworkRatio || readAdmin().Locales["en"].Slides[0].AspectRatio != 3.2 {
		t.Fatalf("expected aspect ratios from the hosted artwork, regardless of the input: %+v", published.Banner.Slides)
	}
	if _, err := pool.Exec(t.Context(), `
		UPDATE sponsor_placement
		SET locale_settings = jsonb_set(locale_settings, '{en,slides,1}', (locale_settings #> '{en,slides,1}') - 'aspect_ratio')`); err != nil {
		t.Fatal(err)
	}
	if readPublic(publicPath).Banner.Slides[1].AspectRatio != legacyArtworkRatio || readAdmin().Locales["en"].Slides[1].AspectRatio != legacyArtworkRatio {
		t.Fatal("expected prior slides without ratio metadata to retain the original proportions")
	}
	dari := readPublic(publicPath + "&locale=fa")
	if dari.Button.Label != "همکاری با کاته" || len(dari.Banner.Slides) != 1 || dari.Banner.Slides[0].DestinationURL != "https://example.test/dari" {
		t.Fatalf("expected the Dari label and link: %+v", dari)
	}
	pashto := readPublic(publicPath + "&locale=ps")
	if pashto.Button.Label != "له کاټه سره کار" || !pashto.Banner.Enabled || pashto.Banner.Slides == nil || len(pashto.Banner.Slides) != 0 {
		t.Fatalf("empty Pashto banner should not fall back to English artwork: %+v", pashto)
	}
	publishedTag := readPublicTag(publicPath, initialTag, http.StatusOK)
	if publishedTag == initialTag {
		t.Fatal("publishing slides did not invalidate the cached placement")
	}
	// The old server returned this disabled representation to every released
	// phone. Its ETag must fetch fresh slides, even without an app update.
	disabledTag := readPublicTag(publicRoute+"?eligibility=0", "", http.StatusOK)
	for path, want := range map[string]sponsorPlacement{
		publicRoute: published, publicRoute + "?locale=en": published,
		publicRoute + "?locale=fa": dari, publicRoute + "?locale=ps": pashto,
	} {
		got := readPublic(path)
		if got.Button != want.Button || !got.Banner.Enabled || got.Banner.Eligibility != nil ||
			got.Banner.RotationSeconds != want.Banner.RotationSeconds || got.Banner.Slides == nil ||
			!slices.Equal(got.Banner.Slides, want.Banner.Slides) {
			t.Fatalf("released app received incorrect localized placement for %s: %+v", path, got)
		}
		tag := readPublicTag(path, disabledTag, http.StatusOK)
		readPublicTag(path, tag, http.StatusNotModified)
	}
	for _, suffix := range []string{"?eligibility=", "?eligibility=0", "?eligibility=unknown", "?motion=1", "?video=1", "?locale=en&motion=1&video=1"} {
		got := readPublic(publicRoute + suffix)
		if got.Button != published.Button || got.Banner.Enabled || got.Banner.Slides == nil || len(got.Banner.Slides) != 0 {
			t.Fatalf("invalid capabilities received a banner or different button for %s: %+v", suffix, got)
		}
	}
	readPublicTag(publicPath+"&locale=invalid", publishedTag, http.StatusNotModified)
	dariTag := readPublicTag(publicPath+"&locale=fa", publishedTag, http.StatusOK)
	editDari := readAdmin()
	editDari.Locales["fa"].Slides[0].DestinationURL = "https://example.test/dari-new"
	changed := save(editDari, http.StatusOK)
	for _, result := range []savedPlacement{changed, readAdmin()} {
		if len(result.Archived) != 1 || result.Archived[0].Locale != "fa" ||
			result.Archived[0].placementSlide != dari.Banner.Slides[0] || result.Archived[0].StoppedAt == nil {
			t.Fatalf("changing a link should archive the previous ad without requiring traffic: %+v", result.Archived)
		}
	}
	readPublicTag(publicPath+"&locale=en", publishedTag, http.StatusNotModified)
	readPublicTag(publicPath+"&locale=fa", dariTag, http.StatusOK)
	save(readAdmin(), http.StatusOK)
	readPublicTag(publicPath, publishedTag, http.StatusNotModified)

	settings := readAdmin()
	for _, invalid := range []bannerEligibility{{-1, 5, 2}, {366, 5, 2}, {3, -1, 2}, {3, 10001, 2}, {3, 5, -1}, {3, 5, 366}} {
		settings.Banner.Eligibility = invalid
		save(settings, http.StatusBadRequest)
	}
	for _, invalid := range []map[string]any{
		{"min_days": 0, "min_tallies": 0},
		{"min_days": 0, "min_tallies": 0, "min_active_days": nil},
	} {
		saveWithBanner(settings, map[string]any{
			"enabled": true, "rotation_seconds": 8, "eligibility": invalid,
		}, http.StatusBadRequest)
	}
	mixed := bannerEligibility{MinTallies: 12}
	settings.Banner.Eligibility = mixed
	settings = save(settings, http.StatusOK)
	if current := readAdmin(); settings.Banner.Eligibility != mixed || current.Banner.Eligibility != mixed {
		t.Fatalf("zero minimums were not saved: %+v", current.Banner.Eligibility)
	}
	if legacy := readPublic(publicPath).Banner; !legacy.Enabled || legacy.Eligibility == nil ||
		*legacy.Eligibility != (bannerEligibility{MinDays: 1, MinTallies: 12, MinActiveDays: 1}) {
		t.Fatalf("legacy apps need positive minimums: %+v", legacy)
	}
	settings.Banner.RequirementsEnabled = false
	settings = save(settings, http.StatusOK)
	if settings.Banner.RequirementsEnabled || settings.Banner.Eligibility != mixed {
		t.Fatalf("disabling requirements changed the saved minimums: %+v", settings.Banner)
	}
	if legacy := readPublic(publicPath).Banner; !legacy.Enabled || legacy.Eligibility == nil ||
		*legacy.Eligibility != (bannerEligibility{MinDays: 1, MinTallies: 1, MinActiveDays: 1}) {
		t.Fatalf("disabling requirements should use the lowest values legacy apps support: %+v", legacy)
	}
	settings = saveWithBanner(settings, map[string]any{"enabled": true, "rotation_seconds": 8}, http.StatusOK)
	if settings.Banner.RequirementsEnabled || settings.Banner.Eligibility != mixed {
		t.Fatalf("older admin save reset the requirements: %+v", settings.Banner)
	}
	custom := bannerEligibility{MinDays: 7, MinTallies: 12, MinActiveDays: 4}
	settings.Banner.RequirementsEnabled = true
	settings.Banner.Eligibility = custom
	save(settings, http.StatusOK)
	publishedTag = readPublicTag(publicPath, publishedTag, http.StatusOK)
	for _, locale := range placementLocales {
		banner := readPublic(publicPath + "&locale=" + locale).Banner
		if banner.Eligibility == nil || *banner.Eligibility != custom {
			t.Fatalf("missing new eligibility settings in %s", locale)
		}
	}
	// An old admin form can still edit a label without resetting the new settings.
	older := readAdmin()
	older.Locales["fa"].ButtonLabel = "Updated"
	saveWithBanner(older, map[string]any{"enabled": true, "rotation_seconds": 8}, http.StatusOK)
	if current := readAdmin(); current.Banner.Eligibility != custom || current.Locales["fa"].ButtonLabel != "Updated" {
		t.Fatalf("legacy admin save lost settings: %+v", current)
	}
	readPublicTag(publicPath, publishedTag, http.StatusNotModified)
	paused := readAdmin()
	paused.Button.Enabled = true
	paused.Banner.Enabled = false
	if result := save(paused, http.StatusOK); len(result.Archived) != 1 {
		t.Fatalf("pausing banners should keep configured slides out of the archive: %+v", result.Archived)
	}
	public := readPublic(publicPath)
	if legacy := readPublic(publicRoute + "?locale=en"); legacy.Banner.Enabled || len(legacy.Banner.Slides) != 0 {
		t.Fatal("pausing banners must also hide them on released apps")
	}
	if !public.Button.Enabled || public.Banner.Enabled || len(public.Banner.Slides) != 0 || public.Banner.Slides == nil || len(readAdmin().Locales["en"].Slides) != 2 {
		t.Fatalf("expected disabled slides to be withheld from public placement and retained in admin settings: %+v", public)
	}
	pausedTag := readPublicTag(publicPath, publishedTag, http.StatusOK)
	if pausedTag == publishedTag {
		t.Fatal("hiding the banner did not invalidate the cached placement")
	}
	paused = readAdmin()
	english := paused.Locales["en"]
	english.Slides[0], english.Slides[1] = english.Slides[1], english.Slides[0]
	save(paused, http.StatusOK)
	readPublicTag(publicPath, pausedTag, http.StatusNotModified)

	pashtoOnly := readAdmin()
	pashtoOnly.Banner.Enabled = true
	pashtoOnly.Locales["en"].Slides = nil
	pashtoOnly.Locales["fa"].Slides = nil
	pashtoOnly.Locales["ps"].Slides = []placementSlide{{ImageURL: second, DestinationURL: "https://example.test/pashto"}}
	replaced := save(pashtoOnly, http.StatusOK)
	if len(replaced.Archived) != 4 || replaced.Archived[3].TrackingID != dari.Banner.Slides[0].TrackingID {
		t.Fatalf("expected most recently stopped ads first: %+v", replaced.Archived)
	}
	pashto = readPublic(publicPath + "&locale=ps")
	if !pashto.Banner.Enabled || len(pashto.Banner.Slides) != 1 || pashto.Banner.Slides[0].DestinationURL != "https://example.test/pashto" || len(readPublic(publicPath).Banner.Slides) != 0 {
		t.Fatalf("Pashto-only art was not isolated: %+v", pashto)
	}
	body := request(httptest.NewRequest(http.MethodGet, publicPath, nil), http.StatusOK).Body.String()
	if strings.Contains(body, "archived") || strings.Contains(body, "example.test") {
		t.Fatalf("public placement exposed archived ads: %s", body)
	}
	// Restore an archived ad from the admin response. The original tracking
	// ID and artwork must survive without uploading the image again.
	original := published.Banner.Slides[0]
	restore := readAdmin()
	for _, ad := range restore.Archived {
		if ad.TrackingID == original.TrackingID {
			restore.Locales[ad.Locale].Slides = []placementSlide{ad.placementSlide}
		}
	}
	restored := save(restore, http.StatusOK)
	save(pashtoOnly, http.StatusConflict)
	if slides := readPublic(publicPath).Banner.Slides; len(slides) != 1 || slides[0] != original {
		t.Fatalf("restoring changed the ad or lost its analytics identity: %+v", slides)
	}
	for _, result := range []savedPlacement{restored, readAdmin()} {
		if len(result.Archived) != 3 {
			t.Fatalf("restore should only affect the chosen ad: %+v", result.Archived)
		}
		for _, ad := range result.Archived {
			if ad.TrackingID == original.TrackingID {
				t.Fatal("restored ad is still in the archive")
			}
		}
	}
	// A slide created and then replaced while paused has no stop time.
	// It should still be available to restore alongside previously live ads.
	restored.Banner.Enabled = false
	restored.Locales["en"].Slides[0].DestinationURL = "https://example.test/preview"
	hidden := save(restored, http.StatusOK)
	preview := hidden.Locales["en"].Slides[0]
	hidden.Locales["en"].Slides[0] = original
	swapped := save(hidden, http.StatusOK)
	if len(swapped.Archived) != 4 || swapped.Archived[3].placementSlide != preview || swapped.Archived[3].StoppedAt != nil ||
		swapped.Locales["en"].Slides[0] != original || readPublic(publicPath).Banner.Enabled {
		t.Fatalf("paused swap changed visibility or lost the preview: %+v", swapped)
	}
	request(httptest.NewRequest(http.MethodGet, sponsorImagePath+"invalid", nil), http.StatusNotFound)
}
