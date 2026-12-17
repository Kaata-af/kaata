package vaults

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
)

func (h *Handler) SetTransactionPermission(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vault := vaultIDFromURL(w, r)
	if vault == "" {
		return
	}
	target, err := uuid.Parse(chi.URLParam(r, "account_id"))
	var body struct {
		Allow *bool `json:"can_access_transactions"`
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if err != nil || d.Decode(&body) != nil || body.Allow == nil || d.Decode(&struct{}{}) != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "member account and can_access_transactions are required")
		return
	}
	if err := h.svc.SetTransactionPermission(r.Context(), vault, claims.AccountID, target.String(), *body.Allow); err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"account_id": target.String(), "can_access_transactions": *body.Allow})
}

// SetTransactionPermission is deliberately independent of the permissions
// to manage staff and custom roles. Even a manager cannot opt themselves in.
func (s *Service) SetTransactionPermission(ctx context.Context, vault, owner, target string, allow bool) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockActiveAccounts(ctx, tx, owner, target); err != nil {
		return err
	}
	if err := credit.Lock(ctx, tx, vault); err != nil {
		return err
	}
	if err := requireOwner(ctx, tx, vault, owner); err != nil {
		return err
	}
	var id int64
	var old bool
	err = tx.QueryRow(ctx, `SELECT m.id, m.can_access_transactions
	 FROM vault_members m JOIN accounts a ON a.id=m.account_id
	 JOIN vaults v USING (vault_id) JOIN accounts o ON o.id=$3::uuid
	 WHERE m.vault_id=$1::uuid AND m.account_id=$2::uuid AND m.role<>'owner'
	 AND m.revoked_at IS NULL AND m.accepted_at IS NOT NULL
	 AND v.archived_at IS NULL AND v.purged_at IS NULL
	 AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL AND o.disabled_at IS NULL
	 FOR UPDATE OF m`, vault, target, owner).Scan(&id, &old)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrTargetNotMember
	}
	if err != nil {
		return err
	}
	if old == allow {
		return tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, "UPDATE vault_members SET can_access_transactions=$2 WHERE id=$1", id, allow); err != nil {
		return err
	}
	if _, err := writeAudit(ctx, tx, vault, &owner, "transaction_permission_changed", &target,
		map[string]any{"from": old, "to": allow}); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.invalidateMembership(vault, target)
	return nil
}
