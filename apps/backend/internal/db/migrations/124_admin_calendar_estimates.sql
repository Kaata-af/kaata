-- The calendar holds exactly one cutover, but a fresh restore may not have
-- planner statistics for such a small table. Bound both joins explicitly so
-- estimates for the entire activity history cannot grow by a factor of 1,990.
CREATE OR REPLACE VIEW admin_active_days AS
WITH calendar AS (
  SELECT kabul_since FROM analytics_calendar WHERE singleton LIMIT 1
)
SELECT d.install_id, d.active_date
FROM install_active_days d CROSS JOIN calendar c
WHERE d.active_date < c.kabul_since
-- Daily records are unique by (install_id, active_date), and the two ranges
-- are disjoint. Only the hourly records need deduplication within a day.
UNION ALL
SELECT DISTINCT h.install_id, (h.active_hour AT TIME ZONE 'Asia/Kabul')::date
FROM install_active_hours h CROSS JOIN calendar c
WHERE h.active_hour >= (c.kabul_since::timestamp AT TIME ZONE 'Asia/Kabul');

CREATE OR REPLACE VIEW admin_install_dates AS
SELECT i.install_id,
       CASE WHEN (COALESCE(i.installed_at, i.first_seen_at) AT TIME ZONE 'Asia/Kabul')::date < c.kabul_since
         THEN (COALESCE(i.installed_at, i.first_seen_at) AT TIME ZONE 'UTC')::date
         ELSE (COALESCE(i.installed_at, i.first_seen_at) AT TIME ZONE 'Asia/Kabul')::date
       END AS installed_date,
       CASE WHEN (i.first_seen_at AT TIME ZONE 'Asia/Kabul')::date < c.kabul_since
         THEN (i.first_seen_at AT TIME ZONE 'UTC')::date
         ELSE (i.first_seen_at AT TIME ZONE 'Asia/Kabul')::date
       END AS first_seen_date
FROM installs i CROSS JOIN (SELECT kabul_since FROM analytics_calendar WHERE singleton LIMIT 1) c;
