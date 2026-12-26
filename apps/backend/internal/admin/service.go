// Package admin serves operator-only analytics — the funnel + usage aggregates
// the backend already captures (installs, web_visits), surfaced for the admin
// dashboard so the operator can see the data without hand-writing SQL, and the
// few things he keeps there himself. Guarded by httpx.AdminKeyMiddleware.
package admin

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// kabul is the operator's clock. Every reporting day begins at its midnight.
var kabul = time.FixedZone("Asia/Kabul", 4*60*60+30*60)

type Service struct {
	pool               *pgxpool.Pool
	operatorAccountIDs []string
	operatorIPs        []string
	now                func() time.Time
	folds              foldCache
}

// NewService wires the analytics service. operatorAccountIDs / operatorIPs are
// the operator's own identifiers (config), filtered out of every aggregate so
// the dashboard reflects real users, not the dev's test devices.
func NewService(pool *pgxpool.Pool, operatorAccountIDs, operatorIPs []string) *Service {
	if operatorAccountIDs == nil {
		operatorAccountIDs = []string{}
	}
	if operatorIPs == nil {
		operatorIPs = []string{}
	}
	return &Service{pool: pool, operatorAccountIDs: operatorAccountIDs, operatorIPs: operatorIPs, now: time.Now}
}

type DayCount struct {
	Day   string `json:"day"`
	Count int64  `json:"count"`
}

type LocaleCount struct {
	Locale string `json:"locale"`
	Count  int64  `json:"count"`
}

// SeriesPoint is one time bucket of the activity series. The bucket width
// (hour/day/week/month) is chosen by the caller, so usage can be inspected at
// any granularity. Active = distinct installs that checked in, including
// signed-out/read-only sessions, exactly like DAU. Hours use Kabul-aligned
// check-in records; older date-only history remains available for wider buckets.
type SeriesPoint struct {
	T                      string `json:"t"`
	Installs               int64  `json:"installs"`
	Active                 int64  `json:"active"`
	FirstRecognizedDevices int64  `json:"first_recognized_devices"`
}

// RecentInstall exposes the known install instant as well as the server's
// first observation. Device-reported clocks can be wrong; the effective
// install time is the earlier of installed_at and first_seen_at, like Users.
type RecentInstall struct {
	InstallID       string `json:"install_id"`
	Name            string `json:"name"`
	Platform        string `json:"platform"`
	InstalledAt     string `json:"installed_at"`
	FirstSeenAt     string `json:"first_seen_at"`
	DeviceStatus    string `json:"device_status"`
	ExistingAccount bool   `json:"existing_account"`
}

type Stats struct {
	ActivityStats
	// Users follow the directory's units: one non-excluded account, including
	// dormant accounts without installs, plus one non-excluded installation
	// without a proven account link. These are not deduplicated people.
	UsersTotal       int64            `json:"users_total"`
	UsersAccounts    int64            `json:"users_accounts"`
	UsersAnonymous   int64            `json:"users_anonymous"`
	AudienceEstimate AudienceEstimate `json:"audience_estimate"`
	// Browser session credentials are collapsed by their proven account link.
	// They never enter the installation or device metrics below.
	WebAccountsTotal int64 `json:"web_accounts_total"`
	WebActive7d      int64 `json:"web_active_7d"`
	// Funnel (installs): total → onboarded → made an entry → shared → active.
	InstallsTotal  int64          `json:"installs_total"`
	DeviceEstimate DeviceEstimate `json:"device_estimate"`
	Onboarded      int64          `json:"onboarded"`
	WithEntries    int64          `json:"with_entries"`
	WithShares     int64          `json:"with_shares"`
	// Active = used a feature within the window. active_7d is the HONEST
	// headline; ever_active is the old "touched a feature ever" number (kept
	// for continuity, no longer labelled "active"). distinct_accounts is the
	// true signed-in-human count (collapses one person's many installs).
	Active7d         int64 `json:"active_7d"`
	Active30d        int64 `json:"active_30d"`
	EverActive       int64 `json:"ever_active"`
	DistinctAccounts int64 `json:"distinct_accounts"`
	// Lifetime usage sums across all (non-operator) installs.
	EntriesSum   int64 `json:"entries_sum"`
	CustomersSum int64 `json:"customers_sum"`
	SharesSum    int64 `json:"shares_sum"`
	// ExcludedInstalls counts installs left out as operator or test data
	// (reportExclusionCTEs), the same set every install metric drops.
	ExcludedInstalls int64 `json:"excluded_installs"`
	// Day-N retention as raw eligible/retained counts — frontend divides so a
	// 0/0 window renders "—" rather than a misleading 0%.
	RetD1Eligible  int64 `json:"ret_d1_eligible"`
	RetD1Retained  int64 `json:"ret_d1_retained"`
	RetD7Eligible  int64 `json:"ret_d7_eligible"`
	RetD7Retained  int64 `json:"ret_d7_retained"`
	RetD30Eligible int64 `json:"ret_d30_eligible"`
	RetD30Retained int64 `json:"ret_d30_retained"`
	// Segmentation: installs by in-app language ('fa'/'en'/'ps'/'unknown').
	Languages      []LocaleCount   `json:"languages"`
	LatestInstalls []RecentInstall `json:"latest_installs"`
}

// GetStats computes the dashboard aggregates. `bucket` (hour/day/week/month) +
// `points` define the activity time series window; the point-in-time KPIs
// (active_7d/30d, DAU/WAU/MAU, retention, language) use their own fixed windows.
func (s *Service) GetStats(ctx context.Context, bucket string, points int) (Stats, error) {
	now := s.now()
	var st Stats
	// Installs funnel. `keep` = not test data (reportExclusionCTEs: operator
	// accounts in $1 and the installs/accounts excluded as test data, including
	// devices of such an account that was since deleted; signed-out installs
	// are kept unless excluded). Computed once, then every metric FILTERs on
	// it. "active" is now RECENCY-WINDOWED via last_activity_at instead of the
	// old "ever touched a feature" (which counted every reinstall of one dev
	// phone). excluded_installs reports the noise we filtered.
	// User totals and their splits share this statement's snapshot with the
	// install funnel. Reuse the directory's account resolver, without loading
	// its identities, kaatas or snapshots, so a concurrent sign-in cannot make
	// the account and anonymous counts come from different states.
	if err := s.pool.QueryRow(ctx, userReportInstalls+`, `+reportExclusionCTEs+`, `+audienceEstimateCTEs+`,
		user_counts AS (
		  SELECT
		    (SELECT COUNT(*) FROM accounts a
		     WHERE a.id::text NOT IN (SELECT id FROM report_excluded_accounts)) AS accounts,
		    (SELECT COUNT(*) FROM report_installs i
		     WHERE i.resolved_account_id IS NULL
		       AND NOT i.is_web_session
		       AND i.install_id NOT IN (SELECT install_id FROM report_excluded_installs)) AS anonymous
		), web_counts AS (
		  SELECT COUNT(DISTINCT resolved_account_id) AS accounts,
		    COUNT(DISTINCT resolved_account_id) FILTER (
		      WHERE last_seen_at >= $2::timestamptz - INTERVAL '7 days' AND last_seen_at <= $2::timestamptz) AS active_7d
		  FROM report_installs i
		  WHERE is_web_session AND resolved_account_id IS NOT NULL
		    AND resolved_account_id IN (SELECT id FROM accounts)
		    AND install_id NOT IN (SELECT install_id FROM report_excluded_installs)
		)
		SELECT
		  (SELECT accounts + anonymous FROM user_counts),
		  (SELECT accounts FROM user_counts),
		  (SELECT anonymous FROM user_counts),
		  (SELECT estimated_users FROM report_audience_estimate),
		  (SELECT signed_in_accounts FROM report_audience_estimate),
		  (SELECT signed_out_recognized_devices FROM report_audience_estimate),
		  (SELECT signed_out_unidentified_installs FROM report_audience_estimate),
		  (SELECT repeat_signed_out_setups FROM report_audience_estimate),
		  (SELECT accounts FROM web_counts), (SELECT active_7d FROM web_counts),
		  COUNT(*) FILTER (WHERE keep),
		  COUNT(*) FILTER (WHERE keep AND has_onboarded),
		  COUNT(*) FILTER (WHERE keep AND usage_entries_created > 0),
		  COUNT(*) FILTER (WHERE keep AND usage_shares_sent > 0),
		  COUNT(*) FILTER (WHERE keep AND last_activity_at >= NOW() - INTERVAL '7 days'),
		  COUNT(*) FILTER (WHERE keep AND last_activity_at >= NOW() - INTERVAL '30 days'),
		  COUNT(*) FILTER (WHERE keep AND last_activity_at IS NOT NULL),
		  COUNT(DISTINCT account_id) FILTER (WHERE keep AND account_id IS NOT NULL),
		  COALESCE(SUM(usage_entries_created) FILTER (WHERE keep), 0),
		  COALESCE(SUM(usage_customers_added) FILTER (WHERE keep), 0),
		  COALESCE(SUM(usage_shares_sent) FILTER (WHERE keep), 0),
		  COUNT(*) FILTER (WHERE NOT keep),
		  COUNT(*) FILTER (WHERE keep AND device_id_hash IS NOT NULL),
		  COUNT(DISTINCT (device_id_kind, device_id_hash)) FILTER (WHERE keep AND device_id_hash IS NOT NULL)
		FROM (
		  SELECT *, (install_id NOT IN (SELECT install_id FROM report_excluded_installs)) AS keep
		  FROM report_native_installs
		) i
	`, s.operatorAccountIDs, now).Scan(
		&st.UsersTotal, &st.UsersAccounts, &st.UsersAnonymous,
		&st.AudienceEstimate.EstimatedUsers, &st.AudienceEstimate.SignedInAccounts,
		&st.AudienceEstimate.SignedOutRecognizedDevices, &st.AudienceEstimate.SignedOutUnidentifiedInstalls,
		&st.AudienceEstimate.RepeatSignedOutSetups,
		&st.WebAccountsTotal, &st.WebActive7d,
		&st.InstallsTotal, &st.Onboarded, &st.WithEntries, &st.WithShares,
		&st.Active7d, &st.Active30d, &st.EverActive, &st.DistinctAccounts,
		&st.EntriesSum, &st.CustomersSum, &st.SharesSum, &st.ExcludedInstalls,
		&st.DeviceEstimate.IdentifiedInstalls, &st.DeviceEstimate.IdentifiedDevices,
	); err != nil {
		return st, err
	}
	st.DeviceEstimate.setTotalInstalls(st.InstallsTotal)

	activity, err := s.activityStats(ctx, now, bucket, points)
	if err != nil {
		return st, err
	}
	st.ActivityStats = activity

	// Show setup history with independent device and account evidence. A new
	// installation ID can represent an existing account, an existing device, or both.
	irrows, err := s.pool.Query(ctx, `
		`+userReportInstalls+`, `+reportExclusionCTEs+`, `+firstRecognizedDevicesCTE("")+`
		SELECT i.install_id::text,
		       COALESCE(NULLIF(a.display_name, ''), NULLIF(a.name, ''), i.self_name, ''),
		       COALESCE(i.platform, ''),
		       LEAST(i.installed_at, i.first_seen_at), i.first_seen_at,
		       CASE WHEN first_device.install_id IS NULL THEN 'unverified'
		            WHEN first_device.install_id = i.install_id THEN 'first_recognized'
		            ELSE 'returning' END,
		       COALESCE(a.created_at < i.first_seen_at, false)
		FROM report_installs i
		LEFT JOIN accounts a ON a.id = i.resolved_account_id
		LEFT JOIN report_first_native_devices first_device USING (device_id_kind, device_id_hash)
		WHERE NOT i.is_web_session
		  AND i.install_id NOT IN (SELECT install_id FROM report_excluded_installs)
		  AND LEAST(i.installed_at, i.first_seen_at) <= $2
		  AND i.first_seen_at <= $2
		ORDER BY LEAST(i.installed_at, i.first_seen_at) DESC, i.install_id ASC
		LIMIT 10
	`, s.operatorAccountIDs, now)
	if err != nil {
		return st, err
	}
	for irrows.Next() {
		var r RecentInstall
		var installedAt, firstSeenAt time.Time
		if err := irrows.Scan(&r.InstallID, &r.Name, &r.Platform, &installedAt, &firstSeenAt, &r.DeviceStatus, &r.ExistingAccount); err != nil {
			irrows.Close()
			return st, err
		}
		r.InstalledAt = installedAt.UTC().Format(time.RFC3339)
		r.FirstSeenAt = firstSeenAt.UTC().Format(time.RFC3339)
		st.LatestInstalls = append(st.LatestInstalls, r)
	}
	irrows.Close()
	if err := irrows.Err(); err != nil {
		return st, err
	}

	// Day-N retention (eligible = had the chance; retained = active on exactly
	// day d0+N). Raw counts; frontend divides. Meaningful only for installs first
	// seen AFTER per-day tracking deployed. Join the calendar once and fold
	// each install's matching days into flags. A correlated EXISTS per day
	// rescanned the full activity history for every eligible installation.
	if err := s.pool.QueryRow(ctx, `
		WITH `+installMetricCTEs+`,
		clock AS (
		  SELECT ($2::timestamptz AT TIME ZONE 'Asia/Kabul')::date AS today
		), base AS (
		  SELECT i.install_id, d.first_seen_date AS d0
		  FROM report_native_installs i JOIN admin_install_dates d USING (install_id)
		  WHERE i.install_id NOT IN (SELECT install_id FROM report_excluded_installs)
		), retained AS (
		  SELECT b.install_id, b.d0,
		         bool_or(a.active_date = b.d0 + 1) AS day1,
		         bool_or(a.active_date = b.d0 + 7) AS day7,
		         bool_or(a.active_date = b.d0 + 30) AS day30
		  FROM base b
		  LEFT JOIN admin_active_days a ON a.install_id = b.install_id
		    AND a.active_date IN (b.d0 + 1, b.d0 + 7, b.d0 + 30)
		  GROUP BY b.install_id, b.d0
		)
		SELECT
		  COUNT(*) FILTER (WHERE d0 <= today - 1),
		  COUNT(*) FILTER (WHERE d0 <= today - 1  AND day1),
		  COUNT(*) FILTER (WHERE d0 <= today - 7),
		  COUNT(*) FILTER (WHERE d0 <= today - 7  AND day7),
		  COUNT(*) FILTER (WHERE d0 <= today - 30),
		  COUNT(*) FILTER (WHERE d0 <= today - 30 AND day30)
		FROM retained CROSS JOIN clock
	`, s.operatorAccountIDs, now).Scan(
		&st.RetD1Eligible, &st.RetD1Retained,
		&st.RetD7Eligible, &st.RetD7Retained,
		&st.RetD30Eligible, &st.RetD30Retained,
	); err != nil {
		return st, err
	}

	// Language split — installs by in-app language (app_locale).
	lrows, err := s.pool.Query(ctx, `
		WITH `+installMetricCTEs+`
		SELECT COALESCE(NULLIF(app_locale, ''), 'unknown') AS locale, COUNT(*)
		FROM report_native_installs
		WHERE install_id NOT IN (SELECT install_id FROM report_excluded_installs)
		GROUP BY 1 ORDER BY 2 DESC
	`, s.operatorAccountIDs)
	if err != nil {
		return st, err
	}
	for lrows.Next() {
		var lc LocaleCount
		if err := lrows.Scan(&lc.Locale, &lc.Count); err != nil {
			lrows.Close()
			return st, err
		}
		st.Languages = append(st.Languages, lc)
	}
	lrows.Close()
	if err := lrows.Err(); err != nil {
		return st, err
	}

	// Never emit JSON null for the slices — the dashboard expects arrays.
	if st.Languages == nil {
		st.Languages = []LocaleCount{}
	}
	if st.LatestInstalls == nil {
		st.LatestInstalls = []RecentInstall{}
	}
	return st, nil
}
