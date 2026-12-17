package sync

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/shared"
)

// ShareBill publishes only files already stored through the Kaata Gold upload route.
// Receiving a bill and using files one can already read require no subscription.
func (h *Handler) ShareBill(bills *shared.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		claims, ok := auth.ClaimsFromContext(r.Context())
		if !ok || !ledgerUUID(claims.AccountID) || !ledgerUUID(claims.InstallID) {
			httpx.Error(w, 401, "authentication required")
			return
		}
		req := mediaRequest{account: claims.AccountID, device: claims.InstallID, vault: chi.URLParam(r, "vault_id")}
		bill, err := shared.ReadAttachmentBill(w, r)
		if err != nil || !ledgerUUID(req.vault) || strings.TrimSpace(bill.CustomerID) == "" {
			httpx.Error(w, 400, "invalid bill or attachment selection")
			return
		}
		seen := make(map[string]bool)
		for _, a := range bill.Attachments {
			if !ledgerUUID(a.ID) || !ledgerUUID(a.EntryID) {
				httpx.Error(w, 400, "invalid attachment reference")
				return
			}
			if seen[a.EntryID] {
				continue
			}
			seen[a.EntryID] = true
			if a.Scope == "private" {
				req.ids.Private = append(req.ids.Private, a.EntryID)
			} else {
				req.ids.Shared = append(req.ids.Shared, a.EntryID)
			}
		}
		token, err := h.svc.publishBill(r.Context(), &req, bill)
		switch {
		case errors.Is(err, ErrNotMember), errors.Is(err, errReadmittedDeviceRetired), errors.Is(err, ErrVisibilityRestricted):
			writeMembershipDenied(w, err)
		case errors.Is(err, errMediaPermission):
			httpx.ErrorCode(w, 403, "bill_links_disabled", "this book does not allow bill links")
		case errors.Is(err, shared.ErrAttachmentUnavailable):
			httpx.ErrorCode(w, 409, "bill_changed", "the bill or attachments changed")
		case err != nil:
			log.Printf("publish bill with attachments: %v", err)
			httpx.Error(w, 500, "could not publish bill")
		default:
			bills.WriteCreated(w, token, bill.Bill.V, len(bill.Attachments))
		}
	}
}

func (s *Service) publishBill(ctx context.Context, req *mediaRequest, bill *shared.AttachmentBill) (string, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// The same lock order as media writes covers role changes and new signed
	// events (including the bill-link switch) through snapshot publication.
	_, vis, err := activeBookSeat(ctx, tx, req.vault, req.account, req.device, true)
	if err != nil {
		return "", err
	}
	if vis.Limited() {
		return "", ErrVisibilityRestricted
	}
	p, err := LoadVaultProjection(ctx, tx, req.vault)
	if err != nil {
		return "", err
	}
	if p.VaultSettings["share_bill_links"] == "false" {
		return "", errMediaPermission
	}
	customer := p.Users[bill.CustomerID]
	if !visibleCustomer(customer) || strings.TrimSpace(customer.DisplayName) != strings.TrimSpace(bill.Bill.Person) {
		return "", shared.ErrAttachmentUnavailable
	}
	// Different currencies and closed shared periods can refer to distinct
	// relationships. Every source must resolve to the SAME local customer.
	targets := make(map[tallyRef]mediaTarget)
	if len(req.ids.Private) > 0 {
		if err = req.privateTargets(ctx, tx, targets, vis, false, false); err != nil {
			return "", err
		}
		for _, id := range req.ids.Private {
			entry := p.Entries[id]
			if entry == nil || entry.IsDeleted || entry.DeletedAt != nil || entry.DisputedAt != nil {
				return "", shared.ErrAttachmentUnavailable
			}
			rel := p.Relationships[entry.RelationshipID]
			amount, err := entry.AmountAFN.Float64()
			if rel == nil || rel.UserBID != bill.CustomerID || rel.ArchivedAt != nil || err != nil ||
				!bill.MatchesEntry(id, entry.Currency, entry.Type, amount, entry.CreatedAt, entry.Note) {
				return "", shared.ErrAttachmentUnavailable
			}
		}
	}
	if len(req.ids.Shared) > 0 {
		if err = req.sharedTargets(ctx, tx, targets, false, false, true); err != nil {
			return "", err
		}
		if err = req.checkSharedBill(ctx, tx, p, bill); err != nil {
			return "", err
		}
	}
	if len(targets) != len(req.ids.Private)+len(req.ids.Shared) {
		return "", shared.ErrAttachmentUnavailable
	}
	types, err := lockBillFiles(ctx, tx, targets, bill.Attachments)
	if err != nil {
		return "", err
	}
	token, err := bill.Freeze(ctx, tx, types)
	if err != nil {
		return "", err
	}
	return token, tx.Commit(ctx)
}

// sharedTargets has locked the visible tab entries and the caller's party.
// Check the party's perspective, including on formerly shared tallies.
func (req *mediaRequest) checkSharedBill(ctx context.Context, tx pgx.Tx, p *Projection, bill *shared.AttachmentBill) error {
	rows, err := tx.Query(ctx, `
		SELECT e.id::text, p.relationship_id::text, t.currency, e.amount_minor,
			CASE WHEN left(e.direction,1)=p.role THEN 'debt' ELSE 'payment' END,
			e.occurred_at_ms,e.note
		  FROM tab_entries e JOIN tabs t ON t.id=e.tab_id JOIN tab_parties p ON p.tab_id=e.tab_id
		 WHERE p.vault_id=$1::uuid AND p.joined_at IS NOT NULL AND e.id=ANY($2::uuid[])
		   AND p.relationship_id IS NOT NULL AND e.status IN ('accepted','recorded')`, req.vault, req.ids.Shared)
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := make(map[string]bool)
	for rows.Next() {
		var id, relID, currency, direction string
		var minor, date int64
		var note *string
		if err := rows.Scan(&id, &relID, &currency, &minor, &direction, &date, &note); err != nil {
			return err
		}
		rel := p.Relationships[relID]
		if seen[id] || rel == nil || rel.UserBID != bill.CustomerID || rel.ArchivedAt != nil ||
			!bill.MatchesEntry(id, currency, direction, float64(minor)/100, date, note) {
			return shared.ErrAttachmentUnavailable
		}
		seen[id] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(seen) != len(req.ids.Shared) {
		return shared.ErrAttachmentUnavailable
	}
	return nil
}

// Join the exact immutable creation event or shared entry before exposing any
// metadata. FOR SHARE keeps a concurrent removal from changing the selected
// files while PostgreSQL freezes them.
func lockBillFiles(ctx context.Context, tx pgx.Tx, targets map[tallyRef]mediaTarget, refs []shared.AttachmentRef) (map[string]string, error) {
	ids, entries := make([]string, len(refs)), make([]string, len(refs))
	private, mutual := make([]*string, len(refs)), make([]*string, len(refs))
	for i, a := range refs {
		ids[i] = a.ID
		entries[i] = a.EntryID
		key := targets[tallyRef{a.Scope, a.EntryID}].key
		if key == "" {
			return nil, shared.ErrAttachmentUnavailable
		}
		if a.Scope == "private" {
			private[i] = &key
		} else {
			mutual[i] = &key
		}
	}
	rows, err := tx.Query(ctx, `
		SELECT a.id::text,a.content_type FROM tally_attachments a
		  JOIN unnest($1::uuid[],$2::uuid[],$3::uuid[],$4::uuid[]) AS selected(id,entry_id,private_id,shared_id)
		    ON selected.id=a.id AND selected.entry_id=a.entry_id
		       AND (selected.private_id=a.private_event_id OR selected.shared_id=a.shared_entry_id)
		 WHERE a.removed_at IS NULL ORDER BY a.id FOR SHARE OF a`, ids, entries, private, mutual)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	types := make(map[string]string, len(refs))
	for rows.Next() {
		var id, mime string
		if err := rows.Scan(&id, &mime); err != nil {
			return nil, err
		}
		types[id] = mime
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(types) != len(refs) {
		return nil, shared.ErrAttachmentUnavailable
	}
	return types, nil
}
