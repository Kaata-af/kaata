package sync

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
)

// Protect independent APIs as well as signed sync. Checking a role before
// disclosing compatibility avoids leaking converted books to nonmembers.
func (h *Handler) RialGate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, ok := auth.ClaimsFromContext(r.Context())
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		path := r.URL.Path
		v := r.URL.Query().Get("vault_id")
		if rest, ok := strings.CutPrefix(path, "/v1/vaults/"); ok {
			v, _, _ = strings.Cut(rest, "/")
		}
		write := r.Method != "GET" && r.Method != "HEAD"
		// Credit settings (including the 2 MiB notifications endpoint) use
		// only the query ID. Never consume those bodies here. Only pushes
		// have a body-scoped vault, and almost all accounts can bypass decoding.
		if write && strings.HasPrefix(path, "/v1/sync/") && r.Body != nil &&
			!strings.HasPrefix(path, "/v1/sync/credit-") && path != "/v1/sync/rial-toman" && path != "/v1/sync/live-ticket" {
			var switched bool
			err := h.svc.pool.QueryRow(r.Context(), `SELECT EXISTS (
				SELECT 1 FROM vault_members m JOIN rial_switches s USING(vault_id)
				WHERE m.account_id=$1 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)`, c.AccountID).Scan(&switched)
			if err != nil {
				httpx.Error(w, 503, "could not verify book")
				return
			}
			if !switched {
				next.ServeHTTP(w, r.WithContext(credit.WithUnswitchedBooks(r.Context())))
				return
			}
			raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxCompressedBodyBytes))
			if err != nil {
				httpx.Error(w, 413, "invalid request")
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(raw))
			data, err := readMaybeGzipped(r)
			if err != nil {
				httpx.Error(w, 400, "invalid request")
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(raw))
			var body struct {
				Vault string `json:"vault_id"`
			}
			if json.Unmarshal(data, &body) == nil && body.Vault != "" {
				if v != "" && !strings.EqualFold(v, body.Vault) {
					httpx.Error(w, 400, "conflicting book IDs")
					return
				}
				v = body.Vault
			}
		}
		if _, err := uuid.Parse(v); err != nil {
			next.ServeHTTP(w, r)
			return
		}
		var version int64
		err := h.svc.pool.QueryRow(r.Context(), `SELECT COALESCE(MAX(seq),0) FROM rial_switches s WHERE vault_id=$1 AND EXISTS(SELECT 1 FROM vault_members m WHERE m.vault_id=s.vault_id AND m.account_id=$2 AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL)`, v, c.AccountID).Scan(&version)
		if err != nil {
			httpx.Error(w, 503, "could not verify book")
			return
		}
		if version > 0 && r.Header.Get("X-Kaata-Rial-Toman") != "1" {
			httpx.ErrorCode(w, 426, "rial_upgrade_required", "Update Kaata to sync this book")
			return
		}
		if write && path != "/v1/sync/rial-toman" {
			if version > 0 && r.Header.Get("X-Kaata-Book-Version") != strconv.FormatInt(version, 10) {
				httpx.ErrorCode(w, 409, "book_changed", "Refresh this book before saving")
				return
			}
			r = r.WithContext(credit.WithBookVersion(r.Context(), v, version))
		}
		next.ServeHTTP(w, r)
	})
}
