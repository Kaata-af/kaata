package sponsors

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

type promotionButton struct {
	Enabled bool   `json:"enabled"`
	Label   string `json:"label"`
}

type placementSlide struct {
	ImageURL       string  `json:"image_url"`
	PosterURL      string  `json:"poster_url,omitempty"`
	VideoURL       string  `json:"video_url,omitempty"`
	DestinationURL string  `json:"destination_url"`
	AspectRatio    float64 `json:"aspect_ratio"`
	TrackingID     string  `json:"tracking_id,omitempty"`
}

type bannerEligibility struct {
	MinDays       int `json:"min_days"`
	MinTallies    int `json:"min_tallies"`
	MinActiveDays int `json:"min_active_days"`
}

type leaderboard struct {
	Enabled         bool               `json:"enabled"`
	RotationSeconds int                `json:"rotation_seconds"`
	Eligibility     *bannerEligibility `json:"eligibility,omitempty"`
	Slides          []placementSlide   `json:"slides"`
}

type sponsorPlacement struct {
	Button promotionButton `json:"button"`
	Banner leaderboard     `json:"banner"`
}

type localizedPlacement struct {
	ButtonLabel string           `json:"button_label"`
	Slides      []placementSlide `json:"slides"`
}

type archivedSlide struct {
	placementSlide
	Locale    string     `json:"locale"`
	StoppedAt *time.Time `json:"stopped_at"`
}

type savedPlacement struct {
	Button struct {
		Enabled bool `json:"enabled"`
	} `json:"button"`
	Banner struct {
		Enabled         bool              `json:"enabled"`
		RotationSeconds int               `json:"rotation_seconds"`
		Eligibility     bannerEligibility `json:"eligibility"`
	} `json:"banner"`
	Locales   map[string]*localizedPlacement `json:"locales"`
	Archived  []archivedSlide                `json:"archived"`
	UpdatedAt time.Time                      `json:"updated_at"`
}

// Read the current placement and its archive in one snapshot. Pausing all
// banners keeps their carousel positions. Only removed ads lose a position.
const readSavedPlacement = `
	SELECT button_enabled, banner_enabled, rotation_seconds, locale_settings, updated_at,
	       banner_min_days, banner_min_tallies, banner_min_active_days,
	       COALESCE((
	           SELECT jsonb_agg(jsonb_build_object(
	               'locale', a.locale, 'tracking_id', a.tracking_id,
	               'image_url', a.image_url, 'destination_url', a.destination_url,
	               'poster_url', $1::text || i.poster_digest,
	               'video_url', $2::text || a.video_digest || '.mp4',
	               'aspect_ratio', i.aspect_ratio, 'stopped_at', a.stopped_at
	           ) ORDER BY a.stopped_at DESC NULLS LAST, a.id DESC)
	           FROM sponsor_banner_ads a
	           JOIN sponsor_images i ON a.image_url = $1::text || i.digest
	           WHERE a.position IS NULL
	       ), '[]'::jsonb)
	FROM sponsor_placement WHERE singleton`

var placementLocales = [...]string{"en", "fa", "ps"}

func (p *savedPlacement) scan(row pgx.Row) error {
	rules := &p.Banner.Eligibility
	if err := row.Scan(&p.Button.Enabled, &p.Banner.Enabled, &p.Banner.RotationSeconds, &p.Locales, &p.UpdatedAt,
		&rules.MinDays, &rules.MinTallies, &rules.MinActiveDays, &p.Archived); err != nil {
		return err
	}
	for _, content := range p.Locales {
		fillLegacyAspectRatios(content.Slides)
	}
	return nil
}

// Prior placement JSON does not contain ratios. All of that artwork used 320 × 50 proportions.
func fillLegacyAspectRatios(slides []placementSlide) {
	for i := range slides {
		if slides[i].AspectRatio == 0 {
			slides[i].AspectRatio = legacyArtworkRatio
		}
	}
}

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
	err := h.pool.QueryRow(r.Context(), `
		SELECT button_enabled, banner_enabled, rotation_seconds, locale_settings->$1::text,
			banner_min_days, banner_min_tallies, banner_min_active_days
		FROM sponsor_placement WHERE singleton`, locale).
		Scan(&public.Button.Enabled, &public.Banner.Enabled, &public.Banner.RotationSeconds, &content,
			&rules.MinDays, &rules.MinTallies, &rules.MinActiveDays)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load sponsor placement")
		return
	}
	public.Button.Label = content.ButtonLabel
	// Released clients through 2.3.6 request just the locale (or no query).
	// They follow the global switch and use a still with a direct link.
	// A partial or unsupported capability request must not skip the rules.
	if query.Get("eligibility") == "1" {
		public.Banner.Eligibility = &rules
	} else if query.Has("eligibility") || query.Has("motion") || query.Has("video") {
		public.Banner.Enabled = false
	}
	if public.Banner.Enabled {
		fillLegacyAspectRatios(content.Slides)
		// A still and its animation report to the same ad. Clients must opt
		// into motion before receiving the larger animated asset.
		for i := range content.Slides {
			slide := &content.Slides[i]
			if query.Get("motion") != "1" && slide.PosterURL != "" {
				slide.ImageURL, slide.PosterURL = slide.PosterURL, ""
			}
			// Earlier apps keep opening the same destination directly.
			if query.Get("video") != "1" {
				slide.VideoURL = ""
			}
		}
		public.Banner.Slides = content.Slides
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

func (h *Handler) AdminSponsorPlacement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var placement savedPlacement
	if err := placement.scan(h.pool.QueryRow(r.Context(), readSavedPlacement, sponsorImagePath, sponsorVideoPath)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load sponsor placement")
		return
	}
	httpx.JSON(w, http.StatusOK, placement)
}

type placementInput struct {
	Button struct {
		Enabled *bool `json:"enabled"`
	} `json:"button"`
	Banner struct {
		Enabled         *bool              `json:"enabled"`
		RotationSeconds int                `json:"rotation_seconds"`
		Eligibility     *bannerEligibility `json:"eligibility"`
	} `json:"banner"`
	Locales           map[string]*localizedPlacement `json:"locales"`
	ExpectedUpdatedAt time.Time                      `json:"expected_updated_at"`
	// Older dashboard tabs omit all video URLs on save. Reject that change
	// when the current placement has clips, even if another locale was edited.
	SupportsVideo bool `json:"supports_video"`
}

func (in *placementInput) videoDigests() ([]string, error) {
	var ids []string
	for _, content := range in.Locales {
		for _, slide := range content.Slides {
			if slide.VideoURL == "" {
				continue
			}
			id, ok := sponsorVideoDigest(slide.VideoURL)
			if !ok {
				return nil, errors.New("choose an uploaded MP4 for each video ad")
			}
			if !slices.Contains(ids, id) {
				ids = append(ids, id)
			}
		}
	}
	return ids, nil
}

func (in *placementInput) normalize() ([]string, error) {
	if in.Button.Enabled == nil || in.Banner.Enabled == nil {
		return nil, errors.New("choose whether the button and banner are enabled")
	}
	if in.ExpectedUpdatedAt.IsZero() || !in.ExpectedUpdatedAt.Equal(in.ExpectedUpdatedAt.Truncate(time.Microsecond)) {
		return nil, errors.New("provide the current updated_at timestamp as expected_updated_at")
	}
	if in.Banner.RotationSeconds < 3 || in.Banner.RotationSeconds > 30 {
		return nil, errors.New("banner rotation must be between 3 and 30 seconds")
	}
	if rules := in.Banner.Eligibility; rules != nil {
		if rules.MinDays < 1 || rules.MinDays > 365 || rules.MinActiveDays < 1 || rules.MinActiveDays > 365 {
			return nil, errors.New("days since onboarding and active days must each be between 1 and 365")
		}
		if rules.MinTallies < 1 || rules.MinTallies > 10000 {
			return nil, errors.New("minimum saved tallies must be between 1 and 10000")
		}
	}
	if len(in.Locales) != len(placementLocales) {
		return nil, errors.New("provide English, Dari, and Pashto placement settings")
	}
	seen := make(map[string]bool)
	var digests []string
	for _, locale := range placementLocales {
		content := in.Locales[locale]
		if content == nil {
			return nil, errors.New("provide English, Dari, and Pashto placement settings")
		}
		content.ButtonLabel = strings.TrimSpace(content.ButtonLabel)
		if utf8.RuneCountInString(content.ButtonLabel) > 32 || strings.ContainsRune(content.ButtonLabel, 0) {
			return nil, errors.New("each button label must contain at most 32 characters")
		}
		if len(content.Slides) > 8 {
			return nil, errors.New("the banner supports up to 8 slides per language")
		}
		if content.Slides == nil {
			content.Slides = []placementSlide{}
		}
		for i := range content.Slides {
			slide := &content.Slides[i]
			slide.TrackingID = "" // The database assigns this when the placement is saved.
			slide.DestinationURL = strings.TrimSpace(slide.DestinationURL)
			if !validWebURL(slide.DestinationURL) {
				return nil, errors.New("each slide needs a valid HTTP or HTTPS destination URL of at most 2048 bytes")
			}
			digest, ok := strings.CutPrefix(slide.ImageURL, sponsorImagePath)
			if !ok || !validImageDigest(digest) {
				return nil, errors.New("upload an image for each slide")
			}
			if !seen[digest] {
				digests = append(digests, digest)
				seen[digest] = true
			}
		}
	}
	if *in.Banner.Enabled && len(digests) == 0 {
		return nil, errors.New("add a slide in at least one language before enabling the banner")
	}
	return digests, nil
}

func validWebURL(raw string) bool {
	if len(raw) > 2048 || strings.ContainsAny(raw, " \\") {
		return false
	}
	parsed, err := url.Parse(raw)
	return err == nil && parsed.Hostname() != "" && parsed.User == nil &&
		(parsed.Scheme == "https" || parsed.Scheme == "http")
}

func (h *Handler) SaveSponsorPlacement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	// Up to 24 2048-byte URLs, including escaped JSON characters.
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 320<<10))
	decoder.DisallowUnknownFields()
	var input placementInput
	if err := decoder.Decode(&input); err != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid sponsor placement data")
		return
	}
	digests, err := input.normalize()
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	videoIDs, err := input.videoDigests()
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(videoIDs) > 0 {
		var found int
		if err := h.pool.QueryRow(r.Context(), "SELECT count(*) FROM sponsor_videos WHERE digest = ANY($1)", videoIDs).Scan(&found); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not verify the banner videos")
			return
		}
		if found != len(videoIDs) {
			httpx.Error(w, http.StatusBadRequest, "one or more videos could not be found. Upload them again.")
			return
		}
	}
	if len(digests) > 0 {
		// Assets are immutable. An upload can be retried and does not publish a slide.
		rows, err := h.pool.Query(r.Context(), `
			SELECT digest, aspect_ratio, COALESCE($2::text || poster_digest, '')
			FROM sponsor_images WHERE digest = ANY($1)`, digests, sponsorImagePath)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not verify the banner images")
			return
		}
		var digest string
		var artwork sponsorArtwork
		images := make(map[string]sponsorArtwork, len(digests))
		_, err = pgx.ForEachRow(rows, []any{&digest, &artwork.AspectRatio, &artwork.PosterURL}, func() error {
			images[sponsorImagePath+digest] = artwork
			return nil
		})
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not verify the banner images")
			return
		}
		if len(images) != len(digests) {
			httpx.Error(w, http.StatusBadRequest, "one or more banner images could not be found. Upload them again.")
			return
		}
		for _, content := range input.Locales {
			for i := range content.Slides {
				slide := &content.Slides[i]
				image := images[slide.ImageURL]
				slide.AspectRatio, slide.PosterURL = image.AspectRatio, image.PosterURL
			}
		}
	}
	// An older dashboard may still be open. Preserve the current thresholds
	// when that dashboard updates artwork or visibility without sending them.
	var minDays, minTallies, minActiveDays *int
	if rules := input.Banner.Eligibility; rules != nil {
		minDays, minTallies, minActiveDays = &rules.MinDays, &rules.MinTallies, &rules.MinActiveDays
	}
	var placement savedPlacement
	ctx := r.Context()
	err = pgx.BeginFunc(ctx, h.pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			UPDATE sponsor_placement
			SET button_enabled=$1, banner_enabled=$2, rotation_seconds=$3, locale_settings=$4,
				banner_min_days=COALESCE($6, banner_min_days),
				banner_min_tallies=COALESCE($7, banner_min_tallies),
				banner_min_active_days=COALESCE($8, banner_min_active_days),
				updated_at=GREATEST(NOW(), updated_at + INTERVAL '1 microsecond')
			WHERE singleton AND updated_at=$5
			  AND ($9 OR NOT EXISTS (
				SELECT 1 FROM sponsor_banner_ads WHERE position IS NOT NULL AND video_digest IS NOT NULL
			  ))`, *input.Button.Enabled, *input.Banner.Enabled, input.Banner.RotationSeconds,
			input.Locales, input.ExpectedUpdatedAt, minDays, minTallies, minActiveDays, input.SupportsVideo)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return pgx.ErrNoRows
		}
		// Read after the trigger has updated the archive, while the placement
		// is still locked against another editor's save.
		return placement.scan(tx.QueryRow(ctx, readSavedPlacement, sponsorImagePath, sponsorVideoPath))
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		httpx.Error(w, http.StatusConflict, "sponsor placement has changed. Refresh the dashboard and try again.")
	case err != nil:
		httpx.Error(w, http.StatusInternalServerError, "could not save sponsor placement")
	default:
		httpx.JSON(w, http.StatusOK, placement)
	}
}
