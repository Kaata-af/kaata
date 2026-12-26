package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/db"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestEveryAccountShowsTheSameNumber(t *testing.T) {
	b := newDeviceBench(t, "number@example.test")
	username := ""
	read := func(handler http.HandlerFunc) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/v1/account", nil)
		r.Header.Set("Authorization", "Bearer "+b.login.SessionJWT)
		w := httptest.NewRecorder()
		b.auth.Middleware()(handler).ServeHTTP(w, r)
		var body struct {
			Number   string `json:"account_number"`
			Username string `json:"username"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || w.Code != http.StatusOK {
			t.Fatalf("status %d: %v %s", w.Code, err, w.Body.String())
		}
		username = body.Username
		return body.Number
	}
	number := read(b.h.AccountMe)
	if !regexp.MustCompile(`^[1-9][0-9]{7}$`).MatchString(number) {
		t.Fatalf("account number %q", number)
	}
	if other := read(b.h.GetWebProfile); other != number {
		t.Fatalf("the web profile says %q, the account %q", other, number)
	}
	// It is not the username: that comes and goes, the number stays.
	if _, err := b.svc.SetUsername(t.Context(), b.login.AccountID, "omid.shop"); err != nil {
		t.Fatal(err)
	}
	for _, handler := range []http.HandlerFunc{b.h.AccountMe, b.h.GetWebProfile} {
		if again := read(handler); again != number || username != "omid.shop" {
			t.Fatalf("number %q (was %q), username %q", again, number, username)
		}
	}
}

func TestExistingAccountsAreNumberedOnce(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	if _, err := pool.Exec(t.Context(), `ALTER TABLE accounts DROP COLUMN account_number;
		DROP FUNCTION new_account_number();
		DELETE FROM schema_migrations WHERE name='146_account_number.sql';
		INSERT INTO accounts (email, email_normalized) SELECT n || '@example.test', n || '@example.test' FROM generate_series(1, 300) n;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(t.Context(), pool); err != nil {
		t.Fatalf("number existing accounts: %v", err)
	}
	seedGoogleAccount(t, pool, "later@example.test", uuid.NewString())
	var all, distinct, low, high int64
	if err := pool.QueryRow(t.Context(), `SELECT COUNT(*), COUNT(DISTINCT account_number), MIN(account_number), MAX(account_number) FROM accounts`).Scan(&all, &distinct, &low, &high); err != nil {
		t.Fatal(err)
	}
	if all != 301 || distinct != all || low < 10_000_000 || high > 99_999_999 {
		t.Fatalf("%d accounts, %d numbers from %d to %d", all, distinct, low, high)
	}
}

func TestPeopleFindAPublicAccountByItsNumber(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := NewService(pool, "", emailTestSecret)
	self := seedGoogleAccount(t, pool, "self@example.test", uuid.NewString())
	person := seedGoogleAccount(t, pool, "person@example.test", uuid.NewString())
	if _, err := pool.Exec(t.Context(), `UPDATE accounts SET account_number=48219073, display_name='Omid' WHERE id=$1::uuid`, person); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), `UPDATE accounts SET account_number=48219074 WHERE id=$1::uuid`, self); err != nil {
		t.Fatal(err)
	}
	find := func(query string) []DiscoverablePerson {
		t.Helper()
		page, err := svc.SearchPeople(t.Context(), self, query)
		if err != nil {
			t.Fatalf("%q: %v", query, err)
		}
		return page.People
	}
	for _, query := range []string{"48219073", "4821 9073", "4821-9073", " ۴۸۲۱ ۹۰۷۳ "} {
		if people := find(query); len(people) != 1 || people[0].AccountID != person {
			t.Fatalf("%q found %+v", query, people)
		}
	}
	// Part of a number, a number with something around it and one's own find nobody.
	for _, query := range []string{"4821907", "482190730", "+48219073", "0482 19073", "48 21 90 73", "48219074"} {
		if people := find(query); len(people) != 0 {
			t.Fatalf("%q found %+v", query, people)
		}
	}
	// Without an account there is no search by number.
	if page, err := svc.SearchPeoplePreview(t.Context(), "48219073"); err != nil || len(page.People) != 0 {
		t.Fatalf("preview: %+v %v", page, err)
	}
	if err := svc.SetDiscovery(t.Context(), person, false); err != nil {
		t.Fatal(err)
	}
	if people := find("48219073"); len(people) != 0 {
		t.Fatalf("a hidden account was found: %+v", people)
	}
	raw, _ := json.Marshal(find("Omid"))
	if strings.Contains(string(raw), "4821") {
		t.Fatalf("a search result names the number: %s", raw)
	}
}
