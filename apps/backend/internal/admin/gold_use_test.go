package admin

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/matee/kaata-backend/internal/testutil"
)

// file adds an attachment to a bill without products, which is no Inventory use.
func (b *bookWriter) file(vault, account, at, kind, state string) {
	b.t.Helper()
	b.entry(vault, account, at, "sale", "[]", 0)
	key := "v1/" + uuid.NewString()
	b.exec(`INSERT INTO media_objects (object_key, byte_size, sha256) VALUES ($1, 9, decode(repeat('00', 32), 'hex'))`, key)
	b.exec(`INSERT INTO tally_attachments (id, vault_id, uploader_id, entry_id, bill_mutation_id, content_type, byte_size, created_at, object_key, pending_until, removed_at)
		SELECT gen_random_uuid(), $1, $2, id, mutation_id, $4, 9, $3, CASE WHEN $6 <> 'deleted' THEN $7 END,
		  CASE WHEN $6 = 'uploading' THEN now() + INTERVAL '15 minutes' END, CASE WHEN $6 = 'deleted' THEN now() END
		FROM book_transactions WHERE vault_id = $1 AND revision = $5`, vault, account, at, kind, b.revision+100, state, key)
}

func TestGoldUseCountsDaysAndFilesPerPerson(t *testing.T) {
	pool := testutil.ConnectTestDB(t)
	operator := seedActivityAccount(t, pool)
	svc := NewService(pool, []string{operator}, nil)
	now := activityTime(t, "2026-12-28T06:30:00Z") // 11:00 in Kabul, so the 30 days begin on 29 November
	svc.now = func() time.Time { return now }
	book := &bookWriter{t: t, pool: pool}

	owner := seedOutreachAccount(t, pool, "Ahmad", "+93700111222")
	shop := seedOutreachVault(t, pool, owner, "Ahmad Store", "AFN")
	book.product(shop, owner, "2026-11-28T19:29:00Z") // a minute before the 30 days
	book.product(shop, owner, "2026-11-28T19:31:00Z") // and a minute into them
	book.product(shop, owner, "2026-12-27T19:29:00Z") // one minute before midnight, then one after it
	book.entry(shop, owner, "2026-12-27T19:31:00Z", "sale", `[{"id":"x"}]`, 0)
	book.file(shop, owner, "2026-12-28T05:00:00Z", "image/jpeg", "") // the same day as that sale
	book.file(shop, owner, "2026-12-10T05:00:00Z", "image/jpeg", "")
	book.file(shop, owner, "2026-12-10T06:00:00Z", "audio/webm", "")
	book.file(shop, owner, "2026-12-10T07:00:00Z", "audio/mp4", "")
	book.file(shop, owner, "2026-12-10T08:00:00Z", "application/pdf", "")
	book.file(shop, owner, "2026-12-11T05:00:00Z", "image/jpeg", "uploading")
	book.file(shop, owner, "2026-12-12T05:00:00Z", "image/jpeg", "deleted")
	book.file(shop, owner, "2026-11-20T05:00:00Z", "image/jpeg", "")

	// Somebody in the same kaata who only adds photos has their own numbers.
	helper := seedOutreachAccount(t, pool, "Karim", "")
	book.file(shop, helper, "2026-12-20T05:00:00Z", "image/jpeg", "")

	// Income and costs are free, and old use is over.
	free := seedOutreachAccount(t, pool, "Farid", "")
	book.entry(shop, free, "2026-12-20T05:00:00Z", "expense", "[]", 0)
	book.product(shop, free, "2026-10-01T05:00:00Z")

	// The page also shows test accounts, so they must not look like light users.
	book.product(shop, operator, "2026-12-20T05:00:00Z")
	// This account was deleted, but its record stayed.
	gone := seedOutreachAccount(t, pool, "Gone", "")
	book.product(shop, gone, "2026-12-20T05:00:00Z")
	book.exec(`UPDATE inventory_records SET account_id = NULL WHERE account_id = $1`, gone)

	ask := func(status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		NewHandler(svc).GoldUse(w, httptest.NewRequest(http.MethodGet, "/v1/admin/gold-use", nil))
		if w.Code != status {
			t.Fatalf("status %d, want %d: %s", w.Code, status, w.Body)
		}
		return w.Body.String()
	}
	raw := ask(http.StatusOK)
	var out struct{ Accounts []GoldUse }
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatal(err)
	}
	got := map[string]GoldUse{}
	for _, use := range out.Accounts {
		got[use.AccountID] = use
	}
	for id, want := range map[string]GoldUse{
		owner:    {AccountID: owner, Days: 4, InventoryDays: 3, Photos: 2, VoiceNotes: 2, PDFs: 1},
		helper:   {AccountID: helper, Days: 1, Photos: 1},
		operator: {AccountID: operator, Days: 1, InventoryDays: 1},
	} {
		if got[id] != want {
			t.Errorf("got %+v, want %+v", got[id], want)
		}
	}
	if len(got) != 3 {
		t.Errorf("only people who used Gold are listed: %+v", got)
	}
	for _, private := range []string{"secret", "Ahmad", "v1/", shop} {
		if strings.Contains(raw, private) {
			t.Errorf("the answer must hold counts only, found %q", private)
		}
	}

	// A slow database gives up in time instead of holding the page or a connection.
	lock, err := pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = lock.Rollback(context.Background()) }()
	if _, err := lock.Exec(t.Context(), `LOCK TABLE tally_attachments IN ACCESS EXCLUSIVE MODE`); err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	ask(http.StatusServiceUnavailable)
	if took := time.Since(started); took < time.Second || took > 10*time.Second {
		t.Errorf("gave up after %s", took)
	}
	_ = lock.Rollback(t.Context())
	ask(http.StatusOK)
}
