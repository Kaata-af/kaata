package tabs

import (
	"context"
	"errors"
	"reflect"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/rolepolicy"
	"github.com/matee/kaata-backend/internal/tabstate"
)

var ErrWrittenByOtherSide = errors.New("only the side that recorded this tally can change it")

// An opening is a checkpoint for *both* contacts, independently per
// currency. Join and acceptance lock these sources in the same order.
func lockChangeSources(ctx context.Context, tx pgx.Tx, tabID, entryID string) (map[string]bool, error) {
	var opening bool
	err := tx.QueryRow(ctx, "SELECT kind='opening' FROM tab_entries WHERE tab_id=$1 AND id=$2", tabID, entryID).Scan(&opening)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrEntryNotFound
	}
	if err != nil {
		return nil, err
	}
	if opening {
		return lockRecordingSources(ctx, tx, tabID, nil, nil)
	}
	return nil, lockRecordingSource(ctx, tx, tabID)
}

func checkOpeningSources(ctx context.Context, tx pgx.Tx, tabID string, locked map[string]bool) error {
	if err := validateRecordingSources(ctx, tx, tabID, nil, nil, locked); err != nil {
		return err
	}
	// Removing a checkpoint would expose the older period on released
	// readers. Never treat an inherited opening as a fresh starting amount.
	// Keep the locks even on unused invitations. Only a closed one
	// without a live claim is safe to ignore as a source.
	for id := range locked {
		if id == tabID {
			continue
		}
		var unused bool
		if err := tx.QueryRow(ctx, `SELECT t.closed_at IS NOT NULL AND `+tabstate.UnjoinedInvitationSQL+`
		 AND NOT EXISTS (SELECT 1 FROM tab_entries e WHERE e.tab_id=t.id AND e.kind<>'void'
		   AND e.voided_by_entry_id IS NULL AND e.status<>'disputed')
		 FROM tabs t WHERE t.id=$1`, id).Scan(&unused); err != nil {
			return err
		}
		if !unused {
			return ErrRecordedHistoryFinal
		}
	}
	return nil
}

// Reparent before migration 111's void trigger runs. Preserve attachment
// IDs, bytes, object keys and pending reservations. Never reverse a due date.
func moveTallyDetails(ctx context.Context, tx pgx.Tx, tabID string, old, next Entry) error {
	if _, err := tx.Exec(ctx, `UPDATE tally_attachments SET entry_id=$2::uuid, shared_entry_id=$2::uuid
	 WHERE shared_entry_id=$1::uuid AND removed_at IS NULL`, old.ID, next.ID); err != nil {
		return err
	}
	if next.Direction == old.Direction {
		_, err := tx.Exec(ctx, `UPDATE tab_due_reminders SET entry_id=$3::uuid
		 WHERE tab_id=$1::uuid AND entry_id=$2::uuid`, tabID, old.ID, next.ID)
		return err
	}
	return nil
}

// A direct change has its own revision-bound protocol. In particular an
// offline edit of a pending row cannot mutate it after the peer accepts.
func (s *Service) directChange(ctx context.Context, p Party, entryID string, in CorrectionInput) (EntryResponse, error) {
	if p.ActorAccountID == "" {
		return EntryResponse{}, ErrAuthRequired
	}
	id, err := uuid.Parse(in.RequestID)
	if err != nil || id == uuid.Nil || id.String() != in.RequestID || in.ExpectedRev == nil || *in.ExpectedRev <= 0 {
		return EntryResponse{}, ErrInvalidCorrection
	}
	if _, err = uuid.Parse(entryID); err != nil {
		return EntryResponse{}, ErrEntryNotFound
	}
	permission := rolepolicy.EntryAmend
	if in.Action == "remove" {
		permission = rolepolicy.EntryDelete
	}
	if !p.allowsAction(rankEditor, permission) {
		return EntryResponse{}, ErrRoleInsufficient
	}
	tx, err := s.beginMutation(ctx, p.actorAccount())
	if err != nil {
		return EntryResponse{}, err
	}
	defer tx.Rollback(ctx)
	if err = lockPartyCredit(ctx, tx, p); err != nil {
		return EntryResponse{}, err
	}
	sources, err := lockChangeSources(ctx, tx, p.TabID, entryID)
	if err != nil {
		return EntryResponse{}, err
	}
	tab, err := lockTab(ctx, tx, p.TabID)
	if err != nil {
		return EntryResponse{}, err
	}
	selected := p
	p, err = recheckParty(ctx, tx, p, rankEditor, permission, false)
	if err != nil {
		return EntryResponse{}, err
	}
	if !sameCreditVault(selected, p) {
		return EntryResponse{}, ErrNotFound
	}
	if !tallyWriterAllowed(tab.RecordingMode, p.Role) {
		return EntryResponse{}, ErrOneWayReadOnly
	}
	if notificationOnlyMode(tab.RecordingMode) && p.Role == "b" && p.JoinedAt == nil {
		return EntryResponse{}, ErrJoinRequired
	}
	e, err := loadEntryForUpdate(ctx, tx, p, entryID)
	if err != nil {
		return EntryResponse{}, err
	}
	reply := func() (EntryResponse, error) {
		out := EntryResponse{Entry: e}
		out.Tab, err = loadTabForParty(ctx, tx, p)
		if err == nil {
			out.Entries, err = loadEntries(ctx, tx, out.Tab, e.Rev-1)
		}
		return out, err
	}
	var same bool
	var terms *Replacement
	err = tx.QueryRow(ctx, `SELECT entry_id=$2 AND actor_account_id=$3 AND actor_party=$4 AND expected_rev=$5,replacement
	 FROM tab_direct_changes WHERE id=$1 AND tab_id=$6`, in.RequestID, e.ID, p.ActorAccountID, p.Role, *in.ExpectedRev, p.TabID).
		Scan(&same, &terms)
	if err == nil {
		if !same || !reflect.DeepEqual(terms, in.Replacement) {
			return EntryResponse{}, ErrCorrectionConflict
		}
		return reply()
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return EntryResponse{}, err
	}
	// Match the existing pending withdrawal route after a close. No
	// replacement or change to recorded history is possible there.
	if tab.ClosedAt != nil && !(in.Action == "remove" && tab.RecordingMode == "review" &&
		e.Status == "pending" && e.CreatedBy == p.Role) {
		return EntryResponse{}, ErrTabClosed
	}
	if e.Kind == "void" || e.VoidedByEntryID != nil {
		return EntryResponse{}, ErrAlreadyVoided
	}
	if e.Rev != *in.ExpectedRev {
		return EntryResponse{}, ErrStaleReview
	}
	if e.Proposal != nil {
		return EntryResponse{}, ErrCorrectionConflict
	}
	if tab.RecordingMode == "review" {
		if e.Status != "pending" {
			return EntryResponse{}, ErrReviewFinal
		}
	} else if e.Status != "recorded" {
		return EntryResponse{}, ErrJoinRequired
	}
	// A writer on the other side cannot lower a debt without consent.
	// This includes an opening, even when both parties can add tallies.
	if e.CreatedBy != p.Role {
		if e.Status == "recorded" {
			return EntryResponse{}, ErrWrittenByOtherSide
		}
		return EntryResponse{}, ErrNotAuthor
	}
	var settled bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM tab_settlements WHERE tab_id=$1 AND through_seq >= $2)`, p.TabID, e.Seq).Scan(&settled); err != nil {
		return EntryResponse{}, err
	}
	if settled {
		return EntryResponse{}, ErrSettledRecord
	}
	if e.Kind == "opening" {
		if in.Action == "remove" {
			if err = checkOpeningRemoval(ctx, tx, p.TabID); err != nil {
				return EntryResponse{}, err
			}
		}
		// As on /void, withdrawing an unanswered claim cannot remove
		// an accepted checkpoint, even in a later period.
		if in.Action != "remove" || e.Status != "pending" {
			if err = checkOpeningSources(ctx, tx, p.TabID, sources); err != nil {
				return EntryResponse{}, err
			}
		}
	} else if carried, err := recordedEntryCarriedForward(ctx, tx, p.TabID); err != nil {
		return EntryResponse{}, err
	} else if carried {
		return EntryResponse{}, ErrRecordedHistoryFinal
	}
	if in.Replacement != nil {
		if err = checkCorrection(ctx, tx, e, in.Replacement, p.VaultID); err != nil {
			return EntryResponse{}, err
		}
	}
	admission, err := s.beginPartyCredit(ctx, tx, p)
	if err != nil {
		return EntryResponse{}, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO tab_direct_changes (id,tab_id,entry_id,actor_account_id,actor_party,expected_rev,replacement)
	 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, in.RequestID, p.TabID, e.ID, p.ActorAccountID, p.Role, *in.ExpectedRev, in.Replacement)
	if err != nil {
		return EntryResponse{}, err
	}
	if tag.RowsAffected() != 1 {
		return EntryResponse{}, ErrCorrectionConflict
	}
	if in.Replacement == nil {
		cancel, err := withdrawPendingEntry(ctx, tx, p, e)
		if err != nil {
			return EntryResponse{}, err
		}
		e = cancel.Voided
	} else {
		e, err = replaceDirect(ctx, tx, p, e, *in.Replacement)
		if err != nil {
			return EntryResponse{}, err
		}
	}
	if err = s.finishLinkCredit(ctx, tx, admission); err != nil {
		return EntryResponse{}, err
	}
	out, err := reply()
	if err != nil {
		return EntryResponse{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return EntryResponse{}, err
	}
	s.poke(ctx, p.TabID)
	return out, nil
}

func replaceDirect(ctx context.Context, tx pgx.Tx, p Party, e Entry, next Replacement) (Entry, error) {
	newID := uuid.NewString()
	// Reuse the normal creation notice and its review actions on the new
	// pending ID. An old notification can never accept the changed terms.
	ev := p.pushEvent("entry_created", newID)
	// The event points at the new row for review. Keep its predecessor's
	// signed amount too, so the notice describes a change, not an addition.
	ev.ProposedMinor, ev.ProposedDirection = e.amountMinor, e.Direction
	if next.Direction != e.Direction {
		tag, err := tx.Exec(ctx, "DELETE FROM tab_due_reminders WHERE tab_id=$1 AND entry_id=$2", p.TabID, e.ID)
		if err != nil {
			return Entry{}, err
		}
		ev.ReminderEnded = tag.RowsAffected() != 0
	}
	rev, err := bumpRev(ctx, tx, p.TabID, p.Role, ev)
	if err != nil {
		return Entry{}, err
	}
	seq, err := nextSeq(ctx, tx, p.TabID)
	if err != nil {
		return Entry{}, err
	}
	now := nowMS()
	void, err := insertEntry(ctx, tx, p.TabID, uuid.NewString(), seq, rev, p.Role, opposite(e.Direction),
		e.amountMinor, "void", nil, now, "accepted", &now, &e.ID, p.actorAccount(), p.evidenceRole(), nil)
	if err != nil {
		return Entry{}, err
	}
	minor, err := parseAmountMinor(next.Amount)
	if err != nil {
		return Entry{}, err
	}
	row, err := insertEntry(ctx, tx, p.TabID, newID, seq+1, rev, p.Role, next.Direction,
		minor, e.Kind, next.Note, next.OccurredAtMS, e.Status, nil, nil, p.actorAccount(), p.evidenceRole(), nil)
	if err != nil {
		return Entry{}, err
	}
	if err = moveTallyDetails(ctx, tx, p.TabID, e, row); err != nil {
		return Entry{}, err
	}
	if _, err = tx.Exec(ctx, "UPDATE tab_entries SET replaces_entry_id=$1 WHERE id=$2", e.ID, newID); err != nil {
		return Entry{}, err
	}
	if _, err = tx.Exec(ctx, `UPDATE tab_entries SET voided_by_entry_id=$2,replaced_by_entry_id=$3,rev=$4 WHERE id=$1`,
		e.ID, void.ID, newID, rev); err != nil {
		return Entry{}, err
	}
	if p.Role == "a" {
		if err = protectInvitationHistory(ctx, tx, p.TabID); err != nil {
			return Entry{}, err
		}
	}
	if err = markEntryNoticesRead(ctx, tx, p, e.ID); err != nil {
		return Entry{}, err
	}
	return loadEntryForUpdate(ctx, tx, p, e.ID)
}
