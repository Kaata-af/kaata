package sponsors

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

func noPlacement() sponsorPlacement {
	return sponsorPlacement{Banner: leaderboard{RotationSeconds: 6, Slides: []placementSlide{}}}
}

func (h *Handler) AccountSponsorPlacement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok || claims.AccountID == "" || claims.InstallID == "" {
		httpx.Error(w, http.StatusUnauthorized, "signed-in session required")
		return
	}
	// Identity always comes from the authenticated session, never the query.
	h.servePlacement(w, r, claims.InstallID, &claims.AccountID, r.URL.Query().Get("locale"))
}

func (h *Handler) GuestSponsorPlacement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Header.Get("Authorization") != "" {
		httpx.Error(w, http.StatusBadRequest, "use the account route when signed in")
		return
	}
	var guest struct {
		InstallID uuid.UUID `json:"install_id"`
		Locale    string    `json:"locale"`
	}
	if !readAdInput(w, r, &guest) || guest.InstallID == uuid.Nil {
		httpx.Error(w, http.StatusBadRequest, "invalid guest placement request")
		return
	}
	h.servePlacement(w, r, guest.InstallID.String(), nil, guest.Locale)
}

func readAdInput(w http.ResponseWriter, r *http.Request, input any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	return decoder.Decode(input) == nil && decoder.Decode(new(json.RawMessage)) == io.EOF
}

// Evaluate entitlement, the operator's rules and this language's carousel
// in a single snapshot. The only activity reads are the install row and at
// most a year of its indexed daily check-ins. No ledger or event scans.
//
// A phone that lost its session asks as a guest, often without the server
// having heard of a sign-out, so its credential may still look live. It gets
// the general banners unless the account it was last linked to is ad-free.
// Banners chosen for that account need its session: a guest gets nothing
// instead, and the empty answer never says which of these rules applied.
const readDecision = `
	SELECT p.button_enabled, p.rotation_seconds, p.locale_settings->$3::text,
	       COALESCE(o.mode, 'default'), COALESCE(o.tracking_ids, '{}'),
	       CASE WHEN NOT p.banner_enabled THEN false
	            WHEN NOT p.banner_requirements_enabled THEN true
	            WHEN (p.banner_min_days = 0 OR i.first_seen_at <= NOW() - INTERVAL '24 hours' * p.banner_min_days)
	              AND (p.banner_min_tallies = 0 OR i.usage_entries_created >= p.banner_min_tallies)
	            THEN CASE WHEN p.banner_min_active_days = 0 THEN true
	                      ELSE (SELECT COUNT(*) FROM install_active_days d
	                            WHERE d.install_id=i.install_id AND d.had_usage
	                              AND d.active_date BETWEEN (NOW() AT TIME ZONE 'UTC')::date - 364
	                                                    AND (NOW() AT TIME ZONE 'UTC')::date)
	                           >= p.banner_min_active_days
	                 END
	            ELSE false END
	FROM installs i
	CROSS JOIN sponsor_placement p
	LEFT JOIN sponsor_account_ads o ON o.account_id=i.account_id
	WHERE p.singleton AND i.install_id=$1::uuid AND i.has_onboarded
	  AND i.account_deleted_at IS NULL AND ($2::uuid IS NULL OR i.account_id=$2::uuid)
	  AND (CASE WHEN i.account_id IS NULL THEN
	             NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.install_id=i.install_id)
	            ELSE
	             EXISTS (SELECT 1 FROM accounts a WHERE a.id=i.account_id
	                     AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL)
	             AND NOT EXISTS (SELECT 1 FROM active_kaata_pro WHERE account_id=i.account_id)
	       END)
	  AND COALESCE(o.mode, 'default') <> 'off'
	  AND ($2::uuid IS NOT NULL OR COALESCE(o.mode, 'default') <> 'selected')`

func (h *Handler) servePlacement(w http.ResponseWriter, r *http.Request, install string, account *string, locale string) {
	if !slices.Contains(placementLocales[:], locale) {
		httpx.Error(w, http.StatusBadRequest, "choose a supported placement language")
		return
	}
	result, err := decidePlacement(r.Context(), h.pool, install, account, locale)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load sponsor placement")
		return
	}
	httpx.JSON(w, http.StatusOK, result)
}

// GuestBannerDestination lets the old Home notice render a text alternative
// for one known creative. It cannot select an account, bypass the live
// audience rules, or redirect the copy to a replacement campaign.
func GuestBannerDestination(ctx context.Context, pool *pgxpool.Pool, install, locale, trackingID string) (string, error) {
	if trackingID == "" || !slices.Contains(placementLocales[:], locale) {
		return "", nil
	}
	result, err := decidePlacement(ctx, pool, install, nil, locale)
	if err != nil {
		return "", err
	}
	for _, slide := range result.Banner.Slides {
		if slide.TrackingID == trackingID {
			return slide.DestinationURL, nil
		}
	}
	return "", nil
}

func decidePlacement(ctx context.Context, pool *pgxpool.Pool, install string, account *string, locale string) (sponsorPlacement, error) {
	result := noPlacement()
	var content localizedPlacement
	var mode string
	var selected []string
	var eligible bool
	err := pool.QueryRow(ctx, readDecision, install, account, locale).
		Scan(&result.Button.Enabled, &result.Banner.RotationSeconds, &content, &mode, &selected, &eligible)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// Pro, opted out, retired or no proven binding. Do not reveal why.
		return noPlacement(), nil
	case err != nil:
		return noPlacement(), err
	default:
		result.Button.Label = content.ButtonLabel
		if eligible {
			result.Banner.Slides = selectSlides(content.Slides, modernAppAudience, mode, selected)
			result.Banner.Enabled = len(result.Banner.Slides) != 0
		}
	}
	return result, nil
}

// Only the server chooses and orders creatives. A removed selection or
// missing translation never widens the audience to the default rotation.
func selectSlides(slides []placementSlide, audience appAudience, mode string, selected []string) []placementSlide {
	out := make([]placementSlide, 0, len(slides))
	for _, slide := range slides {
		if slide.AppAudience != "" && slide.AppAudience != audience {
			continue
		}
		if (mode == "default" && !slide.SelectedOnly) ||
			(mode == "selected" && slices.Contains(selected, slide.TrackingID)) {
			slide.SelectedOnly = false // Audience settings are admin-only.
			slide.AppAudience = ""
			out = append(out, slide)
		}
	}
	fillLegacyAspectRatios(out)
	return out
}
