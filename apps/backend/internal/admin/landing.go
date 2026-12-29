package admin

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/visit"
)

// The landing report follows a visit of a public page to the store, the
// installation and the new account, and compares two equal stretches of time.
// docs/admin-analytics.md says what each number means.

// landingSince is when the public pages began to report every visit. Before it
// browsers dropped the request without a word, so earlier days are unknown and
// never zero.
var landingSince = time.Date(2026, 12, 26, 3, 0, 0, 0, kabul)

// landingKnown is the first hour of which every visit is still there. Later the
// visits without an installation are deleted (visit.Forget), and the ones that
// stay would look like a day on which everybody tapped.
func landingKnown(now time.Time) time.Time {
	if kept := kabulHour(now.Add(-visit.Retention)).Add(time.Hour); kept.After(landingSince) {
		return kept
	}
	return landingSince
}

func kabulHour(at time.Time) time.Time {
	at = at.In(kabul)
	return time.Date(at.Year(), at.Month(), at.Day(), at.Hour(), 0, 0, 0, kabul)
}

// landingPages are the pages an ad or a link can open. Visits to any other
// public page, such as the terms, are only counted as "elsewhere".
var landingPages = []string{"/", "/personal", "/inventory", "/hawala", "/download", "/pricing", "/links"}

const (
	landingDay = 24 * time.Hour
	// A tap on a store button belongs to the visit up to an hour before it. With
	// one limit for all, a visit of this morning had as much time as an old one.
	landingFollow = time.Hour
	landingSide   = 28 * landingDay // the longest side of a comparison
	landingSearch = 14 * landingDay // how far back a change is looked for
	// Anybody can type a name into an address, and any website can link here.
	maxLandingNames = 30
)

// LandingCounts is what one stretch of time brought. Followed are the visits
// through a link whose installations are known, so only they have a share of
// installations and accounts.
type LandingCounts struct {
	Visits   int64 `json:"visits"`
	Store    int64 `json:"store"`
	Followed int64 `json:"followed"`
	Installs int64 `json:"installs"`
	Signups  int64 `json:"signups"`
}

type LandingPoint struct {
	From    string        `json:"from"`
	Partial bool          `json:"partial"` // counted only for a part of its hours
	Ads     LandingCounts `json:"ads"`
	Other   LandingCounts `json:"other"`
}

type LandingSpan struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// LandingCompare is the moment and the two sides of it. Before is nil when
// nothing can be compared yet.
type LandingCompare struct {
	At     string       `json:"at"`
	How    string       `json:"how"` // asked, found (the first of Found) or latest
	Before *LandingSpan `json:"before"`
	After  LandingSpan  `json:"after"`
	// The last 24 hours, when the later side ends before them.
	Latest *LandingLatest `json:"latest"`
}

type LandingLatest struct {
	Ads   LandingVisits `json:"ads"`
	Other LandingVisits `json:"other"`
}

// LandingFound is a clear change of one number of one group, with its own two
// sides. Between is where the change may have begun.
type LandingFound struct {
	At      string        `json:"at"`
	Between LandingSpan   `json:"between"`
	Ads     bool          `json:"ads"`
	What    string        `json:"what"` // taps (their share) or visits
	Before  LandingVisits `json:"before"`
	After   LandingVisits `json:"after"`
}

// LandingSource is where a visit came from: a saved link, a name nobody saved,
// or a website without a link.
type LandingSource struct {
	Kind     string `json:"kind"` // link, name or site
	Name     string `json:"name"`
	Key      string `json:"key"`
	Campaign string `json:"campaign"`
	Channel  string `json:"channel"`
	Ads      bool   `json:"ads"`
	Followed bool   `json:"followed"`
}

type LandingVisits struct {
	Visits int64 `json:"visits"`
	Store  int64 `json:"store"`
}

type LandingCell struct {
	Source  int           `json:"source"` // position in Sources
	Page    string        `json:"page"`
	Phone   string        `json:"phone"` // android, ios or other
	Country string        `json:"country"`
	Before  LandingVisits `json:"before"`
	After   LandingVisits `json:"after"`
}

type LandingBrought struct {
	Installs int64 `json:"installs"`
	Exact    int64 `json:"exact"` // named by Google Play, the others are estimates
	Signups  int64 `json:"signups"`
}

type LandingOutcome struct {
	Source int            `json:"source"`
	Phone  string         `json:"phone"` // android, ios, web (an account opened in a browser) or other
	Before LandingBrought `json:"before"`
	After  LandingBrought `json:"after"`
}

type LandingReport struct {
	GeneratedAt string           `json:"generated_at"`
	Since       string           `json:"since"`
	Days        int              `json:"days"`
	StepHours   int              `json:"step_hours"`
	Page        string           `json:"page"`
	Pages       []string         `json:"pages"`
	Points      []LandingPoint   `json:"points"`
	Compare     LandingCompare   `json:"compare"`
	Found       []LandingFound   `json:"found"`
	Sources     []LandingSource  `json:"sources"`
	Cells       []LandingCell    `json:"cells"`
	Outcomes    []LandingOutcome `json:"outcomes"`
	// What the later side leaves out, by reason: web_visits.skip, "returned" for a
	// browser that came back without its link, "elsewhere" for the other pages, and
	// "alone" for a store tap without a visit in the hour before it.
	Skipped map[string]int64 `json:"skipped"`
}

// LandingQuery asks for the chart's days, one page or all, and the full Kabul
// hour to compare around. Without an hour the report looks for one itself, and
// without days the chart is long enough to show the hour.
type LandingQuery struct {
	Days int
	Page string
	At   *time.Time
}

// landingPage is the page behind an address, whatever its language, or "" when
// no ad leads there.
func landingPage(path string) string {
	path, _, _ = strings.Cut(path, "?")
	path, _, _ = strings.Cut(path, "#")
	path = strings.TrimRight(strings.ToLower(path), "/")
	for _, language := range []string{"/af", "/fa", "/ps", "/en"} {
		if rest, ok := strings.CutPrefix(path, language); ok && (rest == "" || rest[0] == '/') {
			path = rest
			break
		}
	}
	path = cmp.Or(path, "/")
	if !slices.Contains(landingPages, path) {
		return ""
	}
	return path
}

func landingPhone(system string) string {
	if system == "android" || system == "ios" || system == "web" {
		return system
	}
	return "other"
}

// landingVisits counts each visit in the hour it began. A reload within the hour
// is no visit (web_visits.skip), but a tap on a store button after one counts. The
// tap belongs to the last visit of the same browser on the same network through
// the same link. NOT arrived sorts a visit before a tap of the same instant.
const landingVisits = `
	WITH steps AS (
	  SELECT id, visited_at, kind = 'visit' AS arrived, path, link_id, lower(source) AS source, referrer, os, country,
	         CASE WHEN ip IS NULL THEN -id
	              ELSE hashtextextended(ip || E'\n' || COALESCE(user_agent, '') || E'\n' || COALESCE(lower(source), ''), 0) END AS who
	  FROM web_visits
	  WHERE visited_at >= $1::timestamptz - INTERVAL '1 hour' AND visited_at < $2 AND kind IN ('visit', 'store_click')
	    AND (skip IS NULL OR (skip = 'repeat' AND kind = 'store_click'))
	    AND (ip IS NULL OR ip <> ALL($3::text[]))
	), numbered AS (
	  SELECT *, COUNT(*) FILTER (WHERE arrived) OVER (PARTITION BY who ORDER BY visited_at, NOT arrived, id) AS nth
	  FROM steps
	), followed AS (
	  SELECT *, MIN(visited_at) FILTER (WHERE NOT arrived) OVER visit AS tapped_at,
	         MIN(visited_at) FILTER (WHERE arrived) OVER visit AS arrived_at
	  FROM numbered WINDOW visit AS (PARTITION BY who, nth)
	)
	SELECT date_trunc('hour', visited_at AT TIME ZONE 'Asia/Kabul') AT TIME ZONE 'Asia/Kabul', arrived,
	       COALESCE(path, ''), link_id, source, CASE WHEN source IS NULL THEN COALESCE(referrer, '') ELSE '' END,
	       COALESCE(os, ''), COALESCE(country, ''),
	       COUNT(*), COUNT(*) FILTER (WHERE arrived AND tapped_at <= visited_at + INTERVAL '1 hour')
	FROM followed
	WHERE visited_at >= $1 AND (arrived OR arrived_at IS NULL OR visited_at > arrived_at + INTERVAL '1 hour')
	GROUP BY 1, 2, 3, 4, 5, 6, 7, 8`

const landingOutcomes = linkBroughtCTEs + `
	SELECT TRUE, link_id, tag, first_seen_at, exact IS TRUE, platform
	FROM native WHERE (link_id IS NOT NULL OR tag IS NOT NULL) AND first_seen_at >= $2 AND first_seen_at < $3
	UNION ALL
	SELECT FALSE, link_id, tag, created_at, FALSE, platform
	FROM brought WHERE (link_id IS NOT NULL OR tag IS NOT NULL) AND created_at >= $2 AND created_at < $3`

// landingSources gives every place a visit came from one number.
type landingSources struct {
	links map[int64]Link
	// Links that also opened a store itself in this time. An owner can change
	// where a link leads, and nothing remembers where it led before.
	direct map[int64]bool
	ids    map[string]int
	list   []LandingSource
}

func (s *landingSources) of(link *int64, tag *string, referrer string) int {
	source := LandingSource{Kind: "site", Name: refererSite(referrer)}
	if source.Name == "kaata.af" {
		source.Name = "" // a new tab of our own page says nothing
	}
	key := "site " + source.Name
	if link != nil {
		saved := s.links[*link]
		// A link that opens a store or a chat skips the pages. Its installations
		// would stand against the few visits it did bring.
		source = LandingSource{Kind: "link", Name: saved.Title, Key: saved.Key, Campaign: saved.Campaign, Channel: saved.Channel,
			Ads: saved.Channel == "facebook_ads", Followed: (saved.Target == "download" || saved.Target == "page") && !s.direct[*link]}
		key = "link " + saved.Key
	} else if tag != nil {
		// docs/web-landing-pages.md asks for "fb-" in front of an ad's name.
		source = LandingSource{Kind: "name", Name: *tag, Key: *tag, Ads: strings.HasPrefix(*tag, "fb-"), Followed: true}
		key = "name " + *tag
	}
	id, known := s.ids[key]
	if !known {
		id = len(s.list)
		s.ids[key] = id
		s.list = append(s.list, source)
	}
	return id
}

type landingVisit struct {
	hour                 time.Time
	source               int
	page, phone, country string
	LandingVisits
}

func (s *Service) GetLanding(ctx context.Context, q LandingQuery) (LandingReport, error) {
	now := s.now()
	since := landingKnown(now)
	report := LandingReport{
		GeneratedAt: now.UTC().Format(time.RFC3339), Since: since.UTC().Format(time.RFC3339), Page: q.Page,
		Pages: []string{}, Points: []LandingPoint{}, Found: []LandingFound{},
		Sources: []LandingSource{}, Cells: []LandingCell{}, Outcomes: []LandingOutcome{},
		Skipped: map[string]int64{"bot": 0, "own": 0, "repeat": 0, "returned": 0, "elsewhere": 0, "alone": 0},
	}
	// The last full hour whose visits all had their hour to tap.
	end := kabulHour(now.Add(-landingFollow))
	// The search needs its days and as many before them.
	from := end.Add(-2 * landingSearch)
	if q.At != nil {
		q.Days = cmp.Or(q.Days, landingChartDays(now, *q.At))
		if side := q.At.Add(-landingSide); side.Before(from) {
			from = side
		}
	}
	// What the search finds is on 30 days, whichever hour it is.
	if chart := newLinkWindow(now, cmp.Or(q.Days, 30)).from; chart.Before(from) {
		from = chart
	}
	if from.Before(since) {
		from = since
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return report, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	sources := landingSources{links: map[int64]Link{}, direct: map[int64]bool{}, ids: map[string]int{}}
	rows, err := tx.Query(ctx, `SELECT `+linkColumns+` FROM links`)
	if err != nil {
		return report, err
	}
	links, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Link, error) { return scanLink(row) })
	if err != nil {
		return report, err
	}
	for _, link := range links {
		sources.links[link.ID] = link
	}
	rows, err = tx.Query(ctx, `
		SELECT DISTINCT link_id FROM web_visits
		WHERE kind = 'click' AND `+visit.WentToStore("web_visits")+` AND link_id IS NOT NULL AND skip IS NULL AND visited_at >= $1`, from)
	if err != nil {
		return report, err
	}
	direct, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return report, err
	}
	for _, link := range direct {
		sources.direct[link] = true
	}

	visits := []landingVisit{}
	type stray struct {
		reason string
		hour   time.Time
		count  int64
	}
	strays := []stray{}
	series := newLandingSeries(from, end)
	seen := map[string]bool{}
	rows, err = tx.Query(ctx, landingVisits, from, now, s.operatorIPs)
	if err != nil {
		return report, err
	}
	for rows.Next() {
		var v landingVisit
		var arrived bool
		var link *int64
		var tag *string
		var path, referrer, system string
		if err := rows.Scan(&v.hour, &arrived, &path, &link, &tag, &referrer, &system, &v.country, &v.Visits, &v.Store); err != nil {
			rows.Close()
			return report, err
		}
		v.page = landingPage(path)
		if arrived && v.page != "" {
			seen[v.page] = true
			if q.Page != "" && v.page != q.Page {
				continue
			}
		} else if q.Page != "" {
			continue
		}
		switch {
		case !arrived:
			strays = append(strays, stray{"alone", v.hour, v.Visits})
			continue
		case v.page == "":
			strays = append(strays, stray{"elsewhere", v.hour, v.Visits})
			continue
		case (link != nil || tag != nil) && !strings.Contains(path, "?s="):
			// A browser remembers its last link for 30 days. Somebody who types the
			// address later did not come through the ad again (visit.Handler).
			strays = append(strays, stray{"returned", v.hour, v.Visits})
			continue
		}
		v.phone, v.source = landingPhone(system), sources.of(link, tag, referrer)
		visits = append(visits, v)
		series.add(v.hour, sources.list[v.source].Ads, v.LandingVisits)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return report, err
	}
	for _, page := range landingPages {
		if seen[page] {
			report.Pages = append(report.Pages, page)
		}
	}

	series.accumulate()
	at, before, after := landingCompare(q, series, since, end, &report)
	report.Days = cmp.Or(q.Days, landingChartDays(now, at))
	chart := newLandingChart(report.Days, since, now)
	report.StepHours, report.Points = int(chart.step/time.Hour), chart.points
	cells := newLandingCells()
	for _, v := range visits {
		cells.visit(v, before, after)
		source := sources.list[v.source]
		point := chart.point(v.hour, source)
		point.Visits += v.Visits
		point.Store += v.Store
		if source.Followed {
			point.Followed += v.Visits
		}
	}
	for _, n := range strays {
		if after.contains(n.hour) {
			report.Skipped[n.reason] += n.count
		}
	}

	// An installation names its link, never the page it was read on.
	if q.Page == "" {
		rows, err = tx.Query(ctx, landingOutcomes, s.operatorAccountIDs, from, now)
		if err != nil {
			return report, err
		}
		for rows.Next() {
			var install, exact bool
			var link *int64
			var tag *string
			var at time.Time
			var platform string
			if err := rows.Scan(&install, &link, &tag, &at, &exact, &platform); err != nil {
				rows.Close()
				return report, err
			}
			id := sources.of(link, tag, "")
			source := sources.list[id]
			if !source.Followed {
				continue
			}
			brought := LandingBrought{Signups: 1}
			if install {
				brought = LandingBrought{Installs: 1}
				if exact {
					brought.Exact = 1
				}
			}
			point := chart.point(at, source)
			point.Installs += brought.Installs
			point.Signups += brought.Signups
			cells.outcome(id, landingPhone(platform), at, brought, before, after)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return report, err
		}
	}
	cells.write(sources.list, &report)

	rows, err = tx.Query(ctx, `
		SELECT CASE WHEN ip = ANY($3::text[]) THEN 'own' ELSE skip END, COALESCE(path, ''), COUNT(*)
		FROM web_visits
		WHERE kind = 'visit' AND visited_at >= $1 AND visited_at < $2 AND (skip IS NOT NULL OR ip = ANY($3::text[]))
		GROUP BY 1, 2
	`, after.from, after.to, s.operatorIPs)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var reason, path string
		var n int64
		if err := rows.Scan(&reason, &path, &n); err != nil {
			return report, err
		}
		if page := landingPage(path); page != "" && (q.Page == "" || page == q.Page) {
			report.Skipped[reason] += n
		}
	}
	return report, rows.Err()
}

// landingCompare chooses the two sides. When there is nothing to compare with,
// the later side holds up to seven days until now.
func landingCompare(q LandingQuery, series *landingSeries, since, end time.Time, report *LandingReport) (at time.Time, before, after landingSpan) {
	found := series.changes(since, end)
	for _, change := range found {
		report.Found = append(report.Found, change.LandingFound)
	}
	how := "latest"
	if q.At != nil {
		at, how = *q.At, "asked"
	} else if len(found) > 0 {
		at, how = found[0].at, "found"
	} else if days := min(end.Sub(since)/(2*landingDay), 7); days > 0 {
		at = end.Add(-days * landingDay)
	} else {
		at = since.Add(landingDay)
	}
	before, after, ok := landingSpans(at, since, end)
	if !ok {
		after = landingSpan{end.Add(-7 * landingDay), end}
		if after.from.Before(since) {
			after.from = since
		}
		if after.to.Before(after.from) {
			after.to = after.from
		}
	}
	report.Compare = LandingCompare{How: how, After: after.report()}
	if ok || q.At != nil {
		report.Compare.At = at.UTC().Format(time.RFC3339)
	}
	if ok {
		span := before.report()
		report.Compare.Before = &span
		if after.to.Before(end) {
			latest := landingSpan{end.Add(-landingDay), end}
			report.Compare.Latest = &LandingLatest{Ads: series.over(latest, 0), Other: series.over(latest, 1)}
		}
	}
	return at, before, after
}

var landingDays = []int{7, 30, 90}

// landingChartDays is the shortest chart that shows a moment and a day before it.
func landingChartDays(now, at time.Time) int {
	for _, days := range landingDays {
		if !newLinkWindow(now, days).from.After(at.Add(-landingDay)) {
			return days
		}
	}
	return landingDays[len(landingDays)-1]
}

// landingChart is where each hour stands on the chart, which starts at a Kabul
// midnight but never before counting began.
type landingChart struct {
	from   time.Time
	step   time.Duration
	points []LandingPoint
}

func newLandingChart(days int, since, now time.Time) landingChart {
	chart := landingChart{from: newLinkWindow(now, days).from, step: landingDay, points: []LandingPoint{}}
	if days <= 7 {
		chart.step = 12 * time.Hour
	}
	for at := chart.from; !at.After(now); at = at.Add(chart.step) {
		if at.Add(chart.step).After(since) {
			chart.points = append(chart.points, LandingPoint{
				From: at.UTC().Format(time.RFC3339), Partial: at.Before(since) || at.Add(chart.step).After(now),
			})
		} else {
			chart.from = at.Add(chart.step)
		}
	}
	return chart
}

func (c landingChart) point(at time.Time, source LandingSource) *LandingCounts {
	if at.Before(c.from) {
		return &LandingCounts{}
	}
	point := &c.points[min(int(at.Sub(c.from)/c.step), len(c.points)-1)]
	if source.Ads {
		return &point.Ads
	}
	return &point.Other
}

type landingCells struct {
	visits   map[LandingCell]*[2]LandingVisits // keyed without its counts
	outcomes map[LandingOutcome]*[2]LandingBrought
}

func newLandingCells() landingCells {
	return landingCells{map[LandingCell]*[2]LandingVisits{}, map[LandingOutcome]*[2]LandingBrought{}}
}

// landingSideOf is 0 before the moment, 1 after it, and -1 outside both.
func landingSideOf(at time.Time, before, after landingSpan) int {
	switch {
	case before.contains(at):
		return 0
	case after.contains(at):
		return 1
	}
	return -1
}

func (c landingCells) visit(v landingVisit, before, after landingSpan) {
	i := landingSideOf(v.hour, before, after)
	if i < 0 {
		return
	}
	key := LandingCell{Source: v.source, Page: v.page, Phone: v.phone, Country: v.country}
	if c.visits[key] == nil {
		c.visits[key] = &[2]LandingVisits{}
	}
	c.visits[key][i].Visits += v.Visits
	c.visits[key][i].Store += v.Store
}

func (c landingCells) outcome(source int, phone string, at time.Time, brought LandingBrought, before, after landingSpan) {
	i := landingSideOf(at, before, after)
	if i < 0 {
		return
	}
	key := LandingOutcome{Source: source, Phone: phone}
	if c.outcomes[key] == nil {
		c.outcomes[key] = &[2]LandingBrought{}
	}
	sum := &c.outcomes[key][i]
	sum.Installs += brought.Installs
	sum.Exact += brought.Exact
	sum.Signups += brought.Signups
}

// write puts the busiest sources first and joins the long tail of typed names
// and websites, each under one source without a name.
func (c landingCells) write(all []LandingSource, report *LandingReport) {
	weight := make([]int64, len(all))
	used := map[int]bool{}
	for key, n := range c.visits {
		weight[key.Source] += n[0].Visits + n[1].Visits
		used[key.Source] = true
	}
	for key, n := range c.outcomes {
		weight[key.Source] += n[0].Installs + n[1].Installs
		used[key.Source] = true
	}
	order := make([]int, 0, len(used))
	for id := range used {
		order = append(order, id)
	}
	slices.SortFunc(order, func(a, b int) int {
		return cmp.Or(cmp.Compare(weight[b], weight[a]), strings.Compare(all[a].Kind+all[a].Name, all[b].Kind+all[b].Name))
	})
	place, kept, joined := map[int]int{}, map[string]int{}, map[string]int{}
	for _, id := range order {
		source := all[id]
		if source.Kind != "link" {
			if kept[source.Kind]++; kept[source.Kind] > maxLandingNames {
				// Ads stay apart, so that the two groups still add up.
				key := source.Kind + strconv.FormatBool(source.Ads)
				if at, ok := joined[key]; ok {
					place[id] = at
					continue
				}
				joined[key] = len(report.Sources)
				source = LandingSource{Kind: source.Kind, Name: "", Key: "*", Ads: source.Ads, Followed: source.Followed}
			}
		}
		place[id] = len(report.Sources)
		report.Sources = append(report.Sources, source)
	}
	visits := map[LandingCell]*LandingCell{}
	for key, n := range c.visits {
		key.Source = place[key.Source]
		if visits[key] == nil {
			cell := key
			visits[key] = &cell
		}
		cell := visits[key]
		cell.Before.Visits += n[0].Visits
		cell.Before.Store += n[0].Store
		cell.After.Visits += n[1].Visits
		cell.After.Store += n[1].Store
	}
	for _, cell := range visits {
		report.Cells = append(report.Cells, *cell)
	}
	outcomes := map[LandingOutcome]*LandingOutcome{}
	for key, n := range c.outcomes {
		key.Source = place[key.Source]
		if outcomes[key] == nil {
			outcome := key
			outcomes[key] = &outcome
		}
		sum := outcomes[key]
		for i, into := range []*LandingBrought{&sum.Before, &sum.After} {
			into.Installs += n[i].Installs
			into.Exact += n[i].Exact
			into.Signups += n[i].Signups
		}
	}
	for _, outcome := range outcomes {
		report.Outcomes = append(report.Outcomes, *outcome)
	}
	// Maps have no order, and the same report must be the same bytes (cache.go).
	slices.SortFunc(report.Cells, func(a, b LandingCell) int {
		return cmp.Or(cmp.Compare(a.Source, b.Source), strings.Compare(a.Page, b.Page), strings.Compare(a.Phone, b.Phone), strings.Compare(a.Country, b.Country))
	})
	slices.SortFunc(report.Outcomes, func(a, b LandingOutcome) int {
		return cmp.Or(cmp.Compare(a.Source, b.Source), strings.Compare(a.Phone, b.Phone))
	})
}

// Landing — GET /v1/admin/landing?days=7|30|90&page=/hawala&at=2026-12-27T12.
// The hour is one of Kabul. No page means all of them, and no days as many as it
// takes to show the hour.
func (h *Handler) Landing(w http.ResponseWriter, r *http.Request) {
	query, err := landingQuery(r.URL.Query(), h.svc.now())
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	report, err := h.svc.GetLanding(r.Context(), query)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "landing query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, report)
}

func landingQuery(values map[string][]string, now time.Time) (LandingQuery, error) {
	get := func(name string) string {
		if len(values[name]) == 0 {
			return ""
		}
		return values[name][0]
	}
	q := LandingQuery{Page: get("page")}
	if value := get("days"); value != "" {
		days, err := strconv.Atoi(value)
		if err != nil || !slices.Contains(landingDays, days) {
			return q, errors.New("days must be 7, 30 or 90")
		}
		q.Days = days
	}
	if q.Page != "" && !slices.Contains(landingPages, q.Page) {
		return q, errors.New("unknown page")
	}
	if value := get("at"); value != "" {
		at, err := time.ParseInLocation("2006-01-02T15", value, kabul)
		if since := landingKnown(now); err != nil || at.Before(since) || at.After(now) {
			return q, errors.New("at must be a past hour in Kabul since " + since.Format("2006-01-02T15"))
		}
		q.At = &at
	}
	return q, nil
}
