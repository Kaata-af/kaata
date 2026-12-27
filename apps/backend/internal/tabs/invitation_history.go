package tabs

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/tabstate"
)

// Called under the same tab lock as Join. Keep both halves of an abandoned
// draft on A's devices, including old ones that need the ordinary void row.
// Run again before first Join for invitations edited on a released server.
func protectInvitationHistory(ctx context.Context, tx pgx.Tx, tabID string) error {
	var unused bool
	if err := tx.QueryRow(ctx, "SELECT "+tabstate.UnjoinedInvitationSQL+" FROM tabs t WHERE t.id=$1", tabID).Scan(&unused); err != nil || !unused {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE tab_entries SET invitation_private=true
	 WHERE tab_id=$1 AND invitation_private IS NULL AND (kind='void' OR voided_by_entry_id IS NOT NULL)`, tabID); err != nil {
		return err
	}
	// The replacement already has a creation notice. Present it exactly
	// like a first entry, without the previous amount or a change of terms.
	if _, err := tx.Exec(ctx, `UPDATE tab_notifications SET proposed_minor=NULL,proposed_direction=NULL,reminder_ended=false
	 WHERE tab_id=$1 AND recipient_role='b' AND event_kind='entry_created' AND proposed_minor IS NOT NULL`, tabID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM tab_push_outbox o USING tab_push_subscriptions s,tab_entries e
	 WHERE s.id=o.subscription_id AND s.tab_id=$1 AND s.role='b' AND e.tab_id=s.tab_id
	   AND o.entry_id=e.id AND e.invitation_private`, tabID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM tab_notifications n USING tab_entries e
	 WHERE n.tab_id=$1 AND n.recipient_role='b' AND e.tab_id=n.tab_id AND n.entry_id=e.id AND e.invitation_private`, tabID)
	return err
}
