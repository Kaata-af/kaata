package sponsors

import (
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

type accountAds struct {
	Mode        string     `json:"mode"`
	TrackingIDs []string   `json:"tracking_ids"`
	Pro         bool       `json:"pro"`
	UpdatedAt   *time.Time `json:"updated_at"`
}

const readAccountAds = `
	SELECT COALESCE(o.mode, 'default'), COALESCE(o.tracking_ids, '{}'),
	       EXISTS (SELECT 1 FROM active_kaata_pro WHERE account_id=a.id), o.updated_at
	FROM accounts a LEFT JOIN sponsor_account_ads o ON o.account_id=a.id
	WHERE a.id=$1::uuid AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL`

func (a *accountAds) scan(row pgx.Row) error {
	return row.Scan(&a.Mode, &a.TrackingIDs, &a.Pro, &a.UpdatedAt)
}

func adAccount(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	w.Header().Set("Cache-Control", "no-store")
	id, err := uuid.Parse(chi.URLParam(r, "account_id"))
	if err != nil || id == uuid.Nil {
		httpx.Error(w, http.StatusBadRequest, "invalid account ID")
		return uuid.Nil, false
	}
	return id, true
}

func (h *Handler) AdminAccountAds(w http.ResponseWriter, r *http.Request) {
	id, ok := adAccount(w, r)
	if !ok {
		return
	}
	var result accountAds
	err := result.scan(h.pool.QueryRow(r.Context(), readAccountAds, id))
	writeAccountAds(w, result, err)
}

type accountAdsInput struct {
	Mode              string     `json:"mode"`
	TrackingIDs       []string   `json:"tracking_ids"`
	ExpectedUpdatedAt *time.Time `json:"expected_updated_at"`
}

func (in accountAdsInput) valid() bool {
	switch in.Mode {
	case "default", "off":
		return len(in.TrackingIDs) == 0
	case "selected":
		if len(in.TrackingIDs) == 0 || len(in.TrackingIDs) > 8*len(placementLocales) {
			return false
		}
		seen := make(map[string]bool)
		for _, id := range in.TrackingIDs {
			if !validImageDigest(id) || seen[id] {
				return false
			}
			seen[id] = true
		}
		return true
	default:
		return false
	}
}

var (
	errAccountAdsStale = errors.New("account ad settings changed")
	errBannerRemoved   = errors.New("selected banner is no longer available for updated apps")
)

func (h *Handler) SaveAccountAds(w http.ResponseWriter, r *http.Request) {
	id, ok := adAccount(w, r)
	if !ok {
		return
	}
	var input accountAdsInput
	if !readAdInput(w, r, &input) || !input.valid() {
		httpx.Error(w, http.StatusBadRequest, "invalid account ad settings")
		return
	}
	ctx := r.Context()
	var result accountAds
	err := pgx.BeginFunc(ctx, h.pool, func(tx pgx.Tx) error {
		// Serialize even a first edit (there may be no settings row yet).
		var locked int
		if err := tx.QueryRow(ctx, `SELECT 1 FROM accounts WHERE id=$1 AND disabled_at IS NULL
			AND pending_delete_at IS NULL FOR NO KEY UPDATE`, id).Scan(&locked); err != nil {
			return err
		}
		if err := result.scan(tx.QueryRow(ctx, readAccountAds, id)); err != nil {
			return err
		}
		if (result.UpdatedAt == nil) != (input.ExpectedUpdatedAt == nil) ||
			(result.UpdatedAt != nil && !result.UpdatedAt.Equal(*input.ExpectedUpdatedAt)) {
			return errAccountAdsStale
		}
		if input.Mode == "selected" {
			// The selection applies only to updated apps. Hold a shared lock
			// so a concurrent placement edit cannot invalidate these choices.
			var count int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM (
				SELECT 1 FROM sponsor_banner_ads WHERE tracking_id=ANY($1)
				AND position IS NOT NULL AND app_audience <> $2 FOR SHARE
			) current_ads`, input.TrackingIDs, legacyAppAudience).Scan(&count); err != nil {
				return err
			}
			if count != len(input.TrackingIDs) {
				return errBannerRemoved
			}
		}
		result.Mode = input.Mode
		result.TrackingIDs = input.TrackingIDs
		if result.TrackingIDs == nil {
			result.TrackingIDs = []string{}
		}
		return tx.QueryRow(ctx, `
			INSERT INTO sponsor_account_ads(account_id, mode, tracking_ids) VALUES ($1, $2, $3)
			ON CONFLICT (account_id) DO UPDATE SET mode=EXCLUDED.mode, tracking_ids=EXCLUDED.tracking_ids,
			updated_at=GREATEST(NOW(), sponsor_account_ads.updated_at + INTERVAL '1 microsecond')
			RETURNING updated_at`, id, result.Mode, result.TrackingIDs).Scan(&result.UpdatedAt)
	})
	writeAccountAds(w, result, err)
}

func writeAccountAds(w http.ResponseWriter, result accountAds, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		httpx.Error(w, http.StatusNotFound, "account unavailable")
	case errors.Is(err, errAccountAdsStale), errors.Is(err, errBannerRemoved):
		httpx.Error(w, http.StatusConflict, err.Error()+". Refresh and try again.")
	case err != nil:
		httpx.Error(w, http.StatusInternalServerError, "account ad settings unavailable")
	default:
		httpx.JSON(w, http.StatusOK, result)
	}
}
