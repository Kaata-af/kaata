package sync

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

var errHawalaUpgrade = errors.New("update and sync Kaata on signed-in phones before recording hawalas")

type hawalaBaseline struct {
	EventID string          `json:"event_id"`
	Payload json.RawMessage `json:"payload"`
}

// Pre-journal snapshot restores can lack the original signed creation locally.
// Return only previously downloaded ledger facts, never the private journal.
func (s *Service) hawalaBaselines(ctx context.Context, vault string, after int64) ([]hawalaBaseline, error) {
	rows, err := s.pool.Query(ctx, `SELECT event_id::text,payload FROM events
        WHERE vault_id=$1::uuid AND event_type='entry_created' AND redacted_at IS NULL
          AND payload ? 'hawala_id' AND server_seq <= $2 ORDER BY server_seq`, vault, after)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []hawalaBaseline{}
	for rows.Next() {
		var row hawalaBaseline
		if err := rows.Scan(&row.EventID, &row.Payload); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

// Check the whole book, not just the writer. A disconnected old installation
// can still have an editable, cached tally. Revoked sessions no longer count.
// A sign-in can precede the first device check-in, leaving platform unknown.
// Only a known browser can be excluded while we wait for a capable sync.
func requireCompatibleHawalaDevices(ctx context.Context, tx pgx.Tx, in PushInput) error {
	var incompatible bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (
        SELECT 1 FROM vault_members m
        JOIN installs i ON i.account_id=m.account_id
        WHERE m.vault_id=$1::uuid AND m.revoked_at IS NULL AND m.accepted_at IS NOT NULL
          AND i.account_deleted_at IS NULL AND i.platform IS DISTINCT FROM 'web'
          AND i.app_version IS DISTINCT FROM 'web'
          AND NOT i.hawala_v2 AND NOT vault_limited(m.vault_id,m.account_id)
          AND EXISTS (SELECT 1 FROM auth_credentials c WHERE c.install_id=i.install_id
            AND c.account_id=m.account_id AND c.revoked_at IS NULL)
    )`, in.VaultID).Scan(&incompatible)
	if err != nil {
		return err
	}
	if incompatible {
		return errHawalaUpgrade
	}
	return nil
}

// Only learn capability from authenticated sync requests. A downgrade resets
// it, and an old client rejoining after a write must never receive half a book.
func (h *Handler) allowHawalaSync(w http.ResponseWriter, r *http.Request, hasHawalas bool) bool {
	switch r.URL.Path {
	case "/v1/sync/pull", "/v1/sync/push", "/v1/sync/transfer", "/v1/sync/snapshot",
		"/v1/sync/hawala", "/v1/sync/hawala-change":
	default:
		return true
	}
	capable := r.Header.Get("X-Kaata-Hawala") == "2"
	if c, ok := auth.ClaimsFromContext(r.Context()); ok && c.InstallID != "" {
		_, err := h.svc.pool.Exec(r.Context(), `UPDATE installs SET hawala_v2=$3
            WHERE install_id=$1::uuid AND account_id=$2::uuid AND platform IS DISTINCT FROM 'web'
              AND app_version IS DISTINCT FROM 'web'
              AND hawala_v2 IS DISTINCT FROM $3`, c.InstallID, c.AccountID, capable)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "Could not check this phone's journal support")
			return false
		}
	}
	return !hasHawalas || requireHawalaJournalClient(w, r)
}

// A first posting may commit between checking book membership and reading
// a page or snapshot. Check the actual payload before writing any bytes.
func allowHawalaEvents(w http.ResponseWriter, r *http.Request, events []PulledEvent) bool {
	if r.Header.Get("X-Kaata-Hawala") == "2" {
		return true
	}
	for _, event := range events {
		if event.EventType != EventEntryCreated {
			continue
		}
		var p struct {
			HawalaID string `json:"hawala_id"`
		}
		if json.Unmarshal(event.Payload, &p) == nil && p.HawalaID != "" {
			return requireHawalaJournalClient(w, r)
		}
	}
	return true
}

func allowHawalaSnapshot(w http.ResponseWriter, r *http.Request, snapshot *SnapshotResponse) bool {
	if r.Header.Get("X-Kaata-Hawala") == "2" {
		return true
	}
	for _, entry := range snapshot.Entries {
		if entry.HawalaID != "" {
			return requireHawalaJournalClient(w, r)
		}
	}
	return allowHawalaEvents(w, r, snapshot.Events)
}
