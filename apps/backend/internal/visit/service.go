package visit

import (
	"context"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Service struct {
	pool *pgxpool.Pool
	site string
	// appStoreToken is the public "pt" of App Store campaign links.
	appStoreToken string
}

// NewService keeps existing QR links working by routing them to the store page.
func NewService(pool *pgxpool.Pool, webBaseURL, appStoreToken string) *Service {
	return &Service{pool: pool, site: strings.TrimRight(webBaseURL, "/"), appStoreToken: appStoreToken}
}

type RecordParams struct {
	Kind           string // "click" | "visit" | "download" | "store_click"
	Source         string // the tag of the link: links.key, or any older tag
	Path           string
	Referrer       string
	IP             string
	Country        string
	UserAgent      string
	AcceptLanguage string
	Detail         string // the store it went to: "play" | "appstore"
	ClickID        string // the click that led to this row, or is this row
	Tagged         bool   // the address itself carried the tag
	Own            bool   // the operator's own device
	Robot          bool   // the request says it is only a preview
	Scanned        bool   // the link came from a QR code
}

// Record writes down one step of a visitor. Every row is kept, and a row that
// does not count says why, so the operator can see what happened to a test.
func (s *Service) Record(ctx context.Context, p RecordParams) error {
	agent := ParseAgent(p.UserAgent)
	skip := ""
	switch {
	case agent.Bot || p.Robot:
		skip = "bot"
	case p.Own:
		skip = "own"
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Some in-app browsers ask twice at once. Judge the two in turn.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('visit:' || $1, 0))`,
			p.IP+"\n"+p.UserAgent); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO web_visits (kind, source, path, referrer, ip, user_agent, accept_language, detail,
			                        country, os, app, scanned, click_id, link_id, arrival, skip)
			SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::uuid,
			  (SELECT id FROM links WHERE key = lower($2)),
			  CASE WHEN $2 IS NULL THEN FALSE
			       WHEN $1 IN ('click', 'download') THEN TRUE
			       WHEN $1 = 'visit' AND $14 THEN NOT EXISTS (
			         SELECT 1 FROM web_visits click
			         WHERE click.click_id = $13::uuid AND click.arrival
			           AND click.user_agent IS NOT DISTINCT FROM $6
			           AND click.visited_at > NOW() - INTERVAL '1 day')
			       ELSE FALSE END,
			  CASE WHEN $15 <> '' THEN $15
			       WHEN EXISTS (
			         SELECT 1 FROM web_visits earlier
			         WHERE earlier.ip = $5 AND earlier.visited_at > NOW() - INTERVAL '1 hour'
			           AND earlier.kind = $1 AND earlier.source IS NOT DISTINCT FROM $2
			           AND earlier.user_agent IS NOT DISTINCT FROM $6 AND earlier.skip IS NULL)
			       THEN 'repeat' END
		`,
			p.Kind,
			nilIfEmpty(p.Source),
			nilIfEmpty(p.Path),
			nilIfEmpty(p.Referrer),
			nilIfEmpty(p.IP),
			nilIfEmpty(p.UserAgent),
			nilIfEmpty(p.AcceptLanguage),
			nilIfEmpty(p.Detail),
			nilIfEmpty(p.Country),
			nilIfEmpty(agent.OS),
			nilIfEmpty(agent.App),
			p.Scanned,
			nilIfEmpty(p.ClickID),
			p.Tagged,
			skip,
		)
		return err
	})
}

// Retention is how long a visit that led to no installation is kept.
const Retention = 180 * 24 * time.Hour

// Forget deletes the rows older than the retention that led to no install. The
// daily totals keep what they counted, in the same statement. Visits from the
// operator's own network are in no website total, so they leave none behind.
func (s *Service) Forget(ctx context.Context, retention time.Duration, operatorIPs []string) (int64, error) {
	if operatorIPs == nil {
		operatorIPs = []string{}
	}
	var deleted int64
	err := s.pool.QueryRow(ctx, `
		WITH gone AS (
			DELETE FROM web_visits
			WHERE visited_at < NOW() - make_interval(secs => $1) AND claimed_by_install_id IS NULL
			RETURNING visited_at, COALESCE(lower(source), '') AS source, kind, detail, arrival, skip, ip
		), days AS (
			SELECT (visited_at AT TIME ZONE 'Asia/Kabul')::date AS day, source,
			       COUNT(*) FILTER (WHERE arrival) AS arrivals,
			       COUNT(*) FILTER (WHERE `+WentToStore("gone")+`) AS store,
			       COUNT(*) FILTER (WHERE kind = 'visit' AND (ip IS NULL OR ip <> ALL($2::text[]))) AS visits,
			       COUNT(*) FILTER (WHERE kind = 'store_click' AND (ip IS NULL OR ip <> ALL($2::text[]))) AS store_clicks
			FROM gone WHERE skip IS NULL GROUP BY 1, 2
		), kept AS (
			INSERT INTO web_visit_days AS total (day, source, arrivals, store, visits, store_clicks)
			SELECT day, source, arrivals, store, visits, store_clicks FROM days
			ON CONFLICT (day, source) DO UPDATE SET
			  arrivals = total.arrivals + EXCLUDED.arrivals, store = total.store + EXCLUDED.store,
			  visits = total.visits + EXCLUDED.visits, store_clicks = total.store_clicks + EXCLUDED.store_clicks
		)
		SELECT COUNT(*) FROM gone
	`, retention.Seconds(), operatorIPs).Scan(&deleted)
	return deleted, err
}

// WentToStore is true for a tap on a store button, and for a click on a link
// that opens the store itself. rows is what the query calls web_visits.
func WentToStore(rows string) string {
	return `(` + rows + `.kind = 'store_click' OR (` + rows + `.kind = 'click' AND ` + rows + `.detail IN ('play', 'appstore')))`
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}
