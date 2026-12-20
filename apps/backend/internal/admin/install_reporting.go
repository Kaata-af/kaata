package admin

// Browser installs are session credentials: each login intentionally gets its
// own UUID. They establish account/platform usage, never a physical app install.
// The old app_version marker is sufficient to recover known browser rows, but
// an unknown platform alone is not evidence that a native install was a browser.
const webSessionPredicate = `(platform = 'web' OR (COALESCE(platform, '') IN ('', 'unknown') AND app_version = 'web')) IS TRUE`

const installReportingCTEs = `
	report_classified_installs AS (
	  SELECT i.*,
	    CASE WHEN ` + webSessionPredicate + `
	      THEN 'web' ELSE COALESCE(platform, '') END AS reported_platform,
	    ` + webSessionPredicate + ` AS is_web_session
	  FROM installs i
	),
	report_native_installs AS (
	  SELECT * FROM report_classified_installs WHERE NOT is_web_session
	),
	report_native_active_days AS (
	  SELECT a.* FROM admin_active_days a JOIN report_native_installs i USING (install_id)
	),
	report_native_active_hours AS (
	  SELECT a.* FROM install_active_hours a JOIN report_native_installs i USING (install_id)
	)`

const installMetricCTEs = reportExclusionCTEs + "," + installReportingCTEs

// The optional candidate join limits the device identities being ranked. Their
// complete native history still participates, including excluded test setups.
func firstRecognizedDevicesCTE(candidateJoin string) string {
	return `
	report_first_native_devices AS (
	  SELECT DISTINCT ON (device_id_kind, device_id_hash)
	         install_id, device_id_kind, device_id_hash, first_seen_at
	  FROM installs ` + candidateJoin + `
	  WHERE device_id_kind IS NOT NULL AND device_id_hash IS NOT NULL
	    AND NOT (` + webSessionPredicate + `)
	  ORDER BY device_id_kind, device_id_hash, first_seen_at, install_id
	)`
}

// The activity chart and comparison use the same timestamps. Offline setups
// can predate server contact, but a device is recognized at first contact.
func installArrivalsCTE(asOf string) string {
	return `
	arrivals AS (
	  SELECT LEAST(installed_at, first_seen_at) AS observed_at, false AS first_device FROM arrival_installs
	  UNION ALL
	  SELECT first_seen_at, true FROM report_first_native_devices
	  WHERE first_seen_at <= ` + asOf + `::timestamptz
	    AND install_id NOT IN (SELECT install_id FROM report_excluded_installs)
	)`
}
