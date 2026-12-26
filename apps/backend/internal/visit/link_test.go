package visit

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/testutil"
)

const (
	facebookAndroid = "Mozilla/5.0 (Linux; Android 14; SM-A155F Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/494.0.0.55.76;]"
	safariIPhone    = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1"
	chromeWindows   = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	facebookRobot   = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
)

func TestParseAgent(t *testing.T) {
	for _, tc := range []struct {
		name, agent, os, app string
		bot                  bool
	}{
		{"facebook on android", facebookAndroid, "android", "facebook", false},
		{"facebook on iphone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21G80 [FBAN/FBIOS;FBAV/490.0.0.50.106]", "ios", "facebook", false},
		{"messenger", strings.Replace(facebookAndroid, "FB4A", "Orca-Android", 1), "android", "messenger", false},
		{"instagram", "Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 361.0.0.46.88 Android", "android", "instagram", false},
		{"tiktok", "Mozilla/5.0 (Linux; Android 12; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 trill_2023700030 BytedanceWebview/d8a21c6", "android", "tiktok", false},
		{"samsung", "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36", "android", "samsung", false},
		{"safari", safariIPhone, "ios", "safari", false},
		{"computer", chromeWindows, "windows", "chrome", false},
		{"cubot is a phone", "Mozilla/5.0 (Linux; Android 13; CUBOT NOTE 40) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36", "android", "chrome", false},
		{"facebook's robot", facebookRobot, "other", "other", true},
		{"whatsapp's preview", "WhatsApp/2.24.10.81 A", "other", "whatsapp", true},
		{"telegram's robot", "TelegramBot (like TwitterBot)", "other", "telegram", true},
		{"google's robot", "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "android", "chrome", true},
		{"iphone message preview", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0", "mac", "safari", true},
		{"a tool", "curl/8.5.0", "other", "other", true},
		{"nothing", "", "", "", true},
	} {
		if got := ParseAgent(tc.agent); got != (Agent{OS: tc.os, App: tc.app, Bot: tc.bot}) {
			t.Errorf("%s = %+v", tc.name, got)
		}
	}
}

func saveLink(t *testing.T, pool *pgxpool.Pool, key, channel, target, value string) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `INSERT INTO links (key, title, channel, target, target_value) VALUES ($1, $1, $2, $3, $4)`,
		key, channel, target, value); err != nil {
		t.Fatal(err)
	}
}

// open taps a short link the way it arrives from the website's server.
func open(t *testing.T, h *Handler, path, agent, ip string, change ...func(*http.Request)) *url.URL {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, path, nil)
	r.Header.Set("User-Agent", agent)
	r.Header.Set("X-Kaata-Visitor-IP", ip)
	r.Header.Set("X-Kaata-Visitor-Country", "AF")
	r.Header.Set("Referer", "https://l.facebook.com/l.php?u=secret")
	for _, edit := range change {
		edit(r)
	}
	w := httptest.NewRecorder()
	h.Go(w, r)
	if w.Code != http.StatusFound || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("%s: status %d, cache %q", path, w.Code, w.Header().Get("Cache-Control"))
	}
	target, err := url.Parse(w.Header().Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	return target
}

type visitRow struct {
	Kind, Source, IP, Country, OS, App, Referrer, Detail, Skip, Click string
	Arrival, Linked, Scanned                                          bool
}

func lastVisit(t *testing.T, pool *pgxpool.Pool) visitRow {
	t.Helper()
	var r visitRow
	if err := pool.QueryRow(t.Context(), `
		SELECT kind, COALESCE(source,''), COALESCE(ip,''), COALESCE(country,''), COALESCE(os,''), COALESCE(app,''),
		       COALESCE(referrer,''), COALESCE(detail,''), COALESCE(skip,''), COALESCE(click_id::text,''),
		       arrival, link_id IS NOT NULL, scanned
		FROM web_visits ORDER BY id DESC LIMIT 1`).Scan(&r.Kind, &r.Source, &r.IP, &r.Country, &r.OS, &r.App,
		&r.Referrer, &r.Detail, &r.Skip, &r.Click, &r.Arrival, &r.Linked, &r.Scanned); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestShortLinkSendsEachPhoneToItsPlace(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, "https://kaata.af", "129143317"))
	saveLink(t, pool, "eid-fb", "facebook", "download", "")
	saveLink(t, pool, "eid-store", "facebook_ads", "store", "")
	saveLink(t, pool, "hawala-tt", "tiktok", "page", "/ps/hawala?x=1#prices")
	saveLink(t, pool, "chat", "flyer", "whatsapp", "https://wa.me/93781696644?text=Salaam")
	saveLink(t, pool, "video", "other", "url", "https://www.youtube.com/watch?v=abc")

	page := open(t, h, "/go/eid-fb", facebookAndroid, "192.0.2.1")
	query := page.Query()
	if page.Host != "kaata.af" || page.Path != "/download" || query.Get("s") != "eid-fb" || query.Has("via") {
		t.Fatalf("download page = %s", page)
	}
	got := lastVisit(t, pool)
	want := visitRow{Kind: "click", Source: "eid-fb", IP: "192.0.2.1", Country: "AF", OS: "android", App: "facebook",
		Referrer: "https://l.facebook.com", Click: query.Get("c"), Arrival: true, Linked: true}
	if got != want || got.Click == "" {
		t.Fatalf("recorded click = %+v, want %+v", got, want)
	}

	// The store itself: Google Play learns the link in the words today's app
	// reads, and in the words of the Play Console's own report.
	play := open(t, h, "/go/EID-store/", facebookAndroid, "192.0.2.2")
	referrer, err := url.ParseQuery(play.Query().Get("referrer"))
	if err != nil || play.Host != "play.google.com" || play.Query().Get("id") != "af.kaata.app" ||
		referrer.Get("kaata_source") != "facebook_ads" || referrer.Get("kaata_link") != "eid-store" || referrer.Get("utm_campaign") != "eid-store" {
		t.Fatalf("play = %s (%v)", play, err)
	}
	if row := lastVisit(t, pool); row.Detail != "play" {
		t.Fatalf("a click that opens the store must say so: %+v", row)
	}
	apple := open(t, h, "/go/eid-store", safariIPhone, "192.0.2.3")
	if apple.Host != "apps.apple.com" || apple.Query().Get("ct") != "eid-store" || apple.Query().Get("pt") != "129143317" {
		t.Fatalf("app store = %s", apple)
	}
	if computer := open(t, h, "/go/eid-store", chromeWindows, "192.0.2.4"); computer.Path != "/download" || computer.Query().Get("s") != "eid-store" || computer.Query().Get("via") != "facebook_ads" {
		t.Fatalf("a computer cannot install the app: %s", computer)
	}

	hawala := open(t, h, "/go/hawala-tt?q", facebookAndroid, "192.0.2.5")
	if hawala.Path != "/ps/hawala" || hawala.Query().Get("x") != "1" || hawala.Query().Get("s") != "hawala-tt" || hawala.Fragment != "prices" {
		t.Fatalf("page = %s", hawala)
	}
	if !lastVisit(t, pool).Scanned {
		t.Fatal("a scanned code must say so")
	}
	if chat := open(t, h, "/go/chat", safariIPhone, "192.0.2.6"); chat.String() != "https://wa.me/93781696644?text=Salaam" {
		t.Fatalf("chat = %s", chat)
	}
	if video := open(t, h, "/go/video", safariIPhone, "192.0.2.6"); video.String() != "https://www.youtube.com/watch?v=abc" {
		t.Fatalf("address = %s", video)
	}
}

func TestShortLinkNeverStopsAVisitor(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, "https://kaata.af", ""))
	saveLink(t, pool, "eid-fb", "facebook", "download", "")
	rows := func() (n int) {
		if err := pool.QueryRow(t.Context(), `SELECT COUNT(*) FROM web_visits`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// A name nobody saved opens the page, which reports the tag itself.
	if page := open(t, h, "/go/not-saved-yet", facebookAndroid, "192.0.2.1"); page.Path != "/download" || page.Query().Get("s") != "not-saved-yet" || page.Query().Has("c") {
		t.Fatalf("unsaved name = %s", page)
	}
	// A chat took the full stop of the sentence into the link.
	if page := open(t, h, "/go/eid-fb.", facebookAndroid, "192.0.2.1"); page.Query().Get("s") != "eid-fb" {
		t.Fatalf("trailing full stop = %s", page)
	}
	if before := rows(); before != 1 {
		t.Fatalf("%d rows, want only the known link's click", before)
	}
	for _, path := range []string{"/go/", "/go/..%2f..%2fetc", "/go/کاتا", "/go/" + strings.Repeat("a", 65)} {
		if page := open(t, h, path, facebookAndroid, "192.0.2.1"); page.String() != "https://kaata.af/" {
			t.Fatalf("%s = %s", path, page)
		}
	}
	w := httptest.NewRecorder()
	head := httptest.NewRequest(http.MethodHead, "/go/eid-fb", nil)
	head.Header.Set("User-Agent", facebookAndroid)
	h.Go(w, head)
	if w.Code != http.StatusFound || rows() != 1 {
		t.Fatal("a HEAD request is a check, not a click")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	w = httptest.NewRecorder()
	h.Go(w, httptest.NewRequest(http.MethodGet, "/go/eid-fb", nil).WithContext(ctx))
	if location := w.Header().Get("Location"); w.Code != http.StatusFound || location != "https://kaata.af/download?s=eid-fb" {
		t.Fatalf("a database failure stopped the visitor: %d %s", w.Code, location)
	}
}

// Every tap is on record. One that does not count says why, because "I tapped
// my link and nothing happened" was reported twice.
func TestEveryClickSaysWhetherItCounts(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, "https://kaata.af", ""))
	saveLink(t, pool, "eid-fb", "facebook", "download", "")
	saveLink(t, pool, "eid-tt", "tiktok", "download", "")
	own := func(r *http.Request) { r.AddCookie(&http.Cookie{Name: "kaata_own", Value: "1"}) }
	prefetch := func(r *http.Request) { r.Header.Set("Sec-Purpose", "prefetch;prerender") }

	for _, step := range []struct {
		name, path, agent, ip, skip string
		change                      []func(*http.Request)
	}{
		{"the first tap", "/go/eid-fb", facebookAndroid, "192.0.2.1", "", nil},
		{"the same person again", "/go/eid-fb", facebookAndroid, "192.0.2.1", "repeat", nil},
		{"the same person on another link", "/go/eid-tt", facebookAndroid, "192.0.2.1", "", nil},
		{"another phone behind the same address", "/go/eid-fb", safariIPhone, "192.0.2.1", "", nil},
		{"another address", "/go/eid-fb", facebookAndroid, "192.0.2.9", "", nil},
		{"facebook drawing the preview", "/go/eid-fb", facebookRobot, "192.0.2.7", "bot", nil},
		{"a page loaded in advance", "/go/eid-fb", chromeWindows, "192.0.2.8", "bot", []func(*http.Request){prefetch}},
		{"his own device", "/go/eid-fb", chromeWindows, "192.0.2.8", "own", []func(*http.Request){own}},
	} {
		target := open(t, h, step.path, step.agent, step.ip, step.change...)
		if row := lastVisit(t, pool); row.Skip != step.skip || !row.Arrival {
			t.Errorf("%s = %+v, want skip %q", step.name, row, step.skip)
		}
		if target.Query().Has("c") == (step.skip == "bot") {
			t.Errorf("%s: a robot has no click to follow: %s", step.name, target)
		}
	}
	// An hour later the same person counts again.
	if _, err := pool.Exec(t.Context(), `UPDATE web_visits SET visited_at = visited_at - INTERVAL '61 minutes'`); err != nil {
		t.Fatal(err)
	}
	open(t, h, "/go/eid-fb", facebookAndroid, "192.0.2.1")
	if row := lastVisit(t, pool); row.Skip != "" {
		t.Fatalf("an hour later = %+v", row)
	}
}

// The page a click opens reports itself too. That is one person, not two.
func TestPageAfterAClickIsNotASecondArrival(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	h := NewHandler(NewService(pool, "https://kaata.af", ""))
	saveLink(t, pool, "eid-fb", "facebook", "download", "")
	report := func(body, agent, ip string) visitRow {
		t.Helper()
		r := httptest.NewRequest(http.MethodPost, "/v1/visit", strings.NewReader(body))
		r.Header.Set("User-Agent", agent)
		r.Header.Set("CF-IPCountry", "AF")
		r.Header.Set("X-Forwarded-For", ip)
		w := httptest.NewRecorder()
		h.Visit(w, r)
		if w.Code != http.StatusNoContent {
			t.Fatalf("status %d: %s", w.Code, w.Body)
		}
		return lastVisit(t, pool)
	}
	click := open(t, h, "/go/eid-fb", facebookAndroid, "192.0.2.1").Query().Get("c")

	page := report(`{"source":"eid-fb","path":"/download?s=eid-fb","click":"`+click+`"}`, facebookAndroid, "192.0.2.1")
	if page.Arrival || page.Click != click || !page.Linked || page.Country != "AF" || page.Skip != "" {
		t.Fatalf("landing page = %+v", page)
	}
	store := report(`{"kind":"store_click","detail":"play","source":"eid-fb","path":"/download","click":"`+click+`"}`, facebookAndroid, "192.0.2.1")
	if store.Arrival || store.Detail != "play" || !store.Linked || store.Click != click {
		t.Fatalf("store button = %+v", store)
	}
	// An address copied from the browser still carries the old click.
	if friend := report(`{"source":"eid-fb","path":"/download?s=eid-fb","click":"`+click+`"}`, safariIPhone, "192.0.2.5"); !friend.Arrival {
		t.Fatalf("somebody else with the copied address = %+v", friend)
	}
	// Old printed codes carry only the tag.
	if old := report(`{"source":"eid-fb","path":"/download?s=eid-fb"}`, facebookAndroid, "192.0.2.6"); !old.Arrival || old.Skip != "" {
		t.Fatalf("old code = %+v", old)
	}
	// Coming back by himself within 30 days is a visit, not an arrival.
	if back := report(`{"source":"eid-fb","path":"/"}`, facebookAndroid, "192.0.2.7"); back.Arrival {
		t.Fatalf("a later visit = %+v", back)
	}
	if mine := report(`{"source":"eid-fb","path":"/download?s=eid-fb","own":true}`, chromeWindows, "192.0.2.8"); mine.Skip != "own" {
		t.Fatalf("his own computer = %+v", mine)
	}
	if odd := report(`{"source":"eid-fb","path":"/download?s=eid-fb","click":"'; DROP TABLE links"}`, chromeWindows, "192.0.2.10"); odd.Click != "" || !odd.Arrival {
		t.Fatalf("a made-up click = %+v", odd)
	}
}

func TestForgetKeepsTheTotals(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, "https://kaata.af", "")
	saveLink(t, pool, "eid-fb", "facebook", "download", "")
	install := "7b0b7d1e-1111-4222-8333-444455556666"
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO web_visits (kind, source, ip, detail, arrival, skip, visited_at, claimed_by_install_id) VALUES
		('click', 'Eid-FB', '192.0.2.1', NULL, TRUE, NULL, '2026-01-05T20:00:00Z', NULL),
		('click', 'eid-fb', '192.0.2.2', 'play', TRUE, NULL, '2026-01-05T21:00:00Z', NULL),
		('click', 'eid-fb', '192.0.2.2', NULL, TRUE, 'repeat', '2026-01-05T21:05:00Z', NULL),
		('click', 'eid-fb', '192.0.2.3', NULL, TRUE, NULL, '2026-01-05T21:00:00Z', $1),
		('visit', NULL, '192.0.2.4', NULL, FALSE, NULL, '2026-01-05T10:00:00Z', NULL),
		('visit', NULL, '203.0.113.9', NULL, FALSE, NULL, '2026-01-05T10:00:00Z', NULL),
		('store_click', 'eid-fb', '192.0.2.1', 'play', FALSE, NULL, '2026-01-05T20:01:00Z', NULL),
		('click', 'eid-fb', '192.0.2.1', NULL, TRUE, NULL, NOW(), NULL)`, install); err != nil {
		t.Fatal(err)
	}
	for pass, want := range []int64{6, 0} {
		deleted, err := svc.Forget(t.Context(), 180*24*time.Hour, []string{"203.0.113.9"})
		if err != nil || deleted != want {
			t.Fatalf("pass %d deleted %d (%v), want %d", pass, deleted, err, want)
		}
	}
	var left int
	var totals string
	if err := pool.QueryRow(t.Context(), `SELECT (SELECT COUNT(*) FROM web_visits),
		(SELECT string_agg(concat_ws(' ', day, '"' || source || '"', arrivals, store, visits, store_clicks), '; ' ORDER BY day, source) FROM web_visit_days)`).
		Scan(&left, &totals); err != nil {
		t.Fatal(err)
	}
	// 20:00 UTC is already the next day in Kabul. The row an install came from
	// stays, and so does today's.
	if want := `2026-01-05 "" 0 0 1 0; 2026-01-06 "eid-fb" 2 2 0 1`; left != 2 || totals != want {
		t.Fatalf("left %d rows and %s, want 2 and %s", left, totals, want)
	}
}
