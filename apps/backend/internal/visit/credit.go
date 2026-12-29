package visit

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Install is what one check-in knows about where the app came from.
type Install struct {
	ID          string
	Platform    string
	IP          string
	InstalledAt *time.Time
	// Read from Google Play by the app: the kind of link, and its name.
	PlaySource string
	PlayLink   string
}

// CreditPlay records what Google Play said about a new Android installation.
// Play may be unavailable on the first launch, so a report is accepted during
// the first day. An app that only knows the kind of link is credited to the
// general link of that kind until CreditNetwork finds the one it was. A name that
// nobody saved is kept like the tag of its visits, and saving it as a link
// brings both along (admin.CreateLinks).
func CreditPlay(ctx context.Context, tx pgx.Tx, in Install) error {
	link, source := strings.ToLower(in.PlayLink), in.PlaySource
	if !LinkKey.MatchString(link) {
		link = ""
	}
	if !slices.Contains(AppSources(), source) {
		source = ""
	}
	if in.Platform != "android" || in.InstalledAt == nil || (link == "" && source == "") {
		return nil
	}
	_, err := tx.Exec(ctx, `
		WITH named AS (
			SELECT id, key FROM links WHERE key = COALESCE(NULLIF($2, ''), $3)
		), evidence AS (
			SELECT CASE WHEN named.id IS NOT NULL THEN COALESCE(NULLIF($3, ''), named.key)
			            WHEN $3 <> '' THEN COALESCE(NULLIF($2, ''), $3) END AS source, named.id AS link_id
			FROM (SELECT 1) one LEFT JOIN named ON TRUE
		)
		UPDATE installs i SET
			source = e.source, attribution_method = 'play_referrer',
			link_id = e.link_id, link_method = CASE WHEN e.link_id IS NOT NULL THEN 'play_referrer' END
		FROM evidence e
		WHERE i.install_id = $1 AND i.platform = 'android' AND e.source IS NOT NULL
		  AND i.attribution_method IS DISTINCT FROM 'play_referrer'
		  AND i.first_seen_at >= NOW() - INTERVAL '24 hours'
		  AND i.installed_at >= NOW() - INTERVAL '24 hours'
		  AND $4::timestamptz >= NOW() - INTERVAL '24 hours'
	`, in.ID, link, source, in.InstalledAt)
	return err
}

// CreditNetwork finds the visitor who came from the same address shortly before
// a new installation. Whole cities share an address on Afghan mobile networks,
// so it only answers what nothing else can.
//
// Every Kaata link tells Google Play that it is one. An Android phone for which
// Play names no link did not come through one, however busy its network is. When
// Play names only the kind of link, the visit says which one it was. An iPhone
// brings no evidence at all, so there the visit is the whole answer: within the
// hour, or three hours after going on to the store.
//
// What one visitor did can bring one installation, never two.
func CreditNetwork(ctx context.Context, tx pgx.Tx, in Install) error {
	if in.IP == "" {
		return nil
	}
	_, err := tx.Exec(ctx, `
		WITH open AS (
			SELECT i.platform, i.source, i.first_seen_at, i.source IS NOT NULL AS named
			FROM installs i LEFT JOIN links own ON own.id = i.link_id
			WHERE i.install_id = $1 AND i.first_seen_at > NOW() - INTERVAL '24 hours'
			  AND CASE WHEN i.platform = 'android'
			           THEN i.attribution_method = 'play_referrer' AND i.source = ANY($3::text[])
			                AND (own.id IS NULL OR own.key = i.source)
			           ELSE i.source IS NULL END
		), found AS (
			SELECT v.id, v.source, v.link_id, v.user_agent
			FROM open JOIN web_visits v ON v.ip = $2
			LEFT JOIN links ON links.id = v.link_id
			WHERE v.claimed_by_install_id IS NULL AND v.source IS NOT NULL
			  AND (v.skip IS NULL OR v.skip = 'repeat')
			  AND v.visited_at <= open.first_seen_at + INTERVAL '5 minutes'
			  AND v.visited_at > open.first_seen_at - CASE
			        WHEN open.named THEN INTERVAL '24 hours'
			        WHEN `+WentToStore("v")+` THEN INTERVAL '3 hours'
			        ELSE INTERVAL '1 hour' END
			  AND (v.os IS NULL OR v.os NOT IN ('android', 'ios') OR v.os = open.platform)
			  AND (NOT open.named OR (v.source <> open.source AND CASE
			        WHEN links.channel = 'facebook_ads' THEN 'facebook_ads'
			        WHEN links.channel = 'bill' THEN 'bill_share'
			        WHEN v.source = ANY($3::text[]) THEN v.source
			        ELSE 'organic_posts' END = open.source))
			ORDER BY (v.os = open.platform) IS TRUE DESC, v.visited_at DESC, v.id DESC
			LIMIT 1
		), claimed AS (
			UPDATE web_visits v SET claimed_by_install_id = $1
			FROM found f
			WHERE v.claimed_by_install_id IS NULL AND (v.id = f.id OR (
			  v.ip = $2 AND v.source = f.source AND v.user_agent IS NOT DISTINCT FROM f.user_agent
			  AND v.visited_at > NOW() - INTERVAL '24 hours'))
			RETURNING v.id
		)
		UPDATE installs i SET
			source = CASE WHEN f.link_id IS NULL THEN f.source ELSE COALESCE(i.source, f.source) END,
			attribution_method = CASE WHEN f.link_id IS NULL THEN 'ip_match' ELSE COALESCE(i.attribution_method, 'ip_match') END,
			link_id = f.link_id,
			link_method = CASE WHEN f.link_id IS NOT NULL THEN 'ip_match' END
		FROM found f
		WHERE i.install_id = $1 AND EXISTS (SELECT 1 FROM claimed WHERE claimed.id = f.id)
	`, in.ID, in.IP, AppSources())
	return err
}

// ClaimAccount keeps the link that brought an account opened in a browser. The
// first answer stands, and only for an account opened within the last day: a
// customer of two years who taps a new post is not a new customer.
func (s *Service) ClaimAccount(ctx context.Context, accountID, source string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO account_sources (account_id, source, link_id)
		SELECT a.id, $2, (SELECT id FROM links WHERE key = lower($2))
		FROM accounts a WHERE a.id = $1::uuid AND a.created_at > NOW() - INTERVAL '1 day'
		ON CONFLICT (account_id) DO NOTHING
	`, accountID, source)
	return err
}
