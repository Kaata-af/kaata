package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func TestCashbookWire(t *testing.T) {
	const day = "AFN-2026-12-17"
	prefix := `{"mutation_id":"` + uuid.NewString() + `","base_revision":0,`
	validDay := prefix + `"opening_minor":null,"counted_minor":0}`
	if in, ok := parseCashbook("day", day, []byte(validDay)); !ok || in.Opening != nil || in.Counted == nil || *in.Counted != 0 {
		t.Fatal("cash counts must distinguish zero from an uncounted drawer")
	}
	for _, id := range []string{"XAU-2026-12-17", "usd-2026-12-17", "AFN-2025-02-29", "AFN-1899-12-17", "2026-12-17"} {
		if _, ok := parseCashbook("day", id, []byte(validDay)); ok {
			t.Errorf("accepted %q", id)
		}
	}
	for _, fields := range []string{`"opening_minor":0`, `"opening_minor":-1,"counted_minor":1`, `"opening_minor":1,"counted_minor":1000000000000`,
		`"opening_minor":null,"counted_minor":null,"counted_minor":2`, `"opening_minor":0.3,"counted_minor":0`} {
		if _, ok := parseCashbook("day", day, []byte(prefix+fields+"}")); ok {
			t.Errorf("accepted %s", fields)
		}
	}
	id := uuid.NewString()
	validMark := prefix + `"direction":"out","cash":false,"amount_minor":125,"currency":"USD","occurred_at_ms":12345}`
	for _, kind := range []string{"shared", "private"} {
		if _, ok := parseCashbook(kind, id, []byte(validMark)); !ok {
			t.Fatal("valid mark rejected")
		}
		for _, change := range [][2]string{{"false", "null"}, {"false", "1"}, {"USD", "XAG"}, {"125", "0"}, {"12345", "-1"}, {"out", "credit"}, {`"cash":false,`, ``}} {
			raw := strings.Replace(validMark, change[0], change[1], 1)
			if _, ok := parseCashbook(kind, id, []byte(raw)); ok {
				t.Errorf("invalid mark %s", raw)
			}
		}
	}
	validExchange := prefix + `"from_currency":"USD","to_currency":"AFN","from_minor":20000,"to_minor":650000,"date":"2026-12-17","note":"Market","voided":false}`
	if in, ok := parseCashbook("exchange", id, []byte(validExchange)); !ok || in.FromMinor != 20000 || in.ToMinor != 650000 {
		t.Fatal("valid exchange rejected")
	}
	for _, change := range [][2]string{{"AFN", "USD"}, {"USD", "XAU"}, {"650000", "0"}, {"20000", "1.5"},
		{"650000", "1000000000000"}, {"2026-12-17", "2026-02-29"}, {"false", "true"}, {`"voided":false`, `"voided":null`}} {
		raw := strings.Replace(validExchange, change[0], change[1], 1)
		if _, ok := parseCashbook("exchange", id, []byte(raw)); ok {
			t.Errorf("invalid exchange %s", raw)
		}
	}
}

func TestCashbookExchangeLifecycle(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	vault, owner, id := f.vaultID, f.ownerAcct, uuid.NewString()
	in := cashbookInput{MutationID: uuid.NewString(), cashbookData: cashbookData{cashExchange: &cashExchange{
		FromCurrency: "USD", ToCurrency: "AFN", FromMinor: 20000, ToMinor: 650000, Date: "2026-12-17", Note: "Market",
	}}}
	write := func(want error, compatible bool) cashbookRecord {
		t.Helper()
		result, err := f.svc.cashbook(ctx, vault, owner, f.anchorDeviceID, "exchange", id, 0, &in, cashbookReadOptions{exchanges: compatible})
		if !errors.Is(err, want) {
			t.Fatalf("cash exchange: got %v, expected %v", err, want)
		}
		if err != nil {
			return cashbookRecord{}
		}
		return result.(cashbookRecord)
	}
	pull := func(want error, compatible bool) cashbookPage {
		t.Helper()
		result, err := f.svc.cashbook(ctx, vault, owner, f.anchorDeviceID, "", "", 0, nil, cashbookReadOptions{exchanges: compatible})
		if !errors.Is(err, want) {
			t.Fatalf("cash exchange pull: got %v, expected %v", err, want)
		}
		if err != nil {
			return cashbookPage{}
		}
		return result.(cashbookPage)
	}
	pull(nil, false)
	write(errCashbookUpgrade, false)
	first := write(nil, true)
	if retry := write(nil, true); retry.Revision != first.Revision {
		t.Fatal("identical retry created another exchange")
	}
	pull(errCashbookUpgrade, false)
	if page := pull(nil, true); len(page.Records) != 1 || !page.SupportsExchanges ||
		page.Records[0].FromMinor != 20000 || page.Records[0].ToMinor != 650000 {
		t.Fatalf("exchange did not sync both legs: %+v", page.Records)
	}
	in.BaseRevision, in.MutationID, in.ToMinor = first.Revision, uuid.NewString(), 640000
	second := write(nil, true)
	in.MutationID = uuid.NewString()
	write(errCashbookConflict, true)
	in.BaseRevision, in.Voided, in.ToMinor = second.Revision, true, 1
	write(errCashbookConflict, true)
	in.ToMinor = 640000
	third := write(nil, true)
	if !third.Voided || third.Revision <= second.Revision {
		t.Fatalf("exchange not voided: %+v", third)
	}
	write(nil, true)
	if page := pull(nil, false); len(page.Records) != 0 || page.SupportsExchanges {
		t.Fatalf("legacy cashbook received the exchange tombstone: %+v", page.Records)
	}
	in.BaseRevision, in.MutationID, in.Voided = third.Revision, uuid.NewString(), false
	write(errCashbookConflict, true)
	var unrelated int
	if err := f.pool.QueryRow(ctx, `SELECT (SELECT COUNT(*) FROM book_transactions)
		+(SELECT COUNT(*) FROM inventory_records)+(SELECT COUNT(*) FROM events)`).Scan(&unrelated); err != nil || unrelated != 0 {
		t.Fatalf("exchanging cash changed the ledger, stock or turnover: %d, %v", unrelated, err)
	}
}

func TestCashbookDayAccessRetriesAndConcurrentCounts(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	vault, owner := f.vaultID, f.ownerAcct
	clerk, viewer := f.seedAccount(t, "clerk@example.test"), f.seedAccount(t, "viewer@example.test")
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
		VALUES($1,$2,'clerk',$4,NOW()),($1,$3,'viewer',$4,NOW())`, vault, clerk, viewer, owner)
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/{vault_id}/cashbook", h.Cashbook)
	router.Put("/{vault_id}/cashbook/{kind}/{id}", h.Cashbook)
	do := func(want int, actor, path string, body any, contains string) {
		t.Helper()
		method := "GET"
		if body != nil {
			method = "PUT"
		}
		data, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "/"+vault+"/cashbook"+path, bytes.NewReader(data))
		if actor != "" {
			token, err := auth.SignSession(testJWTSecret, actor, uuid.NewString(), "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want || !strings.Contains(rec.Body.String(), contains) ||
			(want == 200 && rec.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s %s: got %d %s, expected %d %s", method, path, rec.Code, rec.Body.String(), want, contains)
		}
	}
	const day = "AFN-2026-12-17"
	const path = "/day/" + day
	opening := int64(1500)
	in := cashbookInput{MutationID: uuid.NewString(), cashbookData: cashbookData{cashDay: &cashDay{Opening: &opening}}}
	do(401, "", "", nil, "")
	do(400, owner, "?after=-1", nil, "")
	do(400, owner, "/day/not-a-day", in, "invalid_cashbook")
	do(403, clerk, "", nil, "transaction_forbidden")
	do(403, clerk, path, in, "transaction_forbidden")
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND role<>'owner'`, vault)
	do(200, viewer, "", nil, `"can_access_transactions":true`)
	do(200, viewer, "", nil, `"stock_tallies":[]`)
	do(403, viewer, path, in, "transaction_forbidden")
	do(404, owner, "/shared/"+uuid.NewString(), map[string]any{
		"mutation_id": uuid.NewString(), "base_revision": 0, "cash": true, "amount_minor": 20, "currency": "USD", "direction": "in", "occurred_at_ms": 1,
	}, "tally_missing")
	do(200, clerk, path, in, `"counted_minor":null`)
	do(200, clerk, path, in, `"revision":1`)
	do(409, owner, path, in, "cashbook_conflict")
	do(409, clerk, "/day/USD-2026-12-17", in, "cashbook_conflict")
	zero := int64(0)
	in.Counted = &zero
	do(409, clerk, path, in, "cashbook_conflict")
	in.BaseRevision = 1
	in.MutationID = uuid.NewString()
	do(403, clerk, path, in, "transaction_forbidden")
	do(200, owner, path, in, `"counted_minor":0`)
	do(200, viewer, "?after=1", nil, `"opening_minor":1500`)
	do(200, viewer, "?after=2", nil, `"records":[]`)
	in.MutationID = uuid.NewString()
	do(409, owner, path, in, "cashbook_conflict")
	errs := make(chan error, 2)
	for i := range 2 {
		go func() {
			count := int64(100 + i)
			next := cashbookInput{BaseRevision: 2, MutationID: uuid.NewString(), cashbookData: cashbookData{cashDay: &cashDay{Opening: &opening, Counted: &count}}}
			_, err := f.svc.cashbook(ctx, vault, owner, f.anchorDeviceID, "day", day, 0, &next, cashbookReadOptions{})
			errs <- err
		}()
	}
	a, b := <-errs, <-errs
	if !(a == nil && errors.Is(b, errCashbookConflict) || b == nil && errors.Is(a, errCashbookConflict)) {
		t.Fatalf("concurrent cash counts: %v, %v", a, b)
	}
	do(200, owner, "?after=2", nil, `"revision":3`)
	exec(`INSERT INTO cashbook_records(vault_id,revision,kind,id,base_revision,mutation_id,account_id,data)
		SELECT $1,3+n,'day','USD-' || to_char(DATE '2025-01-01'+n,'YYYY-MM-DD'),0,gen_random_uuid(),$2,
			'{"opening_minor":0,"counted_minor":null}'::jsonb FROM generate_series(1,250) n`, vault, owner)
	do(200, viewer, "?after=0", nil, `"has_more":true`)
	first, err := f.svc.cashbook(ctx, vault, viewer, f.anchorDeviceID, "", "", 0, nil, cashbookReadOptions{})
	if err != nil || first.(cashbookPage).StockTallies != nil {
		t.Fatalf("incomplete page returned stock snapshot: %v", err)
	}
	do(200, viewer, "?after=252", nil, `"revision":253`)
	exec(`UPDATE vault_members SET can_access_transactions=false WHERE vault_id=$1 AND account_id=$2`, vault, viewer)
	do(403, viewer, "", nil, "transaction_forbidden")
	exec(`UPDATE vault_members SET revoked_at=now() WHERE vault_id=$1 AND account_id=$2`, vault, clerk)
	do(403, clerk, "", nil, "not_member")
	var n int
	if err := f.pool.QueryRow(ctx, `SELECT (SELECT COUNT(*) FROM book_transactions)+(SELECT COUNT(*) FROM events)`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("count changed customer or money records: %d, %v", n, err)
	}
}

func TestCashbookMarksMatchLiveTally(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	book, owner := f.vaultID, f.ownerAcct
	private, shared, tab, rel := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	event := func(seq int64, kind string, payload any) {
		t.Helper()
		raw, _ := json.Marshal(payload)
		exec(`INSERT INTO events(event_id,vault_id,hlc_physical_ms,hlc_logical,hlc_device_id,device_id,account_id,event_type,target_id,relationship_id,payload,server_seq)
			VALUES($1,$2,$3,0,$4,$4,$5,$6,$7,$8,$9::jsonb,$3)`, uuid.NewString(), book, seq, f.anchorDeviceID, owner, kind, private, rel, raw)
	}
	mark := cashbookInput{MutationID: uuid.NewString(), cashbookData: cashbookData{cashMark: &cashMark{Direction: "out", Currency: "AFN", AmountMinor: 15000, OccurredAt: 100, Cash: true}}}
	write := func(kind, id string, want error) {
		t.Helper()
		_, err := f.svc.cashbook(ctx, book, owner, f.anchorDeviceID, kind, id, 0, &mark, cashbookReadOptions{})
		if !errors.Is(err, want) {
			t.Fatalf("%s mark: got %v, expected %v", kind, err, want)
		}
	}
	write("private", private, errInventoryParentMissing)
	event(1, EventEntryCreated, map[string]any{"entry_id": private, "relationship_id": rel, "amount_afn": 150, "type": "debt", "occurred_at_ms": 100})
	mark.Direction = "in"
	write("private", private, errCashbookConflict)
	mark.Direction = "out"
	write("private", private, nil)
	event(2, EventEntryAmended, map[string]any{"changes": map[string]any{"amount_afn": 145, "occurred_at_ms": 101}})
	write("private", private, nil) // a lost response can be retried after an amendment
	mark.MutationID, mark.BaseRevision = uuid.NewString(), 1
	write("private", private, errCashbookConflict)
	mark.AmountMinor = 14500
	write("private", private, errCashbookConflict)
	mark.OccurredAt, mark.Cash = 101, false
	write("private", private, nil)
	event(3, EventEntryDeleted, map[string]any{})
	mark.MutationID, mark.BaseRevision = uuid.NewString(), 2
	write("private", private, errCashbookConflict)
	mark.BaseRevision = 0
	private = uuid.NewString()
	event(4, EventEntryCreated, map[string]any{"entry_id": private, "relationship_id": rel,
		"amount_afn": 145, "type": "debt", "occurred_at_ms": 101, "transfer_id": uuid.NewString(), "transfer_side": "out"})
	write("private", private, errCashbookConflict)
	private = uuid.NewString()
	receipt := private
	event(5, EventEntryCreated, map[string]any{"entry_id": private, "relationship_id": rel,
		"amount_afn": 145, "type": "payment", "occurred_at_ms": 101, "receipt_method": "cash"})
	mark.Direction = "in"
	write("private", private, errCashbookConflict)
	private = uuid.NewString()
	event(6, EventEntryCreated, map[string]any{"entry_id": private, "relationship_id": rel,
		"amount_afn": 145, "type": "payment", "occurred_at_ms": 101})
	exec(`INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,account_id,kind,id,data)
		VALUES($1,1,0,gen_random_uuid(),$2,'private',$3,'{"voided":false,"stock":[{"qty_milli":1000}]}'::jsonb)`, book, owner, private)
	write("private", private, errCashbookConflict)

	exec(`INSERT INTO tabs(id,currency) VALUES($1,'AFN')`, tab)
	exec(`INSERT INTO tab_parties(tab_id,role,token_hash,account_id,vault_id,relationship_id,joined_at,linked_at_ms,history_order)
		VALUES($1,'a',$2,$3,$4,$5,NOW(),1,nextval('tab_party_history_order_seq'))`, tab, uuid.NewString(), owner, book, rel)
	exec(`INSERT INTO tab_entries(id,tab_id,seq,rev,created_by,direction,amount_minor,occurred_at_ms,status)
		VALUES($1,$2,1,1,'a','b_to_a',14500,101,'pending')`, shared, tab)
	mark.MutationID, mark.BaseRevision, mark.Direction = uuid.NewString(), 0, "in"
	write("shared", shared, errCashbookConflict)
	exec(`UPDATE tab_entries SET status='accepted',receipt_method='bank' WHERE id=$1`, shared)
	write("shared", shared, errCashbookConflict)
	exec(`UPDATE tab_entries SET receipt_method=NULL WHERE id=$1`, shared)
	mark.Currency = "USD"
	write("shared", shared, errCashbookConflict)
	mark.Currency = "AFN"
	write("shared", shared, nil)
	event(7, EventPersonAdded, map[string]any{"user_id": uuid.NewString(), "name": "Cash customer"})
	event(8, EventEntryCreated, map[string]any{"entry_id": uuid.NewString(), "relationship_id": rel,
		"amount_afn": 50, "type": "debt", "occurred_at_ms": 101, "bill_balance": true})
	result, err := f.svc.cashbook(ctx, book, owner, f.anchorDeviceID, "", "", 0, nil, cashbookReadOptions{})
	if err != nil {
		t.Fatal(err)
	}
	page := result.(cashbookPage)
	if len(page.Records) != 2 || page.Records[0].Revision != 2 || page.Records[1].ID != shared || page.Records[1].Cash {
		t.Fatalf("unexpected marks: %+v", page.Records)
	}
	if page.Sources != nil {
		t.Fatal("cash sources require an explicit reader opt-in")
	}
	result, err = f.svc.cashbook(ctx, book, owner, f.anchorDeviceID, "", "", 3, nil, cashbookReadOptions{sources: true})
	if err != nil {
		t.Fatal(err)
	}
	page = result.(cashbookPage)
	if page.Sources == nil || len(*page.Sources) != 2 {
		t.Fatalf("expected only the receipt and shared tally, got %+v", page.Sources)
	}
	privateRow, sharedRow := (*page.Sources)[0], (*page.Sources)[1]
	if privateRow.Source != "private" || privateRow.ID != receipt || privateRow.Name != "Cash customer" ||
		privateRow.Method == nil || *privateRow.Method != "cash" || privateRow.AmountMinor != 14500 || privateRow.Direction != "in" ||
		sharedRow.Source != "shared" || sharedRow.ID != shared || sharedRow.Direction != "in" || sharedRow.Pending != 0 || sharedRow.Method != nil {
		t.Fatalf("incorrect cash sources: %+v", *page.Sources)
	}
	event(9, EventPersonArchived, map[string]any{})
	result, err = f.svc.cashbook(ctx, book, owner, f.anchorDeviceID, "", "", 3, nil, cashbookReadOptions{sources: true})
	if err != nil {
		t.Fatal(err)
	}
	archived := result.(cashbookPage).Sources
	if archived == nil || len(*archived) != 2 ||
		(*archived)[0].RelationshipID != rel || (*archived)[1].RelationshipID != rel ||
		(*archived)[0].Name != "Cash customer" || (*archived)[1].Name != "Cash customer" {
		t.Fatalf("removed customer lost cash history: %+v", archived)
	}
	exec(`INSERT INTO inventory_records(vault_id,revision,base_revision,mutation_id,account_id,kind,id,data)
		VALUES($1,2,0,gen_random_uuid(),$2,'shared',$3,'{"direction":"in","voided":false,"stock":[{"unit_minor":300}]}'::jsonb),
			($1,3,0,gen_random_uuid(),$2,'private',gen_random_uuid(),'{"direction":"out","voided":true,"stock":[{}]}'::jsonb),
			($1,4,0,gen_random_uuid(),$2,'private',gen_random_uuid(),'{"direction":"out","voided":false,"stock":[]}'::jsonb)`,
		book, owner, shared)
	stockSnapshot := func(want string) {
		t.Helper()
		result, err := f.svc.cashbook(ctx, book, owner, f.anchorDeviceID, "", "", 3, nil, cashbookReadOptions{})
		if err != nil {
			t.Fatal(err)
		}
		page := result.(cashbookPage)
		raw, err := json.Marshal(page.StockTallies)
		if err != nil || len(page.Records) != 0 || string(raw) != want {
			t.Fatalf("incorrect stock snapshot %s, %v", raw, err)
		}
	}
	stockSnapshot(`["private:` + private + `","shared:` + shared + `"]`)
	exec(`UPDATE inventory_records SET is_current=false WHERE vault_id=$1`, book)
	stockSnapshot(`[]`)
}
