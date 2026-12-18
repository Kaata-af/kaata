package admin

import (
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/testutil"
)

func TestFeatureUsageInvalidWindows(t *testing.T) {
	h := NewHandler(nil)
	for _, query := range []string{"days=0", "days=8", "days=abc", "days=", "days=7&days=30"} {
		w := httptest.NewRecorder()
		h.FeatureUsage(w, httptest.NewRequest("GET", "/v1/admin/feature-usage?"+query, nil))
		if w.Code != 400 {
			t.Errorf("%s returned %d, want 400", query, w.Code)
		}
	}
	if _, err := (&Service{}).GetFeatureUsage(t.Context(), 0); err != ErrFeatureUsageWindow {
		t.Fatalf("service accepted invalid period: %v", err)
	}
}

func TestFeatureUsageEmpty(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := featureUsageService(t, pool)
	got, err := svc.GetFeatureUsage(t.Context(), 7)
	if err != nil {
		t.Fatal(err)
	}
	want := FeatureUsage{GeneratedAt: "2026-11-17T19:31:00Z", Timezone: "Asia/Kabul", WindowDays: 7, PeriodStart: "2026-11-11T19:30:00Z"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("empty report = %+v, want %+v", got, want)
	}
	// Handler defaults to seven days and returns genuine JSON zeroes.
	w := httptest.NewRecorder()
	NewHandler(svc).FeatureUsage(w, httptest.NewRequest("GET", "/v1/admin/feature-usage", nil))
	var response FeatureUsage
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil || response.WindowDays != 7 {
		t.Fatalf("default handler = %d %s", w.Code, w.Body.String())
	}
}

func TestFeatureUsageFriendStatesAndKabulWindow(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := featureUsageService(t, pool)
	a, b, c, d := seedActivityAccount(t, pool), seedActivityAccount(t, pool), seedActivityAccount(t, pool), seedActivityAccount(t, pool)
	operator, excluded := seedActivityAccount(t, pool), seedActivityAccount(t, pool)
	disabled, deleting := seedActivityAccount(t, pool), seedActivityAccount(t, pool)
	svc.operatorAccountIDs = []string{operator}
	featureUsageExec(t, pool, `INSERT INTO outreach_exclusions(kind,id) VALUES ('account',$1)`, excluded)
	featureUsageExec(t, pool, `UPDATE accounts SET disabled_at=NOW() WHERE id=$1`, disabled)
	featureUsageExec(t, pool, `UPDATE accounts SET pending_delete_at=NOW() WHERE id=$1`, deleting)
	friend := func(left, right, status, acceptedAt, expiresAt string) {
		t.Helper()
		var accepted *time.Time
		if acceptedAt != "" {
			at := activityTime(t, acceptedAt)
			accepted = &at
		}
		featureUsageExec(t, pool, `INSERT INTO account_friendships(account_low_id,account_high_id,requested_by,status,created_at,accepted_at,expires_at)
		 VALUES(LEAST($1::uuid,$2::uuid),GREATEST($1::uuid,$2::uuid),$1,$3,'2026-10-01T00:00:00Z',$4,$5)`, left, right, status, accepted, activityTime(t, expiresAt))
	}
	friend(a, b, "accepted", "2026-11-11T19:30:00Z", "2026-11-12T00:00:00Z")
	friend(a, c, "accepted", "2026-11-11T19:29:59Z", "2026-11-12T00:00:00Z")
	friend(b, c, "accepted", "2026-11-17T19:31:01Z", "2026-11-20T00:00:00Z") // Future acceptance.
	friend(a, d, "pending", "", "2026-11-17T19:31:01Z")
	friend(b, d, "pending", "", "2026-11-17T19:31:00Z") // Expiry is exclusive.
	friend(c, d, "removed", "2026-11-15T00:00:00Z", "2026-11-20T00:00:00Z")
	for _, other := range []string{operator, excluded, disabled, deleting} {
		friend(a, other, "accepted", "2026-11-15T00:00:00Z", "2026-11-20T00:00:00Z")
	}
	got := featureUsageReport(t, svc, 7)
	if got.EligibleAccounts != 4 || got.Friends != (FriendUsage{Accounts: 3, Connections: 2, PendingRequests: 1, NewConnections: 1}) {
		t.Fatalf("friend usage = %+v / %d eligible", got.Friends, got.EligibleAccounts)
	}
	long := featureUsageReport(t, svc, 30)
	if long.Friends.NewConnections != 2 || long.PeriodStart != "2026-10-19T19:30:00Z" {
		t.Fatalf("30-day report = %+v", long)
	}
	featureUsageExec(t, pool, `UPDATE account_friendships SET status='removed' WHERE account_low_id=LEAST($1::uuid,$2::uuid) AND account_high_id=GREATEST($1::uuid,$2::uuid)`, a, b)
	if got := featureUsageReport(t, svc, 7).Friends; got.Accounts != 2 || got.Connections != 1 || got.NewConnections != 0 {
		t.Fatalf("removed friendship was counted as retained/new: %+v", got)
	}
}

func TestFeatureUsageSharedTalliesDeduplicateAndProveAuthors(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := featureUsageService(t, pool)
	a, b, author := seedActivityAccount(t, pool), seedActivityAccount(t, pool), seedActivityAccount(t, pool)
	op := seedActivityAccount(t, pool)
	svc.operatorAccountIDs = []string{op}
	va := seedOutreachVault(t, pool, a, "A", "AFN")
	vb := seedOutreachVault(t, pool, b, "B", "AFN")
	group := featureUsageGroup(t, pool, a, b, va, vb, true)
	afn := featureUsageTab(t, pool, group, "AFN", a, b, va, vb, true)
	usd := featureUsageTab(t, pool, group, "USD", a, b, va, vb, true)
	legacy := featureUsageTab(t, pool, "", "AFN", a, b, va, vb, true)
	closed := featureUsageTab(t, pool, "", "AFN", a, b, va, vb, true)
	featureUsageExec(t, pool, `UPDATE tabs SET closed_at='2026-11-16T00:00:00Z' WHERE id=$1`, closed)
	proved := featureUsageEntry(t, pool, afn, author, "entry", "2026-11-11T19:30:00Z")
	featureUsageExec(t, pool, `UPDATE tab_entries SET author_account_id=$2 WHERE id=$1`, proved, a) // Immutable evidence takes precedence.
	featureUsageEntry(t, pool, usd, author, "entry", "2026-11-17T19:31:00Z")
	featureUsageEntry(t, pool, closed, author, "entry", "2026-11-16T00:00:00Z")
	featureUsageEntry(t, pool, legacy, a, "opening", "2026-11-16T00:00:00Z")
	featureUsageEntry(t, pool, legacy, "", "entry", "2026-11-16T00:00:00Z") // Unknown author is never the party owner.
	featureUsageEntry(t, pool, legacy, op, "entry", "2026-11-16T00:00:00Z")
	featureUsageEntry(t, pool, legacy, a, "entry", "2026-11-11T19:29:59Z")
	featureUsageEntry(t, pool, legacy, a, "entry", "2026-11-17T19:31:01Z")
	device := seedActivityInstall(t, pool, &author, "2026-11-01T00:00:00Z")
	featureUsageExec(t, pool, `INSERT INTO outreach_exclusions(kind,id) VALUES('install',$1)`, device)
	entry := featureUsageEntry(t, pool, afn, author, "entry", "2026-11-16T00:00:00Z")
	featureUsageExec(t, pool, `INSERT INTO tab_notifications(tab_id,rev,recipient_role,event_kind,entry_id,actor_label,actor_account_id,actor_install_id)
	 VALUES($1,999,'b','entry_created',$2,'Author',$3,$4)`, afn, entry, author, device)
	// A targeted invitation is counted once, independent of its currency count.
	pending := featureUsageGroup(t, pool, a, "", va, "", false)
	featureUsageTab(t, pool, pending, "AFN", a, "", va, "", false)
	featureUsageTab(t, pool, pending, "USD", a, "", va, "", false)
	featureUsageExec(t, pool, `INSERT INTO people_requests(group_id,sender_account_id,recipient_account_id,created_at,expires_at)
	 VALUES($1,$2,$3,'2026-11-16T00:00:00Z','2026-11-20T00:00:00Z')`, pending, a, b)
	expired := featureUsageGroup(t, pool, a, "", va, "", false)
	featureUsageTab(t, pool, expired, "AFN", a, "", va, "", false)
	featureUsageExec(t, pool, `INSERT INTO people_requests(group_id,sender_account_id,recipient_account_id,created_at,expires_at)
	 VALUES($1,$2,$3,'2026-11-16T00:00:00Z','2026-11-17T19:31:00Z')`, expired, a, b)
	// Excluding one participant removes the entire shared relationship.
	bad := featureUsageTab(t, pool, "", "AFN", a, op, va, "", true)
	featureUsageEntry(t, pool, bad, author, "entry", "2026-11-16T00:00:00Z")
	got := featureUsageReport(t, svc, 7).SharedTallies
	if got != (SharedTallyUsage{Accounts: 2, Tallies: 2, PendingInvites: 1, RecordingAccounts: 1, Entries: 3}) {
		t.Fatalf("shared tallies = %+v", got)
	}
	// Public links do not expire; an ended targeted request is not a public link.
	public := featureUsageGroup(t, pool, a, "", va, "", false)
	featureUsageTab(t, pool, public, "AFN", a, "", va, "", false)
	declined := featureUsageGroup(t, pool, a, "", va, "", false)
	featureUsageTab(t, pool, declined, "AFN", a, "", va, "", false)
	featureUsageExec(t, pool, `INSERT INTO people_requests(group_id,sender_account_id,recipient_account_id,created_at,expires_at,declined_at)
	 VALUES($1,$2,$3,'2026-11-16T00:00:00Z','2026-11-20T00:00:00Z','2026-11-17T00:00:00Z')`, declined, a, b)
	bound := featureUsageGroup(t, pool, a, "", va, "", false)
	featureUsageTab(t, pool, bound, "AFN", a, "", va, "", false)
	featureUsageExec(t, pool, `UPDATE tab_groups SET b_account_bound_once=TRUE WHERE id=$1`, bound)
	if got := featureUsageReport(t, svc, 7).SharedTallies; got.PendingInvites != 2 {
		t.Fatalf("public/declined/previously-bound invitation accounting: %+v", got)
	}
	// Existing-vault exclusions also reach grouped and legacy tally records.
	featureUsageExec(t, pool, `INSERT INTO outreach_exclusions(kind,id) VALUES('vault',$1)`, vb)
	got = featureUsageReport(t, svc, 7).SharedTallies
	if got.Accounts != 0 || got.Tallies != 0 || got.Entries != 0 || got.PendingInvites != 2 {
		t.Fatalf("vault exclusion not applied to all grouped/legacy activity: %+v", got)
	}
	featureUsageExec(t, pool, `UPDATE vaults SET purged_at=NOW() WHERE vault_id=$1`, va)
	if got := featureUsageReport(t, svc, 7).SharedTallies; got != (SharedTallyUsage{}) {
		t.Fatalf("purged vault still contributes shared tally activity: %+v", got)
	}
}

func TestFeatureUsageKaataMembershipAndNoteProof(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	svc := featureUsageService(t, pool)
	a, b, author := seedActivityAccount(t, pool), seedActivityAccount(t, pool), seedActivityAccount(t, pool)
	op := seedActivityAccount(t, pool)
	svc.operatorAccountIDs = []string{op}
	vault := seedOutreachVault(t, pool, a, "Shared", "AFN")
	seedOutreachMember(t, pool, vault, b, "editor")
	second := seedOutreachVault(t, pool, a, "Also shared", "AFN")
	seedOutreachMember(t, pool, second, b, "viewer")
	private := seedOutreachVault(t, pool, a, "Private", "AFN")
	seedOutreachMember(t, pool, private, op, "editor") // An operator does not make a real shared book.
	// The outreach helpers use NOW(). These memberships predate the
	// report's fixed November 17 observation time regardless of test date.
	featureUsageExec(t, pool, `UPDATE vault_members
	 SET invited_at='2026-11-01T00:00:00Z', accepted_at='2026-11-01T00:00:00Z'
	 WHERE vault_id IN ($1, $2, $3) AND accepted_at IS NOT NULL`, vault, second, private)
	invite := func(email, expires, account string) {
		t.Helper()
		var target *string
		if account != "" {
			target = &account
		}
		featureUsageExec(t, pool, `INSERT INTO vault_members(vault_id,role,invited_by,invited_at,invite_email,invite_expires_at,account_id)
		 VALUES($1,'editor',$2,'2026-11-16T00:00:00Z',$3,$4,$5)`, private, a, email, activityTime(t, expires), target)
	}
	invite("pending@example.test", "2026-11-20T00:00:00Z", "")
	invite("expired@example.test", "2026-11-17T19:31:00Z", "")
	// Note event account is the actual author, not the vault owner.
	featureUsageNote(t, pool, vault, author, "2026-11-11T19:30:00Z", false)
	featureUsageNote(t, pool, second, author, "2026-11-17T19:31:00Z", true)
	featureUsageNote(t, pool, vault, a, "2026-11-11T19:29:59Z", false)
	featureUsageNote(t, pool, vault, a, "2026-11-17T19:31:01Z", false)
	featureUsageNote(t, pool, vault, "", "2026-11-16T00:00:00Z", false)
	unknownSigned := featureUsageNote(t, pool, vault, "", "2026-11-16T00:00:00Z", true)
	featureUsageExec(t, pool, `UPDATE events SET account_id=$2 WHERE event_id=$1`, unknownSigned, a)
	redacted := featureUsageNote(t, pool, vault, b, "2026-11-16T00:00:00Z", false)
	featureUsageExec(t, pool, `UPDATE events SET redacted_at=NOW() WHERE event_id=$1`, redacted)
	featureUsageNote(t, pool, vault, op, "2026-11-16T00:00:00Z", false)
	got := featureUsageReport(t, svc, 7)
	if got.SharedKaatas != (SharedKaataUsage{Accounts: 2, Kaatas: 2, PendingInvites: 1}) || got.TallyNotes != (TallyNoteUsage{Accounts: 1, Notes: 2, Kaatas: 2}) {
		t.Fatalf("kaatas/notes = %+v / %+v", got.SharedKaatas, got.TallyNotes)
	}
	featureUsageExec(t, pool, `UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, second)
	got = featureUsageReport(t, svc, 7)
	if got.SharedKaatas.Kaatas != 1 || got.TallyNotes.Notes != 2 {
		t.Fatalf("archived book must leave current adoption but retain recent history: %+v", got)
	}
	featureUsageExec(t, pool, `INSERT INTO outreach_exclusions(kind,id) VALUES('vault',$1)`, vault)
	got = featureUsageReport(t, svc, 7)
	if got.SharedKaatas.Kaatas != 0 || got.TallyNotes != (TallyNoteUsage{Accounts: 1, Notes: 1, Kaatas: 1}) {
		t.Fatalf("vault exclusions = %+v", got)
	}
}

func featureUsageService(t *testing.T, pool *pgxpool.Pool) *Service {
	t.Helper()
	svc := NewService(pool, nil, nil)
	now := activityTime(t, "2026-11-17T19:31:00Z")
	svc.now = func() time.Time { return now }
	return svc
}

func featureUsageReport(t *testing.T, svc *Service, days int) FeatureUsage {
	t.Helper()
	got, err := svc.GetFeatureUsage(t.Context(), days)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func featureUsageExec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func featureUsageGroup(t *testing.T, pool *pgxpool.Pool, a, b, va, vb string, joined bool) string {
	t.Helper()
	id := uuid.NewString()
	featureUsageExec(t, pool, `INSERT INTO tab_groups(id,recording_mode,invite_token_hash,request_hash,a_account_id,b_account_id,a_vault_id,b_vault_id,b_joined_at,created_at)
	 VALUES($1::uuid,'review',$1::uuid::text,$1::uuid::text,$2::uuid,$3::uuid,$4::uuid,$5::uuid,CASE WHEN $6 THEN '2026-11-16T00:00:00Z'::timestamptz END,'2026-11-01T00:00:00Z')`, id, featureUsageNullable(a), featureUsageNullable(b), featureUsageNullable(va), featureUsageNullable(vb), joined)
	return id
}

func featureUsageTab(t *testing.T, pool *pgxpool.Pool, group, currency, a, b, va, vb string, joined bool) string {
	t.Helper()
	id := uuid.NewString()
	featureUsageExec(t, pool, `INSERT INTO tabs(id,currency,group_id,created_at)VALUES($1,$2,$3::uuid,'2026-11-01T00:00:00Z')`, id, currency, featureUsageNullable(group))
	for i, party := range []struct{ account, vault string }{{a, va}, {b, vb}} {
		role := "a"
		if i == 1 {
			role = "b"
		}
		featureUsageExec(t, pool, `INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,joined_at)
		 VALUES($1,$2,$3,$4::uuid,$5::uuid,CASE WHEN $6 THEN '2026-11-16T00:00:00Z'::timestamptz END)`, id, role, uuid.NewString(), featureUsageNullable(party.account), featureUsageNullable(party.vault), i == 0 || joined)
	}
	return id
}

func featureUsageEntry(t *testing.T, pool *pgxpool.Pool, tab, account, kind, at string) string {
	t.Helper()
	id := uuid.NewString()
	featureUsageExec(t, pool, `INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,kind,occurred_at_ms,created_at,author_account_id,author_evidence_account_id)
	 VALUES($1,$2,(SELECT COALESCE(MAX(seq),0)+1 FROM tab_entries WHERE tab_id=$2),1,'a','a_to_b',100,$3,0,$4,$5::uuid,$5::uuid)`, id, tab, kind, activityTime(t, at), featureUsageNullable(account))
	return id
}

func featureUsageNote(t *testing.T, pool *pgxpool.Pool, vault, account, at string, signed bool) string {
	t.Helper()
	id, device := uuid.NewString(), uuid.NewString()
	sig := ""
	if signed {
		sig = "synthetic-signature"
	}
	featureUsageExec(t, pool, `INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,payload,server_seq,server_received_at,event_sig_b64)
	 VALUES($1,$2,0,0,$3,$3,$4::uuid,'tally_note_added','{}',(SELECT COALESCE(MAX(server_seq),0)+1 FROM events WHERE vault_id=$2),$5,$6)`, id, vault, device, featureUsageNullable(account), activityTime(t, at), sig)
	return id
}

func featureUsageNullable(value string) any {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return value
}
