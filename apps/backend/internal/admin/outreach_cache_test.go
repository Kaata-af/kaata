package admin

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/testutil"
)

// One service answers every request, so its remembered folds must follow each
// way a kaata's log can change.
func TestOutreachFoldFollowsTheLog(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	l := seedOutreachLedger(t, pool)
	kept := NewService(pool, nil, nil)
	same := func(step string) OutreachResult {
		t.Helper()
		got, err := kept.GetOutreach(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		want, err := NewService(pool, nil, nil).GetOutreach(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		got.GeneratedAt, want.GeneratedAt = "", ""
		a, _ := json.Marshal(got)
		b, _ := json.Marshal(want)
		if string(a) != string(b) {
			t.Fatalf("%s: the remembered list differs\n%s\n%s", step, a, b)
		}
		return got
	}
	run := func(sql string) {
		t.Helper()
		if tag, err := pool.Exec(t.Context(), sql, l.vault); err != nil || tag.RowsAffected() == 0 {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	same("first read")
	same("second read")

	ev := newOutreachEvents(t, pool, l.vault)
	ev.seq, ev.pms = 100, ev.pms+100*60_000
	user, rel := uuid.NewString(), uuid.NewString()
	ev.person(user, rel, "Farid", "+93700000199")
	if !hasOutreach(same("a new customer"), "+93700000199") {
		t.Fatal("the new customer is missing")
	}
	run(`UPDATE events SET redacted_at = NOW() WHERE vault_id = $1::uuid AND server_seq = 101`)
	if hasOutreach(same("a redacted event"), "+93700000199") {
		t.Fatal("a redacted customer is still listed")
	}
	run(`DELETE FROM events WHERE vault_id = $1::uuid AND server_seq = 3`)
	same("a deleted event")
	run(`UPDATE vaults SET name = 'New name', currency = 'USD' WHERE vault_id = $1::uuid`)
	same("another name and currency")
	run(`UPDATE vaults SET purged_at = NOW() WHERE vault_id = $1::uuid`)
	same("a purged kaata")
	if len(kept.folds.folds) != 0 {
		t.Fatal("a purged kaata is still remembered")
	}
}
