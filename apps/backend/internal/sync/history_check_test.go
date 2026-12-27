package sync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/matee/kaata-backend/internal/auth"
	"github.com/matee/kaata-backend/internal/rolepolicy"
	"github.com/matee/kaata-backend/internal/testutil"
)

// Reproduce the review's 200k-event book using the actual check queries.
func BenchmarkHistoryCheck(b *testing.B) {
	pool := testutil.ConnectTestDB(b)
	ctx := b.Context()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		b.Fatal(err)
	}
	defer conn.Release()
	vault := uuid.NewString()
	_, err = conn.Exec(ctx, `CREATE TEMP TABLE events (
 vault_id uuid, server_seq bigint, event_type text, event_id uuid, device_id uuid, target_id uuid,
 local_target_id text, relationship_id uuid, redacted_at timestamptz, payload jsonb)`)
	if err != nil {
		b.Fatal(err)
	}
	_, err = conn.Exec(ctx, `INSERT INTO events SELECT $1::uuid, n,
 CASE WHEN n%10=0 THEN 'person_added' WHEN n%3=0 THEN 'entry_amended' ELSE 'entry_created' END,
 gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), NULL, gen_random_uuid(),
 CASE WHEN n%100=0 THEN now() END, jsonb_build_object('note',repeat('n',400))
 FROM generate_series(1,200000) n`, vault)
	if err != nil {
		b.Fatal(err)
	}
	_, err = conn.Exec(ctx, `CREATE INDEX ON events(vault_id,server_seq) WHERE redacted_at IS NULL; ANALYZE events`)
	if err != nil {
		b.Fatal(err)
	}
	run := func(b *testing.B, query string, want int, args ...any) {
		for b.Loop() {
			rows, err := conn.Query(ctx, query, args...)
			if err != nil {
				b.Fatal(err)
			}
			n := 0
			for rows.Next() {
				n++
			}
			if rows.Err() != nil || n != want {
				b.Fatalf("rows %d: %v", n, rows.Err())
			}
		}
	}
	b.Run("summary", func(b *testing.B) { run(b, historySummary, 48, vault, 200000) })
	b.Run("keys", func(b *testing.B) { run(b, historyPage, 513, vault, 200000, 0, []string{"e0"}) })
}

func TestHistoryRollout(t *testing.T) {
	for _, value := range []string{"", "-1", "1.5", "101", "on"} {
		t.Setenv("KAATA_HISTORY_CHECK_PERCENT", value)
		if historyRollout() != 0 {
			t.Fatal("invalid percentage must disable checks")
		}
	}
	t.Setenv("KAATA_HISTORY_CHECK_PERCENT", "1")
	n := 0
	for i := range 10000 {
		id := fmt.Sprint(i)
		if historyEnabled(id, historyRollout()) {
			n++
			if !historyEnabled(id, 2) {
				t.Fatal("rollout is not stable")
			}
		}
	}
	if n < 50 || n > 150 {
		t.Fatalf("unexpected cohort size %d", n)
	}
}

func TestHistoryDoesNotBorrowPullConnections(t *testing.T) {
	t.Setenv("KAATA_HISTORY_CHECK_PERCENT", "100")
	f := newM1Fixture(t)
	seedCreditContact(t, f)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	// Leave three free ordinary connections, the boundary where two
	// simultaneous admissions used to race. Pause both real requests
	// when pgx has reserved their first connection.
	type auditKey struct{}
	entered, resume := make(chan struct{}, 2), make(chan struct{})
	cfg := f.pool.Config()
	cfg.MaxConns = 3
	cfg.PrepareConn = func(ctx context.Context, _ *pgx.Conn) (bool, error) {
		if ctx.Value(auditKey{}) != nil {
			select {
			case <-resume:
				return true, nil
			default:
			}
			entered <- struct{}{}
			select {
			case <-resume:
			case <-ctx.Done():
				return false, ctx.Err()
			}
		}
		return true, nil
	}
	main, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer main.Close()
	h := NewHandler(NewService(main))
	defer h.CloseHistory()
	if h.historyPool == nil || h.historyPool == main || h.historyPool.Stat().MaxConns() != 2 {
		t.Fatal("expected a separate two-connection history pool")
	}
	token, err := auth.SignSession(testJWTSecret, f.accountID, uuid.NewString(), "google", "sub-x")
	if err != nil {
		t.Fatal(err)
	}
	serve := func(audit bool) int {
		path, fn, requestCtx := "pull?", h.Pull, ctx
		if audit {
			path, fn = "history-check?mode=summary&through=1&", h.HistoryCheck
			requestCtx = context.WithValue(ctx, auditKey{}, true)
		}
		req := httptest.NewRequestWithContext(requestCtx, "GET", "/v1/sync/"+path+"vault_id="+f.vaultID, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		auth.RequireSession(testJWTSecret)(http.HandlerFunc(fn)).ServeHTTP(w, req)
		return w.Code
	}
	audits, pulls := make(chan int, 2), make(chan int, 2)
	release := func() {
		select {
		case <-resume:
		default:
			close(resume)
		}
	}
	defer release()
	for range 2 {
		go func() { audits <- serve(true) }()
	}
	for range 2 {
		select {
		case <-entered:
		case code := <-audits:
			t.Fatalf("early history response %d", code)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if main.Stat().AcquiredConns() != 0 || h.historyPool.Stat().AcquiredConns() != 2 || serve(true) != 204 {
		t.Fatal("history must defer rather than queue or use a foreground connection")
	}
	for range 2 {
		go func() { pulls <- serve(false) }()
	}
	for range 2 {
		select {
		case code := <-pulls:
			if code != 200 {
				t.Fatalf("ordinary pull returned %d", code)
			}
		case code := <-audits:
			t.Fatalf("ordinary pull waited for history (%d)", code)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	release()
	for range 2 {
		if code := <-audits; code != 200 {
			t.Fatalf("resumed history returned %d", code)
		}
	}
}

func TestHistoryCheck(t *testing.T) {
	t.Setenv("KAATA_HISTORY_CHECK_PERCENT", "")
	f := newM1Fixture(t)
	rel := seedCreditContact(t, f)
	entry := creditEntry(f, rel, "debt", "12.34")
	later := creditEntry(f, rel, "payment", "1")
	requireAccepted(t, f.push(t, entry), 1)
	requireAccepted(t, f.push(t, later), 1)
	h := NewHandler(f.svc)
	handler := auth.RequireSession(testJWTSecret)(http.HandlerFunc(h.HistoryCheck))
	through := "2"
	request := func(account, query string, status int) []byte {
		t.Helper()
		token, err := auth.SignSession(testJWTSecret, account, uuid.NewString(), "google", "sub-x")
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", "/v1/sync/history-check?vault_id="+f.vaultID+"&through="+through+"&"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: status %d: %s", query, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	if len(request(f.accountID, "mode=summary", 204)) != 0 {
		t.Fatal("disabled should be empty")
	}
	if h.historyPool != nil {
		t.Fatal("disabled handler should not allocate a pool")
	}
	t.Setenv("KAATA_HISTORY_CHECK_PERCENT", "100")
	h = NewHandler(f.svc)
	defer h.CloseHistory()
	handler = auth.RequireSession(testJWTSecret)(http.HandlerFunc(h.HistoryCheck))
	func() {
		for range cap(historySlots) {
			historySlots <- struct{}{}
			defer func() { <-historySlots }()
		}
		request(f.accountID, "mode=summary", 204)
	}()
	var response struct {
		Digests map[string]string
		Keys    []historyKey
		Events  []PulledEvent
	}
	get := func(query string) {
		t.Helper()
		if err := json.Unmarshal(request(f.accountID, query, 200), &response); err != nil {
			t.Fatal(err)
		}
	}
	get("mode=summary")
	key := "e" + *entry.TargetID
	if len(response.Digests) != 2 || response.Digests[key[:2]] != fmt.Sprintf("%x", sha256.Sum256([]byte(key))) {
		t.Fatalf("incorrect partitions %+v", response.Digests)
	}
	get("mode=keys&after=0&buckets=" + key[:2])
	if len(response.Keys) != 1 || response.Keys[0] != (historyKey{2, key}) {
		t.Fatal(response.Keys)
	}
	get("mode=events&seqs=2")
	if len(response.Events) != 1 || response.Events[0].EventID != entry.EventID || response.Events[0].ServerSeq != 2 {
		t.Fatal(response.Events)
	}
	request(f.accountID, "mode=events&seqs=3", 400)
	request(f.accountID, "mode=keys&after=0&buckets=bad", 400)
	request(uuid.NewString(), "mode=summary", 403)
	clerk := (&m2Fixture{pool: f.pool}).seedAccount(t, "limited-history@example.test")
	roleID := uuid.NewString()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions,own_entries_only,hide_totals,hide_members)
		VALUES($1,$2,'Private clerk','clerk',$3,true,true,true)`, roleID, f.vaultID, []string{rolepolicy.EntryCreate}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO vault_members(vault_id,account_id,role,accepted_at,custom_role_id)
		VALUES($1,$2,'clerk',now(),$3)`, f.vaultID, clerk, roleID); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"mode=summary", "mode=keys&after=0&buckets=" + key[:2], "mode=events&seqs=2"} {
		if body := request(clerk, query, 403); !bytes.Contains(body, []byte("visibility_restricted")) {
			t.Fatalf("expected restricted membership, got %s", body)
		}
	}
	// Simulate a snapshot containing the projected replacement only. Both
	// sides use event identities. Even an after cursor between them lists both.
	for _, field := range []string{"entry_move_id", "transfer_id", "hawala_change_id"} {
		if _, err := f.pool.Exec(t.Context(), `UPDATE events SET payload=(payload-'entry_move_id'-'transfer_id'-'hawala_change_id')||jsonb_build_object($2::text,$3::text)
 WHERE vault_id=$1 AND server_seq IN (2,3)`, f.vaultID, field, uuid.NewString()); err != nil {
			t.Fatal(err)
		}
		var page struct {
			Keys []struct {
				historyKey
				Group []historyKey
			}
		}
		through = "3"
		body := request(f.accountID, "mode=keys&after=2&buckets=i"+later.EventID[:1], 200)
		if err := json.Unmarshal(body, &page); err != nil || len(page.Keys) != 1 || len(page.Keys[0].Group) != 2 ||
			page.Keys[0].Group[0] != (historyKey{2, "i" + entry.EventID}) || page.Keys[0].Group[1] != (historyKey{3, "i" + later.EventID}) {
			t.Fatalf("split group %s: %s (%v)", field, body, err)
		}
	}
	if _, err := f.pool.Exec(t.Context(), "UPDATE events SET redacted_at=now() WHERE event_id=$1", entry.EventID); err != nil {
		t.Fatal(err)
	}
	get("mode=events&seqs=2")
	if len(response.Events) != 0 {
		t.Fatal("returned redacted event")
	}
	if _, err := f.pool.Exec(t.Context(), "UPDATE vault_members SET revoked_at=now() WHERE vault_id=$1", f.vaultID); err != nil {
		t.Fatal(err)
	}
	request(f.accountID, "mode=events&seqs=1", 403)
}
