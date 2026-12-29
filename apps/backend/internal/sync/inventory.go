package sync

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

type inventoryPage struct {
	TransactionStockFactors *map[string]int64 `json:"transaction_stock_factors,omitempty"`
	TransactionStockMilli   *map[string]int64 `json:"transaction_stock_milli,omitempty"`
	Records                 []inventoryRecord `json:"records"`
	HasMore                 bool              `json:"has_more"`
	Permissions             []string          `json:"permissions"`
	SupportsAdjustmentUndo  bool              `json:"supports_adjustment_undo"`
}

type inventoryRights struct {
	grant             rolepolicy.InventoryAccess
	read, use, manage bool
}

// The seat check and the enclosing book lock are the caller's responsibility.
// Legacy preserves the existing editor/clerk boundaries. An explicit catalogue
// grant does not supply the permissions needed to write a tally or a bill.
func inventoryPermissions(ctx context.Context, tx pgx.Tx, vault, account string, canCreate, canEdit bool) (inventoryRights, error) {
	grant, err := rolepolicy.ReadInventoryAccess(ctx, tx, vault, account)
	access := inventoryRights{grant: grant}
	switch grant {
	case rolepolicy.InventoryLegacy:
		access.read, access.use, access.manage = true, canCreate || canEdit, canEdit
	case rolepolicy.InventoryManage:
		access.read, access.use, access.manage = true, true, true
	case rolepolicy.InventoryUse:
		access.read, access.use = true, true
	case rolepolicy.InventoryView:
		access.read = true
	}
	return access, err
}

func inventoryCapabilities(ctx context.Context, tx pgx.Tx, account string, access inventoryRights, base []string) ([]string, error) {
	permissions := append(base, "inventory.read")
	if !access.use && !access.manage {
		return permissions, nil
	}
	if err := gold.Require(ctx, tx, account); err != nil {
		if errors.Is(err, gold.ErrRequired) {
			return permissions, nil
		}
		return nil, err
	}
	if access.use {
		permissions = append(permissions, "inventory.use")
	}
	if access.manage {
		permissions = append(permissions, "inventory.manage")
	}
	return permissions, nil
}

func (h *Handler) Inventory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vault, kind, id := chi.URLParam(r, "vault_id"), chi.URLParam(r, "kind"), chi.URLParam(r, "id")
	if !ledgerUUID(vault) {
		httpx.Error(w, http.StatusBadRequest, "invalid book ID")
		return
	}
	var after int64
	var input *inventoryInput
	switch r.Method {
	case http.MethodGet:
		if raw := r.URL.Query().Get("after"); raw != "" {
			n, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || n < 0 || n > maxJavaScriptSafeInteger {
				httpx.Error(w, http.StatusBadRequest, "invalid inventory cursor")
				return
			}
			after = n
		}
	case http.MethodPut:
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		in, valid := parseInventory(kind, raw)
		if err != nil || !valid || !ledgerUUID(id) {
			httpx.ErrorCode(w, http.StatusBadRequest, "invalid_inventory", "invalid inventory details")
			return
		}
		input = &in
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var result any
	var err error
	if r.Method == http.MethodGet && r.URL.Query().Get("unit_check") == "1" {
		result, err = h.svc.unitDevices(r.Context(), vault, claims.AccountID, claims.InstallID)
	} else {
		result, err = h.svc.inventory(unitsContext(r), vault, claims.AccountID, claims.InstallID, kind, id, after, input)
	}
	switch {
	case errors.Is(err, errLegacyUnitsWrite):
		writeUnitsUpgrade(w, err)
	case errors.Is(err, gold.ErrRequired):
		httpx.ErrorCode(w, http.StatusForbidden, gold.RequiredCode, err.Error())
	case errors.Is(err, errInventoryConflict):
		writeRecordConflict(w, "inventory_conflict", errInventoryConflict.Error(), err)
	case errors.Is(err, errInventorySKU):
		httpx.ErrorCode(w, http.StatusConflict, "sku_in_use", err.Error())
	case errors.Is(err, errInventoryParentMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "tally_missing", err.Error())
	case errors.Is(err, errStockProductMissing):
		httpx.ErrorCode(w, http.StatusNotFound, "product_missing", err.Error())
	case errors.Is(err, ErrVisibilityRestricted), errors.Is(err, errReadmittedDeviceRetired), errors.Is(err, ErrVaultNotFound), errors.Is(err, ErrNotMember), errors.Is(err, ErrVaultArchived):
		writeMembershipDenied(w, err)
	case errors.Is(err, errInventoryDenied):
		httpx.ErrorCode(w, http.StatusForbidden, "inventory_forbidden", err.Error())
	case err != nil:
		log.Printf("inventory storage: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "inventory storage unavailable")
	default:
		httpx.JSON(w, http.StatusOK, result)
	}
}

func (s *Service) inventory(ctx context.Context, vault, account, device, kind, id string, after int64, in *inventoryInput) (any, error) {
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	if in != nil {
		opts = pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	permissions, err := bookPermissions(ctx, tx, vault, account, device, in != nil)
	if err != nil {
		return nil, err
	}
	if err := checkLegacyUnits(ctx, tx, vault, errInventoryDenied); err != nil {
		return nil, err
	}
	if ctx.Value(legacyUnitsKey{}) == true && in != nil && in.inventoryProduct != nil && in.Sizes != nil {
		return nil, errInventoryDenied
	}
	canEdit := slices.Contains(permissions, rolepolicy.EntryAmend)
	canCreate := slices.Contains(permissions, rolepolicy.EntryCreate)
	access, err := inventoryPermissions(ctx, tx, vault, account, canCreate, canEdit)
	if err != nil {
		return nil, err
	}
	var result any
	var changed bool
	if in == nil {
		if !access.read {
			return nil, errInventoryDenied
		}
		if access.grant == rolepolicy.InventoryLegacy {
			if err := gold.Require(ctx, tx, account); err != nil {
				return nil, err
			}
		}
		capabilities, err := inventoryCapabilities(ctx, tx, account, access, permissions)
		if err != nil {
			return nil, err
		}
		result, err = readInventory(ctx, tx, vault, account, after, capabilities)
		if err != nil {
			return nil, err
		}
	} else {
		canSave := access.manage
		if in.inventoryTally != nil {
			canSave = access.use && (canEdit || (in.BaseRevision == 0 && canCreate))
		}
		if !canSave {
			return nil, errInventoryDenied
		}
		if in.inventoryProduct != nil && in.Sizes != nil {
			if err := checkSizesAllowed(ctx, tx, vault, account); err != nil {
				return nil, err
			}
		}
		var saved inventoryRecord
		saved, changed, err = saveInventory(ctx, tx, vault, account, kind, id, *in, canEdit)
		if err != nil {
			return nil, err
		}
		saved.Permissions, err = inventoryCapabilities(ctx, tx, account, access, permissions)
		if err != nil {
			return nil, err
		}
		result = saved
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	if changed {
		s.NotifyLive(vault)
	}
	return result, nil
}

func readInventory(ctx context.Context, tx pgx.Tx, vault, account string, after int64, permissions []string) (inventoryPage, error) {
	page := inventoryPage{Records: []inventoryRecord{}, Permissions: permissions, SupportsAdjustmentUndo: true}
	rows, err := tx.Query(ctx, `SELECT r.id::text,r.kind,r.revision,r.mutation_id::text,r.data,COALESCE(u.original_id::text,''),(extract(epoch FROM r.recorded_at)*1000000)::bigint
 FROM inventory_records r LEFT JOIN inventory_adjustment_undos u
   ON r.kind='adjustment' AND u.vault_id=r.vault_id AND u.reversal_id=r.id
 WHERE r.vault_id=$1::uuid AND r.is_current AND r.revision>$2 ORDER BY r.revision LIMIT $3`, vault, after, transactionPageSize+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(page.Records) == transactionPageSize {
			page.HasMore = true
			break
		}
		var row inventoryRecord
		var raw []byte
		if err := rows.Scan(&row.ID, &row.Kind, &row.Revision, &row.MutationID, &raw, &row.UndoesAdjustmentID, &row.RecordedAtUS); err != nil {
			return page, err
		}
		if !decodeBookObject(raw, row.fields(row.Kind), "sizes", "size", "size_id", "size_factor") {
			return page, errors.New("invalid stored inventory data")
		}
		page.Records = append(page.Records, row)
	}
	if err := rows.Err(); err != nil || page.HasMore {
		return page, err
	}
	allowed, err := transactionAccess(ctx, tx, vault, account)
	if err != nil || allowed {
		return page, err
	}
	// Products still need correct on-hand counts without transaction access.
	// Send only net units, never individual movements, prices, dates or notes.
	// Return an explicit {} even when the last stock-linked sale was deleted.
	var stock, factors map[string]int64
	err = tx.QueryRow(ctx, `SELECT COALESCE(jsonb_object_agg(product, net), '{}'::jsonb),
 COALESCE(jsonb_object_agg(product,factor) FILTER(WHERE factor<>1),'{}'::jsonb)
	 FROM inventory_transaction_totals($1) WHERE net<>0`, vault).Scan(&stock, &factors)
	if len(factors) > 0 {
		page.TransactionStockFactors = &factors
	}
	page.TransactionStockMilli = &stock
	return page, err
}

// The ledger insert and this endpoint take the same per-book credit lock.
// Reject ambiguous IDs, deletions and non-amount records. Author enforcement
// uses the signed actor when present, never an ID from the inventory client.
func checkPrivateStockParent(ctx context.Context, tx pgx.Tx, vault, account, id, direction string, canEdit bool) error {
	var own, deleted, linked bool
	var amount, expected string
	var count int
	err := tx.QueryRow(ctx, `SELECT
 COALESCE((CASE WHEN NULLIF(e.event_sig_b64,'') IS NOT NULL THEN e.signed_actor_account_id ELSE e.account_id END)=$3::uuid,false),
 EXISTS(SELECT 1 FROM events d WHERE d.vault_id=e.vault_id AND COALESCE(d.local_target_id,d.target_id::text)=($2::uuid)::text
        AND d.event_type='entry_deleted' AND d.redacted_at IS NULL),
 COALESCE(e.payload->>'amount_afn',''),COALESCE(inventory_private_direction(e.vault_id,$2::uuid),''),
 COUNT(*) OVER(), e.payload ? 'bill_balance' OR e.payload ? 'hawala_id'
 FROM events e WHERE e.vault_id=$1::uuid AND e.event_type='entry_created'
 AND e.payload->>'entry_id'=($2::uuid)::text AND e.redacted_at IS NULL LIMIT 1`, vault, id, account).
		Scan(&own, &deleted, &amount, &expected, &count, &linked)
	if errors.Is(err, pgx.ErrNoRows) {
		return errInventoryParentMissing
	}
	if err != nil {
		return err
	}
	if !own && !canEdit {
		return errInventoryDenied
	}
	minor, err := credit.Minor(amount)
	if count != 1 || deleted || linked || expected != direction || err != nil || minor <= 0 {
		return errInventoryConflict
	}
	return nil
}

// Lock the tab before checking the entry, in the same order as void/review.
// Use a second statement so a void committed while we waited is visible.
// A pending shared tally already represents physical goods. Neither review
// nor settlement changes stock; an approved removal or void reverses it.
func checkSharedStockParent(ctx context.Context, tx pgx.Tx, vault, account, id, direction string, canEdit bool) error {
	var tab string
	err := tx.QueryRow(ctx, `SELECT t.id::text FROM tabs t JOIN tab_entries e ON e.tab_id=t.id
 JOIN tab_parties p ON p.tab_id=t.id WHERE p.vault_id=$1::uuid AND p.joined_at IS NOT NULL
 AND p.relationship_id IS NOT NULL AND e.id=$2::uuid AND e.kind='entry' FOR SHARE OF t`, vault, id).Scan(&tab)
	if errors.Is(err, pgx.ErrNoRows) {
		return errInventoryParentMissing
	}
	if err != nil {
		return err
	}
	var own, authorSide, removed bool
	var expected string
	err = tx.QueryRow(ctx, `SELECT
 COALESCE(writer.actor=$3::uuid,false),
 p.role=writer.created_by AND (t.recording_mode<>'notify_one_way' OR p.role='a'),
 e.voided_by_entry_id IS NOT NULL OR e.removal_state IS NOT DISTINCT FROM 'approved' OR t.closed_at IS NOT NULL,
 CASE WHEN (p.role='a' AND e.direction='a_to_b') OR (p.role='b' AND e.direction='b_to_a') THEN 'out' ELSE 'in' END
 FROM tabs t JOIN tab_entries e ON e.tab_id=t.id JOIN tab_parties p ON p.tab_id=t.id
 `+tallyWriterSQL+`
 WHERE p.vault_id=$1::uuid AND e.id=$2::uuid AND t.id=$4::uuid AND e.kind='entry'
 AND p.joined_at IS NOT NULL AND p.relationship_id IS NOT NULL FOR SHARE OF e,p`, vault, id, account, tab).
		Scan(&own, &authorSide, &removed, &expected)
	if errors.Is(err, pgx.ErrNoRows) {
		return errInventoryParentMissing
	}
	if err != nil {
		return err
	}
	if !authorSide || (!own && !canEdit) {
		return errInventoryDenied
	}
	if removed || expected != direction {
		return errInventoryConflict
	}
	return nil
}

func saveInventory(ctx context.Context, tx pgx.Tx, vault, account, kind, id string, in inventoryInput, canEdit bool) (_ inventoryRecord, _ bool, failure error) {
	defer func() {
		failure = savedBefore(ctx, tx, "inventory_records", vault, account, id, in.MutationID, in.BaseRevision, failure)
	}()
	saved := inventoryRecord{Kind: kind, ID: id, MutationID: in.MutationID, inventoryFields: in.inventoryFields}
	data, err := json.Marshal(in.inventoryFields)
	if err != nil {
		return saved, false, err
	}
	// The answer to this very save may have been lost. It arrived, whatever
	// happened to Gold or to its tally since, so a repeat is never refused. Only
	// the original actor with the exact payload can recover that revision.
	var current bool
	repeated := tx.QueryRow(ctx, `SELECT revision,is_current,(extract(epoch FROM recorded_at)*1000000)::bigint FROM inventory_records
	 WHERE vault_id=$1::uuid AND kind=$2 AND id=$3::uuid AND account_id=$4::uuid
	 AND mutation_id=$5::uuid AND base_revision=$6 AND data=$7::jsonb`,
		vault, kind, id, account, in.MutationID, in.BaseRevision, data)
	switch err := repeated.Scan(&saved.Revision, &current, &saved.RecordedAtUS); {
	case err == nil && current:
		return saved, false, nil
	case err == nil:
		// savedBefore adds the revision it got.
		return saved, false, errInventoryConflict
	case !errors.Is(err, pgx.ErrNoRows):
		return saved, false, err
	}
	var mutation string
	defer func() {
		if mutation != in.MutationID {
			failure = notSaved(failure)
		}
	}()
	if err := gold.Require(ctx, tx, account); err != nil {
		return saved, false, err
	}
	switch kind {
	case "private":
		err = checkPrivateStockParent(ctx, tx, vault, account, id, in.Direction, canEdit)
	case "shared":
		err = checkSharedStockParent(ctx, tx, vault, account, id, in.Direction, canEdit)
	}
	if err != nil {
		return saved, false, err
	}
	var revision int64
	var oldData []byte
	err = tx.QueryRow(ctx, `SELECT revision,mutation_id::text,data
 FROM inventory_records WHERE vault_id=$1::uuid AND kind=$2 AND id=$3::uuid AND is_current`, vault, kind, id).
		Scan(&revision, &mutation, &oldData)
	if err == nil && kind == "private" && mutation != in.MutationID && revision != in.BaseRevision {
		// Correcting the type of the tally turns its link around, in a revision
		// that no person made. The products are still the ones that were changed.
		var turned bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM inventory_records
			WHERE vault_id=$1::uuid AND kind=$2 AND id=$3::uuid AND revision=$4 AND data-'direction'=$5::jsonb-'direction')`,
			vault, kind, id, in.BaseRevision, oldData).Scan(&turned); err != nil {
			return saved, false, err
		}
		if turned {
			revision = in.BaseRevision
		}
	}
	var previous inventoryFields
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if in.BaseRevision != 0 {
			return saved, false, errInventoryConflict
		}
	case err != nil:
		return saved, false, err
	case mutation == in.MutationID || revision != in.BaseRevision || kind == "adjustment":
		return saved, false, errInventoryConflict
	default:
		if !decodeBookObject(oldData, previous.fields(kind), "sizes", "size", "size_id", "size_factor") {
			return saved, false, errors.New("invalid stored inventory data")
		}
		if kind == "product" && (in.OpeningMilli != previous.OpeningMilli || in.Unit != previous.Unit) {
			return saved, false, errInventoryConflict
		}
		if previous.inventoryTally != nil && previous.Voided {
			return saved, false, errInventoryConflict
		}
		if previous.inventoryTally != nil && in.Stock.loseSizes(previous.Stock) {
			return saved, false, errInventorySizeLost
		}
	}
	switch kind {
	case "adjustment":
		err = checkStockProducts(ctx, tx, vault, stockLines{{ProductID: in.ProductID, Quantity: in.DeltaMilli, sizeSnapshot: in.sizeSnapshot}}, nil)
	case "private", "shared":
		var retained stockLines
		if previous.inventoryTally != nil && previous.Direction == in.Direction {
			retained = previous.Stock
		}
		err = checkStockProducts(ctx, tx, vault, in.Stock, retained)
	case "product":
		err = checkSizeChange(ctx, tx, vault, id, previous.inventoryProduct, in.inventoryProduct)
	}
	if err != nil {
		return saved, false, err
	}
	if revision > 0 {
		tag, err := tx.Exec(ctx, `UPDATE inventory_records SET is_current=false
 WHERE vault_id=$1::uuid AND kind=$2 AND id=$3::uuid AND is_current`, vault, kind, id)
		if err != nil {
			return saved, false, err
		}
		if tag.RowsAffected() != 1 {
			return saved, false, errInventoryConflict
		}
	}
	err = tx.QueryRow(ctx, `INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,account_id,kind,id,data)
 VALUES($1::uuid,next_inventory_revision($1::uuid),$2,$3::uuid,$4::uuid,$5,$6::uuid,$7::jsonb)
 RETURNING revision,(extract(epoch FROM recorded_at)*1000000)::bigint`, vault, in.BaseRevision, in.MutationID, account, kind, id, data).Scan(&saved.Revision, &saved.RecordedAtUS)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		if pgErr.ConstraintName == "inventory_sku" {
			return saved, false, errInventorySKU
		}
		return saved, false, errInventoryConflict
	}
	return saved, err == nil, err
}
