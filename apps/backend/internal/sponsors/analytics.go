package sponsors

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/httpx"
)

type sponsorEvent struct {
	EventID    uuid.UUID `json:"event_id"`
	TrackingID string    `json:"tracking_id"`
	Kind       string    `json:"kind"`
	OccurredAt time.Time `json:"occurred_at"`
}

type sponsorEventBatch struct {
	ViewerID uuid.UUID      `json:"viewer_id"`
	Events   []sponsorEvent `json:"events"`
}

func (h *Handler) RecordSponsorEvents(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var batch sponsorEventBatch
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&batch); err != nil || decoder.Decode(new(json.RawMessage)) != io.EOF ||
		batch.ViewerID == uuid.Nil || len(batch.Events) == 0 || len(batch.Events) > 50 {
		httpx.Error(w, http.StatusBadRequest, "invalid sponsor event batch")
		return
	}
	for _, event := range batch.Events {
		if event.EventID == uuid.Nil || !validImageDigest(event.TrackingID) || event.OccurredAt.IsZero() ||
			(event.Kind != "impression" && event.Kind != "click" && event.Kind != "video_play" && event.Kind != "video_complete") {
			httpx.Error(w, http.StatusBadRequest, "invalid sponsor event")
			return
		}
	}

	// A dedicated random app token gives us distinct counts across banners
	// without joining to accounts, installs or financial data.
	viewer := sha256.Sum256([]byte("kaata:sponsor-viewer:" + batch.ViewerID.String()))
	// A retry may contain events for a slide that was removed while offline.
	// Accept recent events up to its stop time, with a little clock tolerance.
	// Ignore stale or unknown IDs independently so other events still land.
	_, err := h.pool.Exec(r.Context(), `
		INSERT INTO sponsor_banner_events (event_id, ad_id, viewer_hash, kind, occurred_at)
		SELECT e.event_id, a.id, $1, e.kind, LEAST(e.occurred_at, NOW())
		FROM jsonb_to_recordset($2::jsonb) e(event_id uuid, tracking_id text, kind text, occurred_at timestamptz)
		JOIN sponsor_banner_ads a ON a.tracking_id = e.tracking_id
		WHERE e.occurred_at BETWEEN NOW() - INTERVAL '7 days' AND NOW() + INTERVAL '5 minutes'
		  AND (a.active OR e.occurred_at <= a.stopped_at + INTERVAL '5 minutes')
		  AND (e.kind IN ('impression', 'click') OR a.video_digest IS NOT NULL)
		ON CONFLICT (event_id) DO NOTHING`, viewer[:], batch.Events)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record sponsor events")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type sponsorCounts struct {
	Impressions        int64 `json:"impressions"`
	Clicks             int64 `json:"clicks"`
	UniqueViewers      int64 `json:"unique_viewers"`
	UniqueClickers     int64 `json:"unique_clickers"`
	VideoPlays         int64 `json:"video_plays"`
	UniqueVideoViewers int64 `json:"unique_video_viewers"`
	VideoCompletions   int64 `json:"video_completions"`
}

type sponsorDay struct {
	Date string `json:"date"`
	sponsorCounts
}

type sponsorAd struct {
	TrackingID     string `json:"tracking_id"`
	Locale         string `json:"locale"`
	ImageURL       string `json:"image_url"`
	PosterURL      string `json:"poster_url,omitempty"`
	VideoURL       string `json:"video_url,omitempty"`
	DestinationURL string `json:"destination_url"`
	Active         bool   `json:"active"`
	sponsorCounts
}

type sponsorAnalytics struct {
	Days   int           `json:"days"`
	Totals sponsorCounts `json:"totals"`
	Daily  []sponsorDay  `json:"daily"`
	Ads    []sponsorAd   `json:"ads"`
}

func (h *Handler) AdminSponsorAnalytics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	days := 30
	if raw := r.URL.Query().Get("days"); raw != "" {
		days, _ = strconv.Atoi(raw)
	}
	if days != 1 && days != 7 && days != 30 && days != 90 {
		httpx.Error(w, http.StatusBadRequest, "days must be 1, 7, 30 or 90")
		return
	}
	report, err := h.sponsorAnalytics(r.Context(), days, time.Now())
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load sponsor analytics")
		return
	}
	httpx.JSON(w, http.StatusOK, report)
}

func (h *Handler) sponsorAnalytics(ctx context.Context, days int, now time.Time) (sponsorAnalytics, error) {
	report := sponsorAnalytics{Days: days, Daily: make([]sponsorDay, days), Ads: []sponsorAd{}}
	kabul := time.FixedZone("Asia/Kabul", 4*60*60+30*60)
	year, month, day := now.In(kabul).Date()
	start := time.Date(year, month, day-days+1, 0, 0, 0, 0, kabul)
	byDate := make(map[string]*sponsorDay, days)
	for i := range report.Daily {
		date := start.AddDate(0, 0, i).Format(time.DateOnly)
		report.Daily[i].Date = date
		byDate[date] = &report.Daily[i]
	}
	// Count each unique independently over the whole period, per day and
	// per ad, in one snapshot. Keep current slides even with zero events.
	rows, err := h.pool.Query(ctx, `
		WITH metrics AS (
			SELECT ad_id, (occurred_at AT TIME ZONE 'Asia/Kabul')::date AS day,
			       COUNT(*) FILTER (WHERE kind='impression') AS impressions,
			       COUNT(*) FILTER (WHERE kind='click') AS clicks,
			       COUNT(DISTINCT viewer_hash) FILTER (WHERE kind='impression') AS viewers,
			       COUNT(DISTINCT viewer_hash) FILTER (WHERE kind='click') AS clickers,
			       COUNT(*) FILTER (WHERE kind='video_play') AS plays,
			       COUNT(DISTINCT viewer_hash) FILTER (WHERE kind='video_play') AS video_viewers,
			       COUNT(*) FILTER (WHERE kind='video_complete') AS completions
			FROM sponsor_banner_events
			WHERE occurred_at >= $1 AND occurred_at <= $2
			GROUP BY GROUPING SETS ((), (day), (ad_id))
		)
		SELECT COALESCE(to_char(m.day, 'YYYY-MM-DD'), ''), COALESCE(a.tracking_id, ''),
		       COALESCE(a.locale, ''), COALESCE(a.image_url, ''), COALESCE(a.destination_url, ''), COALESCE(a.active, FALSE),
		       COALESCE($3::text || i.poster_digest, ''), COALESCE($4::text || a.video_digest || '.mp4', ''),
		       COALESCE(m.impressions, 0), COALESCE(m.clicks, 0), COALESCE(m.viewers, 0), COALESCE(m.clickers, 0),
		       COALESCE(m.plays, 0), COALESCE(m.video_viewers, 0), COALESCE(m.completions, 0)
		FROM metrics m FULL JOIN sponsor_banner_ads a ON a.id = m.ad_id
		LEFT JOIN sponsor_images i ON a.image_url = $3::text || i.digest
		WHERE a.position IS NOT NULL OR m.impressions IS NOT NULL
		ORDER BY a.position IS NULL, a.locale, a.position, a.id`, start, now, sponsorImagePath, sponsorVideoPath)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var date string
		var ad sponsorAd
		if err := rows.Scan(&date, &ad.TrackingID, &ad.Locale, &ad.ImageURL, &ad.DestinationURL, &ad.Active, &ad.PosterURL, &ad.VideoURL,
			&ad.Impressions, &ad.Clicks, &ad.UniqueViewers, &ad.UniqueClickers, &ad.VideoPlays, &ad.UniqueVideoViewers, &ad.VideoCompletions); err != nil {
			return report, err
		}
		switch {
		case ad.TrackingID != "":
			report.Ads = append(report.Ads, ad)
		case date != "":
			byDate[date].sponsorCounts = ad.sponsorCounts
		default:
			report.Totals = ad.sponsorCounts
		}
	}
	return report, rows.Err()
}
