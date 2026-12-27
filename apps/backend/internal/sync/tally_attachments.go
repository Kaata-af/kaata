package sync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/gold"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
	"github.com/matee/kaata-backend/internal/shared"
)

const (
	maxTallyFile       = 4 << 20
	maxBookMedia       = 512 << 20
	maxAttachmentBatch = 100
	maxBillReviewBatch = 1000
)

var (
	errMediaMissing    = errors.New("attachment or tally unavailable")
	errMediaPermission = errors.New("insufficient attachment permission")
	errMediaConflict   = errors.New("attachment ID already used")
	errMediaLimit      = errors.New("attachment limit reached")
)

type attachmentInfo struct {
	ID          string `json:"id"`
	EntryID     string `json:"entry_id"`
	Scope       string `json:"scope"`
	Kind        string `json:"kind"`
	ContentType string `json:"content_type"`
	ByteSize    int    `json:"byte_size"`
	CanDelete   bool   `json:"can_delete"`
}

type attachmentIndex struct {
	Attachments        []attachmentInfo `json:"attachments"`
	WritablePrivateIDs []string         `json:"writable_private_ids"`
	WritableSharedIDs  []string         `json:"writable_shared_ids"`
	WritableBillIDs    []string         `json:"writable_bill_ids"`
	WritableProductIDs []string         `json:"writable_product_ids"`
	SupportsPDF        bool             `json:"supports_pdf,omitempty"`
}

type attachmentQuery struct {
	Private    []string `json:"private_ids"`
	Shared     []string `json:"shared_ids"`
	Bills      []string `json:"bill_ids,omitempty"`
	Products   []string `json:"product_ids,omitempty"`
	BillReview bool     `json:"bill_review,omitempty"`
}

type tallyRef struct{ scope, id string }
type mediaTarget struct {
	// A private key names a specific creation event, not a mutable entry UUID.
	// A shared key names the mutual tab entry as seen from either party.
	// Bill and product keys name creation mutations within the requesting vault.
	key         string
	peerVault   string
	write, edit bool
}

type mediaRequest struct {
	account, device, vault string
	method, id             string
	target                 tallyRef
	ids                    attachmentQuery
	includePDF             bool
	contentType            string
	data                   []byte
	object                 shared.MediaObject
	verifyRetry            bool
	changed                bool
}

func (h *Handler) TallyAttachments(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, 401, "authentication required")
		return
	}
	req := mediaRequest{account: claims.AccountID, device: claims.InstallID, vault: chi.URLParam(r, "vault_id"), method: r.Method}
	if !ledgerUUID(req.vault) {
		httpx.Error(w, 400, "invalid book ID")
		return
	}
	if r.Method == http.MethodPost {
		// A complete bill can span 5,000 rows. Its review needs a larger
		// metadata-only batch, with the same per-tally visibility checks.
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		if err != nil || decoder.Decode(&req.ids) != nil || decoder.Decode(new(any)) != io.EOF {
			httpx.Error(w, 400, "invalid attachment query")
			return
		}
		// Older clients reject the entire list on an unknown file kind.
		// Opt in via the URL so new clients can still query older servers.
		req.includePDF = !req.ids.BillReview && r.URL.Query().Get("include_pdf") == "true"
		count := len(req.ids.Private) + len(req.ids.Shared) + len(req.ids.Bills) + len(req.ids.Products)
		if (req.ids.BillReview && (len(req.ids.Bills) > 0 || len(req.ids.Products) > 0)) || count > maxBillReviewBatch ||
			(!req.ids.BillReview && (len(raw) > 16<<10 || count > maxAttachmentBatch)) {
			httpx.Error(w, 400, "invalid attachment query")
			return
		}
		for _, list := range [][]string{req.ids.Private, req.ids.Shared, req.ids.Bills, req.ids.Products} {
			for _, id := range list {
				if !ledgerUUID(id) {
					httpx.Error(w, 400, "invalid entry ID")
					return
				}
			}
		}
	} else {
		req.target = tallyRef{chi.URLParam(r, "scope"), chi.URLParam(r, "entry_id")}
		req.id = chi.URLParam(r, "attachment_id")
		if !ledgerUUID(req.id) || !ledgerUUID(req.target.id) {
			httpx.Error(w, 400, "invalid attachment path")
			return
		}
		switch req.target.scope {
		case "private":
			req.ids.Private = []string{req.target.id}
		case "shared":
			req.ids.Shared = []string{req.target.id}
		case "bill":
			req.ids.Bills = []string{req.target.id}
		case "product":
			req.ids.Products = []string{req.target.id}
		default:
			httpx.Error(w, 400, "invalid attachment path")
			return
		}
	}
	if r.Method == http.MethodPut {
		// Gate before buffering or decoding a potentially large upload. Normal
		// Seat and feature permissions are checked again inside the write.
		if err := gold.Require(r.Context(), h.svc.pool, req.account); errors.Is(err, gold.ErrRequired) {
			httpx.ErrorCode(w, 403, gold.RequiredCode, "Kaata Gold is required to upload photos, PDFs and voice notes")
			return
		} else if err != nil {
			httpx.ErrorCode(w, 503, "pro_unavailable", "Could not check Kaata Gold")
			return
		}
		if h.svc.mediaUploadUnavailable() {
			httpx.Error(w, 503, "attachment storage unavailable")
			return
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxTallyFile))
		if err != nil {
			var limit *http.MaxBytesError
			if errors.As(err, &limit) {
				httpx.ErrorCode(w, 413, "attachment_too_large", "file exceeds 4 MiB")
			} else {
				httpx.Error(w, 400, "could not read upload")
			}
			return
		}
		req.contentType = validateTallyMedia(r.Header.Get("Content-Type"), data)
		if req.target.scope == "product" && req.contentType != "image/jpeg" {
			httpx.ErrorCode(w, 415, "invalid_attachment", "expected a JPEG product photo")
			return
		}
		if req.contentType == "" {
			httpx.ErrorCode(w, 415, "invalid_attachment", "expected a JPEG photo, PDF or AAC/Opus recording")
			return
		}
		req.data = data
	}
	result, err := h.svc.tallyMedia(r.Context(), &req)
	switch {
	case errors.Is(err, errMediaMissing):
		httpx.ErrorCode(w, 404, "attachment_not_found", errMediaMissing.Error())
	case errors.Is(err, errMediaPermission), errors.Is(err, ErrNotMember):
		httpx.ErrorCode(w, 403, "attachment_forbidden", errMediaPermission.Error())
	case errors.Is(err, errMediaConflict):
		httpx.ErrorCode(w, 409, "attachment_conflict", errMediaConflict.Error())
	case errors.Is(err, errMediaLimit):
		httpx.ErrorCode(w, 409, "attachment_limit", errMediaLimit.Error())
	case errors.Is(err, gold.ErrRequired):
		httpx.ErrorCode(w, 403, gold.RequiredCode, err.Error())
	case errors.Is(err, shared.ErrMediaUnavailable):
		httpx.Error(w, 503, "attachment storage unavailable")
	case err != nil:
		log.Printf("tally attachments: %v", err)
		httpx.Error(w, 500, "attachment storage unavailable")
	case r.Method == http.MethodGet:
		w.Header().Set("Content-Type", req.contentType)
		w.Header().Set("Content-Length", strconv.Itoa(len(req.data)))
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		if req.contentType == "application/pdf" {
			w.Header().Set("Content-Disposition", `attachment; filename="tally.pdf"`)
		}
		_, _ = w.Write(req.data)
	case r.Method == http.MethodDelete:
		w.WriteHeader(http.StatusNoContent)
	default:
		httpx.JSON(w, 200, result)
	}
}

func (s *Service) tallyMedia(ctx context.Context, req *mediaRequest) (any, error) {
	if req.method == http.MethodPut && s.mediaUploadUnavailable() {
		return nil, shared.ErrMediaUnavailable
	}
	write := req.method == http.MethodPut || req.method == http.MethodDelete
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	if write {
		opts = pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	targets, err := req.authorize(ctx, tx, write)
	if err != nil {
		return nil, err
	}
	var result any
	target := targets[req.target]
	switch {
	case req.method == http.MethodPost:
		result, err = req.index(ctx, tx, targets)
	case target.key == "":
		return nil, errMediaMissing
	case write && !target.write:
		return nil, errMediaPermission
	default:
		result, err = req.item(ctx, tx, target, s.media != nil)
	}
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	// No book, membership or account lock is held across network I/O.
	if req.object.Key != "" {
		switch {
		case req.method == http.MethodGet || req.verifyRetry:
			// A retry can release the client's last local copy. Verify the
			// stored bytes even when the incoming hash matches PostgreSQL.
			req.data, err = req.object.Read(ctx, s.media)
		case req.method == http.MethodPut:
			target, err = s.uploadMedia(ctx, req, target)
			req.changed = err == nil
		}
		if err != nil {
			return nil, err
		}
	}
	if req.changed {
		s.NotifyLive(req.vault)
		if target.peerVault != "" && target.peerVault != req.vault {
			s.NotifyLive(target.peerVault)
		}
	}
	return result, nil
}

func (r *mediaRequest) authorize(ctx context.Context, tx pgx.Tx, write bool) (map[tallyRef]mediaTarget, error) {
	role, vis, err := activeBookSeat(ctx, tx, r.vault, r.account, r.device, write)
	if err != nil {
		return nil, err
	}
	create, err := rolepolicy.Allows(ctx, tx, r.vault, r.account, rolepolicy.EntryCreate)
	if err != nil {
		return nil, err
	}
	edit, err := rolepolicy.Allows(ctx, tx, r.vault, r.account, rolepolicy.EntryAmend)
	if err != nil {
		return nil, err
	}
	create = create && CheckEventPermissionByRole(role, EventEntryCreated)
	edit = edit && CheckEventPermissionByRole(role, EventEntryAmended)
	targets := make(map[tallyRef]mediaTarget)
	if len(r.ids.Private) > 0 {
		if err = r.privateTargets(ctx, tx, targets, vis, create, edit); err != nil {
			return nil, err
		}
	}
	if len(r.ids.Shared) > 0 && !vis.Limited() {
		if err = r.sharedTargets(ctx, tx, targets, create, edit, write); err != nil {
			return nil, err
		}
	}
	if len(r.ids.Bills) > 0 && !vis.Limited() && roleSatisfies(role, "viewer") {
		if err = r.billTargets(ctx, tx, targets, create, edit); err != nil {
			return nil, err
		}
	}
	if len(r.ids.Products) > 0 {
		// Use the inventory seat rules, independent of transaction visibility.
		if vis.Limited() || !roleSatisfies(role, "viewer") {
			return nil, errMediaPermission
		}
		access, lookupErr := inventoryPermissions(ctx, tx, r.vault, r.account, create, edit)
		if lookupErr != nil {
			return nil, lookupErr
		}
		if !access.read {
			return nil, errMediaPermission
		}
		upload := access.manage
		if access.grant == rolepolicy.InventoryLegacy || (access.manage && r.method != http.MethodGet) {
			err = gold.Require(ctx, tx, r.account)
			if errors.Is(err, gold.ErrRequired) && access.grant != rolepolicy.InventoryLegacy && r.method == http.MethodPost {
				upload = false
				err = nil
			}
		}
		if err != nil {
			return nil, err
		}
		if err = r.productTargets(ctx, tx, targets, upload); err != nil {
			return nil, err
		}
	}
	return targets, nil
}

func (r *mediaRequest) productTargets(ctx context.Context, tx pgx.Tx, out map[tallyRef]mediaTarget, manage bool) error {
	rows, err := tx.Query(ctx, `SELECT p.id::text, origin.mutation_id::text
 FROM inventory_records p JOIN inventory_records origin
 ON origin.vault_id=p.vault_id AND origin.id=p.id AND origin.kind='product' AND origin.base_revision=0
 WHERE p.vault_id=$1::uuid AND p.kind='product' AND p.is_current AND p.id=ANY($2::uuid[])`, r.vault, r.ids.Products)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, key string
		if err = rows.Scan(&id, &key); err != nil {
			return err
		}
		out[tallyRef{"product", id}] = mediaTarget{key: key, write: manage, edit: manage}
	}
	return rows.Err()
}

// A bill remains private to readers of this book's transactions, even when
// its balance is visible on a customer's tally. The same book lock as sale
// writes and grants is already held for uploads and removals.
func (r *mediaRequest) billTargets(ctx context.Context, tx pgx.Tx, out map[tallyRef]mediaTarget, create, edit bool) error {
	allowed, err := transactionAccess(ctx, tx, r.vault, r.account)
	if err != nil || !allowed {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT sale.id::text,origin.mutation_id::text,COALESCE(origin.account_id=$3::uuid,false)
 FROM book_transactions sale
 JOIN book_transactions origin ON origin.vault_id=sale.vault_id AND origin.id=sale.id AND origin.base_revision=0
 WHERE sale.vault_id=$1::uuid AND sale.id=ANY($2::uuid[]) AND sale.is_current AND NOT sale.deleted
 AND sale.kind='sale' AND sale.bill IS NOT NULL`, r.vault, r.ids.Bills, r.account)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, key string
		var own bool
		if err = rows.Scan(&id, &key, &own); err != nil {
			return err
		}
		out[tallyRef{"bill", id}] = mediaTarget{key: key, write: edit || own && create, edit: edit}
	}
	return rows.Err()
}

// Use the original creation event and the same author field as loadVaultEvents.
// Fail closed on ambiguous old IDs. Private pre-link rows stay private even if
// the customer subsequently shares a tab with a different book.
func (r *mediaRequest) privateTargets(ctx context.Context, tx pgx.Tx, out map[tallyRef]mediaTarget, vis rolepolicy.Visibility, create, edit bool) error {
	var projection *Projection
	if vis.Limited() {
		var err error
		projection, err = LoadVaultProjection(ctx, tx, r.vault)
		if err != nil {
			return err
		}
	}
	rows, err := tx.Query(ctx, `SELECT e.event_id::text,e.payload->>'entry_id',COALESCE(e.payload->>'relationship_id',''),
   COALESCE((CASE WHEN NULLIF(e.event_sig_b64,'') IS NOT NULL THEN e.signed_actor_account_id ELSE e.account_id END)=$3::uuid,false),
   ($4 AND EXISTS(SELECT 1 FROM tab_parties p WHERE p.vault_id=e.vault_id AND p.relationship_id::text=e.payload->>'relationship_id')),
   COUNT(*) OVER(PARTITION BY e.payload->>'entry_id')
 FROM events e
 WHERE e.vault_id=$1::uuid AND e.event_type='entry_created' AND e.redacted_at IS NULL
 AND e.payload->>'entry_id'=ANY($2::text[])
 AND NOT EXISTS(SELECT 1 FROM events d WHERE d.vault_id=e.vault_id AND d.event_type='entry_deleted'
  AND d.redacted_at IS NULL AND COALESCE(d.local_target_id,d.target_id::text)=e.payload->>'entry_id')`,
		r.vault, r.ids.Private, r.account, vis.Limited())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key, id, relationshipID string
		var own, linked bool
		var count int
		if err = rows.Scan(&key, &id, &relationshipID, &own, &linked, &count); err != nil {
			return err
		}
		if count != 1 || linked {
			continue
		}
		if projection != nil {
			entry := projection.Entries[id]
			if entry == nil || entry.RelationshipID != relationshipID || entry.IsDeleted || entry.DeletedAt != nil || (vis.OwnEntriesOnly && (!own || entry.creatorAccountID != r.account)) {
				continue
			}
			rel := projection.Relationships[entry.RelationshipID]
			if rel == nil || rel.ArchivedAt != nil || !visibleCustomer(projection.Users[rel.UserBID]) {
				continue
			}
		}
		out[tallyRef{"private", id}] = mediaTarget{key: key, write: edit || own && create, edit: edit}
	}
	return rows.Err()
}

func (r *mediaRequest) sharedTargets(ctx context.Context, tx pgx.Tx, out map[tallyRef]mediaTarget, create, edit, lock bool) error {
	q := `SELECT e.id::text, COALESCE(writer.actor=$3::uuid,false),
   (p.role=writer.created_by AND t.closed_at IS NULL AND (t.recording_mode<>'notify_one_way' OR p.role='a')),
   COALESCE((SELECT other.vault_id::text FROM tab_parties other WHERE other.tab_id=e.tab_id AND other.role<>p.role AND other.joined_at IS NOT NULL),'')
 FROM tab_entries e JOIN tabs t ON t.id=e.tab_id JOIN tab_parties p ON p.tab_id=e.tab_id
 `+tallyWriterSQL+`
 WHERE e.id=ANY($2::uuid[]) AND p.vault_id=$1::uuid AND p.joined_at IS NOT NULL
  AND p.relationship_id IS NOT NULL AND e.kind='entry' AND e.voided_by_entry_id IS NULL
  AND e.removal_state IS DISTINCT FROM 'approved'`
	if lock {
		q += " FOR UPDATE OF t,e,p"
	}
	rows, err := tx.Query(ctx, q, r.vault, r.ids.Shared, r.account)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, peer string
		var own, authorSide bool
		if err = rows.Scan(&id, &own, &authorSide, &peer); err != nil {
			return err
		}
		out[tallyRef{"shared", id}] = mediaTarget{key: id, peerVault: peer, write: authorSide && (edit || own && create), edit: authorSide && edit}
	}
	return rows.Err()
}

func infoForAttachment(ref tallyRef, id, contentType string, size int, canDelete bool) attachmentInfo {
	kind := "voice"
	switch contentType {
	case "image/jpeg":
		kind = "image"
	case "application/pdf":
		kind = "pdf"
	}
	return attachmentInfo{ID: id, EntryID: ref.id, Scope: ref.scope, Kind: kind, ContentType: contentType, ByteSize: size, CanDelete: canDelete}
}

func (r *mediaRequest) index(ctx context.Context, tx pgx.Tx, targets map[tallyRef]mediaTarget) (attachmentIndex, error) {
	result := attachmentIndex{
		Attachments: []attachmentInfo{}, WritablePrivateIDs: []string{},
		WritableSharedIDs: []string{}, WritableBillIDs: []string{}, WritableProductIDs: []string{}, SupportsPDF: r.includePDF,
	}
	var private, shared, bills, products []string
	for ref, target := range targets {
		switch ref.scope {
		case "private":
			private = append(private, target.key)
			if target.write {
				result.WritablePrivateIDs = append(result.WritablePrivateIDs, ref.id)
			}
		case "shared":
			shared = append(shared, target.key)
			if target.write {
				result.WritableSharedIDs = append(result.WritableSharedIDs, ref.id)
			}
		case "bill":
			bills = append(bills, target.key)
			if target.write {
				result.WritableBillIDs = append(result.WritableBillIDs, ref.id)
			}
		case "product":
			products = append(products, target.key)
			if target.write {
				result.WritableProductIDs = append(result.WritableProductIDs, ref.id)
			}
		}
	}
	rows, err := tx.Query(ctx, `SELECT entry_id::text,
 CASE WHEN private_event_id IS NOT NULL THEN 'private' WHEN shared_entry_id IS NOT NULL THEN 'shared'
      WHEN bill_mutation_id IS NOT NULL THEN 'bill' ELSE 'product' END,
 id::text,content_type,byte_size,COALESCE(uploader_id=$3::uuid,false),
 shared_entry_id IS NULL OR vault_id=$4::uuid
 FROM tally_attachments WHERE removed_at IS NULL AND pending_until IS NULL AND (private_event_id=ANY($1::uuid[]) OR shared_entry_id=ANY($2::uuid[])
 OR (vault_id=$4::uuid AND (bill_mutation_id=ANY($5::uuid[]) OR product_mutation_id=ANY($6::uuid[]))))
 ORDER BY created_at,id`, private, shared, r.account, r.vault, bills, products)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var ref tallyRef
		var id, mime string
		var size int
		var own, sameBook bool
		if err = rows.Scan(&ref.id, &ref.scope, &id, &mime, &size, &own, &sameBook); err != nil {
			return result, err
		}
		target, ok := targets[ref]
		if !ok || (mime == "application/pdf" && !r.includePDF) {
			continue
		}
		result.Attachments = append(result.Attachments, infoForAttachment(ref, id, mime, size, sameBook && target.write && (target.edit || own)))
	}
	return result, rows.Err()
}

// Caller holds the same book lock as inventory writers and activates the
// replacement in this transaction. Retain the old ID as a retry tombstone.
func (r *mediaRequest) retireProductPhoto(ctx context.Context, tx pgx.Tx, target mediaTarget) error {
	_, err := tx.Exec(ctx, `UPDATE tally_attachments SET media=NULL,removed_at=now()
 WHERE vault_id=$1::uuid AND product_mutation_id=$2::uuid AND removed_at IS NULL AND pending_until IS NULL`,
		r.vault, target.key)
	return err
}

func (r *mediaRequest) item(ctx context.Context, tx pgx.Tx, target mediaTarget, useStore bool) (any, error) {
	var private, mutual, bill, product *string
	switch r.target.scope {
	case "private":
		private = &target.key
	case "shared":
		mutual = &target.key
	case "bill":
		bill = &target.key
	case "product":
		product = &target.key
	default:
		return nil, errMediaMissing
	}
	// Test both the immutable parent and attachment ID even on a byte read.
	args := []any{r.vault, private, mutual, bill, product, r.id}
	const parent = `(private_event_id=$2::uuid OR shared_entry_id=$3::uuid OR
 (vault_id=$1::uuid AND (bill_mutation_id=$4::uuid OR product_mutation_id=$5::uuid)))`
	const item = ` WHERE id=$6::uuid AND ` + parent
	switch r.method {
	case http.MethodGet:
		err := tx.QueryRow(ctx, `SELECT media,content_type,COALESCE(a.object_key,''),a.byte_size,o.sha256
 FROM tally_attachments a LEFT JOIN media_objects o ON o.object_key=a.object_key AND o.byte_size=a.byte_size`+
			item+` AND removed_at IS NULL AND pending_until IS NULL`, args...).
			Scan(&r.data, &r.contentType, &r.object.Key, &r.object.Size, &r.object.SHA256)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errMediaMissing
		}
		return nil, err
	case http.MethodDelete:
		var mine, sameBook bool
		err := tx.QueryRow(ctx, `SELECT COALESCE(uploader_id=$7::uuid,false),
 shared_entry_id IS NULL OR vault_id=$1::uuid FROM tally_attachments`+item+
			` AND removed_at IS NULL FOR UPDATE`, append(args, r.account)...).Scan(&mine, &sameBook)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		if !sameBook || (!mine && !target.edit) {
			return nil, errMediaPermission
		}
		_, err = tx.Exec(ctx, `UPDATE tally_attachments SET media=NULL,removed_at=NOW()`+item, args...)
		r.changed = err == nil
		return nil, err
	case http.MethodPut:
		info := infoForAttachment(r.target, r.id, r.contentType, len(r.data), true)
		// Expired reservations are the only non-tombstone rows that can be
		// retried with a different object key. DELETE also clears pending_until.
		if _, err := tx.Exec(ctx, `DELETE FROM tally_attachments WHERE `+parent+
			` AND vault_id=$1::uuid AND (id=$6::uuid OR product_mutation_id IS NOT NULL) AND pending_until <= now()`, args...); err != nil {
			return nil, err
		}
		var original []byte
		var contentType string
		var mine, pending bool
		err := tx.QueryRow(ctx, `SELECT media,content_type,COALESCE(uploader_id=$7::uuid,false),pending_until IS NOT NULL,
 COALESCE(a.object_key,''),a.byte_size,o.sha256
 FROM tally_attachments a LEFT JOIN media_objects o ON o.object_key=a.object_key AND o.byte_size=a.byte_size`+item,
			append(args, r.account)...).Scan(&original, &contentType, &mine, &pending, &r.object.Key, &r.object.Size, &r.object.SHA256)
		if err == nil {
			sum := sha256.Sum256(r.data)
			if !mine || contentType != r.contentType || !(bytes.Equal(original, r.data) || bytes.Equal(r.object.SHA256, sum[:])) {
				return nil, errMediaConflict
			}
			if pending {
				return nil, shared.ErrMediaUnavailable
			}
			r.verifyRetry = r.object.Key != ""
			return info, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		// One document and one recording are independent of the four photos.
		// Both audio containers consume the same recording slot.
		types, limit := []string{r.contentType}, 1
		switch info.Kind {
		case "voice":
			types = []string{"audio/mp4", "audio/webm"}
		case "image":
			limit = 4
		}
		var used int64
		var count int
		if err = tx.QueryRow(ctx, `SELECT
   (SELECT COALESCE(SUM(byte_size),0) FROM tally_attachments WHERE vault_id=$1::uuid AND removed_at IS NULL),
   (SELECT COUNT(*) FROM tally_attachments WHERE `+parent+`
     AND content_type=ANY($6::text[]) AND removed_at IS NULL
     AND (product_mutation_id IS NULL OR pending_until IS NOT NULL))`, r.vault, private, mutual, bill, product, types).Scan(&used, &count); err != nil {
			return nil, err
		}
		if product != nil && count > 0 {
			// Serialize replacement uploads without holding a lock during PUT.
			return nil, shared.ErrMediaUnavailable
		}
		if used+int64(len(r.data)) > maxBookMedia || count >= limit {
			return nil, errMediaLimit
		}
		inline := r.data
		var key *string
		if useStore {
			sum := sha256.Sum256(r.data)
			r.object = shared.MediaObject{Key: "v1/" + uuid.NewString(), Size: int64(len(r.data)), SHA256: sum[:]}
			key, inline = &r.object.Key, nil
			if _, err = tx.Exec(ctx, `INSERT INTO media_objects(object_key,byte_size,sha256) VALUES($1,$2,$3)`,
				r.object.Key, r.object.Size, r.object.SHA256); err != nil {
				return nil, err
			}
		} else if product != nil {
			if err = r.retireProductPhoto(ctx, tx, target); err != nil {
				return nil, err
			}
		}
		tag, err := tx.Exec(ctx, `INSERT INTO tally_attachments(id,vault_id,entry_id,uploader_id,private_event_id,shared_entry_id,bill_mutation_id,product_mutation_id,content_type,byte_size,media,object_key,pending_until)
   VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9,$10,$11,$12,
   CASE WHEN $12::text IS NOT NULL THEN now()+interval '15 minutes' END) ON CONFLICT(id) DO NOTHING`,
			r.id, r.vault, r.target.id, r.account, private, mutual, bill, product, r.contentType, len(r.data), inline, key)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() != 1 {
			return nil, errMediaConflict
		}
		r.changed = !useStore
		return info, nil
	}
	return nil, errMediaPermission
}
