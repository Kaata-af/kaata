package checkin

import (
	"context"
	"regexp"
	"time"
)

var mobileVersion = regexp.MustCompile(`^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$`)

// The store builds through 3.1.1 and the first 3.2.0 testing builds keep
// cached Home notices when the server returns null. Only those clients need
// explicit withdrawals. Do not send them to web or unknown future clients.
func usesLegacyNotices(req Request) bool {
	return (req.Platform == "android" || req.Platform == "ios") &&
		mobileVersion.MatchString(req.AppVersion) && cmpSemver(req.AppVersion, "3.2.0") <= 0
}

func withdrawCachedUpdate(req Request, resp *Response) {
	if resp.Update != nil || resp.ForceUpdate || !usesLegacyNotices(req) {
		return
	}
	// app-meta-context writes update.version unconditionally for an object
	// and only renders a truthy version. Clearing it also works offline on
	// subsequent launches and cannot become a stale offer on the next upgrade.
	resp.Update = &UpdateInfo{}
	resp.LatestVersion = req.AppVersion
}

// Android can restore the SQLite ledger without its SecureStore session.
// On these builds Home then suppresses both sync and the sponsor request.
// Offer directions through the existing dismissible Home notice. Never
// infer an authenticated identity or issue a session from these signals.
func (s *Service) signInNotice(ctx context.Context, req Request, hasAuthorization bool) *Announcement {
	if !usesLegacyNotices(req) || cmpSemver(req.AppVersion, "2.2.2") < 0 {
		return nil
	}
	if ActorAccountIDFromContext(ctx) != "" {
		// A null announcement would leave the hint cached after sign-in.
		// An empty title and body remove it, even on the next offline launch.
		return &Announcement{}
	}
	if hasAuthorization || req.HasOnboarded == nil || !*req.HasOnboarded {
		return nil
	}
	hash, kind := validatedDeviceEstimate(req.Platform, req.DeviceIDHash, req.DeviceIDKind)
	if hash == nil {
		return nil
	}

	// Check the previously pinned phone BEFORE the check-in upsert. Skip
	// local-only installs, explicit sign-outs, retired accounts and requests
	// racing a fresh sign-in. This optional lookup cannot fail the check-in.
	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	var missing bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM installs i
			JOIN accounts a ON a.id=i.account_id
			JOIN auth_credentials c ON c.install_id=i.install_id AND c.account_id=i.account_id
			WHERE i.install_id=$1::uuid AND i.platform=$2 AND i.has_onboarded
			  AND i.device_id_hash=$3 AND i.device_id_kind=$4
			  AND i.account_deleted_at IS NULL AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
			  AND c.revoked_at IS NULL AND c.last_used_at < now() - interval '5 minutes'
		)`, req.InstallID, req.Platform, *hash, *kind).Scan(&missing)
	if err != nil {
		return nil
	}
	if !missing {
		// A later explicit sign-out or revocation also retires a cached hint.
		return &Announcement{}
	}

	// One stable ID outside the positive announcement sequence lets the
	// phone remember dismissal. No links, names or account details.
	notice := &Announcement{ID: -1}
	switch req.AppLocale {
	case "fa":
		notice.Title = "همگام‌سازی متوقف است"
		notice.Body = "در پروفایل، دوباره وارد همان حساب شوید. برنامه را حذف نکنید."
	case "ps":
		notice.Title = "همغږي درېدلې ده"
		notice.Body = "په پروفایل کې بیا هماغه حساب ته ننوځئ. اپلېکېشن مه ړنګوئ."
	default:
		notice.Title = "Sync paused"
		notice.Body = "Open Profile and sign in with the same account. Keep the app installed."
	}
	return notice
}
