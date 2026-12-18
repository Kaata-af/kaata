package admin

import (
	"context"
	"errors"
	"time"
)

// ActivityStats is the standalone chart response and the activity subset of
// full stats. Both routes use the same query and reporting calendar.
type ActivityStats struct {
	// Engagement uses the same historical UTC and Kabul dates as admin_active_days.
	DAU int64 `json:"dau"`
	WAU int64 `json:"wau"`
	MAU int64 `json:"mau"`
	// Bucketed activity series — installs + active devices per time bucket. The
	// bucket width is the caller's granularity choice (hour/day/week/month).
	Series []SeriesPoint `json:"series"`
	Bucket string        `json:"bucket"`
	Points int           `json:"points"`
	// Server "as of" timestamp (RFC3339) so the dashboard can show freshness.
	GeneratedAt string `json:"generated_at"`
	// Earlier date-only history used UTC and cannot be exactly re-bucketed.
	ActivityTimezoneSince string `json:"activity_timezone_since"`
	// Hourly activity before this instant is incomplete: migration 036 only
	// seeded the latest known check-in, not every earlier hour of that day.
	HourlyTrackingSince string `json:"hourly_tracking_since"`
	WeekStartsOn        int    `json:"week_starts_on"` // 6 = Saturday; rolling WAU remains seven days
}

// bucketSpec maps a granularity to the date_trunc field, generate_series step
// interval, and a to_char label format.
var bucketSpec = map[string]struct{ field, interval, format string }{
	"hour":  {"hour", "1 hour", `YYYY-MM-DD"T"HH24:00`},
	"day":   {"day", "1 day", "YYYY-MM-DD"},
	"week":  {"week", "1 week", "YYYY-MM-DD"},
	"month": {"month", "1 month", "YYYY-MM"},
}

// Avoid running the unrelated audience, acquisition and retention reports
// when the operator is just changing activity views or chart ranges.
func (s *Service) activityStats(ctx context.Context, now time.Time, bucket string, points int) (ActivityStats, error) {
	spec, ok := bucketSpec[bucket]
	if !ok {
		bucket = "day"
		spec = bucketSpec["day"]
	}
	if points < 1 {
		points = 30
	}
	if points > 744 { // bound the series (e.g. 744 hourly = 31 days)
		points = 744
	}
	var st ActivityStats
	st.Bucket = bucket
	st.Points = points
	st.Series = make([]SeriesPoint, 0, points)
	st.WeekStartsOn = int(time.Saturday)

	// Compute the series AND DAU/WAU/MAU in one database snapshot, using one
	// captured time. Separate queries could disagree if a check-in or midnight
	// lands between them. A check-in counts even without ledger edits.
	// All new day/hour/week/month boundaries are explicitly Kabul-local.
	rows, err := s.pool.Query(ctx, `
		WITH `+installMetricCTEs+`, `+firstRecognizedDevicesCTE+`,
		clock AS (
		  SELECT $6::timestamptz AT TIME ZONE 'Asia/Kabul' AS local_now, c.kabul_since, c.started_at
		  FROM analytics_calendar c WHERE c.singleton LIMIT 1
		), buckets AS (
		  SELECT generate_series(
		    admin_bucket_start($2, local_now) - ($4 - 1) * $3::interval,
		    admin_bucket_start($2, local_now),
		    $3::interval
		  ) AS b
		  FROM clock
		), bounds AS (
		  SELECT local_now::date AS today, kabul_since,
		         (SELECT MIN(b) FROM buckets) AS chart_start,
		         LEAST((SELECT MIN(b) FROM buckets), (local_now::date - 29)::timestamp) AS history_start
		  FROM clock
		), kept AS (
		  SELECT install_id, installed_at, first_seen_at
		  FROM report_native_installs
		  WHERE first_seen_at <= $6 AND install_id NOT IN (SELECT install_id FROM report_excluded_installs)
		), arrivals AS (
		  SELECT LEAST(installed_at, first_seen_at) AS observed_at, false AS first_device FROM kept
		  UNION ALL
		  SELECT i.first_seen_at, true FROM report_first_native_devices i JOIN kept USING (install_id)
		), acquisition AS (
		  -- Match admin_install_dates before the calendar cutover. Device times
		  -- cannot move a setup later than the server's first observation.
		  SELECT admin_bucket_start($2, CASE WHEN $2 <> 'hour'
		           AND (observed_at AT TIME ZONE 'Asia/Kabul')::date < (SELECT kabul_since FROM bounds)
		         THEN observed_at AT TIME ZONE 'UTC' ELSE observed_at AT TIME ZONE 'Asia/Kabul' END) AS b,
		         COUNT(*) FILTER (WHERE NOT first_device) AS setups,
		         COUNT(*) FILTER (WHERE first_device) AS devices
		  FROM arrivals
		  WHERE observed_at >= (SELECT chart_start AT TIME ZONE 'Asia/Kabul' FROM bounds)
		  GROUP BY 1
		),
		-- Mirror admin_active_days with bounds on the indexed columns before
		-- translating hours. The older UTC dates and Kabul hours are disjoint.
		checkins AS (
		  SELECT d.install_id, d.active_date::timestamp AS local_at, false AS hourly
		  FROM install_active_days d
		  WHERE d.active_date >= (SELECT history_start::date FROM bounds)
		    AND d.active_date < (SELECT kabul_since FROM bounds)
		    AND d.active_date <= (SELECT today FROM bounds)
		  UNION ALL
		  SELECT h.install_id, h.active_hour AT TIME ZONE 'Asia/Kabul', true
		  FROM install_active_hours h
		  WHERE h.active_hour >= (SELECT GREATEST(history_start, kabul_since::timestamp)
		                            AT TIME ZONE 'Asia/Kabul' FROM bounds)
		    AND h.active_hour <= $6
		), activity AS (
		  SELECT a.install_id, a.local_at, a.hourly
		  FROM checkins a JOIN kept USING (install_id)
		), act AS (
		  SELECT CASE WHEN $2 = 'week' THEN admin_bucket_start('week', local_at)
		              ELSE date_trunc($2, local_at) END AS b,
		         COUNT(DISTINCT install_id) AS n
		  FROM activity
		  WHERE local_at >= (SELECT chart_start FROM bounds)
		    AND ($2 <> 'hour' OR hourly)
		  GROUP BY 1
		), engagement AS (
		  -- Each install's most recent day determines every rolling window.
		  SELECT COUNT(*) FILTER (WHERE last_day = (SELECT today FROM bounds)) AS dau,
		         COUNT(*) FILTER (WHERE last_day >= (SELECT today FROM bounds) - 6) AS wau,
		         COUNT(*) FILTER (WHERE last_day >= (SELECT today FROM bounds) - 29) AS mau
		  FROM (SELECT install_id, MAX(local_at)::date AS last_day FROM activity GROUP BY install_id) latest
		)
		SELECT to_char(buckets.b, $5), COALESCE(acquisition.setups, 0), COALESCE(act.n, 0), COALESCE(acquisition.devices, 0),
		       engagement.dau, engagement.wau, engagement.mau,
		       to_char(calendar.kabul_since, 'YYYY-MM-DD'), calendar.started_at
		FROM buckets
		CROSS JOIN engagement CROSS JOIN clock calendar
		LEFT JOIN acquisition ON acquisition.b = buckets.b
		LEFT JOIN act ON act.b = buckets.b
		ORDER BY buckets.b ASC
	`, s.operatorAccountIDs, spec.field, spec.interval, points, spec.format, now)
	if err != nil {
		return st, err
	}
	for rows.Next() {
		var p SeriesPoint
		var hourlyTrackingSince time.Time
		if err := rows.Scan(&p.T, &p.Installs, &p.Active, &p.FirstRecognizedDevices,
			&st.DAU, &st.WAU, &st.MAU, &st.ActivityTimezoneSince, &hourlyTrackingSince); err != nil {
			rows.Close()
			return st, err
		}
		st.HourlyTrackingSince = hourlyTrackingSince.UTC().Format(time.RFC3339Nano)
		st.Series = append(st.Series, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return st, err
	}

	// generate_series emits even the empty buckets. A missing calendar must
	// not be presented as a successful refresh with zero engagement.
	if len(st.Series) != points {
		return st, errors.New("activity reporting calendar unavailable")
	}
	st.GeneratedAt = now.UTC().Format(time.RFC3339)
	return st, nil
}
