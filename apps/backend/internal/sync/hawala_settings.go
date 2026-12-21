package sync

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

var errHawalaSettingsConflict = errors.New("Hawala settings changed. Reload them before saving.")

type hawalaPreferences struct {
	Format          string `json:"format"`
	Calendar        string `json:"calendar"`
	AmountMode      string `json:"amount_mode,omitempty"`
	Company         string `json:"company"`
	Phones          string `json:"phones"`
	Office          string `json:"office"`
	Note            string `json:"note"`
	Logo            string `json:"logo"`
	IncludeContacts bool   `json:"include_contacts"`
}

type hawalaSettings struct {
	Revision int64 `json:"revision"`
	hawalaPreferences
}

// Only embedded raster images can be included in a receipt. Check the
// dimensions before decompressing pixels, then reject incomplete files.
func validHawalaLogo(logo string) bool {
	if logo == "" {
		return true
	}
	if len(logo) > 180000 || strings.ContainsAny(logo, "\r\n") {
		return false
	}
	header, encoded, ok := strings.Cut(logo, ",")
	if !ok {
		return false
	}
	config, decode := jpeg.DecodeConfig, jpeg.Decode
	switch header {
	case "data:image/jpeg;base64":
	case "data:image/png;base64":
		config, decode = png.DecodeConfig, png.Decode
	default:
		return false
	}
	data, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(data) == 0 {
		return false
	}
	size, err := config(bytes.NewReader(data))
	if err != nil || size.Width < 1 || size.Width > 2048 || size.Height < 1 || size.Height > 2048 {
		return false
	}
	pixels := bytes.NewReader(data)
	_, err = decode(pixels)
	return err == nil && pixels.Len() == 0
}

func parseHawalaSettings(raw []byte, s *hawalaSettings) bool {
	var mode *string
	if !decodeBookObject(raw, map[string]any{
		"revision": &s.Revision, "format": &s.Format, "calendar": &s.Calendar,
		"amount_mode": &mode,
		"company":     &s.Company, "phones": &s.Phones, "office": &s.Office, "note": &s.Note,
		"logo": &s.Logo, "include_contacts": &s.IncludeContacts,
	}, "amount_mode") {
		return false
	}
	// An absent mode must remain absent until the database merges the PUT.
	s.AmountMode = ""
	if mode != nil {
		if *mode != "commission" && *mode != "sides" {
			return false
		}
		s.AmountMode = *mode
	}
	return s.Revision >= 0 && s.Revision < maxJavaScriptSafeInteger &&
		(s.Format == "image" || s.Format == "text") && validHawalaCalendar(s.Calendar) &&
		hawalaText(s.Company, 100, false) && hawalaText(s.Phones, 100, false) &&
		hawalaText(s.Office, 180, false) && hawalaText(s.Note, 140, false) && validHawalaLogo(s.Logo)
}

// Both reads and writes expose the committed preference, including the
// original commission-based entry mode for rows saved by older clients.
func (s *hawalaSettings) scan(row pgx.Row) error {
	if err := row.Scan(&s.Revision, &s.hawalaPreferences); err != nil {
		return err
	}
	if s.AmountMode == "" {
		s.AmountMode = "commission"
	}
	return nil
}

func (h *Handler) HawalaSettings(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
		return
	}
	vault := chi.URLParam(r, "vault_id")
	if !ledgerUUID(vault) {
		httpx.Error(w, http.StatusBadRequest, "invalid book")
		return
	}
	write := r.Method == http.MethodPut
	var settings hawalaSettings
	if write {
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 192<<10))
		if err != nil || !parseHawalaSettings(raw, &settings) {
			httpx.ErrorCode(w, http.StatusBadRequest, "invalid_hawala_settings", "Invalid hawala settings.")
			return
		}
	}
	ctx := r.Context()
	account := claims.AccountID
	result, err := h.svc.withBookAccess(ctx, vault, account, claims.InstallID, write, "", func(tx pgx.Tx, _ []string) (any, bool, error) {
		if !write {
			err := settings.scan(tx.QueryRow(ctx, `SELECT revision,data FROM hawala_settings WHERE vault_id=$1 AND account_id=$2`,
				vault, account))
			if errors.Is(err, pgx.ErrNoRows) {
				// Let the client choose locale-specific defaults until the first save.
				return map[string]int64{"revision": 0}, false, nil
			}
			return settings, false, err
		}
		err := saveHawalaSettings(ctx, tx, vault, account, &settings)
		// A private preference change should never broadcast a book change.
		return settings, false, err
	})
	if errors.Is(err, errHawalaSettingsConflict) {
		httpx.ErrorCode(w, http.StatusConflict, "hawala_settings_conflict", err.Error())
		return
	}
	writeTransactionResponse(w, result, err)
}

func saveHawalaSettings(ctx context.Context, tx pgx.Tx, vault, account string, settings *hawalaSettings) error {
	var row pgx.Row
	if settings.Revision == 0 {
		row = tx.QueryRow(ctx, `INSERT INTO hawala_settings(vault_id,account_id,revision,data)
			VALUES ($1,$2,1,$3) ON CONFLICT (vault_id,account_id) DO NOTHING RETURNING revision,data`,
			vault, account, settings.hawalaPreferences)
	} else {
		// The revision guard and merge are atomic. Every other key is
		// required, so a legacy PUT preserves only the omitted amount mode.
		row = tx.QueryRow(ctx, `UPDATE hawala_settings SET revision=revision+1,data=data || $3::jsonb
			WHERE vault_id=$1 AND account_id=$2 AND revision=$4 RETURNING revision,data`,
			vault, account, settings.hawalaPreferences, settings.Revision)
	}
	err := settings.scan(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return errHawalaSettingsConflict
	}
	return err
}
