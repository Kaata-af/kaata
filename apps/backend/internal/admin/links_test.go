package admin

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/testutil"
)

// linksAPI sends requests the way the admin page does.
func linksAPI(t *testing.T, svc *Service) func(method, path, body string, status int, into any) string {
	t.Helper()
	h := NewHandler(svc)
	r := chi.NewRouter()
	r.Get("/v1/admin/links", h.Links)
	r.Get("/v1/admin/links/clicks", h.LinkClicks)
	r.Post("/v1/admin/links", h.CreateLinks)
	r.Put("/v1/admin/links/{id}", h.UpdateLink)
	r.Post("/v1/admin/links/{id}/archive", h.ArchiveLink)
	r.Post("/v1/admin/links/{id}/delete", h.DeleteLink)
	return func(method, path, body string, status int, into any) string {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		if w.Code != status {
			t.Fatalf("%s %s %s = %d, want %d: %s", method, path, body, w.Code, status, w.Body)
		}
		if into != nil {
			if err := json.Unmarshal(w.Body.Bytes(), into); err != nil {
				t.Fatal(err)
			}
		}
		var refused struct {
			Code string `json:"error_code"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &refused)
		return refused.Code
	}
}

func linkRow(t *testing.T, report LinksReport, key string) LinkReportRow {
	t.Helper()
	for _, row := range report.Links {
		if row.Key == key {
			return row
		}
	}
	t.Fatalf("no link %q", key)
	return LinkReportRow{}
}

func TestLinksAreSavedEditedAndNeverBreak(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	call := linksAPI(t, NewService(pool, nil, nil))
	const at = "/v1/admin/links"

	// One post, shared in two places at once.
	var made struct{ Links []Link }
	call("POST", at, `{"title":" عید ۱۴۰۵ ","campaign":"Eid","target":"page","target_value":"/hawala","note":"",
		"links":[{"key":"Eid-FB","channel":"facebook"},{"key":"eid-tt","channel":"tiktok"}]}`, 200, &made)
	if len(made.Links) != 2 || made.Links[0].Key != "eid-fb" || made.Links[0].Title != "عید ۱۴۰۵" || made.Links[1].Channel != "tiktok" {
		t.Fatalf("saved = %+v", made)
	}
	one := fmt.Sprintf("%s/%d", at, made.Links[0].ID)

	// Two links with one name would send two audiences to one place. Nothing of
	// a refused request may stay behind.
	if code := call("POST", at, `{"title":"x","campaign":"","target":"download","target_value":"","note":"",
		"links":[{"key":"new-one","channel":"sms"},{"key":"EID-tt","channel":"sms"}]}`, 409, nil); code != "link_taken" {
		t.Fatalf("code = %q", code)
	}
	var saved int
	if err := pool.QueryRow(t.Context(), `SELECT COUNT(*) FROM links WHERE key = 'new-one'`).Scan(&saved); err != nil || saved != 0 {
		t.Fatalf("half a request was saved: %d %v", saved, err)
	}
	for name, body := range map[string]string{
		"no title":         `{"title":" ","campaign":"","target":"download","target_value":"","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"no links":         `{"title":"x","campaign":"","target":"download","target_value":"","note":"","links":[]}`,
		"name with spaces": `{"title":"x","campaign":"","target":"download","target_value":"","note":"","links":[{"key":"a b","channel":"sms"}]}`,
		"unknown place":    `{"title":"x","campaign":"","target":"download","target_value":"","note":"","links":[{"key":"a","channel":"radio"}]}`,
		"unknown field":    `{"title":"x","campagne":"","target":"download","target_value":"","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"script address":   `{"title":"x","campaign":"","target":"url","target_value":"javascript:alert(1)","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"plain http":       `{"title":"x","campaign":"","target":"url","target_value":"http://example.com","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"another site":     `{"title":"x","campaign":"","target":"page","target_value":"//example.com/x","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"a loop":           `{"title":"x","campaign":"","target":"page","target_value":"/go/a","note":"","links":[{"key":"a","channel":"sms"}]}`,
		"not a chat":       `{"title":"x","campaign":"","target":"whatsapp","target_value":"https://wa.me/abc","note":"","links":[{"key":"a","channel":"sms"}]}`,
	} {
		if code := call("POST", at, body, 400, nil); code != "link_invalid" {
			t.Errorf("%s: code = %q", name, code)
		}
	}

	// The destination of a printed code can change. Its name cannot.
	var edited Link
	call("PUT", one, `{"title":"Eid","campaign":"","channel":"instagram","target":"whatsapp","target_value":"https://wa.me/93781696644?text=%D8%B3%D9%84%D8%A7%D9%85","note":"poster"}`, 200, &edited)
	if edited.Key != "eid-fb" || edited.Channel != "instagram" || edited.Target != "whatsapp" || edited.Note != "poster" {
		t.Fatalf("edited = %+v", edited)
	}
	call("PUT", one, `{"key":"other","title":"Eid","campaign":"","channel":"instagram","target":"download","target_value":"","note":""}`, 400, nil)
	call("PUT", at+"/999999", `{"title":"Eid","campaign":"","channel":"instagram","target":"download","target_value":"","note":""}`, 404, nil)

	var archived Link
	call("POST", one+"/archive", `{"archived":true}`, 200, &archived)
	if !archived.Archived {
		t.Fatal("not archived")
	}
	call("POST", one+"/archive", `{"archived":false}`, 200, &archived)
	if archived.Archived {
		t.Fatal("not brought back")
	}

	// A robot's look is no reason to keep a mistake. A person's tap is.
	if _, err := pool.Exec(t.Context(), `INSERT INTO web_visits (kind, source, link_id, arrival, skip) VALUES ('click', 'eid-fb', $1, TRUE, 'bot')`, edited.ID); err != nil {
		t.Fatal(err)
	}
	two := fmt.Sprintf("%s/%d", at, made.Links[1].ID)
	if _, err := pool.Exec(t.Context(), `INSERT INTO web_visits (kind, source, link_id, arrival) VALUES ('click', 'eid-tt', $1, TRUE)`, made.Links[1].ID); err != nil {
		t.Fatal(err)
	}
	if code := call("POST", two+"/delete", ``, 409, nil); code != "link_in_use" {
		t.Fatalf("code = %q", code)
	}
	call("POST", one+"/delete", ``, 200, nil)
	call("POST", one+"/delete", ``, 404, nil)
	call("GET", at+"?days=8", ``, 400, nil)
	call("GET", at+"?link=x", ``, 400, nil)
	call("GET", at+"/clicks?before=-1", ``, 400, nil)
}

func seedLinkVisit(t *testing.T, pool *pgxpool.Pool, at, kind, source, detail, skip string) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO web_visits (kind, source, detail, skip, arrival, link_id, country, os, app, referrer, ip, visited_at)
		VALUES ($1, NULLIF($2, ''), NULLIF($3, ''), NULLIF($4, ''), $1 = 'click', (SELECT id FROM links WHERE key = lower($2)),
		        'AF', 'android', 'facebook', 'https://lm.facebook.com', '192.0.2.1', $5)`, kind, source, detail, skip, at); err != nil {
		t.Fatal(err)
	}
}

func TestLinksReportFollowsPeopleFromTheTapToTheMoney(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	ctx := t.Context()
	operator := seedActivityAccount(t, pool)
	svc := NewService(pool, []string{operator}, []string{"203.0.113.9"})
	// Thursday 11:00 in Kabul.
	now := activityTime(t, "2026-12-24T06:30:00Z")
	svc.now = func() time.Time { return now }
	call := linksAPI(t, svc)
	call("POST", "/v1/admin/links", `{"title":"Eid","campaign":"Eid","target":"download","target_value":"","note":"",
		"links":[{"key":"eid-fb","channel":"facebook"},{"key":"eid-tt","channel":"tiktok"}]}`, 200, nil)

	seedLinkVisit(t, pool, "2026-12-24T05:00:00Z", "click", "eid-fb", "", "")    // today
	seedLinkVisit(t, pool, "2026-12-24T05:01:00Z", "click", "eid-fb", "", "bot") // a preview
	seedLinkVisit(t, pool, "2026-12-24T05:02:00Z", "click", "eid-fb", "", "own") // his own phone
	seedLinkVisit(t, pool, "2026-12-24T05:03:00Z", "store_click", "eid-fb", "play", "")
	seedLinkVisit(t, pool, "2026-12-23T19:31:00Z", "click", "eid-tt", "play", "") // one minute into today, straight to the store
	seedLinkVisit(t, pool, "2026-12-23T19:29:00Z", "click", "eid-tt", "", "")     // one minute before midnight
	seedLinkVisit(t, pool, "2026-12-23T05:00:00Z", "click", "eid-fb", "", "")     // yesterday morning
	seedLinkVisit(t, pool, "2026-12-23T12:00:00Z", "click", "eid-fb", "", "")     // yesterday, later than now
	seedLinkVisit(t, pool, "2026-12-24T04:00:00Z", "click", "Old-Flyer", "", "")  // a tag nobody saved
	seedLinkVisit(t, pool, "2026-12-24T04:00:00Z", "visit", "", "", "")           // somebody without a link
	if _, err := pool.Exec(ctx, `INSERT INTO web_visits (kind, ip, visited_at) VALUES ('visit', '203.0.113.9', '2026-12-24T04:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO web_visit_days (day, source, arrivals, store) VALUES ('2026-05-01', 'eid-fb', 40, 9), ('2026-05-01', 'old-flyer', 7, 0)`); err != nil {
		t.Fatal(err)
	}

	install := func(account *string, at, key, method string) string {
		t.Helper()
		id := seedActivityInstall(t, pool, account, at)
		if _, err := pool.Exec(ctx, `UPDATE installs SET platform = 'android', source = $2, attribution_method = $3,
			link_id = (SELECT id FROM links WHERE key = $2), link_method = CASE WHEN EXISTS (SELECT 1 FROM links WHERE key = $2) THEN $3 END
			WHERE install_id = $1`, id, key, method); err != nil {
			t.Fatal(err)
		}
		return id
	}
	account := func(created string) string {
		t.Helper()
		id := seedActivityAccount(t, pool)
		if _, err := pool.Exec(ctx, `UPDATE accounts SET created_at = $2 WHERE id = $1`, id, created); err != nil {
			t.Fatal(err)
		}
		return id
	}
	pay := func(account, at string, minor int, cancelled bool) {
		t.Helper()
		if _, err := pool.Exec(ctx, `
			INSERT INTO web_pro_manual_payments (id, account_id, plan_id, amount_minor, currency, duration_months, method, reference,
			  recorded_at, subscription_expires_at, cancelled_at, cancel_kind, cancel_note)
			VALUES (gen_random_uuid(), $1, 'web_pro_monthly', $3, 'AFN', 1, 'cash', gen_random_uuid()::text, $2, $2::timestamptz + INTERVAL '30 days',
			  CASE WHEN $4 THEN NOW() END, CASE WHEN $4 THEN 'test' END, CASE WHEN $4 THEN 'a test' END)`, account, at, minor, cancelled); err != nil {
			t.Fatal(err)
		}
	}

	// A customer who came with the post, signed up and pays every month.
	buyer := account("2026-12-24T05:20:00Z")
	install(&buyer, "2026-12-24T05:10:00Z", "eid-fb", "play_referrer")
	pay(buyer, "2026-12-24T05:30:00Z", 20000, false)
	pay(buyer, "2026-12-24T05:40:00Z", 20000, false)
	pay(buyer, "2026-12-24T05:50:00Z", 200000, true)
	// The same customer's second phone is an installation, not a new customer.
	install(&buyer, "2026-12-24T05:55:00Z", "eid-tt", "ip_match")
	// An old customer who installs again through a post stays an old customer.
	old := account("2026-01-01T00:00:00Z")
	install(&old, "2026-12-24T05:10:00Z", "eid-tt", "play_referrer")
	pay(old, "2026-12-24T05:30:00Z", 200000, false)
	// A web account that named its link, and later installed through another.
	web := account("2026-12-24T01:00:00Z")
	if _, err := pool.Exec(ctx, `INSERT INTO account_sources (account_id, source, link_id) SELECT $1, 'eid-tt', id FROM links WHERE key = 'eid-tt'`, web); err != nil {
		t.Fatal(err)
	}
	install(&web, "2026-12-24T02:00:00Z", "eid-fb", "ip_match")
	// The operator tries everything himself.
	install(&operator, "2026-12-24T05:10:00Z", "eid-fb", "play_referrer")
	pay(operator, "2026-12-24T05:30:00Z", 200000, false)
	install(nil, "2026-12-20T05:00:00Z", "old-flyer", "ip_match")

	var today LinksReport
	call("GET", "/v1/admin/links?days=1", ``, 200, &today)
	facebook, tiktok := linkRow(t, today, "eid-fb"), linkRow(t, today, "eid-tt")
	if want := (LinkCounts{Clicks: 1, Store: 1, Installs: 2, Signups: 1, Gold: 1, GoldMinor: 40000}); facebook.Period != want {
		t.Errorf("facebook today = %+v, want %+v", facebook.Period, want)
	}
	if want := (LinkCounts{Clicks: 43, Store: 10, Installs: 2, Signups: 1, Gold: 1, GoldMinor: 40000}); facebook.AllTime != want {
		t.Errorf("facebook ever = %+v, want %+v", facebook.AllTime, want)
	}
	if want := (LinkCounts{Clicks: 1, Store: 1, Installs: 2, Signups: 1}); tiktok.Period != want {
		t.Errorf("tiktok today = %+v, want %+v", tiktok.Period, want)
	}
	if facebook.LastClickAt == nil || *facebook.LastClickAt != "2026-12-24T05:00:00Z" {
		t.Errorf("last click = %v", facebook.LastClickAt)
	}
	if want := (LinkCounts{Clicks: 2, Store: 2, Installs: 4, Signups: 2, Gold: 1, GoldMinor: 40000}); today.Total != want {
		t.Errorf("total = %+v, want %+v", today.Total, want)
	}
	// A morning is compared with a morning.
	if today.Previous == nil || *today.Previous != (LinkCounts{Clicks: 1}) {
		t.Errorf("yesterday until 11:00 = %+v", today.Previous)
	}
	if today.ExactInstalls != 2 || today.Skipped["bot"] != 1 || today.Skipped["own"] != 1 {
		t.Errorf("exact %d, skipped %v", today.ExactInstalls, today.Skipped)
	}
	if len(today.Points) != 12 || today.Points[0].At != "2026-12-24T00" || today.Points[0].Clicks != 1 || today.Points[9].Clicks != 1 || today.Points[11].At != "2026-12-24T11" {
		t.Errorf("hours = %+v", today.Points)
	}
	if want := (SiteCounts{Visits: 1, Store: 1}); today.Site != want {
		t.Errorf("website = %+v, want %+v", today.Site, want)
	}
	if fmt.Sprint(today.Countries, today.Systems, today.Apps, today.Referrers) != "[{AF 2}] [{android 2}] [{facebook 2}] [{facebook.com 2}]" {
		t.Errorf("audience = %v %v %v %v", today.Countries, today.Systems, today.Apps, today.Referrers)
	}
	if len(today.Tags) != 1 || today.Tags[0].Key != "old-flyer" || today.Tags[0].AllTime != (LinkCounts{Clicks: 8, Installs: 1}) {
		t.Errorf("tags = %+v", today.Tags)
	}

	var week LinksReport
	call("GET", "/v1/admin/links?days=7&channel=facebook", ``, 200, &week)
	if week.Total.Clicks != 3 || len(week.Points) != 7 || week.Points[6].At != "2026-12-24" || week.Points[5].Clicks != 2 {
		t.Errorf("facebook this week = %+v %+v", week.Total, week.Points)
	}
	var ever LinksReport
	call("GET", fmt.Sprintf("/v1/admin/links?days=0&link=%d", facebook.ID), ``, 200, &ever)
	if ever.Previous != nil || ever.Total.Clicks != 43 || ever.Points[0].At != "2026-05-01" || ever.Points[0].Clicks != 40 {
		t.Errorf("since the first click = %+v %+v", ever.Total, ever.Points[0])
	}

	// Saving the old tag brings its history along.
	call("POST", "/v1/admin/links", `{"title":"Old flyer","campaign":"","target":"download","target_value":"","note":"","links":[{"key":"old-flyer","channel":"flyer"}]}`, 200, nil)
	var after LinksReport
	call("GET", "/v1/admin/links?days=30", ``, 200, &after)
	if row := linkRow(t, after, "old-flyer"); len(after.Tags) != 0 || row.AllTime != (LinkCounts{Clicks: 8, Installs: 1}) || row.Period != (LinkCounts{Clicks: 1, Installs: 1}) {
		t.Errorf("saved tag = %+v, tags %+v", row, after.Tags)
	}
}

func TestLinkClicksShowEveryTap(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	call := linksAPI(t, NewService(pool, nil, []string{"192.0.2.1"}))
	call("POST", "/v1/admin/links", `{"title":"Eid","campaign":"Eid","target":"download","target_value":"","note":"","links":[{"key":"eid-fb","channel":"facebook"}]}`, 200, nil)
	click, install := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	seedLinkVisit(t, pool, "2026-12-24T05:00:00Z", "click", "eid-fb", "", "")
	if _, err := pool.Exec(t.Context(), `UPDATE web_visits SET click_id = $1`, click); err != nil {
		t.Fatal(err)
	}
	seedLinkVisit(t, pool, "2026-12-24T05:01:00Z", "store_click", "eid-fb", "play", "")
	if _, err := pool.Exec(t.Context(), `UPDATE web_visits SET click_id = $1, claimed_by_install_id = $2 WHERE kind = 'store_click'`, click, install); err != nil {
		t.Fatal(err)
	}
	seedLinkVisit(t, pool, "2026-12-24T05:02:00Z", "click", "eid-fb", "", "own")
	seedLinkVisit(t, pool, "2026-12-24T05:03:00Z", "click", "eid-fb", "", "bot")
	seedLinkVisit(t, pool, "2026-12-24T05:04:00Z", "click", "typed-by-hand", "", "")

	var page LinkClicks
	call("GET", "/v1/admin/links/clicks", ``, 200, &page)
	if len(page.Clicks) != 3 || page.More || page.Clicks[0].Key != "typed-by-hand" || page.Clicks[0].LinkID != nil || page.Clicks[1].Skip != "own" {
		t.Fatalf("clicks = %+v", page)
	}
	first := page.Clicks[2]
	if first.Title != "Eid" || first.Store != "play" || !first.Installed || first.Country != "AF" || first.Referrer != "facebook.com" || first.At != "2026-12-24T05:00:00Z" {
		t.Fatalf("first click = %+v", first)
	}
	call("GET", "/v1/admin/links/clicks?robots=1&campaign=Eid", ``, 200, &page)
	if len(page.Clicks) != 3 || page.Clicks[0].Skip != "bot" {
		t.Fatalf("with robots = %+v", page)
	}
	call("GET", fmt.Sprintf("/v1/admin/links/clicks?before=%d", page.Clicks[1].ID), ``, 200, &page)
	if len(page.Clicks) != 1 || page.Clicks[0].ID != first.ID {
		t.Fatalf("older = %+v", page)
	}
	if _, err := pool.Exec(t.Context(), `INSERT INTO web_visits (kind, source, arrival) SELECT 'click', 'x', TRUE FROM generate_series(1, 60)`); err != nil {
		t.Fatal(err)
	}
	call("GET", "/v1/admin/links/clicks", ``, 200, &page)
	if len(page.Clicks) != 50 || !page.More {
		t.Fatalf("a full page = %d, more %v", len(page.Clicks), page.More)
	}
}
