package tabs

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

var (
	errDueReminderChanged = errors.New("shared reminder or balance changed, refresh before saving")
	errInvalidDueReminder = errors.New("provide a valid tally and future reminder time")
)

type dueReminder struct {
	EntryID string `json:"entry_id"`
	DueAtMS int64  `json:"due_at_ms"`
}

type dueReminderState struct {
	Reminder         *dueReminder `json:"reminder"`
	CanSet           bool         `json:"can_set"`
	CanCancel        bool         `json:"can_cancel"`
	SuggestedEntryID string       `json:"suggested_entry_id,omitempty"`
	OfferEntryID     *string      `json:"offer_entry_id"`
	OfferChapterSeq  int64        `json:"offer_chapter_seq"`
	YourPushReady    *bool        `json:"your_push_ready,omitempty"`
	OtherPushReady   *bool        `json:"other_push_ready,omitempty"`
}

type dueChange struct {
	Set             *dueReminder // nil cancels
	ExpectedDueAtMS int64        // zero expects no existing schedule
}

// DueReminder serves the current schedule independently from the financial
// outbox. Saving a tally neither creates a due date nor requires this call.
func (h *Handler) DueReminder(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	p, ok := h.partyOr404(w, r)
	if !ok {
		return
	}
	var change *dueChange
	switch r.Method {
	case http.MethodPut:
		var req struct {
			dueReminder
			ExpectedDueAtMS *int64 `json:"expected_due_at_ms"`
		}
		if !decodeBody(w, r, &req) {
			return
		}
		change = &dueChange{Set: &req.dueReminder}
		if req.ExpectedDueAtMS != nil {
			if *req.ExpectedDueAtMS <= 0 {
				writeServiceError(w, errInvalidDueReminder)
				return
			}
			change.ExpectedDueAtMS = *req.ExpectedDueAtMS
		}
	case http.MethodDelete:
		expected, err := strconv.ParseInt(r.URL.Query().Get("expected_due_at_ms"), 10, 64)
		if err != nil || expected <= 0 {
			httpx.ErrorCode(w, http.StatusBadRequest, "invalid_body", "expected_due_at_ms is required")
			return
		}
		change = &dueChange{ExpectedDueAtMS: expected}
	}
	res, err := h.svc.dueReminder(r.Context(), p, change)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, res)
}

type outstandingBalance struct {
	SuggestedEntryID string
	FirstEntryID     string
	FirstEntryAuthor string
	ChapterSeq       int64
	EntryStatus      string
	Current          *dueReminder
	Paused           bool
	RecentlySent     bool
}

func (b outstandingBalance) deliverable() bool {
	return b.EntryStatus == "accepted" || b.EntryStatus == "recorded"
}

// Both the projected and confirmed balances must keep the tally's sign
// from its recording sequence onward. A payoff followed by a new debt must
// never revive the old due date, even without a settlement marker. Including
// pending repayments in the projection avoids sending while payment awaits
// review. A pending loan can be scheduled, but cannot generate a notice.
func outstanding(ctx context.Context, q querier, tabID, entryID string) (outstandingBalance, error) {
	var result outstandingBalance
	var active dueReminder
	err := q.QueryRow(ctx, `WITH chapter AS (
		SELECT COALESCE(MAX(through_seq),0) AS through_seq FROM tab_settlements WHERE tab_id=$1::uuid
	), amounts AS (
		SELECT id, seq, kind, status, removal_state, correction_request_id, direction, author_account_id,
			CASE WHEN direction='a_to_b' THEN amount_minor ELSE -amount_minor END AS amount
		FROM tab_entries
		WHERE tab_id=$1::uuid AND kind<>'void' AND voided_by_entry_id IS NULL
		  AND status IN ('pending','accepted','recorded')
		  AND seq>(SELECT through_seq FROM chapter)
	), balances AS (
		SELECT *, SUM(amount) OVER w AS projected,
			SUM(CASE WHEN status='pending' THEN 0 ELSE amount END) OVER w AS confirmed
		FROM amounts WINDOW w AS (ORDER BY seq)
	), limits AS (
		SELECT *,
			MIN(projected) OVER w AS projected_low, MAX(projected) OVER w AS projected_high,
			MIN(confirmed) OVER w AS confirmed_low, MAX(confirmed) OVER w AS confirmed_high
		FROM balances WINDOW w AS (ORDER BY seq DESC)
	), open_entries AS (
		-- While a repayment or removal awaits review, keep the original
		-- reminder visible for cancellation even though it cannot fire.
		SELECT id, seq, status, correction_request_id IS NULL AND removal_state IS DISTINCT FROM 'pending' AND (
			(direction='a_to_b' AND projected_low>0) OR
			(direction='b_to_a' AND projected_high<0)) AS ready
		FROM limits WHERE kind='entry' AND (status='pending' OR
			(direction='a_to_b' AND confirmed_low>0) OR
			(direction='b_to_a' AND confirmed_high<0))
	), eligible AS (
		SELECT * FROM open_entries WHERE ready
	), chapter_first AS (
		SELECT id, author_account_id FROM amounts WHERE kind='entry' ORDER BY seq LIMIT 1
	)
	SELECT COALESCE((SELECT id::text FROM eligible ORDER BY seq DESC LIMIT 1),''),
		COALESCE(first_eligible.id::text,''), COALESCE(chapter_first.author_account_id::text,''), chapter.through_seq,
		COALESCE((SELECT status FROM eligible WHERE id=NULLIF($2,'')::uuid),''),
		COALESCE(current_entry.id::text,''), COALESCE(d.due_at_ms,0), current_entry.ready IS FALSE,
		EXISTS(SELECT 1 FROM tab_notifications n JOIN tab_entries sent ON sent.id=n.entry_id AND sent.tab_id=n.tab_id
		  WHERE n.tab_id=t.id AND n.event_kind='shared_due' AND n.created_at>NOW()-INTERVAL '24 hours'
		  AND sent.seq>chapter.through_seq)
	FROM tabs t CROSS JOIN chapter
	LEFT JOIN chapter_first ON TRUE
	LEFT JOIN eligible first_eligible ON first_eligible.id=chapter_first.id
	LEFT JOIN tab_due_reminders d ON d.tab_id=t.id
	LEFT JOIN open_entries current_entry ON current_entry.id=d.entry_id
	WHERE t.id=$1::uuid AND t.closed_at IS NULL
	AND (SELECT COUNT(*) FROM tab_parties p JOIN accounts a ON a.id=p.account_id
	     WHERE p.tab_id=t.id AND p.joined_at IS NOT NULL AND a.pending_delete_at IS NULL)=2`,
		tabID, entryID).Scan(&result.SuggestedEntryID, &result.FirstEntryID, &result.FirstEntryAuthor, &result.ChapterSeq,
		&result.EntryStatus, &active.EntryID, &active.DueAtMS, &result.Paused, &result.RecentlySent)
	if errors.Is(err, pgx.ErrNoRows) {
		return outstandingBalance{}, nil
	}
	if active.EntryID != "" {
		result.Current = &active
	}
	return result, err
}

// The same tab lock guards scheduling, concurrent edits, repayment and the
// due worker. A delayed save or cancel must match the time the user saw.
func (s *Service) dueReminder(ctx context.Context, p Party, change *dueChange) (dueReminderState, error) {
	var state dueReminderState
	if p.ActorAccountID == "" {
		return state, ErrAuthRequired
	}
	tx, err := s.beginMutation(ctx, p.actorAccount())
	if err != nil {
		return state, err
	}
	defer tx.Rollback(ctx)
	selectedParty := p
	if change != nil && change.Set != nil {
		if err := lockPartyCredit(ctx, tx, p); err != nil {
			return state, err
		}
	}
	tab, err := lockOpenTab(ctx, tx, p.TabID)
	if err != nil {
		return state, err
	}
	p, err = recheckParty(ctx, tx, p, 0, "", false)
	if err != nil {
		return state, err
	}
	var entryID string
	if change != nil {
		if !p.allows(rankClerk) {
			return state, ErrRoleInsufficient
		}
		if next := change.Set; next != nil {
			if !sameCreditVault(selectedParty, p) {
				return state, ErrNotFound
			}
			if !p.allowsAction(rankClerk, rolepolicy.EntryCreate) {
				return state, ErrRoleInsufficient
			}
			if !tallyWriterAllowed(tab.RecordingMode, p.Role) {
				return state, ErrOneWayReadOnly
			}
			id, err := uuid.Parse(next.EntryID)
			if err != nil || next.DueAtMS <= time.Now().UnixMilli() || next.DueAtMS > 253402300799999 {
				return state, errInvalidDueReminder
			}
			entryID = id.String()
		}
	}
	balance, err := outstanding(ctx, tx, p.TabID, entryID)
	if err != nil {
		return state, err
	}
	state.CanSet = p.allowsAction(rankClerk, rolepolicy.EntryCreate) && tallyWriterAllowed(tab.RecordingMode, p.Role) &&
		balance.SuggestedEntryID != "" && !balance.RecentlySent && !balance.Paused
	state.SuggestedEntryID = balance.SuggestedEntryID
	state.OfferChapterSeq = balance.ChapterSeq
	state.Reminder = balance.Current
	if change != nil {
		var currentTime int64
		if state.Reminder != nil {
			currentTime = state.Reminder.DueAtMS
		}
		if change.ExpectedDueAtMS != currentTime {
			return state, errDueReminderChanged
		}
		if next := change.Set; next != nil {
			if !state.CanSet || balance.EntryStatus == "" || (state.Reminder != nil && state.Reminder.EntryID != entryID) {
				return state, errDueReminderChanged
			}
			_, err = tx.Exec(ctx, `INSERT INTO tab_due_reminders(tab_id,entry_id,due_at_ms,scheduled_by,role)
				VALUES($1::uuid,$2::uuid,$3,$4::uuid,$5) ON CONFLICT(tab_id) DO UPDATE SET
				entry_id=EXCLUDED.entry_id,due_at_ms=EXCLUDED.due_at_ms,
				scheduled_by=EXCLUDED.scheduled_by,role=EXCLUDED.role`,
				p.TabID, entryID, next.DueAtMS, p.ActorAccountID, p.Role)
			state.Reminder = &dueReminder{EntryID: entryID, DueAtMS: next.DueAtMS}
		} else {
			if state.Reminder == nil {
				return state, errDueReminderChanged
			}
			_, err = tx.Exec(ctx, `DELETE FROM tab_due_reminders WHERE tab_id=$1::uuid`, p.TabID)
			state.Reminder = nil
		}
		if err != nil {
			return state, err
		}
	}
	// Participants with clerk rank or higher can stop an existing reminder,
	// including a recipient who cannot schedule reminders for this tally.
	state.CanCancel = state.Reminder != nil && p.allows(rankClerk)
	if change == nil && state.CanSet && state.Reminder == nil &&
		balance.FirstEntryID != "" && balance.FirstEntryAuthor == p.ActorAccountID {
		state.OfferEntryID = &balance.FirstEntryID
	}
	if s.push != nil && (state.CanSet || state.Reminder != nil) {
		yours, other, err := dueReminderPushReadiness(ctx, tx, p)
		if err != nil {
			return state, err
		}
		state.YourPushReady, state.OtherPushReady = &yours, &other
	}
	return state, tx.Commit(ctx)
}

// This reports whether either account has a recent authenticated registration
// for these alerts. The OS and quiet hours still govern delivery on each device.
func dueReminderPushReadiness(ctx context.Context, q querier, p Party) (yours, other bool, err error) {
	rows, err := q.Query(ctx, `SELECT s.role=$2, s.preferences
		FROM tab_push_subscriptions s JOIN tab_parties recipient ON recipient.tab_id=s.tab_id AND recipient.role=s.role
		WHERE s.tab_id=$1::uuid AND s.renewed_at>NOW()-INTERVAL '30 days'
		AND s.preferences IS NOT NULL AND recipient.joined_at IS NOT NULL
		AND (CASE WHEN s.role=$2 THEN s.account_id=$3::uuid ELSE s.account_id=recipient.account_id END)
		AND NOT vault_limited(recipient.vault_id,s.account_id)
		AND EXISTS(SELECT 1 FROM auth_credentials ac WHERE ac.install_id=s.install_id AND ac.account_id=s.account_id AND ac.revoked_at IS NULL)
		AND NOT EXISTS(SELECT 1 FROM vault_members m WHERE m.vault_id=recipient.vault_id
		  AND m.account_id=s.account_id AND m.revoked_at IS NOT NULL
		  AND NOT EXISTS(SELECT 1 FROM vault_members active WHERE active.vault_id=m.vault_id
		    AND active.account_id=s.account_id AND active.accepted_at IS NOT NULL AND active.revoked_at IS NULL))`, p.TabID, p.Role, p.ActorAccountID)
	if err != nil {
		return false, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var own bool
		var raw []byte
		if err := rows.Scan(&own, &raw); err != nil {
			return false, false, err
		}
		prefs, err := decodeNotificationPreferences(raw)
		if err != nil || !prefs.Enabled || !prefs.Reminders {
			continue
		}
		if own {
			yours = true
		} else {
			other = true
		}
	}
	return yours, other, rows.Err()
}
