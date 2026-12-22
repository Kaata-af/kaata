package vaults

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
)

// SetLastWebVault remembers a selection for this account across browser logins.
// A browser migrating an old local preference can seed only an empty choice.
func (h *Handler) SetLastWebVault(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	var body struct {
		VaultID string `json:"vault_id"`
		IfUnset *bool  `json:"if_unset"`
	}
	// Omission means false. Reject null rather than turning a seed into an overwrite.
	body.IfUnset = new(bool)
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if d.Decode(&body) != nil || body.IfUnset == nil || d.Decode(&struct{}{}) != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid json body")
		return
	}
	vault, err := uuid.Parse(body.VaultID)
	if err != nil || vault == uuid.Nil {
		httpx.Error(w, http.StatusBadRequest, "vault_id must be a uuid")
		return
	}
	chosen, err := h.svc.setLastWebVault(r.Context(), claims.AccountID, vault.String(), *body.IfUnset)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"last_web_vault_id": chosen})
}

func (s *Service) setLastWebVault(ctx context.Context, accountID, vaultID string, ifUnset bool) (string, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)

	// Serialize even the first two writes, before a preference row exists.
	// The following statement then sees the previous writer's committed choice.
	tag, err := tx.Exec(ctx, `SELECT id FROM accounts WHERE id=$1::uuid
		AND disabled_at IS NULL AND pending_delete_at IS NULL FOR NO KEY UPDATE`, accountID)
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() == 0 {
		return "", ErrNotMember
	}

	// Use the same accepted, unrevoked memberships as List, including archived
	// books. A revoked prior choice is absent for both the list and if_unset.
	var memberID int64
	var previous *string
	err = tx.QueryRow(ctx, `
		SELECT vm.id, saved.vault_id::text
		  FROM vault_members vm
		  LEFT JOIN account_web_vaults web ON web.account_id=vm.account_id
		  LEFT JOIN vault_members saved ON saved.id=web.membership_id AND saved.account_id=vm.account_id
		    AND saved.revoked_at IS NULL AND saved.accepted_at IS NOT NULL
		 WHERE vm.account_id=$1::uuid AND vm.vault_id=$2::uuid
		   AND vm.revoked_at IS NULL AND vm.accepted_at IS NOT NULL
		 FOR SHARE OF vm`, accountID, vaultID).Scan(&memberID, &previous)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotMember
	}
	if err != nil {
		return "", err
	}
	if previous != nil && (ifUnset || *previous == vaultID) {
		return *previous, tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO account_web_vaults(account_id, membership_id) VALUES ($1::uuid, $2)
		ON CONFLICT (account_id) DO UPDATE SET membership_id=EXCLUDED.membership_id`,
		accountID, memberID); err != nil {
		return "", err
	}
	return vaultID, tx.Commit(ctx)
}
