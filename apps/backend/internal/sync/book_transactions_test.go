package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/matee/kaata-backend/internal/auth"
)

func validTransaction() transactionInput {
	return transactionInput{transactionChange: transactionChange{
		MutationID: uuid.NewString(),
		transactionFields: transactionFields{
			Kind: "sale", AmountMinor: 29, Currency: "AFN", Date: "2024-02-29",
			Category: "خوراک", Note: "Counter sale",
		},
	}}
}

func TestTransactionWireFormat(t *testing.T) {
	for i, kind := range []string{"sale", "purchase", "income", "expense"} {
		in := validTransaction()
		in.Kind = kind
		in.AmountMinor = []int64{1, 999999999999, 29, 101}[i]
		in.Date = []string{"1900-01-01", "9999-12-31", "2024-02-29", "2026-01-01"}[i]
		in.Category, in.Note = strings.Repeat("خ", 60), strings.Repeat("🎁", 500)
		raw, err := json.Marshal(in)
		if got, ok := parseTransaction(raw); err != nil || !ok || got.BaseRevision != in.BaseRevision || !got.transactionChange.equal(in.transactionChange) {
			t.Fatalf("valid transaction rejected for %s: %v", kind, err)
		}
	}
	in := validTransaction()
	raw, _ := json.Marshal(in)
	for _, bad := range []struct {
		key   string
		value any
	}{
		{"amount_minor", -1}, {"amount_minor", 0}, {"amount_minor", 1000000000000},
		{"amount_minor", "29"}, {"amount_minor", 1.2}, {"date", "2026-02-29"},
		{"date", "1899-12-31"}, {"currency", "irt"}, {"currency", "AFN "},
		{"kind", "debt"}, {"note", "x\x00y"}, {"note", nil}, {"deleted", nil},
		{"category", strings.Repeat("خ", 61)}, {"note", strings.Repeat("خ", 501)},
		{"mutation_id", "not-a-uuid"}, {"base_revision", -1}, {"account_id", uuid.NewString()},
	} {
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		m[bad.key] = bad.value
		data, _ := json.Marshal(m)
		if _, valid := parseTransaction(data); valid {
			t.Errorf("accepted invalid %s", bad.key)
		}
	}
	for _, data := range [][]byte{
		bytes.ReplaceAll(raw, []byte(`"deleted":false,`), nil),
		bytes.ReplaceAll(raw, []byte(`"amount_minor":`), []byte(`"amount_minor":19,"amount_minor":`)),
		append(raw, '0'),
	} {
		if _, valid := parseTransaction(data); valid {
			t.Errorf("accepted missing, repeated or trailing fields: %s", data)
		}
	}
}

func TestTransactionsDoNotChangeTalliesAndEnforceCurrentAccess(t *testing.T) {
	f := newM2Fixture(t)
	owner, book, id := f.ownerAcct, f.vaultID, uuid.NewString()
	clerk := f.seedAccount(t, "clerk@example.test")
	viewer := f.seedAccount(t, "viewer@example.test")
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	router := chi.NewRouter()
	router.Use(auth.RequireSession(testJWTSecret))
	h := NewHandler(f.svc)
	router.Get("/{vault_id}/transactions", h.BookTransactions)
	router.Put("/{vault_id}/transactions/{id}", h.BookTransactions)
	do := func(want int, account, path string, input *transactionInput, out any) {
		t.Helper()
		method := "GET"
		if input != nil {
			method = "PUT"
		}
		raw, _ := json.Marshal(input)
		req := httptest.NewRequest(method, "/"+book+"/transactions"+path, bytes.NewReader(raw))
		if account != "" {
			token, err := auth.SignSession(testJWTSecret, account, uuid.NewString(), "google", "test")
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s status=%d want=%d: %s", method, path, rec.Code, want, rec.Body.String())
		}
		if out != nil {
			if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil || rec.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatalf("bad transaction response: %s, %v", rec.Body.String(), err)
			}
		}
	}
	sub, err := f.svc.live.subscribe(owner, "", []string{book})
	if err != nil {
		t.Fatal(err)
	}
	defer f.svc.live.unsubscribe(sub)
	path := "/" + id
	create := validTransaction()
	do(401, "", "", nil, nil)
	do(400, owner, "?after=-1", nil, nil)
	do(400, owner, "/malformed", &create, nil)
	do(403, clerk, "", nil, nil)
	do(403, clerk, path, &create, nil)
	exec(`INSERT INTO vault_members(vault_id,account_id,role,invited_by,accepted_at)
 VALUES($1,$2,'clerk',$4,NOW()),($1,$3,'viewer',$4,NOW())`, book, clerk, viewer, owner)
	var denied struct {
		Code string `json:"error_code"`
	}
	do(403, viewer, "", nil, &denied)
	if denied.Code != "transaction_forbidden" {
		t.Fatalf("unexpected denial %q", denied.Code)
	}
	do(403, clerk, path, &create, nil)
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND role<>'owner'`, book)
	var page transactionPage
	do(200, viewer, "", nil, &page)
	if !page.CanAccessTransactions || page.Permissions == nil || len(page.Permissions) != 0 || page.Transactions == nil || len(page.Transactions) != 0 {
		t.Fatalf("empty viewer page %+v", page)
	}
	do(403, viewer, path, &create, nil)
	for range 2 {
		var sale bookTransaction
		do(200, clerk, path, &create, &sale)
		if sale.ID != id || sale.Revision != 1 || !sale.transactionChange.equal(create.transactionChange) {
			t.Fatalf("sale retry %+v", sale)
		}
	}
	if len(sub.ch) != 1 {
		t.Fatalf("expected one live hint, got %d", len(sub.ch))
	}
	do(409, owner, path, &create, nil) // Same change ID from another account.
	do(409, clerk, "/"+uuid.NewString(), &create, nil)
	exec(`UPDATE vault_members SET can_access_transactions=false WHERE vault_id=$1 AND account_id=$2`, book, clerk)
	do(403, clerk, "?after=0", nil, nil)
	do(403, clerk, path, &create, nil) // Even the original actor loses access.
	exec(`UPDATE vault_members SET can_access_transactions=true WHERE vault_id=$1 AND account_id=$2`, book, clerk)
	edit := create
	edit.MutationID, edit.BaseRevision, edit.Kind, edit.AmountMinor = uuid.NewString(), 1, "purchase", 1755
	do(403, clerk, path, &edit, nil)
	role := uuid.NewString()
	exec(`INSERT INTO vault_custom_roles(id,vault_id,name,base_role,permissions)
 VALUES($1,$2,'Read only','clerk',ARRAY[]::text[])`, role, book)
	exec(`UPDATE vault_members SET custom_role_id=$3 WHERE vault_id=$1 AND account_id=$2`, book, clerk, role)
	do(200, clerk, "", nil, &page)
	if page.Permissions == nil || len(page.Permissions) != 0 || len(page.Transactions) != 1 {
		t.Fatalf("custom clerk page: %+v", page)
	}
	do(403, clerk, "/"+uuid.NewString(), &create, nil)
	exec(`UPDATE vault_custom_roles SET hide_members=true, permissions=ARRAY['entry.create'] WHERE id=$1`, role)
	do(403, clerk, "", nil, nil)
	do(403, clerk, "/"+uuid.NewString(), &create, nil)
	var saved bookTransaction
	do(200, owner, path, &edit, &saved)
	if saved.Revision != 2 || !saved.transactionChange.equal(edit.transactionChange) {
		t.Fatalf("edited purchase %+v", saved)
	}
	stale := edit
	stale.MutationID = uuid.NewString()
	do(409, owner, path, &stale, nil)
	remove := edit
	remove.MutationID, remove.BaseRevision, remove.Deleted = uuid.NewString(), 2, true
	remove.AmountMinor++
	do(409, owner, path, &remove, nil)
	remove.AmountMinor--
	for range 2 {
		do(200, owner, path, &remove, &saved)
	}
	do(409, owner, path, &edit, nil)
	edit.BaseRevision, edit.MutationID = 3, uuid.NewString()
	do(409, owner, path, &edit, nil)
	do(200, owner, "?after=1", nil, &page)
	if saved.Revision != 3 || !saved.Deleted || len(page.Transactions) != 1 || page.Transactions[0].ID != saved.ID ||
		page.Transactions[0].Revision != saved.Revision || !page.Transactions[0].transactionChange.equal(saved.transactionChange) ||
		!slices.Equal(page.Permissions, []string{"entry.create", "entry.amend", "entry.delete"}) {
		t.Fatalf("expected only latest tombstone %+v", page)
	}
	do(200, viewer, "?after=3", nil, &page)
	if len(page.Transactions) != 0 || page.HasMore || len(sub.ch) != 3 {
		t.Fatalf("unexpected replays %+v hints=%d", page, len(sub.ch))
	}
	var n int
	if err := f.pool.QueryRow(t.Context(), `SELECT count(*) FROM events WHERE vault_id=$1`, book).Scan(&n); err != nil || n != 0 {
		t.Fatalf("customer ledger mutated: %d, %v", n, err)
	}
	exec(`UPDATE vault_members SET revoked_at=NOW() WHERE vault_id=$1 AND account_id=$2`, book, viewer)
	do(403, viewer, "", nil, &denied)
	if denied.Code != "not_member" {
		t.Fatalf("revocation must be distinct from a missing grant: %q", denied.Code)
	}
	exec(`UPDATE vaults SET archived_at=NOW() WHERE vault_id=$1`, book)
	do(403, owner, "", nil, &denied)
	if denied.Code != "vault_archived" {
		t.Fatalf("archiving must not revoke membership: %q", denied.Code)
	}
	do(403, owner, path, &create, nil)
}

func TestTransactionCursorAcrossConcurrentEdits(t *testing.T) {
	f := newM2Fixture(t)
	ctx := t.Context()
	if _, err := f.pool.Exec(ctx, `INSERT INTO book_transactions
 (vault_id,id,revision,base_revision,mutation_id,account_id,kind,amount_minor,currency,occurred_on,category,note,deleted)
 SELECT $1::uuid,gen_random_uuid(),n,0,gen_random_uuid(),$2::uuid,'income',100,'AFN',DATE '2025-01-01','','',false
 FROM generate_series(1,251) AS n`, f.vaultID, f.ownerAcct); err != nil {
		t.Fatal(err)
	}
	pull := func(after int64) transactionPage {
		t.Helper()
		result, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, "", after, nil)
		if err != nil {
			t.Fatal(err)
		}
		return result.(transactionPage)
	}
	first := pull(0)
	if !first.HasMore || len(first.Transactions) != 250 || first.Transactions[249].Revision != 250 {
		t.Fatalf("first page length=%d, more=%v", len(first.Transactions), first.HasMore)
	}
	row := first.Transactions[0]
	errs := make(chan error, 2)
	for range 2 {
		go func() {
			in := validTransaction()
			in.Kind, in.BaseRevision = "expense", row.Revision
			_, err := f.svc.bookTransactions(ctx, f.vaultID, f.ownerAcct, f.anchorDeviceID, row.ID, 0, &in)
			errs <- err
		}()
	}
	one, two := <-errs, <-errs
	if !(one == nil && errors.Is(two, errTransactionConflict) || two == nil && errors.Is(one, errTransactionConflict)) {
		t.Fatalf("expected one accepted edit, one stale: %v / %v", one, two)
	}
	last := pull(250)
	if last.HasMore || len(last.Transactions) != 2 || last.Transactions[0].Revision != 251 ||
		last.Transactions[1].Revision != 252 || last.Transactions[1].ID != row.ID || last.Transactions[1].Kind != "expense" {
		t.Fatalf("cursor missed updated record %+v", last)
	}
}
