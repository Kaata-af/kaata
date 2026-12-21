package admin

import (
	"context"
	"net/http"
	"time"

	"github.com/matee/kaata-backend/internal/httpx"
)

// These thresholds only select rows for the operator dashboard. They do not
// affect invitations, membership, ownership or sync.
type networkThresholds struct {
	Members       int `json:"members"`
	Joins         int `json:"joins"`
	Days          int `json:"days"`
	Kaatas        int `json:"kaatas"`
	Collaborators int `json:"collaborators"`
}

type networkKaata struct {
	VaultID string `json:"vault_id"`
	Name    string `json:"name"`
	Members int64  `json:"members"`
}

type bigKaata struct {
	networkKaata
	OwnerID    string     `json:"owner_id"`
	OwnerName  string     `json:"owner_name"`
	Joins      int64      `json:"joins"`
	LastJoinAt *time.Time `json:"last_join_at"`
}

type networkAccount struct {
	AccountID     string         `json:"account_id"`
	Name          string         `json:"name"`
	Kaatas        int64          `json:"kaatas"`
	Owned         int64          `json:"owned"`
	Collaborators int64          `json:"collaborators"`
	Joins         int64          `json:"joins"`
	LastJoinAt    *time.Time     `json:"last_join_at"`
	LargestKaatas []networkKaata `json:"largest_kaatas"`
}

type bigNetworksReport struct {
	GeneratedAt time.Time         `json:"generated_at"`
	Thresholds  networkThresholds `json:"thresholds"`
	Kaatas      []bigKaata        `json:"kaatas"`
	Accounts    []networkAccount  `json:"accounts"`
}

// BigNetworks serves GET /v1/admin/big-networks behind AdminKeyMiddleware.
func (h *Handler) BigNetworks(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	report, err := h.svc.bigNetworks(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "big networks query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, report)
}

// Use a single snapshot. Each current (kaata, account) membership is unique by
// idx_vault_members_active_unique. Count collaborators across the owner's books
// without joining every member to every other member in a large book.
func (s *Service) bigNetworks(ctx context.Context) (bigNetworksReport, error) {
	t := networkThresholds{Members: 25, Joins: 10, Days: 7, Kaatas: 10, Collaborators: 50}
	now := s.now().UTC()
	out := bigNetworksReport{GeneratedAt: now, Thresholds: t}
	err := s.pool.QueryRow(ctx, `
		WITH `+reportExclusionCTEs+`,
		eligible AS (
			SELECT id FROM accounts
			WHERE disabled_at IS NULL AND pending_delete_at IS NULL
			  AND id::text NOT IN (SELECT id FROM report_excluded_accounts)
		),
		memberships AS (
			SELECT v.vault_id, v.owner_account_id AS owner_id, m.account_id, m.accepted_at
			FROM vault_members m
			JOIN vaults v USING (vault_id)
			JOIN eligible owner ON owner.id = v.owner_account_id
			JOIN eligible member ON member.id = m.account_id
			WHERE m.accepted_at <= $2 AND m.revoked_at IS NULL
			  AND v.archived_at IS NULL AND v.pending_delete_at IS NULL AND v.purged_at IS NULL
			  AND v.vault_id::text NOT IN (SELECT id FROM outreach_exclusions WHERE kind = 'vault')
		),
		sizes AS (
			SELECT vault_id, owner_id, COUNT(*) AS members,
			       COUNT(*) FILTER (WHERE account_id <> owner_id AND accepted_at >= $3) AS joins,
			       MAX(accepted_at) FILTER (WHERE account_id <> owner_id) AS last_join_at
			FROM memberships GROUP BY vault_id, owner_id
		),
		big_kaatas AS (
			SELECT s.vault_id, v.name, s.members, s.joins, s.last_join_at, s.owner_id,
			       COALESCE(NULLIF(a.display_name, ''), a.name, '') AS owner_name
			FROM sizes s
			JOIN vaults v USING (vault_id)
			JOIN accounts a ON a.id = s.owner_id
			WHERE s.members >= $4 OR s.joins >= $5
		),
		participation AS (
			SELECT account_id, COUNT(*) AS kaatas,
			       COUNT(*) FILTER (WHERE account_id = owner_id) AS owned,
			       COUNT(*) FILTER (WHERE accepted_at >= $3) AS joins,
			       MAX(accepted_at) AS last_join_at
			FROM memberships GROUP BY account_id
		),
		reach AS (
			SELECT owner_id, COUNT(DISTINCT account_id) AS collaborators
			FROM memberships WHERE account_id <> owner_id GROUP BY owner_id
		),
		flagged AS (
			SELECT p.*, COALESCE(r.collaborators, 0) AS collaborators
			FROM participation p LEFT JOIN reach r ON r.owner_id = p.account_id
			WHERE p.kaatas >= $6 OR (p.owned >= 2 AND r.collaborators >= $7)
		),
		ranked AS (
			SELECT m.account_id, m.vault_id, s.members,
			       ROW_NUMBER() OVER (PARTITION BY m.account_id ORDER BY s.members DESC, m.vault_id) AS position
			FROM flagged f
			JOIN memberships m USING (account_id)
			JOIN sizes s USING (vault_id)
		),
		previews AS (
			SELECT r.account_id, json_agg(json_build_object(
				'vault_id', v.vault_id, 'name', v.name, 'members', r.members
			) ORDER BY r.position) AS largest_kaatas
			FROM ranked r JOIN vaults v USING (vault_id)
			WHERE r.position <= 3 GROUP BY r.account_id
		),
		big_accounts AS (
			SELECT f.*, COALESCE(NULLIF(a.display_name, ''), a.name, '') AS name, p.largest_kaatas
			FROM flagged f JOIN accounts a ON a.id = f.account_id
			JOIN previews p USING (account_id)
		)
		SELECT COALESCE((SELECT json_agg(k ORDER BY members DESC, joins DESC, vault_id) FROM big_kaatas k), '[]'),
		       COALESCE((SELECT json_agg(a ORDER BY kaatas DESC, collaborators DESC, account_id) FROM big_accounts a), '[]')
	`, s.operatorAccountIDs, now, now.AddDate(0, 0, -t.Days), t.Members, t.Joins, t.Kaatas, t.Collaborators).Scan(&out.Kaatas, &out.Accounts)
	return out, err
}
