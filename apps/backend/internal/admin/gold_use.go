package admin

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
)

// How much each person used Gold in the last 30 days, so the operator can remind
// the people who enjoy it and leave the others alone. Gold belongs to the person
// who uses it (internal/gold), so their own Inventory records, photos, voice
// notes and PDFs are what counts. The server cannot see who looks at combined
// charts. Only counts leave the database here.

const goldUseDays = 30

// The billing page shows without these numbers when they take longer than this.
const goldUseTimeout = "2s"

type GoldUse struct {
	AccountID string `json:"account_id"`
	// Days in Kabul on which they used Inventory or added a file.
	Days          int `json:"days"`
	InventoryDays int `json:"inventory_days"`
	Photos        int `json:"photos"`
	VoiceNotes    int `json:"voice_notes"`
	PDFs          int `json:"pdfs"`
}

// goldUse returns everybody who used Gold. Whoever is missing did not.
func (s *Service) goldUse(ctx context.Context) ([]GoldUse, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "SET LOCAL statement_timeout = '"+goldUseTimeout+"'"); err != nil {
		return nil, err
	}
	year, month, day := s.now().In(kabul).Date()
	first := time.Date(year, month, day-goldUseDays+1, 0, 0, 0, 0, kabul)
	// An upload that is still running has pending_until, and a file somebody
	// deleted again has removed_at.
	rows, err := tx.Query(ctx, `
		WITH used AS (
		  SELECT account_id, recorded_at AS at, 'inventory' AS what
		  FROM inventory_records WHERE account_id IS NOT NULL AND recorded_at >= $1
		  UNION ALL
		  SELECT account_id, recorded_at, 'inventory'
		  FROM book_transactions WHERE account_id IS NOT NULL AND recorded_at >= $1 AND stock <> '[]'::jsonb
		  UNION ALL
		  SELECT uploader_id, created_at, split_part(content_type, '/', 1)
		  FROM tally_attachments
		  WHERE uploader_id IS NOT NULL AND created_at >= $1 AND removed_at IS NULL AND pending_until IS NULL
		), days AS (
		  SELECT account_id,
		    COUNT(*) FILTER (WHERE what = 'inventory') AS inventory,
		    COUNT(*) FILTER (WHERE what = 'image') AS photos,
		    COUNT(*) FILTER (WHERE what = 'audio') AS voice_notes,
		    COUNT(*) FILTER (WHERE what = 'application') AS pdfs
		  FROM used GROUP BY account_id, (at AT TIME ZONE 'Asia/Kabul')::date
		)
		SELECT account_id::text, COUNT(*), COUNT(*) FILTER (WHERE inventory > 0),
		  SUM(photos)::bigint, SUM(voice_notes)::bigint, SUM(pdfs)::bigint
		FROM days GROUP BY account_id ORDER BY account_id
	`, first)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (GoldUse, error) {
		var use GoldUse
		err := row.Scan(&use.AccountID, &use.Days, &use.InventoryDays, &use.Photos, &use.VoiceNotes, &use.PDFs)
		return use, err
	})
}

// GoldUse — GET /v1/admin/gold-use.
func (h *Handler) GoldUse(w http.ResponseWriter, r *http.Request) {
	accounts, err := h.svc.goldUse(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "gold use is unavailable")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string][]GoldUse{"accounts": accounts})
}
