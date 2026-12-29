package checkin

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/testutil"
)

// credit is what one installation ended up with.
type credit struct{ source, method, link, linkMethod string }

func creditOf(t *testing.T, pool *pgxpool.Pool, install string) credit {
	t.Helper()
	var got credit
	if err := pool.QueryRow(t.Context(), `
		SELECT COALESCE(i.source,''), COALESCE(i.attribution_method,''), COALESCE(l.key,''), COALESCE(i.link_method,'')
		FROM installs i LEFT JOIN links l ON l.id = i.link_id WHERE i.install_id = $1`, install).
		Scan(&got.source, &got.method, &got.link, &got.linkMethod); err != nil {
		t.Fatal(err)
	}
	return got
}

func TestPlayNamesTheKindOfLinkAndTheNetworkNamesTheLink(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	svc := NewService(pool, "", nil)
	if _, err := pool.Exec(ctx, `
		INSERT INTO links (key, title, channel, target) VALUES
		  ('eid-fb', 'Eid', 'facebook', 'download'), ('eid-ads', 'Eid', 'facebook_ads', 'download'), ('flyer', 'Flyer', 'flyer', 'download');
		INSERT INTO web_visits (kind, source, ip, os, user_agent, skip, link_id, visited_at)
		SELECT v.kind, v.source, v.ip, v.os, v.agent, v.skip, l.id, NOW() - v.ago
		FROM (VALUES
		  ('click', 'eid-fb', '192.0.2.1', 'android', 'A', NULL, INTERVAL '20 hours'),
		  ('visit', 'eid-fb', '192.0.2.1', 'android', 'A', NULL, INTERVAL '20 hours'),
		  ('click', 'eid-ads', '192.0.2.1', 'android', 'B', NULL, INTERVAL '5 minutes'),
		  ('click', 'eid-fb', '192.0.2.1', 'ios', 'C', NULL, INTERVAL '4 minutes'),
		  ('click', 'flyer', '192.0.2.2', 'android', 'D', NULL, INTERVAL '5 minutes'),
		  ('click', 'unsaved', '192.0.2.3', 'android', 'E', NULL, INTERVAL '5 minutes'),
		  ('click', 'eid-fb', '192.0.2.4', 'ios', 'F', 'bot', INTERVAL '5 minutes'),
		  ('click', 'eid-fb', '192.0.2.4', 'ios', 'G', 'own', INTERVAL '5 minutes'),
		  ('click', 'eid-fb', '192.0.2.4', 'ios', 'H', NULL, INTERVAL '61 minutes'),
		  ('store_click', 'eid-fb', '192.0.2.5', 'ios', 'I', NULL, INTERVAL '2 hours'),
		  ('visit', 'facebook_ads', '192.0.2.6', 'ios', 'J', NULL, INTERVAL '2 minutes'),
		  ('click', 'flyer', '192.0.2.7', 'windows', 'K', NULL, INTERVAL '2 minutes'),
		  ('click', 'eid-fb', '192.0.2.7', 'ios', 'L', 'repeat', INTERVAL '9 minutes')
		) v(kind, source, ip, os, agent, skip, ago) LEFT JOIN links l ON l.key = v.source`); err != nil {
		t.Fatal(err)
	}
	fresh := time.Now().Add(-time.Minute).UnixMilli()
	for _, tc := range []struct {
		name, platform, address, play, link string
		want                                credit
	}{
		// The newest click on this address was an advertisement on Android and a post on an iPhone.
		{"an android post, found a day later", "android", "192.0.2.1", "organic_posts", "", credit{"organic_posts", "play_referrer", "eid-fb", "ip_match"}},
		{"the same visitor brings no second phone", "android", "192.0.2.1", "organic_posts", "", credit{"organic_posts", "play_referrer", "organic_posts", "play_referrer"}},
		{"an android without a word from Play", "android", "192.0.2.1", "", "", credit{}},
		{"an android ad", "android", "192.0.2.1", "facebook_ads", "", credit{"facebook_ads", "play_referrer", "eid-ads", "ip_match"}},
		{"an iphone on the same address", "ios", "192.0.2.1", "", "", credit{"eid-fb", "ip_match", "eid-fb", "ip_match"}},
		{"a flyer is a link too", "android", "192.0.2.2", "organic_posts", "", credit{"organic_posts", "play_referrer", "flyer", "ip_match"}},
		{"a tag nobody saved", "android", "192.0.2.3", "organic_posts", "", credit{"unsaved", "ip_match", "", ""}},
		{"robots, his own phone and an old visit", "ios", "192.0.2.4", "", "", credit{}},
		{"the store button counts for longer", "ios", "192.0.2.5", "", "", credit{"eid-fb", "ip_match", "eid-fb", "ip_match"}},
		{"an iphone from an advertisement", "ios", "192.0.2.6", "", "", credit{"facebook_ads", "ip_match", "facebook_ads", "ip_match"}},
		{"a phone before a computer", "ios", "192.0.2.7", "", "", credit{"eid-fb", "ip_match", "eid-fb", "ip_match"}},
		{"then the computer", "ios", "192.0.2.7", "", "", credit{"flyer", "ip_match", "flyer", "ip_match"}},
		{"a newer app names the link", "android", "192.0.2.9", "organic_posts", "Eid-FB", credit{"organic_posts", "play_referrer", "eid-fb", "play_referrer"}},
		// The network of the visit says nothing here, and Play's word is enough.
		{"an ad whose name nobody saved", "android", "192.0.2.9", "organic_posts", "FB-sewing", credit{"fb-sewing", "play_referrer", "", ""}},
		{"a name without its kind", "android", "192.0.2.9", "", "fb-sewing", credit{}},
		{"an invented word", "android", "192.0.2.9", "anything", "", credit{}},
		{"an iphone cannot speak for Play", "ios", "192.0.2.9", "bill_share", "eid-fb", credit{}},
	} {
		install := uuid.NewString()
		if _, err := svc.Handle(ctx, Request{InstallID: install, AppVersion: "3.0.0", Platform: tc.platform, InstalledAtUnixMS: &fresh,
			InstallReferrerSource: tc.play, InstallReferrerLink: tc.link}, tc.address); err != nil {
			t.Fatal(err)
		}
		if got := creditOf(t, pool, install); got != tc.want {
			t.Errorf("%s = %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

func TestOnlyANewInstallationIsCredited(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	svc := NewService(pool, "", nil)
	const ip = "192.0.2.20"
	visitor := func() {
		t.Helper()
		if _, err := pool.Exec(ctx, `INSERT INTO web_visits (kind, source, ip, os) VALUES ('store_click', 'qr_test', $1, 'ios')`, ip); err != nil {
			t.Fatal(err)
		}
	}
	now, old := time.Now().UnixMilli(), time.Now().Add(-48*time.Hour).UnixMilli()
	check := func(in Request, want credit) {
		t.Helper()
		in.AppVersion = "3.0.0"
		if _, err := svc.Handle(ctx, in, ip); err != nil {
			t.Fatal(err)
		}
		if got := creditOf(t, pool, in.InstallID); got != want {
			t.Fatalf("credit = %+v, want %+v", got, want)
		}
	}
	// Play answered on the second launch. Its first answer stands.
	late := Request{InstallID: uuid.NewString(), Platform: "android", InstalledAtUnixMS: &now}
	check(late, credit{})
	late.InstallReferrerSource = "bill_share"
	bill := credit{"bill_share", "play_referrer", "bill_share", "play_referrer"}
	check(late, bill)
	late.InstallReferrerSource = "facebook_ads"
	check(late, bill)
	// An app installed long ago, now updated to a version that asks Play.
	upgraded := Request{InstallID: uuid.NewString(), Platform: "android", InstalledAtUnixMS: &old, InstallReferrerSource: "bill_share"}
	check(upgraded, credit{})
	upgraded.InstalledAtUnixMS = &now
	check(upgraded, credit{})
	// Somebody who has used Kaata for days taps a post on his iPhone.
	known := Request{InstallID: uuid.NewString(), Platform: "ios", InstalledAtUnixMS: &old}
	check(known, credit{})
	if _, err := pool.Exec(ctx, `UPDATE installs SET first_seen_at = NOW() - INTERVAL '2 days' WHERE install_id = $1`, known.InstallID); err != nil {
		t.Fatal(err)
	}
	visitor()
	check(known, credit{})
	check(Request{InstallID: uuid.NewString(), Platform: "ios", InstalledAtUnixMS: &now}, credit{"qr_test", "ip_match", "", ""})
}
