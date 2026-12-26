package admin

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/httpx"
)

type directoryAccount struct {
	AccountID          string    `json:"account_id"`
	AccountNumber      string    `json:"account_number"`
	Name               string    `json:"name"`
	Email              string    `json:"email"`
	LedgerName         string    `json:"ledger_name"`
	LedgerPhone        string    `json:"ledger_phone"`
	ShopName           string    `json:"shop_name"`
	CreatedAt          time.Time `json:"created_at"`
	FirstActiveOn      string    `json:"first_active_on,omitempty"`
	BillingUnavailable bool      `json:"billing_unavailable,omitempty"`
	Excluded           bool      `json:"excluded,omitempty"`
}

type directoryInstall struct {
	InstallID string `json:"install_id"`
	SelfName  string `json:"self_name"`
	SelfPhone string `json:"self_phone"`
	ShopName  string `json:"shop_name"`
}

type adminDirectory struct {
	Accounts  []directoryAccount `json:"accounts"`
	Anonymous []directoryInstall `json:"anonymous"`
}

// The operator can find a customer without loading book counts, membership
// lists, device telemetry, or placing the search terms in request logs.
func (s *Service) getDirectory(ctx context.Context) (adminDirectory, error) {
	out := adminDirectory{Accounts: []directoryAccount{}, Anonymous: []directoryInstall{}}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return out, err
	}
	defer tx.Rollback(ctx)

	// A native installation with a check-in establishes a first app opening.
	// A web sign-in alone does not establish workspace use.
	rows, err := tx.Query(ctx, userReportInstalls+`,
		native_activity AS (
		  SELECT resolved_account_id AS account_id, MIN((first_seen_at AT TIME ZONE 'Asia/Kabul')::date) AS day
		  FROM report_installs
		  WHERE resolved_account_id IS NOT NULL AND reported_platform IN ('android', 'ios') AND check_in_count > 0
		  GROUP BY resolved_account_id
		), web_activity AS (
		  SELECT account_id, MIN(active_day) AS day FROM web_workspace_days GROUP BY account_id
		)
		SELECT a.id::text, a.account_number::text, COALESCE(NULLIF(a.display_name, ''), a.name, ''),
		  COALESCE(a.email, ''), a.created_at,
		  COALESCE(to_char(LEAST(native.day, web.day), 'YYYY-MM-DD'), ''),
		  a.disabled_at IS NOT NULL OR a.pending_delete_at IS NOT NULL,
		  EXISTS (SELECT 1 FROM outreach_exclusions e WHERE e.kind = 'account' AND e.id = a.id::text)
		FROM accounts a
		LEFT JOIN native_activity native ON native.account_id = a.id
		LEFT JOIN web_activity web ON web.account_id = a.id
		WHERE a.id::text <> ALL($1::text[])
		ORDER BY a.created_at DESC, a.id
	`, s.operatorAccountIDs)
	if err != nil {
		return out, err
	}
	ids := []string{}
	for rows.Next() {
		var account directoryAccount
		if err := rows.Scan(&account.AccountID, &account.AccountNumber, &account.Name, &account.Email,
			&account.CreatedAt, &account.FirstActiveOn, &account.BillingUnavailable, &account.Excluded); err != nil {
			rows.Close()
			return out, err
		}
		out.Accounts = append(out.Accounts, account)
		ids = append(ids, account.AccountID)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	profiles, err := auth.ReadOwnWebProfiles(ctx, tx, ids)
	if err != nil {
		return out, err
	}
	for i := range out.Accounts {
		account := &out.Accounts[i]
		profile := profiles[account.AccountID]
		account.LedgerName, account.LedgerPhone, account.ShopName = profile.Name, profile.Phone, profile.ShopName
	}

	rows, err = tx.Query(ctx, userReportInstalls+`, `+reportExclusionCTEs+`
		SELECT i.install_id::text, COALESCE(i.self_name, ''), COALESCE(i.self_phone, ''), COALESCE(i.shop_name, '')
		FROM report_installs i
		WHERE i.resolved_account_id IS NULL AND NOT i.is_web_session
		  AND (NULLIF(i.self_name, '') IS NOT NULL OR NULLIF(i.self_phone, '') IS NOT NULL OR NULLIF(i.shop_name, '') IS NOT NULL)
		  AND NOT EXISTS (SELECT 1 FROM report_excluded_installs e WHERE e.install_id = i.install_id)
		ORDER BY i.last_seen_at DESC NULLS LAST, i.install_id
	`, s.operatorAccountIDs)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var install directoryInstall
		if err := rows.Scan(&install.InstallID, &install.SelfName, &install.SelfPhone, &install.ShopName); err != nil {
			rows.Close()
			return out, err
		}
		out.Anonymous = append(out.Anonymous, install)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	return out, tx.Commit(ctx)
}

func (h *Handler) Directory(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.getDirectory(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "directory query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}
