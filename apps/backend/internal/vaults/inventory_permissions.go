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
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var errInvalidInventoryAccess = errors.New("inventory access is unavailable for this role")

func (h *Handler) SetInventoryAccess(w http.ResponseWriter, r *http.Request) {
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
		Access rolepolicy.InventoryAccess `json:"inventory_access"`
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if err != nil || d.Decode(&body) != nil || d.Decode(&struct{}{}) != io.EOF ||
		!rolepolicy.EditableInventoryAccess(body.Access) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_inventory_access", "choose hidden, view, use or manage")
		return
	}
	err = h.svc.SetInventoryAccess(r.Context(), vault, claims.AccountID, target.String(), body.Access)
	if errors.Is(err, errInvalidInventoryAccess) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_inventory_access", err.Error())
		return
	}
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"account_id": target.String(), "inventory_access": body.Access})
}

// SetInventoryAccess uses the same book lock as stock writes and membership
// changes. A manager can only use inventory with a grant from the owner.
func (s *Service) SetInventoryAccess(ctx context.Context, vault, owner, target string, access rolepolicy.InventoryAccess) error {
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
	var role string
	var old rolepolicy.InventoryAccess
	err = tx.QueryRow(ctx, `SELECT m.id, m.role, COALESCE(m.inventory_access,'legacy')
	 FROM vault_members m JOIN accounts a ON a.id=m.account_id
	 JOIN vaults v USING (vault_id)
	 WHERE m.vault_id=$1::uuid AND m.account_id=$2::uuid AND m.role<>'owner'
	 AND m.revoked_at IS NULL AND m.accepted_at IS NOT NULL
	 AND v.archived_at IS NULL AND v.purged_at IS NULL
	 AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
	 FOR UPDATE OF m`, vault, target).Scan(&id, &role, &old)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrTargetNotMember
	}
	if err != nil {
		return err
	}
	if !rolepolicy.EditableInventoryAccess(access) || rolepolicy.InventoryAccessForRole(role, access) != access {
		return errInvalidInventoryAccess
	}
	if old == access {
		return tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, "UPDATE vault_members SET inventory_access=$2 WHERE id=$1", id, access); err != nil {
		return err
	}
	if _, err := writeAudit(ctx, tx, vault, &owner, "inventory_access_changed", &target,
		map[string]any{"from": old, "to": access}); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.invalidateMembership(vault, target)
	return nil
}
