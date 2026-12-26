package sponsors

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// SponsorPlacement only serves versions which cannot identify the viewer.
// Keep the anonymous compatibility path separate from account decisions.
// It can never distribute banners reserved for selected accounts.
func (h *Handler) SponsorPlacement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	query := r.URL.Query()
	locale := query.Get("locale")
	if locale != "fa" && locale != "ps" {
		locale = "en"
	}
	var public sponsorPlacement
	var content localizedPlacement
	var rules bannerEligibility
	var requirementsEnabled bool
	err := h.pool.QueryRow(r.Context(), `
		SELECT button_enabled, banner_enabled, rotation_seconds, locale_settings->$1::text,
			banner_min_days, banner_min_tallies, banner_min_active_days, banner_requirements_enabled
		FROM sponsor_placement WHERE singleton AND legacy_enabled`, locale).
		Scan(&public.Button.Enabled, &public.Banner.Enabled, &public.Banner.RotationSeconds, &content,
			&rules.MinDays, &rules.MinTallies, &rules.MinActiveDays, &requirementsEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		// A successful empty placement clears the old cache on refresh.
		httpx.JSON(w, http.StatusOK, noPlacement())
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load sponsor placement")
		return
	}
	public.Button.Label = content.ButtonLabel
	// Released clients through 2.3.6 request just the locale (or no query).
	// They follow the global switch and use a still with a direct link.
	// A partial or unsupported capability request must not skip the rules.
	if query.Get("eligibility") == "1" {
		// Clients that check eligibility locally reject any zero minimum.
		if requirementsEnabled {
			rules.MinDays = max(1, rules.MinDays)
			rules.MinTallies = max(1, rules.MinTallies)
			rules.MinActiveDays = max(1, rules.MinActiveDays)
		} else {
			rules = bannerEligibility{MinDays: 1, MinTallies: 1, MinActiveDays: 1}
		}
		public.Banner.Eligibility = &rules
	} else if query.Has("eligibility") || query.Has("motion") || query.Has("video") {
		public.Banner.Enabled = false
	}
	if public.Banner.Enabled {
		slides := selectSlides(content.Slides, legacyAppAudience, "default", nil)
		// Keep the original global switch for languages without any carousel.
		// An existing carousel with no matching creatives is hidden on this feed.
		if len(content.Slides) > 0 && len(slides) == 0 {
			public.Banner.Enabled = false
		}
		// A still and its animation report to the same ad. Clients must opt
		// into motion before receiving the larger animated asset.
		for i := range slides {
			slide := &slides[i]
			if query.Get("motion") != "1" && slide.PosterURL != "" {
				slide.ImageURL, slide.PosterURL = slide.PosterURL, ""
			}
			// Earlier apps keep opening the same destination directly.
			if query.Get("video") != "1" {
				slide.VideoURL = ""
			}
		}
		public.Banner.Slides = slides
	} else {
		public.Banner.Slides = []placementSlide{}
	}
	body, err := json.Marshal(public)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode sponsor placement")
		return
	}
	// Hash the public representation so a no-op save or an edit to hidden
	// slides does not invalidate the app's saved copy. A weak tag remains
	// valid if the proxy compresses the response.
	w.Header().Set("ETag", fmt.Sprintf(`W/"%x"`, sha256.Sum256(body)))
	w.Header().Set("Access-Control-Expose-Headers", "ETag")
	w.Header().Set("Content-Type", "application/json")
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
}
