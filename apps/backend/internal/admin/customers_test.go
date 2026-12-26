package admin

import (
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/testutil"
)

// customersAPI sends requests the way the admin page does.
func customersAPI(t *testing.T, svc *Service) func(method, path, body string, status int, into any) {
	t.Helper()
	h := NewHandler(svc)
	r := chi.NewRouter()
	r.Get("/v1/admin/today", h.Today)
	r.Get("/v1/admin/product-usage", h.ProductUsage)
	r.Post("/v1/admin/customers/task", h.Task)
	r.Get("/v1/admin/customers/messages", h.CustomerMessages)
	r.Post("/v1/admin/outreach/setting", h.OutreachSetting)
	r.Get("/v1/admin/customers/{account_id}", h.Customer)
	r.Post("/v1/admin/customers/{account_id}/notes", h.CustomerNote)
	r.Delete("/v1/admin/customers/{account_id}/notes/{note_id}", h.DeleteCustomerNote)
	r.Put("/v1/admin/customers/{account_id}/follow-up", h.CustomerFollowUp)
	return func(method, path, body string, status int, into any) {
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
	}
}

// bookWriter saves records the way a shop does, each with its own revision.
type bookWriter struct {
	t        *testing.T
	pool     *pgxpool.Pool
	revision int
}

func (b *bookWriter) exec(sql string, args ...any) {
	b.t.Helper()
	if _, err := b.pool.Exec(b.t.Context(), sql, args...); err != nil {
		b.t.Fatal(err)
	}
}

func (b *bookWriter) entry(vault, account, at, kind, stock string, base int) {
	b.t.Helper()
	b.revision++
	b.exec(`INSERT INTO book_transactions (vault_id, revision, id, base_revision, mutation_id, account_id, recorded_at, kind, amount_minor, currency,
		occurred_on, category, note, deleted, is_current, stock)
		VALUES ($1, $2, gen_random_uuid(), $3, gen_random_uuid(), $4, $5, $6, 12300, 'AFN', '2026-12-01', '', 'a secret note', FALSE, TRUE, $7)`,
		vault, b.revision+100, base, account, at, kind, stock)
}

func (b *bookWriter) cash(vault, account, at, kind string) {
	b.t.Helper()
	b.revision++
	b.exec(`INSERT INTO cashbook_records (vault_id, revision, kind, id, base_revision, mutation_id, account_id, recorded_at, data)
		VALUES ($1, $2::bigint, $3, $2::bigint::text, 0, gen_random_uuid(), $4, $5, '{}')`, vault, b.revision+100, kind, account, at)
}

func (b *bookWriter) product(vault, account, at string) {
	b.t.Helper()
	b.revision++
	b.exec(`INSERT INTO inventory_records (vault_id, revision, base_revision, mutation_id, account_id, recorded_at, kind, id, data)
		VALUES ($1, $2, 0, gen_random_uuid(), $3, $4, 'product', gen_random_uuid(), '{"name":"a secret product"}')`, vault, b.revision+100, account, at)
}

func (b *bookWriter) hawala(vault, account, at, direction string) {
	b.t.Helper()
	b.revision++
	b.exec(`INSERT INTO book_hawalas (vault_id, revision, id, account_id, recorded_at, data)
		SELECT $1::uuid, $2::bigint, id, $3::uuid, $4::timestamptz, jsonb_build_object('id', id, 'direction', $5::text, 'number', '7') FROM (SELECT gen_random_uuid() AS id) x`,
		vault, b.revision+100, account, at, direction)
}

func TestUsageStages(t *testing.T) {
	for _, tc := range []struct {
		days, sinceFirst, quiet int
		want                    string
	}{
		{1, 0, 0, "new"}, {1, 7, 7, "new"}, {2, 9, 8, "tried"}, {2, 90, 88, "tried"},
		{3, 14, 7, "new"}, {3, 15, 7, "active"}, {40, 60, 0, "active"},
		{3, 15, 8, "quiet"}, {40, 100, 30, "quiet"}, {40, 100, 31, "stopped"},
	} {
		if got := usageStage(tc.days, tc.sinceFirst, tc.quiet); got != tc.want {
			t.Errorf("%d days, first %d days ago, quiet for %d = %q, want %q", tc.days, tc.sinceFirst, tc.quiet, got, tc.want)
		}
	}
}

func TestProductUsageCountsWhatPeopleSaved(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	operator := seedActivityAccount(t, pool)
	svc := NewService(pool, []string{operator}, nil)
	now := activityTime(t, "2026-12-24T06:30:00Z") // Thursday 11:00 in Kabul
	svc.now = func() time.Time { return now }
	call := customersAPI(t, svc)
	book := &bookWriter{t: t, pool: pool}

	busy := seedOutreachAccount(t, pool, "Ahmad", "+93700111222")
	shop := seedOutreachVault(t, pool, busy, "Ahmad Store", "AFN")
	second := seedOutreachVault(t, pool, busy, "Ahmad Depot", "AFN")
	for _, at := range []string{"2026-12-24T05:00:00Z", "2026-12-23T05:00:00Z", "2026-12-20T05:00:00Z", "2026-12-01T05:00:00Z"} {
		book.entry(shop, busy, at, "expense", "[]", 0)
	}
	book.entry(shop, busy, "2026-12-23T19:31:00Z", "sale", `[{"id":"x"}]`, 0) // one minute into today, with products
	book.entry(shop, busy, "2026-12-23T19:29:00Z", "sale", `[]`, 3)           // a change, one minute before midnight
	book.cash(second, busy, "2026-10-30T05:00:00Z", "day")                    // 55 days ago
	book.hawala(shop, busy, "2026-12-10T05:00:00Z", "sent")                   // 14 days ago

	// Someone who looked at products twice, a long time ago.
	tried := seedOutreachAccount(t, pool, "Karim", "+93700111333")
	karim := seedOutreachVault(t, pool, tried, "Karim Shop", "AFN")
	book.product(karim, tried, "2026-08-01T05:00:00Z")
	book.product(karim, tried, "2026-08-02T05:00:00Z")

	// None of these are customers.
	for _, how := range []string{"operator", "excluded account", "excluded kaata", "deleted kaata", "closing account"} {
		id := operator
		if how != "operator" {
			id = seedOutreachAccount(t, pool, how, "")
		}
		vault := seedOutreachVault(t, pool, id, how, "AFN")
		switch how {
		case "excluded account":
			book.exec(`INSERT INTO outreach_exclusions (kind, id, reason) VALUES ('account', $1, 'test')`, id)
		case "excluded kaata":
			book.exec(`INSERT INTO outreach_exclusions (kind, id, reason) VALUES ('vault', $1, 'test')`, vault)
		case "deleted kaata":
			book.exec(`UPDATE vaults SET purged_at = NOW() WHERE vault_id = $1`, vault)
		case "closing account":
			book.exec(`UPDATE accounts SET pending_delete_at = NOW() + INTERVAL '30 days' WHERE id = $1`, id)
		}
		book.entry(vault, id, "2026-12-24T05:00:00Z", "sale", `[{"id":"x"}]`, 0)
	}

	var usage ProductUsage
	call("GET", "/v1/admin/product-usage", "", 200, &usage)
	if len(usage.Rows) != 4 || len(usage.People) != 2 || usage.Today != "2026-12-24" {
		t.Fatalf("rows %+v, people %+v, today %s", usage.Rows, usage.People, usage.Today)
	}
	row := func(account, product string) ProductUsageRow {
		t.Helper()
		for _, row := range usage.Rows {
			if row.AccountID == account && row.Product == product {
				return row
			}
		}
		t.Fatalf("no %s for %s", product, account)
		return ProductUsageRow{}
	}
	cash := row(busy, "roznamcha")
	if cash.Stage != "active" || cash.Days != 5 || cash.Records != 7 || cash.Days30 != 4 || cash.Records30 != 6 || cash.RecordsBefore != 1 ||
		cash.FirstAt != "2026-10-30T05:00:00Z" || cash.LastAt != "2026-12-24T05:00:00Z" || cash.Weeks[11] != 5 || cash.Weeks[8] != 1 || cash.Weeks[4] != 1 {
		t.Fatalf("roznamcha = %+v", cash)
	}
	if parts := cash.Parts; parts["expense"] != 4 || parts["sale"] != 1 || parts["edit"] != 1 || parts["count"] != 1 || len(parts) != 4 {
		t.Fatalf("parts = %v", parts)
	}
	if !slices.Equal(cash.Kaatas, []string{"Ahmad Store", "Ahmad Depot"}) {
		t.Fatalf("the busiest kaata comes first: %v", cash.Kaatas)
	}
	if stock := row(busy, "inventory"); stock.Stage != "new" || stock.Records != 1 || stock.Parts["stock_sale"] != 1 {
		t.Fatalf("a sale of products is inventory too: %+v", stock)
	}
	if hawala := row(busy, "hawala"); hawala.Parts["sent"] != 1 || hawala.Stage != "tried" {
		t.Fatalf("hawala = %+v", hawala)
	}
	if stock := row(tried, "inventory"); stock.Stage != "tried" || stock.Days != 2 || stock.Days30 != 0 || len(stock.Parts) != 0 {
		t.Fatalf("tried = %+v", stock)
	}
	inventory, roznamcha := usage.Products[0], usage.Products[1]
	if inventory.Product != "inventory" || inventory.Ever != 2 || inventory.Active7 != 1 || inventory.Active30 != 1 || inventory.New30 != 1 ||
		inventory.Stages["tried"] != 1 || inventory.Daily[89] != 1 || inventory.Daily[88] != 0 {
		t.Fatalf("inventory = %+v", inventory)
	}
	if roznamcha.Active7 != 1 || roznamcha.Active7Before != 0 || roznamcha.Active30Before != 1 || roznamcha.New30 != 0 || roznamcha.Daily[34] != 1 || roznamcha.Daily[88] != 1 {
		t.Fatalf("roznamcha = %+v", roznamcha)
	}
	if person := usage.People[busy]; person.Name != "Ahmad" || person.Phone != "+93700111222" {
		t.Fatalf("person = %+v", person)
	}
	// What is in the books stays there.
	raw, _ := json.Marshal(usage)
	if strings.Contains(string(raw), "secret") || strings.Contains(string(raw), "12300") {
		t.Fatal("the report must not carry notes, products or amounts")
	}
}

func TestCustomerPageRemembersNotesAndFollowUps(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, nil, nil)
	now := activityTime(t, "2026-12-24T06:30:00Z")
	svc.now = func() time.Time { return now }
	call := customersAPI(t, svc)
	book := &bookWriter{t: t, pool: pool}

	id := seedOutreachAccount(t, pool, "Ahmad", "")
	other := seedOutreachAccount(t, pool, "Karim", "")
	phone := seedOutreachInstall(t, pool, &id, "2026-12-23T05:00:00Z", "+93 0700 111 222", "Ahmad", "Ahmad Store")
	book.exec(`UPDATE installs SET platform = 'android', app_version = '3.1.0', app_locale = 'fa', device_locale = 'en', device_model = 'Redmi 9A', has_onboarded = TRUE, check_in_count = 9,
		source = 'eid-fb', attribution_method = 'ip_match' WHERE install_id = $1`, phone)
	book.exec(`INSERT INTO links (key, title, channel, target) VALUES ('eid-fb', 'Eid', 'facebook', 'download')`)
	book.exec(`INSERT INTO install_active_days (install_id, active_date) VALUES ($1, '2026-12-23'), ($1, '2026-12-20'), ($1, '2026-07-01') ON CONFLICT DO NOTHING`, phone)
	book.exec(`INSERT INTO web_workspace_days (install_id, account_id, active_day, last_seen_at) VALUES ($1, $2, '2026-12-24', '2026-12-24T05:00:00Z')`, phone, id)
	book.exec(`INSERT INTO outreach_contacts (phone_e164, status, contacted_at) VALUES ('+93700111222', 'replied', '2026-12-01T05:00:00Z')`)
	book.exec(`INSERT INTO web_pro_manual_grants (id, account_id, granted_at, expires_at, reason) VALUES (gen_random_uuid(), $1, '2026-12-01', '2027-01-01T00:00:00Z', 'gift')`, id)
	path := "/v1/admin/customers/" + id

	var page Customer
	call("GET", path, "", 200, &page)
	if p := page.Person; p.Name != "Ahmad" || p.Shop != "Ahmad Store" || p.Phone != "+93700111222" || p.Locale != "fa" ||
		p.LastSeen != "2026-12-24T05:00:00Z" || p.GoldKind != "gift" || p.GoldUntil != "2027-01-01T00:00:00Z" || p.MessagedAt != "" {
		t.Fatalf("person = %+v", p)
	}
	if page.Source == nil || page.Source.Title != "Eid" || page.Source.Channel != "facebook" || page.Source.Method != "ip_match" {
		t.Fatalf("source = %+v", page.Source)
	}
	if len(page.Devices) != 1 || page.Devices[0].Platform != "android" || page.Devices[0].Openings != 9 || page.Devices[0].Name != "Redmi 9A" || page.Devices[0].Locale != "fa" || page.OutreachStatus != "replied" {
		t.Fatalf("page = %+v", page)
	}
	if !slices.Equal(page.ActiveDays, []string{"2026-12-24", "2026-12-23", "2026-12-20"}) {
		t.Fatalf("active days = %v", page.ActiveDays)
	}
	// What the browser itself said beats a guess from the network.
	book.exec(`INSERT INTO account_sources (account_id, source) VALUES ($1, 'old-tag')`, id)
	call("GET", path, "", 200, &page)
	if page.Source.Key != "old-tag" || page.Source.Method != "browser" || page.Source.Title != "" {
		t.Fatalf("source = %+v", page.Source)
	}

	var note CustomerNote
	call("POST", path+"/notes", `{"kind":"note","body":"  Wants help with the scale.  "}`, 200, &note)
	call("POST", path+"/notes", `{"kind":"whatsapp","body":"Gold ends soon"}`, 200, nil)
	call("PUT", path+"/follow-up", `{"due_on":"2026-12-26","reason":"Call about the scale"}`, 200, nil)
	call("PUT", path+"/follow-up", `{"due_on":"2026-12-27","reason":"Call about the scale"}`, 200, nil) // replaces it
	call("GET", path, "", 200, &page)
	if p := page.Person; p.LastNote != "Wants help with the scale." || p.MessagedAt == "" || p.FollowUpOn != "2026-12-27" || p.FollowUpReason != "Call about the scale" {
		t.Fatalf("person = %+v", p)
	}
	if len(page.Notes) != 2 || page.Notes[0].Kind != "whatsapp" || page.Notes[1].ID != note.ID {
		t.Fatalf("notes = %+v", page.Notes)
	}
	for _, refused := range [][3]string{
		{"POST", path + "/notes", `{"kind":"done","body":"x"}`},
		{"POST", path + "/notes", `{"kind":"note","body":"  "}`},
		{"POST", path + "/notes", `{"kind":"note","body":"x","extra":1}`},
		{"PUT", path + "/follow-up", `{"due_on":"2026-12-23","reason":""}`},
		{"PUT", path + "/follow-up", `{"due_on":"2030-12-23","reason":""}`},
		{"PUT", path + "/follow-up", `{"due_on":"soon","reason":""}`},
		{"GET", "/v1/admin/customers/nobody", ""},
	} {
		call(refused[0], refused[1], refused[2], 400, nil)
	}
	nobody := "/v1/admin/customers/" + uuid.NewString()
	call("GET", nobody, "", 404, nil)
	call("POST", nobody+"/notes", `{"kind":"note","body":"x"}`, 404, nil)
	call("PUT", nobody+"/follow-up", `{"due_on":"2026-12-26","reason":""}`, 404, nil)
	// A note belongs to one customer, and the record of a message stays.
	call("DELETE", "/v1/admin/customers/"+other+"/notes/"+jsonNumber(note.ID), "", 404, nil)
	call("DELETE", path+"/notes/"+jsonNumber(page.Notes[0].ID), "", 404, nil)
	call("DELETE", path+"/notes/"+jsonNumber(note.ID), "", 200, nil)
	call("PUT", path+"/follow-up", `{"due_on":"","reason":""}`, 200, nil)
	call("GET", path, "", 200, &page)
	if len(page.Notes) != 1 || page.Person.FollowUpOn != "" || page.Person.LastNote != "" {
		t.Fatalf("page = %+v", page)
	}
	// The operator's own wording is kept for the next message.
	var messages CustomerMessages
	call("POST", "/v1/admin/outreach/setting", `{"key":"message.gold_ending.fa","value":"سلام {name}"}`, 200, nil)
	call("POST", "/v1/admin/outreach/setting", `{"key":"pref.customer_lang","value":"fa"}`, 200, nil)
	call("GET", "/v1/admin/customers/messages", "", 200, &messages)
	if len(messages.Messages) != 1 || messages.Messages["message.gold_ending.fa"] != "سلام {name}" || messages.Lang != "fa" {
		t.Fatalf("messages = %+v", messages)
	}
	// Outreach knows about the message, so Open next does not write again.
	res, err := svc.GetOutreach(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if contact := findOutreach(t, res, "+93700111222"); contact.CustomerMessagedAt != "2026-12-24T06:30:00Z" || contact.Outreach.NeverMessaged {
		t.Fatalf("contact = %+v", contact)
	}

	// Deleting the account takes everything written about it along.
	call("PUT", path+"/follow-up", `{"due_on":"2026-12-26","reason":"x"}`, 200, nil)
	call("POST", "/v1/admin/customers/task", `{"key":"welcome:`+id+`","account_id":"`+id+`","action":"done"}`, 200, nil)
	book.exec(`UPDATE installs SET account_id = NULL WHERE account_id = $1`, id)
	book.exec(`DELETE FROM accounts WHERE id = $1`, id)
	var left int
	if err := pool.QueryRow(t.Context(), `SELECT (SELECT COUNT(*) FROM customer_notes) + (SELECT COUNT(*) FROM customer_follow_ups) + (SELECT COUNT(*) FROM operator_tasks)`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("%d rows left, %v", left, err)
	}
}

func jsonNumber(id int64) string {
	raw, _ := json.Marshal(id)
	return string(raw)
}

func TestTodayListsWhatToDoNext(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	operator := seedActivityAccount(t, pool)
	svc := NewService(pool, []string{operator}, nil)
	now := activityTime(t, "2026-12-24T06:30:00Z") // Thursday 11:00 in Kabul
	svc.now = func() time.Time { return now }
	call := customersAPI(t, svc)
	book := &bookWriter{t: t, pool: pool}
	person := func(name string) string { return seedOutreachAccount(t, pool, name, "") }
	seen := func(id, at string) {
		t.Helper()
		seedActivityInstall(t, pool, &id, at)
	}
	gold := func(id, until string) {
		t.Helper()
		book.exec(`INSERT INTO web_pro_subscriptions (account_id, valid_until) VALUES ($1, $2)`, id, until)
	}
	order := func(id, at, status string) string {
		t.Helper()
		orderID := uuid.NewString()
		book.exec(`INSERT INTO web_pro_orders (id, account_id, request_id, plan_id, amount_minor, duration_months, item_name, return_origin, status, created_at, updated_at, paid_at)
			VALUES ($1, $2, gen_random_uuid(), 'web_pro_monthly', 20000, 1, 'Gold', 'https://kaata.af', $3, $4, $4, CASE WHEN $3 = 'paid' THEN $4::timestamptz END)`, orderID, id, status, at)
		return orderID
	}
	pay := func(id, at string) {
		t.Helper()
		book.exec(`INSERT INTO web_pro_manual_payments (id, account_id, plan_id, amount_minor, currency, duration_months, method, reference, recorded_at, subscription_expires_at)
			VALUES (gen_random_uuid(), $1, 'web_pro_monthly', 20000, 'AFN', 1, 'cash', gen_random_uuid()::text, $2, $2::timestamptz + INTERVAL '30 days')`, id, at)
	}

	promised := person("promised")
	call("PUT", "/v1/admin/customers/"+promised+"/follow-up", `{"due_on":"2026-12-24","reason":"Send the video"}`, 200, nil)
	future := person("future")
	call("PUT", "/v1/admin/customers/"+future+"/follow-up", `{"due_on":"2026-12-25","reason":""}`, 200, nil)

	stopped := person("left the payment page")
	order(stopped, "2026-12-23T05:00:00Z", "pending")
	checkout := order(stopped, "2026-12-23T06:00:00Z", "pending") // only the newest one counts
	stillThere := person("is paying right now")
	order(stillThere, "2026-12-24T06:15:00Z", "pending")
	paidAfter := person("paid after all")
	order(paidAfter, "2026-12-20T05:00:00Z", "pending")
	pay(paidAfter, "2026-12-20T06:00:00Z")
	longAgo := person("forgot it")
	order(longAgo, "2026-12-10T05:00:00Z", "pending")

	ending := person("ending")
	gold(ending, "2026-12-27T06:30:00Z")
	seen(ending, "2026-12-24T05:00:00Z")
	ended := person("ended")
	gold(ended, "2026-12-20T06:30:00Z")
	longEnded := person("ended long ago")
	gold(longEnded, "2026-11-20T06:30:00Z")
	gift := person("gift")
	book.exec(`INSERT INTO web_pro_manual_grants (id, account_id, granted_at, expires_at, reason) VALUES (gen_random_uuid(), $1, '2026-12-01', '2026-12-26', 'gift')`, gift)
	renews := person("the App Store renews it")
	book.exec(`INSERT INTO kaata_store_customers (account_id, store, valid_until) VALUES ($1, 'app_store', '2026-12-26')`, renews)
	seen(gift, "2026-12-24T05:00:00Z")
	seen(renews, "2026-12-24T05:00:00Z")

	owes := person("owes")
	book.exec(`INSERT INTO web_pro_invoices (id, account_id, request_id, plan_id, amount_minor, currency, bill_to_name, bill_to_email, issued_at, due_on)
		VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'web_pro_yearly', 200000, 'AFN', 'Owes', '', '2026-12-20', '2026-12-23')`, owes)
	notYet := person("not due yet")
	book.exec(`INSERT INTO web_pro_invoices (id, account_id, request_id, plan_id, amount_minor, currency, bill_to_name, bill_to_email, issued_at, due_on)
		VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'web_pro_yearly', 200000, 'AFN', 'Not yet', '', '2026-12-20', '2026-12-24')`, notYet)

	fresh := person("fresh")
	pay(fresh, "2026-12-23T05:00:00Z")
	greeted := person("greeted")
	pay(greeted, "2026-12-23T05:00:00Z")
	call("POST", "/v1/admin/customers/"+greeted+"/notes", `{"kind":"whatsapp","body":"Welcome"}`, 200, nil)

	away := person("pays and stays away")
	gold(away, "2027-06-01T00:00:00Z")
	seen(away, "2026-12-10T05:00:00Z")

	wrote := func(name string, days ...string) string {
		t.Helper()
		id := person(name)
		vault := seedOutreachVault(t, pool, id, name, "AFN")
		for _, day := range days {
			book.entry(vault, id, day+"T05:00:00Z", "sale", "[]", 0)
		}
		return id
	}
	quiet := wrote("quiet", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12")
	wrote("too little to miss", "2026-12-11", "2026-12-12", "2026-12-13")
	lead := wrote("lead", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21")
	paying := wrote("has Gold already", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21")
	gold(paying, "2027-06-01T00:00:00Z")
	seen(paying, "2026-12-24T05:00:00Z")
	gold(operator, "2026-12-26T00:00:00Z")

	read := func() (Today, []string) {
		t.Helper()
		var today Today
		call("GET", "/v1/admin/today", "", 200, &today)
		got := []string{}
		for _, task := range today.Tasks {
			got = append(got, task.Kind+" "+today.People[task.AccountID].Name)
		}
		return today, got
	}
	today, got := read()
	want := []string{
		"follow_up promised", "checkout left the payment page", "gold_ending ending", "invoice owes", "gold_ended ended", "gift_ending gift",
		"welcome fresh", "gold_quiet pays and stays away", "quiet quiet", "lead lead",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("tasks:\n got %q\nwant %q", got, want)
	}
	byKind := map[string]TodayTask{}
	for _, task := range today.Tasks {
		byKind[task.Kind] = task
	}
	if task := byKind["checkout"]; task.Key != "checkout:"+checkout || task.Amount != 20000 || task.Plan != "web_pro_monthly" {
		t.Fatalf("checkout = %+v", task)
	}
	if task := byKind["invoice"]; task.Amount != 200000 || !strings.HasPrefix(task.Invoice, "KPRO-I-") || task.At != "2026-12-23T19:30:00Z" {
		t.Fatalf("invoice = %+v", task)
	}
	if task := byKind["quiet"]; task.Days != 5 || !slices.Equal(task.Products, []string{"roznamcha"}) || task.AccountID != quiet {
		t.Fatalf("quiet = %+v", task)
	}
	if task := byKind["lead"]; task.Days != 8 || task.Key != "lead:"+lead+":2026-12" {
		t.Fatalf("lead = %+v", task)
	}
	if byKind["follow_up"].Reason != "Send the video" || today.Done != 0 || today.Later != 0 {
		t.Fatalf("today = %+v", today)
	}

	change := func(kind, action string, days int) {
		t.Helper()
		task := byKind[kind]
		raw, _ := json.Marshal(map[string]any{"key": task.Key, "account_id": task.AccountID, "action": action, "days": days})
		call("POST", "/v1/admin/customers/task", string(raw), 200, nil)
	}
	change("lead", "done", 0)
	change("quiet", "later", 2)
	change("follow_up", "done", 0)
	today, got = read()
	if slices.Contains(got, "lead lead") || slices.Contains(got, "quiet quiet") || slices.Contains(got, "follow_up promised") || today.Later != 1 || today.Done != 2 {
		t.Fatalf("done %d, later %d, tasks %q", today.Done, today.Later, got)
	}
	var page Customer
	call("GET", "/v1/admin/customers/"+promised, "", 200, &page)
	if len(page.Notes) != 1 || page.Notes[0].Kind != "done" || page.Notes[0].Body != "Send the video" || page.Person.FollowUpOn != "" {
		t.Fatalf("a finished follow-up stays in the notes: %+v", page)
	}
	change("lead", "back", 0)
	if _, got = read(); !slices.Contains(got, "lead lead") {
		t.Fatalf("the task is back: %q", got)
	}
	// The day after next the postponed one is due again, and tomorrow's promise too.
	now = activityTime(t, "2026-12-26T06:30:00Z")
	if today, got = read(); !slices.Contains(got, "quiet quiet") || !slices.Contains(got, "follow_up future") || today.Later != 0 || today.Done != 0 {
		t.Fatalf("two days later: %+v %q", today, got)
	}
	for _, bad := range []string{
		`{"key":"lead:x","account_id":"","action":"later","days":0}`,
		`{"key":"lead:x","account_id":"","action":"gone"}`,
		`{"key":"no spaces","account_id":"","action":"done"}`,
		`{"key":"lead:x","account_id":"someone","action":"done"}`,
	} {
		call("POST", "/v1/admin/customers/task", bad, 400, nil)
	}
	call("POST", "/v1/admin/customers/task", `{"key":"lead:x","account_id":"`+uuid.NewString()+`","action":"done"}`, 404, nil)
}
