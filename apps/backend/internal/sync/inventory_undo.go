package sync

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	errAdjustmentMissing = errors.New("adjustment not found")
	errNotAdjustment     = errors.New("movement is not an adjustment")
	errIsAdjustmentUndo  = errors.New("movement is an adjustment reversal")
	errUndoNegativeStock = errors.New("reversal would leave negative stock")
)

type adjustmentUndoInput struct {
	ExpectedRevision int64  `json:"expected_revision"`
	MutationID       string `json:"mutation_id"`
}

type adjustmentAlreadyUndone struct{ id string }

func (e *adjustmentAlreadyUndone) Error() string { return "adjustment already undone" }

func (h *Handler) UndoInventoryAdjustment(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault, original := chi.URLParam(r, "vault_id"), chi.URLParam(r, "id")
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	var in adjustmentUndoInput
	if err != nil || !ledgerUUID(vault) || !ledgerUUID(original) ||
		!decodeBookObject(raw, map[string]any{"expected_revision": &in.ExpectedRevision, "mutation_id": &in.MutationID}) ||
		in.ExpectedRevision < 1 || in.ExpectedRevision > maxJavaScriptSafeInteger || !ledgerUUID(in.MutationID) {
		httpx.ErrorCode(w, http.StatusBadRequest, "invalid_adjustment_undo", "invalid reversal details")
		return
	}
	result, err := h.svc.undoInventoryAdjustment(unitsContext(r), vault, claims.AccountID, claims.InstallID, original, in)
	var undone *adjustmentAlreadyUndone
	switch {
	case err == nil:
		httpx.JSON(w, http.StatusOK, result)
	case errors.As(err, &undone):
		httpx.JSON(w, http.StatusConflict, map[string]string{
			"error": undone.Error(), "error_code": "adjustment_already_undone", "reversal_id": undone.id,
		})
	case errors.Is(err, errAdjustmentMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "adjustment_missing", err.Error())
	case errors.Is(err, errNotAdjustment):
		httpx.ErrorCode(w, http.StatusConflict, "not_adjustment", err.Error())
	case errors.Is(err, errIsAdjustmentUndo):
		httpx.ErrorCode(w, http.StatusConflict, "is_adjustment_undo", err.Error())
	case errors.Is(err, errUndoNegativeStock):
		httpx.ErrorCode(w, http.StatusConflict, "negative_stock", err.Error())
	case errors.Is(err, errStockProductMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "product_missing", err.Error())
	case errors.Is(err, errInventoryConflict):
		writeRecordConflict(w, "inventory_conflict", errInventoryConflict.Error(), err)
	case errors.Is(err, errLegacyUnitsWrite):
		writeUnitsUpgrade(w, err)
	case errors.Is(err, errInventoryDenied):
		httpx.ErrorCode(w, http.StatusForbidden, "inventory_forbidden", err.Error())
	case errors.Is(err, gold.ErrRequired):
		httpx.ErrorCode(w, http.StatusForbidden, gold.RequiredCode, err.Error())
	case errors.Is(err, ErrVisibilityRestricted), errors.Is(err, errReadmittedDeviceRetired),
		errors.Is(err, ErrVaultNotFound), errors.Is(err, ErrNotMember), errors.Is(err, ErrVaultArchived):
		writeMembershipDenied(w, err)
	default:
		log.Printf("inventory adjustment reversal: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "inventory storage unavailable")
	}
}

func (s *Service) undoInventoryAdjustment(ctx context.Context, vault, account, device, original string, in adjustmentUndoInput) (inventoryRecord, error) {
	var saved inventoryRecord
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return saved, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// This is also the book lock used to admit a purchase or sale.
	perms, err := bookPermissions(ctx, tx, vault, account, device, true)
	if err != nil {
		return saved, err
	}
	access, err := inventoryPermissions(ctx, tx, vault, account,
		slices.Contains(perms, rolepolicy.EntryCreate), slices.Contains(perms, rolepolicy.EntryAmend))
	if err != nil {
		return saved, err
	}
	if err := checkLegacyUnits(ctx, tx, vault, errInventoryDenied); err != nil {
		return saved, err
	}
	if !access.manage {
		return saved, errInventoryDenied
	}
	// A book with an adjustment already has this clock row. Inventory
	// triggers also take it, including a shared tally void in another book.
	var locked int64
	err = tx.QueryRow(ctx, "SELECT revision FROM inventory_clocks WHERE vault_id=$1::uuid FOR UPDATE", vault).Scan(&locked)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return saved, err
	}

	var revision int64
	var raw []byte
	var isUndo bool
	err = tx.QueryRow(ctx, `SELECT revision,data,EXISTS (
	   SELECT 1 FROM inventory_adjustment_undos WHERE vault_id=$1::uuid AND reversal_id=$2::uuid
	 ) FROM inventory_records
	 WHERE vault_id=$1::uuid AND kind='adjustment' AND id=$2::uuid AND is_current`,
		vault, original).Scan(&revision, &raw, &isUndo)
	if errors.Is(err, pgx.ErrNoRows) {
		var other bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM inventory_records
		 WHERE vault_id=$1::uuid AND id=$2::uuid AND is_current) OR EXISTS(
		 SELECT 1 FROM book_transactions WHERE vault_id=$1::uuid AND id=$2::uuid AND is_current)`, vault, original).Scan(&other)
		if err != nil {
			return saved, err
		}
		if other {
			return saved, errNotAdjustment
		}
		return saved, errAdjustmentMissing
	}
	if err != nil {
		return saved, err
	}
	if isUndo {
		return saved, errIsAdjustmentUndo
	}
	if revision != in.ExpectedRevision {
		return saved, errInventoryConflict
	}
	saved.Kind, saved.UndoesAdjustmentID = "adjustment", original
	var priorActor string
	var undoRaw []byte
	err = tx.QueryRow(ctx, `SELECT i.id::text,i.revision,i.mutation_id::text,COALESCE(i.account_id::text,''),i.data,(extract(epoch FROM i.recorded_at)*1000000)::bigint
	 FROM inventory_adjustment_undos u JOIN inventory_records i
	   ON i.vault_id=u.vault_id AND i.kind='adjustment' AND i.id=u.reversal_id AND i.is_current
	 WHERE u.vault_id=$1::uuid AND u.original_id=$2::uuid`,
		vault, original).Scan(&saved.ID, &saved.Revision, &saved.MutationID, &priorActor, &undoRaw, &saved.RecordedAtUS)
	if err == nil {
		if priorActor != account || saved.MutationID != in.MutationID {
			return inventoryRecord{}, &adjustmentAlreadyUndone{id: saved.ID}
		}
		if !decodeBookObject(undoRaw, saved.fields(saved.Kind), "size", "size_id", "size_factor") {
			return saved, errors.New("invalid stored adjustment reversal")
		}
		return saved, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return saved, err
	}
	if err := gold.Require(ctx, tx, account); err != nil {
		return saved, err
	}
	if !decodeBookObject(raw, saved.fields(saved.Kind), "size", "size_id", "size_factor") {
		return saved, errors.New("invalid stored adjustment")
	}
	var opening, factor int64
	err = tx.QueryRow(ctx, `SELECT (data->>'opening_milli')::bigint,inventory_original_factor(data) FROM inventory_records
	 WHERE vault_id=$1::uuid AND kind='product' AND id=$2::uuid AND is_current`, vault, saved.ProductID).Scan(&opening, &factor)
	if errors.Is(err, pgx.ErrNoRows) {
		return saved, errStockProductMissing
	}
	if err != nil {
		return saved, err
	}
	if saved.DeltaMilli > 0 {
		removed := saved.DeltaMilli * factor
		if saved.SizeFactor != 0 {
			removed = saved.DeltaMilli * saved.SizeFactor
		}
		negative, err := undoLeavesNegativeStock(ctx, tx, vault, saved.ProductID, saved.Date, opening*factor, removed, factor)
		if err != nil {
			return saved, err
		}
		if negative {
			return saved, errUndoNegativeStock
		}
	}
	// Both movements affect the same business day. Historical sales retain
	// their actual prices and immutable cost snapshots.
	saved.DeltaMilli = -saved.DeltaMilli
	saved.ID, saved.MutationID = uuid.NewString(), in.MutationID
	data, err := json.Marshal(saved.inventoryFields)
	if err != nil {
		return saved, err
	}
	err = tx.QueryRow(ctx, `INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,account_id,kind,id,data)
	 VALUES($1::uuid,next_inventory_revision($1::uuid),0,$2::uuid,$3::uuid,'adjustment',$4::uuid,$5::jsonb)
	 RETURNING revision,(extract(epoch FROM recorded_at)*1000000)::bigint`, vault, saved.MutationID, account, saved.ID, data).Scan(&saved.Revision, &saved.RecordedAtUS)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.Code == "23505" {
		return inventoryRecord{}, errInventoryConflict
	}
	if err != nil {
		return saved, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO inventory_adjustment_undos(vault_id,original_id,reversal_id)
	  VALUES($1,$2,$3)`, vault, original, saved.ID); err != nil {
		return saved, err
	}
	if err := tx.Commit(ctx); err != nil {
		return saved, err
	}
	s.NotifyLive(vault)
	return saved, nil
}

// Use business-day closing stock, the same granularity as inventory history.
// Detect an intervening shortfall even if later stock receipts replenished it.
func undoLeavesNegativeStock(ctx context.Context, tx pgx.Tx, vault, product, date string, opening, removed, factor int64) (bool, error) {
	var negative bool
	err := tx.QueryRow(ctx, `WITH moves AS (
	  SELECT (data->>'date')::date AS day,(data->>'delta_milli')::bigint * COALESCE((data->>'size_factor')::bigint,$6::bigint) AS qty
	    FROM inventory_records WHERE vault_id=$1::uuid AND is_current AND kind='adjustment' AND data->>'product_id'=$2
	  UNION ALL
	  SELECT (i.data->>'date')::date,(line->>'qty_milli')::bigint * COALESCE((line->>'size_factor')::bigint,$6::bigint) * CASE WHEN i.data->>'direction'='in' THEN 1 ELSE -1 END
	    FROM inventory_records i CROSS JOIN LATERAL jsonb_array_elements(i.data->'stock') line
	    WHERE i.vault_id=$1::uuid AND i.is_current AND i.kind IN ('private','shared') AND i.data->>'voided'='false'
	      AND line->>'product_id'=$2
	  UNION ALL
	  SELECT t.occurred_on,(line->>'qty_milli')::bigint * COALESCE((line->>'size_factor')::bigint,$6::bigint) * CASE WHEN t.kind='purchase' THEN 1 ELSE -1 END
	    FROM book_transactions t CROSS JOIN LATERAL jsonb_array_elements(t.stock) line
	    WHERE t.vault_id=$1::uuid AND t.is_current AND NOT t.deleted AND line->>'product_id'=$2
	  UNION ALL SELECT $3::text::date,-$5::bigint
	), by_day AS (
	   SELECT day,SUM(qty) AS delta FROM moves GROUP BY day
	), history AS (
	   SELECT day,$4::bigint+SUM(delta) OVER(ORDER BY day) AS closing FROM by_day
	)
	SELECT EXISTS(SELECT 1 FROM history WHERE day >= $3::text::date AND closing < 0)`,
		vault, product, date, opening, removed, factor).Scan(&negative)
	return negative, err
}
