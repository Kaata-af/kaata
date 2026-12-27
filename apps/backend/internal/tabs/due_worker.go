package tabs

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/rolepolicy"
)

// StartDueReminders runs even on deployments without remote push. Each
// party's durable notification is independent of device registration.
func (s *Service) StartDueReminders(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			for n := 0; n < 100 && ctx.Err() == nil; n++ {
				more, err := s.dispatchDueReminder(ctx)
				if err != nil {
					log.Printf("tabs: shared reminder dispatch failed (%T)", err)
					break
				}
				if !more {
					break
				}
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func (s *Service) dispatchDueReminder(ctx context.Context) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	// Lock the ledger first, exactly like a write. A second worker skips
	// this tab. Re-check the due time after taking the lock in case a user
	// moved it while the candidate query was finding this row.
	now := time.Now().UnixMilli()
	var tabID, mode string
	err = tx.QueryRow(ctx, `SELECT t.id::text,t.recording_mode
		FROM tab_due_reminders d JOIN tabs t ON t.id=d.tab_id
		JOIN tab_entries e ON e.id=d.entry_id
		WHERE d.due_at_ms<=$1 AND e.correction_request_id IS NULL ORDER BY d.due_at_ms LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,
		now).Scan(&tabID, &mode)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var entryID, accountID, role string
	// A correction may have landed between the candidate snapshot and lock.
	// Keep an overdue reminder paused until the original or successor is final.
	err = tx.QueryRow(ctx, `DELETE FROM tab_due_reminders d WHERE tab_id=$1::uuid AND due_at_ms<=$2
		AND NOT EXISTS (SELECT 1 FROM tab_entries e WHERE e.id=d.entry_id AND e.correction_request_id IS NOT NULL)
		RETURNING entry_id::text, scheduled_by::text, role`, tabID, now).Scan(&entryID, &accountID, &role)
	if errors.Is(err, pgx.ErrNoRows) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	// Reconfirm the scheduler still has permission to write for this kaata.
	scheduler, err := partyByAccountRoleQuery(ctx, tx, tabID, accountID, role)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return false, err
	}
	if err != nil || !scheduler.allowsAction(rankClerk, rolepolicy.EntryCreate) || !tallyWriterAllowed(mode, role) {
		return true, tx.Commit(ctx)
	}
	balance, err := outstanding(ctx, tx, tabID, entryID)
	if err != nil {
		return false, err
	}
	if !balance.deliverable() || balance.RecentlySent {
		return true, tx.Commit(ctx)
	}
	// Each durable notification needs its own positive tab revision. A
	// scheduled reminder has no human actor, so the scheduler gets it too.
	var rev int64
	for _, side := range []string{"a", "b"} {
		rev, err = bumpRev(ctx, tx, tabID, side, pushEvent{
			Kind: "shared_due", EntryID: entryID, InboxOnly: s.push == nil,
		})
		if err != nil {
			return false, err
		}
	}
	if s.push != nil {
		// An installation can subscribe to both kaatas (migration 101).
		// Keep each party's inbox row but send only one alert to that phone.
		// Both revisions were allocated consecutively under the tab lock.
		_, err = tx.Exec(ctx, `DELETE FROM tab_push_outbox o USING tab_push_subscriptions s
			WHERE s.id=o.subscription_id AND s.tab_id=$1::uuid AND o.rev=$2::bigint
			AND EXISTS (SELECT 1 FROM tab_push_subscriptions peer JOIN tab_push_outbox first_job
			  ON first_job.subscription_id=peer.id WHERE peer.tab_id=s.tab_id
			  AND peer.install_id=s.install_id AND first_job.rev=$2::bigint-1)`, tabID, rev)
		if err != nil {
			return false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	s.poke(ctx, tabID)
	return true, nil
}
