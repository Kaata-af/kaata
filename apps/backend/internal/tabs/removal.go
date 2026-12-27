package tabs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"sort"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/credit"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	ErrRequesterUnavailable = errors.New("the requester no longer has permission to authorize this change")
	ErrInvalidRemoval    = errors.New("a valid removal action, request ID and request revision are required")
	ErrRemovalIneligible = errors.New("only an active agreed tally can be removed by agreement")
	ErrRemovalConflict   = errors.New("this removal request has changed; refresh the tally")
	ErrRemovalWrongParty = errors.New("only the requesting side may withdraw and only the other party may decide")
)

const removalSemanticsVersion = "tally-removal-v1"

type RemovalInput struct {
	Action      string `json:"action"`
	RequestID   string `json:"request_id"`
	ExpectedRev *int64 `json:"expected_rev,omitempty"`
}

type removalRequest struct {
	ID, By, AccountID, MemberRole, State string
	ExpectedRev                          int64
	DeciderAccountID                     *string
	Replacement                          *Replacement
}

func loadRemovalRequest(ctx context.Context, q querier, tabID, entryID, requestID string) (*removalRequest, error) {
	var r removalRequest
	err := q.QueryRow(ctx, `SELECT id::text,requested_by,requester_account_id::text,requester_member_role,state,expected_rev,decider_account_id::text,replacement
	 FROM tab_entry_removal_requests WHERE id=$1::uuid AND tab_id=$2::uuid AND entry_id=$3::uuid
	 UNION ALL SELECT id::text,requested_by,requester_account_id::text,requester_member_role,state,expected_rev,withdrawn_by_account_id::text,replacement
	 FROM tab_entry_proposal_ends WHERE id=$1::uuid AND tab_id=$2::uuid AND entry_id=$3::uuid`, requestID, tabID, entryID).
		Scan(&r.ID, &r.By, &r.AccountID, &r.MemberRole, &r.State, &r.ExpectedRev, &r.DeciderAccountID, &r.Replacement)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &r, err
}

// Removal never changes the original acceptance evidence. A second explicit
// agreement appends a reversal, and the original's void pointer changes the
// existing balance projection atomically with that journal entry.
func (s *Service) Removal(ctx context.Context, p Party, entryID string, in RemovalInput) (EntryResponse, error) {
	return s.changeProposal(ctx, p, entryID, in, false, nil)
}

// One lock order, pending slot and credit boundary for both proposal kinds.
func (s *Service) changeProposal(ctx context.Context, p Party, entryID string, in RemovalInput, correction bool, replacement *Replacement) (EntryResponse, error) {
	if p.ActorAccountID == "" {
		return EntryResponse{}, ErrAuthRequired
	}
	permission := rolepolicy.EntryDelete
	if in.Action == "decline" {
		permission = rolepolicy.EntryAmend
	}
	if !p.allowsAction(rankEditor, permission) {
		return EntryResponse{}, ErrRoleInsufficient
	}
	id, err := uuid.Parse(in.RequestID)
	if err != nil || id == uuid.Nil || id.String() != in.RequestID ||
		(in.Action != "request" && in.Action != "approve" && in.Action != "decline" && in.Action != "withdraw") ||
		(in.ExpectedRev != nil && *in.ExpectedRev <= 0) || (in.Action == "request" && in.ExpectedRev == nil) {
		return EntryResponse{}, ErrInvalidRemoval
	}
	if _, err = uuid.Parse(entryID); err != nil {
		return EntryResponse{}, ErrEntryNotFound
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return EntryResponse{}, err
	}
	defer tx.Rollback(ctx)

	// Request identity is immutable. Read it before taking account locks so
	// approval follows account -> credit -> history -> tab, including the
	// requester's author FK/name lookup. Re-read its state under the tab lock.
	prior, err := loadRemovalRequest(ctx, tx, p.TabID, entryID, in.RequestID)
	if err != nil {
		return EntryResponse{}, err
	}
	if prior != nil && (prior.Replacement != nil) != correction {
		return EntryResponse{}, ErrRemovalConflict
	}
	if in.Action != "request" && prior == nil {
		return EntryResponse{}, ErrRemovalConflict
	}
	if in.Action == "withdraw" {
		if prior.By != p.Role {
			return EntryResponse{}, ErrRemovalWrongParty
		}
	} else if in.Action != "request" && (prior.By == p.Role || prior.AccountID == p.ActorAccountID) {
		return EntryResponse{}, ErrRemovalWrongParty
	}
	accounts := []string{p.ActorAccountID}
	if in.Action == "approve" && prior.State == "pending" && prior.AccountID != p.ActorAccountID {
		accounts = append(accounts, prior.AccountID)
	}
	sort.Strings(accounts)
	for _, account := range accounts {
		if err = lockActor(ctx, tx, &account); err != nil {
			if account != p.ActorAccountID && errors.Is(err, ErrAuthRequired) {
				return EntryResponse{}, ErrRequesterUnavailable
			}
			return EntryResponse{}, err
		}
	}
	selected := p
	var requester *Party
	if in.Action == "approve" && prior.State == "pending" {
		rp, e := partyByAccountRoleQuery(ctx, tx, p.TabID, prior.AccountID, prior.By)
		if e != nil || !rp.allowsAction(rankEditor, rolepolicy.EntryDelete) {
			if e != nil && !errors.Is(e, ErrNotFound) {
				return EntryResponse{}, e
			}
			return EntryResponse{}, ErrRequesterUnavailable
		}
		requester = &rp
	}
	// Both consenting sides retain their current credit restrictions. A
	// restricted editor cannot bypass a repayment cap by asking the peer to
	// perform the balance-changing approval on the editor's behalf.
	vaults := map[string]bool{}
	if p.VaultID != nil {
		vaults[*p.VaultID] = true
	}
	if requester != nil && requester.VaultID != nil {
		vaults[*requester.VaultID] = true
	}
	keys := make([]string, 0, len(vaults))
	for key := range vaults {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if err = credit.Lock(ctx, tx, key); err != nil {
			return EntryResponse{}, err
		}
	}
	sources, err := lockChangeSources(ctx, tx, p.TabID, entryID)
	if err != nil {
		return EntryResponse{}, err
	}
	locked, err := lockOpenTab(ctx, tx, p.TabID)
	if err != nil {
		return EntryResponse{}, err
	}
	p, err = recheckParty(ctx, tx, p, rankEditor, permission, false)
	if err != nil {
		return EntryResponse{}, err
	}
	if !sameCreditVault(selected, p) {
		return EntryResponse{}, ErrNotFound
	}
	if requester != nil {
		current, e := recheckParty(ctx, tx, *requester, rankEditor, rolepolicy.EntryDelete, false)
		if errors.Is(e, ErrNotFound) || errors.Is(e, ErrRoleInsufficient) {
			return EntryResponse{}, ErrRequesterUnavailable
		}
		if e != nil {
			return EntryResponse{}, e
		}
		if !sameCreditVault(*requester, current) {
			return EntryResponse{}, ErrRemovalConflict
		}
		requester = &current
	}
	e, err := loadEntryForUpdate(ctx, tx, p, entryID)
	if err != nil {
		return EntryResponse{}, err
	}
	prior, err = loadRemovalRequest(ctx, tx, p.TabID, entryID, in.RequestID)
	if err != nil {
		return EntryResponse{}, err
	}
	respond := func() (EntryResponse, error) {
		tab, e2 := loadTabForParty(ctx, tx, p)
		out := EntryResponse{Entry: e, Tab: tab}
		if e2 == nil && (correction || in.Action == "withdraw") {
			// A replay may find an already corrected replacement. Include the
			// entire suffix so an ack never applies only part of a money change.
			out.Entries, e2 = loadEntries(ctx, tx, tab, e.Rev-1)
		}
		return out, e2
	}
	if prior != nil {
		if (prior.Replacement != nil) != correction {
			return EntryResponse{}, ErrRemovalConflict
		}
		if in.Action == "request" {
			if prior.AccountID != p.ActorAccountID || prior.By != p.Role || prior.ExpectedRev != *in.ExpectedRev ||
				!reflect.DeepEqual(prior.Replacement, replacement) {
				return EntryResponse{}, ErrRemovalConflict
			}
			return respond()
		}
		if in.Action == "withdraw" {
			if prior.By != p.Role {
				return EntryResponse{}, ErrRemovalWrongParty
			}
		} else if prior.By == p.Role || prior.AccountID == p.ActorAccountID {
			return EntryResponse{}, ErrRemovalWrongParty
		}
		wanted := map[string]string{"approve": "approved", "decline": "declined", "withdraw": "withdrawn"}[in.Action]
		if !correction && e.Kind != "opening" && in.Action != "withdraw" && (e.RemovalRequestID == nil || *e.RemovalRequestID != prior.ID) {
			return EntryResponse{}, ErrRemovalConflict
		}
		if prior.State == wanted && (in.Action == "withdraw" || (prior.DeciderAccountID != nil && *prior.DeciderAccountID == p.ActorAccountID)) {
			return respond()
		}
		if prior.State != "pending" || e.Proposal == nil || e.Proposal.RequestID != prior.ID {
			return EntryResponse{}, ErrRemovalConflict
		}
		replacement = prior.Replacement
	} else if in.Action != "request" {
		return EntryResponse{}, ErrRemovalConflict
	}
	if locked.RecordingMode != "review" || (e.Kind != "entry" && e.Kind != "opening") || e.Status != "accepted" {
		return EntryResponse{}, ErrRemovalIneligible
	}
	if e.VoidedByEntryID != nil {
		return EntryResponse{}, ErrAlreadyVoided
	}
	if in.ExpectedRev != nil && e.Rev != *in.ExpectedRev {
		return EntryResponse{}, ErrStaleReview
	}
	if in.Action == "request" && e.Proposal != nil {
		return EntryResponse{}, ErrRemovalConflict
	}
	if in.Action == "request" || in.Action == "approve" {
		var settled bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tab_settlements WHERE tab_id=$1::uuid AND through_seq >= $2)`, p.TabID, e.Seq).Scan(&settled); err != nil {
			return EntryResponse{}, err
		}
		if settled {
			return EntryResponse{}, ErrSettledRecord
		}
		carried, err := recordedEntryCarriedForward(ctx, tx, p.TabID)
		if err != nil {
			return EntryResponse{}, err
		}
		if carried {
			return EntryResponse{}, ErrRecordedHistoryFinal
		}
	}

	// Never strand a proposal if history changed after the request.
	if e.Kind == "opening" && (in.Action == "request" || in.Action == "approve") {
		if err := checkOpeningSources(ctx, tx, p.TabID, sources); err != nil {
			return EntryResponse{}, err
		}
	}
	if correction && (in.Action == "request" || in.Action == "approve") {
		var cashVault *string
		if in.Action == "request" {
			cashVault = p.VaultID
		}
		if err := checkCorrection(ctx, tx, e, replacement, cashVault); err != nil {
			return EntryResponse{}, err
		}
	}
	now := nowMS()
	state := map[string]string{"request": "pending", "approve": "approved", "decline": "declined", "withdraw": "withdrawn"}[in.Action]
	prefix, semantics := "entry_removal_", removalSemanticsVersion
	if correction {
		prefix, semantics = "entry_correction_", "tally-correction-v1"
	}
	event := p.pushEvent(prefix+state, entryID)
	if state == "pending" {
		event.Kind = prefix + "requested"
	}
	if replacement != nil {
		event.ProposedMinor, err = parseAmountMinor(replacement.Amount)
		if err != nil {
			return EntryResponse{}, err
		}
		event.ProposedDirection = replacement.Direction
	}
	var admissions []*linkCreditAdmission
	if in.Action == "approve" {
		if requester == nil {
			return EntryResponse{}, ErrRemovalConflict
		}
		for _, party := range []Party{p, *requester} {
			admission, e2 := s.beginPartyCredit(ctx, tx, party)
			if e2 != nil {
				return EntryResponse{}, e2
			}
			admissions = append(admissions, admission)
		}
	}
	if in.Action == "request" {
		// This is an active, uncarried claim. Check the net change,
		// including direction, without applying any money until approval.
		delta := -partyCreditDelta(p, e.Direction, e.amountMinor)
		if replacement != nil {
			delta += partyCreditDelta(p, replacement.Direction, event.ProposedMinor)
		}
		if err = s.admitCreditDelta(ctx, tx, p, delta); err != nil {
			return EntryResponse{}, err
		}
		result, e2 := tx.Exec(ctx, `INSERT INTO tab_entry_removal_requests
		 (id,tab_id,entry_id,requested_by,requester_account_id,requester_member_role,expected_rev,requested_at_ms,state,replacement)
		 SELECT $1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8,'pending',$9::jsonb
		 WHERE NOT EXISTS (SELECT 1 FROM tab_entry_proposal_ends WHERE id=$1::uuid)
		 ON CONFLICT DO NOTHING`,
			in.RequestID, p.TabID, entryID, p.Role, p.ActorAccountID, p.evidenceRole(), *in.ExpectedRev, now, replacement)
		if e2 != nil {
			return EntryResponse{}, e2
		}
		if result.RowsAffected() != 1 {
			return EntryResponse{}, ErrRemovalConflict
		}
	} else if in.Action != "withdraw" {
		_, err = tx.Exec(ctx, `UPDATE tab_entry_removal_requests SET state=$2,decided_by=$3,decider_account_id=$4::uuid,
		 decided_at_ms=$5,decider_member_role=$6 WHERE id=$1::uuid`, in.RequestID, state, p.Role, p.ActorAccountID, now, p.evidenceRole())
		if err != nil {
			return EntryResponse{}, err
		}
	}
	if in.Action == "approve" && correction && replacement.Direction != e.Direction {
		// A reminder for one party must never become a demand on the other.
		tag, e2 := tx.Exec(ctx, `DELETE FROM tab_due_reminders WHERE tab_id=$1::uuid AND entry_id=$2::uuid`, p.TabID, e.ID)
		if e2 != nil {
			return EntryResponse{}, e2
		}
		event.ReminderEnded = tag.RowsAffected() > 0
	}
	rev, err := bumpRev(ctx, tx, p.TabID, p.Role, event)
	if err != nil {
		return EntryResponse{}, err
	}
	var reversalID, replacementID *string
	if in.Action == "approve" {
		seq, e2 := nextSeq(ctx, tx, p.TabID)
		if e2 != nil {
			return EntryResponse{}, e2
		}
		void, e2 := insertEntry(ctx, tx, p.TabID, uuid.NewString(), seq, rev, prior.By, opposite(e.Direction), e.amountMinor, "void", nil, now, "accepted", &now, &e.ID, &prior.AccountID, &prior.MemberRole, nil)
		if e2 != nil {
			return EntryResponse{}, e2
		}
		reversalID = &void.ID
		if correction {
			// The writing side keeps stock and file rights across the chain.
			// Preserve the requester separately in the immutable author evidence.
			row, e2 := insertEntry(ctx, tx, p.TabID, uuid.NewString(), seq+1, rev, e.CreatedBy, replacement.Direction, event.ProposedMinor, e.Kind, replacement.Note, replacement.OccurredAtMS, "accepted", &now, nil, &prior.AccountID, &prior.MemberRole, nil)
			if e2 != nil {
				return EntryResponse{}, e2
			}
			replacementID = &row.ID
			if err = moveTallyDetails(ctx, tx, p.TabID, e, row); err != nil {
				return EntryResponse{}, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE tab_entries SET reviewer_account_id=$2::uuid,
		 reviewer_name=COALESCE((SELECT COALESCE(display_name,name) FROM accounts WHERE id=$2::uuid),''),
		 reviewer_party=$3,reviewer_member_role=$4,review_semantics_version=$5,
		 replaces_entry_id=CASE WHEN id=$6::uuid THEN $7::uuid END WHERE id IN ($1::uuid,$6::uuid)`,
			void.ID, p.ActorAccountID, p.Role, p.evidenceRole(), semantics, replacementID, e.ID)
		if err != nil {
			return EntryResponse{}, err
		}
		_, err = tx.Exec(ctx, `UPDATE tab_entry_removal_requests SET reversal_id=$2::uuid,replacement_id=$3::uuid WHERE id=$1::uuid`, in.RequestID, reversalID, replacementID)
		if err != nil {
			return EntryResponse{}, err
		}
	}
	switch {
	case in.Action == "withdraw":
		_, err = tx.Exec(ctx, `SELECT end_tab_proposals($1::uuid,$2::uuid,$3,$4::uuid)`, p.TabID, in.RequestID, rev, p.ActorAccountID)
	case correction || e.Kind == "opening":
		// Migration 089 restricts legacy removal columns to ordinary
		// entries. Use 159's pending pointer for either opening proposal.
		_, err = tx.Exec(ctx, `UPDATE tab_entries SET correction_request_id=CASE WHEN $3 THEN $2::uuid END,
		 rev=$4,voided_by_entry_id=$5::uuid,replaced_by_entry_id=$6::uuid WHERE id=$1::uuid`,
			e.ID, in.RequestID, state == "pending", rev, reversalID, replacementID)
	default:
		requesterSide := p.Role
		if prior != nil {
			requesterSide = prior.By
		}
		_, err = tx.Exec(ctx, `UPDATE tab_entries SET removal_request_id=$2::uuid,removal_requested_by=$3,
		 removal_state=$4,rev=$5,voided_by_entry_id=$6::uuid WHERE id=$1::uuid`,
			e.ID, in.RequestID, requesterSide, state, rev, reversalID)
	}
	if err != nil {
		return EntryResponse{}, fmt.Errorf("update proposal: %w", err)
	}
	e, err = loadEntryForUpdate(ctx, tx, p, entryID)
	if err != nil {
		return EntryResponse{}, err
	}
	if in.Action != "request" {
		if err = markEntryNoticesRead(ctx, tx, p, entryID); err != nil {
			return EntryResponse{}, err
		}
	}
	for i, admission := range admissions {
		if err = s.finishLinkCredit(ctx, tx, admission); err != nil {
			if i == 1 && errors.Is(err, credit.ErrLimit) {
				return EntryResponse{}, ErrRequesterUnavailable
			}
			return EntryResponse{}, err
		}
	}
	response, err := respond()
	if err != nil {
		return EntryResponse{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return EntryResponse{}, err
	}
	s.poke(ctx, p.TabID)
	return response, nil
}

func (h *Handler) Removal(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	p, ok := h.partyOr404(w, r)
	if !ok {
		return
	}
	var in RemovalInput
	if !decodeBody(w, r, &in) {
		return
	}
	response, err := h.svc.Removal(r.Context(), p, chi.URLParam(r, "id"), in)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, response)
}
