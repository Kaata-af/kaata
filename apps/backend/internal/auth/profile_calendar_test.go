package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/db"
)

func TestActivityCalendarAggregatesOnlyItsOwnRecordedWork(t *testing.T) {
	f := newFriendFixture(t)
	book, device := uuid.NewString(), uuid.NewString()
	f.exec(t, `INSERT INTO vaults(vault_id,owner_account_id,name,currency)
	  VALUES($1,$2,'Hidden book','AFN')`, book, f.a)
	now := time.Date(2026, time.December, 26, 20, 0, 0, 0, time.UTC)
	first := time.Date(2026, time.December, 27, 0, 0, 0, 0, activityCalendarZone).AddDate(0, 0, 1-activityCalendarDays)
	var seq int
	event := func(account, kind string, at time.Time, sig *string, redacted bool) {
		seq++
		f.exec(t, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,
		 account_id,event_type,payload,server_seq,event_sig_b64,server_received_at,redacted_at)
		 VALUES($1,$2,1,0,$3,$3,$4,$5,'{"private":"Hidden customer"}',$6,$7,$8,
		   CASE WHEN $9::boolean THEN $8::timestamptz ELSE NULL END)`,
			uuid.NewString(), book, device, account, kind, seq, sig, at, redacted,
		)
	}
	signature := "fixture-signed-actor"
	event(f.a, "person_added", first.Add(-time.Second), &signature, false)
	event(f.a, "person_added", first, &signature, false)
	beforeMidnight := now.Add(-31 * time.Minute)
	event(f.a, "entry_created", beforeMidnight, &signature, false)
	event(f.a, "entry_amended", beforeMidnight, &signature, false)
	event(f.a, "entry_created", beforeMidnight.AddDate(0, 0, -1), nil, false)
	event(f.a, "entry_created", beforeMidnight.AddDate(0, 0, -1), &signature, true)
	event(f.b, "entry_created", beforeMidnight.AddDate(0, 0, -1), &signature, false)
	event(f.a, "person_note_set", beforeMidnight.AddDate(0, 0, -1), &signature, false)
	event(f.a, "entry_created", now.Add(time.Second), &signature, false)
	for range 5 {
		event(f.a, "entry_created", beforeMidnight.AddDate(0, 0, -2), &signature, false)
	}
	for range 9 {
		event(f.a, "entry_created", now.Add(-30*time.Minute), &signature, false)
	}
	f.exec(t, `INSERT INTO book_transactions(vault_id,revision,id,base_revision,mutation_id,
	  account_id,recorded_at,kind,amount_minor,currency,occurred_on,category,note,deleted)
	  VALUES($1,1,$2,0,$3,$4,$5,'sale',21997,'AFN','2001-01-01','Private category','Private note',FALSE)`,
		book, uuid.NewString(), uuid.NewString(), f.a, now.Add(-30*time.Minute))
	result, err := readActivityCalendar(t.Context(), f.pool, f.a, false, now)
	want := ActivityCalendar{EndDate: "2026-12-27", Days: []ActivityCalendarDay{
		{Date: first.Format(time.DateOnly), Level: 1},
		{Date: "2026-12-24", Level: 3},
		{Date: "2026-12-26", Level: 2},
		{Date: "2026-12-27", Level: 4},
	}}
	if err != nil || !reflect.DeepEqual(result.Calendar, &want) {
		t.Fatalf("calendar = %+v (%v), want %+v", result.Calendar, err, want)
	}
	encoded, err := json.Marshal(result.Calendar)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{f.a, f.b, book, "21997", "Hidden", "Private", "count"} {
		if strings.Contains(string(encoded), secret) {
			t.Fatalf("calendar includes private data: %s", encoded)
		}
	}
}

func TestActivityCalendarDefaultAndProfilePrivacy(t *testing.T) {
	f := newFriendFixture(t)
	book, device := uuid.NewString(), uuid.NewString()
	// Seed a completed activity record using the handler's clock. PostgreSQL
	// and the web server may run on hosts with slightly different clocks.
	recordedAt := time.Now().Add(-time.Hour)
	f.exec(t, `INSERT INTO vaults(vault_id,owner_account_id,name,currency) VALUES($1,$2,'Hidden book','AFN')`, book, f.a)
	f.exec(t, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,
	  account_id,event_type,payload,server_seq,event_sig_b64,server_received_at)
	  VALUES($1,$2,1,0,$3,$3,$4,'person_added','{}',1,'fixture-signed-actor',$5)`,
		uuid.NewString(), book, device, f.a, recordedAt)
	h := NewHandler(f.svc)
	router := chi.NewRouter()
	router.Get("/v1/account/activity-calendar", h.GetActivityCalendar)
	router.Put("/v1/account/activity-calendar", h.PutActivityCalendar)
	router.Get("/v1/people/profiles/{account_id}", h.PeopleProfile)
	router.Get("/u/{accountID}", h.PersonPage)
	request := func(method, path, actor, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if actor != "" {
			r = r.WithContext(context.WithValue(r.Context(), claimsContextKey, &SessionClaims{AccountID: actor}))
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("calendar response is cacheable: %v", w.Header())
		}
		return w
	}
	settingsPath := "/v1/account/activity-calendar"
	profilePath := "/v1/people/profiles/" + f.a
	publicPath := "/u/" + f.a + "?lang=en"
	settings := func(method, actor, body string) activityCalendarSettings {
		t.Helper()
		w := request(method, settingsPath, actor, body)
		var result activityCalendarSettings
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Calendar == nil {
			t.Fatalf("own calendar = %d %s", w.Code, w.Body)
		}
		return result
	}
	checkProfile := func(actor string, want bool) {
		t.Helper()
		w := request(http.MethodGet, profilePath, actor, "")
		var profile PersonProfileResult
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &profile) != nil || (profile.ActivityCalendar != nil) != want {
			t.Fatalf("profile calendar, want %t: %d %s", want, w.Code, w.Body)
		}
	}
	wantDays := []ActivityCalendarDay{{Date: recordedAt.In(activityCalendarZone).Format(time.DateOnly), Level: 1}}
	if result := settings(http.MethodGet, f.a, ""); !result.Enabled || !reflect.DeepEqual(result.Calendar.Days, wantDays) {
		t.Fatalf("own calendar must be enabled by default with days %+v, got enabled=%t days=%+v",
			wantDays, result.Enabled, result.Calendar.Days)
	}
	if w := request(http.MethodGet, settingsPath, "", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous owner view allowed: %d", w.Code)
	}
	if w := request(http.MethodPut, settingsPath, f.b, `{"enabled":true,"account_id":"`+f.a+`"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("calendar accepted target account from the body: %d", w.Code)
	}
	checkProfile(f.a, true)
	checkProfile(f.b, true)
	checkPublic := func(status int, want bool) {
		t.Helper()
		w := request(http.MethodGet, publicPath, "", "")
		if w.Code != status || strings.Contains(w.Body.String(), `<section class="activity"`) != want {
			t.Fatalf("public SSR calendar, want %t: %d %s", want, w.Code, w.Body)
		}
		if want && (!strings.Contains(w.Body.String(), "1 active day in the last year") || !strings.Contains(w.Body.String(), `data-level="1"`)) {
			t.Error("public calendar is missing the aggregate summary or daily level")
		}
	}
	checkPublic(http.StatusOK, true)
	if settings(http.MethodPut, f.a, `{"enabled":false}`).Enabled {
		t.Fatal("owner could not stop sharing")
	}
	checkProfile(f.a, true)
	checkProfile(f.b, false)
	checkPublic(http.StatusOK, false)
	if !settings(http.MethodPut, f.a, `{"enabled":true}`).Enabled {
		t.Fatal("owner could not publish")
	}
	checkProfile(f.b, true)
	checkPublic(http.StatusOK, true)
	f.accepted(t, f.a, f.b)
	if err := f.svc.SetDiscovery(t.Context(), f.a, false); err != nil {
		t.Fatal(err)
	}
	checkProfile(f.b, false)
	checkPublic(http.StatusNotFound, false)
	checkProfile(f.a, true)
	if err := f.svc.SetDiscovery(t.Context(), f.a, true); err != nil {
		t.Fatal(err)
	}
	// If the optional history is temporarily unavailable, leave profile identity intact.
	f.exec(t, `ALTER TABLE book_transactions RENAME TO testing_unavailable_transactions`)
	checkPublic(http.StatusOK, false)
	checkProfile(f.b, false)
	if w := request(http.MethodPut, settingsPath, f.a, `{"enabled":false}`); w.Code != http.StatusInternalServerError {
		t.Fatalf("calendar response should signal history failure: %d", w.Code)
	}
	f.exec(t, `ALTER TABLE testing_unavailable_transactions RENAME TO book_transactions`)
	if settings(http.MethodGet, f.a, "").Enabled {
		t.Fatal("owner could not stop sharing when history was unavailable")
	}
	checkProfile(f.b, false)
	checkPublic(http.StatusOK, false)
}

func TestActivityCalendarDefaultMigrationPreservesExistingSettings(t *testing.T) {
	f := newFriendFixture(t)
	// Reconstruct the previous default and seed accounts before the migration.
	f.exec(t, `DELETE FROM schema_migrations WHERE name='155_profile_activity_default_on.sql';
		ALTER TABLE accounts ALTER COLUMN activity_calendar_public SET DEFAULT FALSE;`)
	previousDefault, previouslyEnabled := f.seed(t), f.seed(t)
	f.exec(t, `UPDATE accounts SET activity_calendar_public=TRUE WHERE id=$1::uuid`, previouslyEnabled)
	if err := db.Migrate(t.Context(), f.pool); err != nil {
		t.Fatal(err)
	}
	fresh := f.seed(t)
	for _, account := range []struct {
		id      string
		enabled bool
	}{
		{previousDefault, false},
		{previouslyEnabled, true},
		{fresh, true},
	} {
		result, err := readActivityCalendar(t.Context(), f.pool, account.id, false, time.Now())
		if err != nil || result.Calendar == nil || result.Enabled != account.enabled {
			t.Fatalf("account %s enabled=%t, want %t (err=%v)", account.id, result.Enabled, account.enabled, err)
		}
	}
}

func TestActivityCalendarGridStartsSundayAndDoesNotInventDates(t *testing.T) {
	grid := makePersonPageCalendar(&ActivityCalendar{
		EndDate: "2026-12-27",
		Days:    []ActivityCalendarDay{{Date: "2026-12-27", Level: 3}},
	}, "en")
	if len(grid.Weeks) != 53 || grid.Weeks[0].Cells[0].Date != "2025-12-28" {
		t.Fatalf("first calendar Sunday: %+v", grid.Weeks[0])
	}
	last := grid.Weeks[len(grid.Weeks)-1].Cells
	if last[0].Date != "2026-12-27" || last[0].Level != 3 || last[1].Date != "" {
		t.Fatalf("last calendar Sunday and padding: %+v", last)
	}
}
