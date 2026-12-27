package checkin

import (
	"context"
	"errors"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/sponsors"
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

type phoneNoticeState int

const (
	leaveNotice phoneNoticeState = iota
	clearNotice
	signedOut
	missingSession
)

// These releases suppress the image request only on a previously linked
// phone. Ninja already uses the guest endpoint. New builds do that for both.
func skipsGuestBanner(req Request) bool {
	switch req.AppVersion {
	case "3.0.0", "3.0.1", "3.1.0", "3.1.1":
		return req.Platform == "android" || req.Platform == "ios"
	}
	return false
}

// Read the previous binding before the check-in upsert. This signal never
// authenticates a user, restores a session, or grants access to account ads.
func (s *Service) noticeState(ctx context.Context, req Request, hasAuthorization bool) phoneNoticeState {
	if !usesLegacyNotices(req) || cmpSemver(req.AppVersion, "2.2.2") < 0 {
		return leaveNotice
	}
	if ActorAccountIDFromContext(ctx) != "" {
		return clearNotice
	}
	if req.HasOnboarded == nil || !*req.HasOnboarded || (hasAuthorization && !skipsGuestBanner(req)) {
		return leaveNotice
	}
	hash, kind := validatedDeviceEstimate(req.Platform, req.DeviceIDHash, req.DeviceIDKind)
	if hash == nil {
		return leaveNotice
	}

	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	var credential, recent, live bool
	err := s.pool.QueryRow(ctx, `
		SELECT count(c.install_id)>0,
		       COALESCE(bool_or(c.last_used_at >= now() - interval '5 minutes'),false),
		       COALESCE(bool_or(c.expires_at > now()),false)
		FROM installs i
		JOIN accounts a ON a.id=i.account_id
		LEFT JOIN auth_credentials c ON c.install_id=i.install_id AND c.account_id=i.account_id
		                            AND c.revoked_at IS NULL
		WHERE i.install_id=$1::uuid AND i.platform=$2 AND i.has_onboarded
		  AND i.device_id_hash=$3 AND i.device_id_kind=$4
		  AND i.account_deleted_at IS NULL AND a.disabled_at IS NULL AND a.pending_delete_at IS NULL
		GROUP BY i.install_id`, req.InstallID, req.Platform, *hash, *kind).Scan(&credential, &recent, &live)
	switch {
	case errors.Is(err, pgx.ErrNoRows), recent:
		// Includes never-linked Ninja installs and sign-ins still in flight.
		return clearNotice
	case err != nil, hasAuthorization && live:
		// A transient session check failure must not become a sign-out.
		return leaveNotice
	case !credential:
		// An explicit sign-out removes the credential. No sync warning.
		return signedOut
	default:
		return missingSession
	}
}

// 3.x caches a button independently of the notice and only replaces it
// when BOTH strings are non-empty. Never carry WhatsApp over to another
// message, even after sign-in or an upgrade to the first 3.2 test builds.
func replaceLegacyButton(req Request, a *Announcement) {
	if a == nil || !usesLegacyNotices(req) || cmpSemver(req.AppVersion, "3.0.0") < 0 {
		return
	}
	if a.CTAURL == nil || *a.CTAURL == "" {
		link, label := "https://kaata.af", "Kaata"
		a.CTAURL, a.CTALabel = &link, &label
	} else if a.CTALabel == nil || *a.CTALabel == "" {
		label := map[string]string{"fa": "باز کردن", "ps": "پرانیستل"}[req.AppLocale]
		if label == "" {
			label = "Open"
		}
		a.CTALabel = &label
	}
}

func (h *Handler) applyMobileNotice(ctx context.Context, req Request, resp *Response, state phoneNoticeState) {
	if state == clearNotice || state == signedOut {
		h.recoverySince.Remove(req.InstallID)
	}
	if resp.Announcement != nil {
		replaceLegacyButton(req, resp.Announcement)
		return
	}
	if state == leaveNotice || resp.ForceUpdate {
		return
	}
	// A null notice leaves the last message visible even offline. An empty
	// object withdraws it on sign-in, a pause, or a change of eligibility.
	resp.Announcement = &Announcement{}
	if state == clearNotice || resp.Update != nil {
		return
	}
	if state == missingSession {
		resp.Announcement = signInNotice(req)
		if !skipsGuestBanner(req) {
			return
		}
		// Give the recovery hint an uninterrupted hour before using the
		// single slot for the ad on a later check-in. No persisted tracking.
		// Eviction or restart errs on the side of showing recovery first.
		since, seen, _ := h.recoverySince.PeekOrAdd(req.InstallID, time.Now())
		if !seen || time.Since(since) < time.Hour {
			return
		}
	}
	if skipsGuestBanner(req) {
		if ad := h.svc.guestTextAd(ctx, req); ad != nil {
			resp.Announcement = ad
		}
	}
}

func signInNotice(req Request) *Announcement {
	// Stable IDs outside the announcement sequence preserve dismissal.
	notice := &Announcement{ID: -1}
	label := "Sign in"
	switch req.AppLocale {
	case "fa":
		label = "ورود"
		notice.Title = "همگام‌سازی متوقف است"
		notice.Body = "در پروفایل، دوباره وارد همان حساب شوید. برنامه را حذف نکنید."
	case "ps":
		label = "ننوتل"
		notice.Title = "همغږي درېدلې ده"
		notice.Body = "په پروفایل کې بیا هماغه حساب ته ننوځئ. اپلېکېشن مه ړنګوئ."
	default:
		notice.Title = "Sync paused"
		notice.Body = "Open Profile and sign in with the same account. Keep the app installed."
	}
	if skipsGuestBanner(req) || req.AppVersion == "3.2.0" {
		// Same provider picker as Profile. No credentials or account IDs.
		link := "kaata://sign-in"
		notice.CTAURL, notice.CTALabel = &link, &label
	}
	return notice
}

// This copy belongs only to the three published translations of this ad.
// A creative or destination change gets a different server-assigned ID.
var studyAds = map[string]struct{ trackingID, title, body string }{
	"en": {"f433903af2d1fa0bcf401f5438aaff4e4d911e6d4a1f069c736b3d762e793172",
		"Ad · Study in Türkiye", "Ask Kaka Malem about university admissions."},
	"fa": {"32d4cdfa9ab87dfc2d04c4225cc28ea140c2612e70c7e0cf6312c2a1755b45c5",
		"تبلیغ · تحصیل در ترکیه", "دربارهٔ پذیرش دانشگاه از کاکا معلم بپرسید."},
	"ps": {"23a548c413bdb3d41be3724f15a6e1fbf6401b56a63288d96e8aaabbeee2dd64",
		"اعلان · په ترکیه کې زده کړې", "په پوهنتون کې د شاملېدو په اړه له کاکا معلم څخه وپوښتئ."},
}

var whatsappLink = regexp.MustCompile(`^https://wa\.me/[0-9]+(\?[^\s]*)?$`)

func (s *Service) guestTextAd(ctx context.Context, req Request) *Announcement {
	ad, ok := studyAds[req.AppLocale]
	if !ok {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	link, err := sponsors.GuestBannerDestination(ctx, s.pool, req.InstallID, req.AppLocale, ad.trackingID)
	if err != nil || !whatsappLink.MatchString(link) {
		return nil
	}
	label := "WhatsApp"
	return &Announcement{ID: -2, Title: ad.title, Body: ad.body, CTALabel: &label, CTAURL: &link}
}
