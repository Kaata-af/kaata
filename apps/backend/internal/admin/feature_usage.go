package admin

import (
	"context"
	"errors"
	"time"
)

var ErrFeatureUsageWindow = errors.New("days must be 7 or 30")

type FriendUsage struct {
	Accounts        int64 `json:"accounts"`
	Connections     int64 `json:"connections"`
	PendingRequests int64 `json:"pending_requests"`
	NewConnections  int64 `json:"new_connections"`
}

type SharedTallyUsage struct {
	Accounts          int64 `json:"accounts"`
	Tallies           int64 `json:"tallies"`
	PendingInvites    int64 `json:"pending_invites"`
	RecordingAccounts int64 `json:"recording_accounts"`
	Entries           int64 `json:"entries"`
}

type SharedKaataUsage struct {
	Accounts       int64 `json:"accounts"`
	Kaatas         int64 `json:"kaatas"`
	PendingInvites int64 `json:"pending_invites"`
}

type TallyNoteUsage struct {
	Accounts int64 `json:"accounts"`
	Notes    int64 `json:"notes"`
	Kaatas   int64 `json:"kaatas"`
}

// FeatureUsage reports retained server records, not screen views or lifetime
// action history. Current connections and memberships are separate from recent
// authored entries/notes. Every account is counted once within its own metric.
type FeatureUsage struct {
	GeneratedAt      string           `json:"generated_at"`
	Timezone         string           `json:"timezone"`
	WindowDays       int              `json:"window_days"`
	PeriodStart      string           `json:"period_start"`
	EligibleAccounts int64            `json:"eligible_accounts"`
	Friends          FriendUsage      `json:"friends"`
	SharedTallies    SharedTallyUsage `json:"shared_tallies"`
	SharedKaatas     SharedKaataUsage `json:"shared_kaatas"`
	TallyNotes       TallyNoteUsage   `json:"tally_notes"`
}

// GetFeatureUsage reads existing collaboration records in one SQL snapshot.
// The period starts at Kabul midnight and includes today plus the preceding
// six/29 calendar days. It never uses author-entered financial dates as usage.
func (s *Service) GetFeatureUsage(ctx context.Context, windowDays int) (FeatureUsage, error) {
	var result FeatureUsage
	if windowDays != 7 && windowDays != 30 {
		return result, ErrFeatureUsageWindow
	}
	now := s.now()
	kabul := time.FixedZone("Asia/Kabul", 4*60*60+30*60)
	local := now.In(kabul)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, kabul).AddDate(0, 0, 1-windowDays)
	result.GeneratedAt = now.UTC().Format(time.RFC3339)
	result.Timezone = "Asia/Kabul"
	result.WindowDays = windowDays
	result.PeriodStart = start.UTC().Format(time.RFC3339)
	err := s.pool.QueryRow(ctx, `WITH `+reportExclusionCTEs+`,
	eligible_accounts AS (
	  SELECT id FROM accounts
	  WHERE disabled_at IS NULL AND pending_delete_at IS NULL
	    AND id::text NOT IN (SELECT id FROM report_excluded_accounts)
	), eligible_vaults AS (
	  SELECT v.* FROM vaults v JOIN eligible_accounts a ON a.id=v.owner_account_id
	  WHERE v.purged_at IS NULL
	    AND v.vault_id::text NOT IN (SELECT id FROM outreach_exclusions WHERE kind='vault')
	), friendships AS (
	  SELECT f.* FROM account_friendships f
	  JOIN eligible_accounts lo ON lo.id=f.account_low_id
	  JOIN eligible_accounts hi ON hi.id=f.account_high_id
	  WHERE f.created_at <= $3::timestamptz
	), accepted_friends AS (
	  SELECT * FROM friendships WHERE status='accepted' AND accepted_at <= $3::timestamptz
	), friend_accounts AS (
	  SELECT account_low_id AS id FROM accepted_friends
	  UNION SELECT account_high_id FROM accepted_friends
	), eligible_tabs AS (
	  SELECT t.*, COALESCE(t.group_id,t.id) AS relationship_id,
	    g.closed_at AS group_closed_at,
	    CASE WHEN t.group_id IS NULL THEN pb.joined_at ELSE g.b_joined_at END AS b_joined_at,
	    CASE WHEN t.group_id IS NULL THEN pb.account_bound_once ELSE g.b_account_bound_once END AS b_bound_once,
	    CASE WHEN t.group_id IS NULL THEN pa.account_id ELSE g.a_account_id END AS a_account_id,
	    CASE WHEN t.group_id IS NULL THEN pb.account_id ELSE g.b_account_id END AS b_account_id,
	    r.id AS request_id, r.declined_at, r.expires_at
	  FROM tabs t
	  JOIN tab_parties pa ON pa.tab_id=t.id AND pa.role='a'
	  JOIN tab_parties pb ON pb.tab_id=t.id AND pb.role='b'
	  LEFT JOIN tab_groups g ON g.id=t.group_id
	  LEFT JOIN people_requests r ON r.group_id=g.id
	  WHERE t.created_at <= $3::timestamptz
	    AND NOT EXISTS (
	      SELECT 1 FROM unnest(ARRAY[pa.account_id,pb.account_id,g.a_account_id,g.b_account_id,
	        r.sender_account_id,r.recipient_account_id]) AS ids(id)
	      WHERE ids.id IS NOT NULL AND ids.id NOT IN (SELECT id FROM eligible_accounts)
	    )
	    AND NOT EXISTS (
	      SELECT 1 FROM unnest(ARRAY[pa.vault_id,pb.vault_id,g.a_vault_id,g.b_vault_id]) AS ids(id)
	      WHERE ids.id IS NOT NULL AND ids.id NOT IN (SELECT vault_id FROM eligible_vaults)
	    )
	), current_tabs AS (
	  SELECT * FROM eligible_tabs WHERE closed_at IS NULL AND group_closed_at IS NULL
	), joined_relationships AS (
	  SELECT DISTINCT relationship_id FROM current_tabs WHERE b_joined_at <= $3::timestamptz
	), tally_accounts AS (
	  SELECT a_account_id AS id FROM current_tabs WHERE b_joined_at <= $3::timestamptz
	  UNION SELECT b_account_id FROM current_tabs WHERE b_joined_at <= $3::timestamptz
	), pending_relationships AS (
	  SELECT DISTINCT relationship_id FROM current_tabs
	  WHERE b_joined_at IS NULL AND NOT b_bound_once
	    AND (request_id IS NULL OR (declined_at IS NULL AND expires_at > $3::timestamptz))
	), recent_entries AS (
	  SELECT e.id, COALESCE(e.author_evidence_account_id,e.author_account_id) AS account_id
	  FROM tab_entries e JOIN eligible_tabs t ON t.id=e.tab_id
	  JOIN eligible_accounts a ON a.id=COALESCE(e.author_evidence_account_id,e.author_account_id)
	  WHERE e.kind='entry' AND e.created_at >= $2::timestamptz AND e.created_at <= $3::timestamptz
	    AND NOT EXISTS (
	      SELECT 1 FROM tab_notifications n
	      WHERE n.tab_id=e.tab_id AND n.entry_id=e.id AND n.event_kind='entry_created'
	        AND n.actor_install_id IN (SELECT install_id FROM report_excluded_installs)
	    )
	), current_members AS (
	  SELECT DISTINCT vm.vault_id, vm.account_id FROM vault_members vm
	  JOIN eligible_accounts a ON a.id=vm.account_id
	  JOIN eligible_vaults v ON v.vault_id=vm.vault_id
	  WHERE vm.accepted_at <= $3::timestamptz AND vm.revoked_at IS NULL
	    AND v.archived_at IS NULL AND v.pending_delete_at IS NULL
	), shared_vaults AS (
	  SELECT vault_id FROM current_members GROUP BY vault_id HAVING COUNT(*) >= 2
	), recent_notes AS (
	  SELECT e.event_id,e.vault_id,a.id AS account_id FROM events e
	  JOIN eligible_vaults v ON v.vault_id=e.vault_id
	  JOIN eligible_accounts a ON a.id=CASE WHEN NULLIF(e.event_sig_b64,'') IS NOT NULL
	    THEN e.signed_actor_account_id ELSE e.account_id END
	  WHERE e.event_type='tally_note_added' AND e.redacted_at IS NULL
	    AND e.server_received_at >= $2::timestamptz AND e.server_received_at <= $3::timestamptz
	    AND e.device_id NOT IN (SELECT install_id FROM report_excluded_installs)
	)
	SELECT
	  (SELECT COUNT(*) FROM eligible_accounts),
	  (SELECT COUNT(*) FROM friend_accounts),
	  (SELECT COUNT(*) FROM accepted_friends),
	  (SELECT COUNT(*) FROM friendships WHERE status='pending' AND expires_at > $3::timestamptz),
	  (SELECT COUNT(*) FROM accepted_friends WHERE accepted_at >= $2::timestamptz),
	  (SELECT COUNT(*) FROM tally_accounts WHERE id IS NOT NULL),
	  (SELECT COUNT(*) FROM joined_relationships),
	  (SELECT COUNT(*) FROM pending_relationships),
	  (SELECT COUNT(DISTINCT account_id) FROM recent_entries),
	  (SELECT COUNT(*) FROM recent_entries),
	  (SELECT COUNT(DISTINCT account_id) FROM current_members WHERE vault_id IN (SELECT vault_id FROM shared_vaults)),
	  (SELECT COUNT(*) FROM shared_vaults),
	  (SELECT COUNT(*) FROM vault_members vm JOIN eligible_vaults v ON v.vault_id=vm.vault_id
	    WHERE v.archived_at IS NULL AND v.pending_delete_at IS NULL
	      AND vm.accepted_at IS NULL AND vm.revoked_at IS NULL
	      AND vm.invited_at <= $3::timestamptz AND vm.invite_expires_at > $3::timestamptz
	      AND (vm.invite_account_id IS NULL OR vm.invite_account_id IN (SELECT id FROM eligible_accounts))
	      AND (vm.account_id IS NULL OR vm.account_id IN (SELECT id FROM eligible_accounts))
	      AND (vm.invited_by IS NULL OR vm.invited_by IN (SELECT id FROM eligible_accounts))),
	  (SELECT COUNT(DISTINCT account_id) FROM recent_notes),
	  (SELECT COUNT(*) FROM recent_notes),
	  (SELECT COUNT(DISTINCT vault_id) FROM recent_notes)
	`, s.operatorAccountIDs, start, now).Scan(
		&result.EligibleAccounts,
		&result.Friends.Accounts, &result.Friends.Connections, &result.Friends.PendingRequests, &result.Friends.NewConnections,
		&result.SharedTallies.Accounts, &result.SharedTallies.Tallies, &result.SharedTallies.PendingInvites,
		&result.SharedTallies.RecordingAccounts, &result.SharedTallies.Entries,
		&result.SharedKaatas.Accounts, &result.SharedKaatas.Kaatas, &result.SharedKaatas.PendingInvites,
		&result.TallyNotes.Accounts, &result.TallyNotes.Notes, &result.TallyNotes.Kaatas,
	)
	return result, err
}
