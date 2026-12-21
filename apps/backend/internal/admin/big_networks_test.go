package admin

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/matee/kaata-backend/internal/httpx"
	"github.com/matee/kaata-backend/internal/testutil"
)

type networkFixture struct {
	t    *testing.T
	pool *pgxpool.Pool
	svc  *Service
	now  time.Time
}

func newNetworkFixture(t *testing.T, members int) *networkFixture {
	t.Helper()
	pool := testutil.ConnectTestDB(t)
	f := &networkFixture{t, pool, NewService(pool, nil, nil), activityTime(t, "2026-12-21T10:30:00Z")}
	f.svc.now = func() time.Time { return f.now }
	f.exec(`INSERT INTO accounts(google_sub,email,name)
		SELECT 'actor-'||n, n||'@example.test', 'Private member' FROM generate_series(1,$1::int) n`, members)
	return f
}

func (f *networkFixture) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(f.t.Context(), query, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *networkFixture) book(owner, name string) string {
	f.t.Helper()
	id := seedOutreachVault(f.t, f.pool, owner, name, "AFN")
	f.exec(`UPDATE vault_members SET accepted_at=$2 WHERE vault_id=$1`, id, f.now)
	return id
}

func (f *networkFixture) add(book string, first, last int, at time.Time) {
	f.t.Helper()
	f.exec(`INSERT INTO vault_members(vault_id,account_id,role,accepted_at)
		SELECT $1,id,'viewer',$4 FROM generate_series($2::int,$3::int) n
		JOIN accounts ON google_sub='actor-'||n`, book, first, last, at)
}

func (f *networkFixture) report() bigNetworksReport {
	f.t.Helper()
	report, err := f.svc.bigNetworks(f.t.Context())
	if err != nil {
		f.t.Fatal(err)
	}
	return report
}

func TestBigNetworksMembershipAndRollingJoins(t *testing.T) {
	f := newNetworkFixture(t, 499)
	owner := seedOutreachAccount(t, f.pool, "Original", "+93700000001")
	f.exec(`UPDATE accounts SET display_name='Owner' WHERE id=$1`, owner)
	large := f.book(owner, "Large")
	cutoff := f.now.Add(-7 * 24 * time.Hour)
	old := cutoff.Add(-time.Microsecond)
	f.add(large, 1, 499, old)
	threshold := f.book(seedActivityAccount(t, f.pool), "At threshold")
	f.add(threshold, 1, 24, old)
	growing := f.book(seedActivityAccount(t, f.pool), "Growing")
	f.add(growing, 1, 9, cutoff)
	f.add(growing, 10, 10, f.now)
	small := f.book(seedActivityAccount(t, f.pool), "Below both thresholds")
	f.add(small, 1, 9, cutoff)
	f.add(small, 10, 23, old)
	f.add(small, 24, 24, f.now.Add(time.Microsecond))

	got := f.report()
	if !got.GeneratedAt.Equal(f.now) || got.Thresholds != (networkThresholds{25, 10, 7, 10, 50}) {
		t.Fatalf("unexpected report metadata: %+v", got)
	}
	if len(got.Kaatas) != 3 || len(got.Accounts) != 0 {
		t.Fatalf("one large book should not flag the entire membership: %+v", got)
	}
	a, b, c := got.Kaatas[0], got.Kaatas[1], got.Kaatas[2]
	if a.VaultID != large || a.Name != "Large" || a.OwnerID != owner || a.OwnerName != "Owner" ||
		a.Members != 500 || a.Joins != 0 || a.LastJoinAt == nil || !a.LastJoinAt.Equal(old) {
		t.Errorf("large book: %+v", a)
	}
	if b.VaultID != threshold || b.Members != 25 || b.Joins != 0 {
		t.Errorf("membership threshold: %+v", b)
	}
	if c.VaultID != growing || c.Members != 11 || c.Joins != 10 || c.LastJoinAt == nil || !c.LastJoinAt.Equal(f.now) {
		t.Errorf("rolling joins: %+v", c)
	}

	// This dashboard is private and never returns contact details or a roster.
	handler := httpx.AdminKeyMiddleware("operator-key")(http.HandlerFunc(NewHandler(f.svc).BigNetworks))
	for _, authorized := range []bool{false, true} {
		r := httptest.NewRequest(http.MethodGet, "/v1/admin/big-networks", nil)
		if authorized {
			r.Header.Set("Authorization", "Bearer operator-key")
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if !authorized {
			if w.Code != http.StatusUnauthorized {
				t.Fatalf("unprotected report: %d", w.Code)
			}
			continue
		}
		if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("status %d headers %v", w.Code, w.Header())
		}
		var response bigNetworksReport
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || response.Accounts == nil || len(response.Kaatas) != 3 || response.Kaatas[0].Members != 500 {
			t.Fatalf("report response: %v, %s", err, w.Body)
		}
		for _, private := range []string{"@example.test", "+93700000001", "Private member"} {
			if strings.Contains(w.Body.String(), private) {
				t.Errorf("response exposed %s", private)
			}
		}
	}
}

func TestBigNetworksAccountReachAndLargestBooks(t *testing.T) {
	f := newNetworkFixture(t, 50)
	old := f.now.Add(-15 * 24 * time.Hour)
	hub := seedOutreachAccount(t, f.pool, "Shop", "")
	first := f.book(hub, "First")
	second := f.book(hub, "Second")
	f.add(first, 1, 26, old)
	f.add(second, 26, 50, old) // 51 memberships, only 50 different collaborators.
	other := seedActivityAccount(t, f.pool)
	f.add(f.book(other, "Small 1"), 1, 25, old)
	f.add(f.book(other, "Small 2"), 25, 49, old)
	traveler := seedOutreachAccount(t, f.pool, "Traveler", "")
	for i := 0; i < 9; i++ {
		book := f.book(seedActivityAccount(t, f.pool), "Visited")
		seedOutreachMember(t, f.pool, book, traveler, "editor")
		f.exec(`UPDATE vault_members SET accepted_at=$2 WHERE vault_id=$1 AND role='editor'`, book, old)
	}
	if rows := f.report().Accounts; len(rows) != 1 || rows[0].AccountID != hub {
		t.Fatalf("under threshold account leaked: %+v", rows)
	}
	largest := f.book(traveler, "Owned")
	f.add(largest, 1, 5, old)
	rows := f.report().Accounts
	if len(rows) != 2 {
		t.Fatalf("accounts: %+v", rows)
	}
	a, b := rows[0], rows[1]
	if a.AccountID != traveler || a.Kaatas != 10 || a.Owned != 1 || a.Joins != 1 ||
		a.LastJoinAt == nil || !a.LastJoinAt.Equal(f.now) || a.Collaborators != 5 ||
		len(a.LargestKaatas) != 3 || a.LargestKaatas[0] != (networkKaata{largest, "Owned", 6}) {
		t.Errorf("current participation: %+v", a)
	}
	if b.AccountID != hub || b.Name != "Shop" || b.Kaatas != 2 || b.Owned != 2 || b.Collaborators != 50 ||
		len(b.LargestKaatas) != 2 || b.LargestKaatas[0].VaultID != first || b.LargestKaatas[1].VaultID != second {
		t.Errorf("owner reach: %+v", b)
	}
}

func TestBigNetworksExcludesInactiveAndTestData(t *testing.T) {
	f := newNetworkFixture(t, 40)
	owner := seedActivityAccount(t, f.pool)
	book := f.book(owner, "Ordinary")
	f.add(book, 1, 9, f.now)
	f.add(book, 10, 23, f.now.Add(-10*24*time.Hour))
	f.add(book, 24, 25, f.now)
	f.exec(`UPDATE vault_members SET revoked_at=$2 WHERE vault_id=$1 AND account_id=(SELECT id FROM accounts WHERE google_sub='actor-24')`, book, f.now)
	f.exec(`UPDATE vault_members SET accepted_at=NULL WHERE account_id=(SELECT id FROM accounts WHERE google_sub='actor-25')`)
	f.exec(`INSERT INTO vault_members(vault_id,role,invite_email) VALUES ($1,'viewer','pending@example.test')`, book)

	operator, excluded := seedActivityAccount(t, f.pool), seedActivityAccount(t, f.pool)
	disabled, deleting := seedActivityAccount(t, f.pool), seedActivityAccount(t, f.pool)
	f.svc.operatorAccountIDs = []string{operator}
	for _, id := range []string{operator, excluded, disabled, deleting} {
		seedOutreachMember(t, f.pool, book, id, "editor")
		f.add(f.book(id, "Excluded owner"), 1, 40, f.now)
	}
	f.exec(`UPDATE vault_members SET accepted_at=$2 WHERE vault_id=$1 AND role='editor'`, book, f.now)
	f.exec(`UPDATE accounts SET disabled_at=now() WHERE id=$1`, disabled)
	f.exec(`UPDATE accounts SET pending_delete_at=now() WHERE id=$1`, deleting)
	archived, pending := f.book(owner, "Archived"), f.book(owner, "Pending")
	purged, test := f.book(owner, "Purged"), f.book(owner, "Test")
	for _, id := range []string{archived, pending, purged, test} {
		f.add(id, 1, 40, f.now)
	}
	f.exec(`UPDATE vaults SET archived_at=now() WHERE vault_id=$1`, archived)
	f.exec(`UPDATE vaults SET pending_delete_at=now() WHERE vault_id=$1`, pending)
	f.exec(`UPDATE vaults SET purged_at=now() WHERE vault_id=$1`, purged)
	f.exec(`INSERT INTO outreach_exclusions(kind,id) VALUES ('account',$1),('vault',$2),('account','bad-id')`, excluded, test)
	for i := 0; i < 8; i++ {
		f.book(owner, "Ordinary")
	}
	report := f.report()
	if report.Kaatas == nil || report.Accounts == nil || len(report.Kaatas)+len(report.Accounts) != 0 {
		t.Fatalf("expected empty arrays: %+v", report)
	}
}
