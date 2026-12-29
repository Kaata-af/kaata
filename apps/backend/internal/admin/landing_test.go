package admin

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/testutil"
	"github.com/matee/kaata-backend/internal/visit"
)

// step is one row of web_visits. What is left out is an Android phone in
// Afghanistan that opened the Dari home page through the general ad link.
type step struct {
	at, kind, source, path, ip, agent, skip, system, country string
	back                                                     bool // came again without its link
}

func seedLandingSteps(t *testing.T, pool *pgxpool.Pool, steps ...step) {
	t.Helper()
	or := func(value, usual string) string {
		if value == "" {
			return usual
		}
		return value
	}
	for _, s := range steps {
		source := or(s.source, "facebook_ads")
		path := or(s.path, "/af")
		if source == "none" {
			source = ""
		} else if !s.back && !strings.Contains(path, "?") {
			path += "?s=" + source
		}
		if _, err := pool.Exec(t.Context(), `
			INSERT INTO web_visits (kind, source, path, referrer, ip, user_agent, skip, os, country, link_id, visited_at)
			VALUES ($1, NULLIF($2, ''), $3, 'https://l.facebook.com', $4, $5, NULLIF($6, ''), $7, NULLIF($8, '-'),
			        (SELECT id FROM links WHERE key = lower($2)), $9)`,
			or(s.kind, "visit"), source, path, or(s.ip, "192.0.2.1"), or(s.agent, "phone A"), s.skip,
			or(s.system, "android"), or(s.country, "AF"), activityTime(t, s.at)); err != nil {
			t.Fatal(err)
		}
	}
}

func landingReport(t *testing.T, svc *Service, q LandingQuery) LandingReport {
	t.Helper()
	report, err := svc.GetLanding(t.Context(), q)
	if err != nil {
		t.Fatal(err)
	}
	return report
}

// landingAfter adds up the later side for the cells a test cares about.
func landingAfter(report LandingReport, keep func(LandingSource, LandingCell) bool) (sum LandingVisits) {
	for _, cell := range report.Cells {
		if keep(report.Sources[cell.Source], cell) {
			sum.Visits += cell.After.Visits
			sum.Store += cell.After.Store
		}
	}
	return sum
}

func anyLanding(LandingSource, LandingCell) bool { return true }

func TestLandingCountsEachVisitOnce(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, nil, []string{"203.0.113.9"})
	// Sunday 11:10 in Kabul. Visits until 10:00 have had their hour to tap.
	svc.now = func() time.Time { return activityTime(t, "2027-01-10T06:40:00Z") }

	seedLandingSteps(t, pool,
		// One visitor who reloads and taps after the reload.
		step{at: "2027-01-10T03:00:00Z"},
		step{at: "2027-01-10T03:20:00Z", skip: "repeat"},
		step{at: "2027-01-10T03:25:00Z", kind: "store_click"},
		step{at: "2027-01-10T03:26:00Z", kind: "store_click", skip: "repeat"},
		// Two more phones behind the same address, and one on a network of its own.
		step{at: "2027-01-10T03:01:00Z", agent: "phone B", path: "/ps/?s=facebook_ads"},
		step{at: "2027-01-10T03:02:00Z", agent: "phone C", path: "/EN/hawala?s=facebook_ads", system: "ios"},
		step{at: "2027-01-10T03:03:00Z", ip: "198.51.100.7", path: "/hawala/", source: "none", system: "windows", country: "DE"},
		// The second visit of phone C is a new one, and the tap is that one's.
		step{at: "2027-01-10T04:30:00Z", agent: "phone C", path: "/hawala", system: "ios"},
		step{at: "2027-01-10T04:31:00Z", agent: "phone C", kind: "store_click", path: "/download", system: "ios"},
		// A robot, an own phone and an own network never count, nor do their taps.
		step{at: "2027-01-10T03:04:00Z", agent: "robot", skip: "bot"},
		step{at: "2027-01-10T03:05:00Z", agent: "own", skip: "own"},
		step{at: "2027-01-10T03:06:00Z", agent: "own", kind: "store_click", skip: "own"},
		step{at: "2027-01-10T03:07:00Z", ip: "203.0.113.9"},
		step{at: "2027-01-10T03:08:00Z", ip: "203.0.113.9", kind: "store_click"},
		// A tap two hours after its visit, and one that never had a visit.
		step{at: "2027-01-10T01:00:00Z", agent: "slow"},
		step{at: "2027-01-10T03:00:01Z", agent: "slow", kind: "store_click"},
		step{at: "2027-01-10T03:30:00Z", agent: "lost", kind: "store_click"},
		// A phone that remembers the ad and opens the page again without it.
		step{at: "2027-01-10T04:40:00Z", agent: "back", back: true},
		step{at: "2027-01-10T04:41:00Z", agent: "back", kind: "store_click", back: true},
		// Pages no ad leads to, one of them only because it starts like a language.
		step{at: "2027-01-10T03:10:00Z", agent: "reader", path: "/af/privacy"},
		step{at: "2027-01-10T03:11:00Z", agent: "reader 2", path: "/afghan"},
		// A click on kaata.af/go/ is not a page anybody saw.
		step{at: "2027-01-10T03:12:00Z", agent: "clicker", kind: "click", path: "/go/facebook_ads"},
		// After 10:00: on the chart, but too fresh to compare.
		step{at: "2027-01-10T06:00:00Z", agent: "fresh"},
	)
	report := landingReport(t, svc, LandingQuery{Days: 7})
	if got, want := landingAfter(report, anyLanding), (LandingVisits{Visits: 6, Store: 2}); got != want {
		t.Errorf("visits = %+v, want %+v", got, want)
	}
	for name, want := range map[string]LandingVisits{"/": {Visits: 3, Store: 1}, "/hawala": {Visits: 3, Store: 1}} {
		if got := landingAfter(report, func(_ LandingSource, c LandingCell) bool { return c.Page == name }); got != want {
			t.Errorf("page %s = %+v, want %+v", name, got, want)
		}
	}
	for name, want := range map[string]LandingVisits{"android": {Visits: 3, Store: 1}, "ios": {Visits: 2, Store: 1}, "other": {Visits: 1}} {
		if got := landingAfter(report, func(_ LandingSource, c LandingCell) bool { return c.Phone == name }); got != want {
			t.Errorf("phone %s = %+v, want %+v", name, got, want)
		}
	}
	if got := landingAfter(report, func(s LandingSource, c LandingCell) bool {
		return s.Kind == "site" && s.Name == "facebook.com" && !s.Ads && !s.Followed && c.Country == "DE"
	}); got.Visits != 1 {
		t.Errorf("without a link = %+v", got)
	}
	if fmt.Sprint(report.Skipped) != "map[alone:2 bot:1 elsewhere:2 own:2 repeat:1 returned:1]" {
		t.Errorf("skipped = %v", report.Skipped)
	}
	if fmt.Sprint(report.Pages) != "[/ /hawala]" {
		t.Errorf("pages = %v", report.Pages)
	}
	last := report.Points[len(report.Points)-1]
	if !last.Partial || last.Ads.Visits != 6 || last.Ads.Followed != 6 || last.Other.Visits != 1 || last.Other.Followed != 0 {
		t.Errorf("the half-day so far = %+v", last)
	}

	// One page alone keeps its own visits. Its installations are unknown.
	hawala := landingReport(t, svc, LandingQuery{Days: 7, Page: "/hawala"})
	if got := landingAfter(hawala, anyLanding); got != (LandingVisits{Visits: 3, Store: 1}) || len(hawala.Outcomes) != 0 || len(hawala.Pages) != 2 {
		t.Errorf("hawala = %+v, %+v, %v", got, hawala.Outcomes, hawala.Pages)
	}
}

func TestLandingDaysBeginAtMidnightInKabulAndNotBeforeCounting(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, nil, nil)
	svc.now = func() time.Time { return activityTime(t, "2026-12-29T06:40:00Z") }
	seedLandingSteps(t, pool,
		// Rows from before the pages reported everybody are left out.
		step{at: "2026-12-24T09:00:00Z", agent: "1"},
		step{at: "2026-12-25T22:29:59Z", agent: "2"}, // 02:59:59 on the 26th
		step{at: "2026-12-25T22:30:00Z", agent: "3"}, // 03:00:00
		step{at: "2026-12-27T19:29:59Z", agent: "4"}, // the last second of the 27th
		step{at: "2026-12-27T19:30:00Z", agent: "5"}, // the first second of the 28th
		step{at: "2026-12-28T07:29:59Z", agent: "6"}, // before noon
		step{at: "2026-12-28T07:30:00Z", agent: "7"}, // noon
	)
	daily := landingReport(t, svc, LandingQuery{Days: 30})
	got := ""
	for _, point := range daily.Points {
		got += fmt.Sprintf("%s %d %v, ", point.From, point.Ads.Visits, point.Partial)
	}
	// The first day began at 03:00 and today is not over.
	if want := "2026-12-25T19:30:00Z 1 true, 2026-12-26T19:30:00Z 1 false, 2026-12-27T19:30:00Z 3 false, 2026-12-28T19:30:00Z 0 true, "; got != want {
		t.Errorf("days = %s\nwant   %s", got, want)
	}
	halves := landingReport(t, svc, LandingQuery{Days: 7})
	if n := len(halves.Points); halves.StepHours != 12 || n != 7 || halves.Points[4].Ads.Visits != 2 || halves.Points[5].Ads.Visits != 1 ||
		halves.Points[5].From != "2026-12-28T07:30:00Z" || halves.Points[1].Partial || !halves.Points[6].Partial {
		t.Errorf("half-days = %+v", halves.Points)
	}
	if halves.Since != "2026-12-25T22:30:00Z" {
		t.Errorf("since = %s", halves.Since)
	}

	// On the first day there is nothing to compare with.
	svc.now = func() time.Time { return activityTime(t, "2026-12-26T06:40:00Z") }
	first := landingReport(t, svc, LandingQuery{Days: 7})
	if first.Compare.Before != nil || first.Compare.At != "" || first.Compare.After != (LandingSpan{"2026-12-25T22:30:00Z", "2026-12-26T05:30:00Z"}) ||
		landingAfter(first, anyLanding).Visits != 1 || len(first.Points) != 1 || !first.Points[0].Partial {
		t.Errorf("first day = %+v %+v", first.Compare, first.Points)
	}
	// And nothing breaks in the minutes before the first full hour.
	svc.now = func() time.Time { return activityTime(t, "2026-12-25T22:40:00Z") }
	if early := landingReport(t, svc, LandingQuery{Days: 7}); early.Compare.Before != nil || len(early.Cells) != 0 {
		t.Errorf("first minutes = %+v", early)
	}
}

func TestLandingFollowsLinksToInstallsAndAccounts(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	operator := seedActivityAccount(t, pool)
	svc := NewService(pool, []string{operator}, nil)
	svc.now = func() time.Time { return activityTime(t, "2027-01-10T06:40:00Z") }
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO links (key, title, campaign, channel, target, archived_at) VALUES
		('eid-ad', 'Eid video', 'Eid', 'facebook_ads', 'page', NOW()),
		('to-store', 'Straight to the store', '', 'facebook_ads', 'store', NULL),
		('old-ad', 'Deleted later', '', 'facebook_ads', 'download', NULL),
		('changed', 'Opened the store at first', '', 'facebook_ads', 'download', NULL),
		('flyer', 'Flyer', '', 'flyer', 'download', NULL)`)
	const at = "2027-01-10T03:00:00Z"
	seedLandingSteps(t, pool,
		step{at: at, source: "eid-ad", agent: "1"}, step{at: at, source: "to-store", agent: "2", system: "windows"},
		step{at: at, source: "old-ad", agent: "3"}, step{at: at, source: "Fb-Sewing", agent: "4"},
		step{at: at, source: "typed", agent: "5"}, step{at: at, source: "flyer", agent: "6"},
		step{at: at, source: "changed", agent: "7"}, step{at: at, source: "changed", agent: "8", kind: "click", path: "/go/changed"},
	)
	exec(`UPDATE web_visits SET detail = 'play' WHERE kind = 'click'`)
	install := func(account *string, key, platform, method string) {
		t.Helper()
		id := seedActivityInstall(t, pool, account, at)
		exec(`UPDATE installs SET platform = $4, source = $2, attribution_method = $3,
			link_id = (SELECT id FROM links WHERE key = $2), link_method = CASE WHEN EXISTS (SELECT 1 FROM links WHERE key = $2) THEN $3 END
			WHERE install_id = $1`, id, key, method, platform)
	}
	account := func(created string) *string {
		t.Helper()
		id := seedActivityAccount(t, pool)
		exec(`UPDATE accounts SET created_at = $2 WHERE id = $1`, id, created)
		return &id
	}
	// Opened in the app, on two phones: one account and two installations.
	app := account("2027-01-10T03:30:00Z")
	install(app, "eid-ad", "android", "play_referrer")
	install(app, "eid-ad", "ios", "ip_match")
	exec(`UPDATE installs SET first_seen_at = first_seen_at + INTERVAL '10 minutes' WHERE platform = 'ios'`)
	// Opened in a browser through the flyer, then installed through the ad.
	web := account("2027-01-10T03:30:00Z")
	exec(`INSERT INTO account_sources (account_id, source, link_id) SELECT $1, key, id FROM links WHERE key = 'flyer'`, *web)
	install(web, "eid-ad", "android", "play_referrer")
	// An old customer is no new account. A link to the store skips the pages.
	install(account("2026-12-01T00:00:00Z"), "eid-ad", "android", "play_referrer")
	install(account("2027-01-10T03:30:00Z"), "to-store", "android", "play_referrer")
	install(nil, "changed", "android", "play_referrer")
	install(&operator, "eid-ad", "android", "play_referrer")
	install(nil, "old-ad", "android", "play_referrer")
	install(nil, "fb-sewing", "ios", "ip_match")
	exec(`DELETE FROM links WHERE key = 'old-ad'`)

	report := landingReport(t, svc, LandingQuery{Days: 7})
	got := map[string]string{}
	for i, source := range report.Sources {
		line := fmt.Sprintf("%s %q ads=%v followed=%v", source.Kind, source.Name, source.Ads, source.Followed)
		for _, cell := range report.Cells {
			if cell.Source == i {
				line += fmt.Sprintf(" visits=%d", cell.After.Visits)
			}
		}
		for _, outcome := range report.Outcomes {
			if outcome.Source == i {
				line += fmt.Sprintf(" %s=%v", outcome.Phone, outcome.After)
			}
		}
		got[source.Key] = line
	}
	for key, want := range map[string]string{
		"eid-ad":    `link "Eid video" ads=true followed=true visits=1 android={3 3 1} ios={1 0 0}`,
		"to-store":  `link "Straight to the store" ads=true followed=false visits=1`,
		"changed":   `link "Opened the store at first" ads=true followed=false visits=1`,
		"old-ad":    `name "old-ad" ads=false followed=true visits=1 android={1 1 0}`,
		"fb-sewing": `name "fb-sewing" ads=true followed=true visits=1 ios={1 0 0}`,
		"typed":     `name "typed" ads=false followed=true visits=1`,
		"flyer":     `link "Flyer" ads=false followed=true visits=1 web={0 0 1}`,
	} {
		if got[key] != want {
			t.Errorf("%s = %s\nwant %s", key, got[key], want)
		}
	}
	if len(got) != 7 {
		t.Errorf("sources = %v", got)
	}
	last := report.Points[len(report.Points)-1]
	if want := (LandingCounts{Visits: 4, Followed: 2, Installs: 5, Signups: 1}); last.Ads != want {
		t.Errorf("ads today = %+v, want %+v", last.Ads, want)
	}
	if want := (LandingCounts{Visits: 3, Followed: 3, Installs: 1, Signups: 1}); last.Other != want {
		t.Errorf("others today = %+v, want %+v", last.Other, want)
	}
}

func TestLandingSidesAreEqualAndCoverTheSameHours(t *testing.T) {
	kabulTime := func(value string) time.Time {
		at, err := time.ParseInLocation("2006-01-02 15", value, kabul)
		if err != nil {
			t.Fatal(err)
		}
		return at
	}
	since := kabulTime("2026-12-26 03")
	for _, c := range []struct{ name, at, end, want string }{
		{"a few hours against the day before", "2026-12-29 12", "2026-12-29 17", "28 12 to 28 17, 29 12 to 29 17"},
		{"whole days", "2026-12-29 12", "2026-12-31 12", "27 12 to 29 12, 29 12 to 31 12"},
		{"a day and a bit goes back two days", "2026-12-29 12", "2026-12-30 18", "27 12 to 28 18, 29 12 to 30 18"},
		{"no longer than what was counted before", "2026-12-27 12", "2026-12-31 12", "26 12 to 27 12, 27 12 to 28 12"},
		{"less than a day counted before", "2026-12-27 02", "2026-12-31 12", ""},
		{"nothing after", "2026-12-29 12", "2026-12-29 12", ""},
		{"later than now", "2026-12-29 12", "2026-12-29 10", ""},
	} {
		before, after, ok := landingSpans(kabulTime(c.at), since, kabulTime(c.end))
		got := ""
		if ok {
			got = fmt.Sprintf("%s to %s, %s to %s", before.from.Format("2 15"), before.to.Format("2 15"), after.from.Format("2 15"), after.to.Format("2 15"))
			if after.to.Sub(after.from) != before.to.Sub(before.from) || before.to.After(after.from) || before.from.Before(since) {
				t.Errorf("%s: sides %s are not equal or overlap", c.name, got)
			}
		}
		if got != c.want {
			t.Errorf("%s = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestLandingFindsTheHourOfAChange(t *testing.T) {
	since := landingSince
	hour := func(day, hour int) time.Time { return time.Date(2026, 12, day, hour, 0, 0, 0, kabul) }
	type hourly func(time.Time) LandingVisits
	// Who taps goes in turn, so the shares are exact.
	build := func(end time.Time, ads, other hourly) *landingSeries {
		s := newLandingSeries(since, end)
		for at := since; at.Before(end); at = at.Add(time.Hour) {
			s.add(at, true, ads(at))
			s.add(at, false, other(at))
		}
		s.accumulate()
		return s
	}
	steady := func(visits, store int64) hourly {
		return func(time.Time) LandingVisits { return LandingVisits{visits, store} }
	}
	change := func(at time.Time, before, after hourly) hourly {
		return func(now time.Time) LandingVisits {
			if now.Before(at) {
				return before(now)
			}
			return after(now)
		}
	}
	noon, end := hour(31, 12), since.Add(9*landingDay)
	none := steady(0, 0)
	for _, c := range []struct {
		name       string
		end        time.Time
		ads, other hourly
		want       string // group, number, hour and direction, the clearest first
		off        time.Duration
	}{
		{"fewer taps from the ads", end, change(noon, steady(40, 20), steady(40, 14)), steady(20, 10), "ads taps 31 12 fewer", 2 * time.Hour},
		{"fewer taps from everybody else", end, steady(40, 20), change(noon, steady(20, 10), steady(20, 3)), "other taps 31 12 fewer", 2 * time.Hour},
		{"fewer visits", end, change(noon, steady(40, 20), steady(16, 8)), steady(20, 10), "ads visits 31 12 fewer", 2 * time.Hour},
		// The sides around an hour of the third day are longer than around the true
		// hour, which must not win.
		{"on the third day of counting", hour(29, 10), change(hour(27, 12), steady(40, 20), steady(40, 14)), none, "ads taps 27 12 fewer", 0},
		{"a drop that is over", end, change(hour(29, 12), steady(40, 20), change(noon, steady(40, 12), steady(40, 20))), steady(20, 10), "ads taps 31 12 more", 2 * time.Hour},
		{"ads that stop after a smaller change", end, change(hour(29, 0), steady(80, 40), change(hour(31, 0), steady(80, 34), steady(8, 3))), steady(20, 10),
			"ads visits 31 0 fewer, ads taps 29 0 fewer", 2 * time.Hour},
	} {
		s := build(c.end, c.ads, c.other)
		got, near := []string{}, true
		want := strings.Split(c.want, ", ")
		for i, found := range s.changes(since, c.end) {
			group, direction := "other", "fewer"
			if found.Ads {
				group = "ads"
			}
			more := found.After.Visits > found.Before.Visits
			if found.What == "taps" {
				more = found.After.Store*found.Before.Visits > found.Before.Store*found.After.Visits
			}
			if more {
				direction = "more"
			}
			at := found.at
			if i < len(want) {
				var day, clock int
				var a, b, d string
				if _, err := fmt.Sscan(want[i], &a, &b, &day, &clock, &d); err != nil {
					t.Fatal(err)
				}
				if true := hour(day, clock); at.Sub(true).Abs() <= c.off {
					at = true
				}
				from, to := activityTime(t, found.Between.From), activityTime(t, found.Between.To)
				near = near && (found.What == "visits" || !from.After(at) && !to.Before(at))
			}
			got = append(got, fmt.Sprintf("%s %s %d %d %s", group, found.What, at.Day(), at.Hour(), direction))
		}
		if strings.Join(got, ", ") != c.want || !near {
			t.Errorf("%s = %v (inside its range: %v), want %s", c.name, got, near, c.want)
		}
	}
	days := []int64{40, 30, 46, 36, 28, 44, 38, 32, 45, 40}
	for name, series := range map[string]*landingSeries{
		"nothing changed":   build(end, steady(40, 20), steady(20, 10)),
		"a little fewer":    build(end, change(noon, steady(40, 20), steady(34, 17)), steady(20, 10)),
		"too few to tell":   build(end, func(at time.Time) LandingVisits { return LandingVisits{int64(at.In(kabul).Hour() / 23), 0} }, none),
		"nobody":            build(end, none, none),
		"quiet every night": build(end, func(at time.Time) LandingVisits { n := int64(at.In(kabul).Hour()); return LandingVisits{2 * n, n} }, steady(20, 10)),
		"no two days alike": build(end, func(at time.Time) LandingVisits {
			n := days[int(at.Sub(since)/landingDay)]
			return LandingVisits{n, n / 2}
		}, steady(20, 10)),
		"nobody taps at all": build(end, steady(40, 0), steady(20, 0)),
	} {
		if found := series.changes(since, end); len(found) > 0 {
			t.Errorf("%s: found %+v", name, found)
		}
	}
	// Five taps in a busy hour are no change, however rare taps were before.
	if score := shareScoreOf(LandingVisits{1000, 10}, LandingVisits{50, 5}); score != 0 {
		t.Errorf("five taps score %v", score)
	}
}

func TestLandingForgetsWhatCleaningDeleted(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, nil, nil)
	now := activityTime(t, "2027-07-20T12:40:00Z")
	svc.now = func() time.Time { return now }
	// The older visit is only still there because of its installation.
	old := now.Add(-visit.Retention)
	seedLandingSteps(t, pool,
		step{at: old.Add(-time.Hour).Format(time.RFC3339), agent: "kept"},
		step{at: old.Add(time.Hour).Format(time.RFC3339), agent: "whole hour"},
	)
	first := time.Date(2027, 1, 21, 18, 0, 0, 0, kabul)
	at := first.Add(landingDay)
	report := landingReport(t, svc, LandingQuery{Days: 90, At: &at})
	if report.Since != first.UTC().Format(time.RFC3339) || report.Compare.Before == nil || report.Compare.Before.From != report.Since {
		t.Errorf("since = %s, %+v, want %v", report.Since, report.Compare, first)
	}
	sum := int64(0)
	for _, cell := range report.Cells {
		sum += cell.Before.Visits
	}
	if sum != 1 {
		t.Errorf("visits of the first day = %d, want 1", sum)
	}
	if _, err := landingQuery(map[string][]string{"at": {"2027-01-21T17"}}, now); err == nil {
		t.Error("an hour that was cleaned can still be asked for")
	}
}

func TestLandingEndpoint(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, nil, nil)
	svc.now = func() time.Time { return activityTime(t, "2027-01-10T06:40:00Z") }
	// Since Thursday noon a third of the ad visitors tap, before it was half.
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO web_visits (kind, source, path, ip, user_agent, os, country, link_id, visited_at)
		SELECT kind, source, '/af?s=' || source, '198.51.100.' || n % 250, source || n, 'android', 'AF', l.id, at + kinds.later
		FROM (SELECT n, TIMESTAMPTZ '2026-12-26 03:00+04:30' + n * INTERVAL '3 minutes' AS at, CASE WHEN n % 2 = 0 THEN 'facebook_ads' ELSE 'organic_posts' END AS source
		      FROM generate_series(0, 7360) n) v
		JOIN links l ON l.key = v.source
		CROSS JOIN (VALUES ('visit', INTERVAL '0'), ('store_click', INTERVAL '30 seconds')) kinds(kind, later)
		WHERE kind = 'visit' OR CASE WHEN source = 'facebook_ads' AND at >= '2027-01-07 12:00+04:30' THEN (n / 2) % 3 = 0 ELSE (n / 2) % 2 = 0 END
	`); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(svc)
	get := func(query string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.Landing(w, httptest.NewRequest(http.MethodGet, "/v1/admin/landing"+query, nil))
		return w
	}
	for _, query := range []string{"?days=8", "?days=x", "?page=/privacy", "?page=hawala", "?at=2026-12-25T10", "?at=2027-01-10T12", "?at=2027-01-07"} {
		if w := get(query); w.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", query, w.Code)
		}
	}
	first, second := get("?days=30"), get("?days=30")
	if first.Code != http.StatusOK || first.Body.String() != second.Body.String() {
		t.Errorf("the same report twice is %d and not the same bytes", first.Code)
	}

	found := landingReport(t, svc, LandingQuery{Days: 7})
	at, err := time.Parse(time.RFC3339, found.Compare.At)
	noon := time.Date(2027, 1, 7, 12, 0, 0, 0, kabul)
	if err != nil || found.Compare.How != "found" || at.Sub(noon).Abs() > 2*time.Hour {
		t.Errorf("found = %+v, want about %v", found.Compare, noon)
	}
	asked := landingReport(t, svc, LandingQuery{Days: 7, At: &noon})
	if asked.Compare.How != "asked" || asked.Compare.At != "2027-01-07T07:30:00Z" || asked.Compare.Before == nil ||
		*asked.Compare.Before != (LandingSpan{"2027-01-04T07:30:00Z", "2027-01-07T05:30:00Z"}) {
		t.Errorf("asked = %+v", asked.Compare)
	}
	// Counting began two days before this hour, so its later side ends long ago.
	old := time.Date(2026, 12, 28, 12, 0, 0, 0, kabul)
	cut := landingReport(t, svc, LandingQuery{At: &old})
	if latest := cut.Compare.Latest; latest == nil || latest.Ads.Visits != 240 || latest.Other.Visits != 240 || asked.Compare.Latest != nil {
		t.Errorf("the last day after a cut side = %+v, want 240 visits each", latest)
	}
	// Without a number of days, the chart is long enough for the moment.
	if days := landingReport(t, svc, LandingQuery{}).Days; days != 7 || cut.Days != 30 {
		t.Errorf("chart days = %d and %d, want 7 and 30", days, cut.Days)
	}
	// A moment with less than a day before it has no other side, and says so.
	early := landingSince.Add(2 * time.Hour)
	if report := landingReport(t, svc, LandingQuery{Days: 7, At: &early}); report.Compare.Before != nil || report.Compare.At == "" {
		t.Errorf("too early = %+v", report.Compare)
	}
}
