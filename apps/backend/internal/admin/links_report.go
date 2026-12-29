package admin

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/visit"
)

// LinkCounts is what a link brought, from the first tap to the money.
type LinkCounts struct {
	Clicks    int64 `json:"clicks"`
	Store     int64 `json:"store"` // went on to Google Play or the App Store
	Installs  int64 `json:"installs"`
	Signups   int64 `json:"signups"`
	Gold      int64 `json:"gold"`       // customers who paid for Gold
	GoldMinor int64 `json:"gold_minor"` // what they paid, in hundredths of an Afghani
}

func (c *LinkCounts) add(other LinkCounts) {
	c.Clicks += other.Clicks
	c.Store += other.Store
	c.Installs += other.Installs
	c.Signups += other.Signups
	c.Gold += other.Gold
	c.GoldMinor += other.GoldMinor
}

type LinkResult struct {
	Period      LinkCounts `json:"period"`
	AllTime     LinkCounts `json:"all_time"`
	LastClickAt *string    `json:"last_click_at"`
}

type LinkReportRow struct {
	Link
	LinkResult
	// First downloads by Apple's own count, when its report was imported. Apple
	// leaves out a link with very few of them.
	AppleDownloads *int64 `json:"apple_downloads"`
}

// LinkTag is a tag that people arrive with, but that was never saved as a link.
type LinkTag struct {
	Key string `json:"key"`
	LinkResult
}

type LinkPoint struct {
	At string `json:"at"` // Kabul time: "2026-12-26", or "2026-12-26T14" on a single day
	LinkCounts
}

type LinkShare struct {
	Name   string `json:"name"`
	Clicks int64  `json:"clicks"`
}

// SiteCounts is everybody on the website, with or without a link.
type SiteCounts struct {
	Visits int64 `json:"visits"`
	Store  int64 `json:"store"`
}

type LinksReport struct {
	GeneratedAt string          `json:"generated_at"`
	Days        int             `json:"days"`
	Links       []LinkReportRow `json:"links"`
	Tags        []LinkTag       `json:"tags"`
	Total       LinkCounts      `json:"total"`
	Previous    *LinkCounts     `json:"previous"`
	Points      []LinkPoint     `json:"points"`
	Countries   []LinkShare     `json:"countries"`
	Systems     []LinkShare     `json:"systems"`
	Apps        []LinkShare     `json:"apps"`
	Referrers   []LinkShare     `json:"referrers"`
	Scanned     int64           `json:"scanned"`
	// Clicks that happened and are not in any count, by reason.
	Skipped map[string]int64 `json:"skipped"`
	// How many of the installs Google Play named. The others are estimates.
	ExactInstalls int64       `json:"exact_installs"`
	Site          SiteCounts  `json:"site"`
	SitePrevious  *SiteCounts `json:"site_previous"`
}

// LinkFilter narrows the report to one link, one campaign or one channel.
type LinkFilter struct {
	Link     int64
	Campaign string
	Channel  string
}

func (f LinkFilter) matches(l Link) bool {
	return (f.Link == 0 || f.Link == l.ID) && (f.Campaign == "" || f.Campaign == l.Campaign) &&
		(f.Channel == "" || f.Channel == l.Channel)
}

// linkBroughtCTEs name every phone installation and every new account, each with
// the link or the tag that brought it. An account belongs to the link that
// opened it in a browser, or to the link of its first phone installation. A
// later reinstall through another link takes no credit for a customer Kaata
// already had.
const linkBroughtCTEs = userReportInstalls + `, ` + reportExclusionCTEs + `,
	native AS (
	  SELECT install_id, link_id, CASE WHEN link_id IS NULL THEN lower(source) END AS tag, first_seen_at,
	         COALESCE(link_method, attribution_method) = 'play_referrer' AS exact, resolved_account_id AS account_id,
	         reported_platform AS platform
	  FROM report_installs
	  WHERE NOT is_web_session AND install_id NOT IN (SELECT install_id FROM report_excluded_installs)
	), first_install AS (
	  SELECT DISTINCT ON (account_id) account_id, link_id, tag, first_seen_at, platform
	  FROM native WHERE account_id IS NOT NULL
	  ORDER BY account_id, first_seen_at, install_id
	), brought AS (
	  SELECT a.id, a.created_at,
	         CASE WHEN web.account_id IS NOT NULL THEN web.link_id ELSE app.link_id END AS link_id,
	         CASE WHEN web.account_id IS NULL THEN app.tag
	              WHEN web.link_id IS NULL THEN lower(web.source) END AS tag,
	         CASE WHEN web.account_id IS NOT NULL THEN 'web' ELSE app.platform END AS platform
	  FROM accounts a
	  LEFT JOIN account_sources web ON web.account_id = a.id
	  LEFT JOIN first_install app ON app.account_id = a.id AND app.first_seen_at < a.created_at + INTERVAL '1 day'
	  WHERE a.id::text NOT IN (SELECT id FROM report_excluded_accounts)
	)`

// linkOutcomes lists every installation, new account and Gold payment a link or
// a tag brought.
const linkOutcomes = linkBroughtCTEs + `, paid AS (
	  SELECT account_id, recorded_at AS at, amount_minor FROM web_pro_manual_payments
	  WHERE currency = 'AFN' AND cancelled_at IS NULL
	  UNION ALL
	  SELECT account_id, COALESCE(paid_at, updated_at), amount_minor FROM web_pro_orders
	  WHERE status = 'paid' AND currency = 'AFN' AND cancelled_at IS NULL
	)
	SELECT 'install', link_id, tag, first_seen_at, exact IS TRUE, '', 0::bigint
	FROM native WHERE link_id IS NOT NULL OR tag IS NOT NULL
	UNION ALL
	SELECT 'signup', link_id, tag, created_at, FALSE, id::text, 0
	FROM brought WHERE link_id IS NOT NULL OR tag IS NOT NULL
	UNION ALL
	SELECT 'gold', b.link_id, b.tag, p.at, FALSE, b.id::text, p.amount_minor
	FROM brought b JOIN paid p ON p.account_id = b.id
	WHERE b.link_id IS NOT NULL OR b.tag IS NOT NULL`

// linkWindow is the chosen days, and the same stretch of time before them.
// Both end at the present Kabul time of day, so a morning is compared with a
// morning.
type linkWindow struct {
	from, now              time.Time
	beforeFrom, beforeTill time.Time
	hourly                 bool
}

func newLinkWindow(now time.Time, days int) linkWindow {
	local := now.In(kabul)
	w := linkWindow{now: now, hourly: days == 1}
	if days == 0 {
		return w
	}
	w.from = time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, kabul).AddDate(0, 0, 1-days)
	w.beforeFrom, w.beforeTill = w.from.AddDate(0, 0, -days), now.AddDate(0, 0, -days)
	return w
}

func (w linkWindow) contains(at time.Time) bool { return !at.Before(w.from) && !at.After(w.now) }
func (w linkWindow) precedes(at time.Time) bool {
	return !w.from.IsZero() && !at.Before(w.beforeFrom) && at.Before(w.beforeTill)
}

func (w linkWindow) bucket(at time.Time) string {
	if w.hourly {
		return at.In(kabul).Format("2006-01-02T15")
	}
	return at.In(kabul).Format(time.DateOnly)
}

// linkTally gathers the counts of one link or tag.
type linkTally struct {
	LinkResult
	last             time.Time
	goldPeriod, gold map[string]bool // accounts already counted as customers
}

func (s *Service) GetLinks(ctx context.Context, days int, filter LinkFilter) (LinksReport, error) {
	now := s.now()
	window := newLinkWindow(now, days)
	report := LinksReport{
		GeneratedAt: now.UTC().Format(time.RFC3339), Days: days,
		Links: []LinkReportRow{}, Tags: []LinkTag{}, Points: []LinkPoint{},
		Skipped: map[string]int64{"bot": 0, "own": 0, "repeat": 0},
	}
	// The clicks and what they led to have to be of one moment.
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return report, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `SELECT `+linkColumns+` FROM links ORDER BY created_at DESC, id DESC`)
	if err != nil {
		return report, err
	}
	links, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Link, error) { return scanLink(row) })
	if err != nil {
		return report, err
	}
	chosen := map[int64]bool{}
	ids := []int64{}
	for _, link := range links {
		if filter.matches(link) {
			chosen[link.ID] = true
			ids = append(ids, link.ID)
		}
	}

	tallies, tagTallies := map[int64]*linkTally{}, map[string]*linkTally{}
	tally := func(link *int64, tag *string) *linkTally {
		if link != nil {
			return getTally(tallies, *link)
		}
		return getTally(tagTallies, *tag)
	}
	points := map[string]*LinkCounts{}
	previous, buyers, buyersBefore := LinkCounts{}, map[string]bool{}, map[string]bool{}
	first := now
	// count puts one thing that happened into every total it belongs to.
	count := func(link *int64, tag *string, bucket string, inPeriod, before bool, c LinkCounts) {
		t := tally(link, tag)
		t.AllTime.add(c)
		if inPeriod {
			t.Period.add(c)
		}
		if link == nil || !chosen[*link] {
			return
		}
		if before {
			previous.add(c)
		}
		if inPeriod {
			report.Total.add(c)
			point := points[bucket]
			if point == nil {
				point = &LinkCounts{}
				points[bucket] = point
			}
			point.add(c)
		}
	}

	clickRows, err := tx.Query(ctx, `
		SELECT v.link_id, CASE WHEN v.link_id IS NULL THEN lower(v.source) END,
		       CASE WHEN $3 AND v.visited_at >= $4 THEN date_trunc('hour', v.visited_at AT TIME ZONE 'Asia/Kabul')
		            ELSE date_trunc('day', v.visited_at AT TIME ZONE 'Asia/Kabul') END AT TIME ZONE 'Asia/Kabul',
		       v.visited_at >= $1 AND v.visited_at < $2,
		       COUNT(*) FILTER (WHERE v.arrival), COUNT(*) FILTER (WHERE `+visit.WentToStore("v")+`),
		       MAX(v.visited_at) FILTER (WHERE v.arrival)
		FROM web_visits v
		WHERE v.skip IS NULL AND v.source IS NOT NULL AND (v.arrival OR `+visit.WentToStore("v")+`)
		GROUP BY 1, 2, 3, 4
		UNION ALL
		SELECT l.id, CASE WHEN l.id IS NULL THEN d.source END, d.day::timestamp AT TIME ZONE 'Asia/Kabul',
		       d.day >= ($1::timestamptz AT TIME ZONE 'Asia/Kabul')::date AND d.day < ($2::timestamptz AT TIME ZONE 'Asia/Kabul')::date,
		       d.arrivals, d.store, NULL
		FROM web_visit_days d LEFT JOIN links l ON l.key = d.source
		WHERE d.source <> ''
	`, window.beforeFrom, window.beforeTill, window.hourly, window.from)
	if err != nil {
		return report, err
	}
	for clickRows.Next() {
		var link *int64
		var tag *string
		var at time.Time
		var before bool
		var c LinkCounts
		var last *time.Time
		if err := clickRows.Scan(&link, &tag, &at, &before, &c.Clicks, &c.Store, &last); err != nil {
			clickRows.Close()
			return report, err
		}
		if t := tally(link, tag); last != nil && last.After(t.last) {
			t.last = *last
		}
		if at.Before(first) && link != nil && chosen[*link] {
			first = at
		}
		count(link, tag, window.bucket(at), window.contains(at), before, c)
	}
	clickRows.Close()
	if err := clickRows.Err(); err != nil {
		return report, err
	}

	outcomeRows, err := tx.Query(ctx, linkOutcomes, s.operatorAccountIDs)
	if err != nil {
		return report, err
	}
	for outcomeRows.Next() {
		var kind, account string
		var link *int64
		var tag *string
		var at time.Time
		var exact bool
		var minor int64
		if err := outcomeRows.Scan(&kind, &link, &tag, &at, &exact, &account, &minor); err != nil {
			outcomeRows.Close()
			return report, err
		}
		inPeriod, before := window.contains(at), window.precedes(at)
		mine := link != nil && chosen[*link]
		var c LinkCounts
		switch kind {
		case "install":
			c.Installs = 1
			if exact && inPeriod && mine {
				report.ExactInstalls++
			}
		case "signup":
			c.Signups = 1
		case "gold":
			// Somebody who pays every month is one customer in each count.
			t := tally(link, tag)
			t.goldOnce(account, inPeriod)
			t.AllTime.GoldMinor += minor
			if inPeriod {
				t.Period.GoldMinor += minor
			}
			if mine && before {
				previous.GoldMinor += minor
				if !buyersBefore[account] {
					buyersBefore[account] = true
					previous.Gold++
				}
			}
			if mine && inPeriod {
				point := points[window.bucket(at)]
				if point == nil {
					point = &LinkCounts{}
					points[window.bucket(at)] = point
				}
				point.Gold++
				point.GoldMinor += minor
				report.Total.GoldMinor += minor
				if !buyers[account] {
					buyers[account] = true
					report.Total.Gold++
				}
			}
			continue
		}
		if at.Before(first) && mine {
			first = at
		}
		count(link, tag, window.bucket(at), inPeriod, before, c)
	}
	outcomeRows.Close()
	if err := outcomeRows.Err(); err != nil {
		return report, err
	}

	if err := s.linkAudience(ctx, tx, window, ids, &report); err != nil {
		return report, err
	}
	sitePrevious := SiteCounts{}
	if err := tx.QueryRow(ctx, `
		WITH steps AS (
		  SELECT kind = 'visit' AS visit, visited_at AS at, 1 AS n FROM web_visits
		  WHERE skip IS NULL AND kind IN ('visit', 'store_click') AND (ip IS NULL OR ip <> ALL($1::text[]))
		  UNION ALL
		  SELECT kind.visit, day::timestamp AT TIME ZONE 'Asia/Kabul', CASE WHEN kind.visit THEN visits ELSE store_clicks END
		  FROM web_visit_days CROSS JOIN (VALUES (TRUE), (FALSE)) kind(visit)
		)
		SELECT COALESCE(SUM(n) FILTER (WHERE visit AND at BETWEEN $2 AND $3), 0),
		       COALESCE(SUM(n) FILTER (WHERE NOT visit AND at BETWEEN $2 AND $3), 0),
		       COALESCE(SUM(n) FILTER (WHERE visit AND at >= $4 AND at < $5), 0),
		       COALESCE(SUM(n) FILTER (WHERE NOT visit AND at >= $4 AND at < $5), 0)
		FROM steps
	`, s.operatorIPs, window.from, window.now, window.beforeFrom, window.beforeTill).
		Scan(&report.Site.Visits, &report.Site.Store, &sitePrevious.Visits, &sitePrevious.Store); err != nil {
		return report, err
	}

	apple, err := s.appleDownloads(ctx, tx)
	if err != nil {
		return report, err
	}
	for _, link := range links {
		report.Links = append(report.Links, LinkReportRow{
			Link: link, LinkResult: getTally(tallies, link.ID).result(), AppleDownloads: apple[link.Key],
		})
	}
	for tag, t := range tagTallies {
		report.Tags = append(report.Tags, LinkTag{Key: tag, LinkResult: t.result()})
	}
	slices.SortFunc(report.Tags, func(a, b LinkTag) int {
		if a.AllTime.Clicks != b.AllTime.Clicks {
			return int(min(max(b.AllTime.Clicks-a.AllTime.Clicks, -1), 1))
		}
		return strings.Compare(a.Key, b.Key)
	})
	// Anybody can invent a tag by typing one into an address.
	if len(report.Tags) > maxLinkTags {
		report.Tags = report.Tags[:maxLinkTags]
	}
	if days != 0 {
		report.Previous, report.SitePrevious = &previous, &sitePrevious
		first = window.from
	}
	report.Points = window.fill(first, points)
	return report, nil
}

const maxLinkTags = 50

func getTally[K comparable](tallies map[K]*linkTally, key K) *linkTally {
	t := tallies[key]
	if t == nil {
		t = &linkTally{goldPeriod: map[string]bool{}, gold: map[string]bool{}}
		tallies[key] = t
	}
	return t
}

func (t *linkTally) goldOnce(account string, inPeriod bool) {
	if !t.gold[account] {
		t.gold[account] = true
		t.AllTime.Gold++
	}
	if inPeriod && !t.goldPeriod[account] {
		t.goldPeriod[account] = true
		t.Period.Gold++
	}
}

func (t *linkTally) result() LinkResult {
	result := t.LinkResult
	if !t.last.IsZero() {
		at := t.last.UTC().Format(time.RFC3339)
		result.LastClickAt = &at
	}
	return result
}

// fill gives every hour or day of the window a point, also the empty ones.
func (w linkWindow) fill(from time.Time, points map[string]*LinkCounts) []LinkPoint {
	local := from.In(kabul)
	at := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, kabul)
	filled := []LinkPoint{}
	for !at.After(w.now) {
		key := w.bucket(at)
		point := LinkPoint{At: key}
		if counts := points[key]; counts != nil {
			point.LinkCounts = *counts
		}
		filled = append(filled, point)
		if w.hourly {
			at = at.Add(time.Hour)
		} else {
			at = at.AddDate(0, 0, 1)
		}
	}
	return filled
}

// linkAudience says where the clicks of the window came from, and which clicks
// were left out.
func (s *Service) linkAudience(ctx context.Context, tx pgx.Tx, window linkWindow, ids []int64, report *LinksReport) error {
	rows, err := tx.Query(ctx, `
		SELECT COALESCE(country, ''), COALESCE(os, 'other'), COALESCE(app, 'other'), COALESCE(referrer, ''),
		       COALESCE(skip, ''), scanned, COUNT(*)
		FROM web_visits
		WHERE arrival AND link_id = ANY($1::bigint[]) AND visited_at >= $2 AND visited_at <= $3
		GROUP BY 1, 2, 3, 4, 5, 6
	`, ids, window.from, window.now)
	if err != nil {
		return err
	}
	defer rows.Close()
	countries, systems, apps, referrers := map[string]int64{}, map[string]int64{}, map[string]int64{}, map[string]int64{}
	for rows.Next() {
		var country, os, app, referrer, skip string
		var scanned bool
		var clicks int64
		if err := rows.Scan(&country, &os, &app, &referrer, &skip, &scanned, &clicks); err != nil {
			return err
		}
		if skip != "" {
			report.Skipped[skip] += clicks
			continue
		}
		if scanned {
			report.Scanned += clicks
		}
		countries[country] += clicks
		systems[os] += clicks
		apps[app] += clicks
		referrers[refererSite(referrer)] += clicks
	}
	report.Countries, report.Systems = linkShares(countries), linkShares(systems)
	report.Apps, report.Referrers = linkShares(apps), linkShares(referrers)
	return rows.Err()
}

func linkShares(counts map[string]int64) []LinkShare {
	shares := make([]LinkShare, 0, len(counts))
	for name, clicks := range counts {
		shares = append(shares, LinkShare{Name: name, Clicks: clicks})
	}
	slices.SortFunc(shares, func(a, b LinkShare) int {
		if a.Clicks != b.Clicks {
			return int(min(max(b.Clicks-a.Clicks, -1), 1))
		}
		return strings.Compare(a.Name, b.Name)
	})
	if len(shares) > 20 {
		shares = shares[:20]
	}
	return shares
}

// refererSite turns "https://l.facebook.com" and "https://m.facebook.com" into
// one name.
func refererSite(origin string) string {
	from, err := url.Parse(origin)
	if err != nil || from.Hostname() == "" {
		return ""
	}
	host := strings.ToLower(from.Hostname())
	for _, prefix := range []string{"www.", "m.", "l.", "lm.", "mobile.", "out.", "web."} {
		host = strings.TrimPrefix(host, prefix)
	}
	return host
}

// LinkClick is one arrival, as it happened. Who it was is not shown.
type LinkClick struct {
	ID        int64  `json:"id"`
	At        string `json:"at"`
	LinkID    *int64 `json:"link_id"`
	Key       string `json:"key"`
	Title     string `json:"title"`
	Channel   string `json:"channel"`
	Country   string `json:"country"`
	OS        string `json:"os"`
	App       string `json:"app"`
	Referrer  string `json:"referrer"`
	Scanned   bool   `json:"scanned"`
	Skip      string `json:"skip"`  // why it is not counted, empty when it is
	Store     string `json:"store"` // "play" or "appstore" when they went on
	Installed bool   `json:"installed"`
}

type LinkClicks struct {
	Clicks []LinkClick `json:"clicks"`
	More   bool        `json:"more"`
}

const linkClicksPage = 50

// GetLinkClicks lists the newest arrivals before the given one. Repeats and the
// operator's own taps are listed with the reason, so a test never vanishes.
func (s *Service) GetLinkClicks(ctx context.Context, filter LinkFilter, before int64, robots bool) (LinkClicks, error) {
	page := LinkClicks{Clicks: []LinkClick{}}
	rows, err := s.pool.Query(ctx, `
		SELECT v.id, v.visited_at, v.link_id, COALESCE(l.key, lower(v.source), ''), COALESCE(l.title, ''), COALESCE(l.channel, ''),
		       COALESCE(v.country, ''), COALESCE(v.os, 'other'), COALESCE(v.app, 'other'), COALESCE(v.referrer, ''),
		       v.scanned, COALESCE(v.skip, ''),
		       COALESCE(CASE WHEN v.kind = 'click' THEN v.detail END, (
		         SELECT MAX(s.detail) FROM web_visits s WHERE s.click_id = v.click_id AND s.kind = 'store_click'), ''),
		       v.claimed_by_install_id IS NOT NULL OR EXISTS (
		         SELECT 1 FROM web_visits c WHERE c.click_id = v.click_id AND c.claimed_by_install_id IS NOT NULL)
		FROM web_visits v LEFT JOIN links l ON l.id = v.link_id
		WHERE v.arrival AND ($1 = 0 OR v.link_id = $1) AND ($2 = '' OR l.campaign = $2) AND ($3 = '' OR l.channel = $3)
		  AND ($4 = 0 OR v.id < $4) AND ($5 OR v.skip IS DISTINCT FROM 'bot')
		ORDER BY v.id DESC LIMIT $6
	`, filter.Link, filter.Campaign, filter.Channel, before, robots, linkClicksPage+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var c LinkClick
		var at time.Time
		if err := rows.Scan(&c.ID, &at, &c.LinkID, &c.Key, &c.Title, &c.Channel, &c.Country, &c.OS, &c.App, &c.Referrer,
			&c.Scanned, &c.Skip, &c.Store, &c.Installed); err != nil {
			return page, err
		}
		c.At, c.Referrer = at.UTC().Format(time.RFC3339), refererSite(c.Referrer)
		page.Clicks = append(page.Clicks, c)
	}
	if len(page.Clicks) > linkClicksPage {
		page.Clicks, page.More = page.Clicks[:linkClicksPage], true
	}
	return page, rows.Err()
}

// ---------- handlers, mounted behind httpx.AdminKeyMiddleware ----------

func linkFilter(query url.Values) (LinkFilter, bool) {
	filter := LinkFilter{Campaign: query.Get("campaign"), Channel: query.Get("channel")}
	if query.Has("link") {
		id, err := strconv.ParseInt(query.Get("link"), 10, 64)
		if err != nil || id <= 0 {
			return filter, false
		}
		filter.Link = id
	}
	return filter, true
}

// Links — GET /v1/admin/links?days=1|7|30|90|365|0&link=&campaign=&channel=.
// No days means 30, and 0 is everything since the first link.
func (h *Handler) Links(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	days := 30
	if query.Has("days") {
		var err error
		days, err = strconv.Atoi(query.Get("days"))
		if err != nil || !slices.Contains([]int{0, 1, 7, 30, 90, 365}, days) {
			httpx.Error(w, http.StatusBadRequest, "days must be 0, 1, 7, 30, 90 or 365")
			return
		}
	}
	filter, ok := linkFilter(query)
	if !ok {
		httpx.Error(w, http.StatusBadRequest, "invalid link")
		return
	}
	report, err := h.svc.GetLinks(r.Context(), days, filter)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "links query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, report)
}

// LinkClicks — GET /v1/admin/links/clicks?link=&campaign=&channel=&before=&robots=1.
func (h *Handler) LinkClicks(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	filter, ok := linkFilter(query)
	var before int64
	if query.Has("before") {
		var err error
		before, err = strconv.ParseInt(query.Get("before"), 10, 64)
		ok = ok && err == nil && before > 0
	}
	if !ok {
		httpx.Error(w, http.StatusBadRequest, "invalid link or position")
		return
	}
	page, err := h.svc.GetLinkClicks(r.Context(), filter, before, query.Get("robots") == "1")
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "clicks query failed")
		return
	}
	httpx.JSON(w, http.StatusOK, page)
}
