package admin

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/matee/kaata-backend/internal/auth"
)

// Operator user drill-down: who's actually using kaata. For each signed-in
// account we surface their identity (Google name + email), their kaatas (names,
// role, members) and per-kaata activity COUNTS (tallies, customers) — but NEVER
// the tally contents themselves (Matee: "just not the tallies, but number of
// tallies of each kaata should be shown"). The shopkeeper's ledger name + phone
// come from the latest server snapshot (only present for backed-up vaults);
// everything else is structured-table data. Operator's own accounts are
// excluded via the same OPERATOR_ACCOUNT_IDS allowlist as the stats.
//
// 2026-09-29: this page is still the "who" view and never shows tally
// contents. The phone numbers the operator contacts — shopkeepers' own and the
// people recorded in synced kaatas, with balances folded from the event log —
// live in the Outreach section (outreach.go), not here.

type KaataMember struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	Role  string `json:"role"`
}

type UserKaata struct {
	VaultID       string        `json:"vault_id"`
	Name          string        `json:"name"`
	Role          string        `json:"role"`
	Archived      bool          `json:"archived"`
	MemberCount   int           `json:"member_count"`
	TallyCount    int64         `json:"tally_count"`
	CustomerCount int64         `json:"customer_count"`
	Members       []KaataMember `json:"members"`
}

type UserRow struct {
	AccountID     string `json:"account_id"`
	AccountNumber string `json:"account_number"`
	Name          string `json:"name"`
	Email         string `json:"email"`
	Locale        string `json:"locale"`
	CreatedAt     string `json:"created_at"`
	LastLoginAt   string `json:"last_login_at"`
	// LastSeen = most recent check-in across the account's installs (just opening
	// the app updates it — no task needed). Empty if the account has no install.
	LastSeen         string `json:"last_seen"`
	LastWebActiveAt  string `json:"last_web_active_at"`
	LastMobileSeenAt string `json:"last_mobile_seen_at"`
	// LedgerName / LedgerPhone come from the self user in the latest snapshot of
	// a vault this account owns — the name/phone the shopkeeper entered in-app.
	// Empty when the account has no backed-up vault (e.g. never synced).
	LedgerName  string `json:"ledger_name"`
	LedgerPhone string `json:"ledger_phone"`
	// ShopName comes from the latest install's check-in-reported shop profile
	// (snapshots don't carry it). Empty when the device never reported one.
	ShopName string `json:"shop_name"`
	// Platform/AppVersion describe the most recent installation or browser
	// session; Platforms preserves every known account platform. Source/profile
	// use the latest nonempty values so browser sessions cannot erase them.
	// InstallCount counts native installations/reinstalls; WebSessionCount is
	// separate. Timeline fields span all proven account-linked rows.
	Platform        string   `json:"platform"`
	Platforms       []string `json:"platforms"`
	WebSessionCount int      `json:"web_session_count"`
	AppVersion      string   `json:"app_version"`
	InstalledAt     string   `json:"installed_at"`
	// FirstSeen = earliest first_seen_at across the account's installs. Mirrors
	// InstallRow.FirstSeen so the dashboard can date an account the same way it
	// dates an install. Needed because InstalledAt is DEVICE-supplied and
	// optional (checkin.Request.InstalledAtUnixMS is a *int64) — it is empty for
	// every install that predates the field or never sent it, while first_seen_at
	// is NOT NULL DEFAULT NOW(). Consumers should read
	// `installed_at || first_seen`, which is the same COALESCE the install series
	// in service.go uses; without it a date filter silently drops those rows.
	FirstSeen      string      `json:"first_seen"`
	LastActivityAt string      `json:"last_activity_at"`
	HasOnboarded   bool        `json:"has_onboarded"`
	Source         string      `json:"source"`
	InstallCount   int         `json:"install_count"`
	Kaatas         []UserKaata `json:"kaatas"`
	// Excluded = the operator excluded this account as test data
	// (outreach_exclusions kind 'account', set from Users or Outreach), so
	// every install metric leaves out every device it has used
	// (reportExclusionCTEs); ExclusionReason is the reason given. Operator
	// accounts are not listed at all.
	Excluded        bool   `json:"excluded"`
	ExclusionReason string `json:"exclusion_reason"`
	// ExcludedInstalls = how many of the InstallCount devices the install
	// metrics leave out (all of them when Excluded; otherwise devices
	// excluded by hand, or also linked to an operator or excluded account).
	ExcludedInstalls int `json:"excluded_installs"`
	// Disabled accounts and pending deletions remain in reporting, but Gold
	// operations require an active account.
	BillingUnavailable bool `json:"billing_unavailable,omitempty"`
	// TwoStep: signing in also takes an authenticator code. The operator can turn
	// it off for someone who lost theirs.
	TwoStep         bool `json:"two_step,omitempty"`
	hasAccountName  bool
	hasAccountPhone bool
}

// InstallRow is a device with no known account binding. We have
// install-level telemetry plus the shopkeeper's OWN self profile (name / phone /
// shop, reported on check-in — migration 028) so the dashboard can show who's
// using the app even without sign-in. The customer ledger still never leaves the
// device. This is the "users without the ones signing in" view: everything we
// legitimately know about an anonymous install, and nothing we don't.
type InstallRow struct {
	InstallID string `json:"install_id"`
	// SelfName / SelfPhone / ShopName: the shopkeeper's OWN profile, reported on
	// check-in (migration 028). Present even for installs that never signed in —
	// this is how the dashboard now shows who's using the app regardless of
	// sign-in. NEVER customer data; the customer ledger still stays on-device.
	SelfName       string `json:"self_name"`
	SelfPhone      string `json:"self_phone"`
	ShopName       string `json:"shop_name"`
	Platform       string `json:"platform"`
	AppVersion     string `json:"app_version"`
	Locale         string `json:"locale"`
	InstalledAt    string `json:"installed_at"`
	FirstSeen      string `json:"first_seen"`
	LastSeen       string `json:"last_seen"`
	LastActivityAt string `json:"last_activity_at"`
	HasOnboarded   bool   `json:"has_onboarded"`
	Source         string `json:"source"`
	Attribution    string `json:"attribution_method"`
	UsageEntries   int64  `json:"usage_entries"`
	UsageCustomers int64  `json:"usage_customers"`
	UsageShares    int64  `json:"usage_shares"`
	CheckInCount   int    `json:"check_in_count"`
	// Excluded = every install metric leaves this device out as test data
	// (reportExclusionCTEs). ExcludedBy says why: "install" — excluded by
	// hand (ExclusionReason is the reason given; including it again undoes
	// it); "operator" — it is or was linked to an operator account (e.g. one
	// since deleted); "account" — linked to an account excluded as test data.
	Excluded        bool   `json:"excluded"`
	ExcludedBy      string `json:"excluded_by"`
	ExclusionReason string `json:"exclusion_reason"`
}

// UsersResult is the complete directory. The dashboard computes summary cards,
// search, filters and pagination from these rows, so neither list may be capped
// independently of those operations.
type UsersResult struct {
	Users []UserRow `json:"users"`
	// AnonymousInstalls = devices with no unambiguous account binding. Telemetry plus the
	// shopkeeper's own self profile reported on check-in (migration 028).
	AnonymousInstalls []InstallRow   `json:"anonymous_installs"`
	SignedInCount     int            `json:"signed_in_count"`
	AnonymousCount    int            `json:"anonymous_count"`
	TotalInstalls     int            `json:"total_installs"`
	DeviceEstimate    DeviceEstimate `json:"device_estimate"`
	GeneratedAt       string         `json:"generated_at"`
}

type snapshotUser struct {
	PhoneE164   *string `json:"phone_e164"`
	DisplayName string  `json:"display_name"`
	IsLocalSelf int     `json:"is_local_self"`
	AccountID   *string `json:"account_id"`
}

// Migration 006 populated auth_credentials.account_id without backfilling
// installs.account_id. Authenticated check-in now repairs that link, but older
// dormant installations can still have only the credential as evidence.
// Resolve that proven link for this report without rewriting installation or
// activity history. An explicit install binding wins; conflicting active
// credential accounts remain unlinked. Names and self-reported phones are not
// identity evidence. Every install-dependent query must use this same CTE.
const userReportInstalls = `
	WITH ` + installReportingCTEs + `, report_installs AS (
		SELECT i.*, COALESCE(i.account_id, (
			SELECT (array_agg(DISTINCT ac.account_id))[1]
			FROM auth_credentials ac
			WHERE ac.install_id = i.install_id AND ac.revoked_at IS NULL
			HAVING COUNT(DISTINCT ac.account_id) = 1
		)) AS resolved_account_id
		FROM report_classified_installs i
	)
`

func (s *Service) GetUsers(ctx context.Context) (UsersResult, error) {
	out := UsersResult{Users: []UserRow{}}
	// Account linkage may change while this multi-query report is loading.
	// Read all sections from one snapshot so an install cannot disappear
	// between the account and anonymous lists (or appear in both on unlink).
	// This groups only proven account links; matching names/phones do not prove
	// that an older installation belongs to a signed-in account.
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{
		IsoLevel:   pgx.RepeatableRead,
		AccessMode: pgx.ReadOnly,
	})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 1. Accounts = the app's signed-in users (operator excluded).
	byID := map[string]*UserRow{}
	order := []string{}
	rows, err := tx.Query(ctx, userReportInstalls+`, `+reportExclusionCTEs+`, `+eligibleWebInstallsCTE+`
		, account_last_seen AS (
			SELECT resolved_account_id, MAX(last_seen_at) AS last_seen,
			       MAX(last_seen_at) FILTER (WHERE reported_platform IN ('android', 'ios')
			         AND check_in_count > 0 AND install_id NOT IN (SELECT install_id FROM report_excluded_installs)) AS last_mobile_seen
			FROM report_installs
			WHERE resolved_account_id IS NOT NULL
			GROUP BY resolved_account_id
		), account_last_web AS (
			SELECT i.resolved_account_id, MAX(activity.last_seen_at) AS last_web_active
			FROM report_web_installs i
			JOIN LATERAL (
				SELECT w.last_seen_at FROM web_workspace_days w
				WHERE w.install_id = i.install_id AND w.account_id = i.resolved_account_id
				  AND w.last_seen_at <= $2::timestamptz
				ORDER BY w.active_day DESC LIMIT 1
			) activity ON TRUE
			GROUP BY i.resolved_account_id
		)
		SELECT a.id::text, a.account_number::text, COALESCE(NULLIF(a.display_name, ''), a.name, ''), a.email, COALESCE(a.locale, ''),
		       a.created_at, a.last_login_at, als.last_seen, web.last_web_active, als.last_mobile_seen,
		       NULLIF(a.display_name, '') IS NOT NULL, NULLIF(a.phone_e164, '') IS NOT NULL,
		       (a.disabled_at IS NOT NULL OR a.pending_delete_at IS NOT NULL) AS billing_unavailable,
		       EXISTS (SELECT 1 FROM account_mfa m WHERE m.account_id = a.id AND m.enabled_at IS NOT NULL) AS two_step
		FROM accounts a
		LEFT JOIN account_last_seen als ON als.resolved_account_id = a.id
		LEFT JOIN account_last_web web ON web.resolved_account_id = a.id
		WHERE a.id::text <> ALL($1::text[])
		ORDER BY last_seen DESC NULLS LAST, a.last_login_at DESC
	`, s.operatorAccountIDs, s.now())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var u UserRow
		var created, lastLogin time.Time
		var lastSeen, lastWebActive, lastMobileSeen *time.Time
		if err := rows.Scan(&u.AccountID, &u.AccountNumber, &u.Name, &u.Email, &u.Locale, &created, &lastLogin, &lastSeen, &lastWebActive, &lastMobileSeen,
			&u.hasAccountName, &u.hasAccountPhone, &u.BillingUnavailable, &u.TwoStep); err != nil {
			rows.Close()
			return out, err
		}
		u.CreatedAt = created.UTC().Format(time.RFC3339)
		u.LastLoginAt = lastLogin.UTC().Format(time.RFC3339)
		if lastSeen != nil {
			u.LastSeen = lastSeen.UTC().Format(time.RFC3339)
		}
		if lastWebActive != nil {
			u.LastWebActiveAt = lastWebActive.UTC().Format(time.RFC3339Nano)
		}
		if lastMobileSeen != nil {
			u.LastMobileSeenAt = lastMobileSeen.UTC().Format(time.RFC3339Nano)
		}
		u.Kaatas = []UserKaata{}
		u.Platforms = []string{}
		byID[u.AccountID] = &u
		order = append(order, u.AccountID)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// 1b. Fold device telemetry (platform, app version, install timeline, source)
	//     from the installs table into each signed-in account.
	if err := s.enrichInstallTelemetry(ctx, tx, byID); err != nil {
		return out, err
	}

	// 2. Per-vault members (name/email/role) — built once, attached to every
	//    member's kaata entry below.
	members := map[string][]KaataMember{}
	mrows, err := tx.Query(ctx, `
		SELECT vm.vault_id::text, COALESCE(NULLIF(a.display_name, ''), a.name, ''), a.email, vm.role
		FROM vault_members vm
		JOIN accounts a ON a.id = vm.account_id
		WHERE vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL
		  AND vm.account_id IS NOT NULL
	`)
	if err != nil {
		return out, err
	}
	for mrows.Next() {
		var vid string
		var m KaataMember
		if err := mrows.Scan(&vid, &m.Name, &m.Email, &m.Role); err != nil {
			mrows.Close()
			return out, err
		}
		members[vid] = append(members[vid], m)
	}
	mrows.Close()
	if err := mrows.Err(); err != nil {
		return out, err
	}

	// 3. Per-vault activity COUNTS from the event log (never the contents). Net
	//    tallies = created - deleted; net customers = added - archived.
	type counts struct{ tallies, customers int64 }
	vcounts := map[string]counts{}
	crows, err := tx.Query(ctx, `
		SELECT vault_id::text,
		  COUNT(*) FILTER (WHERE event_type = 'entry_created')
		    - COUNT(*) FILTER (WHERE event_type = 'entry_deleted')  AS tallies,
		  COUNT(*) FILTER (WHERE event_type = 'person_added')
		    - COUNT(*) FILTER (WHERE event_type = 'person_archived') AS customers
		FROM events
		GROUP BY vault_id
	`)
	if err != nil {
		return out, err
	}
	for crows.Next() {
		var vid string
		var c counts
		if err := crows.Scan(&vid, &c.tallies, &c.customers); err != nil {
			crows.Close()
			return out, err
		}
		vcounts[vid] = c
	}
	crows.Close()
	if err := crows.Err(); err != nil {
		return out, err
	}

	// 4. Memberships → attach each kaata to its member account(s). A shared vault
	//    legitimately appears under each member's list.
	krows, err := tx.Query(ctx, `
		SELECT vm.account_id::text, v.vault_id::text, v.name, vm.role,
		       (v.archived_at IS NOT NULL) AS archived
		FROM vault_members vm
		JOIN vaults v ON v.vault_id = vm.vault_id
		WHERE vm.accepted_at IS NOT NULL AND vm.revoked_at IS NULL
		  AND vm.account_id IS NOT NULL
		ORDER BY v.name
	`)
	if err != nil {
		return out, err
	}
	for krows.Next() {
		var acct string
		var k UserKaata
		if err := krows.Scan(&acct, &k.VaultID, &k.Name, &k.Role, &k.Archived); err != nil {
			krows.Close()
			return out, err
		}
		u := byID[acct]
		if u == nil {
			continue // operator-excluded or unknown account
		}
		k.Members = members[k.VaultID]
		if k.Members == nil {
			k.Members = []KaataMember{}
		}
		k.MemberCount = len(k.Members)
		if c, ok := vcounts[k.VaultID]; ok {
			if c.tallies < 0 {
				c.tallies = 0
			}
			if c.customers < 0 {
				c.customers = 0
			}
			k.TallyCount = c.tallies
			k.CustomerCount = c.customers
		}
		u.Kaatas = append(u.Kaatas, k)
	}
	krows.Close()
	if err := krows.Err(); err != nil {
		return out, err
	}

	// 5. Best-effort: recover each shopkeeper's in-app name + phone from the
	//    latest snapshot's self user. Missing/unparseable snapshots just leave
	//    the fields blank — never an error (these are backed-up vaults only).
	if err := s.enrichLedgerIdentity(ctx, tx, byID); err != nil {
		return out, err
	}
	if err := enrichOwnAccountProfiles(ctx, tx, byID); err != nil {
		return out, err
	}

	// 6. Test data: which accounts and devices every install metric leaves
	//    out, from the same definition the reports use.
	excluded, err := s.readUserExclusions(ctx, tx)
	if err != nil {
		return out, err
	}
	if err := s.applyAccountExclusions(ctx, tx, byID, excluded); err != nil {
		return out, err
	}

	for _, id := range order {
		out.Users = append(out.Users, *byID[id])
	}

	// 7. Installs with no proven account link. Telemetry plus the self profile (name/phone/shop)
	//    the device reports on check-in regardless of sign-in.
	out.AnonymousInstalls, err = s.fetchAnonymousInstalls(ctx, tx)
	if err != nil {
		return out, err
	}
	for i := range out.AnonymousInstalls {
		in := &out.AnonymousInstalls[i]
		if x, ok := excluded.installs[in.InstallID]; ok {
			in.Excluded, in.ExcludedBy, in.ExclusionReason = true, x.by, x.reason
		}
	}

	out.SignedInCount = len(out.Users)
	out.AnonymousCount = len(out.AnonymousInstalls)
	signedInInstalls := 0
	for i := range out.Users {
		signedInInstalls += out.Users[i].InstallCount
	}
	out.TotalInstalls = signedInInstalls + out.AnonymousCount
	out.DeviceEstimate, err = s.getDeviceEstimate(ctx, tx)
	if err != nil {
		return out, err
	}
	out.GeneratedAt = time.Now().UTC().Format(time.RFC3339)
	if err := tx.Commit(ctx); err != nil {
		return out, err
	}
	return out, nil
}

// Read the same proven own profile that web setup uses. This recovers existing
// web accounts immediately without making a login look like completed setup,
// and never treats another member's shop profile as this account's identity.
// Explicit account edits win over older device or snapshot fallback values.
func enrichOwnAccountProfiles(ctx context.Context, tx pgx.Tx, byID map[string]*UserRow) error {
	if len(byID) == 0 {
		return nil
	}
	ids := make([]string, 0, len(byID))
	for id := range byID {
		ids = append(ids, id)
	}
	profiles, err := auth.ReadOwnWebProfiles(ctx, tx, ids)
	if err != nil {
		return err
	}
	activity, err := readWebWriteActivity(ctx, tx, nil)
	if err != nil {
		return err
	}
	for id, u := range byID {
		if p, ok := profiles[id]; ok {
			if p.Name != "" && (u.hasAccountName || u.LedgerName == "") {
				u.LedgerName = p.Name
			}
			if p.Phone != "" && (u.hasAccountPhone || u.LedgerPhone == "") {
				u.LedgerPhone = p.Phone
			}
			if u.ShopName == "" {
				u.ShopName = p.ShopName
			}
			if u.WebSessionCount > 0 {
				u.HasOnboarded = u.HasOnboarded || p.HasOnboarded
			}
		}
		if at, ok := activity[id]; ok {
			current, err := time.Parse(time.RFC3339, u.LastActivityAt)
			if err != nil || at.After(current) {
				u.LastActivityAt = at.UTC().Format(time.RFC3339)
			}
		}
	}
	return nil
}

// Only a signed actor on that account's proven browser credential establishes
// web write activity. Receiving a collaborator's or relayed event does not.
// The server receipt time is known history; a client-supplied HLC is not.
func readWebWriteActivity(ctx context.Context, tx pgx.Tx, installIDs []string) (map[string]time.Time, error) {
	rows, err := tx.Query(ctx, userReportInstalls+`
		SELECT i.resolved_account_id::text, MAX(e.server_received_at)
		FROM report_installs i
		JOIN events e ON e.device_id=i.install_id AND e.signed_actor_account_id=i.resolved_account_id
		WHERE i.is_web_session AND i.resolved_account_id IS NOT NULL AND e.redacted_at IS NULL
		  AND e.event_type NOT IN ('account_bound','vault_device_added','vault_device_removed')
		  AND ($1::uuid[] IS NULL OR i.install_id=ANY($1::uuid[]))
		GROUP BY i.resolved_account_id
	`, installIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	activity := make(map[string]time.Time)
	for rows.Next() {
		var id string
		var at time.Time
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		activity[id] = at
	}
	return activity, rows.Err()
}

// enrichInstallTelemetry folds device-level telemetry from the installs table
// into each signed-in account: platform/version from the most recent row,
// latest nonempty profile/source, and timeline aggregates (native install count, first install, last activity,
// onboarded) across all the account's installs. A missing install
// just leaves the fields blank. Operator accounts are already absent from byID,
// so the unfiltered queries below only ever touch shown accounts.
func (s *Service) enrichInstallTelemetry(ctx context.Context, tx pgx.Tx, byID map[string]*UserRow) error {
	if len(byID) == 0 {
		return nil
	}
	// Latest platform/version, plus latest nonempty source/locale and self profile.
	// A browser heartbeat must not hide the known native shop identity. The self
	// profile is a FALLBACK only: it fills LedgerName/LedgerPhone for accounts
	// that signed in but never backed up a vault (so no snapshot to read from);
	// the snapshot enrich below overrides it when a backed-up name/phone exists.
	lrows, err := tx.Query(ctx, userReportInstalls+`
		SELECT resolved_account_id::text,
		  (array_agg(reported_platform ORDER BY last_seen_at DESC NULLS LAST, install_id))[1],
		  COALESCE((array_agg(app_version ORDER BY last_seen_at DESC NULLS LAST, install_id))[1], ''),
		  COALESCE((array_agg(source ORDER BY last_seen_at DESC NULLS LAST, install_id)
		    FILTER (WHERE NULLIF(source, '') IS NOT NULL))[1], ''),
		  COALESCE((array_agg(COALESCE(NULLIF(app_locale, ''), NULLIF(device_locale, ''))
		    ORDER BY last_seen_at DESC NULLS LAST, install_id)
		    FILTER (WHERE COALESCE(NULLIF(app_locale, ''), NULLIF(device_locale, '')) IS NOT NULL))[1], ''),
		  COALESCE((array_agg(self_name ORDER BY last_seen_at DESC NULLS LAST, install_id)
		    FILTER (WHERE NULLIF(self_name, '') IS NOT NULL))[1], ''),
		  COALESCE((array_agg(self_phone ORDER BY last_seen_at DESC NULLS LAST, install_id)
		    FILTER (WHERE NULLIF(self_phone, '') IS NOT NULL))[1], ''),
		  COALESCE((array_agg(shop_name ORDER BY last_seen_at DESC NULLS LAST, install_id)
		    FILTER (WHERE NULLIF(shop_name, '') IS NOT NULL))[1], '')
		FROM report_installs
		WHERE resolved_account_id IS NOT NULL
		GROUP BY resolved_account_id
	`)
	if err != nil {
		return err
	}
	for lrows.Next() {
		var acct, platform, ver, source, locale, selfName, selfPhone, shopName string
		if err := lrows.Scan(&acct, &platform, &ver, &source, &locale, &selfName, &selfPhone, &shopName); err != nil {
			lrows.Close()
			return err
		}
		if u := byID[acct]; u != nil {
			u.Platform = platform
			u.AppVersion = ver
			u.Source = source
			if u.Locale == "" {
				u.Locale = locale
			}
			if u.LedgerName == "" {
				u.LedgerName = selfName
			}
			if u.LedgerPhone == "" {
				u.LedgerPhone = selfPhone
			}
			// Installs are the only shop_name source (snapshots don't carry it).
			u.ShopName = shopName
		}
	}
	lrows.Close()
	if err := lrows.Err(); err != nil {
		return err
	}
	// Native onboarding stays latched as before. Browser onboarding is resolved
	// below from own profile/book evidence and proven past completion history.
	arows, err := tx.Query(ctx, userReportInstalls+`
		SELECT resolved_account_id::text, COUNT(*) FILTER (WHERE NOT is_web_session),
		       MIN(installed_at), MIN(first_seen_at), MAX(last_activity_at), bool_or(has_onboarded AND NOT is_web_session),
		       COALESCE(array_agg(DISTINCT reported_platform ORDER BY reported_platform)
		         FILTER (WHERE reported_platform IN ('ios', 'android', 'web')), ARRAY[]::text[]),
		       COUNT(*) FILTER (WHERE is_web_session)
		FROM report_installs
		WHERE resolved_account_id IS NOT NULL
		GROUP BY resolved_account_id
	`)
	if err != nil {
		return err
	}
	for arows.Next() {
		var acct string
		var cnt int64
		var firstInstall, firstSeen, lastActivity *time.Time
		var onboarded bool
		var platforms []string
		var webSessions int
		if err := arows.Scan(&acct, &cnt, &firstInstall, &firstSeen, &lastActivity, &onboarded, &platforms, &webSessions); err != nil {
			arows.Close()
			return err
		}
		if u := byID[acct]; u != nil {
			u.InstallCount = int(cnt)
			u.Platforms = platforms
			u.WebSessionCount = webSessions
			u.HasOnboarded = onboarded
			if firstInstall != nil {
				u.InstalledAt = firstInstall.UTC().Format(time.RFC3339)
			}
			if firstSeen != nil {
				u.FirstSeen = firstSeen.UTC().Format(time.RFC3339)
			}
			if lastActivity != nil {
				u.LastActivityAt = lastActivity.UTC().Format(time.RFC3339)
			}
		}
	}
	arows.Close()
	if err := arows.Err(); err != nil {
		return err
	}
	return nil
}

// fetchAnonymousInstalls returns installs with no explicit account binding and
// no unique active credential binding. Carries telemetry PLUS the shopkeeper's own
// self profile (self_name/self_phone/shop_name, reported on every check-in
// regardless of sign-in — migration 028) so the operator can identify and
// reach offline-mode users. Never customer ledger data. These rows can't be
// operator-filtered (no account, and installs don't store an IP), so a few of
// the operator's own pre-sign-in test installs may appear here.
func (s *Service) fetchAnonymousInstalls(ctx context.Context, tx pgx.Tx) ([]InstallRow, error) {
	out := []InstallRow{}
	rows, err := tx.Query(ctx, userReportInstalls+`
		SELECT install_id::text, reported_platform, COALESCE(app_version, ''),
		       COALESCE(NULLIF(app_locale, ''), COALESCE(device_locale, '')),
		       installed_at, first_seen_at, last_seen_at, last_activity_at,
		       has_onboarded, COALESCE(source, ''), COALESCE(attribution_method, ''),
		       usage_entries_created, usage_customers_added, usage_shares_sent,
		       check_in_count,
		       COALESCE(self_name, ''), COALESCE(self_phone, ''), COALESCE(shop_name, '')
		FROM report_installs
		WHERE resolved_account_id IS NULL AND NOT is_web_session
		ORDER BY last_seen_at DESC NULLS LAST
	`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r InstallRow
		var installedAt, lastActivity *time.Time
		var firstSeen, lastSeen time.Time
		if err := rows.Scan(&r.InstallID, &r.Platform, &r.AppVersion, &r.Locale,
			&installedAt, &firstSeen, &lastSeen, &lastActivity,
			&r.HasOnboarded, &r.Source, &r.Attribution,
			&r.UsageEntries, &r.UsageCustomers, &r.UsageShares, &r.CheckInCount,
			&r.SelfName, &r.SelfPhone, &r.ShopName); err != nil {
			return out, err
		}
		r.FirstSeen = firstSeen.UTC().Format(time.RFC3339)
		r.LastSeen = lastSeen.UTC().Format(time.RFC3339)
		if installedAt != nil {
			r.InstalledAt = installedAt.UTC().Format(time.RFC3339)
		}
		if lastActivity != nil {
			r.LastActivityAt = lastActivity.UTC().Format(time.RFC3339)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// userExclusion is why the install metrics leave one device out.
type userExclusion struct{ by, reason string }

// userExclusions is the test data the Users page shows: accounts excluded by
// hand (id → reason) and every install the reports leave out.
type userExclusions struct {
	accounts map[string]string
	installs map[string]userExclusion
}

// readUserExclusions evaluates reportExclusionCTEs in the report's snapshot,
// so the Users page marks exactly the devices the Overview, weekly growth and
// cohorts leave out. A device excluded by hand reads "install" whatever else
// links it; otherwise "operator" when any of its links is an operator
// account, else "account".
func (s *Service) readUserExclusions(ctx context.Context, tx pgx.Tx) (userExclusions, error) {
	out := userExclusions{accounts: map[string]string{}, installs: map[string]userExclusion{}}
	arows, err := tx.Query(ctx, `SELECT id, reason FROM outreach_exclusions WHERE kind = 'account'`)
	if err != nil {
		return out, err
	}
	for arows.Next() {
		var id, reason string
		if err := arows.Scan(&id, &reason); err != nil {
			arows.Close()
			return out, err
		}
		out.accounts[id] = reason
	}
	arows.Close()
	if err := arows.Err(); err != nil {
		return out, err
	}
	rows, err := tx.Query(ctx, `
		WITH `+reportExclusionCTEs+`
		SELECT e.install_id::text, x.id IS NOT NULL, COALESCE(x.reason, ''),
		       COALESCE(i.account_id::text = ANY($1::text[]), FALSE)
		        OR COALESCE(i.deletion_account_id::text = ANY($1::text[]), FALSE)
		        OR EXISTS (
		          SELECT 1 FROM auth_credentials c
		          WHERE c.install_id = i.install_id AND c.account_id::text = ANY($1::text[])
		        )
		FROM report_excluded_installs e
		JOIN installs i ON i.install_id = e.install_id
		LEFT JOIN outreach_exclusions x ON x.kind = 'install' AND x.id = e.install_id::text
	`, s.operatorAccountIDs)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, reason string
		var byHand, byOperator bool
		if err := rows.Scan(&id, &byHand, &reason, &byOperator); err != nil {
			return out, err
		}
		switch {
		case byHand:
			out.installs[id] = userExclusion{by: "install", reason: reason}
		case byOperator:
			out.installs[id] = userExclusion{by: "operator"}
		default:
			out.installs[id] = userExclusion{by: "account"}
		}
	}
	return out, rows.Err()
}

// applyAccountExclusions marks the accounts excluded by hand and counts each
// account's devices the install metrics leave out, through the same
// report_installs resolution that counted InstallCount.
func (s *Service) applyAccountExclusions(ctx context.Context, tx pgx.Tx, byID map[string]*UserRow, excluded userExclusions) error {
	for id, u := range byID {
		if reason, ok := excluded.accounts[id]; ok {
			u.Excluded, u.ExclusionReason = true, reason
		}
	}
	if len(excluded.installs) == 0 || len(byID) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, userReportInstalls+`
		SELECT resolved_account_id::text, install_id::text
		FROM report_installs
		WHERE resolved_account_id IS NOT NULL AND NOT is_web_session
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var account, install string
		if err := rows.Scan(&account, &install); err != nil {
			return err
		}
		if u := byID[account]; u != nil {
			if _, ok := excluded.installs[install]; ok {
				u.ExcludedInstalls++
			}
		}
	}
	return rows.Err()
}

// enrichLedgerIdentity reads the latest snapshot per vault and, for its
// self user, fills the owning account's ledger name + phone. Best-effort.
func (s *Service) enrichLedgerIdentity(ctx context.Context, tx pgx.Tx, byID map[string]*UserRow) error {
	if len(byID) == 0 {
		return nil
	}
	// Select the latest version first, even if it no longer contains users.
	// Only the shopkeeper's own profile leaves the database: a snapshot also
	// lists every customer, and reading those was most of this report's time.
	rows, err := tx.Query(ctx, `
		SELECT (
			SELECT jsonb_agg(own) FROM jsonb_array_elements(
				CASE WHEN jsonb_typeof(snapshot->'users') = 'array' THEN snapshot->'users' ELSE '[]'::jsonb END
			) own WHERE own->>'is_local_self' = '1'
		)
		FROM (
			SELECT DISTINCT ON (vault_id) vault_id, snapshot
			FROM vault_snapshots
			ORDER BY vault_id, up_to_server_seq DESC
		) latest
		ORDER BY vault_id
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		var users []snapshotUser
		if json.Unmarshal(raw, &users) != nil {
			continue
		}
		for _, su := range users {
			if su.IsLocalSelf != 1 || su.AccountID == nil {
				continue
			}
			if u := byID[*su.AccountID]; u != nil {
				// Snapshot is the authoritative backed-up identity — override the
				// per-install self fallback when the snapshot actually carries a
				// value (empty snapshot fields never clobber a good fallback).
				if su.DisplayName != "" {
					u.LedgerName = su.DisplayName
				}
				if su.PhoneE164 != nil && *su.PhoneE164 != "" {
					u.LedgerPhone = *su.PhoneE164
				}
			}
		}
	}
	return rows.Err()
}
