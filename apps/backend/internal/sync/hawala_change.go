package sync

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
)

type hawalaChange struct {
	ID               string `json:"id"`
	Action           string `json:"action"`
	ExpectedRevision int64  `json:"expected_revision"`
	Reason           string `json:"reason"`
}

func parseHawalaChange(raw []byte, c *hawalaChange) bool {
	return decodeBookObject(raw, map[string]any{
		"id": &c.ID, "action": &c.Action, "expected_revision": &c.ExpectedRevision, "reason": &c.Reason,
	})
}

type hawalaHistoryRecord struct {
	hawalaRecord
	// The device that asked for this change recognises it by this.
	MutationID string `json:"mutation_id"`
	Action     string `json:"action"`
	Reason     string `json:"reason"`
	Actor      string `json:"actor"`
	RecordedAt int64  `json:"recorded_at_ms"`
}

// Do not expose the history, identity or reason through ordinary ledger
// reads. The journal and its history share the same access check.
func (h *Handler) HawalaHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !requireHawalaJournalClient(w, r) {
		return
	}
	vault, id := chi.URLParam(r, "vault_id"), chi.URLParam(r, "hawala_id")
	if !ledgerUUID(vault) || !ledgerUUID(id) {
		httpx.Error(w, http.StatusBadRequest, "invalid book or hawala")
		return
	}
	ctx := r.Context()
	result, err := h.svc.withTransactionAccess(ctx, vault, claims.AccountID, claims.InstallID, "", func(tx pgx.Tx, _ []string) (any, bool, error) {
		rows, err := tx.Query(ctx, `SELECT j.mutation_id::text,j.revision,j.data,j.action,j.reason,
			COALESCE(NULLIF(btrim(a.display_name),''), NULLIF(btrim(a.name),''),'—'),
			(EXTRACT(EPOCH FROM j.recorded_at)*1000)::bigint
			FROM book_hawala_history j LEFT JOIN accounts a ON a.id=j.account_id
			WHERE j.vault_id=$1::uuid AND j.id=$2::uuid ORDER BY j.revision`, vault, id)
		if err != nil {
			return nil, false, err
		}
		defer rows.Close()
		records := []hawalaHistoryRecord{}
		for rows.Next() {
			var v hawalaHistoryRecord
			if err := rows.Scan(&v.MutationID, &v.Revision, &v.hawalaInput, &v.Action, &v.Reason, &v.Actor, &v.RecordedAt); err != nil {
				return nil, false, err
			}
			if err := v.checkJournalVersion(r.Header.Get("X-Kaata-Hawala")); err != nil {
				return nil, false, err
			}
			v.Cancelled = v.Action == "cancel"
			records = append(records, v)
		}
		return map[string]any{"records": records}, false, rows.Err()
	})
	writeHawalaResponse(w, result, err)
}

type hawalaAccount struct{ relationship, currency string }

// Keep zero balances in the map for eligibility checks. For a cancellation
// next is nil, so we compute the exact inverse of the latest revision.
func hawalaAccounts(next, old *hawalaInput) map[hawalaAccount]int64 {
	amounts := map[hawalaAccount]int64{}
	add := func(h *hawalaInput, sign int64) bool {
		if h == nil {
			return true
		}
		sender, recipient, ok := h.sideAmounts()
		if !ok {
			return false
		}
		addParty := func(p hawalaParty, amount int64) {
			if p.Relationship == "" {
				return
			}
			if p.method() == "cash" {
				amount = 0
			}
			// Keep cash links eligible for the same privacy and ownership
			// checks, without erasing a prior revision's ledger reversal.
			amounts[hawalaAccount{p.Relationship, h.Currency}] += amount
		}
		addParty(h.Sender, sign*sender)
		addParty(h.Recipient, -sign*recipient)
		return true
	}
	if !add(next, 1) || !add(old, -1) {
		return nil
	}
	return amounts
}

// Compare independently by currency. Never combine different denominations
// or permit a pair of offsetting postings to bypass a zero-delta edit.
func validHawalaDeltas(in PushInput, old *hawalaInput) bool {
	next := in.hawala
	if in.hawalaChange != nil && in.hawalaChange.Action == "cancel" {
		next = nil
	}
	expected := hawalaAccounts(next, old)
	if expected == nil {
		return false
	}
	for _, ev := range in.Events {
		var leg entryCreatedPayload
		if json.Unmarshal(ev.Payload, &leg) != nil {
			return false
		}
		amount, err := credit.Minor(leg.AmountAFN.String())
		if err != nil || amount <= 0 {
			return false
		}
		if leg.Type == "payment" {
			amount = -amount
		}
		key := hawalaAccount{leg.RelationshipID, leg.Currency}
		if expected[key] != amount {
			return false
		}
		delete(expected, key)
	}
	for _, n := range expected {
		if n != 0 {
			return false
		}
	}
	return true
}

func hawalaEventIDs(events []PushEvent) []string {
	ids := make([]string, len(events))
	for i, ev := range events {
		ids[i] = ev.EventID
	}
	slices.Sort(ids)
	return ids
}

// Check retries before the optimistic revision test. An acknowledgement lost
// before another member's edit must replay the original result, never apply
// the delta twice. Event IDs distinguish two otherwise identical corrections.
func hawalaRetry(ctx context.Context, tx pgx.Tx, in PushInput, high int64) (*PushResponse, error) {
	request := hawalaChange{ID: in.hawala.ID, Action: "create"}
	if in.hawalaChange != nil {
		request = *in.hawalaChange
	}
	var row hawalaRecord
	var sameActor bool
	var ids []string
	stored := hawalaChange{ID: request.ID}
	err := tx.QueryRow(ctx, `SELECT revision,data,COALESCE(account_id=$3::uuid,false),
		action,reason,base_revision,event_ids FROM book_hawala_history
		WHERE vault_id=$1::uuid AND mutation_id=$2::uuid`, in.VaultID, request.ID, in.AccountID).
		Scan(&row.Revision, &row.hawalaInput, &sameActor, &stored.Action, &stored.Reason, &stored.ExpectedRevision, &ids)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := row.checkJournalVersion(in.hawalaVersion); err != nil {
		return nil, err
	}
	if !sameActor || row.withSettlementDefaults() != in.hawala.withSettlementDefaults() || stored != request ||
		(in.hawalaChange != nil && !slices.Equal(ids, hawalaEventIDs(in.Events))) {
		return nil, errHawalaConflict
	}
	row.Cancelled = stored.Action == "cancel"
	res := &PushResponse{Hawala: &row, Accepted: []AcceptedEvent{}, Duplicates: []string{}, Rejected: []RejectedEvent{}, VaultServerSeqHigh: high}
	for _, ev := range in.Events {
		match, err := creditDuplicateMatches(ctx, tx, in.VaultID, ev)
		if err != nil {
			return nil, err
		}
		if !match {
			return nil, errHawalaConflict
		}
		res.Duplicates = append(res.Duplicates, ev.EventID)
	}
	return res, nil
}

// The per-vault write lock prevents two heads from claiming the same next
// revision. Moving the current head and storing the audit snapshot are part
// of the same database transaction as all compensating ledger entries.
func saveHawalaChange(ctx context.Context, tx pgx.Tx, in PushInput, row *hawalaRecord) (*hawalaRecord, error) {
	c := in.hawalaChange
	row.Cancelled = c.Action == "cancel"
	err := tx.QueryRow(ctx, `WITH moved AS (
		UPDATE book_hawalas SET
			revision=(SELECT MAX(revision)+1 FROM book_hawalas WHERE vault_id=$1::uuid),
			account_id=$3::uuid, recorded_at=clock_timestamp(), data=$4::jsonb, cancelled=$5
		WHERE vault_id=$1::uuid AND id=$2::uuid AND revision=$6 AND NOT cancelled
		RETURNING vault_id,id,revision,account_id,recorded_at,data
	)
	INSERT INTO book_hawala_history
		(vault_id,id,revision,account_id,recorded_at,data,mutation_id,base_revision,action,reason,event_ids)
		SELECT vault_id,id,revision,account_id,recorded_at,data,$7::uuid,$6,$8,$9,$10
		FROM moved RETURNING revision`,
		in.VaultID, row.ID, in.AccountID, row.hawalaInput, row.Cancelled, c.ExpectedRevision, c.ID, c.Action, c.Reason, hawalaEventIDs(in.Events)).Scan(&row.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errHawalaConflict
	}
	return row, err
}
