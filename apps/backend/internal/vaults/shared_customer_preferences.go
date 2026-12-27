package vaults

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/tabstate"
)

var ErrNotSharedCustomer = errors.New("not a shared customer")

type SharedCustomerPreference struct {
	RelationshipID string `json:"relationship_id"`
	Hidden         bool   `json:"hidden"`
	ChangedAtMS    int64  `json:"changed_at_ms"`
	MutationID     string `json:"mutation_id"`
	HasNewActivity bool   `json:"has_new_activity"`
	PendingForYou  bool   `json:"pending_for_you"`
}

// As in the shared ledger, include every currency and prior period. A closed,
// never-used invitation by itself is private again. No peer data is returned.
const sharedPeriodsSQL = `SELECT p.relationship_id,p.tab_id,p.role,t.closed_at FROM tab_parties p
 JOIN tabs t ON t.id=p.tab_id LEFT JOIN tab_groups g ON g.id=t.group_id
 WHERE p.vault_id=$2::uuid AND p.relationship_id IS NOT NULL
 AND (t.group_id IS NULL OR (p.role='a' AND g.a_vault_id=p.vault_id AND g.a_relationship_id=p.relationship_id)
 OR (p.role='b' AND g.b_vault_id=p.vault_id AND g.b_relationship_id=p.relationship_id))
 AND (t.closed_at IS NULL OR NOT ` + tabstate.UnjoinedInvitationSQL + `
 OR EXISTS(SELECT 1 FROM tab_entries own WHERE own.tab_id=t.id AND own.kind='entry'))`

// A single account-scoped operation for both GET and PUT. The membership lock
// prevents a concurrent removal or visibility change from authorizing a write.
func (s *Service) sharedPreferences(ctx context.Context, account, vault string, change *SharedCustomerPreference) ([]SharedCustomerPreference, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = lockActiveAccounts(ctx, tx, account); err != nil {
		return nil, err
	}
	// Take the vault lock first. If a role change was committing while we
	// waited, vault_limited must run on a fresh statement snapshot.
	var allowed bool
	err = tx.QueryRow(ctx, `SELECT archived_at IS NULL AND purged_at IS NULL
	 FROM vaults WHERE vault_id=$1::uuid FOR SHARE`, vault).Scan(&allowed)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !allowed) {
		return nil, ErrNotMember
	}
	if err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, `SELECT a.disabled_at IS NULL AND NOT vault_limited(m.vault_id,m.account_id)
	 FROM vault_members m JOIN accounts a ON a.id=m.account_id
	 WHERE m.vault_id=$2::uuid AND m.account_id=$1::uuid AND m.accepted_at IS NOT NULL AND m.revoked_at IS NULL
	 FOR SHARE OF m`, account, vault).Scan(&allowed)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !allowed) {
		return nil, ErrNotMember
	}
	if err != nil {
		return nil, err
	}
	var rel *string
	if change != nil {
		rel = &change.RelationshipID
		// Keep the winner, including explicit show operations. A lost acknowledgement
		// replayed after a second device's later edit must not undo that edit.
		_, err = tx.Exec(ctx, `INSERT INTO shared_customer_list_preferences AS current
  (account_id,vault_id,relationship_id,hidden,changed_at_ms,mutation_id)
  SELECT $1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid
  WHERE EXISTS(SELECT 1 FROM (`+sharedPeriodsSQL+`) periods WHERE relationship_id=$3::uuid)
  ON CONFLICT(account_id,vault_id,relationship_id) DO UPDATE SET hidden=excluded.hidden,
  changed_at_ms=excluded.changed_at_ms,mutation_id=excluded.mutation_id
  WHERE (excluded.changed_at_ms,excluded.mutation_id)>(current.changed_at_ms,current.mutation_id)`,
			account, vault, rel, change.Hidden, change.ChangedAtMS, change.MutationID)
		if err != nil {
			return nil, err
		}
	}
	rows, err := tx.Query(ctx, `WITH periods AS (`+sharedPeriodsSQL+`)
 SELECT pref.relationship_id::text,pref.hidden,pref.changed_at_ms,pref.mutation_id::text,
 pref.hidden AND EXISTS(SELECT 1 FROM periods p JOIN tab_entries e ON e.tab_id=p.tab_id
 WHERE p.relationship_id=pref.relationship_id AND e.created_by<>p.role
 AND e.created_at>to_timestamp(pref.changed_at_ms/1000.0)),
 pref.hidden AND EXISTS(SELECT 1 FROM periods p JOIN tab_entries e ON e.tab_id=p.tab_id
 WHERE p.relationship_id=pref.relationship_id AND e.created_by<>p.role AND p.closed_at IS NULL
 AND e.kind<>'void' AND e.voided_by_entry_id IS NULL AND e.status='pending')
 FROM shared_customer_list_preferences pref WHERE pref.account_id=$1::uuid AND pref.vault_id=$2::uuid
 AND ($3::uuid IS NULL OR pref.relationship_id=$3::uuid)
 AND EXISTS(SELECT 1 FROM periods p WHERE p.relationship_id=pref.relationship_id)
 ORDER BY pref.relationship_id`, account, vault, rel)
	if err != nil {
		return nil, err
	}
	result, err := pgx.CollectRows(rows, pgx.RowToStructByPos[SharedCustomerPreference])
	if err != nil {
		return nil, err
	}
	if change != nil && len(result) == 0 {
		return nil, ErrNotSharedCustomer
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return result, nil
}

func (h *Handler) SharedCustomerPreferences(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vault := vaultIDFromURL(w, r)
	if vault == "" {
		return
	}
	rows, err := h.svc.sharedPreferences(r.Context(), claims.AccountID, vault, nil)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"preferences": rows})
}

func (h *Handler) SetSharedCustomerPreference(w http.ResponseWriter, r *http.Request) {
	claims := claimsOrUnauthorized(w, r)
	if claims == nil {
		return
	}
	vault := vaultIDFromURL(w, r)
	if vault == "" {
		return
	}
	var input struct {
		Hidden      *bool     `json:"hidden"`
		ChangedAtMS int64     `json:"changed_at_ms"`
		MutationID  uuid.UUID `json:"mutation_id"`
	}
	rel, err := uuid.Parse(chi.URLParam(r, "relationship_id"))
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	decoder.DisallowUnknownFields()
	if err != nil || rel == uuid.Nil || decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF ||
		input.Hidden == nil || input.MutationID == uuid.Nil || input.ChangedAtMS <= 0 || input.ChangedAtMS > time.Now().Add(5*time.Minute).UnixMilli() {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_preference", "invalid preference")
		return
	}
	rows, err := h.svc.sharedPreferences(r.Context(), claims.AccountID, vault, &SharedCustomerPreference{
		RelationshipID: rel.String(), Hidden: *input.Hidden, ChangedAtMS: input.ChangedAtMS, MutationID: input.MutationID.String()})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, rows[0])
}
